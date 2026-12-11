import asyncio
import sqlite3
import unittest
from contextlib import closing
from unittest.mock import patch

from astrbot_plugin_palpanel.storage import PalPanelStore
from astrbot_plugin_palpanel.tests import temporary_database


class StorageTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.store = PalPanelStore(temporary_database(self))
        await self.store.initialize()

    async def test_checkin_is_unique_under_concurrency(self):
        results = await asyncio.gather(*(self.store.checkin("10001", "2026-07-16", 10) for _ in range(4)))
        self.assertEqual(sum(1 for awarded, _ in results if awarded), 1)
        self.assertEqual(await self.store.balance("10001"), 10)

    async def test_reservation_commit_and_release_are_idempotent(self):
        await self.store.adjust_points("test", "10001", 10, "seed")
        ok, reservation, balance = await self.store.reserve("10001", "solve-1", 1)
        self.assertTrue(ok)
        self.assertEqual(balance, 9)
        self.assertTrue(await self.store.settle(reservation, False))
        self.assertFalse(await self.store.settle(reservation, False))
        self.assertEqual(await self.store.balance("10001"), 10)

        ok, reservation, _ = await self.store.reserve("10001", "solve-2", 1)
        self.assertTrue(ok)
        self.assertTrue(await self.store.settle(reservation, True))
        self.assertEqual(await self.store.balance("10001"), 9)
        ledger = await self.store.ledger("10001")
        self.assertTrue(any(item["reason"] == "breeding_solve" and item["delta"] == -1 for item in ledger))

    def reservation(self, reservation_id):
        with closing(sqlite3.connect(self.store.path)) as db:
            return db.execute("SELECT * FROM credit_reservations WHERE id=?", (reservation_id,)).fetchone()

    async def test_startup_refunds_expired_reservations_and_preserves_settled_rows(self):
        now = 1_800_000_000
        with patch("astrbot_plugin_palpanel.storage.time.time", return_value=now):
            await self.store.adjust_points("test", "10001", 20, "seed")
            _, committed, _ = await self.store.reserve("10001", "completed", 3, ttl=10)
            self.assertTrue(await self.store.settle(committed, True))
            _, released, _ = await self.store.reserve("10001", "released", 4, ttl=10)
            self.assertTrue(await self.store.settle(released, False))
            _, hanging, _ = await self.store.reserve("10001", "hanging", 5, ttl=10)
            _, open_reservation, _ = await self.store.reserve("10001", "open", 2, ttl=172800)
        original_rows = [self.reservation(id_) for id_ in (committed, released, open_reservation)]
        original_ledger = await self.store.ledger("10001")

        restarted = PalPanelStore(self.store.path)
        with patch("astrbot_plugin_palpanel.storage.time.time", return_value=now + 86411):
            await restarted.initialize()
            self.assertEqual(await restarted.balance("10001"), 15)
            self.assertEqual(self.reservation(hanging)[4], "expired")
            self.assertEqual(await restarted.release_expired_reservations(), 0)
            self.assertEqual(await restarted.reserve("10001", "hanging", 5), (False, "", 15))
            self.assertEqual(await restarted.balance("10001"), 15)
            self.assertEqual(await restarted.ledger("10001"), original_ledger)
            self.assertEqual([self.reservation(id_) for id_ in (committed, released, open_reservation)], original_rows)

    async def test_concurrent_reconciliation_refunds_each_reservation_once(self):
        now = 1_800_000_000
        with patch("astrbot_plugin_palpanel.storage.time.time", return_value=now):
            await self.store.adjust_points("test", "10001", 10, "seed")
            await self.store.reserve("10001", "solve-1", 3, ttl=10)
            await self.store.reserve("10001", "solve-2", 4, ttl=10)

        with patch("astrbot_plugin_palpanel.storage.time.time", return_value=now + 10):
            refunded = await asyncio.gather(*(
                PalPanelStore(self.store.path).release_expired_reservations() for _ in range(4)
            ))
            self.assertEqual(sum(refunded), 2)
            self.assertEqual(await self.store.balance("10001"), 10)

    async def test_expired_reservation_cannot_commit_before_reconciliation(self):
        now = 1_800_000_000
        with patch("astrbot_plugin_palpanel.storage.time.time", return_value=now):
            await self.store.adjust_points("test", "10001", 10, "seed")
            _, reservation_id, _ = await self.store.reserve("10001", "late", 4, ttl=10)

        with patch("astrbot_plugin_palpanel.storage.time.time", return_value=now + 11):
            self.assertFalse(await self.store.settle(reservation_id, True))
            self.assertFalse(await self.store.settle(reservation_id, False))
            self.assertEqual(self.reservation(reservation_id)[4], "expired")
            self.assertEqual(await self.store.balance("10001"), 10)
            self.assertEqual([item["reason"] for item in await self.store.ledger("10001")], ["seed"])

    async def test_only_one_store_can_claim_an_unexpired_nonce(self):
        now = 1_800_000_000
        expiry = now + 120
        with patch("astrbot_plugin_palpanel.storage.time.time", return_value=now):
            claims = await asyncio.gather(*(
                PalPanelStore(self.store.path).claim_nonce("signed-request", expiry) for _ in range(4)
            ))
        self.assertEqual(sum(claims), 1)

        with patch("astrbot_plugin_palpanel.storage.time.time", return_value=expiry):
            self.assertFalse(await self.store.claim_nonce("signed-request", expiry + 60))
            self.assertEqual((await self.store.cleanup_expired())["nonces"], 0)

        with patch("astrbot_plugin_palpanel.storage.time.time", return_value=expiry + 1):
            self.assertEqual((await self.store.cleanup_expired())["nonces"], 1)
            self.assertFalse(await self.store.claim_nonce("already-expired", expiry))
            self.assertTrue(await self.store.claim_nonce("signed-request", expiry + 60))

    async def test_ticket_is_single_use_and_binding_freezes_by_player_uid(self):
        await self.store.sync_catalog([{"player_uid": "uid-1", "nickname": "玩家", "online": True}], "save-a")
        await self.store.admin_binding("test", "10001", "uid-1", "玩家")
        token = await self.store.issue_ticket("10001", 300)
        identity = await self.store.exchange_ticket(token)
        self.assertEqual(identity["player_uid"], "uid-1")
        self.assertIsNone(await self.store.exchange_ticket(token))

        await self.store.sync_catalog([{"player_uid": "uid-2", "nickname": "玩家", "online": False}], "save-b")
        binding = await self.store.binding("10001")
        self.assertEqual(binding["status"], "missing")

        await self.store.set_binding_status("admin", "10001", "unbound")
        await self.store.sync_catalog([{"player_uid": "uid-1", "nickname": "玩家", "online": True}], "save-c")
        self.assertEqual((await self.store.binding("10001"))["status"], "unbound")


if __name__ == "__main__":
    unittest.main()
