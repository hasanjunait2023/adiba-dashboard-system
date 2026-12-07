"""All-agents hub backend regression (2026-12-05)।

Dashboard payload-এ owner-only cross_tasks + tenant_overview counts;
agent principal-এ খালি list (অন্য tenant ফাঁস নয়); owner DB ব্যর্থ
হলে dashboard fail-closed (None -> 503), অর্ধেক hub নয়।
Owner->tenant chat পথ: বিদ্যমান cross_tasks bus-ই (নতুন endpoint
নয়) — owner task:delegate দিয়ে create, receiver read:own/write:own।
আসল DB/RLS আচরণের প্রমাণ cross_task_pentest.sh + owner view pentest।
"""

import sys
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

BACKEND = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND / "api"))
import app  # noqa: E402

AGENT = {"kind": "agent", "tenant": "brother", "agent": "brother-main",
         "actor": "brother-main",
         "scopes": frozenset({"read:own", "write:own", "read:all"}),
         "token_id": "1", "rate_limit_per_min": 120}


class FakeCursor:
    def __init__(self, conn):
        self.conn = conn
        self.description = None
        self._rows = []

    def execute(self, sql, params=None):
        self.conn.calls.append((sql, params))
        if "oldest_pending_at" in sql:
            # SQL aggregate (accuracy fix): LIMIT 200 payload-এ
            # নেই এমন ৭ ঘণ্টা পুরনো pending-ও এখানে ধরা পড়ে।
            self.description = [(c,) for c in (
                "tenant_id", "cross_in_pending_live",
                "oldest_pending_at")]
            self._rows = [("brother", 3, datetime.now(timezone.utc)
                           - timedelta(hours=7))]
        elif "spaces_count" in sql:
            # tenant_live (0032) — cross_tasks subquery আছে বলে
            # cross branch-এর আগে ধরতে হবে।
            self.description = [(c,) for c in (
                "tenant_id", "spaces_count", "lists_count",
                "teams_count", "agent_cards_count", "tokens_active",
                "chat_threads_count", "chat_messages_count",
                "presence_status", "last_heartbeat_at", "is_online",
                "last_activity_at")]
            self._rows = [("brother", 1, 1, 1, 1, 1, 0, 0,
                           "offline", None, False, None)]
        elif "SELECT slug FROM tenants" in sql:
            self.description = [("slug",)]
            self._rows = [("brother",)]
        elif "FROM chat_threads ct" in sql:
            self.description = [(c,) for c in (
                "tenant_id", "thread_key", "name", "agent_name",
                "agent_key", "agent_presence_status",
                "agent_last_heartbeat_at", "agent_is_online",
                "pending_count", "unread_count")]
            self._rows = []
        elif "FROM cross_tasks" in sql and "GROUP BY" not in sql:
            self.description = [(c,) for c in (
                "id", "from_tenant", "from_agent", "to_tenant",
                "to_agent", "title", "body", "status", "created_at",
                "updated_at", "decided_at", "decided_by")]
            self._rows = [("x1", "adiba", "alex", "brother",
                           "brother-main", "hello", "body", "pending",
                           None, None, None, None)]
        elif "FROM tenants t" in sql:
            self.description = [(c,) for c in (
                "tenant_id", "slug", "display_name", "kind", "status",
                "agents", "agents_active", "tasks_total", "tasks_open",
                "tasks_running", "tasks_blocked", "tasks_done",
                "decisions_pending", "blockers_open", "chat_pending",
                "cross_in_total", "cross_in_pending", "cross_out_total",
                "cross_out_pending")]
            self._rows = [("brother", "brother", "Brother", "family",
                           "active", 1, 1, 3, 2, 1, 0, 1, 0, 0, 0,
                           1, 1, 0, 0)]
        elif "summary_age_seconds" in sql:
            self.description = [("tenant_id",), ("slug",),
                                ("summary_age_seconds",), ("refreshed_at",)]
            self._rows = []
        elif "FROM agent_cards" in sql:
            self.description = [(c,) for c in (
                "tenant_id", "agent_key", "card", "card_version",
                "updated_at")]
            self._rows = [("brother", "brother-main",
                           {"skills": ["analysis"]}, "1.0", None)]
        elif "FROM tenant_sharing_grants" in sql:
            self.description = [(c,) for c in (
                "grantor_tenant_id", "grantee_tenant_id", "scope_table",
                "access_level", "expires_at")]
            self._rows = []
        elif "FROM agent_tokens" in sql:
            self.description = [(c,) for c in (
                "tenant_id", "agent_key", "scopes", "status")]
            self._rows = [("brother", "brother-main",
                           ["read:own"], "active")]
        elif "FROM cross_task_pair_blocks" in sql:
            self.description = [("tenant_a",), ("tenant_b",)]
            self._rows = []

    def fetchall(self):
        return self._rows

    def close(self):
        pass


