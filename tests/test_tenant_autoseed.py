"""Tenant dashboard 100% finalize (0032) static + unit regression।

আসল DB আচরণের প্রমাণ: VPS live verify (report-এ)। এখানে: অটো-সিড
দরজা, cross-task mirror, notify trigger, payload ক্ষেত্র, per-tenant
limit, Brain count, project registry tenant view।
"""

import sys
import tempfile
import unittest
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND / "api"))
import app  # noqa: E402
import brain as brain_graph  # noqa: E402


def read(rel):
    return (BACKEND / rel).read_text(encoding="utf-8")


class TestMigration0032(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sql = read("migrations/0032_tenant_autoseed_mirror.sql")
        cls.down = read(
            "migrations/0032_tenant_autoseed_mirror_down.sql")

    def test_runner_registered(self):
        self.assertIn('"0032", "tenant_autoseed_mirror"',
                      read("migrations/apply_migrations.py"))

    def test_autoseed_door_owner_only(self):
        self.assertIn("admin_create_tenant", self.sql)
        self.assertIn("app_require_alex()", self.sql)
        self.assertIn("invalid_kind", self.sql)
        # নতুন tenant alex kind নয়; family chat thread নয় (read-only)
        self.assertIn("IF t.kind = 'external' THEN", self.sql)
        for table in ("agents", "spaces", "lists", "teams", "tasks",
                      "chat_threads", "agent_presence", "agent_cards",
                      "project_milestones"):
            self.assertIn(f"INSERT INTO {table}", self.sql, table)

    def test_role_creation_safe(self):
        self.assertIn("CREATE ROLE %I NOLOGIN NOSUPERUSER", self.sql)
        self.assertIn("NOBYPASSRLS", self.sql)
        self.assertIn("role_ready", self.sql)

    def test_cross_mirror_status_map(self):
        self.assertIn("trg_cross_task_mirror", self.sql)
        for frag in ("WHEN 'pending' THEN 'পাওয়া'",
                     "WHEN 'accepted' THEN 'চলছে'",
                     "WHEN 'done' THEN 'সম্পন্ন'",
                     "WHEN 'rejected' THEN 'parked'",
                     "'cross_task:' || NEW.id::text"):
            self.assertIn(frag, self.sql)

    def test_notify_triggers(self):
        self.assertIn("trg_tenant_registry_notify", self.sql)
        for table in ("agents", "spaces", "lists", "agent_cards"):
            self.assertIn(f"'{table}'", self.sql)

    def test_presence_offline_seed(self):
        self.assertIn("'offline'", self.sql)
        self.assertIn("DROP NOT NULL", self.sql)

    def test_0034_definer_rls(self):
        sql = read("migrations/0034_tenant_seed_definer_rls.sql")
        self.assertIn("definer_insert", sql)
        self.assertIn("current_user = ''adiba''", sql)
        self.assertIn('"0034", "tenant_seed_definer_rls"',
                      read("migrations/apply_migrations.py"))

    def test_down_keeps_data(self):
        self.assertIn("DROP TRIGGER IF EXISTS trg_cross_task_mirror",
                      self.down)
        self.assertNotIn("DELETE FROM tasks", self.down)


class TestPayloadFields(unittest.TestCase):
    def test_dash_queries_tenant_az(self):
        for key in ("tenant_projects", "agent_presence"):
            self.assertIn(key, app.DASH_QUERIES)
            self.assertIn("tenant_id", app.DASH_QUERIES[key], key)
        self.assertIn("from_tenant", app.DASH_QUERIES["cross_tasks_own"])
        self.assertIn("to_tenant", app.DASH_QUERIES["cross_tasks_own"])

    def test_per_tenant_limits(self):
        self.assertIn("PARTITION BY t.tenant_id",
                      app.BOARD_QUERIES["tasks"])
        self.assertIn("PARTITION BY cm.tenant_id",
                      app.DASH_QUERIES["chat_messages"])
        # team join tenant-বাঁধা (cross-match নয়)
        self.assertIn("tm.tenant_id = t.tenant_id",
                      app.BOARD_QUERIES["tasks"])

    def test_hub_live_and_brain_merge(self):
        self.assertIn("HUB_TENANT_LIVE_SQL", read("api/app.py"))
        for field in ("presence_status", "is_online",
                      "chat_threads_count", "brain_notes",
                      "last_activity_at"):
            self.assertIn(field, app.HUB_TENANT_LIVE_SQL
                          + read("api/app.py"))
        self.assertIn("summary_slugs == live_slugs", read("api/app.py"))

    def test_access_tenant_create_endpoint(self):
        src = read("api/app.py")
        self.assertIn('path == "/api/v1/access/tenants"', src)
        self.assertIn('path == "/api/v1/access/tenants/seed"', src)
        self.assertIn("admin_create_tenant(%s, %s, %s)", src)
        self.assertIn("seed_brain_moc", src)


class TestBrainSeedAndCounts(unittest.TestCase):
    def test_seed_brain_moc_stages_once(self):
        with tempfile.TemporaryDirectory() as tmp:
            old = brain_graph.BRAIN_INBOX_DIR
            brain_graph.BRAIN_INBOX_DIR = tmp
            try:
                first = app.seed_brain_moc("newagent", "New Agent")
                second = app.seed_brain_moc("newagent", "New Agent")
            finally:
                brain_graph.BRAIN_INBOX_DIR = old
            self.assertEqual(first["brain_seed_status"], "staged")
            self.assertEqual(second["brain_seed_status"], "exists")
            staged = Path(tmp) / "newagent" / "inbox"
            self.assertEqual(len(list(staged.glob("*.md"))), 1)

    def test_tenant_note_counts_no_mirror(self):
        old = brain_graph.BRAIN_GIT_DIR
        brain_graph.BRAIN_GIT_DIR = "/nonexistent-brain.git"
        brain_graph._cache.pop("tenant_counts", None)
        try:
            self.assertIsNone(brain_graph.tenant_note_counts())
        finally:
            brain_graph.BRAIN_GIT_DIR = old


class TestProjectTenantView(unittest.TestCase):
    def test_stage_map(self):
        self.assertEqual(app._TASK_STAGE["চলছে"], "running")
        self.assertEqual(app._TASK_STAGE["সম্পন্ন"], "done")
        self.assertEqual(app._TASK_STAGE["পাওয়া"], "queued")


if __name__ == "__main__":
    unittest.main()
