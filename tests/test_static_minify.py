"""Phase 5 bundle: minified static variant + manifest guard."""
import hashlib, json, pathlib, unittest

API = pathlib.Path(__file__).parent.parent / "api"


class TestStaticMinify(unittest.TestCase):
    def test_manifest_matches_files(self):
        man = json.loads((API / "static-manifest.json").read_text())
        for src, entry in man.items():
            sdata = (API / src).read_bytes()
            mdata = (API / entry["min_file"]).read_bytes()
            self.assertEqual(hashlib.sha256(sdata).hexdigest(),
                             entry["source_sha256"], src)
            self.assertEqual(hashlib.sha256(mdata).hexdigest(),
                             entry["min_sha256"], src)
            self.assertLess(len(mdata), len(sdata), src)

    def test_js_budget_pass_css_breach_honest(self):
        man = json.loads((API / "static-manifest.json").read_text())
        self.assertTrue(man["dashboard.js"]["budget_pass"])
        self.assertLessEqual(man["dashboard.js"]["min"]["brotli"], 150_000)
        # CSS still over 30KB br budget — recorded, not hidden.
        self.assertEqual(man["dashboard.css"]["budget_pass"],
                         man["dashboard.css"]["min"]["brotli"] <= 30_000)

    def test_app_serves_min_only_on_hash_match(self):
        app = (API / "app.py").read_text(encoding="utf-8")
        self.assertIn("static-manifest.json", app)
        # ebb1be0 refactored the inline tuple into _MIN_GUARDED.
        self.assertIn('_MIN_GUARDED = ("dashboard.js", "dashboard.css", '
                      '"dashboard-critical.css")', app)
        self.assertIn("if fname in _MIN_GUARDED:", app)

    def test_critical_css_minified_within_budget(self):
        # First-paint (render-blocking) sheet: minified + <=30KB br.
        man = json.loads((API / "static-manifest.json").read_text())
        entry = man["dashboard-critical.css"]
        self.assertTrue(entry["budget_pass"])
        self.assertLess(entry["min"]["raw"], entry["source"]["raw"])


if __name__ == "__main__":
    unittest.main()
