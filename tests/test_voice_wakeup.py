#!/usr/bin/env python3
"""Live voice fix backend unit test (Alex 2026-12-06; board
live-voice-mic-latency-wakeup-20261206)।

Purpose payload contract (সব source), push-এ purpose subject,
auto wake-up internal পথ (actor Adiba-system, HTTP-তে বন্ধ),
signed-url cap নিজের call বাদ, worker decide() প্রার্থী/dedupe,
migration 0056 guard। আসল DB guard প্রমাণ live pen-test-এ
(backend/tests/voice_wakeup_pentest.py, VPS)।
চালানো: python3 -m unittest backend.tests.test_voice_wakeup -v
"""

import json
import re
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "api"))
sys.path.insert(0, str(ROOT / "worker"))

import voice_calls as vc
import voice_wakeup as vw

CALL_ID = "123e4567-e89b-12d3-a456-426614174000"
SECRET_RE = re.compile(r"(password|api[_-]?key|secret)", re.IGNORECASE)

BRIEFING = {
    "pending_decisions": [
        {"request_key": "dec-1", "title": "Demo gate সিদ্ধান্ত",
         "tier": "tier_c"},
        {"request_key": "dec-2", "title": "Budget সিদ্ধান্ত",
         "tier": "owner"}],
    "open_blockers": [{"title": "VPS tunnel blocker"}],
}


class FakeCursor:
    def __init__(self, harness):
        self.harness = harness
        self.description = True
        self._rows = []

    def execute(self, sql, params=None):
        self.harness.sql_log.append((sql, params))
        for needle, result in self.harness.rules:
            if needle in sql:
                if isinstance(result, Exception):
                    raise result
                self._rows = result(params) if callable(result) \
                    else result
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
    def __init__(self):
        self.rules = []
        self.sql_log = []
        self.actors = []
        self.push_calls = []
        vc.init(
            db_connect=lambda: FakeConn(self),
            set_tenant_context=lambda cur, tenant, actor:
                self.actors.append(actor),
            close_db=lambda conn: conn.close(),
            send_push=self._send_push,
            api_tenant="adiba", secret_re=SECRET_RE)
        vc._voice_rate.clear()

    def _send_push(self, title, body, url="/#/alerts", tag="adiba",
                   source="dashboard", created_by="Alex",
                   urgency="normal", kind="alert"):
        self.push_calls.append({"title": title, "body": body,
                                "url": url, "tag": tag,
                                "created_by": created_by,
                                "urgency": urgency, "kind": kind})
        return 200, {"ok": True, "sent": 1, "failed": 0,
                     "subscriptions": 1}

    def briefing_rules(self):
        self.rules = [
            ("(SELECT count(*) FROM tasks", [(5, 2, 1, 1, 2, 1)]),
            ("FROM decision_requests", [
                ("dec-1", "owner", "Demo gate সিদ্ধান্ত", "ctx", None,
                 "সুপারিশ", None, "tier_c", "pending", "Adiba",
                 None, None)]),
            ("FROM tasks t JOIN lists", []),
            ("FROM blockers", [
                ("VPS tunnel blocker", "Backend", "১", "fix", None)]),
        ]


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


class TestPurpose(unittest.TestCase):
    def test_contract_all_sources(self):
        subjects = {
            "test": "TEST call — 1টা blocker খোলা",
            "self": "1টা blocker খোলা",
            "manual": "Mentor 02 অগ্রগতি",
            "decision_batch": "2টা decision বাকি — প্রথমটা: X",
            "blocker": "1টা blocker overdue — Y",
            "mama_verdict": "Mama verdict এসেছে — mentor-02 spec: PASS",
        }
        for source, subject in subjects.items():
            purpose = vc.build_purpose(source, subject, BRIEFING)
            self.assertEqual(
                set(purpose),
                {"kind", "subject", "context_summary",
                 "first_message_bn", "dynamic_variables"}, source)
            self.assertEqual(purpose["subject"], subject)
            dv = purpose["dynamic_variables"]
            self.assertEqual(dv["call_subject"], subject)
            self.assertEqual(dv["call_context"],
                             purpose["context_summary"])
            self.assertTrue(dv["call_purpose"])
            self.assertEqual(dv["call_source"], source)
            self.assertEqual(dv["pending_decision_count"], "2")
            self.assertEqual(dv["open_blocker_count"], "1")
            first = purpose["first_message_bn"]
            self.assertIn("বস, আমি আদিবা", first)
            if source == "test":
                self.assertIn(subject, first)
                self.assertIn("test call", first)
            elif source in ("self", "manual"):
                # Dashboard/manual call (Alex live test 2026-12-06
                # 21:56): greeting only — subject/blocker ঘোষণা নয়,
                # বস বললেই উত্তর (mismatch root cause fix)।
                self.assertEqual(
                    first,
                    "বস, আমি আদিবা, শুনছি। বলুন, কী জানতে চান?")
                self.assertNotIn(subject, first)
                self.assertNotIn("call করেছি", first)
            else:
                self.assertIn(subject, first)
                self.assertIn("call করেছি", first)

    def test_kinds_distinct(self):
        kinds = {vc.build_purpose(s, "x", {})["kind"]
                 for s in vc.SOURCES}
        self.assertEqual(len(kinds), len(vc.SOURCES))

    def test_context_from_briefing_truth(self):
        purpose = vc.build_purpose("decision_batch", "s", BRIEFING)
        ctx = purpose["context_summary"]
        self.assertIn("2টা pending decision", ctx)
        self.assertIn("Demo gate সিদ্ধান্ত", ctx)
        self.assertIn("1টা OPEN blocker", ctx)
        self.assertIn("VPS tunnel blocker", ctx)
        # Tier C: শুধু জানানো, approval নয় — context-এই স্পষ্ট।
        self.assertIn("Tier C", ctx)
        self.assertIn("লিখিত confirm", ctx)

    def test_empty_briefing_no_invented_facts(self):
        purpose = vc.build_purpose("self", "system অবস্থা", {})
        self.assertIn("কোনো pending decision", 
                      purpose["context_summary"])
        self.assertEqual(
            purpose["dynamic_variables"]["pending_decision_count"],
            "0")


