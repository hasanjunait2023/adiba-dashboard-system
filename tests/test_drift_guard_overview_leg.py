"""Drift guard-এর overview leg test (febe1805)।

প্রমাণ: (১) watch hash তালিকায় overview guard + dashboard.js +
app.py + node test আছে, যাতে overview-প্রাসঙ্গিক বদলে skip না
হয়; (২) পুরনো v1 PASS state নতুন leg skip করাতে পারে না,
custom overview scope-ও আলাদা; (৩) overview leg FAIL হলে
run_guard exit 2 + summary-তে overview=FAIL, সব PASS হলে
exit 0 + overview=PASS; (৪) run_overview guard-এর exit চুক্তি
(0+marker/2/বাকি) ঠিকমতো বিচার করে — marker ছাড়া exit 0
fake PASS নয়।
চালানো: python3 -m unittest backend.tests.test_drift_guard_overview_leg
"""
import importlib.util
import json
import tempfile
import types
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
GUARD = ROOT / "teams" / "backend" / "scripts" / "drift_guard_check.py"
spec = importlib.util.spec_from_file_location("drift_guard", GUARD)
guard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guard)


def stub_guard(directory, body):
    path = Path(directory) / "overview_stub.py"
    path.write_text(body, encoding="utf-8")
    return path


class WatchedFilesTest(unittest.TestCase):
    def test_overview_files_watched(self):
        files = guard.watched_files(guard.CHAIN_TEST, False)
        for label in (
                "teams/backend/scripts/overview_invariant_guard_check.py",
                "backend/api/dashboard.js",
                "backend/api/app.py",
                "backend/tests/test_dashboard_overview_panel.js",
                "backend/tests/test_dashboard_projects_grouping.js"):
            self.assertIn(label, files)
            self.assertTrue(files[label].is_file(), label)
        self.assertEqual(
            files["teams/backend/scripts/"
                  "overview_invariant_guard_check.py"],
            guard.OVERVIEW_GUARD)


class StateScopeTest(unittest.TestCase):
    def test_v1_state_never_matches(self):
        hashes = {"a": "0" * 64}
        with tempfile.TemporaryDirectory() as tmp:
            state = Path(tmp) / "state.json"
            state.write_text(json.dumps({
                "version": 1, "result": "PASS",
                "skip_backend": False, "hashes": hashes}),
                encoding="utf-8")
            self.assertFalse(
                guard.state_matches(state, hashes, False))

    def test_v2_roundtrip_and_custom_scope(self):
        hashes = {"a": "0" * 64}
        with tempfile.TemporaryDirectory() as tmp:
            state = Path(tmp) / "state.json"
            guard.save_state_atomic(state, hashes, False, False)
            self.assertTrue(
                guard.state_matches(state, hashes, False, False))
            # custom overview PASS দিয়ে default skip নয় (উল্টোটাও)
            self.assertFalse(
                guard.state_matches(state, hashes, False, True))
            self.assertFalse(
                guard.state_matches(state, {"a": "1" * 64},
                                    False, False))


class RunOverviewTest(unittest.TestCase):
    def test_exit_contract(self):
        with tempfile.TemporaryDirectory() as tmp:
            ok = stub_guard(
                tmp, "print('overview-guard: OK contract=PASS')\n")
            self.assertEqual(guard.run_overview(ok)[0], "pass")
            alarm = stub_guard(
                tmp, "import sys; print('overview-guard: ALARM x');"
                     " sys.exit(2)\n")
            self.assertEqual(guard.run_overview(alarm)[0], "fail")
            fake = stub_guard(tmp, "print('সব ঠিক আছে')\n")
            self.assertEqual(guard.run_overview(fake)[0], "error")
            broken = stub_guard(
                tmp, "import sys; sys.exit(1)\n")
            self.assertEqual(guard.run_overview(broken)[0], "error")
            self.assertEqual(
                guard.run_overview(Path(tmp) / "নেই.py")[0], "error")


