"""Superfast backend test (2026-12-06, Alex নির্দেশ) — DB ছাড়াই।

প্রমাণ: micro-cache tenant isolation (owner payload agent/অন্য
tenant পাবে না), NOTIFY invalidation, single-flight, parallel
query key-ক্রম + fail-closed, brotli/gzip variant, hourly
team join tenant-বাঁধা, versioned HTML cache।

চালানো: PYTHONPATH=backend/api python3 -m unittest \
  discover -s backend/tests -p test_superfast_backend.py
"""

import importlib.util
import json
import threading
import time
import unittest
from pathlib import Path

APP_PATH = Path(__file__).resolve().parent.parent / "api" / "app.py"
spec = importlib.util.spec_from_file_location("backend_app_sf", APP_PATH)
app = importlib.util.module_from_spec(spec)
spec.loader.exec_module(app)


def key_for(path, kind, tenant, view=None):
    principal = {"kind": kind, "tenant": tenant}
    return (path, principal["kind"], principal["tenant"],
            view or principal["tenant"])


class TestMicroCache(unittest.TestCase):
    def setUp(self):
        app._resp_cache_invalidate()

    def tearDown(self):
        app._resp_cache_invalidate()

    def test_hit_skips_builder(self):
        calls = []

        def builder():
            calls.append(1)
            return {"tasks": [1, 2, 3], "pad": "x" * 2000}

        v1, hit1 = app.cached_json_variants(("k",), builder)
        v2, hit2 = app.cached_json_variants(("k",), builder)
        self.assertFalse(hit1)
        self.assertTrue(hit2)
        self.assertEqual(len(calls), 1)
        self.assertIs(v1, v2)

    def test_tenant_isolation_pen(self):
        # Owner payload cache হলেও agent/অন্য tenant/view আলাদা
        # key — প্রত্যেকে নিজের builder-এর payload-ই পাবে।
        payloads = {
            "owner": {"secret_scope": "owner-hub", "pad": "o" * 2000},
            "agent": {"secret_scope": "agent-own", "pad": "a" * 2000},
            "other": {"secret_scope": "other-tenant", "pad": "t" * 2000},
            "all": {"secret_scope": "owner-all", "pad": "l" * 2000},
        }
        keys = {
            "owner": key_for("/api/v1/dashboard", "owner", "adiba"),
            "agent": key_for("/api/v1/dashboard", "agent", "adiba"),
            "other": key_for("/api/v1/dashboard", "agent", "hermes"),
            "all": key_for("/api/v1/dashboard", "owner", "adiba", "all"),
        }
        for name, key in keys.items():
            variants, _ = app.cached_json_variants(
                key, lambda n=name: payloads[n])
            got = json.loads(variants["raw"])
            self.assertEqual(got["secret_scope"],
                             payloads[name]["secret_scope"], name)
        # দ্বিতীয়বার (cache hit) — তবু নিজেরটাই, মিশবে না।
        for name, key in keys.items():
            variants, hit = app.cached_json_variants(
                key, lambda: {"secret_scope": "WRONG"})
            self.assertTrue(hit, name)
            got = json.loads(variants["raw"])
            self.assertEqual(got["secret_scope"],
                             payloads[name]["secret_scope"], name)

    def test_invalidate_forces_rebuild(self):
        calls = []

        def builder():
            calls.append(1)
            return {"n": len(calls), "pad": "x" * 2000}

        app.cached_json_variants(("k",), builder)
        app._resp_cache_invalidate()  # NOTIFY পথ
        variants, hit = app.cached_json_variants(("k",), builder)
        self.assertFalse(hit)
        self.assertEqual(json.loads(variants["raw"])["n"], 2)

    def test_none_payload_not_cached(self):
        variants, hit = app.cached_json_variants(("k",), lambda: None)
        self.assertIsNone(variants)
        self.assertFalse(hit)
        variants, hit = app.cached_json_variants(
            ("k",), lambda: {"ok": True, "pad": "x" * 2000})
        self.assertIsNotNone(variants)
        self.assertFalse(hit)

    def test_single_flight(self):
        calls = []
        lock = threading.Lock()

        def builder():
            with lock:
                calls.append(1)
            time.sleep(0.15)
            return {"pad": "x" * 2000}

        results = []
        threads = [threading.Thread(
            target=lambda: results.append(
                app.cached_json_variants(("k",), builder)))
            for _ in range(8)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertEqual(len(calls), 1)
        self.assertTrue(all(r[0] is results[0][0] for r in results))


class TestJsonVariants(unittest.TestCase):
    def test_brotli_smaller_than_gzip(self):
        if app._brotli is None:
            self.skipTest("brotli নেই")
        payload = {"tasks": [{"title": "কাজ " * 20, "n": i}
                             for i in range(200)]}
        variants = app._json_variants(payload)
        self.assertLess(len(variants["br"]), len(variants["gzip"]))
        self.assertLess(len(variants["gzip"]), len(variants["raw"]))

    def test_small_payload_uncompressed(self):
        variants = app._json_variants({"ok": True})
        self.assertIsNone(variants["gzip"])
        self.assertIsNone(variants["br"])


class _FakeCursor:
    description = [("v",)]

    def __init__(self, fail_on=None):
        self.fail_on = fail_on
        self._sql = ""

    def execute(self, sql, params=None):
        self._sql = sql
        if self.fail_on and self.fail_on in sql:
            raise RuntimeError("boom")

    def fetchall(self):
        return [(self._sql,)]

    def fetchone(self):
        return (1,)

    def close(self):
        pass


class _FakeConn:
    def __init__(self, fail_on=None):
        self.fail_on = fail_on

    def cursor(self):
        return _FakeCursor(self.fail_on)

    def rollback(self):
        pass

    def close(self):
        pass


class TestParallelQueries(unittest.TestCase):
    def setUp(self):
        self._orig_connect = app.db_connect
        self._orig_context = app._set_tenant_context
        self.contexts = []
        app._set_tenant_context = (
            lambda cur, tenant, actor, owner_view=False:
            self.contexts.append((tenant, actor, owner_view)))

    def tearDown(self):
        app.db_connect = self._orig_connect
        app._set_tenant_context = self._orig_context

    def test_order_and_values_preserved(self):
        app.db_connect = lambda direct=False: _FakeConn()
        queries = {f"q{i}": f"SELECT {i}" for i in range(10)}
        payload = app._run_queries(queries, app.OWNER_PRINCIPAL, None)
        self.assertEqual(list(payload.keys()),
                         ["generated_at"] + list(queries.keys()))
        for key, sql in queries.items():
            self.assertEqual(payload[key], [{"v": sql}])
        # প্রতি worker-এ tenant context বসেছে (RLS পথ অটুট)।
        self.assertTrue(self.contexts)
        self.assertTrue(all(c[0] == "adiba" for c in self.contexts))

    def test_any_failure_is_fail_closed(self):
        app.db_connect = lambda direct=False: _FakeConn(fail_on="SELECT 7")
        queries = {f"q{i}": f"SELECT {i}" for i in range(10)}
        self.assertIsNone(
            app._run_queries(queries, app.OWNER_PRINCIPAL, None))

    def test_db_unavailable_is_none(self):
        app.db_connect = lambda direct=False: None
        self.assertIsNone(app._run_queries(
            {"a": "SELECT 1"}, app.OWNER_PRINCIPAL, None))


class TestHourlyJoinTenantBound(unittest.TestCase):
    def test_hourly_new_team_join_tenant_bound(self):
        sql = app.DASH_QUERIES["hourly_new_tasks"]
        self.assertIn("tm.tenant_id = t.tenant_id", sql)


class TestVersionedHtmlCache(unittest.TestCase):
    def test_second_call_same_object(self):
        body = b'<html><a href="/dashboard.js"></a>' + b"x" * 2000
        first = app._versioned_html_entry(body)
        second = app._versioned_html_entry(body)
        self.assertIs(first, second)
        self.assertIn(b"dashboard.js?v=", first[0])


class TestWarmOnInvalidate(unittest.TestCase):
    """NOTIFY-পর background warm: refetch cold নয়, hit।"""

    def setUp(self):
        app._resp_cache_invalidate()
        with app._resp_cache_lock:
            app._resp_builders.clear()

    def tearDown(self):
        app._resp_cache_invalidate()
        with app._resp_cache_lock:
            app._resp_builders.clear()

    def test_warm_rebuilds_after_invalidate(self):
        calls = []

        def builder():
            calls.append(1)
            return {"n": len(calls), "pad": "x" * 2000}

        app.cached_json_variants(("warm",), builder)
        app._resp_cache_invalidate(warm=True)
        # SWR: dirty entry থাকে, background rebuild swap করে n=2।
        deadline = time.time() + 5
        swapped = False
        while time.time() < deadline:
            with app._resp_cache_lock:
                entry = app._resp_cache.get(("warm",))
            if entry and json.loads(entry[1]["raw"])["n"] == 2:
                swapped = True
                break
            time.sleep(0.05)
        self.assertTrue(swapped, "warm rebuild swap হয়নি")
        _v, was_hit = app.cached_json_variants(("warm",), builder)
        self.assertTrue(was_hit)

    def test_no_warm_without_flag(self):
        app.cached_json_variants(
            ("cold",), lambda: {"pad": "x" * 2000})
        app._resp_cache_invalidate()  # warm=False (default)
        time.sleep(0.6)
        with app._resp_cache_lock:
            self.assertNotIn(("cold",), app._resp_cache)

    def test_generation_guard_no_stale_resurrection(self):
        # Build চলাকালে invalidation এলে ফল cache-এ বসে না।
        def builder():
            app._resp_cache_invalidate()
            return {"pad": "x" * 2000}

        variants, _hit = app.cached_json_variants(("gen",), builder)
        self.assertIsNotNone(variants)
        with app._resp_cache_lock:
            self.assertNotIn(("gen",), app._resp_cache)

    def test_warm_respects_tenant_keys(self):
        # Warm প্রতিটা key নিজের builder দিয়েই বানায় — cross
        # tenant payload মেশে না।
        app.cached_json_variants(
            ("t", "owner"), lambda: {"who": "owner", "p": "o" * 2000})
        app.cached_json_variants(
            ("t", "agent"), lambda: {"who": "agent", "p": "a" * 2000})
        app._resp_cache_invalidate(warm=True)
        deadline = time.time() + 5
        while time.time() < deadline:
            with app._resp_cache_lock:
                done = len(app._resp_cache) == 2
            if done:
                break
            time.sleep(0.05)
        v_owner, _ = app.cached_json_variants(
            ("t", "owner"), lambda: {"who": "WRONG"})
        v_agent, _ = app.cached_json_variants(
            ("t", "agent"), lambda: {"who": "WRONG"})
        self.assertIn(b'"owner"', v_owner["raw"])
        self.assertIn(b'"agent"', v_agent["raw"])


class TestSwrP95Fix(unittest.TestCase):
    """p95 fix: dirty entry অপেক্ষা ছাড়া serve, swap-পর নতুন।"""

    def setUp(self):
        app._resp_cache_invalidate()
        with app._resp_cache_lock:
            app._resp_builders.clear()

    def tearDown(self):
        app._resp_cache_invalidate()
        with app._resp_cache_lock:
            app._resp_builders.clear()

    def test_dirty_serves_stale_then_swaps(self):
        calls = []

        def builder():
            calls.append(1)
            if len(calls) > 1:
                time.sleep(0.3)  # rebuild চলাকালে serve প্রমাণ
            return {"n": len(calls), "pad": "x" * 2000}

        app.cached_json_variants(("swr",), builder)
        app._resp_cache_invalidate(warm=True)  # NOTIFY dirty
        started = time.time()
        variants, hit = app.cached_json_variants(("swr",), builder)
        self.assertLess(time.time() - started, 0.2)
        self.assertTrue(hit)
        self.assertEqual(json.loads(variants["raw"])["n"], 1)
        deadline = time.time() + 5
        while time.time() < deadline:
            variants, _ = app.cached_json_variants(("swr",), builder)
            if json.loads(variants["raw"])["n"] == 2:
                break
            time.sleep(0.05)
        self.assertEqual(json.loads(variants["raw"])["n"], 2)

    def test_stale_bound_forces_sync_build(self):
        calls = []

        def builder():
            calls.append(1)
            return {"n": len(calls), "pad": "x" * 2000}

        app.cached_json_variants(("old",), builder)
        with app._resp_cache_lock:
            expires, variants, gen, _built = app._resp_cache[("old",)]
            app._resp_cache[("old",)] = (
                expires, variants, gen,
                time.monotonic() - app._RESP_STALE_MAX - 1)
        app._resp_cache_invalidate(warm=True)
        variants, hit = app.cached_json_variants(("old",), builder)
        self.assertFalse(hit)
        self.assertEqual(json.loads(variants["raw"])["n"], 2)

    def test_cached_build_lazy_gzip(self):
        variants, _ = app.cached_json_variants(
            ("lazy",), lambda: {"pad": "x" * 5000})
        self.assertIsNone(variants["gzip"])
        if app._brotli is not None:
            self.assertIsNotNone(variants["br"])

    def test_tenant_projects_aggregate_join(self):
        sql = app.DASH_QUERIES["tenant_projects"]
        self.assertIn("LEFT JOIN", sql)
        self.assertIn("count(*) FILTER", sql)
        self.assertNotIn("(SELECT count(*) FROM tasks k JOIN", sql)
        self.assertIn("la.tenant_id = s.tenant_id", sql)
        self.assertIn("ta.tenant_id = s.tenant_id", sql)


class TestStaticParallelCompress(unittest.TestCase):
    def test_variants_byte_identical_to_serial(self):
        import gzip as gz_mod
        body, gz, etag, br = app._static_entry("dashboard.css")
        self.assertEqual(
            gz, gz_mod.compress(body, compresslevel=9, mtime=0))
        if app._brotli is not None:
            self.assertEqual(
                br, app._brotli.compress(body, quality=9))
        # Cache hit একই object।
        self.assertIs(app._static_entry("dashboard.css")[0], body)


class TestRebuildConcurrencyBound(unittest.TestCase):
    """Anon 0158: ভিন্ন key-র সমান্তরাল rebuild global bound-এ।"""

    def setUp(self):
        app._resp_cache_invalidate()
        with app._resp_cache_lock:
            app._resp_builders.clear()

    def tearDown(self):
        app._resp_cache_invalidate()
        with app._resp_cache_lock:
            app._resp_builders.clear()

    def test_parallel_builds_bounded(self):
        active = {"now": 0, "peak": 0}
        lock = threading.Lock()

        def builder():
            with lock:
                active["now"] += 1
                active["peak"] = max(active["peak"], active["now"])
            time.sleep(0.2)
            with lock:
                active["now"] -= 1
            return {"pad": "x" * 2000}

        threads = [
            threading.Thread(
                target=app.cached_json_variants,
                args=((f"bound-{i}",), builder))
            for i in range(8)]
        for t in threads:
            t.start()
        for t in threads:
            t.join(timeout=10)
        self.assertFalse(any(t.is_alive() for t in threads))
        self.assertLessEqual(
            active["peak"], app._RESP_REBUILD_CONCURRENCY)
        self.assertGreaterEqual(active["peak"], 1)

    def test_ttl_zero_rollback_path_also_bounded(self):
        # FEBE0205: TTL=0 rollback পথও semaphore bypass করবে না —
        # নইলে rollback চালালেই unbounded build ফিরে আসে।
        active = {"now": 0, "peak": 0}
        lock = threading.Lock()

        def builder():
            with lock:
                active["now"] += 1
                active["peak"] = max(active["peak"], active["now"])
            time.sleep(0.2)
            with lock:
                active["now"] -= 1
            return {"pad": "x" * 2000}

        old_ttl = app._RESP_CACHE_TTL
        app._RESP_CACHE_TTL = 0
        try:
            threads = [
                threading.Thread(
                    target=app.cached_json_variants,
                    args=((f"ttl0-{i}",), builder))
                for i in range(8)]
            for t in threads:
                t.start()
            for t in threads:
                t.join(timeout=10)
        finally:
            app._RESP_CACHE_TTL = old_ttl
        self.assertFalse(any(t.is_alive() for t in threads))
        self.assertLessEqual(
            active["peak"], app._RESP_REBUILD_CONCURRENCY)


if __name__ == "__main__":
    unittest.main()
