"""App release manifest/download test (interconnected finalization
2026-12-05) — stdlib unittest, DB ছাড়াই চলে।

যাচাই: GET /api/v1/app/latest public manifest shape (android+windows
object + top-level backward-compat), app-version.json merge (nested ও
পুরনো flat), /api/v1/app/apk ও /api/v1/app/windows-installer public
download + ফাইল না থাকলে 404, dashboard login-এ token toggle নেই।
"""

import hashlib
import importlib.util
import json
import os
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest import mock

API_DIR = Path(__file__).resolve().parent.parent / "api"
spec = importlib.util.spec_from_file_location(
    "backend_app_release", API_DIR / "app.py")
app = importlib.util.module_from_spec(spec)
spec.loader.exec_module(app)


class TestManifestShape(unittest.TestCase):
    def _manifest(self, published=None, extra_env=None):
        # published=None → ফাইল নেই (default); dict → temp ফাইলে লিখে merge।
        # Publish ফাইল default অনুপস্থিত (hermetic) — auto-compute test
        # extra_env দিয়ে আসল temp ফাইল দেখায়।
        env = {"ADIBA_APK_PATH": "/nonexistent/adiba-command.apk",
               "ADIBA_WINDOWS_INSTALLER_PATH":
                   "/nonexistent/adiba-command-setup.exe"}
        if extra_env:
            env.update(extra_env)
        if published is None:
            env["ADIBA_APP_VERSION_FILE"] = "/nonexistent/app-version.json"
            with mock.patch.dict(os.environ, env):
                return app.app_release_manifest()
        fd, path = tempfile.mkstemp(prefix="adiba-app-version-",
                                    suffix=".json")
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as fh:
                json.dump(published, fh)
            env["ADIBA_APP_VERSION_FILE"] = path
            with mock.patch.dict(os.environ, env):
                return app.app_release_manifest()
        finally:
            os.unlink(path)

    def test_defaults_android_1_2_windows_1_1_0(self):
        m = self._manifest()
        self.assertEqual(m["android"]["version_code"], 3)
        self.assertEqual(m["android"]["version_name"], "1.2")
        self.assertEqual(m["android"]["apk_url"], "/api/v1/app/apk")
        self.assertEqual(m["windows"]["version"], "1.1.0")
        self.assertEqual(m["windows"]["installer_url"],
                         "/api/v1/app/windows-installer")
        for section in (m["android"], m["windows"]):
            self.assertIn("notes", section)
            self.assertIn("sha256", section)

    def test_top_level_backward_compat_is_android(self):
        m = self._manifest()
        self.assertEqual(m["version_code"], m["android"]["version_code"])
        self.assertEqual(m["version_name"], m["android"]["version_name"])
        self.assertEqual(m["apk_url"], m["android"]["apk_url"])
        self.assertEqual(m["notes"], m["android"]["notes"])
        self.assertEqual(m["sha256"], m["android"]["sha256"])

    def test_nested_manifest_merge(self):
        m = self._manifest({
            "android": {"version_code": 4, "version_name": "1.3",
                        "notes": "update banner", "sha256": "a" * 64},
            "windows": {"version": "1.2.0", "notes": "tray update",
                        "sha256": "b" * 64},
        })
        self.assertEqual(m["android"]["version_code"], 4)
        self.assertEqual(m["version_code"], 4)
        self.assertEqual(m["version_name"], "1.3")
        self.assertEqual(m["android"]["sha256"], "a" * 64)
        self.assertEqual(m["windows"]["version"], "1.2.0")
        self.assertEqual(m["windows"]["sha256"], "b" * 64)

    def test_legacy_flat_manifest_merge(self):
        m = self._manifest({"version_code": 5, "version_name": "1.4",
                            "notes": "flat", "sha256": "c" * 64})
        self.assertEqual(m["android"]["version_code"], 5)
        self.assertEqual(m["android"]["version_name"], "1.4")
        self.assertEqual(m["windows"]["version"], "1.1.0")  # default থাকে

    def test_canonical_urls_cannot_be_overridden(self):
        m = self._manifest({
            "android": {"apk_url": "https://evil.example/x.apk"},
            "windows": {"installer_url": "https://evil.example/x.exe"},
            "apk_url": "https://evil.example/y.apk",
        })
        self.assertEqual(m["android"]["apk_url"], "/api/v1/app/apk")
        self.assertEqual(m["apk_url"], "/api/v1/app/apk")
        self.assertEqual(m["windows"]["installer_url"],
                         "/api/v1/app/windows-installer")

    def test_bad_version_code_falls_back_to_default(self):
        m = self._manifest({"android": {"version_code": "not-a-number"}})
        self.assertEqual(m["android"]["version_code"], 3)

    def test_sha256_auto_computed_from_published_apk(self):
        # app-version.json-এ sha256 নেই/ফাঁকা হলেও publish ফাইলের
        # আসল hash manifest-এ আসবে (client fail-closed বাতিল নয়)।
        with tempfile.TemporaryDirectory() as tmp:
            apk = Path(tmp) / "adiba-command.apk"
            apk.write_bytes(b"fake-apk-bytes-v2")
            expected = hashlib.sha256(b"fake-apk-bytes-v2").hexdigest()
            m = self._manifest(
                {"android": {"version_code": 14, "version_name": "2.3",
                             "sha256": ""}},
                extra_env={"ADIBA_APK_PATH": str(apk)})
            self.assertEqual(m["android"]["sha256"], expected)
            self.assertEqual(m["sha256"], expected)  # top-level-ও

    def test_computed_sha256_overrides_stale_published_value(self):
        # হাতে লেখা পুরনো hash থাকলেও downloadable ফাইলের hash-ই সত্য।
        with tempfile.TemporaryDirectory() as tmp:
            apk = Path(tmp) / "adiba-command.apk"
            apk.write_bytes(b"new-apk")
            exe = Path(tmp) / "adiba-command-setup.exe"
            exe.write_bytes(b"new-exe")
            m = self._manifest(
                {"android": {"sha256": "a" * 64},
                 "windows": {"sha256": "b" * 64}},
                extra_env={"ADIBA_APK_PATH": str(apk),
                           "ADIBA_WINDOWS_INSTALLER_PATH": str(exe)})
            self.assertEqual(m["android"]["sha256"],
                             hashlib.sha256(b"new-apk").hexdigest())
            self.assertEqual(m["windows"]["sha256"],
                             hashlib.sha256(b"new-exe").hexdigest())

    def test_sha256_kept_when_publish_file_missing(self):
        # ফাইল না থাকলে published মানই থাকে, বানানো hash নয়।
        m = self._manifest({"android": {"sha256": "d" * 64}})
        self.assertEqual(m["android"]["sha256"], "d" * 64)
        m = self._manifest()
        self.assertEqual(m["android"]["sha256"], "")
        self.assertEqual(m["windows"]["sha256"], "")

    def test_sha256_cache_keeps_both_paths_per_path_eviction(self):
        # Per-path eviction (2026-12-06): APK ও installer দুটোই
        # থাকলে একটার hash অন্যটাকে evict করবে না — দ্বিতীয়
        # manifest-এ দুটোই cache hit (নতুন hash গণনা ০), আর একটা
        # ফাইল বদলালে শুধু সেই path-এর entry বদলায় (bounded)।
        with tempfile.TemporaryDirectory() as tmp:
            apk = Path(tmp) / "adiba-command.apk"
            apk.write_bytes(b"apk-v1")
            exe = Path(tmp) / "adiba-command-setup.exe"
            exe.write_bytes(b"exe-v1")
            env = {"ADIBA_APK_PATH": str(apk),
                   "ADIBA_WINDOWS_INSTALLER_PATH": str(exe)}
            first = self._manifest(extra_env=env)
            self.assertEqual(first["android"]["sha256"],
                             hashlib.sha256(b"apk-v1").hexdigest())
            self.assertEqual(first["windows"]["sha256"],
                             hashlib.sha256(b"exe-v1").hexdigest())
            with mock.patch.object(app.hashlib, "sha256",
                                   wraps=hashlib.sha256) as spy:
                second = self._manifest(extra_env=env)
            self.assertEqual(spy.call_count, 0)  # দুটোই cache hit
            self.assertEqual(second["android"]["sha256"],
                             first["android"]["sha256"])
            self.assertEqual(second["windows"]["sha256"],
                             first["windows"]["sha256"])
            apk.write_bytes(b"apk-v2-longer")
            third = self._manifest(extra_env=env)
            self.assertEqual(third["android"]["sha256"],
                             hashlib.sha256(b"apk-v2-longer").hexdigest())
            self.assertEqual(third["windows"]["sha256"],
                             first["windows"]["sha256"])
            paths = [k[0] for k in app._PUBLISH_SHA256_CACHE
                     if k[0] in (str(apk), str(exe))]
            self.assertEqual(sorted(paths), sorted([str(apk), str(exe)]))

    def test_sha256_cache_invalidates_when_file_changes(self):
        with tempfile.TemporaryDirectory() as tmp:
            apk = Path(tmp) / "adiba-command.apk"
            apk.write_bytes(b"v1")
            env = {"ADIBA_APK_PATH": str(apk)}
            first = self._manifest(extra_env=env)["android"]["sha256"]
            apk.write_bytes(b"v2-longer")
            second = self._manifest(extra_env=env)["android"]["sha256"]
            self.assertEqual(first, hashlib.sha256(b"v1").hexdigest())
            self.assertEqual(second,
                             hashlib.sha256(b"v2-longer").hexdigest())


