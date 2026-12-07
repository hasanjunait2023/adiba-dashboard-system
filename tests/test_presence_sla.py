#!/usr/bin/env python3
"""Presence/SLA summary unit test (2026-12-05)। Pure logic।"""
import pathlib
import sys
import unittest
from datetime import datetime, timedelta, timezone

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "api"))
import presence_sla  # noqa: E402

NOW = datetime(2026, 12, 5, 17, 27, 0, tzinfo=timezone.utc)


def agent(slug="hermes", heartbeat_age=45, pending_age=None, **kw):
    base = {"slug": slug, "name": slug.title(),
            "presence_status": "online",
            "last_heartbeat_at": NOW - timedelta(seconds=heartbeat_age)
            if heartbeat_age is not None else None,
            "pending_count": 0}
    if pending_age is not None:
        base["pending_since"] = NOW - timedelta(seconds=pending_age)
        base["pending_count"] = 1
    base.update(kw)
    return base


def one(a):
    return presence_sla.summarize_presence([a], now=NOW)["agents"][0]


class PresenceTest(unittest.TestCase):
    def test_fresh_heartbeat_online(self):
        r = one(agent(heartbeat_age=45))
        self.assertEqual(r["presence_status"], "online")
        self.assertEqual(r["heartbeat_age_seconds"], 45)
        self.assertEqual(r["presence_label_bn"], "অনলাইন")

    def test_online_boundary_90s(self):
        self.assertEqual(one(agent(heartbeat_age=89))["presence_status"],
                         "online")
        self.assertEqual(one(agent(heartbeat_age=90))["presence_status"],
                         "stale")

    def test_stale_and_offline_boundary_30m(self):
        self.assertEqual(one(agent(heartbeat_age=1799))["presence_status"],
                         "stale")
        self.assertEqual(one(agent(heartbeat_age=1800))["presence_status"],
                         "offline")

    def test_no_heartbeat_never_fake_online(self):
        r = one(agent(heartbeat_age=None, presence_status="online"))
        self.assertEqual(r["presence_status"], "unknown")
        self.assertIsNone(r["heartbeat_age_seconds"])

    def test_no_heartbeat_declared_offline_is_offline(self):
        r = one(agent(heartbeat_age=None, presence_status="offline"))
        self.assertEqual(r["presence_status"], "offline")

    def test_fresh_heartbeat_but_declared_offline_is_stale(self):
        r = one(agent(heartbeat_age=10, presence_status="offline"))
        self.assertEqual(r["presence_status"], "stale")

    def test_read_only_silent_is_unknown_not_fake(self):
        r = one(agent(slug="brother", heartbeat_age=None,
                      presence_status=None, read_only=True))
        self.assertEqual(r["presence_status"], "unknown")
        self.assertIn("read-only", r["note_bn"])
        self.assertFalse(r["sla_applicable"])

    def test_iso_string_and_z_suffix(self):
        r = one(agent(last_heartbeat_at="2026-12-05T17:26:30Z"))
        self.assertEqual(r["presence_status"], "online")
        self.assertEqual(r["heartbeat_age_seconds"], 30)

    def test_garbage_heartbeat_is_unknown(self):
        r = one(agent(last_heartbeat_at="not-a-date"))
        self.assertEqual(r["presence_status"], "unknown")

    def test_future_heartbeat_clamped_and_flagged(self):
        r = one(agent(heartbeat_age=-600))
        self.assertEqual(r["heartbeat_age_seconds"], 0)
        self.assertTrue(r["heartbeat_in_future"])


class SlaTest(unittest.TestCase):
    def test_sla_boundaries(self):
        cases = [(1799, "ok"), (1800, "reminder"), (7199, "reminder"),
                 (7200, "alert"), (21599, "alert"), (21600, "blocker")]
        for age, level in cases:
            with self.subTest(age=age):
                self.assertEqual(one(agent(pending_age=age))["sla_level"],
                                 level)

    def test_no_pending_is_ok(self):
        self.assertEqual(one(agent())["sla_level"], "ok")

    def test_pending_without_age_is_unknown_not_ok(self):
        r = one(agent(pending_count=3))
        self.assertEqual(r["sla_level"], "unknown")

    def test_no_pending_info_is_unknown(self):
        a = agent()
        del a["pending_count"]
        self.assertEqual(one(a)["sla_level"], "unknown")

    def test_pending_age_seconds_input(self):
        r = one(agent(pending_age_seconds=7200, pending_count=1))
        self.assertEqual(r["sla_level"], "alert")
        self.assertEqual(r["pending_age_seconds"], 7200)


