"""Ready সংজ্ঞা এক (0054): board is_ready = next-steps stage ready।"""
import importlib.util
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
spec = importlib.util.spec_from_file_location(
    "backend_app_ready_unify", ROOT / "backend/api/app.py")
app = importlib.util.module_from_spec(spec)
spec.loader.exec_module(app)


def read(rel):
    return (ROOT / rel).read_text(encoding="utf-8")


class TestMigration0054(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sql = read("backend/migrations/0054_ready_definition_unify.sql")
        cls.down = read(
            "backend/migrations/0054_ready_definition_unify_down.sql")
        cls.runner = read("backend/migrations/apply_migrations.py")

    def test_canonical_link_and_backfill(self):
        self.assertIn("ensure_next_step_ready_board_task", self.sql)
        self.assertIn("'next-' || p_item_key", self.sql)
        self.assertIn("'অনুমোদন-অপেক্ষা'", self.sql)
        self.assertIn("is_ready", self.sql)
        self.assertIn("WHERE stage = 'ready'", self.sql)
        self.assertIn("project_next_steps_ready_board_check", self.sql)
        self.assertIn("stage <> 'ready' OR board_task_key IS NOT NULL", self.sql)

    def test_dispatch_reuses_ready_task(self):
        self.assertIn(
            "v_new_key := coalesce(r.board_task_key, 'next-' || p_item_key)",
            self.sql)
        self.assertIn("next_step_not_ready", self.sql)
        self.assertIn("owner_only", self.sql)

    def test_sync_both_ways_and_rls_untouched(self):
        self.assertIn("AFTER UPDATE OF status, is_ready", self.sql)
        self.assertIn("stage='ready', hold_from_stage=NULL", self.sql)
        self.assertNotIn("CREATE POLICY", self.sql)
        self.assertNotIn("DROP POLICY", self.sql)

    def test_runner_and_down(self):
        self.assertIn('("0054", "ready_definition_unify"', self.runner)
        self.assertIn("DROP CONSTRAINT IF EXISTS", self.down)


class TestCanonicalStage(unittest.TestCase):
    def test_ready_only_is_ready_waiting(self):
        self.assertEqual(app._task_stage(
            {"status": "পাওয়া", "is_ready": True}), "ready")
        self.assertEqual(app._task_stage(
            {"status": "অনুমোদন-অপেক্ষা", "is_ready": True}), "ready")
        # তৃতীয় সংজ্ঞা মৃত: awaiting মানেই Ready নয়
        self.assertEqual(app._task_stage(
            {"status": "অনুমোদন-অপেক্ষা", "is_ready": False}),
            "planning")
        self.assertEqual(app._task_stage(
            {"status": "চলছে", "is_ready": True}), "running")

    def test_api_and_frontend_single_definition(self):
        src = read("backend/api/app.py")
        self.assertIn("t.is_ready AS board_is_ready", src)
        self.assertIn('"ready_total"', src)
        self.assertIn('"next_steps_ready"', src)
        js = read("backend/api/dashboard.js")
        self.assertIn('["dispatched","running"].includes(it.stage)', js)
        self.assertIn(
            'if(local||["dispatched","running"].includes(item.stage))',
            js)
        self.assertIn("t.is_ready===true", js)


if __name__ == "__main__":
    unittest.main()
