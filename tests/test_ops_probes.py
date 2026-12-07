#!/usr/bin/env python3
"""ops_probes unit test (2026-12-05)। Temp file + fake systemctl runner।"""
import os
import pathlib
import sys
import tempfile
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "api"))
import ops_health  # noqa: E402
import ops_probes  # noqa: E402

NOW = 1796492034.0  # 2026-12-05T23:33:54+06:00 (VPS যাচাইয়ের মুহূর্ত)


def write(path, text, mtime=None):
    pathlib.Path(path).write_text(text, encoding="utf-8")
    if mtime is not None:
        os.utime(path, (mtime, mtime))
    return str(path)


class BackupProbeTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        os.environ.pop("ADIBA_OPS_BACKUP_STATUS", None)

    def test_ok_line_age_from_timestamp(self):
        # আসল VPS status line-এর format (18:40:12+06, NOW থেকে ~4.9ঘ আগে)।
        p = write(f"{self.dir}/s.txt",
                  "OK 2026-12-05T18:40:12+06:00 base-20261205-183953 "
                  "bytes=6238977 keep=7 offvps=ok\n")
        r = ops_probes.probe_backup(now=NOW, paths=[p])
        self.assertEqual(r["status"], "ok")
        self.assertAlmostEqual(r["age_seconds"], NOW - 1796474412, delta=2)
        self.assertIn("base-20261205-183953", r["detail"])
        self.assertIn("offvps=ok", r["detail"])

    def test_fail_line_is_down(self):
        p = write(f"{self.dir}/s.txt",
                  "FAIL 2026-12-05T23:00:00+06:00 pg_basebackup exit=1\n")
        r = ops_probes.probe_backup(now=NOW, paths=[p])
        self.assertEqual(r["status"], "down")

    def test_failed_word_is_down(self):
        # পুরনো pg-basebackup.sh "FAILED" লিখত — probe-কে down-ই বলতে হবে,
        # unknown নয় (2026-12-05 fail-marker fix)।
        p = write(f"{self.dir}/s.txt",
                  "FAILED 2026-12-05T23:00:00+06:00 pg_basebackup\n")
        r = ops_probes.probe_backup(now=NOW, paths=[p])
        self.assertEqual(r["status"], "down")

    def test_missing_file_is_unknown_never_ok(self):
        r = ops_probes.probe_backup(now=NOW, paths=[f"{self.dir}/nope.txt"])
        self.assertEqual((r["status"], r["age_seconds"]), ("unknown", None))

    def test_garbage_format_is_unknown(self):
        p = write(f"{self.dir}/s.txt", "hello token=abc123\n")
        r = ops_probes.probe_backup(now=NOW, paths=[p])
        self.assertEqual(r["status"], "unknown")
        self.assertNotIn("abc123", str(r))

    def test_env_marker_takes_priority(self):
        good = write(f"{self.dir}/marker.txt",
                     "OK 2026-12-05T23:30:00+06:00 base-x bytes=1024\n")
        os.environ["ADIBA_OPS_BACKUP_STATUS"] = good
        try:
            r = ops_probes.probe_backup(now=NOW, paths=["/nonexistent"])
        finally:
            os.environ.pop("ADIBA_OPS_BACKUP_STATUS", None)
        self.assertEqual(r["status"], "ok")


def fake_show(triggers, results=None):
    """systemctl show-এর নকল output বানানো runner।"""
    results = results or {}

    def runner(argv):
        blocks = []
        for unit in argv[5:]:  # [bin, show, --no-pager, -p, props, units...]
            if unit.endswith(".timer"):
                ts = triggers.get(unit, "")
                blocks.append(f"Id={unit}\nLastTriggerUSec={ts}\n")
            else:
                res, exited = results.get(unit, ("success", ""))
                blocks.append(f"Id={unit}\nResult={res}\n"
                              f"ExecMainExitTimestamp={exited}\n")
        return "\n".join(blocks)
    return runner


FRESH = {name: "Sat 2026-12-05 23:32:00 +06"
         for name, _ in ops_probes.DEFAULT_CRON_TIMERS}


