from __future__ import annotations

from contextlib import asynccontextmanager
import hashlib
import secrets
import sqlite3
import time
from pathlib import Path
from typing import AsyncIterator

import aiosqlite

BUSY_TIMEOUT_MS = 5000
# binding.status values derived from the player catalog. A sync may freely
# switch a binding between these two, but must never overwrite an
# administrator-set status (frozen/unbound) with one of them.
STATUS_ACTIVE = "active"
STATUS_MISSING = "missing"
# Statuses owned by an administrator (/paladmin 冻结, 解绑). Catalog syncs leave them untouched.
ADMIN_STATUSES = frozenset({"frozen", "unbound"})
CHALLENGE_TTL_SECONDS = 300


class CatalogConflict(Exception):
    """A player could not be written to the catalog because of a key conflict."""

    def __init__(self, player_uid: str, nickname: str, reason: str):
        super().__init__(f"{player_uid} ({nickname}): {reason}")
        self.player_uid = player_uid
        self.nickname = nickname
        self.reason = reason


@asynccontextmanager
async def _connect(path: Path) -> AsyncIterator[aiosqlite.Connection]:
    async with aiosqlite.connect(path) as db:
        await db.execute(f"PRAGMA busy_timeout={BUSY_TIMEOUT_MS}")
        yield db


async def _fetchone(db: aiosqlite.Connection, query: str, params: tuple = ()):
    cursor = await db.execute(query, params)
    try:
        return await cursor.fetchone()
    finally:
        await cursor.close()


