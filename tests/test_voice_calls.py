#!/usr/bin/env python3
"""PWA voice call core unit test (Alex 2026-12-05 23:40; board
pwa-voice-call-core-20261205)।

Fake DB dependency দিয়ে: briefing/subject, owner gate, Tier C
refuse mapping, confirm বাধ্যতামূলক, push payload-এ শুধু call_id,
auto source API-তে বন্ধ। আসল DB/RLS প্রমাণ live pen-test-এ
(backend/tests/voice_calls_pentest.py, VPS)।
চালানো: python3 -m unittest backend.tests.test_voice_calls -v
"""

import json
import re
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "api"))

import voice_calls as vc

CALL_ID = "123e4567-e89b-12d3-a456-426614174000"
SECRET_RE = re.compile(r"(password|api[_-]?key|secret)", re.IGNORECASE)


class FakeCursor:
    """SQL substring অনুযায়ী canned rows / exception।"""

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

    def rollback(self):
        pass

    def close(self):
        pass


class Harness:
    def __init__(self):
        self.rules = []
        self.sql_log = []
        self.push_calls = []
        vc.init(
            db_connect=lambda: FakeConn(self),
            set_tenant_context=lambda cur, tenant, actor: None,
            close_db=lambda conn: conn.close(),
            send_push=self._send_push,
            api_tenant="adiba", secret_re=SECRET_RE)

    def _send_push(self, title, body, url="/#/alerts", tag="adiba",
                   source="dashboard", created_by="Alex",
                   urgency="normal", kind="alert"):
        self.push_calls.append({"title": title, "body": body,
                                "url": url, "tag": tag,
                                "urgency": urgency, "kind": kind})
        return 200, {"ok": True, "sent": 1, "failed": 0,
                     "subscriptions": 1}

    def briefing_rules(self, decisions=(), blockers=()):
        # ক্রম গুরুত্বপূর্ণ: system-status SQL-এও decision_requests
        # আছে, তাই ওটা আগে মেলাতে হবে।
        self.rules = [
            ("(SELECT count(*) FROM tasks", [(5, 2, 1, 0, 0, 0)]),
            ("FROM decision_requests", list(decisions)),
            ("FROM tasks t JOIN lists", [
                ("mentor-01", "Mentor 01", "চলছে", 3),
                ("mentor-01", "Mentor 01", "সম্পন্ন", 10)]),
            ("FROM blockers", list(blockers)),
        ]


def decision_row(tier="owner", key="dec-test-1"):
    return (key, "owner", "Test সিদ্ধান্ত", "context", None,
            "সুপারিশ", None, tier, "pending", "Adiba", None, None)


class TestBriefingSubject(unittest.TestCase):
    def test_subject_counts(self):
        briefing = {"pending_decisions": [1, 2], "open_blockers": [1]}
        self.assertEqual(vc.subject_for(briefing, "self"),
                         "2টা decision বাকি, 1টা blocker খোলা")

    def test_subject_test_prefix_and_empty(self):
        briefing = {"pending_decisions": [], "open_blockers": []}
        subject = vc.subject_for(briefing, "test")
        self.assertTrue(subject.startswith("TEST call — "))

    def test_pending_decisions_tier_c_not_submittable(self):
        h = Harness()
        h.rules = [("FROM decision_requests",
                    [decision_row("tier_c", "dec-tier-c"),
                     decision_row("owner", "dec-owner")])]
        payload = vc.tool_pending_decisions()
        by_key = {d["request_key"]: d
                  for d in payload["pending_decisions"]}
        self.assertFalse(by_key["dec-tier-c"]["voice_submit_allowed"])
        self.assertTrue(by_key["dec-owner"]["voice_submit_allowed"])

    def test_project_status_mentor_validation(self):
        Harness()
        with self.assertRaises(vc.VoiceError) as ctx:
            vc.tool_project_status("mentor-99")
        self.assertEqual(ctx.exception.status, 400)


class TestCallBriefing(unittest.TestCase):
    def briefing(self):
        return {
            "generated_at": "2026-12-06T00:40:00+06:00",
            "pending_decisions": [
                {"title": f"সিদ্ধান্ত {i}", "tier": "owner"}
                for i in range(7)],
            "open_blockers": [{"title": f"Blocker {i}"}
                              for i in range(5)],
            "projects": [
                {"space_key": "mentor-01", "running": 3,
                 "completed": 10, "blocked_or_parked": 1},
                {"space_key": "mentor-02", "running": 2,
                 "completed": 8, "blocked_or_parked": 0},
                {"space_key": "mentor-03", "running": 1,
                 "completed": 4, "blocked_or_parked": 2}],
            "system": {"running_tasks": 12,
                       "awaiting_approval_tasks": 4,
                       "mama_gate_open": 2, "open_blockers": 5,
                       "pending_decisions": 7,
                       "demo_gate": "LOCKED"},
        }

    def test_briefing_contents_and_caps(self):
        text = vc.compact_briefing_text(self.briefing())
        self.assertLessEqual(len(text), 1800)
        for needle in ("চলমান কাজ 12টা", "অনুমোদন-অপেক্ষা 4টা",
                       "Mama gate খোলা 2টা", "OPEN blocker 5টা",
                       "pending decision 7টা",
                       "Mentor01: চলছে 3, সম্পন্ন 10, blocked 1",
                       "Mentor02: চলছে 2, সম্পন্ন 8, blocked 0",
                       "Mentor03: চলছে 1, সম্পন্ন 4, blocked 2",
                       "Demo Gate: LOCKED",
                       "generated_at: 2026-12-06T00:40:00+06:00"):
            self.assertIn(needle, text)
        # Titles: decision max 5, blocker max 3।
        self.assertIn("সিদ্ধান্ত 4", text)
        self.assertNotIn("সিদ্ধান্ত 5", text)
        self.assertIn("Blocker 2", text)
        self.assertNotIn("Blocker 3", text)

    def test_briefing_long_titles_still_capped(self):
        briefing = self.briefing()
        briefing["pending_decisions"] = [
            {"title": "লম্বা" * 200, "tier": "owner"}] * 5
        briefing["open_blockers"] = [{"title": "বাধা" * 200}] * 3
        text = vc.compact_briefing_text(briefing)
        self.assertLessEqual(len(text), 1800)
        self.assertIn("Demo Gate: LOCKED", text)

    def test_briefing_missing_data_honest(self):
        text = vc.compact_briefing_text({})
        self.assertLessEqual(len(text), 1800)
        self.assertIn("Mentor01: তথ্য briefing-এ নেই", text)
        self.assertIn("Pending decision: নেই", text)
        self.assertIn("Demo Gate: LOCKED", text)
        self.assertIn("generated_at:", text)

    def test_build_purpose_dynamic_variables_has_call_briefing(self):
        purpose = vc.build_purpose("self", "বিষয়", self.briefing())
        dv = purpose["dynamic_variables"]
        self.assertIn("call_briefing", dv)
        self.assertLessEqual(len(dv["call_briefing"]), 1800)
        self.assertIn("Mentor01", dv["call_briefing"])


