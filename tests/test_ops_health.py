#!/usr/bin/env python3
"""Operations Health aggregation unit test (2026-12-05)। Pure logic।"""
import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "api"))
import ops_health  # noqa: E402


def all_ok(**overrides):
    base = {key: {"status": "ok", "age_seconds": 5}
            for key in ops_health.CHECK_KEYS}
    base["backup"] = {"status": "ok", "age_seconds": 3600}
    base.update(overrides)
    return base


def check_of(result, key):
    return next(c for c in result["checks"] if c["key"] == key)


class OpsHealthTest(unittest.TestCase):
    def test_all_fresh_ok_is_overall_ok_green(self):
        r = ops_health.aggregate_health(all_ok())
        self.assertEqual(r["overall"], "ok")
        self.assertEqual(r["pill"], "green")
        self.assertEqual(r["counts"]["ok"], len(ops_health.CHECK_KEYS))
        self.assertEqual([c["key"] for c in r["checks"]],
                         list(ops_health.CHECK_KEYS))
        self.assertTrue(all(c["pill"] == "green" for c in r["checks"]))

    def test_critical_db_down_is_overall_down(self):
        r = ops_health.aggregate_health(
            all_ok(db={"status": "unavailable", "age_seconds": 1}))
        self.assertEqual(r["overall"], "down")
        self.assertEqual(r["pill"], "red")
        self.assertEqual(r["critical_down"], ["db"])
        self.assertEqual(check_of(r, "db")["pill"], "red")

    def test_noncritical_down_is_degraded_not_down(self):
        r = ops_health.aggregate_health(
            all_ok(backup={"status": "failed", "age_seconds": 10}))
        self.assertEqual(r["overall"], "degraded")
        self.assertEqual(r["down"], ["backup"])
        self.assertEqual(check_of(r, "backup")["status"], "down")

    def test_missing_check_is_honest_unknown_never_ok(self):
        inputs = all_ok()
        del inputs["cron"]
        r = ops_health.aggregate_health(inputs)
        cron = check_of(r, "cron")
        self.assertEqual(cron["status"], "unknown")
        self.assertEqual(cron["pill"], "grey")
        self.assertEqual(cron["reason"], "probe_missing")
        self.assertEqual(r["overall"], "degraded")
        self.assertEqual(r["unknown"], ["cron"])

    def test_empty_input_all_unknown_degraded_not_fake_ok_or_down(self):
        r = ops_health.aggregate_health(None)
        self.assertEqual(r["overall"], "degraded")
        self.assertEqual(r["counts"]["unknown"], r["counts"]["total"])
        self.assertEqual(r["critical_down"], [])

    def test_ok_without_age_is_unknown_freshness(self):
        r = ops_health.aggregate_health(all_ok(sse={"status": "ok"}))
        sse = check_of(r, "sse")
        self.assertEqual((sse["status"], sse["reason"]),
                         ("unknown", "age_missing"))
        self.assertEqual(r["overall"], "degraded")

    def test_stale_age_degrades_and_very_old_age_is_down(self):
        stale = ops_health.aggregate_health(
            all_ok(collector={"status": "ok", "age_seconds": 601}))
        self.assertEqual(check_of(stale, "collector")["status"], "degraded")
        self.assertEqual(stale["stale"], ["collector"])
        self.assertEqual(stale["overall"], "degraded")

        old = ops_health.aggregate_health(
            all_ok(collector={"status": "ok", "age_seconds": 3601}))
        self.assertEqual(check_of(old, "collector")["status"], "down")
        # collector critical নয়, তাই overall degraded-ই থাকে।
        self.assertEqual(old["overall"], "degraded")

    def test_stale_critical_db_beyond_down_threshold_is_overall_down(self):
        r = ops_health.aggregate_health(
            all_ok(db={"status": "ok", "age_seconds": 99999}))
        self.assertEqual(check_of(r, "db")["status"], "down")
        self.assertEqual(r["overall"], "down")

    def test_backup_daily_thresholds(self):
        # দৈনিক backup: ২৫ঘ বয়স ঠিক, ২৭ঘ stale, ৫১ঘ down।
        ok = ops_health.aggregate_health(
            all_ok(backup={"status": "ok", "age_seconds": 25 * 3600}))
        self.assertEqual(check_of(ok, "backup")["status"], "ok")
        stale = ops_health.aggregate_health(
            all_ok(backup={"status": "ok", "age_seconds": 27 * 3600}))
        self.assertEqual(check_of(stale, "backup")["status"], "degraded")
        dead = ops_health.aggregate_health(
            all_ok(backup={"status": "ok", "age_seconds": 51 * 3600}))
        self.assertEqual(check_of(dead, "backup")["status"], "down")

    def test_status_aliases_and_garbage(self):
        self.assertEqual(ops_health.normalize_status(" Healthy "), "ok")
        self.assertEqual(ops_health.normalize_status("warning"), "degraded")
        self.assertEqual(ops_health.normalize_status("offline"), "down")
        self.assertEqual(ops_health.normalize_status("banana"), "unknown")
        self.assertEqual(ops_health.normalize_status(None), "unknown")
        self.assertEqual(ops_health.normalize_status(123), "unknown")

    def test_invalid_ages_are_unknown_not_fresh(self):
        for bad in (-5, "abc", float("nan"), float("inf"), True, None):
            r = ops_health.aggregate_health(
                all_ok(api={"status": "ok", "age_seconds": bad}))
            self.assertEqual(check_of(r, "api")["status"], "unknown", bad)

    def test_devices_list_rollup(self):
        fresh = [{"key": "vm", "status": "ok", "age_seconds": 30},
                 {"key": "new_vps", "status": "ok", "age_seconds": 60}]
        r = ops_health.aggregate_health(all_ok(devices=fresh))
        dev = check_of(r, "devices")
        self.assertEqual(dev["status"], "ok")
        self.assertEqual(dev["age_seconds"], 60)
        self.assertEqual([d["key"] for d in dev["devices"]],
                         ["vm", "new_vps"])

        mixed = fresh + [{"key": "pc", "status": "offline",
                          "age_seconds": 10}]
        r = ops_health.aggregate_health(all_ok(devices=mixed))
        self.assertEqual(check_of(r, "devices")["status"], "degraded")
        self.assertEqual(r["overall"], "degraded")

        all_down = [{"key": "vm", "status": "down", "age_seconds": 1}]
        r = ops_health.aggregate_health(all_ok(devices=all_down))
        self.assertEqual(check_of(r, "devices")["status"], "down")

        r = ops_health.aggregate_health(all_ok(devices=[]))
        self.assertEqual(check_of(r, "devices")["status"], "unknown")

    def test_no_secret_echo_and_detail_redacted(self):
        r = ops_health.aggregate_health(all_ok(
            db={"status": "ok", "age_seconds": 1,
                "password": "hunter2", "token": "abc123",
                "detail": "connect ok token=abc123 Bearer xyz789"}))
        blob = str(r)
        self.assertNotIn("hunter2", blob)
        self.assertNotIn("abc123", blob)
        self.assertNotIn("xyz789", blob)
        self.assertIn("[redacted]", check_of(r, "db")["detail"])

    def test_threshold_override_and_inverted_guard(self):
        r = ops_health.aggregate_health(
            all_ok(cron={"status": "ok", "age_seconds": 51}),
            thresholds={"cron": {"stale_after": 50, "down_after": 40}})
        cron = check_of(r, "cron")
        self.assertEqual(cron["status"], "degraded")
        self.assertGreater(cron["thresholds"]["down_after"],
                           cron["thresholds"]["stale_after"])

    def test_unknown_input_keys_ignored_by_name_only(self):
        inputs = all_ok()
        inputs["mystery"] = {"status": "ok", "age_seconds": 1,
                             "secret": "nope"}
        r = ops_health.aggregate_health(inputs)
        self.assertEqual(r["ignored_keys"], ["mystery"])
        self.assertEqual(r["overall"], "ok")
        self.assertNotIn("nope", str(r))


if __name__ == "__main__":
    unittest.main()
