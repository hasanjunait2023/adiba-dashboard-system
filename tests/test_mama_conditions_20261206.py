"""Mama PASS WITH CONDITIONS শর্ত regression (2026-12-06)।

দুই board কাজ:
- a-to-z-step5-brother-crosstask-20261205: Brother receive-only,
  task:delegate নয়, body untrusted, auto-execution নয়,
  pen-test login role সরানো (live DB প্রমাণ evidence report-এ),
  priority/evidence field (0067)।
- redis-plan-pre-steps-execution-20261205: SET LOCAL audit,
  pool fallback alert, worker aggregate-only (live প্রমাণ report-এ),
  job schema/dead-letter, FTS limit।

Live DB আচরণের প্রমাণ evidence report-এ; এখানে static/unit guard
যাতে শর্ত ভবিষ্যতে চুপচাপ ভাঙতে না পারে।
"""

import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def read(rel):
    return (ROOT / rel).read_text(encoding="utf-8")


class TestBrotherConditions(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.app = read("api/app.py")
        cls.mig = read("migrations/0067_cross_task_priority_evidence.sql")
        cls.down = read(
            "migrations/0067_cross_task_priority_evidence_down.sql")
        cls.daemon = read("agent-daemon/adiba_agent_daemon.py")
        cls.onboard = read("deploy/onboard_brother.sh")

    def test_brother_receive_only_no_delegate(self):
        # Brother token scope তালিকায় task:delegate নেই
        self.assertIn("read:own", self.onboard)
        self.assertNotIn("task:delegate", self.onboard.split(
            "scopes")[0].split("#")[-1] if "scopes" in self.onboard
            else self.onboard)
        # create endpoint task:delegate gate-এই বাঁধা
        self.assertIn('self._require_scope("task:delegate")', self.app)

    def test_priority_evidence_field(self):
        for token in ("ADD COLUMN IF NOT EXISTS priority",
                      "'low','normal','high','urgent'",
                      "ADD COLUMN IF NOT EXISTS evidence_ref",
                      "p_priority TEXT DEFAULT 'normal'",
                      "p_evidence_ref TEXT DEFAULT NULL",
                      "invalid_priority", "invalid_evidence_ref",
                      "NEW.priority", "NEW.evidence_ref"):
            self.assertIn(token, self.mig)
        # API: POST validate + GET return
        self.assertIn("CROSS_TASK_PRIORITIES", self.app)
        self.assertIn("priority, evidence_ref", self.app)
        self.assertIn("cross_task_create(%s, %s, %s, %s, %s, %s, %s, %s)",
                      self.app)
        # runner + down
        runner = read("migrations/apply_migrations.py")
        self.assertIn('"0067", "cross_task_priority_evidence"', runner)
        self.assertIn("DROP COLUMN IF EXISTS priority", self.down)
        self.assertIn("DELETE FROM schema_migrations WHERE version = '0067'",
                      self.down)

    def test_body_untrusted_no_auto_execution(self):
        self.assertIn("UNTRUSTED cross-task body", self.mig)
        self.assertIn("'body_untrusted', true", self.mig)
        self.assertIn('item["body_untrusted"] = True', self.app)
        self.assertIn('record["body_untrusted"] = True', self.daemon)
        # mirror pending = 'পাওয়া' (চলছে শুধু accepted-এ)
        self.assertIn("WHEN 'pending' THEN 'পাওয়া'", self.mig)
        self.assertIn("WHEN 'accepted' THEN 'চলছে'", self.mig)
        # daemon auto-accept default OFF (opt-in মাত্র)
        self.assertIn('os.environ.get("ADIBA_AUTO_ACCEPT", "0") == "1"',
                      self.daemon)


class TestRedisConditions(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.app = read("api/app.py")
        cls.worker = read("worker/job_worker.py")
        cls.mig17 = read("migrations/0017_advanced_backend.sql")

    def test_set_local_audit_no_bare_set(self):
        # transaction-scoped ছাড়া session SET কোথাও নয়:
        # SET LOCAL / set_config(..., true) / UPDATE ... SET বাদে
        # bare "SET <guc>" পাওয়া যাবে না (pool-এ context ফাঁস রোধ)।
        for name, src in (("app.py", self.app),
                          ("job_worker.py", self.worker)):
            for i, line in enumerate(src.splitlines(), 1):
                if re.search(
                        r'"SET (?!LOCAL\b)(app\.|statement_timeout|'
                        r'search_path|role\b|session\b)', line):
                    self.fail(f"{name}:{i} bare SET: {line.strip()}")
                if "set_config(" in line and ", true)" not in line \
                        and "set_config('app." not in line:
                    self.fail(f"{name}:{i} set_config session-scope: "
                              f"{line.strip()}")
        self.assertIn("SET LOCAL statement_timeout", self.app)
        self.assertIn("SET LOCAL statement_timeout", self.worker)

    def test_pool_fallback_alert(self):
        self.assertIn("ALERT pool_fallback", self.app)
        self.assertIn('"alerts": alerts', self.app)
        self.assertIn("pool_fallbacks", self.app)

    def test_job_schema_dead_letter(self):
        for token in ("'queued'", "'running'", "'retry'",
                      "'succeeded'", "'dead'",
                      "max_attempts", "lease_token", "dedupe_key"):
            self.assertIn(token, self.mig17)
        # worker allowlist handler মাত্র, payload shell/SQL নয়
        for job in ("overview.refresh", "evidence.maintain",
                    "diagnostic.noop"):
            self.assertIn(job, self.worker)
        self.assertIn("unknown job_type", self.worker)

    def test_fts_limit(self):
        self.assertIn("MAX_LIMIT = 100", self.app)
        self.assertIn("return min(value, MAX_LIMIT)", self.app)
        # DB function clamp 1..100
        self.assertRegex(self.mig17,
                         r"least\(greatest\(coalesce\(p_limit, 20\), 1\), 100\)")
        self.assertIn("len(query) > 200", self.app)


if __name__ == "__main__":
    unittest.main()
