"""FEBE0905 regression: /api/v1/dashboard parked_tasks field contract।

0805 checker শর্ত ১: auth-সহ response-এ parked_tasks-এর
(parked_tasks DASH_QUERIES-এ, অর্থাৎ /api/v1/dashboard payload-এ;
/api/v1/board-এ এই key নেই — 0905 live যাচাইয়ে প্রমাণিত)
source_ref/evidence_link সরাসরি থাকতে হবে (Zara mirror row মেলানোর
জন্য)। এখানে test-client (ephemeral HTTP server + dummy token hash
থেকে owner session, fetch_dashboard mock) দিয়ে response body প্রমাণ;
live auth প্রমাণ আলাদা VPS verify script-এ, এই test live নয়।
আসল credential/DB ছোঁয়া হয় না।
"""

import hashlib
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
from unittest import mock

BACKEND = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND / "api"))
import app  # noqa: E402

ZARA_UUID = "e3d4adea-0000-4000-8000-000000000000"
PARKED_ROW = {
    "tenant_id": "adiba",
    "task_key": "cross-mirror-test",
    "title": "mirror",
    "status": "parked",
    "gate": "none",
    "origin": "cross_task",
    "description": None,
    "waiting_on": "TERMINAL rejected",
    "source_ref": f"cross_task:{ZARA_UUID}",
    "evidence_link": "teams/backend/EXAMPLE.md",
    "trigger_reason": None,
    "same_title_total": 1,
    "same_title_open": 0,
}


class TestParkedQueryContract(unittest.TestCase):
    def test_parked_query_selects_source_ref_and_evidence_link(self):
        sql = app.DASH_QUERIES["parked_tasks"]
        self.assertIn("t.source_ref", sql)
        self.assertIn("t.evidence_link", sql)
        self.assertIn("status = 'parked'", sql)


class TestParkedFieldInDashboardResponse(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._orig_token = app.TOKEN_HASH_FILE
        cls._orig_owner = app.OWNER_AUTH_FILE
        fd, cls._token_file = tempfile.mkstemp(
            prefix="adiba-test-token-hash-")
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(hashlib.sha256(
                b"unit-test-dummy-token").hexdigest())
        app.TOKEN_HASH_FILE = cls._token_file
        # Owner record থাকলে session key সেখান থেকে আসে; test-এ
        # dummy token পথই নির্দিষ্ট রাখতে owner file অনুপস্থিত রাখা।
        app.OWNER_AUTH_FILE = cls._token_file + ".missing-owner"
        app._token_cache.update(mtime=None, hash=None)
        app._owner_cache.update(mtime=None, record=None)
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), app.Handler)
        cls.port = cls.server.server_address[1]
        cls.thread = threading.Thread(
            target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        app.TOKEN_HASH_FILE = cls._orig_token
        app.OWNER_AUTH_FILE = cls._orig_owner
        app._token_cache.update(mtime=None, hash=None)
        app._owner_cache.update(mtime=None, record=None)
        os.unlink(cls._token_file)

    def _req(self, headers=None):
        req = urllib.request.Request(
            f"http://127.0.0.1:{self.port}/api/v1/dashboard",
            headers=headers or {})
        try:
            with urllib.request.urlopen(req, timeout=5) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read())

    def test_unauth_dashboard_401(self):
        status, body = self._req()
        self.assertEqual(status, 401)
        self.assertEqual(body["error"], "unauthorized")

    def test_authed_dashboard_body_has_parked_fields(self):
        session = app.make_session()
        self.assertIsNotNone(session)
        payload = {"generated_at": "test",
                   "parked_tasks": [dict(PARKED_ROW)]}
        with mock.patch.object(app, "fetch_dashboard",
                               return_value=payload):
            status, body = self._req(
                {"Cookie": f"{app.SESSION_COOKIE}={session}"})
        self.assertEqual(status, 200)
        rows = body["parked_tasks"]
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["source_ref"],
                         f"cross_task:{ZARA_UUID}")
        self.assertEqual(rows[0]["evidence_link"],
                         "teams/backend/EXAMPLE.md")


if __name__ == "__main__":
    unittest.main()