class AlarmBindTest(unittest.TestCase):
    """febe0005: periodic drift leg default-এ আসল missing-এ
    dedup board alert বাঁধে (FEBE2305 সুপারিশ ১); opt-out
    dry-run; custom/fixture guard-এ কখনো board dispatch নয়।"""

    def _capture_cmd(self, overview_guard, **kwargs):
        seen = {}

        def fake_run(cmd, **_kw):
            seen["cmd"] = cmd
            return types.SimpleNamespace(
                returncode=0,
                stdout="overview-guard: OK contract=PASS\n",
                stderr="")

        with mock.patch.object(guard.subprocess, "run", fake_run):
            state, _out = guard.run_overview(overview_guard, **kwargs)
        self.assertEqual(state, "pass")
        return seen["cmd"]

    def test_default_live_leg_binds_board_alarm(self):
        cmd = self._capture_cmd(guard.OVERVIEW_GUARD)
        self.assertEqual(
            cmd[-2:], ["--alarm-action", "board"], cmd)

    def test_opt_out_dry_run_forwarded(self):
        cmd = self._capture_cmd(guard.OVERVIEW_GUARD,
                                alarm_action="dry-run")
        self.assertEqual(
            cmd[-2:], ["--alarm-action", "dry-run"], cmd)

    def test_custom_guard_never_gets_board_dispatch(self):
        # fixture/temp-copy guard-এ board flag পাঠানোই নয় —
        # synthetic missing-এ আসল dispatch অসম্ভব থাকে
        with tempfile.TemporaryDirectory() as tmp:
            stub = stub_guard(
                tmp, "print('overview-guard: OK contract=PASS')\n")
            cmd = self._capture_cmd(stub)
            self.assertNotIn("--alarm-action", cmd)

    def test_cli_default_board_and_opt_out(self):
        parser = guard.build_parser()
        self.assertEqual(
            parser.parse_args([]).overview_alarm_action, "board")
        self.assertEqual(
            parser.parse_args(
                ["--overview-alarm-action", "dry-run"]
            ).overview_alarm_action, "dry-run")

    def test_watch_state_scope_includes_alarm_action(self):
        # dry-run PASS state দিয়ে board run skip নয় (উল্টোটাও);
        # alarm_action field-ছাড়া পুরনো state-ও match নয়
        hashes = {"a": "0" * 64}
        with tempfile.TemporaryDirectory() as tmp:
            state = Path(tmp) / "state.json"
            guard.save_state_atomic(state, hashes, False, False,
                                    overview_alarm_action="dry-run")
            self.assertTrue(guard.state_matches(
                state, hashes, False, False,
                overview_alarm_action="dry-run"))
            self.assertFalse(guard.state_matches(
                state, hashes, False, False,
                overview_alarm_action="board"))
            legacy = Path(tmp) / "legacy.json"
            legacy.write_text(json.dumps({
                "version": guard.STATE_VERSION, "result": "PASS",
                "skip_backend": False, "overview_custom": False,
                "hashes": hashes}), encoding="utf-8")
            self.assertFalse(guard.state_matches(
                legacy, hashes, False, False,
                overview_alarm_action="board"))