class FakeConn:
    def __init__(self):
        self.calls = []

    def cursor(self):
        return FakeCursor(self)

    def close(self):
        pass


class TestHubPayload(unittest.TestCase):
    def test_agent_gets_empty_hub_without_db(self):
        payload = {}
        with mock.patch.object(app, "db_connect",
                               side_effect=AssertionError("DB নয়")):
            self.assertTrue(app._attach_hub_payload(payload, AGENT))
        self.assertEqual(payload["cross_tasks"], [])
        self.assertEqual(payload["tenant_overview"], [])

    def test_owner_hub_owner_view_all_read_only(self):
        conn = FakeConn()
        with mock.patch.object(app, "db_connect", return_value=conn):
            hub = app.fetch_hub_payload()
        self.assertEqual(hub["cross_tasks"][0]["to_tenant"], "brother")
        self.assertEqual(hub["cross_tasks"][0]["from_agent"], "alex")
        overview = hub["tenant_overview"][0]
        self.assertEqual(overview["tenant_id"], "brother")
        self.assertEqual(overview["tasks_running"], 1)
        self.assertEqual(overview["cross_in_pending"], 1)
        # SQL aggregate merge: live count + oldest pending, আর
        # internal key payload-এ ফাঁস নয়।
        self.assertEqual(overview["cross_in_pending_live"], 3)
        self.assertIsNotNone(overview["oldest_pending_at"])
        self.assertNotIn("_oldest_pending", hub)
        # SLA বয়স aggregate থেকে (payload row-র created_at None
        # হলেও): ৭ ঘণ্টা -> blocker; Brother read-only বলে
        # worst-এ ওঠে না কিন্তু level হিসাব হয়।
        sla = hub["presence_sla"]["agents"][0]
        self.assertEqual(sla["pending_count"], 3)
        self.assertGreaterEqual(sla["pending_age_seconds"], 7 * 3600)
        self.assertEqual(sla["sla_level"], "blocker")
        self.assertFalse(sla["sla_applicable"])
        self.assertEqual(hub["presence_sla"]["worst"], [])
        # RLS context: tenant 'all' + owner_view on + actor Alex
        ctx = [p for sql, p in conn.calls if "set_config" in sql]
        self.assertEqual(ctx, [("all", "on", "Alex")])
        # read-only: কোনো write SQL নয় (updated_at column ও
        # 'deleted' status literal বাদে — literal verb নয়)
        for sql, _ in conn.calls:
            cleaned = (sql.upper().replace("UPDATED_AT", "")
                       .replace("'DELETED'", ""))
            for verb in ("INSERT", "UPDATE", "DELETE"):
                self.assertNotIn(verb, cleaned)

    def test_overview_sql_counts_per_tenant(self):
        sql = app.HUB_TENANT_OVERVIEW_SQL
        for token in ("GROUP BY tenant_id", "GROUP BY to_tenant",
                      "GROUP BY from_tenant", "tasks_running",
                      "decisions_pending", "blockers_open",
                      "cross_in_pending", "cross_out_pending",
                      "LEFT JOIN", "LIMIT 100"):
            self.assertIn(token, sql)
        self.assertIn("LIMIT 200", app.HUB_CROSS_TASKS_SQL)
        # running সংজ্ঞা সব surface-এ এক: recurring বাদ
        # (tenant_projects/headline-এর একই নিয়ম; bug hunt 2026-12-06)
        self.assertIn(
            "status = 'চলছে' AND NOT coalesce(is_recurring, false)"
            ") AS tasks_running", sql)

    def test_oldest_pending_sql_is_unbounded_aggregate(self):
        sql = app.HUB_OLDEST_PENDING_SQL
        for token in ("min(created_at) AS oldest_pending_at",
                      "count(*)::int AS cross_in_pending_live",
                      "WHERE status = 'pending'",
                      "GROUP BY to_tenant"):
            self.assertIn(token, sql)
        # Accuracy-র মূল কথা: কোনো LIMIT নয়, parameter-ও নয়
        # (owner_view RLS context-এই সীমা, injection পথ নেই)।
        self.assertNotIn("LIMIT", sql.upper())
        self.assertNotIn("%s", sql)
        # Production পথ payload-ভিত্তিক helper আর ব্যবহার করে না।
        src = (BACKEND / "api/app.py").read_text(encoding="utf-8")
        self.assertNotIn("oldest_pending_since(", src)

    def test_dashboard_fail_closed_when_hub_db_fails(self):
        with mock.patch.object(app, "_run_queries",
                               return_value={"generated_at": "x"}), \
                mock.patch.object(app, "_attach_tenant_meta"), \
                mock.patch.object(app, "fetch_hub_payload",
                                  return_value=None):
            self.assertIsNone(
                app.fetch_dashboard(app.OWNER_PRINCIPAL, "all"))

    def test_dashboard_agent_payload_has_empty_hub_keys(self):
        with mock.patch.object(app, "_run_queries",
                               return_value={"generated_at": "x"}), \
                mock.patch.object(app, "_attach_tenant_meta"), \
                mock.patch.object(app, "host_metrics", return_value={}), \
                mock.patch.object(app, "deploy_hashes", return_value={}):
            payload = app.fetch_dashboard(AGENT, None)
        self.assertEqual(payload["cross_tasks"], [])
        self.assertEqual(payload["tenant_overview"], [])


