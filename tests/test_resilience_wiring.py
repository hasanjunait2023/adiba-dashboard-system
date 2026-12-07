#!/usr/bin/env python3
"""FR244 Lane B wiring test (2026-12-06): watcher breaker + app header/log.

Pure/local: CF call stub, app subprocess ephemeral port-এ (DB না
থাকলেও health 200 degraded — header/log যাচাইয়ের জন্য যথেষ্ট)।
"""
import json
import os
import pathlib
import subprocess
import sys
import time
import unittest
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "api"))

import resilience  # noqa: E402
import watcher_config as wc  # noqa: E402


class WatcherBreakerTest(unittest.TestCase):
    def setUp(self):
        self.old_once = wc._cf_verify_once
        wc._cf_breaker.reset()

    def tearDown(self):
        wc._cf_verify_once = self.old_once
        wc._cf_breaker.reset()

    def test_dependency_failures_open_breaker_fail_fast(self):
        calls = []

        def boom(token):
            calls.append(token)
            raise wc._CfUnavailable("down")

        wc._cf_verify_once = boom
        for _ in range(3):
            self.assertEqual(wc._cf_verify("x" * 40), (0, None))
        self.assertEqual(wc.cf_breaker_snapshot()["state"], "open")
        # ৪র্থ call dependency-তে যাবেই না (fail-fast)।
        self.assertEqual(wc._cf_verify("x" * 40), (0, None))
        self.assertEqual(len(calls), 3)
        self.assertEqual(
            wc.cf_breaker_snapshot()["total_rejected"], 1)

    def test_4xx_does_not_trip_breaker(self):
        wc._cf_verify_once = lambda token: (401, None)
        for _ in range(5):
            self.assertEqual(wc._cf_verify("x" * 40), (401, None))
        self.assertEqual(wc.cf_breaker_snapshot()["state"], "closed")

    def test_success_passes_through(self):
        wc._cf_verify_once = lambda token: (200, {"success": True})
        self.assertEqual(wc._cf_verify("x" * 40),
                         (200, {"success": True}))


class AppWiringTest(unittest.TestCase):
    def test_health_echoes_request_id_and_structured_log(self):
        port = 18099
        env = dict(os.environ, API_PORT=str(port))
        proc = subprocess.Popen(
            [sys.executable, str(ROOT / "api" / "app.py")],
            stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            env=env, cwd=str(ROOT / "api"))
        try:
            deadline = time.time() + 20
            resp = None
            while time.time() < deadline:
                if proc.poll() is not None:
                    break
                try:
                    req = urllib.request.Request(
                        f"http://127.0.0.1:{port}/api/v1/health",
                        headers={"X-Request-Id": "fr244-test-123"})
                    resp = urllib.request.urlopen(req, timeout=3)
                    break
                except Exception:
                    time.sleep(0.3)
            self.assertIsNotNone(resp, "app health উত্তর দেয়নি")
            self.assertEqual(resp.headers.get("X-Request-Id"),
                             "fr244-test-123")
            payload = json.loads(resp.read().decode("utf-8"))
            self.assertIn("cloudflare_verify",
                          payload["resilience"])
            self.assertEqual(
                payload["resilience"]["cloudflare_verify"]["state"],
                "closed")
            # অবৈধ id বিশ্বাস নয় — নতুন বৈধ id ফেরত।
            req = urllib.request.Request(
                f"http://127.0.0.1:{port}/api/v1/health",
                headers={"X-Request-Id": "bad id injected"})
            resp2 = urllib.request.urlopen(req, timeout=3)
            rid2 = resp2.headers.get("X-Request-Id")
            self.assertTrue(resilience.valid_request_id(rid2))
            self.assertNotEqual(rid2, "bad id injected")
            resp2.read()
        finally:
            proc.terminate()
            try:
                _, stderr = proc.communicate(timeout=10)
            except subprocess.TimeoutExpired:
                proc.kill()
                _, stderr = proc.communicate(timeout=10)
        lines = [ln for ln in stderr.decode("utf-8", "replace")
                 .splitlines() if '"http_request"' in ln]
        self.assertTrue(lines, "structured http_request log নেই")
        entry = json.loads(lines[0])
        self.assertEqual(entry["request_id"], "fr244-test-123")
        self.assertEqual(entry["path"], "/api/v1/health")
        self.assertEqual(entry["status"], 200)
        self.assertIsNotNone(entry["first_byte_ms"])


if __name__ == "__main__":
    unittest.main()
