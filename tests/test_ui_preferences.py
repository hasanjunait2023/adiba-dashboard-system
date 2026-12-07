"""UI preference DB-sync test (0055, Alex 2026-12-06) — DB ছাড়াই চলে।

চালানো: python3 -m unittest backend.tests.test_ui_preferences
Live DB/RLS প্রমাণ VPS pen-test-এ (report দেখো)।
"""

import hashlib
import importlib.util
import json
import os
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "api"))
spec = importlib.util.spec_from_file_location(
    "backend_app_prefs", ROOT / "api" / "app.py")
app = importlib.util.module_from_spec(spec)
spec.loader.exec_module(app)


class TestAllowlist(unittest.TestCase):
    def test_kanban_density_values(self):
        self.assertEqual(
            app.UI_PREFERENCE_ALLOWLIST["kanban_density"],
            ("compact", "comfortable"))

    def test_kanban_mode_values(self):
        # 0057: Normal/Interactive mode একই ui_preferences দরজায়।
        self.assertEqual(
            app.UI_PREFERENCE_ALLOWLIST["kanban_mode"],
            ("normal", "interactive"))

    def test_overview_panel_values(self):
        # 0060: overview panel open/min একই ui_preferences দরজায়।
        self.assertEqual(
            app.UI_PREFERENCE_ALLOWLIST["overview_panel"],
            ("open", "min"))

    def test_theme_and_mode_values(self):
        # 0061: theme ৬টি + light/dark একই ui_preferences দরজায়।
        self.assertEqual(
            app.UI_PREFERENCE_ALLOWLIST["theme"],
            ("black", "sky", "emerald", "sunset", "graphite",
             "royal"))
        self.assertEqual(
            app.UI_PREFERENCE_ALLOWLIST["theme_mode"],
            ("light", "dark"))

    def test_chat_panel_value_shape(self):
        # 0061: closed অথবা thread-key আকার; অস্তিত্ব DB দরজায়।
        self.assertTrue(app.ui_preference_value_ok(
            "chat_panel", "closed"))
        self.assertTrue(app.ui_preference_value_ok(
            "chat_panel", "adiba-main"))
        self.assertFalse(app.ui_preference_value_ok(
            "chat_panel", "Bad Key!"))
        self.assertFalse(app.ui_preference_value_ok(
            "chat_panel", ""))
        self.assertFalse(app.ui_preference_value_ok(
            "theme", "neon"))
        self.assertFalse(app.ui_preference_value_ok(
            "evil", "closed"))

    def test_panel_width_value_range(self):
        # 0063: side 180–360, overview 260–560 px সংখ্যা string।
        self.assertTrue(app.ui_preference_value_ok(
            "side_panel_width", "180"))
        self.assertTrue(app.ui_preference_value_ok(
            "side_panel_width", "360"))
        self.assertFalse(app.ui_preference_value_ok(
            "side_panel_width", "179"))
        self.assertFalse(app.ui_preference_value_ok(
            "side_panel_width", "361"))
        self.assertTrue(app.ui_preference_value_ok(
            "overview_panel_width", "260"))
        self.assertTrue(app.ui_preference_value_ok(
            "overview_panel_width", "560"))
        self.assertFalse(app.ui_preference_value_ok(
            "overview_panel_width", "259"))
        self.assertFalse(app.ui_preference_value_ok(
            "overview_panel_width", "561"))
        self.assertFalse(app.ui_preference_value_ok(
            "side_panel_width", "26x"))
        self.assertFalse(app.ui_preference_value_ok(
            "side_panel_width", 260))

    def test_migration_0063_extends_allowlist_only(self):
        sql = (ROOT / "migrations"
               / "0063_ui_preferences_panel_width.sql") \
            .read_text(encoding="utf-8")
        self.assertIn("p_key = 'side_panel_width'", sql)
        self.assertIn("BETWEEN 180 AND 360", sql)
        self.assertIn("p_key = 'overview_panel_width'", sql)
        self.assertIn("BETWEEN 260 AND 560", sql)
        for key in ("kanban_density", "kanban_mode",
                    "overview_panel", "theme", "theme_mode",
                    "chat_panel"):
            self.assertIn(f"p_key = '{key}'", sql)
        self.assertIn("CREATE OR REPLACE FUNCTION set_ui_preference",
                      sql)
        self.assertIn("owner_only", sql)
        self.assertNotIn("CREATE TABLE", sql)
        down = (ROOT / "migrations"
                / "0063_ui_preferences_panel_width_down.sql") \
            .read_text(encoding="utf-8")
        self.assertIn(
            "'side_panel_width', 'overview_panel_width'", down)
        self.assertNotIn("p_key = 'side_panel_width'", down)
        self.assertIn("p_key = 'chat_panel'", down)
        runner = (ROOT / "migrations" / "apply_migrations.py") \
            .read_text(encoding="utf-8")
        self.assertIn('("0063", "ui_preferences_panel_width"',
                      runner)

    def test_migration_0061_extends_allowlist_only(self):
        sql = (ROOT / "migrations"
               / "0061_ui_preferences_theme_chat_panel.sql") \
            .read_text(encoding="utf-8")
        self.assertIn("p_key = 'theme'", sql)
        self.assertIn("'black', 'sky', 'emerald', 'sunset'", sql)
        self.assertIn("p_key = 'theme_mode'", sql)
        self.assertIn("'light', 'dark'", sql)
        self.assertIn("p_key = 'chat_panel'", sql)
        self.assertIn("FROM chat_threads", sql)
        self.assertIn("ct.active", sql)
        # আগের তিন preference অপরিবর্তিত
        for key in ("kanban_density", "kanban_mode",
                    "overview_panel"):
            self.assertIn(f"p_key = '{key}'", sql)
        self.assertIn("CREATE OR REPLACE FUNCTION set_ui_preference",
                      sql)
        self.assertIn("owner_only", sql)
        self.assertNotIn("CREATE TABLE", sql)
        down = (ROOT / "migrations"
                / "0061_ui_preferences_theme_chat_panel_down.sql") \
            .read_text(encoding="utf-8")
        self.assertIn("'theme', 'theme_mode', 'chat_panel'", down)
        self.assertNotIn("p_key = 'theme'", down)
        self.assertNotIn("p_key = 'chat_panel'", down)
        # down-এ 0060 অবস্থা (overview) ফিরে আসে
        self.assertIn("p_key = 'overview_panel'", down)
        runner = (ROOT / "migrations" / "apply_migrations.py") \
            .read_text(encoding="utf-8")
        self.assertIn('("0061", "ui_preferences_theme_chat_panel"',
                      runner)

    def test_migration_0060_extends_allowlist_only(self):
        sql = (ROOT / "migrations"
               / "0060_ui_preferences_overview_panel.sql") \
            .read_text(encoding="utf-8")
        self.assertIn("p_key = 'overview_panel'", sql)
        self.assertIn("'open', 'min'", sql)
        # density/mode আগের মতোই allowlist-এ থাকবে (regression নয়)
        self.assertIn("p_key = 'kanban_density'", sql)
        self.assertIn("'compact', 'comfortable'", sql)
        self.assertIn("p_key = 'kanban_mode'", sql)
        self.assertIn("'normal', 'interactive'", sql)
        self.assertIn("CREATE OR REPLACE FUNCTION set_ui_preference",
                      sql)
        self.assertIn("owner_only", sql)
        # নতুন table নয় — 0055 table/RLS reuse
        self.assertNotIn("CREATE TABLE", sql)
        self.assertNotIn("app_sharing", sql)
        down = (ROOT / "migrations"
                / "0060_ui_preferences_overview_panel_down.sql") \
            .read_text(encoding="utf-8")
        self.assertIn("DELETE FROM ui_preferences", down)
        self.assertIn("'overview_panel'", down)
        self.assertNotIn("p_key = 'overview_panel'", down)
        # down-এ density/mode ফিরে আসে (0057 অবস্থা)
        self.assertIn("p_key = 'kanban_mode'", down)
        runner = (ROOT / "migrations" / "apply_migrations.py") \
            .read_text(encoding="utf-8")
        self.assertIn('("0060", "ui_preferences_overview_panel"',
                      runner)

    def test_migration_0057_extends_allowlist_only(self):
        sql = (ROOT / "migrations"
               / "0057_ui_preferences_kanban_mode.sql") \
            .read_text(encoding="utf-8")
        self.assertIn("p_key = 'kanban_mode'", sql)
        self.assertIn("'normal', 'interactive'", sql)
        # density আগের মতোই allowlist-এ থাকবে (regression নয়)
        self.assertIn("p_key = 'kanban_density'", sql)
        self.assertIn("'compact', 'comfortable'", sql)
        self.assertIn("CREATE OR REPLACE FUNCTION set_ui_preference",
                      sql)
        self.assertIn("owner_only", sql)
        # নতুন table নয় — 0055 table/RLS reuse
        self.assertNotIn("CREATE TABLE", sql)
        self.assertNotIn("app_sharing", sql)
        down = (ROOT / "migrations"
                / "0057_ui_preferences_kanban_mode_down.sql") \
            .read_text(encoding="utf-8")
        self.assertIn("DELETE FROM ui_preferences", down)
        self.assertIn("'kanban_mode'", down)
        self.assertNotIn("p_key = 'kanban_mode'", down)

    def test_migration_matches_allowlist(self):
        sql = (ROOT / "migrations" / "0055_ui_preferences.sql") \
            .read_text(encoding="utf-8")
        self.assertIn("p_key = 'kanban_density'", sql)
        self.assertIn("'compact', 'comfortable'", sql)
        self.assertIn("FORCE ROW LEVEL SECURITY", sql)
        self.assertIn("app.actor", sql)
        self.assertIn("owner_only", sql)
        self.assertIn("trg_board_notify", sql)
        # sharing-grant policy নেই — preference leak-এর পথ বন্ধ
        self.assertNotIn("app_sharing", sql)
        down = (ROOT / "migrations" / "0055_ui_preferences_down.sql") \
            .read_text(encoding="utf-8")
        self.assertIn("DROP TABLE IF EXISTS ui_preferences", down)