class PalPanelStore:
    def __init__(self, path: Path):
        self.path = path

    async def initialize(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        async with _connect(self.path) as db:
            await db.executescript(
                """
                PRAGMA journal_mode=WAL;
                PRAGMA foreign_keys=ON;
                CREATE TABLE IF NOT EXISTS accounts (
                  qq_id TEXT PRIMARY KEY, balance INTEGER NOT NULL DEFAULT 0,
                  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
                );
                CREATE TABLE IF NOT EXISTS bindings (
                  qq_id TEXT PRIMARY KEY, player_uid TEXT NOT NULL UNIQUE, nickname TEXT NOT NULL,
                  source_fingerprint TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'active',
                  verified_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
                );
                CREATE TABLE IF NOT EXISTS binding_challenges (
                  id TEXT PRIMARY KEY, qq_id TEXT NOT NULL, player_uid TEXT NOT NULL, nickname TEXT NOT NULL,
                  code_hash TEXT NOT NULL, expires_at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
                  created_at INTEGER NOT NULL
                );
                CREATE TABLE IF NOT EXISTS player_catalog (
                  player_uid TEXT PRIMARY KEY, nickname TEXT NOT NULL, online INTEGER NOT NULL DEFAULT 0,
                  source_fingerprint TEXT NOT NULL, updated_at INTEGER NOT NULL
                );
                CREATE TABLE IF NOT EXISTS checkins (
                  qq_id TEXT NOT NULL, local_date TEXT NOT NULL, points INTEGER NOT NULL, created_at INTEGER NOT NULL,
                  PRIMARY KEY(qq_id,local_date)
                );
                CREATE TABLE IF NOT EXISTS credit_ledger (
                  id TEXT PRIMARY KEY, qq_id TEXT NOT NULL, delta INTEGER NOT NULL, reason TEXT NOT NULL,
                  reference_id TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL
                );
                CREATE TABLE IF NOT EXISTS credit_reservations (
                  id TEXT PRIMARY KEY, qq_id TEXT NOT NULL, amount INTEGER NOT NULL, reference_id TEXT NOT NULL UNIQUE,
                  status TEXT NOT NULL, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
                );
                CREATE INDEX IF NOT EXISTS credit_reservations_expiry ON credit_reservations(expires_at)
                  WHERE status='reserved';
                CREATE TABLE IF NOT EXISTS request_nonces (
                  nonce TEXT PRIMARY KEY, expires_at INTEGER NOT NULL
                );
                CREATE INDEX IF NOT EXISTS request_nonces_expiry ON request_nonces(expires_at);
                CREATE TABLE IF NOT EXISTS login_tickets (
                  token_hash TEXT PRIMARY KEY, qq_id TEXT NOT NULL, expires_at INTEGER NOT NULL,
                  used_at INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
                );
                CREATE TABLE IF NOT EXISTS audit_logs (
                  id TEXT PRIMARY KEY, actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL,
                  detail TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL
                );
                """
            )
            await db.commit()
        await self.migrate_legacy_frozen_bindings()
        await self.cleanup_expired()

    async def migrate_legacy_frozen_bindings(self) -> int:
        """Rename the legacy catalog-derived "frozen" status to "missing".

        Earlier plugin versions wrote ``frozen`` both when an administrator
        froze a binding (/paladmin 冻结) and when a catalog sync found the
        player missing. The two mean different things, so the stored value is
        renamed to ``missing`` unless the audit log proves an administrator
        froze that account. Only an audit entry distinguishes them; a legacy
        ``frozen`` row without one is treated as catalog-derived and becomes
        ``missing`` (the next sync then corrects it either way).
        """
        now = int(time.time())
        async with _connect(self.path) as db:
            await db.execute("BEGIN IMMEDIATE")
            rows = await db.execute_fetchall("SELECT qq_id FROM bindings WHERE status='frozen'")
            migrated = 0
            for (qq_id,) in rows:
                audit = await _fetchone(
                    db,
                    "SELECT action FROM audit_logs WHERE action LIKE 'binding.%' AND target=? ORDER BY created_at DESC LIMIT 1",
                    (qq_id,),
                )
                if audit is None or audit[0] != "binding.frozen":
                    await db.execute(
                        "UPDATE bindings SET status=?,updated_at=? WHERE qq_id=? AND status='frozen'",
                        (STATUS_MISSING, now, qq_id),
                    )
                    migrated += 1
            await db.commit()
            return migrated

    async def cleanup_expired(self) -> dict[str, int]:
        """Refund expired holds and prune temporary authentication state."""
        async with _connect(self.path) as db:
            await db.execute("BEGIN IMMEDIATE")
            now = int(time.time())
            refunded = await self._refund_expired_reservations(db, now)
            tickets = await db.execute("DELETE FROM login_tickets WHERE expires_at<? OR used_at>0", (now,))
            challenges = await db.execute(
                "DELETE FROM binding_challenges WHERE (status='pending' AND expires_at<?) OR status IN ('used','expired')",
                (now,),
            )
            nonces = await self._delete_expired_nonces(db, now)
            await db.commit()
            return {
                "refunded_reservations": refunded,
                "tickets": tickets.rowcount if tickets.rowcount is not None else 0,
                "challenges": challenges.rowcount if challenges.rowcount is not None else 0,
                "nonces": nonces,
            }

    async def release_expired_reservations(self) -> int:
        """Reconcile reservations explicitly, without touching authentication state."""
        async with _connect(self.path) as db:
            await db.execute("BEGIN IMMEDIATE")
            refunded = await self._refund_expired_reservations(db, int(time.time()))
            await db.commit()
            return refunded

    @staticmethod
    async def _refund_expired_reservations(db: aiosqlite.Connection, now: int) -> int:
        """Refund and close expired holds under the caller's write transaction."""
        rows = await db.execute_fetchall(
            "SELECT id,qq_id,amount FROM credit_reservations WHERE status='reserved' AND expires_at<=?",
            (now,),
        )
        for reservation_id, qq_id, amount in rows:
            await db.execute("UPDATE accounts SET balance=balance+?,updated_at=? WHERE qq_id=?", (amount, now, qq_id))
            await db.execute("UPDATE credit_reservations SET status='expired',updated_at=? WHERE id=?", (now, reservation_id))
        return len(rows)

    @staticmethod
    async def _delete_expired_nonces(db: aiosqlite.Connection, now: int) -> int:
        # A signature is still valid at its expiry second.
        cursor = await db.execute("DELETE FROM request_nonces WHERE expires_at<?", (now,))
        return cursor.rowcount

    async def claim_nonce(self, nonce: str, expires_at: int) -> bool:
        """Persist one use of an authenticated request through its signature window."""
        async with _connect(self.path) as db:
            await db.execute("BEGIN IMMEDIATE")
            now = int(time.time())
            if expires_at < now:
                await db.rollback()
                return False
            await self._delete_expired_nonces(db, now)
            cursor = await db.execute(
                "INSERT INTO request_nonces(nonce,expires_at) VALUES(?,?) ON CONFLICT(nonce) DO NOTHING",
                (nonce, expires_at),
            )
            await db.commit()
            return cursor.rowcount == 1

    async def sync_catalog(self, players: list[dict], fingerprint: str) -> dict:
        """Replace the player catalog and derive binding statuses from it.

        Only catalog-derived statuses (``active``/``missing``) are written.
        Bindings an administrator froze or unbound keep that status no matter
        what the catalog says, until an administrator changes it again.

        A player that conflicts with another one (duplicate ``player_uid`` in
        the payload, or a ``player_uid`` already claimed by a binding) is
        skipped and reported in ``conflicts``; every other player is still
        synced. The whole call never raises on a single bad row.
        """
        now = int(time.time())
        conflicts: list[dict] = []
        prepared: dict[str, tuple] = {}
        for player in players:
            player_uid = str(player.get("player_uid", ""))
            nickname = str(player.get("nickname", ""))
            if not player_uid:
                conflicts.append({"player_uid": player_uid, "nickname": nickname, "reason": "empty player_uid"})
                continue
            previous = prepared.get(player_uid)
            if previous is not None and previous[1] != nickname:
                conflicts.append({"player_uid": player_uid, "nickname": nickname, "reason": "duplicate player_uid with a different nickname"})
                continue
            prepared[player_uid] = (
                player_uid, nickname, 1 if player.get("online") else 0, fingerprint, now,
            )
        async with _connect(self.path) as db:
            await db.execute("BEGIN IMMEDIATE")
            synced = 0
            try:
                await db.execute("DELETE FROM player_catalog")
                for row in prepared.values():
                    try:
                        await db.execute(
                            "INSERT INTO player_catalog(player_uid,nickname,online,source_fingerprint,updated_at) VALUES(?,?,?,?,?)",
                            row,
                        )
                        synced += 1
                    except sqlite3.IntegrityError as exc:
                        conflicts.append({"player_uid": row[0], "nickname": row[1], "reason": str(exc)})
                # Catalog-derived transitions. Each UPDATE is a plain swap between
                # the two derived values, so repeating a sync changes nothing.
                await db.execute(
                    "UPDATE bindings SET source_fingerprint=?,status=?,updated_at=? "
                    "WHERE status IN (?,?) AND player_uid IN (SELECT player_uid FROM player_catalog)",
                    (fingerprint, STATUS_ACTIVE, now, STATUS_ACTIVE, STATUS_MISSING),
                )
                await db.execute(
                    "UPDATE bindings SET status=?,updated_at=? "
                    "WHERE status IN (?,?) AND player_uid NOT IN (SELECT player_uid FROM player_catalog)",
                    (STATUS_MISSING, now, STATUS_ACTIVE, STATUS_MISSING),
                )
                await db.commit()
            except sqlite3.IntegrityError as exc:
                await db.rollback()
                raise CatalogConflict("", "", str(exc)) from exc
        return {"synced": synced, "conflicts": conflicts}

    async def catalog_conflict_message(self, conflicts: list[dict]) -> str:
        if not conflicts:
            return ""
        parts = [f"{item['nickname'] or '未命名'}（{item['player_uid'] or '无 UID'}）" for item in conflicts[:5]]
        more = f" 等 {len(conflicts)} 个" if len(conflicts) > 5 else ""
        return "以下玩家因 UID 冲突未同步：" + "、".join(parts) + more + "。"

    async def player_by_nickname(self, nickname: str) -> list[dict]:
        async with _connect(self.path) as db:
            db.row_factory = aiosqlite.Row
            rows = await db.execute_fetchall("SELECT * FROM player_catalog WHERE nickname=? COLLATE NOCASE", (nickname.strip(),))
            return [dict(row) for row in rows]

    async def create_challenge(self, qq_id: str, player_uid: str, nickname: str, code: str, ttl: int = 300) -> str:
        challenge_id = secrets.token_hex(12)
        now = int(time.time())
        code_hash = hashlib.sha256(code.encode()).hexdigest()
        async with _connect(self.path) as db:
            await db.execute("UPDATE binding_challenges SET status='expired' WHERE qq_id=? AND status='pending'", (qq_id,))
            await db.execute(
                "INSERT INTO binding_challenges VALUES(?,?,?,?,?,?,?,?)",
                (challenge_id, qq_id, player_uid, nickname, code_hash, now + ttl, "pending", now),
            )
            await db.commit()
        return challenge_id

    async def confirm_challenge(self, qq_id: str, code: str) -> dict | None:
        now = int(time.time())
        code_hash = hashlib.sha256(code.encode()).hexdigest()
        async with _connect(self.path) as db:
            db.row_factory = aiosqlite.Row
            await db.execute("BEGIN IMMEDIATE")
            row = await _fetchone(db,
                "SELECT * FROM binding_challenges WHERE qq_id=? AND code_hash=? AND status='pending' AND expires_at>=? ORDER BY created_at DESC LIMIT 1",
                (qq_id, code_hash, now),
            )
            if row is None:
                await db.rollback()
                return None
            item = dict(row)
            await db.execute("UPDATE binding_challenges SET status='used' WHERE id=?", (item["id"],))
            try:
                await db.execute(
                    "INSERT INTO bindings(qq_id,player_uid,nickname,source_fingerprint,status,verified_at,updated_at) VALUES(?,?,?,'','active',?,?) ON CONFLICT(qq_id) DO UPDATE SET player_uid=excluded.player_uid,nickname=excluded.nickname,status='active',verified_at=excluded.verified_at,updated_at=excluded.updated_at",
                    (qq_id, item["player_uid"], item["nickname"], now, now),
                )
            except sqlite3.IntegrityError as exc:
                await db.rollback()
                raise CatalogConflict(str(item["player_uid"]), str(item["nickname"]), "player_uid is already bound to another QQ account") from exc
            await db.execute("INSERT OR IGNORE INTO accounts VALUES(?,0,?,?)", (qq_id, now, now))
            await db.commit()
            return item

    async def binding(self, qq_id: str) -> dict | None:
        async with _connect(self.path) as db:
            db.row_factory = aiosqlite.Row
            row = await _fetchone(db, "SELECT * FROM bindings WHERE qq_id=?", (qq_id,))
            return dict(row) if row else None

    async def checkin(self, qq_id: str, local_date: str, points: int) -> tuple[bool, int]:
        now = int(time.time())
        async with _connect(self.path) as db:
            await db.execute("BEGIN IMMEDIATE")
            await db.execute("INSERT OR IGNORE INTO accounts VALUES(?,0,?,?)", (qq_id, now, now))
            cursor = await db.execute("INSERT OR IGNORE INTO checkins VALUES(?,?,?,?)", (qq_id, local_date, points, now))
            awarded = cursor.rowcount == 1
            if awarded:
                await db.execute("UPDATE accounts SET balance=balance+?,updated_at=? WHERE qq_id=?", (points, now, qq_id))
                await db.execute("INSERT INTO credit_ledger VALUES(?,?,?,?,?,?)", (secrets.token_hex(12), qq_id, points, "daily_checkin", local_date, now))
            row = await _fetchone(db, "SELECT balance FROM accounts WHERE qq_id=?", (qq_id,))
            await db.commit()
            return awarded, int(row[0])

    async def balance(self, qq_id: str) -> int:
        async with _connect(self.path) as db:
            row = await _fetchone(db, "SELECT balance FROM accounts WHERE qq_id=?", (qq_id,))
            return int(row[0]) if row else 0

    async def reserve(self, qq_id: str, reference_id: str, amount: int, ttl: int = 900) -> tuple[bool, str, int]:
        if amount < 0:
            # A negative amount would credit the account instead of reserving.
            raise ValueError("reservation amount must not be negative")
        reservation_id = secrets.token_hex(12)
        async with _connect(self.path) as db:
            await db.execute("BEGIN IMMEDIATE")
            now = int(time.time())
            await self._refund_expired_reservations(db, now)
            existing = await _fetchone(db, "SELECT id,qq_id,status FROM credit_reservations WHERE reference_id=?", (reference_id,))
            if existing:
                existing_id, existing_qq, existing_status = str(existing[0]), str(existing[1]), str(existing[2])
                balance_row = await _fetchone(db, "SELECT balance FROM accounts WHERE qq_id=?", (qq_id,))
                balance = int(balance_row[0]) if balance_row else 0
                await db.commit()
                # Idempotent replay is only valid for the same account and only
                # while the reservation is still open. Any other reuse of the
                # reference id is rejected instead of handing out someone
                # else's reservation.
                if existing_qq == qq_id and existing_status == "reserved":
                    return True, existing_id, balance
                return False, "", balance
            row = await _fetchone(db, "SELECT balance FROM accounts WHERE qq_id=?", (qq_id,))
            balance = int(row[0]) if row else 0
            if balance < amount:
                await db.commit()
                return False, "", balance
            await db.execute("UPDATE accounts SET balance=balance-?,updated_at=? WHERE qq_id=?", (amount, now, qq_id))
            await db.execute("INSERT INTO credit_reservations VALUES(?,?,?,?,?,?,?,?)", (reservation_id, qq_id, amount, reference_id, "reserved", now + ttl, now, now))
            await db.commit()
            return True, reservation_id, balance - amount

    async def admin_binding(self, actor: str, qq_id: str, player_uid: str, nickname: str) -> None:
        now = int(time.time())
        async with _connect(self.path) as db:
            await db.execute("BEGIN IMMEDIATE")
            await db.execute("INSERT OR IGNORE INTO accounts VALUES(?,0,?,?)", (qq_id, now, now))
            try:
                await db.execute(
                    "INSERT INTO bindings(qq_id,player_uid,nickname,source_fingerprint,status,verified_at,updated_at) VALUES(?,?,?,'','active',?,?) ON CONFLICT(qq_id) DO UPDATE SET player_uid=excluded.player_uid,nickname=excluded.nickname,status='active',verified_at=excluded.verified_at,updated_at=excluded.updated_at",
                    (qq_id, player_uid, nickname, now, now),
                )
            except sqlite3.IntegrityError as exc:
                await db.rollback()
                raise CatalogConflict(str(player_uid), str(nickname), "player_uid is already bound to another QQ account") from exc
            await db.execute("INSERT INTO audit_logs VALUES(?,?,?,?,?,?)", (secrets.token_hex(12), actor, "binding.manual", qq_id, player_uid, now))
            await db.commit()

    async def set_binding_status(self, actor: str, qq_id: str, status: str) -> bool:
        now = int(time.time())
        async with _connect(self.path) as db:
            cursor = await db.execute("UPDATE bindings SET status=?,updated_at=? WHERE qq_id=?", (status, now, qq_id))
            changed = cursor.rowcount == 1
            if changed:
                await db.execute("INSERT INTO audit_logs VALUES(?,?,?,?,?,?)", (secrets.token_hex(12), actor, f"binding.{status}", qq_id, "", now))
            await db.commit()
            return changed

    async def adjust_points(self, actor: str, qq_id: str, delta: int, reason: str) -> int:
        now = int(time.time())
        async with _connect(self.path) as db:
            await db.execute("BEGIN IMMEDIATE")
            await db.execute("INSERT OR IGNORE INTO accounts VALUES(?,0,?,?)", (qq_id, now, now))
            row = await _fetchone(db, "SELECT balance FROM accounts WHERE qq_id=?", (qq_id,))
            next_balance = max(0, int(row[0]) + delta)
            applied = next_balance - int(row[0])
            await db.execute("UPDATE accounts SET balance=?,updated_at=? WHERE qq_id=?", (next_balance, now, qq_id))
            await db.execute("INSERT INTO credit_ledger VALUES(?,?,?,?,?,?)", (secrets.token_hex(12), qq_id, applied, reason, actor, now))
            await db.execute("INSERT INTO audit_logs VALUES(?,?,?,?,?,?)", (secrets.token_hex(12), actor, "credits.adjust", qq_id, f"{applied}:{reason}", now))
            await db.commit()
            return next_balance

    async def ledger(self, qq_id: str, limit: int = 10) -> list[dict]:
        async with _connect(self.path) as db:
            db.row_factory = aiosqlite.Row
            rows = await db.execute_fetchall(
                "SELECT delta,reason,reference_id,created_at FROM credit_ledger WHERE qq_id=? ORDER BY created_at DESC LIMIT ?",
                (qq_id, max(1, min(limit, 50))),
            )
            return [dict(row) for row in rows]

    async def settle(self, reservation_id: str, commit: bool) -> bool:
        async with _connect(self.path) as db:
            await db.execute("BEGIN IMMEDIATE")
            now = int(time.time())
            await self._refund_expired_reservations(db, now)
            row = await _fetchone(db, "SELECT qq_id,amount,reference_id,status FROM credit_reservations WHERE id=?", (reservation_id,))
            if not row or row[3] != "reserved":
                await db.commit()
                return False
            status = "committed" if commit else "released"
            if commit:
                await db.execute("INSERT INTO credit_ledger VALUES(?,?,?,?,?,?)", (secrets.token_hex(12), row[0], -int(row[1]), "breeding_solve", row[2], now))
            else:
                await db.execute("UPDATE accounts SET balance=balance+?,updated_at=? WHERE qq_id=?", (int(row[1]), now, row[0]))
            await db.execute("UPDATE credit_reservations SET status=?,updated_at=? WHERE id=?", (status, now, reservation_id))
            await db.commit()
            return True

    async def issue_ticket(self, qq_id: str, ttl: int) -> str:
        token = secrets.token_urlsafe(32)
        token_hash = hashlib.sha256(token.encode()).hexdigest()
        now = int(time.time())
        async with _connect(self.path) as db:
            await db.execute("INSERT INTO login_tickets VALUES(?,?,?,?,?)", (token_hash, qq_id, now + ttl, 0, now))
            await db.commit()
        return token

    async def exchange_ticket(self, token: str) -> dict | None:
        token_hash = hashlib.sha256(token.encode()).hexdigest()
        now = int(time.time())
        async with _connect(self.path) as db:
            db.row_factory = aiosqlite.Row
            await db.execute("BEGIN IMMEDIATE")
            row = await _fetchone(db, "SELECT qq_id FROM login_tickets WHERE token_hash=? AND used_at=0 AND expires_at>=?", (token_hash, now))
            if not row:
                await db.rollback()
                return None
            await db.execute("UPDATE login_tickets SET used_at=? WHERE token_hash=?", (now, token_hash))
            binding = await _fetchone(db, "SELECT * FROM bindings WHERE qq_id=? AND status='active'", (row[0],))
            balance = await _fetchone(db, "SELECT balance FROM accounts WHERE qq_id=?", (row[0],))
            await db.commit()
            if not binding:
                return None
            result = dict(binding)
            result["qq_id"] = row[0]
            result["balance"] = int(balance[0]) if balance else 0
            return result
