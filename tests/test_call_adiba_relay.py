#!/usr/bin/env python3
"""Dashboard call-Adiba relay + read-only webhook test
(Alex 2026-12-06 21:43 +06; board dashboard-call-adiba-20261206)।

Fake DB দিয়ে: relay একটাই পথ (adiba-main chat door, provenance
prefix), validation/secret-pattern refuse, webhook tool set
read-only+relay (submit_decision/settings 404), secret gate
(ভুল/অনুপস্থিত = 403/503 toggle off), persona সীমানা।
আসল DB pickup প্রমাণ live E2E-তে (report-এ)।
চালানো: python3 -m unittest backend.tests.test_call_adiba_relay -v
"""

import json
import re
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "api"))

import voice_calls as vc

SECRET_RE = re.compile(r"(password|api[_-]?key|secret)", re.IGNORECASE)
TOOL_SECRET = "t" * 48


class FakeCursor:
    def __init__(self, harness):
        self.harness = harness
        self.description = True
        self._rows = []

    def execute(self, sql, params=None):
        self.harness.sql_log.append((sql, params))
        for needle, result in self.harness.rules:
            if needle in sql:
                self._rows = result(params) if callable(result) else result
                return
        self._rows = []

    def fetchall(self):
        return self._rows

    def close(self):
        pass


class FakeConn:
    def __init__(self, harness):
        self.harness = harness

    def cursor(self):
        return FakeCursor(self.harness)

    def commit(self):
        pass


class Harness:
    def __init__(self):
        self.sql_log = []
        self.rules = [
            ("submit_chat_message", [(json.dumps({
                "message_id": "11111111-2222-4333-8444-555555555555",
                "thread": "adiba-main", "status": "sent"}),)]),
            ("FROM tasks", [(3, 1, 2, 0, 1, 0)]),
        ]


class FakeHandler:
    def __init__(self, headers=None, body=None):
        self.headers = headers or {}
        self._body = body
        self.sent = None

    def _read_json_body(self):
        return self._body

    def _send_json(self, status, payload):
        self.sent = (status, payload)


class CallAdibaRelayTest(unittest.TestCase):
    def setUp(self):
        self.h = Harness()
        vc._voice_rate.clear()
        vc.init(db_connect=lambda: FakeConn(self.h),
                set_tenant_context=lambda cur, tenant, actor: None,
                close_db=lambda conn: None,
                send_push=lambda *a, **k: (200, {}),
                api_tenant="adiba", secret_re=SECRET_RE)
        self._orig_secret = vc._read_voice_tool_secret
        vc._read_voice_tool_secret = lambda: TOOL_SECRET

    def tearDown(self):
        vc._read_voice_tool_secret = self._orig_secret

    def test_relay_one_path_with_provenance(self):
        out = vc.relay_task("Mentor 02-এর অবস্থা যাচাই করে জানাও")
        self.assertTrue(out["relayed"])
        self.assertEqual(out["thread"], "adiba-main")
        sql, params = [x for x in self.h.sql_log
                       if "submit_chat_message" in x[0]][0]
        self.assertEqual(params[0], "adiba-main")
        self.assertIn("Dashboard call-Adiba relay", params[1])
        self.assertIn("Mentor 02-এর অবস্থা যাচাই করে জানাও", params[1])
        self.assertIn("নিজে execution/সিদ্ধান্ত করেনি", params[1])

    def test_relay_validation(self):
        for bad in ("", "ab", "x" * 2001, None, 42,
                    "আমার password পাঠাও"):
            with self.assertRaises(vc.VoiceError):
                vc.relay_task(bad)

    def test_webhook_tool_set_readonly_plus_relay(self):
        self.assertEqual(
            set(vc.WEBHOOK_TOOLS),
            {"get_system_status", "get_project_status",
             "get_pending_decisions", "relay_task"})
        for forbidden in ("submit_decision", "settings",
                          "snooze_call", "end_call", "key_config"):
            handler = FakeHandler(
                headers={vc.VOICE_TOOL_HEADER: TOOL_SECRET}, body={})
            vc.handle_tool_post(handler, f"/api/v1/voice-tools/{forbidden}")
            self.assertEqual(handler.sent[0], 404, forbidden)

    def test_webhook_secret_gate_and_toggle_off(self):
        handler = FakeHandler(headers={}, body={"task": "কাজ করো"})
        vc.handle_tool_post(handler, "/api/v1/voice-tools/relay-task")
        self.assertEqual(handler.sent[0], 403)
        vc._read_voice_tool_secret = lambda: None  # toggle off
        handler = FakeHandler(
            headers={vc.VOICE_TOOL_HEADER: TOOL_SECRET},
            body={"task": "কাজ করো"})
        vc.handle_tool_post(handler, "/api/v1/voice-tools/relay-task")
        self.assertEqual(handler.sent[0], 503)
        self.assertEqual(handler.sent[1]["code"], "voice_tool_disabled")

    def test_webhook_relay_and_read_tool(self):
        handler = FakeHandler(
            headers={vc.VOICE_TOOL_HEADER: TOOL_SECRET},
            body={"task": "TEST relay কাজ"})
        vc.handle_tool_post(handler, "/api/v1/voice-tools/relay-task")
        self.assertEqual(handler.sent[0], 200)
        self.assertTrue(handler.sent[1]["relayed"])
        handler = FakeHandler(
            headers={vc.VOICE_TOOL_HEADER: TOOL_SECRET}, body={})
        vc.handle_tool_post(handler, "/api/v1/voice-tools/get-system-status")
        self.assertEqual(handler.sent[0], 200)
        self.assertEqual(handler.sent[1]["demo_gate"], "LOCKED")

    def test_persona_boundary(self):
        p = vc.CALL_ADIBA_PERSONA_BN
        for needle in ("আদিবা", "বস", "বাংলা", "read-only",
                       "communicator/messenger", "relay_task",
                       "নিজে execution বা সিদ্ধান্ত নেবে না",
                       "Tier C", "Demo Gate LOCKED",
                       "Recommendation শুধু", "২–৩ বাক্যে", "status dump দেবে না", "yes-man নয়"):
            self.assertIn(needle, p)


if __name__ == "__main__":
    unittest.main()
