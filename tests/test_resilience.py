#!/usr/bin/env python3
"""resilience (request-id + circuit breaker) unit test (2026-12-06)। Pure logic।"""
import pathlib
import sys
import threading
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "api"))
import resilience  # noqa: E402
from resilience import CircuitBreaker, CircuitOpenError  # noqa: E402


class FakeClock:
    def __init__(self):
        self.now = 1000.0

    def __call__(self):
        return self.now

    def advance(self, seconds):
        self.now += seconds


def fail():
    raise RuntimeError("boom")


class RequestIdTest(unittest.TestCase):
    def test_new_id_is_32_hex_and_unique(self):
        a, b = resilience.new_request_id(), resilience.new_request_id()
        self.assertEqual(len(a), 32)
        self.assertTrue(all(c in "0123456789abcdef" for c in a))
        self.assertNotEqual(a, b)

    def test_extract_valid_header_case_insensitive(self):
        self.assertEqual(
            resilience.extract_request_id({"x-request-id": "abc-123_X.y"}),
            "abc-123_X.y")
        self.assertEqual(
            resilience.extract_request_id({"X-CORRELATION-ID": "corr-1"}),
            "corr-1")

    def test_extract_prefers_request_id_over_correlation(self):
        self.assertEqual(
            resilience.extract_request_id(
                {"X-Correlation-Id": "corr-1", "X-Request-Id": "req-1"}),
            "req-1")

    def test_extract_invalid_or_missing_generates_new(self):
        for headers in (None, {}, {"X-Request-Id": "bad id\ninjected"},
                        {"X-Request-Id": "x" * 129},
                        {"X-Request-Id": ""},
                        {"X-Request-Id": 12345}):
            rid = resilience.extract_request_id(headers)
            self.assertTrue(resilience.valid_request_id(rid), headers)
            self.assertEqual(len(rid), 32)

    def test_scope_sets_and_restores(self):
        self.assertIsNone(resilience.get_request_id())
        with resilience.request_id_scope("outer-1") as rid:
            self.assertEqual(rid, "outer-1")
            self.assertEqual(resilience.get_request_id(), "outer-1")
            with resilience.request_id_scope() as inner:
                self.assertNotEqual(inner, "outer-1")
                self.assertEqual(resilience.get_request_id(), inner)
            self.assertEqual(resilience.get_request_id(), "outer-1")
        self.assertIsNone(resilience.get_request_id())

    def test_scope_restores_on_exception_and_rejects_invalid(self):
        with self.assertRaises(RuntimeError):
            with resilience.request_id_scope("req-x"):
                raise RuntimeError("boom")
        self.assertIsNone(resilience.get_request_id())
        with self.assertRaises(ValueError):
            with resilience.request_id_scope("bad id"):
                pass

    def test_propagation_headers_from_context(self):
        with resilience.request_id_scope("req-42"):
            self.assertEqual(resilience.propagation_headers(),
                             {"X-Request-Id": "req-42"})
        headers = resilience.propagation_headers()
        self.assertTrue(
            resilience.valid_request_id(headers["X-Request-Id"]))
        with self.assertRaises(ValueError):
            resilience.propagation_headers("bad id")