class RunGuardOverviewLegTest(unittest.TestCase):
    def _run_guard(self, overview_result, alarm_action="board"):
        args = types.SimpleNamespace(
            skip_backend=False, overview_alarm_action=alarm_action)
        with mock.patch.object(
                guard, "run",
                return_value=("pass", "MENTOR_CHAIN_TEST_OK")), \
                mock.patch.object(guard, "run_overview",
                                  return_value=overview_result):
            return guard.run_guard(args, guard.CHAIN_TEST)

    def test_all_pass_exit0_overview_pass(self):
        code, line = self._run_guard(
            ("pass", "overview-guard: OK contract=PASS"))
        self.assertEqual(code, 0)
        self.assertIn("chain=PASS backend=PASS overview=PASS", line)

    def test_spaces_segment_surfaced_in_ok_line(self):
        # heartbeat শুধু drift লাইন log করে — spaces headroom/WARN
        # ওই লাইনেই দৃশ্যমান থাকতে হবে (febe2005)
        code, line = self._run_guard(
            ("pass", "overview-guard: OK contract=PASS "
                     "spaces=170/200 headroom=30 WARN (0.5s)"))
        self.assertEqual(code, 0)
        self.assertIn("spaces=170/200 headroom=30 WARN", line)

    def test_no_spaces_segment_no_fake_segment(self):
        code, line = self._run_guard(
            ("pass", "overview-guard: OK contract=PASS"))
        self.assertEqual(code, 0)
        self.assertNotIn("spaces=", line)
        self.assertNotIn("mentor-spaces=", line)

    def test_mentor_spaces_segment_surfaced_in_ok_line(self):
        # heartbeat শুধু drift লাইন log করে — mentor space
        # উপস্থিতি ওই লাইনেই দৃশ্যমান থাকতে হবে (febe2105/2205)
        code, line = self._run_guard(
            ("pass", "overview-guard: OK contract=PASS "
                     "spaces=18/200 headroom=182 "
                     "mentor-spaces=8/8 (4.3s)"))
        self.assertEqual(code, 0)
        self.assertIn("spaces=18/200 headroom=182", line)
        self.assertIn("mentor-spaces=8/8", line)

    def test_guard_latency_segments_surfaced(self):
        # febe2305: overview guard_ms drift লাইনে overview_ms হয়ে
        # দৃশ্যমান + drift-এর নিজের guard_ms (heartbeat log-এ
        # latency মাপা যায়, অনুমান নয়)
        code, line = self._run_guard(
            ("pass", "overview-guard: OK contract=PASS "
                     "spaces=18/200 headroom=182 "
                     "mentor-spaces=8/8 guard_ms=6300 "
                     "alarm-action=none (6.3s)"))
        self.assertEqual(code, 0)
        self.assertIn("overview_ms=6300", line)
        self.assertRegex(line, r"guard_ms=\d+")

    def test_latency_warn_budget_over_10000ms(self):
        # febe0105: overview_ms/guard_ms >10000 হলে WARN marker
        # দৃশ্যমান (alarm নয়, exit 0-ই); ঠিক 10000-এ WARN নয়
        self.assertEqual(
            guard.latency_segment(100.0, now=110.0), "guard_ms=10000")
        self.assertEqual(
            guard.latency_segment(100.0, now=110.001),
            "guard_ms=10001 WARN")
        self.assertEqual(
            guard.overview_ms_segment("guard_ms=10000"),
            "overview_ms=10000")
        self.assertEqual(
            guard.overview_ms_segment("guard_ms=12345 WARN"),
            "overview_ms=12345 WARN")
        code, line = self._run_guard(
            ("pass", "overview-guard: OK contract=PASS "
                     "mentor-spaces=8/8 alarm-action=none "
                     "node_ms=9000 db_ms=2500 "
                     "guard_ms=12345 WARN (12.3s)"))
        self.assertEqual(code, 0)
        self.assertIn("overview_ms=12345 WARN", line)
        self.assertIn("node_ms=9000", line)
        self.assertIn("db_ms=2500", line)
        self.assertIn("alarm-action=none", line)

    def test_no_overview_latency_no_fake_segment(self):
        code, line = self._run_guard(
            ("pass", "overview-guard: OK contract=PASS"))
        self.assertEqual(code, 0)
        self.assertNotIn("overview_ms=", line)
        self.assertNotIn("node_ms=", line)
        self.assertNotIn("db_ms=", line)
        self.assertRegex(line, r"guard_ms=\d+")

    def test_alarm_action_segment_surfaced_in_ok_line(self):
        # febe0005: heartbeat শুধু drift লাইন log করে —
        # alarm-action অবস্থা ওই লাইনেই দৃশ্যমান থাকতে হবে
        code, line = self._run_guard(
            ("pass", "overview-guard: OK contract=PASS "
                     "spaces=18/200 headroom=182 "
                     "mentor-spaces=8/8 alarm-action=none "
                     "guard_ms=5304 (5.3s)"))
        self.assertEqual(code, 0)
        self.assertIn("mentor-spaces=8/8", line)
        self.assertIn("alarm-action=none", line)

    def test_no_alarm_segment_no_fake_segment(self):
        code, line = self._run_guard(
            ("pass", "overview-guard: OK contract=PASS"))
        self.assertEqual(code, 0)
        self.assertNotIn("alarm-action=", line)

    def test_run_guard_forwards_alarm_action(self):
        args = types.SimpleNamespace(
            skip_backend=False, overview_alarm_action="dry-run")
        with mock.patch.object(
                guard, "run",
                return_value=("pass", "MENTOR_CHAIN_TEST_OK")), \
                mock.patch.object(
                    guard, "run_overview",
                    return_value=("pass",
                                  "overview-guard: OK")) as ov:
            code, _line = guard.run_guard(args, guard.CHAIN_TEST)
        self.assertEqual(code, 0)
        self.assertEqual(ov.call_args[0][1], "dry-run")

    def test_overview_fail_exit2(self):
        code, line = self._run_guard(
            ("fail", "overview-guard: ALARM invariant contract ভাঙা"))
        self.assertEqual(code, 2)
        self.assertIn("ALARM overview FAIL", line)
        self.assertIn("overview=FAIL", line)

    def test_overview_error_exit1(self):
        code, line = self._run_guard(
            ("error", "overview guard নেই"))
        self.assertEqual(code, 1)
        self.assertIn("overview=ERROR", line)


if __name__ == "__main__":
    unittest.main()
