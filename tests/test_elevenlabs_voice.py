#!/usr/bin/env python3
"""ElevenLabs VPS live voice unit test (2026-12-06; board
elevenlabs-vps-secure-voice-20261206)। Fake DB + fake provider;
আসল key কখনো নয় — dummy মান শুধু temp ফাইলে।
চালানো: python3 -m unittest backend.tests.test_elevenlabs_voice -v
"""

import json
import os
import re
import stat
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "api"))

import voice_calls as vc

CALL_ID = "123e4567-e89b-12d3-a456-426614174000"
DUMMY = "sk_dummykeyfortestonly1234567890"


class FakeCursor:
    def __init__(self, harness):
        self.harness = harness
        self.description = True
        self._rows = []

    def execute(self, sql, params=None):
        for needle, result in self.harness.rules:
            if needle in sql:
                self._rows = result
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

    def rollback(self):
        pass

    def close(self):
        pass


class Harness:
    def __init__(self, call=("answered", "test",
                                   "TEST call — subject", {})):
        self.rules = [("FROM voice_calls", [call] if call else [])]
        vc.init(db_connect=lambda: FakeConn(self),
                set_tenant_context=lambda c, t, a: None,
                close_db=lambda conn: conn.close(),
                send_push=lambda *a, **k: (200, {"sent": 0}),
                api_tenant="adiba",
                secret_re=re.compile(r"(secret|api[_-]?key)", re.I))
        vc._voice_rate.clear()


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
        self.sent.append((status, payload))


class ElevenLabsCase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.key_file = os.path.join(self.tmp.name, "elevenlabs.key")
        self.old_key_file = vc.ELEVENLABS_KEY_FILE
        self.old_get = vc._elevenlabs_get
        vc.ELEVENLABS_KEY_FILE = self.key_file

    def tearDown(self):
        vc.ELEVENLABS_KEY_FILE = self.old_key_file
        vc._elevenlabs_get = self.old_get
        self.tmp.cleanup()

    def write_key(self):
        with open(self.key_file, "w") as fh:
            fh.write(DUMMY + "\n")
        os.chmod(self.key_file, 0o600)


class TestSignedUrl(ElevenLabsCase):
    def test_missing_key_honest_503(self):
        Harness()
        with self.assertRaises(vc.VoiceError) as ctx:
            vc.signed_url_for_call(CALL_ID)
        self.assertEqual(ctx.exception.status, 503)
        self.assertEqual(ctx.exception.code, "voice_not_configured")

    def test_answered_call_gets_signed_url_key_never_returned(self):
        Harness()
        self.write_key()
        seen = {}

        def fake_get(path, key):
            seen["path"] = path
            seen["key_ok"] = key == DUMMY
            return 200, {"signed_url":
                         "wss://api.elevenlabs.io/v1/convai/"
                         "conversation?agent_id=x&token=t"}
        vc._elevenlabs_get = fake_get
        payload = vc.signed_url_for_call(CALL_ID)
        self.assertTrue(payload["signed_url"].startswith("wss://"))
        self.assertNotIn(DUMMY, json.dumps(payload))
        self.assertTrue(seen["key_ok"])
        self.assertIn(vc.ELEVENLABS_AGENT_ID, seen["path"])

    def test_signed_url_live_briefing_refresh(self):
        snapshot = {"generated_at": "2026-12-05T00:00:00+06:00",
                    "pending_decisions": [{"title": "পুরনো সিদ্ধান্ত"}],
                    "open_blockers": [], "projects": [], "system": {}}
        h = Harness(call=("answered", "self", "বিষয়", snapshot))
        h.rules += [
            ("(SELECT count(*) FROM tasks", [(9, 3, 1, 0, 1, 0)]),
            ("FROM decision_requests",
             [("dec-live", "owner", "তাজা সিদ্ধান্ত", "c", None,
               "r", None, "owner", "pending", "Adiba", None, None)]),
            ("FROM tasks t JOIN lists",
             [("mentor-01", "Mentor 01", "চলছে", 2)]),
            ("FROM blockers", []),
        ]
        self.write_key()
        vc._elevenlabs_get = lambda path, key: (
            200, {"signed_url": "wss://api.elevenlabs.io/x"})
        payload = vc.signed_url_for_call(CALL_ID)
        self.assertEqual(payload["briefing_source"], "live")
        self.assertGreaterEqual(payload["briefing_refresh_ms"], 0)
        briefing = payload["purpose"]["dynamic_variables"][
            "call_briefing"]
        self.assertIn("তাজা সিদ্ধান্ত", briefing)
        self.assertNotIn("পুরনো সিদ্ধান্ত", briefing)
        self.assertIn("চলমান কাজ 9টা", briefing)
        self.assertLessEqual(len(briefing), 1800)

    def test_signed_url_snapshot_fallback_on_db_fail(self):
        snapshot = {"generated_at": "2026-12-05T00:00:00+06:00",
                    "pending_decisions": [{"title": "পুরনো সিদ্ধান্ত"}],
                    "open_blockers": [], "projects": [], "system": {}}
        Harness(call=("answered", "self", "বিষয়", snapshot))
        # briefing query-তে কোনো rule নেই -> system rows খালি ->
        # live build ব্যর্থ -> snapshot fallback, call ভাঙে না।
        self.write_key()
        vc._elevenlabs_get = lambda path, key: (
            200, {"signed_url": "wss://api.elevenlabs.io/x"})
        payload = vc.signed_url_for_call(CALL_ID)
        self.assertEqual(payload["briefing_source"], "snapshot")
        briefing = payload["purpose"]["dynamic_variables"][
            "call_briefing"]
        self.assertIn("পুরনো সিদ্ধান্ত", briefing)
        self.assertIn("generated_at: 2026-12-05", briefing)

    def test_not_answered_409(self):
        Harness(call=("ringing", "test", "TEST call", {}))
        self.write_key()
        with self.assertRaises(vc.VoiceError) as ctx:
            vc.signed_url_for_call(CALL_ID)
        self.assertEqual(ctx.exception.status, 409)

    def test_provider_auth_failed_no_echo(self):
        Harness()
        self.write_key()
        vc._elevenlabs_get = lambda path, key: (401, None)
        with self.assertRaises(vc.VoiceError) as ctx:
            vc.signed_url_for_call(CALL_ID)
        self.assertEqual(ctx.exception.code,
                         "voice_provider_auth_failed")
        self.assertNotIn(DUMMY, ctx.exception.message)

    def test_rate_limit(self):
        Harness()
        self.write_key()
        vc._elevenlabs_get = lambda path, key: (
            200, {"signed_url": "wss://api.elevenlabs.io/x"})
        for _ in range(10):
            vc.signed_url_for_call(CALL_ID)
        with self.assertRaises(vc.VoiceError) as ctx:
            vc.signed_url_for_call(CALL_ID)
        self.assertEqual(ctx.exception.status, 429)