class CronProbeTest(unittest.TestCase):
    def setUp(self):
        os.environ.pop("ADIBA_OPS_CRON_TIMERS", None)
        self.dir = tempfile.mkdtemp()

    def test_all_fresh_timers_ok(self):
        r = ops_probes.probe_cron(now=NOW, runner=fake_show(FRESH),
                                  stamp_dir=self.dir)
        self.assertEqual(r["status"], "ok")
        self.assertAlmostEqual(r["age_seconds"], 114, delta=2)

    def test_failed_service_degrades(self):
        results = {"adiba-site-monitor.service":
                   ("exit-code", "Sat 2026-12-05 23:30:31 +06")}
        r = ops_probes.probe_cron(now=NOW,
                                  runner=fake_show(FRESH, results),
                                  stamp_dir=self.dir)
        self.assertEqual(r["status"], "degraded")
        self.assertIn("site-monitor", r["detail"])

    def test_overdue_frequent_timer_degrades(self):
        triggers = dict(FRESH)
        triggers["adiba-stale-task-guard.timer"] = \
            "Sat 2026-12-05 22:00:00 +06"  # 5min timer, ~1.5ঘ পুরনো
        r = ops_probes.probe_cron(now=NOW, runner=fake_show(triggers),
                                  stamp_dir=self.dir)
        self.assertEqual(r["status"], "degraded")
        self.assertIn("overdue", r["detail"])

    def test_never_triggered_timer_not_a_failure(self):
        triggers = dict(FRESH)
        triggers["adiba-wal-cleanup.timer"] = ""  # daily, এখনো চলেনি
        r = ops_probes.probe_cron(now=NOW, runner=fake_show(triggers),
                                  stamp_dir=self.dir)
        self.assertEqual(r["status"], "ok")
        self.assertIn("wal-cleanup", r["detail"])

    def test_no_systemctl_no_stamps_is_unknown(self):
        r = ops_probes.probe_cron(now=NOW, runner=lambda argv: None,
                                  stamp_dir=self.dir)
        self.assertEqual((r["status"], r["age_seconds"]), ("unknown", None))

    def test_stamp_file_fallback(self):
        for name, _ in ops_probes.DEFAULT_CRON_TIMERS:
            write(f"{self.dir}/stamp-{name}", "", mtime=NOW - 60)
        r = ops_probes.probe_cron(now=NOW, runner=lambda argv: None,
                                  stamp_dir=self.dir)
        self.assertEqual(r["status"], "ok")
        self.assertAlmostEqual(r["age_seconds"], 60, delta=1)


class SseProbeTest(unittest.TestCase):
    def setUp(self):
        ops_probes._SSE_STATE.update(last_note=None, clients=None, events=0)

    def test_no_note_is_unknown(self):
        r = ops_probes.probe_sse(now=NOW)
        self.assertEqual((r["status"], r["age_seconds"]), ("unknown", None))

    def test_fresh_note_ok_with_clients(self):
        ops_probes.sse_note(clients=2, now=NOW - 10)
        r = ops_probes.probe_sse(now=NOW)
        self.assertEqual(r["status"], "ok")
        self.assertEqual(r["age_seconds"], 10)
        self.assertIn("client 2", r["detail"])

    def test_stale_note_degraded_and_explicit_args(self):
        r = ops_probes.probe_sse(now=NOW, last_heartbeat_epoch=NOW - 600,
                                 clients=0)
        self.assertEqual(r["status"], "degraded")
        self.assertEqual(r["age_seconds"], 600)


class DeployProbeTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        ops_probes._DEPLOY_CACHE.update(key=None, value=None)
        for name in ops_probes.DEPLOY_FILES:
            write(f"{self.dir}/{name}", f"content of {name}\n")

    def test_all_files_present_ok_with_hash(self):
        r = ops_probes.probe_deploy(now=NOW, directory=self.dir)
        self.assertEqual((r["status"], r["age_seconds"]), ("ok", 0))
        self.assertIn("sha256:", r["detail"])

    def test_missing_file_is_down(self):
        os.remove(f"{self.dir}/dashboard.js")
        r = ops_probes.probe_deploy(now=NOW, directory=self.dir)
        self.assertEqual(r["status"], "down")
        self.assertIn("dashboard.js", r["detail"])

    def test_missing_directory_is_unknown(self):
        r = ops_probes.probe_deploy(now=NOW, directory=f"{self.dir}/nope")
        self.assertEqual(r["status"], "unknown")


class CollectAndAggregateTest(unittest.TestCase):
    def test_collect_feeds_aggregate_health(self):
        ops_probes._SSE_STATE.update(last_note=NOW - 5, clients=1, events=0)
        probes = ops_probes.collect_probes(now=NOW)
        self.assertEqual(set(probes), {"backup", "cron", "sse", "deploy"})
        inputs = {"db": {"status": "ok", "age_seconds": 0},
                  "api": {"status": "ok", "age_seconds": 0},
                  "collector": {"status": "ok", "age_seconds": 60},
                  "devices": [{"key": "new_vps", "status": "ok",
                               "age_seconds": 60}]}
        inputs.update(probes)
        r = ops_health.aggregate_health(inputs)
        by_key = {c["key"]: c["status"] for c in r["checks"]}
        # এই VM-এ backup marker/cron উৎস নেই -> সৎ unknown, overall ok নয়।
        self.assertEqual(by_key["sse"], "ok")
        self.assertEqual(by_key["deploy"], "ok")
        self.assertIn(by_key["backup"], ("ok", "unknown"))
        if by_key["backup"] == "unknown":
            self.assertNotEqual(r["overall"], "ok")


if __name__ == "__main__":
    unittest.main()
