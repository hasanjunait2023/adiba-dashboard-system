"""Owner email+password auth test (Alex 2026-12-05 ~16:25 +06)।

Dummy credential মাত্র — আসল password নয়। চালানো:
  python3 -m unittest backend.tests.test_email_auth -v
"""

import base64
import hashlib
import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "api"))
spec = importlib.util.spec_from_file_location(
    "backend_app_email_auth", ROOT / "api" / "app.py")
app = importlib.util.module_from_spec(spec)
spec.loader.exec_module(app)

DUMMY_EMAIL = "boss@example.com"
DUMMY_PASSWORD = "dummy-test-passphrase-123"


def write_owner_record(path, email=DUMMY_EMAIL, password=DUMMY_PASSWORD):
    salt = bytes(range(16, 32))
    digest = hashlib.scrypt(
        password.encode(), salt=salt, n=16384, r=8, p=1, dklen=32,
        maxmem=256 * 1024 * 1024)
    record = {
        "email": email, "role": "owner", "algo": "scrypt",
        "n": 16384, "r": 8, "p": 1,
        "salt": base64.b64encode(salt).decode(),
        "hash": base64.b64encode(digest).decode(),
    }
    Path(path).write_text(json.dumps(record), encoding="utf-8")
    future = time.time() + 2
    os.utime(path, (future, future))


class EmailAuthBase(unittest.TestCase):
    def setUp(self):
        self._orig_owner = app.OWNER_AUTH_FILE
        self._orig_token = app.TOKEN_HASH_FILE
        fd, self.owner_file = tempfile.mkstemp(prefix="owner-auth-")
        os.close(fd)
        os.unlink(self.owner_file)  # শুরুতে configure নেই
        fd, self.token_file = tempfile.mkstemp(prefix="token-hash-")
        with os.fdopen(fd, "w") as fh:
            fh.write(hashlib.sha256(b"unit-test-dummy-token").hexdigest())
        app.OWNER_AUTH_FILE = self.owner_file
        app.TOKEN_HASH_FILE = self.token_file
        app._owner_cache.update(mtime=None, record=None)
        app._token_cache.update(mtime=None, hash=None)
        app._login_fails.clear()
        app._login_fails_global.clear()

    def tearDown(self):
        app.OWNER_AUTH_FILE = self._orig_owner
        app.TOKEN_HASH_FILE = self._orig_token
        app._owner_cache.update(mtime=None, record=None)
        app._token_cache.update(mtime=None, hash=None)
        for path in (self.owner_file, self.token_file):
            if os.path.exists(path):
                os.unlink(path)


class TestVerifyOwnerLogin(EmailAuthBase):
    def test_not_configured_returns_none(self):
        self.assertIsNone(app.verify_owner_login(DUMMY_EMAIL,
                                                 DUMMY_PASSWORD))

    def test_correct_wrong_and_case_insensitive(self):
        write_owner_record(self.owner_file)
        self.assertTrue(app.verify_owner_login(
            "  Boss@Example.COM ", DUMMY_PASSWORD))
        self.assertFalse(app.verify_owner_login(
            DUMMY_EMAIL, "wrong-password"))
        self.assertFalse(app.verify_owner_login(
            "other@example.com", DUMMY_PASSWORD))
        self.assertFalse(app.verify_owner_login(None, None))

    def test_tampered_params_fail_closed(self):
        write_owner_record(self.owner_file)
        record = json.loads(Path(self.owner_file).read_text())
        record["n"] = 2 ** 30  # DoS-আকারের parameter
        Path(self.owner_file).write_text(json.dumps(record))
        future = time.time() + 4
        os.utime(self.owner_file, (future, future))
        self.assertIsNone(app.verify_owner_login(DUMMY_EMAIL,
                                                 DUMMY_PASSWORD))


class TestSessionTransition(EmailAuthBase):
    def test_token_era_session_dies_after_owner_setup(self):
        old_session = app.make_session()
        self.assertTrue(app.session_valid(
            f"{app.SESSION_COOKIE}={old_session}"))
        write_owner_record(self.owner_file)
        self.assertFalse(app.session_valid(
            f"{app.SESSION_COOKIE}={old_session}"))
        new_session = app.make_session()
        self.assertTrue(app.session_valid(
            f"{app.SESSION_COOKIE}={new_session}"))


