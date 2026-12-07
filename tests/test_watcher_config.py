#!/usr/bin/env python3
"""Watcher Settings card unit test (2026-12-06; board
settings-cf-ntfy-card-20261206)। Fake provider; আসল token/topic
কখনো নয় — dummy মান শুধু temp ফাইলে।
চালানো: python3 -m unittest backend.tests.test_watcher_config -v
"""

import json
import os
import stat
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "api"))

import watcher_config as wc

DUMMY_TOKEN = "dummyCFT0ken_for_test_only_1234567890"
DUMMY_TOPIC = "adiba-test-topic-dummy-123456"


class FakeHandler:
    def __init__(self, owner=True, body=None):
        self.owner = owner
        self.body = body or {}
        self.sent = []

    def _require_owner(self):
        if not self.owner:
            self._send_json(403, {"error": "owner only"})
            return None
        return {"kind": "owner"}

    def _read_json_body(self):
        return self.body

    def _send_json(self, status, payload, extra=None):
        self.sent.append((status, payload, extra or {}))


class WatcherCase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.cf_file = os.path.join(self.tmp.name, "cloudflare.token")
        self.topic_file = os.path.join(self.tmp.name, "ntfy-topic")
        self.old = (wc.CF_TOKEN_FILE, wc.NTFY_TOPIC_FILE, wc._cf_verify)
        wc.CF_TOKEN_FILE = self.cf_file
        wc.NTFY_TOPIC_FILE = self.topic_file
        wc._rate.clear()

    def tearDown(self):
        wc.CF_TOKEN_FILE, wc.NTFY_TOPIC_FILE, wc._cf_verify = self.old
        self.tmp.cleanup()

    def write_topic(self):
        with open(self.topic_file, "w") as fh:
            fh.write(DUMMY_TOPIC + "\n")
        os.chmod(self.topic_file, 0o600)


class TestConfigure(WatcherCase):
    def test_verify_active_writes_600_never_echoes(self):
        seen = {}

        def fake_verify(token):
            seen["ok"] = token == DUMMY_TOKEN
            return 200, {"success": True,
                         "result": {"status": "active"}}
        wc._cf_verify = fake_verify
        payload = wc.configure_cloudflare_token(DUMMY_TOKEN, True)
        self.assertEqual(payload, {"ok": True,
                                   "cloudflare_configured": True})
        self.assertNotIn(DUMMY_TOKEN, json.dumps(payload))
        self.assertTrue(seen["ok"])
        mode = stat.S_IMODE(os.stat(self.cf_file).st_mode)
        self.assertEqual(mode, 0o600)
        self.assertTrue(wc.watcher_status()["cloudflare_configured"])

    def test_rejected_token_not_stored_no_echo(self):
        wc._cf_verify = lambda token: (401, None)
        with self.assertRaises(wc.WatcherError) as ctx:
            wc.configure_cloudflare_token(DUMMY_TOKEN, True)
        self.assertEqual(ctx.exception.code, "cloudflare_auth_failed")
        self.assertNotIn(DUMMY_TOKEN, ctx.exception.message)
        self.assertFalse(os.path.exists(self.cf_file))

    def test_inactive_token_not_stored(self):
        wc._cf_verify = lambda token: (
            200, {"success": True, "result": {"status": "disabled"}})
        with self.assertRaises(wc.WatcherError) as ctx:
            wc.configure_cloudflare_token(DUMMY_TOKEN, True)
        self.assertEqual(ctx.exception.code,
                         "cloudflare_token_inactive")
        self.assertFalse(os.path.exists(self.cf_file))

    def test_provider_unreachable_not_stored(self):
        wc._cf_verify = lambda token: (0, None)
        with self.assertRaises(wc.WatcherError) as ctx:
            wc.configure_cloudflare_token(DUMMY_TOKEN, True)
        self.assertEqual(ctx.exception.status, 502)
        self.assertFalse(os.path.exists(self.cf_file))

    def test_confirm_and_format_gates(self):
        wc._cf_verify = lambda token: (200, {"success": True,
                                             "result": {
                                                 "status": "active"}})
        with self.assertRaises(wc.WatcherError):
            wc.configure_cloudflare_token(DUMMY_TOKEN, False)
        with self.assertRaises(wc.WatcherError):
            wc.configure_cloudflare_token("short token!", True)
        with self.assertRaises(wc.WatcherError):
            wc.configure_cloudflare_token(None, True)
        self.assertFalse(os.path.exists(self.cf_file))

    def test_rate_limit(self):
        wc._cf_verify = lambda token: (401, None)
        for _ in range(5):
            with self.assertRaises(wc.WatcherError):
                wc.configure_cloudflare_token(DUMMY_TOKEN, True)
        with self.assertRaises(wc.WatcherError) as ctx:
            wc.configure_cloudflare_token(DUMMY_TOKEN, True)
        self.assertEqual(ctx.exception.status, 429)


class TestStatusAndReveal(WatcherCase):
    def test_status_bool_only(self):
        self.write_topic()
        status = wc.watcher_status()
        self.assertEqual(status, {"cloudflare_configured": False,
                                  "ntfy_topic_configured": True})
        self.assertNotIn(DUMMY_TOPIC, json.dumps(status))

    def test_reveal_requires_confirm(self):
        self.write_topic()
        with self.assertRaises(wc.WatcherError):
            wc.reveal_ntfy_topic(False)
        payload = wc.reveal_ntfy_topic(True)
        self.assertEqual(payload["topic"], DUMMY_TOPIC)
        self.assertTrue(payload["subscribe_url"].endswith(DUMMY_TOPIC))

    def test_reveal_missing_topic_503(self):
        with self.assertRaises(wc.WatcherError) as ctx:
            wc.reveal_ntfy_topic(True)
        self.assertEqual(ctx.exception.status, 503)


class TestHandlers(WatcherCase):
    def test_non_owner_blocked_everywhere(self):
        for path in ("/api/v1/watcher-config/cloudflare",
                     "/api/v1/watcher-config/ntfy-topic"):
            h = FakeHandler(owner=False,
                            body={"api_token": DUMMY_TOKEN,
                                  "confirm": True})
            wc.handle_post(h, path)
            self.assertEqual(h.sent[0][0], 403)
            self.assertNotIn(DUMMY_TOKEN, json.dumps(h.sent))
        h = FakeHandler(owner=False)
        wc.handle_get(h, "/api/v1/watcher-config/status", "")
        self.assertEqual(h.sent[0][0], 403)

    def test_owner_status_and_reveal_no_store(self):
        self.write_topic()
        h = FakeHandler()
        wc.handle_get(h, "/api/v1/watcher-config/status", "")
        self.assertEqual(h.sent[0][0], 200)
        self.assertEqual(h.sent[0][2].get("Cache-Control"), "no-store")
        h = FakeHandler(body={"confirm": True})
        wc.handle_post(h, "/api/v1/watcher-config/ntfy-topic")
        self.assertEqual(h.sent[0][0], 200)
        self.assertEqual(h.sent[0][2].get("Cache-Control"), "no-store")

    def test_unknown_path_404(self):
        h = FakeHandler(body={"confirm": True})
        wc.handle_post(h, "/api/v1/watcher-config/nope")
        self.assertEqual(h.sent[0][0], 404)


if __name__ == "__main__":
    unittest.main()