class TestCreateCallPurpose(unittest.TestCase):
    def test_owner_create_push_subject_and_purpose(self):
        h = Harness()
        h.briefing_rules()
        h.rules.insert(0, ("create_voice_call", [(
            {"call_id": CALL_ID, "call_key": "vc-test-1",
             "status": "ringing", "deduplicated": False},)]))
        h.rules.insert(0, ("voice_call_action", [(
            {"call_id": CALL_ID, "status": "ringing"},)]))
        status, payload = vc.create_call("test")
        self.assertEqual(status, 201)
        self.assertEqual(payload["purpose"]["kind"], "test_call")
        self.assertEqual(payload["purpose"]["subject"],
                         payload["subject"])
        self.assertEqual(len(h.push_calls), 1)
        # Push-এ purpose subject (Alex নির্দেশ 2026-12-06)।
        self.assertIn(payload["subject"], h.push_calls[0]["body"])
        self.assertEqual(h.push_calls[0]["kind"], "voice_call")
        self.assertEqual(h.push_calls[0]["url"],
                         f"/#/call/{CALL_ID}")

    def test_auto_source_http_refused(self):
        Harness()
        handler = FakeHandler(body={"source": "decision_batch"})
        vc.handle_post(handler, "/api/v1/voice-calls")
        self.assertEqual(handler.sent[0][0], 400)
        with self.assertRaises(vc.VoiceError):
            vc.create_call("blocker")

    def test_create_auto_call_actor_and_push(self):
        h = Harness()
        h.rules = [
            ("create_voice_call", [(
                {"call_id": CALL_ID, "call_key": "vc-auto-1",
                 "status": "ringing", "deduplicated": False},)]),
            ("voice_call_action", [(
                {"call_id": CALL_ID, "status": "ringing"},)]),
        ]
        subject = "1টা decision বাকি — প্রথমটা: Budget"
        status, payload = vc.create_auto_call(
            "decision_batch", subject, briefing=BRIEFING,
            decision_keys=["dec-2"])
        self.assertEqual(status, 201)
        self.assertEqual(payload["purpose"]["kind"],
                         "pending_decisions")
        # Audit actor সত্য: Adiba-system, Alex সাজা নয়।
        self.assertTrue(h.actors)
        self.assertEqual(set(h.actors), {"Adiba-system"})
        self.assertIn(subject, h.push_calls[0]["body"])
        self.assertEqual(h.push_calls[0]["created_by"],
                         "Adiba-system")

    def test_create_auto_call_rejects_owner_source(self):
        Harness()
        with self.assertRaises(vc.VoiceError):
            vc.create_auto_call("self", "x", briefing={})

    def test_get_call_purpose(self):
        h = Harness()
        h.briefing_rules()
        h.rules.insert(0, ("FROM voice_calls", [(
            CALL_ID, "vc-auto-1", "blocker",
            "1টা blocker overdue — Y", "ringing", "text",
            BRIEFING, [], None, 0, 1, None, None, None, None,
            None)]))
        payload = vc.get_call(CALL_ID)
        self.assertEqual(payload["purpose"]["kind"], "blocker_alert")
        self.assertEqual(payload["purpose"]["subject"],
                         "1টা blocker overdue — Y")
        self.assertIn("call_context",
                      payload["purpose"]["dynamic_variables"])


