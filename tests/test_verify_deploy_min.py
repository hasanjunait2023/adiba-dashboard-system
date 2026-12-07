"""O12: verify_deploy rebuilds stale min bundles in the deployed tree.

Uses a fake esbuild (ESBUILD env) that strips comments, so no network
or real esbuild is needed. Real-esbuild proof: deploy/build_static.py.
"""
import importlib.util
import os
import pathlib
import stat
import sys
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location(
    "verify_deploy_o12", ROOT / "deploy" / "verify_deploy.py")
vd = importlib.util.module_from_spec(spec)
spec.loader.exec_module(vd)

FAKE_ESBUILD = """#!{py}
import re, sys
src = sys.argv[1]
out = [a.split("=", 1)[1] for a in sys.argv if a.startswith("--outfile=")][0]
data = open(src, encoding="utf-8").read()
data = re.sub(r"/\\*.*?\\*/", "", data, flags=re.S)
open(out, "w", encoding="utf-8").write(data.strip())
"""


class TestEnsureFreshMin(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = pathlib.Path(self.tmp.name)
        api = self.root / "api"
        api.mkdir()
        for name, body in (("dashboard.js", "/* c */ var a = 1;\n"),
                           ("dashboard.css", "/* c */ a{b:c}\n"),
                           ("dashboard-critical.css", "/* c */ x{y:z}\n")):
            (api / name).write_text(body)
        fake = self.root / "fake_esbuild"
        fake.write_text(FAKE_ESBUILD.format(py=sys.executable))
        fake.chmod(fake.stat().st_mode | stat.S_IEXEC)
        self._old = os.environ.get("ESBUILD")
        os.environ["ESBUILD"] = str(fake)
        self.build = ROOT / "deploy" / "build_static.py"

    def tearDown(self):
        if self._old is None:
            os.environ.pop("ESBUILD", None)
        else:
            os.environ["ESBUILD"] = self._old
        self.tmp.cleanup()

    def test_no_manifest_is_fresh(self):
        self.assertEqual(vd.stale_min_sources(self.root), [])

    def test_stale_source_rebuilt(self):
        # Deployed tree always carries a manifest (synced from git).
        import subprocess
        subprocess.run([sys.executable, str(self.build), "--root",
                        str(self.root)], check=True, capture_output=True)
        self.assertEqual(vd.ensure_fresh_min(self.root, self.build),
                         "min bundles fresh")
        # A later dashboard.js edit without build_static -> stale.
        (self.root / "api" / "dashboard.js").write_text("var a = 2;\n")
        self.assertEqual(vd.stale_min_sources(self.root), ["dashboard.js"])
        self.assertIn("rebuilt", vd.ensure_fresh_min(self.root, self.build))
        self.assertEqual(vd.stale_min_sources(self.root), [])
        self.assertEqual(vd.ensure_fresh_min(self.root, self.build),
                         "min bundles fresh")

    def test_build_failure_is_non_fatal(self):
        (self.root / "api" / "static-manifest.json").write_text(
            '{"dashboard.js": {"min_file": "dashboard.min.js"}}')
        os.environ["ESBUILD"] = str(self.root / "missing-esbuild")
        msg = vd.ensure_fresh_min(self.root, self.build)
        self.assertTrue(msg.startswith("WARN"), msg)


if __name__ == "__main__":
    unittest.main()
