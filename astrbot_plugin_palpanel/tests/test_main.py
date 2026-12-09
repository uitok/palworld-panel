import tempfile
import unittest
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from astrbot_plugin_palpanel.tests import astrbot_stub

astrbot_stub.install()

from astrbot_plugin_palpanel import main as plugin_main  # noqa: E402


class FakeEvent:
    def __init__(self, group_id: str, sender_id: str, origin: str | None = None):
        self.group_id = group_id
        self.sender_id = sender_id
        # AstrBot's unified_msg_origin: "<platform_id>:<MessageType>:<session_id>"
        self.unified_msg_origin = (
            origin
            if origin is not None
            else f"aiocqhttp:{'GroupMessage' if group_id else 'FriendMessage'}:{group_id or sender_id}"
        )
        self.sent: list[str] = []

    def get_group_id(self) -> str:
        return self.group_id

    def get_sender_id(self) -> str:
        return self.sender_id

    def plain_result(self, text):
        self.sent.append(text)
        return text


class FakeContext:
    """Records proactive sends so tests can see what left the bot and where."""

    def __init__(self):
        self.private: list[tuple[str, str]] = []
        self.fail_private = False

    async def send_message(self, session, chain):
        if self.fail_private:
            raise RuntimeError("private message rejected by platform")
        self.private.append((str(session), chain.text))
        return True


def make_plugin(config: dict, cleanup=None) -> tuple[plugin_main.Main, FakeContext, Path]:
    temp = tempfile.TemporaryDirectory()
    if cleanup is not None:
        cleanup(temp.cleanup)
    context = FakeContext()
    plugin = plugin_main.Main(context, config)
    plugin.store = plugin_main.PalPanelStore(Path(temp.name) / "palpanel.sqlite3")
    plugin.config = config
    plugin._test_tempdir = temp
    return plugin, context, Path(temp.name)


async def collect(agen):
    return [item async for item in agen]


class CommandAuthorizationTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.plugin, self.context, _ = make_plugin({"allowed_group_id": "20002", "shared_secret": "s" * 32})
        await self.plugin.store.initialize()
        await self.plugin.store.sync_catalog([{"player_uid": "uid-1", "nickname": "玩家甲", "online": True}], "save-a")
        await self.plugin.store.admin_binding("test", "10001", "uid-1", "玩家甲")

    async def test_member_commands_reject_unlisted_group(self):
        outsider = FakeEvent("30003", "10001")
        for run in (
            self.plugin.points,
            lambda e: self.plugin.breeding(e),
            lambda e: self.plugin.bind_confirm(e, "123456"),
        ):
            replies = await collect(run(outsider))
            self.assertEqual(len(replies), 1)
            self.assertIn("只能在配置的 QQ 群中使用", replies[0])
        # Nothing may leave the bot for a rejected /pz either.
        self.assertEqual(self.context.private, [])

    async def test_member_commands_reject_private_chat(self):
        private = FakeEvent("", "10001")
        for run in (self.plugin.points, lambda e: self.plugin.bind_confirm(e, "123456")):
            replies = await collect(run(private))
            self.assertEqual(len(replies), 1)
            self.assertIn("只能在配置的 QQ 群中使用", replies[0])

    async def test_member_commands_accept_whitelisted_group(self):
        member = FakeEvent("20002", "10001")
        self.assertIn("当前积分", (await collect(self.plugin.points(member)))[0])


class BreedingLinkPrivacyTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.plugin, self.context, _ = make_plugin({
            "allowed_group_id": "20002", "shared_secret": "s" * 32,
            "panel_url": "http://127.0.0.1:8080", "panel_public_url": "https://panel.example",
            "ticket_ttl_seconds": 300,
        })
        await self.plugin.store.initialize()
        await self.plugin.store.sync_catalog([{"player_uid": "uid-1", "nickname": "玩家甲", "online": True}], "save-a")
        await self.plugin.store.admin_binding("test", "10001", "uid-1", "玩家甲")

    async def test_group_reply_carries_no_link_and_link_goes_private(self):
        event = FakeEvent("20002", "10001")
        replies = await collect(self.plugin.breeding(event))
        self.assertEqual(len(replies), 1)
        group_text = replies[0]
        self.assertNotIn("ticket=", group_text)
        self.assertNotIn("http", group_text)
        self.assertIn("已私聊发送", group_text)

        self.assertEqual(len(self.context.private), 1)
        session, private_text = self.context.private[0]
        self.assertTrue(session.endswith(":FriendMessage:10001"), session)
        self.assertIn("https://panel.example/breeding?ticket=", private_text)
        # The ticket stored for this account must be the one in the private link.
        query = parse_qs(urlparse(private_text.split("：", 1)[1].split("\n", 1)[0]).query)
        identity = await self.plugin.store.exchange_ticket(query["ticket"][0])
        self.assertEqual(identity["qq_id"], "10001")

    async def test_private_chat_receives_link_directly(self):
        event = FakeEvent("", "10001")
        replies = await collect(self.plugin.breeding(event))
        self.assertEqual(len(replies), 1)
        self.assertIn("breeding?ticket=", replies[0])
        self.assertEqual(self.context.private, [])

    async def test_failed_private_delivery_does_not_leak_link(self):
        self.context.fail_private = True
        event = FakeEvent("20002", "10001")
        replies = await collect(self.plugin.breeding(event))
        self.assertEqual(len(replies), 1)
        self.assertNotIn("ticket=", replies[0])
        self.assertIn("无法向你发送私聊消息", replies[0])
        self.assertIn("/pz", replies[0])

    async def test_missing_private_session_does_not_leak_link(self):
        event = FakeEvent("20002", "10001", origin="")
        replies = await collect(self.plugin.breeding(event))
        self.assertNotIn("ticket=", replies[0])
        self.assertEqual(self.context.private, [])

    async def test_ttl_text_follows_config(self):
        self.plugin.config["ticket_ttl_seconds"] = 30
        event = FakeEvent("", "10001")
        await collect(self.plugin.breeding(event))
        self.plugin.config["ticket_ttl_seconds"] = 7200
        event2 = FakeEvent("", "10001")
        replies = await collect(self.plugin.breeding(event2))
        self.assertIn(" 120 分钟后失效", replies[0])
        self.assertNotIn("5 分钟", replies[0])


class EmptySecretTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.plugin, self.context, _ = make_plugin({
            "allowed_group_id": "20002", "shared_secret": "", "panel_url": "http://127.0.0.1:8080",
        })
        await self.plugin.store.initialize()

    async def test_panel_backed_command_reports_not_configured(self):
        event = FakeEvent("20002", "10001")
        replies = await collect(self.plugin.server_status_command(event))
        self.assertEqual(len(replies), 1)
        self.assertIn("尚未配置共享密钥", replies[0])

    async def test_empty_secret_is_never_signed_or_accepted(self):
        from astrbot_plugin_palpanel.security import MissingSharedSecret, signed_headers, verify_headers

        with self.assertRaises(MissingSharedSecret):
            signed_headers("", "palpanel", "POST", "/api/x", b"{}")
        with self.assertRaises(MissingSharedSecret):
            signed_headers("   ", "palpanel", "POST", "/api/x", b"{}")
        # A signature computed with the empty key must not authenticate.
        headers = {
            "X-PalPanel-Timestamp": "1", "X-PalPanel-Nonce": "n", "X-PalPanel-Signature": "x",
        }
        self.assertFalse(verify_headers("", "POST", "/api/x", headers, b"{}")[0])
        self.assertFalse(verify_headers(None, "POST", "/api/x", headers, b"{}")[0])

    async def test_inbound_api_rejects_empty_secret(self):
        class Request:
            method = "POST"
            path = "/v1/catalog/sync"
            headers = {}

            async def read(self):
                return b"{}"

        with self.assertRaises(plugin_main.web.HTTPUnauthorized):
            await self.plugin._auth_middleware(Request(), lambda _r: None)


class ReservedByCatalogTests(unittest.IsolatedAsyncioTestCase):
    async def test_binding_conflict_message_names_player(self):
        from astrbot_plugin_palpanel.storage import CatalogConflict

        self.plugin, _, _ = make_plugin({"shared_secret": "s" * 32})
        await self.plugin.store.initialize()
        await self.plugin.store.sync_catalog(
            [{"player_uid": "uid-1", "nickname": "玩家甲", "online": True}], "save-a"
        )
        await self.plugin.store.admin_binding("test", "10001", "uid-1", "玩家甲")
        with self.assertRaises(CatalogConflict) as caught:
            await self.plugin.store.admin_binding("test", "10002", "uid-1", "玩家甲")
        self.assertIn("玩家甲", str(caught.exception))
        self.assertIn("uid-1", str(caught.exception))


if __name__ == "__main__":
    unittest.main()