class _FakeCursor:
    def __init__(self, rows):
        self._rows = rows
        self.executed = []

    def execute(self, sql, params=None):
        self.executed.append((sql, params))

    def fetchall(self):
        return self._rows

    def fetchone(self):
        return self._rows[0]

    def close(self):
        pass


class _FakeConn:
    def __init__(self, rows):
        self._cursor = _FakeCursor(rows)
        self.committed = False

    def cursor(self):
        return self._cursor

    def commit(self):
        self.committed = True

    def rollback(self):
        pass

    def close(self):
        pass


class TestFetchSubmit(unittest.TestCase):
    def setUp(self):
        self._orig = app.db_connect

    def tearDown(self):
        app.db_connect = self._orig

    def test_fetch_filters_non_allowlist_rows(self):
        app.db_connect = lambda: _FakeConn([
            ("kanban_density", "comfortable"),
            ("kanban_mode", "interactive"),
            ("overview_panel", "min"),
            ("theme", "royal"),
            ("theme_mode", "light"),
            ("chat_panel", "mama"),
            ("evil_key", "x"),
            ("kanban_density", "huge"),
            ("kanban_mode", "zoom"),
            ("overview_panel", "wide"),
            ("theme", "neon"),
            ("chat_panel", "Bad Key!"),
        ])
        payload = app.fetch_ui_preferences()
        self.assertEqual(payload["items"], {
            "kanban_density": "comfortable",
            "kanban_mode": "interactive",
            "overview_panel": "min",
            "theme": "royal",
            "theme_mode": "light",
            "chat_panel": "mama"})
        self.assertEqual(payload["tenant"], "adiba")

    def test_fetch_db_down_none(self):
        app.db_connect = lambda: None
        self.assertIsNone(app.fetch_ui_preferences())

    def test_submit_ok_commits(self):
        conn = _FakeConn([({"key": "kanban_density",
                             "value": "compact"},)])
        app.db_connect = lambda: conn
        status, payload = app.submit_ui_preference(
            "kanban_density", "compact")
        self.assertEqual(status, 200)
        self.assertTrue(conn.committed)
        self.assertEqual(payload["result"]["value"], "compact")

    def test_submit_db_down_503(self):
        app.db_connect = lambda: None
        status, _ = app.submit_ui_preference(
            "kanban_density", "compact")
        self.assertEqual(status, 503)