class TestSignedUrlGuard(unittest.TestCase):
    def _harness(self, today_count):
        h = Harness()
        h.rules = [
            ("count(*) FROM voice_calls", [(today_count,)]),
            ("FROM voice_call_settings", [(
                True, "23:00:00", "07:00:00", 120, 5, 30, True,
                None)]),
            ("FROM voice_calls", [(
                "answered", "decision_batch", "2টা decision বাকি",
                BRIEFING)]),
        ]
        return h

    def test_cap_excludes_self_last_call_answerable(self):
        # Cap 5, আজ অন্য auto call 4টা + এইটা = ৫ম call: answer
        # আটকাবে না (key না থাকায় 503 পর্যন্ত পৌঁছাবে)।
        h = self._harness(today_count=4)
        old_quiet = vc._quiet_now
        vc._quiet_now = lambda settings: False
        old_key = vc.ELEVENLABS_KEY_FILE
        vc.ELEVENLABS_KEY_FILE = "/nonexistent/elevenlabs.key"
        try:
            with self.assertRaises(vc.VoiceError) as ctx:
                vc.signed_url_for_call(CALL_ID)
        finally:
            vc._quiet_now = old_quiet
            vc.ELEVENLABS_KEY_FILE = old_key
        self.assertEqual(ctx.exception.code, "voice_not_configured")
        count_sql = [sql for sql, _ in h.sql_log
                     if "count(*) FROM voice_calls" in sql][0]
        self.assertIn("id <> %s::uuid", count_sql)

    def test_cap_reached_still_refused(self):
        self._harness(today_count=5)
        old_quiet = vc._quiet_now
        vc._quiet_now = lambda settings: False
        try:
            with self.assertRaises(vc.VoiceError) as ctx:
                vc.signed_url_for_call(CALL_ID)
        finally:
            vc._quiet_now = old_quiet
        self.assertEqual(ctx.exception.code, "daily_cap_reached")

    def test_disabled_and_quiet_refused(self):
        h = Harness()
        h.rules = [
            ("FROM voice_call_settings", [(
                False, "23:00:00", "07:00:00", 120, 5, 30, True,
                None)]),
            ("FROM voice_calls", [(
                "answered", "blocker", "s", {})]),
        ]
        with self.assertRaises(vc.VoiceError) as ctx:
            vc.signed_url_for_call(CALL_ID)
        self.assertEqual(ctx.exception.code, "auto_call_disabled")


class TestWorkerDecide(unittest.TestCase):
    def test_decision_priority_and_subject(self):
        cand = vw.decide(
            [("dec-1", "Budget", "owner")],
            [("B-1", "Tunnel")],
            [("mentor-02", "spec", "PASS")], [])
        self.assertEqual(cand[0], "decision_batch")
        self.assertIn("Budget", cand[1])
        self.assertEqual(cand[2], ["dec-1"])

    def test_tier_c_subject_says_inform_only(self):
        cand = vw.decide([("dec-1", "Demo", "tier_c")], [], [], [])
        self.assertIn("Tier C আছে — শুধু জানানো", cand[1])

    def test_same_decisions_not_recalled_blocker_next(self):
        recent = [("decision_batch", "old subject", ["dec-1"])]
        cand = vw.decide([("dec-1", "Budget", "owner")],
                         [("B-1", "Tunnel")], [], recent)
        self.assertEqual(cand[0], "blocker")

    def test_new_decision_recalled(self):
        recent = [("decision_batch", "old", ["dec-1"])]
        cand = vw.decide(
            [("dec-1", "Budget", "owner"),
             ("dec-2", "New", "owner")], [], [], recent)
        self.assertEqual(cand[0], "decision_batch")

    def test_duplicate_subject_skipped(self):
        cand = vw.decide([], [("B-1", "Tunnel")], [],
                         [("blocker",
                           "1টা blocker overdue — Tunnel", [])])
        self.assertIsNone(cand)

    def test_mama_verdict_candidate(self):
        cand = vw.decide([], [], [("mentor-02", "spec", "PASS")], [])
        self.assertEqual(cand[0], "mama_verdict")
        self.assertIn("PASS", cand[1])

    def test_nothing_no_call(self):
        self.assertIsNone(vw.decide([], [], [], []))


class TestMigration0056(unittest.TestCase):
    def test_guards_and_enable(self):
        sql = (ROOT / "migrations" /
               "0056_voice_wakeup_guards.sql").read_text()
        for needle in ("cooldown_active", "duplicate_purpose",
                       "auto_call_disabled", "quiet_hours",
                       "daily_cap_reached", "enabled = TRUE",
                       "'23:00'", "'07:00'", "120", "daily_cap = 5"):
            self.assertIn(needle, sql)
        runner = (ROOT / "migrations" /
                  "apply_migrations.py").read_text()
        self.assertIn('"0056", "voice_wakeup_guards"', runner)
        down = (ROOT / "migrations" /
                "0056_voice_wakeup_guards_down.sql").read_text()
        self.assertIn("enabled = FALSE", down)

    def test_no_secret_in_new_files(self):
        for path in (ROOT / "api" / "voice_calls.py",
                     ROOT / "worker" / "voice_wakeup.py"):
            text = path.read_text()
            self.assertIsNone(re.search(
                r"sk-[A-Za-z0-9]{20,}", text), str(path))


if __name__ == "__main__":
    unittest.main()
