#!/usr/bin/env python3
"""Home Running card team_work_stats aggregate (2026-12-06) regression।

tasks payload per-tenant 500 cap বলে Home card-এর total/queue/
delivered/running/verification/current (+current_started_at)
frontend হিসাব যথেষ্ট নয় — DASH_QUERIES-এ
read-only aggregate। আসল DB আচরণ live verification-এ (coordinator
deploy-এর পর); এখানে contract + SQL সংজ্ঞা static যাচাই, existing
test pattern (test_canonical_registry / test_tenant_autoseed) অনুযায়ী।
"""
import importlib.util
import pathlib
import re
import sys
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[2]
# app.py sibling module (brain ইত্যাদি) import করে —
# test_tenant_autoseed-এর মতো api dir path-এ।
sys.path.insert(0, str(ROOT / "backend" / "api"))


def load_app():
    spec = importlib.util.spec_from_file_location(
        "dashboard_app_team_work_stats", ROOT / "backend/api/app.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


app = load_app()
SQL = app.DASH_QUERIES.get("team_work_stats", "")


class TeamWorkStatsQueryTest(unittest.TestCase):
    def test_in_dash_queries_only(self):
        # Home-only aggregate; board payload অকারণে ভারী নয়।
        self.assertIn("team_work_stats", app.DASH_QUERIES)
        self.assertNotIn("team_work_stats", app.BOARD_QUERIES)

    def test_contract_columns_in_order(self):
        # Final SELECT-এর column ক্রমই payload contract।
        final = SQL[SQL.rindex("SELECT a.tenant_id"):]
        cols = ["a.tenant_id", "a.team_id", "a.canonical_team",
                "a.total_tasks", "a.queue_tasks", "a.delivered_today",
                "a.running_count", "a.verification_count",
                "c.current_task_key", "c.current_title",
                "c.current_project", "c.current_status",
                "c.current_started_at"]
        positions = [final.index(c) for c in cols]
        self.assertEqual(positions, sorted(positions))

    def test_total_and_grouping(self):
        # total = tenant+canonical team-এর সব task (500 cap-এর বাইরে)।
        self.assertIn("count(*)::int AS total_tasks", SQL)
        self.assertIn("GROUP BY tenant_id, canonical_team", SQL)

    def test_queue_definition_excludes_ready(self):
        # Ready বাদ + alarm-class আলাদা (2026-12-06): queue-তে
        # alarm-class system task গোনা নয়, alarm_tasks-এ আলাদা।
        self.assertIn(
            "count(*) FILTER (WHERE status IN "
            "('পাওয়া', 'planning', 'অনুমোদন-অপেক্ষা') "
            "AND NOT is_ready", SQL)
        self.assertIn("AS queue_tasks", SQL)
        self.assertIn("AS alarm_tasks", SQL)

    def test_delivered_today_dhaka_date(self):
        self.assertIn("status = 'সম্পন্ন'", SQL)
        self.assertIn(
            "(completed_at AT TIME ZONE 'Asia/Dhaka')::date = "
            "(now() AT TIME ZONE 'Asia/Dhaka')::date", SQL)
        self.assertIn("AS delivered_today", SQL)

    def test_running_and_verification_counts(self):
        # Quality Gate condition 2: Running/Verification সংখ্যা
        # aggregate থেকেই (500-cap payload থেকে নয়), আলাদা count —
        # চলছে আর verification একসঙ্গে মেশানো নয়।
        # Scheduled split (2026-12-06 00:19): recurring running নয়।
        self.assertIn(
            "count(*) FILTER (WHERE status = 'চলছে' "
            "AND NOT coalesce(is_recurring, false))::int "
            "AS running_count", SQL)
        self.assertIn(
            "count(*) FILTER (WHERE status = 'verification' "
            "AND NOT coalesce(is_recurring, false))::int "
            "AS verification_count", SQL)

    def test_current_started_at_coalesce(self):
        # current_started_at = current task-এরই
        # coalesce(started_at, created_at) — ORDER BY-এর একই
        # ভিত্তি, তাই elapsed আর "সবচেয়ে পুরনো" বাছাই একই।
        self.assertIn(
            "coalesce(b.started_at, b.created_at) "
            "AS current_started_at", SQL)
        self.assertIn("c.current_started_at", SQL)

    def test_current_oldest_active_with_project(self):
        # চলছে/verification-এর সবচেয়ে পুরনো started_at
        # (না থাকলে created_at), project = space name।
        self.assertIn("WHERE b.status IN ('চলছে', 'verification')", SQL)
        self.assertIn(
            "coalesce(b.started_at, b.created_at) ASC, b.task_key ASC",
            SQL)
        self.assertIn(
            "DISTINCT ON (b.tenant_id, b.canonical_team)", SQL)
        self.assertIn("s.name AS current_project", SQL)
        # current না থাকলে row থাকে, current_* NULL (LEFT JOIN)।
        self.assertIn("LEFT JOIN current_task c", SQL)

    def test_null_team_id_fallback(self):
        # team_id NULL task হারায় না: assignee_team, তাও না থাকলে
        # 'Unassigned team' (frontend teamNameOf একই নিয়ম; খালি
        # string-ও fallback, frontend-এ falsy)।
        self.assertIn(
            "coalesce(nullif(tm.name, ''), "
            "nullif(t.assignee_team, ''), "
            "'Unassigned team') AS canonical_team", SQL)
        self.assertIn("LEFT JOIN teams tm", SQL)
        # team_id: registry-তে মেলা id আগে, সব NULL হলে NULL।
        self.assertIn(
            "coalesce(max(team_id) FILTER (WHERE team_resolved), "
            "max(team_id)) AS team_id", SQL)

    def test_joins_tenant_bound(self):
        # অন্য tenant-এর একই team_key/list/space নাম মিশবে না।
        self.assertIn("tm.team_key = t.team_id "
                      "AND tm.tenant_id = t.tenant_id", SQL)
        self.assertIn("l.id = b.list_id "
                      "AND l.tenant_id = b.tenant_id", SQL)
        self.assertIn("s.id = l.space_id "
                      "AND s.tenant_id = b.tenant_id", SQL)

    def test_verification_entered_at_aggregate_join(self):
        # idle0854 (IDLE0812 measure): correlated subquery সব
        # task row-তে চলত; aggregate-join একবারের GROUP BY।
        # সংজ্ঞা অপরিবর্তিত: সর্বশেষ verification event, না
        # থাকলে progress/updated/created fallback। GROUP BY ও
        # JOIN দুটোই tenant_id বাঁধা (cross-tenant max নয়)।
        self.assertIn(
            "coalesce(ev.entered_at, "
            "t.progress_changed_at, t.updated_at, t.created_at) "
            "AS verification_entered_at", SQL)
        self.assertIn(
            "LEFT JOIN (SELECT task_id, tenant_id, "
            "max(occurred_at) AS entered_at "
            "FROM task_status_events "
            "WHERE to_status = 'verification' "
            "GROUP BY task_id, tenant_id) ev "
            "ON ev.task_id = t.id AND ev.tenant_id = t.tenant_id",
            SQL)
        self.assertNotIn(
            "(SELECT max(e.occurred_at) FROM task_status_events e "
            "WHERE e.task_id = t.id", SQL)

    def test_read_only_fixed_sql(self):
        # Fixed SQL, user input/placeholder নেই, লেখা নেই।
        self.assertNotIn("%s", SQL)
        self.assertNotIn(";", SQL)
        self.assertIsNone(re.search(
            r"\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|GRANT)\b",
            SQL, re.IGNORECASE))


if __name__ == "__main__":
    unittest.main()
