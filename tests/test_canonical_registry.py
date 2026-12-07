"""P0-1/P0-2 unit test (2026-12-05): canonical registry + mentor gates।

DB ছাড়া চলে — board_dispatch-এর resolve/refuse logic mock run_sql দিয়ে,
app.py payload query-তে mentor_gates/teams উপস্থিতি যাচাই।
Live DB প্রমাণ: backend/ALIAS-MIGRATION-REPORT-2026-12-05.md।
"""

import importlib.util
import pathlib
import unittest
from unittest import mock

ROOT = pathlib.Path(__file__).resolve().parents[2]


def load(name, rel):
    spec = importlib.util.spec_from_file_location(name, ROOT / rel)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


board = load("board_dispatch", "shared/scripts/board_dispatch.py")
app = load("dashboard_app", "backend/api/app.py")


class ResolveTeamTest(unittest.TestCase):
    def test_known_alias_resolves(self):
        with mock.patch.object(board, "run_sql",
                               return_value=["frontend|Frontend Team"]):
            key, name = board.resolve_team_or_refuse("Frontend/Design Team")
        self.assertEqual((key, name), ("frontend", "Frontend Team"))

    def test_unknown_team_refused(self):
        with mock.patch.object(board, "run_sql",
                               side_effect=[["|"], ["frontend (Frontend Team)"]]):
            with self.assertRaises(SystemExit) as ctx:
                board.resolve_team_or_refuse("Totally Unknown XYZ")
        self.assertIn("REFUSED", str(ctx.exception))

    def test_unknown_allowed_with_flag_warns(self):
        # Guideline enforcement (Alex 2026-12-06 02:40): --allow-unknown
        # bypass বন্ধ — flag দিলেও অজানা team REFUSED।
        with mock.patch.object(board, "run_sql", return_value=["|"]):
            with self.assertRaises(SystemExit) as ctx:
                board.resolve_team_or_refuse(
                    "Emergency Team", allow_unknown=True)
        self.assertIn("REFUSED", str(ctx.exception))

    def test_empty_team_is_none(self):
        self.assertEqual(board.resolve_team_or_refuse(None), (None, None))


class PayloadQueryTest(unittest.TestCase):
    def test_mentor_gates_and_teams_in_payload(self):
        for key in ("teams", "mentor_gates", "project_milestones"):
            self.assertIn(key, app.DASH_QUERIES)
        self.assertIn("mentor_gate_status", app.DASH_QUERIES["mentor_gates"])
        self.assertIn("team_id", app.BOARD_QUERIES["tasks"])
        self.assertIn("canonical_team", app.BOARD_QUERIES["tasks"])

    def test_migration_0008_in_runner(self):
        runner = load("apply_migrations",
                      "backend/migrations/apply_migrations.py")
        versions = [v for v, _, _ in runner.MIGRATIONS]
        self.assertIn("0008", versions)
        for _, _, path in runner.MIGRATIONS:
            self.assertTrue(path.exists(), str(path))


if __name__ == "__main__":
    unittest.main()
