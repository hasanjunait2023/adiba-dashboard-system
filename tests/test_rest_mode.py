"""Rest mode toggle + push wiring test (0091) — DB ছাড়াই চলে।"""
import importlib.util
import sys
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "api"))
spec = importlib.util.spec_from_file_location(
    "backend_app_rest", ROOT / "api" / "app.py")
app = importlib.util.module_from_spec(spec)
spec.loader.exec_module(app)


class TestRestMode(unittest.TestCase):
    def test_allowlist(self):
        self.assertEqual(app.UI_PREFERENCE_ALLOWLIST["rest_mode"],
                         ("on", "off"))
        self.assertTrue(app.ui_preference_value_ok("rest_mode", "on"))
        self.assertFalse(app.ui_preference_value_ok("rest_mode", "yes"))

    def test_migration_0091(self):
        sql = (ROOT / "migrations" /
               "0091_ui_preferences_rest_mode.sql").read_text(
                   encoding="utf-8")
        self.assertIn("p_key = 'rest_mode'", sql)
        self.assertIn("'on', 'off'", sql)
        self.assertIn("owner_only", sql)
        down = (ROOT / "migrations" /
                "0091_ui_preferences_rest_mode_down.sql").read_text(
                    encoding="utf-8")
        self.assertIn("DELETE FROM ui_preferences", down)
        self.assertNotIn("p_key = 'rest_mode'", down)

    def test_normal_push_suppressed_when_rest_on(self):
        logged = []
        with mock.patch.object(app, "push_configured",
                               return_value=True), \
             mock.patch.object(app, "rest_mode_on",
                               return_value=True), \
             mock.patch.object(
                 app, "_push_db",
                 side_effect=lambda *a, **k: logged.append(a)):
            status, payload = app.send_push_to_owner(
                "Digest", "body", urgency="normal")
        self.assertEqual(status, 200)
        self.assertTrue(payload["rest_suppressed"])
        self.assertEqual(payload["sent"], 0)
        self.assertEqual(len(logged), 1)  # audit log record

    def test_high_urgency_passes_when_rest_on(self):
        with mock.patch.object(app, "push_configured",
                               return_value=True), \
             mock.patch.object(app, "rest_mode_on",
                               return_value=True), \
             mock.patch.object(app, "_push_db", return_value=[]):
            status, payload = app.send_push_to_owner(
                "Call", "body", urgency="high", kind="voice_call")
        self.assertEqual(status, 200)
        self.assertNotIn("rest_suppressed", payload)

    def test_normal_push_passes_when_rest_off(self):
        with mock.patch.object(app, "push_configured",
                               return_value=True), \
             mock.patch.object(app, "rest_mode_on",
                               return_value=False), \
             mock.patch.object(app, "_push_db", return_value=[]):
            status, payload = app.send_push_to_owner(
                "Digest", "body", urgency="normal")
        self.assertEqual(status, 200)
        self.assertNotIn("rest_suppressed", payload)


if __name__ == "__main__":
    unittest.main()
