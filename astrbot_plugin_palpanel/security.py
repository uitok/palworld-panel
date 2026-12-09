from __future__ import annotations

import hashlib
import hmac
import json
import secrets
import time
from typing import Any


SIGNATURE_MAX_AGE_SECONDS = 60


class MissingSharedSecret(RuntimeError):
    """Raised when signing or verifying without a configured shared secret.

    An empty secret must never be accepted: anyone could compute the same
    HMAC, so an "empty secret matches" result is indistinguishable from a
    forged-but-valid request.
    """


def _require_secret(secret: str | None) -> str:
    value = "" if secret is None else str(secret)
    if not value.strip():
        raise MissingSharedSecret("shared_secret is not configured")
    return value


def body_bytes(payload: Any | None) -> bytes:
    if payload is None:
        return b""
    return json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def signature(secret: str, method: str, path: str, timestamp: str, nonce: str, body: bytes) -> str:
    digest = hashlib.sha256(body).hexdigest()
    canonical = "\n".join((method.upper(), path, timestamp, nonce, digest)).encode("utf-8")
    return hmac.new(secret.encode("utf-8"), canonical, hashlib.sha256).hexdigest()


def signed_headers(secret: str, panel_id: str, method: str, path: str, body: bytes) -> dict[str, str]:
    secret = _require_secret(secret)
    timestamp = str(int(time.time()))
    nonce = secrets.token_urlsafe(18)
    return {
        "X-PalPanel-Id": panel_id,
        "X-PalPanel-Timestamp": timestamp,
        "X-PalPanel-Nonce": nonce,
        "X-PalPanel-Signature": signature(secret, method, path, timestamp, nonce, body),
        "Content-Type": "application/json",
    }


def verify_headers(secret: str, method: str, path: str, headers: Any, body: bytes, max_age: int = SIGNATURE_MAX_AGE_SECONDS) -> tuple[bool, str]:
    try:
        secret = _require_secret(secret)
    except MissingSharedSecret as exc:
        return False, str(exc)
    timestamp = str(headers.get("X-PalPanel-Timestamp", ""))
    nonce = str(headers.get("X-PalPanel-Nonce", ""))
    supplied = str(headers.get("X-PalPanel-Signature", ""))
    try:
        if abs(int(time.time()) - int(timestamp)) > max_age:
            return False, "expired timestamp"
    except ValueError:
        return False, "invalid timestamp"
    if not nonce or not supplied:
        return False, "missing signature headers"
    expected = signature(secret, method, path, timestamp, nonce, body)
    return (hmac.compare_digest(expected, supplied), nonce)