class TestCreateCall(unittest.TestCase):
    def test_create_test_call_push_only_call_id(self):
        h = Harness()
        h.briefing_rules(decisions=[decision_row()])
        h.rules.append(("create_voice_call", [(
            {"call_id": CALL_ID, "call_key": "vc-test-1",
             "status": "ringing", "deduplicated": False},)]))
        h.rules.append(("voice_call_action", [(
            {"call_id": CALL_ID, "status": "ringing"},)]))
        status, payload = vc.create_call("test")
        self.assertEqual(status, 201)
        self.assertEqual(payload["url"], f"/#/call/{CALL_ID}")
        self.assertEqual(len(h.push_calls), 1)
        push = h.push_calls[0]
        self.assertEqual(push["url"], f"/#/call/{CALL_ID}")
        self.assertEqual(push["tag"], "voice-call")
        # বিষয়ের বিস্তারিত push-এ নয় — শুধু generic test লেখা।
        self.assertNotIn("Test সিদ্ধান্ত", push["title"] + push["body"])
        self.assertIn("TEST", push["title"])

    def test_auto_source_refused_at_api(self):
        Harness()
        for source in ("decision_batch", "blocker", "mama_verdict"):
            with self.assertRaises(vc.VoiceError) as ctx:
                vc.create_call(source)
            self.assertEqual(ctx.exception.status, 400)


class TestSubmitDecision(unittest.TestCase):
    def test_confirm_required(self):
        Harness()
        with self.assertRaises(vc.VoiceError) as ctx:
            vc.submit_decision(CALL_ID, "dec-1", "approve", None, False)
        self.assertEqual(ctx.exception.status, 400)

    def test_tier_c_refused_403(self):
        h = Harness()
        h.rules = [("voice_submit_decision",
                    Exception("tier_c_voice_forbidden"))]
        with self.assertRaises(vc.VoiceError) as ctx:
            vc.submit_decision(CALL_ID, "dec-tier-c", "approve",
                               None, True)
        self.assertEqual(ctx.exception.status, 403)
        self.assertIn("Tier C", ctx.exception.message)

    def test_not_answered_409(self):
        h = Harness()
        h.rules = [("voice_submit_decision",
                    Exception("call_not_answered:ringing"))]
        with self.assertRaises(vc.VoiceError) as ctx:
            vc.submit_decision(CALL_ID, "dec-1", "approve", None, True)
        self.assertEqual(ctx.exception.status, 409)

    def test_secret_note_refused(self):
        Harness()
        with self.assertRaises(vc.VoiceError):
            vc.submit_decision(CALL_ID, "dec-1", "note",
                               "my password is x", True)


class FakeHandler:
    def __init__(self, owner=True, body=None):
        self.owner = owner
        self.body = body or {}
        self.sent = []

    def _require_owner(self):
        if not self.owner:
            self._send_json(403, {"error": "শুধু Alex owner session"})
            return None
        return {"kind": "owner"}

    def _read_json_body(self):
        return self.body

    def _send_json(self, status, payload, extra=None):
        self.sent.append((status, payload))


class TestHandlerOwnerGate(unittest.TestCase):
    def test_agent_or_unauth_blocked_get(self):
        Harness()
        handler = FakeHandler(owner=False)
        vc.handle_get(handler, f"/api/v1/voice-calls/{CALL_ID}", "")
        self.assertEqual(handler.sent[0][0], 403)
        self.assertNotIn("briefing", json.dumps(handler.sent[0][1]))

    def test_agent_or_unauth_blocked_post(self):
        Harness()
        handler = FakeHandler(owner=False,
                              body={"source": "test", "push": False})
        vc.handle_post(handler, "/api/v1/voice-calls")
        self.assertEqual(handler.sent[0][0], 403)

    def test_unknown_tool_404(self):
        Harness()
        handler = FakeHandler(owner=True)
        vc.handle_get(handler, "/api/v1/voice-tools/drop-table", "")
        self.assertEqual(handler.sent[0][0], 404)

    def test_settings_validation(self):
        Harness()
        with self.assertRaises(vc.VoiceError):
            vc.set_settings({"quiet_start": "25:99"})
        with self.assertRaises(vc.VoiceError):
            vc.set_settings({"daily_cap": 999})


if __name__ == "__main__":
    unittest.main()
