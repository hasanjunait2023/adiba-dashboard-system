"""Sara load fix (2026-12-07): ETag hash excludes generated_at/host
so unchanged dashboard/preferences revalidate as 304; Cache-Control
private, no-cache only on those two routes, no-store elsewhere."""
import importlib.util
import pathlib
import sys
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "api"))
spec = importlib.util.spec_from_file_location(
    "backend_app_sara", ROOT / "api" / "app.py")
app = importlib.util.module_from_spec(spec)
spec.loader.exec_module(app)


class TestSaraPolling(unittest.TestCase):
    def test_etag_ignores_generated_at_and_host(self):
        a = app._json_variants(
            {"generated_at": "t1", "host": {"load": 1}, "tasks": [1]},
            want_gzip=False, want_br=False)
        b = app._json_variants(
            {"generated_at": "t2", "host": {"load": 9}, "tasks": [1]},
            want_gzip=False, want_br=False)
        c = app._json_variants(
            {"generated_at": "t2", "host": {"load": 9}, "tasks": [2]},
            want_gzip=False, want_br=False)
        self.assertEqual(a["etag"], b["etag"])
        self.assertNotEqual(a["etag"], c["etag"])

    def test_preferences_etag_stable(self):
        p = {"ok": True, "items": {"theme": "black"}, "tenant": "adiba"}
        self.assertEqual(
            app._json_variants(p, want_gzip=False, want_br=False)["etag"],
            app._json_variants(dict(p), want_gzip=False,
                               want_br=False)["etag"])

    def test_cache_control_scope(self):
        src = (ROOT / "api" / "app.py").read_text(encoding="utf-8")
        self.assertEqual(src.count('cache="private, no-cache"'), 2)
        self.assertIn('cache="no-store"', src)


if __name__ == "__main__":
    unittest.main()