class TestHttpLogin(EmailAuthBase):
    def setUp(self):
        super().setUp()
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), app.Handler)
        self.port = self.server.server_address[1]
        self.thread = threading.Thread(
            target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        super().tearDown()

    def _login(self, payload):
        req = urllib.request.Request(
            f"http://127.0.0.1:{self.port}/api/v1/login",
            method="POST",
            data=json.dumps(payload).encode(),
            headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=10) as resp:
                return resp.status, json.loads(resp.read()), \
                    resp.headers.get("Set-Cookie")
        except urllib.error.HTTPError as err:
            return err.code, json.loads(err.read()), \
                err.headers.get("Set-Cookie")

    def test_email_login_flow_and_generic_error(self):
        # configure না থাকলে 503, token fallback তখনো চলে
        status, _, _ = self._login(
            {"email": DUMMY_EMAIL, "password": DUMMY_PASSWORD})
        self.assertEqual(status, 503)
        status, _, cookie = self._login(
            {"token": "unit-test-dummy-token"})
        self.assertEqual(status, 200)
        self.assertIn(app.SESSION_COOKIE, cookie)

        write_owner_record(self.owner_file)
        status, body, cookie = self._login(
            {"email": DUMMY_EMAIL, "password": DUMMY_PASSWORD})
        self.assertEqual(status, 200)
        self.assertTrue(body["ok"])
        self.assertIn("HttpOnly", cookie)
        self.assertIn("Secure", cookie)
        self.assertIn("SameSite=Strict", cookie)

        wrong_pw = self._login(
            {"email": DUMMY_EMAIL, "password": "nope-nope-nope"})
        wrong_email = self._login(
            {"email": "other@example.com", "password": DUMMY_PASSWORD})
        self.assertEqual(wrong_pw[0], 401)
        self.assertEqual(wrong_email[0], 401)
        self.assertEqual(wrong_pw[1]["error"], wrong_email[1]["error"])


class TestSetupScript(EmailAuthBase):
    def test_round_trip_no_plaintext_anywhere(self):
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp) / "owner-login.txt"
            out = Path(tmp) / "owner-auth.json"
            src.write_text(f"email={DUMMY_EMAIL}\n"
                           f"password={DUMMY_PASSWORD}\n")
            env = dict(os.environ, DASHBOARD_OWNER_AUTH_FILE=str(out))
            proc = subprocess.run(
                [sys.executable,
                 str(ROOT / "deploy" / "setup_owner_auth.py"),
                 str(src), "--shred-input"],
                capture_output=True, text=True, env=env, timeout=60)
            self.assertEqual(proc.returncode, 0, proc.stderr)
            self.assertNotIn(DUMMY_PASSWORD, proc.stdout + proc.stderr)
            self.assertFalse(src.exists())  # shred হয়েছে
            saved = out.read_text()
            self.assertNotIn(DUMMY_PASSWORD, saved)
            self.assertEqual(oct(out.stat().st_mode)[-3:], "640")
            app.OWNER_AUTH_FILE = str(out)
            app._owner_cache.update(mtime=None, record=None)
            self.assertTrue(app.verify_owner_login(
                DUMMY_EMAIL, DUMMY_PASSWORD))

    def test_short_password_refused(self):
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp) / "owner-login.txt"
            src.write_text(f"email={DUMMY_EMAIL}\npassword=short\n")
            env = dict(os.environ,
                       DASHBOARD_OWNER_AUTH_FILE=str(Path(tmp) / "o.json"))
            proc = subprocess.run(
                [sys.executable,
                 str(ROOT / "deploy" / "setup_owner_auth.py"), str(src)],
                capture_output=True, text=True, env=env, timeout=60)
            self.assertEqual(proc.returncode, 2)
            self.assertNotIn("short", proc.stdout)


if __name__ == "__main__":
    unittest.main()
