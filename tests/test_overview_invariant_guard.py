"""Overview invariant guard-এর নিজের test (dev1758)।

Guard যেন সত্যিই ভাঙা invariant ধরে — শুধু PASS ছাপে না:
আসল app.py/dashboard.js-তে contract PASS, আর একটা করে needle
সরালে/বদলালে check_static সেই label-সহ FAIL দেয়।
চালানো: python3 -m unittest backend.tests.test_overview_invariant_guard
"""
import contextlib
import importlib.util
import io
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
GUARD = ROOT / "teams" / "backend" / "scripts" / \
    "overview_invariant_guard_check.py"
spec = importlib.util.spec_from_file_location("overview_guard", GUARD)
guard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guard)

APP = (ROOT / "backend" / "api" / "app.py").read_text(encoding="utf-8")
JS = (ROOT / "backend" / "api" / "dashboard.js").read_text(
    encoding="utf-8")


class OverviewInvariantGuardTest(unittest.TestCase):
    def test_real_code_passes_contract(self):
        self.assertEqual(guard.check_static(APP, JS), [])

    def test_tenant_binding_removal_is_caught(self):
        broken = APP.replace("WHERE ms.tenant_id = k.tenant_id",
                             "WHERE true")
        failures = guard.check_static(broken, JS)
        self.assertTrue(any("tenant" in f for f in failures),
                        failures)

    def test_limit1_removal_is_caught(self):
        broken = APP.replace("ORDER BY ms.sort_order LIMIT 1",
                             "ORDER BY ms.sort_order")
        failures = guard.check_static(broken, JS)
        self.assertTrue(any("LIMIT 1" in f for f in failures),
                        failures)

    def test_verification_bucket_removal_is_caught(self):
        broken = JS.replace(
            "e.verification+=ovNum(p.tasks_verification)||0;", "")
        failures = guard.check_static(APP, broken)
        self.assertTrue(any("verification" in f for f in failures),
                        failures)

    def test_mentor_first_ordering_removal_is_caught(self):
        broken = APP.replace(
            "ORDER BY s.tenant_id, (s.space_key LIKE 'mentor-%') "
            "DESC, s.sort_order, s.name",
            "ORDER BY s.tenant_id, s.sort_order, s.name")
        failures = guard.check_static(broken, JS)
        self.assertTrue(any("mentor-first" in f for f in failures),
                        failures)

    def test_spaces_limit_needle_removal_is_caught(self):
        # LIMIT বদলালে guard-এর headroom ধ্রুবক stale — ALARM চাই
        broken = APP.replace('"LIMIT 200 ",', '"LIMIT 500 ",')
        failures = guard.check_static(broken, JS)
        self.assertTrue(any("LIMIT 200" in f for f in failures),
                        failures)

    def test_spaces_headroom_thresholds(self):
        # synthetic count: <80% OK, >=80% (160) WARN, >=200 ALARM
        self.assertEqual(guard.spaces_headroom(0), ("OK", 200))
        self.assertEqual(guard.spaces_headroom(159), ("OK", 41))
        self.assertEqual(guard.spaces_headroom(160), ("WARN", 40))
        self.assertEqual(guard.spaces_headroom(199), ("WARN", 1))
        self.assertEqual(guard.spaces_headroom(200), ("ALARM", 0))
        self.assertEqual(guard.spaces_headroom(215), ("ALARM", -15))

    def test_spaces_segment_format(self):
        ok = guard.spaces_segment(42)
        self.assertIn("spaces=42/200", ok)
        self.assertIn("headroom=158", ok)
        self.assertNotIn("WARN", ok)
        warn = guard.spaces_segment(170)
        self.assertIn("spaces=170/200", warn)
        self.assertIn("headroom=30", warn)
        self.assertIn("WARN", warn)

    def test_expected_mentor_spaces_are_the_eight_live_keys(self):
        # আসল key: ৬টা dashboard.js projectLabel + extra clone
        # mentor-kevin-davey/mentor-brad-goh, সব live DB adiba
        # tenant-এ পুনঃযাচাই (febe2205); বানানো key নয়
        self.assertEqual(guard.EXPECTED_MENTOR_SPACES, (
            "mentor-01", "mentor-02", "mentor-03",
            "mentor-trader-dale", "mentor-bob-volman",
            "mentor-daviddtech", "mentor-kevin-davey",
            "mentor-brad-goh"))

    def test_mentor_spaces_missing_logic(self):
        all_eight = list(guard.EXPECTED_MENTOR_SPACES)
        self.assertEqual(guard.mentor_spaces_missing(all_eight), [])
        # extra non-mentor space + duplicate missing বানায় না
        self.assertEqual(
            guard.mentor_spaces_missing(
                all_eight + ["strategy", "mentor-01"]), [])
        self.assertEqual(
            guard.mentor_spaces_missing(all_eight[:-1]),
            ["mentor-brad-goh"])
        self.assertEqual(guard.mentor_spaces_missing([]),
                         list(guard.EXPECTED_MENTOR_SPACES))
        # ক্রম expected অনুযায়ী, input ক্রমে নয়
        self.assertEqual(
            guard.mentor_spaces_missing(
                ["mentor-brad-goh", "mentor-03"]),
            ["mentor-01", "mentor-02", "mentor-trader-dale",
             "mentor-bob-volman", "mentor-daviddtech",
             "mentor-kevin-davey"])

    def test_mentor_spaces_segment_format(self):
        all_eight = list(guard.EXPECTED_MENTOR_SPACES)
        self.assertEqual(guard.mentor_spaces_segment(all_eight),
                         "mentor-spaces=8/8")
        self.assertEqual(
            guard.mentor_spaces_segment(all_eight[:-1],
                                        synthetic=True),
            "mentor-spaces=7/8 (synthetic)")
        # extra/duplicate গুনে 8-এর বেশি দাবি নয়
        self.assertEqual(
            guard.mentor_spaces_segment(
                all_eight + ["strategy", "mentor-01"]),
            "mentor-spaces=8/8")

    def test_latency_segment_format(self):
        # febe2305: guard_ms segment সব summary লাইনে মাপা latency
        self.assertEqual(
            guard.latency_segment(100.0, now=101.234), "guard_ms=1234")
        self.assertEqual(
            guard.latency_segment(100.0, now=99.0), "guard_ms=0")

    def test_latency_warn_budget_over_10000ms(self):
        # febe0105: guard_ms >10000 হলে WARN marker দৃশ্যমান
        # (alarm নয়, exit বদল নয়); ঠিক 10000-এ WARN নয়
        self.assertEqual(
            guard.latency_segment(100.0, now=110.0), "guard_ms=10000")
        self.assertEqual(
            guard.latency_segment(100.0, now=110.001),
            "guard_ms=10001 WARN")
        self.assertEqual(
            guard.latency_segment(100.0, now=125.0),
            "guard_ms=25000 WARN")

    def test_alarm_board_key_dedup_deterministic(self):
        # একই missing set = একই key (ক্রম যাই হোক), আলাদা set =
        # আলাদা key — board-এ duplicate alert নয়
        a = guard.alarm_board_key(["mentor-02", "mentor-01"])
        b = guard.alarm_board_key(["mentor-01", "mentor-02"])
        c = guard.alarm_board_key(["mentor-01"])
        self.assertEqual(a, b)
        self.assertNotEqual(a, c)
        self.assertTrue(
            a.startswith("overview-guard-space-missing-"), a)

    def test_alarm_action_segment_dry_run_default(self):
        self.assertEqual(guard.alarm_action_segment([]),
                         "alarm-action=none")
        seg = guard.alarm_action_segment(["mentor-01"])
        self.assertIn("alarm-action=dry-run", seg)
        self.assertIn("board-key=" + guard.alarm_board_key(
            ["mentor-01"]), seg)
        # synthetic fixture কখনো আসল dispatch দাবি করে না
        seg = guard.alarm_action_segment(["mentor-01"],
                                         synthetic=True)
        self.assertIn("alarm-action=dry-run(synthetic)", seg)

    def test_dispatch_board_alert_dedup_existing_open(self):
        # খোলা একই-key alert থাকলে create নয় (upsert reset নয়)
        key = guard.alarm_board_key(["mentor-01"])
        calls = []

        def runner(cmd, **kw):
            calls.append(cmd)
            class R:
                returncode = 0
                stdout = '{"rows": ["%s|চলছে|x"]}' % key
                stderr = ""
            return R()
        state, got = guard.dispatch_board_alert(
            ["mentor-01"], runner=runner)
        self.assertEqual((state, got), ("dedup", key))
        self.assertFalse(any("create" in c for c in calls), calls)

    def test_dispatch_board_alert_creates_once_when_absent(self):
        key = guard.alarm_board_key(["mentor-brad-goh"])
        calls = []

        def runner(cmd, **kw):
            calls.append(cmd)
            class R:
                returncode = 0
                stdout = '{"rows": []}'
                stderr = ""
            return R()
        state, got = guard.dispatch_board_alert(
            ["mentor-brad-goh"], runner=runner)
        self.assertEqual((state, got), ("created", key))
        creates = [c for c in calls if "create" in c]
        self.assertEqual(len(creates), 1, calls)
        self.assertIn(key, creates[0])
        self.assertIn("backend-main", creates[0])
        self.assertIn("mentor-brad-goh", " ".join(creates[0]))

    def test_dispatch_board_alert_list_failure_is_honest(self):
        # board পড়া না গেলে create-ও নয়, সাফল্য দাবিও নয়
        calls = []

        def runner(cmd, **kw):
            calls.append(cmd)
            class R:
                returncode = 1
                stdout = ""
                stderr = "db down"
            return R()
        state, _ = guard.dispatch_board_alert(
            ["mentor-01"], runner=runner)
        self.assertEqual(state, "failed")
        self.assertFalse(any("create" in c for c in calls), calls)

    def test_main_synthetic_missing_alarm_line(self):
        # fixture: ৭/৮ synthetic missing — exit 2, guard_ms +
        # dry-run alarm-action, আসল board alert নয়
        seven = ",".join(guard.EXPECTED_MENTOR_SPACES[:-1])
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            code = guard.main(["--spaces-count", "18",
                               "--mentor-spaces", seven])
        line = buf.getvalue()
        self.assertEqual(code, 2, line)
        self.assertIn("mentor-spaces=7/8 (synthetic)", line)
        self.assertRegex(line, r"guard_ms=\d+")
        self.assertIn("alarm-action=dry-run(synthetic)", line)
        self.assertIn("board-key=overview-guard-space-missing-",
                      line)

    def test_main_synthetic_ok_line_has_latency(self):
        eight = ",".join(guard.EXPECTED_MENTOR_SPACES)
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            code = guard.main(["--spaces-count", "18",
                               "--mentor-spaces", eight])
        line = buf.getvalue()
        self.assertEqual(code, 0, line)
        self.assertIn("mentor-spaces=8/8 (synthetic)", line)
        self.assertRegex(line, r"guard_ms=\d+")
        self.assertIn("alarm-action=none", line)
        # febe0105: node segment আসল মাপ; দুটোই synthetic override
        # বলে DB fetch চলেনি — fake db_ms segment নয়
        self.assertRegex(line, r"node_ms=\d+")
        self.assertNotIn("db_ms=", line)

    def test_clone_mapping_removal_is_caught(self):
        broken = APP.replace(
            "ms.space_key = regexp_replace(k.team_id, '-team$', '')",
            "ms.space_key = k.team_id")
        failures = guard.check_static(broken, JS)
        self.assertTrue(any("clone" in f for f in failures),
                        failures)


if __name__ == "__main__":
    unittest.main()