class SummaryTest(unittest.TestCase):
    def test_known_state_2026_12_05(self):
        # Hermes+Sara online, Zara offline/no heartbeat, Brother silent।
        result = presence_sla.summarize_presence([
            agent("hermes", heartbeat_age=45),
            agent("sara", heartbeat_age=60),
            agent("zara", heartbeat_age=None, presence_status="offline"),
            agent("brother", heartbeat_age=None, presence_status=None,
                  read_only=True),
        ], now=NOW)
        self.assertEqual(result["presence_counts"],
                         {"online": 2, "stale": 0, "offline": 1,
                          "unknown": 1, "total": 4})
        self.assertEqual(result["worst_sla"], "ok")
        self.assertEqual(result["worst"], [])
        self.assertEqual(result["sla_not_applicable"], 1)

    def test_worst_sorted_and_read_only_excluded(self):
        result = presence_sla.summarize_presence([
            agent("a", pending_age=1800),
            agent("b", pending_age=21600),
            agent("c", pending_age=7200),
            agent("brother", pending_age=99999, read_only=True),
            agent("d"),
        ], now=NOW)
        self.assertEqual([w["slug"] for w in result["worst"]],
                         ["b", "c", "a"])
        self.assertEqual(result["worst_sla"], "blocker")
        self.assertEqual(result["sla_counts"]["blocker"], 1)
        self.assertEqual(result["sla_counts"]["ok"], 1)

    def test_secret_fields_never_echoed(self):
        r = one(agent(token="SECRET-VALUE", password="hunter2",
                      api_key="AKIA-EXAMPLE"))
        self.assertNotIn("SECRET-VALUE", str(r))
        self.assertNotIn("hunter2", str(r))
        self.assertNotIn("token", r)

    def test_empty_input(self):
        result = presence_sla.summarize_presence([], now=NOW)
        self.assertEqual(result["presence_counts"]["total"], 0)
        self.assertEqual(result["worst_sla"], "ok")

    def test_age_bn_bengali_digits(self):
        self.assertEqual(presence_sla.format_age_bn(45), "৪৫ সেকেন্ড আগে")
        self.assertEqual(presence_sla.format_age_bn(7200), "২ ঘণ্টা আগে")
        self.assertEqual(presence_sla.format_age_bn(None), "জানা নেই")


class AdapterTest(unittest.TestCase):
    def test_tenant_overview_adapter_and_oldest_pending(self):
        row = {"slug": "hermes", "display_name": "Hermes",
               "presence_status": "online",
               "last_heartbeat_at": NOW - timedelta(seconds=30),
               "cross_in_pending": 2}
        tasks = [
            {"to_tenant": "hermes", "status": "pending",
             "created_at": NOW - timedelta(hours=3)},
            {"to_tenant": "hermes", "status": "pending",
             "created_at": NOW - timedelta(hours=1)},
            {"to_tenant": "sara", "status": "pending",
             "created_at": NOW - timedelta(hours=9)},
            {"to_tenant": "hermes", "status": "done",
             "created_at": NOW - timedelta(hours=9)},
        ]
        since = presence_sla.oldest_pending_since(tasks, "hermes")
        self.assertEqual(since, NOW - timedelta(hours=3))
        r = one(presence_sla.agent_from_tenant_overview(row, since))
        self.assertEqual(r["presence_status"], "online")
        self.assertEqual(r["sla_level"], "alert")
        self.assertEqual(r["pending_count"], 2)
        self.assertEqual(r["pending_since"],
                         (NOW - timedelta(hours=3)).isoformat())

    def test_sql_aggregate_fields_win_over_stale_summary(self):
        # Accuracy fix: SQL oldest_pending_at + live count একই
        # snapshot; summary cross_in_pending পুরনো হলেও জেতে না।
        row = {"slug": "hermes", "display_name": "Hermes",
               "presence_status": "online",
               "last_heartbeat_at": NOW - timedelta(seconds=30),
               "cross_in_pending": 0,
               "cross_in_pending_live": 5,
               "oldest_pending_at": NOW - timedelta(hours=7)}
        r = one(presence_sla.agent_from_tenant_overview(row))
        self.assertEqual(r["pending_count"], 5)
        self.assertEqual(r["pending_age_seconds"], 7 * 3600)
        self.assertEqual(r["sla_level"], "blocker")

    def test_live_zero_pending_is_ok_even_if_summary_stale(self):
        row = {"slug": "hermes", "display_name": "Hermes",
               "presence_status": "online",
               "last_heartbeat_at": NOW - timedelta(seconds=30),
               "cross_in_pending": 4,
               "cross_in_pending_live": 0,
               "oldest_pending_at": None}
        r = one(presence_sla.agent_from_tenant_overview(row))
        self.assertEqual(r["pending_count"], 0)
        self.assertIsNone(r["pending_age_seconds"])
        self.assertIsNone(r["pending_since"])
        self.assertEqual(r["sla_level"], "ok")

    def test_explicit_pending_since_wins_over_row(self):
        row = {"slug": "hermes", "cross_in_pending_live": 1,
               "oldest_pending_at": NOW - timedelta(hours=9)}
        r = one(presence_sla.agent_from_tenant_overview(
            row, pending_since=NOW - timedelta(minutes=10)))
        self.assertEqual(r["pending_age_seconds"], 600)
        self.assertEqual(r["sla_level"], "ok")


if __name__ == "__main__":
    unittest.main()