class TestHttpAuth(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._orig_token_hash_file = app.TOKEN_HASH_FILE
        fd, cls._token_hash_file = tempfile.mkstemp(
            prefix="adiba-test-token-hash-")
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(hashlib.sha256(
                b"unit-test-dummy-token").hexdigest())
        app.TOKEN_HASH_FILE = cls._token_hash_file
        app._token_cache.update(mtime=None, hash=None)
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), app.Handler)
        cls.port = cls.server.server_address[1]
        cls.thread = threading.Thread(
            target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        app.TOKEN_HASH_FILE = cls._orig_token_hash_file
        app._token_cache.update(mtime=None, hash=None)
        os.unlink(cls._token_hash_file)

    def _req(self, path, method="GET", headers=None, body=None):
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(
            f"http://127.0.0.1:{self.port}{path}", method=method,
            data=data, headers=headers or {})
        try:
            with urllib.request.urlopen(req, timeout=5) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read())

    def _authed(self):
        session = app.make_session()
        self.assertIsNotNone(session)
        return {"Cookie": f"{app.SESSION_COOKIE}={session}",
                "Content-Type": "application/json"}

    def test_get_unauth_401(self):
        status, _ = self._req("/api/v1/preferences")
        self.assertEqual(status, 401)

    def test_post_unauth_401(self):
        status, _ = self._req(
            "/api/v1/preferences", method="POST",
            headers={"Content-Type": "application/json"},
            body={"key": "kanban_density", "value": "comfortable"})
        self.assertEqual(status, 401)

    def test_post_invalid_key_400(self):
        status, _ = self._req(
            "/api/v1/preferences", method="POST",
            headers=self._authed(),
            body={"key": "evil", "value": "comfortable"})
        self.assertEqual(status, 400)

    def test_post_invalid_value_400(self):
        status, _ = self._req(
            "/api/v1/preferences", method="POST",
            headers=self._authed(),
            body={"key": "kanban_density", "value": "huge"})
        self.assertEqual(status, 400)

    def test_post_invalid_mode_value_400(self):
        status, _ = self._req(
            "/api/v1/preferences", method="POST",
            headers=self._authed(),
            body={"key": "kanban_mode", "value": "zoom"})
        self.assertEqual(status, 400)

    def test_post_mode_unauth_401(self):
        status, _ = self._req(
            "/api/v1/preferences", method="POST",
            headers={"Content-Type": "application/json"},
            body={"key": "kanban_mode", "value": "interactive"})
        self.assertEqual(status, 401)

    def test_post_invalid_overview_value_400(self):
        status, _ = self._req(
            "/api/v1/preferences", method="POST",
            headers=self._authed(),
            body={"key": "overview_panel", "value": "wide"})
        self.assertEqual(status, 400)

    def test_post_overview_unauth_401(self):
        status, _ = self._req(
            "/api/v1/preferences", method="POST",
            headers={"Content-Type": "application/json"},
            body={"key": "overview_panel", "value": "min"})
        self.assertEqual(status, 401)

    def test_post_invalid_theme_value_400(self):
        status, _ = self._req(
            "/api/v1/preferences", method="POST",
            headers=self._authed(),
            body={"key": "theme", "value": "neon"})
        self.assertEqual(status, 400)

    def test_post_invalid_chat_panel_value_400(self):
        status, _ = self._req(
            "/api/v1/preferences", method="POST",
            headers=self._authed(),
            body={"key": "chat_panel", "value": "Bad Key!"})
        self.assertEqual(status, 400)

    def test_post_theme_unauth_401(self):
        status, _ = self._req(
            "/api/v1/preferences", method="POST",
            headers={"Content-Type": "application/json"},
            body={"key": "theme", "value": "royal"})
        self.assertEqual(status, 401)

    def test_post_non_string_400(self):
        status, _ = self._req(
            "/api/v1/preferences", method="POST",
            headers=self._authed(),
            body={"key": "kanban_density", "value": True})
        self.assertEqual(status, 400)

    def test_get_authed_200_or_503(self):
        status, body = self._req("/api/v1/preferences",
                                 headers=self._authed())
        self.assertIn(status, (200, 503))
        if status == 200:
            self.assertIn("items", body)


if __name__ == "__main__":
    unittest.main()