class TestKeyConfig(ElevenLabsCase):
    def test_configure_writes_600_and_never_echoes(self):
        Harness()
        vc._elevenlabs_get = lambda path, key: (200, {"tier": "x"})
        payload = vc.configure_voice_key(DUMMY, True)
        self.assertEqual(payload, {"ok": True, "configured": True,
                                   "agent_id": vc.ELEVENLABS_AGENT_ID})
        mode = stat.S_IMODE(os.stat(self.key_file).st_mode)
        self.assertEqual(mode, 0o600)
        self.assertTrue(vc.voice_key_status()["configured"])
        self.assertNotIn(DUMMY, json.dumps(vc.voice_key_status()))

    def test_configure_write_only_dir_no_false_error(self):
        # Regression 2026-12-06: key dir 0730 (wx, no r) হলে dir
        # fsync-এর O_RDONLY open ব্যর্থ হতো আর save সফল হলেও
        # "সংরক্ষণের জায়গা প্রস্তুত নয়" error দেখাত।
        Harness()
        vc._elevenlabs_get = lambda path, key: (200, {"tier": "x"})
        directory = os.path.dirname(self.key_file)
        os.chmod(directory, 0o300)
        try:
            payload = vc.configure_voice_key(DUMMY, True)
        finally:
            os.chmod(directory, 0o700)
        self.assertTrue(payload["configured"])
        self.assertTrue(vc.voice_key_status()["configured"])

    def test_rejected_key_not_stored(self):
        Harness()
        vc._elevenlabs_get = lambda path, key: (401, None)
        with self.assertRaises(vc.VoiceError):
            vc.configure_voice_key(DUMMY, True)
        self.assertFalse(os.path.exists(self.key_file))

    def test_confirm_required_and_format(self):
        Harness()
        vc._elevenlabs_get = lambda path, key: (200, {})
        with self.assertRaises(vc.VoiceError):
            vc.configure_voice_key(DUMMY, False)
        with self.assertRaises(vc.VoiceError):
            vc.configure_voice_key("short", True)
        self.assertFalse(os.path.exists(self.key_file))

    def test_handler_owner_gate(self):
        Harness()
        handler = FakeHandler(owner=False,
                              body={"api_key": DUMMY, "confirm": True})
        vc.handle_post(handler, "/api/v1/voice-calls/key-config")
        self.assertEqual(handler.sent[0][0], 403)
        self.assertFalse(os.path.exists(self.key_file))
        handler = FakeHandler(owner=False)
        vc.handle_post(handler,
                       f"/api/v1/voice-calls/{CALL_ID}/signed-url")
        self.assertEqual(handler.sent[0][0], 403)


class TestFrontendContract(unittest.TestCase):
    def test_csp_and_frontend(self):
        app = (ROOT / "api" / "app.py").read_text()
        self.assertIn("connect-src 'self' wss://api.elevenlabs.io", app)
        self.assertIn("script-src 'self'", app)
        voice = (ROOT / "api" / "voice-call.js").read_text()
        self.assertIn("/signed-url", voice)
        self.assertIn("user_audio_chunk", voice)
        self.assertIn("voice_not_configured", voice)
        self.assertNotIn("xi-api-key", voice)
        dash = (ROOT / "api" / "dashboard.js").read_text()
        self.assertIn("voice-key-input", dash)
        self.assertIn("/api/v1/voice-calls/key-config", dash)
        self.assertIn('type="password"', dash)


if __name__ == "__main__":
    unittest.main()