class TestOwnerToTenantChatPath(unittest.TestCase):
    def test_owner_can_delegate_and_receiver_scopes_exist(self):
        self.assertIn("task:delegate", app.OWNER_PRINCIPAL["scopes"])
        self.assertEqual(app.OWNER_PRINCIPAL["tenant"], "adiba")
        src = (BACKEND / "api/app.py").read_text(encoding="utf-8")
        # create task:delegate, list read:own, accept/done write:own
        self.assertIn('self._require_scope("task:delegate")', src)
        self.assertIn("(accept|reject|done)", src)

    def test_owner_create_uses_alex_agent_adiba_tenant(self):
        seen = {}

        def fake_cross_call(sql, params, principal):
            seen.update(sql=sql, params=params, principal=principal)
            return 200, {"ok": True, "result": {"id": "x1"}}

        with mock.patch.object(app, "_cross_call", fake_cross_call):
            status, _ = app.create_cross_task(
                "brother", "brother-main", "hello", "message body",
                app.OWNER_PRINCIPAL)
        self.assertEqual(status, 201)
        # (to_tenant, to_agent, title, body, from_agent, actor,
        #  priority, evidence_ref) — 0067 8-arg cross_task_create
        self.assertEqual(seen["params"],
                         ("brother", "brother-main", "hello",
                          "message body", "alex", "Alex",
                          "normal", None))
        self.assertIn("cross_task_create", seen["sql"])


if __name__ == "__main__":
    unittest.main()