class TestPublicHttpAccess(unittest.TestCase):
    """আসল HTTP server (ephemeral port), কোনো auth header ছাড়াই।"""

    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), app.Handler)
        cls.port = cls.server.server_address[1]
        cls.thread = threading.Thread(target=cls.server.serve_forever,
                                      daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def _get(self, path):
        req = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}")
        try:
            with urllib.request.urlopen(req, timeout=5) as r:
                return r.status, dict(r.headers), r.read()
        except urllib.error.HTTPError as e:
            return e.code, dict(e.headers), e.read()

    def test_latest_public_without_auth(self):
        with mock.patch.dict(os.environ, {
                "ADIBA_APP_VERSION_FILE": "/nonexistent/app-version.json",
                "ADIBA_APK_PATH": "/nonexistent/adiba-command.apk",
                "ADIBA_WINDOWS_INSTALLER_PATH":
                    "/nonexistent/adiba-command-setup.exe"}):
            status, _, body = self._get("/api/v1/app/latest")
        self.assertEqual(status, 200)
        m = json.loads(body)
        self.assertEqual(m["android"]["version_name"], "1.2")
        self.assertEqual(m["windows"]["version"], "1.1.0")
        self.assertEqual(m["version_code"], 3)

    def test_downloads_404_when_not_published(self):
        with mock.patch.dict(os.environ, {
                "ADIBA_APK_PATH": "/nonexistent/adiba-command.apk",
                "ADIBA_WINDOWS_INSTALLER_PATH":
                    "/nonexistent/adiba-command-setup.exe"}):
            status, _, body = self._get("/api/v1/app/apk")
            self.assertEqual(status, 404)
            self.assertEqual(json.loads(body)["error"], "apk not published")
            status, _, body = self._get("/api/v1/app/windows-installer")
            self.assertEqual(status, 404)
            self.assertEqual(json.loads(body)["error"],
                             "windows installer not published")

    def test_downloads_public_with_env_override(self):
        with tempfile.TemporaryDirectory() as tmp:
            apk = Path(tmp) / "adiba-command.apk"
            exe = Path(tmp) / "adiba-command-setup.exe"
            apk.write_bytes(b"fake-apk-bytes")
            exe.write_bytes(b"fake-exe-bytes")
            with mock.patch.dict(os.environ, {
                    "ADIBA_APK_PATH": str(apk),
                    "ADIBA_WINDOWS_INSTALLER_PATH": str(exe)}):
                status, headers, body = self._get("/api/v1/app/apk")
                self.assertEqual(status, 200)
                self.assertEqual(body, b"fake-apk-bytes")
                self.assertEqual(
                    headers.get("Content-Type"),
                    "application/vnd.android.package-archive")
                self.assertIn("adiba-command.apk",
                              headers.get("Content-Disposition", ""))
                status, headers, body = self._get(
                    "/api/v1/app/windows-installer")
                self.assertEqual(status, 200)
                self.assertEqual(body, b"fake-exe-bytes")
                self.assertIn("adiba-command-setup.exe",
                              headers.get("Content-Disposition", ""))


class TestDashboardLoginUi(unittest.TestCase):
    def test_no_token_toggle_email_password_only(self):
        js = (API_DIR / "dashboard.js").read_text(encoding="utf-8")
        self.assertNotIn("Use token instead", js)
        self.assertNotIn("login-alt", js)
        self.assertNotIn("login-token", js)
        self.assertNotIn("loginMode", js)
        self.assertIn('id="login-email"', js)
        self.assertIn('id="login-password"', js)
        # email trim+preserve (Zara sign-in fix); password সরাসরি field থেকে
        self.assertIn("state.loginEmail=fields[0].value.trim()", js)
        self.assertIn(
            "{email:state.loginEmail,password:fields[1].value}", js)


if __name__ == "__main__":
    unittest.main()