class CircuitBreakerTest(unittest.TestCase):
    def make(self, **kw):
        clock = FakeClock()
        kw.setdefault("failure_threshold", 3)
        kw.setdefault("reset_timeout", 30.0)
        return CircuitBreaker("test-dep", clock=clock, **kw), clock

    def trip(self, breaker):
        for _ in range(breaker.failure_threshold):
            with self.assertRaises(RuntimeError):
                breaker.call(fail)

    def test_closed_passes_calls_and_success_resets_failures(self):
        breaker, _ = self.make()
        self.assertEqual(breaker.call(lambda: 7), 7)
        for _ in range(2):
            with self.assertRaises(RuntimeError):
                breaker.call(fail)
        breaker.call(lambda: "ok")  # টানা-ব্যর্থতা reset
        for _ in range(2):
            with self.assertRaises(RuntimeError):
                breaker.call(fail)
        self.assertEqual(breaker.state, resilience.CLOSED)

    def test_opens_after_threshold_and_fails_fast(self):
        breaker, _ = self.make()
        self.trip(breaker)
        self.assertEqual(breaker.state, resilience.OPEN)
        called = []
        with self.assertRaises(CircuitOpenError) as ctx:
            breaker.call(lambda: called.append(1))
        self.assertEqual(called, [])  # fn চালানোই হয়নি
        self.assertGreater(ctx.exception.retry_after_seconds, 0)
        snap = breaker.snapshot()
        self.assertEqual(snap["state"], "open")
        self.assertEqual(snap["total_failures"], 3)
        self.assertEqual(snap["total_rejected"], 1)

    def test_half_open_probe_success_closes(self):
        breaker, clock = self.make()
        self.trip(breaker)
        clock.advance(29.0)
        self.assertEqual(breaker.state, resilience.OPEN)
        clock.advance(1.0)
        self.assertEqual(breaker.state, resilience.HALF_OPEN)
        self.assertEqual(breaker.call(lambda: "recovered"), "recovered")
        self.assertEqual(breaker.state, resilience.CLOSED)
        self.assertEqual(breaker.snapshot()["consecutive_failures"], 0)

    def test_half_open_probe_failure_reopens_with_new_timeout(self):
        breaker, clock = self.make()
        self.trip(breaker)
        clock.advance(30.0)
        with self.assertRaises(RuntimeError):
            breaker.call(fail)
        self.assertEqual(breaker.state, resilience.OPEN)
        clock.advance(29.0)
        with self.assertRaises(CircuitOpenError):
            breaker.call(lambda: "too soon")
        clock.advance(1.0)
        self.assertEqual(breaker.call(lambda: "ok"), "ok")
        self.assertEqual(breaker.state, resilience.CLOSED)

    def test_success_threshold_requires_multiple_probes(self):
        breaker, clock = self.make(success_threshold=2)
        self.trip(breaker)
        clock.advance(30.0)
        breaker.call(lambda: "probe1")
        self.assertEqual(breaker.state, resilience.HALF_OPEN)
        breaker.call(lambda: "probe2")
        self.assertEqual(breaker.state, resilience.CLOSED)

    def test_half_open_probe_concurrency_limit(self):
        breaker, clock = self.make(half_open_max_calls=1)
        self.trip(breaker)
        clock.advance(30.0)
        started = threading.Event()
        release = threading.Event()

        def slow_probe():
            started.set()
            release.wait(timeout=5)
            return "probe-ok"

        result = {}
        thread = threading.Thread(
            target=lambda: result.setdefault("v", breaker.call(slow_probe)))
        thread.start()
        self.assertTrue(started.wait(timeout=5))
        with self.assertRaises(CircuitOpenError):
            breaker.call(lambda: "second probe must be rejected")
        release.set()
        thread.join(timeout=5)
        self.assertEqual(result.get("v"), "probe-ok")
        self.assertEqual(breaker.state, resilience.CLOSED)

    def test_non_failure_exception_does_not_count(self):
        breaker, _ = self.make(failure_exceptions=(ConnectionError,))
        for _ in range(5):
            with self.assertRaises(ValueError):
                breaker.call(lambda: (_ for _ in ()).throw(ValueError("bug")))
        self.assertEqual(breaker.state, resilience.CLOSED)
        self.assertEqual(breaker.snapshot()["total_failures"], 0)

    def test_invalid_params_rejected(self):
        for kw in ({"failure_threshold": 0}, {"reset_timeout": 0},
                   {"success_threshold": 0}, {"half_open_max_calls": 0}):
            with self.assertRaises(ValueError):
                CircuitBreaker("x", **kw)
        with self.assertRaises(ValueError):
            CircuitBreaker("")

    def test_manual_reset(self):
        breaker, _ = self.make()
        self.trip(breaker)
        breaker.reset()
        self.assertEqual(breaker.state, resilience.CLOSED)
        self.assertEqual(breaker.call(lambda: "ok"), "ok")


if __name__ == "__main__":
    unittest.main()
