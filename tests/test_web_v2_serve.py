"""Perf Phase 4: ?ui=v2 serve route + web/dist asset guard.

Default UI must stay the old dashboard: flag absent/other value never
reaches the React build. Asset serving is traversal-safe and only
known extensions under web/dist are served.
"""
import importlib.util
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "api"))
spec = importlib.util.spec_from_file_location(
    "backend_app_webv2", ROOT / "api" / "app.py")
app = importlib.util.module_from_spec(spec)
spec.loader.exec_module(app)


class TestWebV2Serve(unittest.TestCase):
    def test_index_resolves_when_built(self):
        found = app.web_v2_file("index.html")
        if not (ROOT / "web" / "dist" / "index.html").exists():
            self.skipTest("web/dist not built in this checkout")
        self.assertIsNotNone(found)
        _full, ctype, cache = found
        self.assertIn("text/html", ctype)
        self.assertIn("must-revalidate", cache)

    def test_empty_rel_is_index(self):
        self.assertEqual(app.web_v2_file(""), app.web_v2_file("index.html"))

    def test_traversal_refused(self):
        for rel in ("../api/app.py", "../../etc/passwd",
                    "assets/../../api/dashboard.js", "..%2fapp.py"):
            self.assertIsNone(app.web_v2_file(rel), rel)

    def test_unknown_extension_refused(self):
        self.assertIsNone(app.web_v2_file("assets/x.py"))
        self.assertIsNone(app.web_v2_file("assets/x.sh"))

    def test_missing_asset_none(self):
        self.assertIsNone(app.web_v2_file("assets/does-not-exist.js"))

    def test_flag_route_in_source_default_unchanged(self):
        src = (ROOT / "api" / "app.py").read_text(encoding="utf-8")
        self.assertIn('get("ui")', src)
        self.assertIn('== "v2"', src)
        # Old shell mapping untouched.
        self.assertIn('"/": ("dashboard.html"', src)
        self.assertIn('"/board": ("dashboard.html"', src)


if __name__ == "__main__":
    unittest.main()
