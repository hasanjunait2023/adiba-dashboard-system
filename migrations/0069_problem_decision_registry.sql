-- 0069_problem_decision_registry.sql — Problem/Decision Registry
-- (Alex 2026-12-06 04:06 +06; board
-- problem-decision-registry-report-system-20261206, backend slice)।
-- * Alex-এর বলা problem + system-দেখা problem + Alex-এর সিদ্ধান্ত
--   এক registry-তে: root cause, permanent fix, automation proof,
--   শেষ re-verify তারিখ/ফল, recurrence count, owner, অবস্থা।
-- * Fixed-verified মানেই শেষ নয়: heartbeat check 27
--   (teams/permanent-fixer/scripts/problem_registry_reverify.py)
--   periodic re-verify করে; fail হলে recurred + dispatch।
-- * Honesty gate DB-তেই: automation_proof + last_verify_result
--   ='pass' ছাড়া status='fixed-verified' বসবে না; recurred হলে
--   recurrence_count>=1 বাধ্যতামূলক। বানানো fixed নয়।
-- * RLS/tenant pattern 0065-এর হুবহু; adiba_api শুধু SELECT।
-- * Seed: 2026-12-06-এর আসল ১০টা entry সত্য অবস্থাসহ
--   (ON CONFLICT DO NOTHING — live update overwrite নয়)।
-- Idempotent। Down: 0069_problem_decision_registry_down.sql।
BEGIN;

CREATE TABLE IF NOT EXISTS problem_decision_registry (
    id UUID NOT NULL DEFAULT gen_random_uuid(),
    tenant_id TEXT NOT NULL REFERENCES tenants(slug)
        ON DELETE RESTRICT ON UPDATE CASCADE,
    entry_key TEXT NOT NULL
        CHECK (entry_key ~ '^[a-z0-9][a-z0-9-]{2,80}$'),
    kind TEXT NOT NULL CHECK (kind IN ('problem','decision')),
    title TEXT NOT NULL CHECK (length(btrim(title)) >= 8),
    source TEXT NOT NULL CHECK (length(btrim(source)) >= 8),
    description TEXT NOT NULL DEFAULT '',
    root_cause TEXT NOT NULL DEFAULT '',
    permanent_fix TEXT NOT NULL DEFAULT '',
    automation_proof TEXT NOT NULL DEFAULT '',
    verify_command TEXT,
    check_key TEXT,
    last_verified_at TIMESTAMPTZ,
    last_verify_result TEXT NOT NULL DEFAULT 'unknown'
        CHECK (last_verify_result IN ('pass','fail','unknown')),
    verify_due_at TIMESTAMPTZ,
    recurrence_count INTEGER NOT NULL DEFAULT 0
        CHECK (recurrence_count >= 0),
    owner_team TEXT NOT NULL CHECK (length(btrim(owner_team)) >= 3),
    status TEXT NOT NULL DEFAULT 'open'
        CHECK (status IN ('open','fixing','fixed-verified','recurred')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, entry_key),
    UNIQUE (id),
    -- Honesty gate: প্রমাণ ছাড়া fixed-verified নয়।
    CHECK (status <> 'fixed-verified' OR (
        length(btrim(automation_proof)) >= 8
        AND last_verify_result = 'pass'
        AND last_verified_at IS NOT NULL)),
    CHECK (status <> 'recurred' OR recurrence_count >= 1),
    CHECK (last_verify_result = 'unknown'
        OR last_verified_at IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_problem_registry_status
    ON problem_decision_registry (tenant_id, status, kind, entry_key);

DO $$
DECLARE t TEXT := 'problem_decision_registry';
BEGIN
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_select_own ON %I', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_insert ON %I', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_update ON %I', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_delete ON %I', t);
    EXECUTE format(
        'CREATE POLICY tenant_select_own ON %I FOR SELECT USING ('
        '(SELECT app_is_ops()) OR ((SELECT app_owner_view()) AND '
        '((SELECT app_current_tenant()) IN (''all'','''') OR '
        'tenant_id=(SELECT app_current_tenant()))) OR '
        '(tenant_id=(SELECT app_current_tenant()) AND '
        '(SELECT app_tenant_member((SELECT app_current_tenant())))))', t);
    EXECUTE format(
        'CREATE POLICY tenant_insert ON %I FOR INSERT WITH CHECK ('
        '(SELECT app_is_ops()) OR '
        '(current_setting(''app.owner_view'',true) IS DISTINCT FROM ''on'' '
        'AND tenant_id=(SELECT app_current_tenant()) AND '
        '(SELECT app_tenant_member((SELECT app_current_tenant())))))', t);
    EXECUTE format(
        'CREATE POLICY tenant_update ON %I FOR UPDATE USING ('
        '(SELECT app_is_ops()) OR '
        '(current_setting(''app.owner_view'',true) IS DISTINCT FROM ''on'' '
        'AND tenant_id=(SELECT app_current_tenant()) AND '
        '(SELECT app_tenant_member((SELECT app_current_tenant()))))) '
        'WITH CHECK ((SELECT app_is_ops()) OR '
        '(current_setting(''app.owner_view'',true) IS DISTINCT FROM ''on'' '
        'AND tenant_id=(SELECT app_current_tenant()) AND '
        '(SELECT app_tenant_member((SELECT app_current_tenant())))))', t);
    EXECUTE format(
        'CREATE POLICY tenant_delete ON %I FOR DELETE USING ('
        '(SELECT app_is_ops()) OR '
        '(current_setting(''app.owner_view'',true) IS DISTINCT FROM ''on'' '
        'AND tenant_id=(SELECT app_current_tenant()) AND '
        '(SELECT app_tenant_member((SELECT app_current_tenant())))))', t);
    EXECUTE format('DROP TRIGGER IF EXISTS trg_board_notify ON %I', t);
    EXECUTE format(
        'CREATE TRIGGER trg_board_notify AFTER INSERT OR UPDATE OR DELETE '
        'ON %I FOR EACH ROW EXECUTE FUNCTION board_notify()', t);
    EXECUTE format('REVOKE ALL ON %I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='adiba_api') THEN
        EXECUTE format('GRANT SELECT ON %I TO adiba_api', t);
        EXECUTE format(
            'REVOKE INSERT, UPDATE, DELETE ON %I FROM adiba_api', t);
    END IF;
END $$;

-- Seed ১০টা (2026-12-06 ~04:10 +06 যাচাই করা সত্য অবস্থা)।
INSERT INTO problem_decision_registry (
    tenant_id, entry_key, kind, title, source, description,
    root_cause, permanent_fix, automation_proof, verify_command,
    check_key, last_verified_at, last_verify_result, verify_due_at,
    recurrence_count, owner_team, status)
VALUES
('adiba','pickup-stale-5-10min-rule','decision',
 'Pickup/stale ৫/১০ মিনিট নিয়ম: ৫মি progress না এলে হস্তক্ষেপ, ১০মি-তে revive/escalation',
 'Alex বলেছেন 2026-12-06 03:57 +06 (board pickup-failure-permanent-fix-20261206)',
 '৩০ মিনিট stale Alex-এর জন্য বড় ব্যর্থতা; dashboard-এ no-update দেখানোর আগেই system হস্তক্ষেপ করবে। Spawn receipt ছাড়া চলছে নয়। Backlog এখনো drain হচ্ছে (orphan_queued/unjustified_wait আলাদা entry-তে track)।',
 'board create default চলছে + progress floor; spawn receipt binding ছিল না; idle_scan শুধু মাপত, actuator ছিল না।',
 'Spawn receipt guard + waiting guard (board_dispatch.py), mentor chain পাওয়া-তে handover, pickup watchdog hook প্রতি ১২০ সেকেন্ডে wake (৫মি threshold)।',
 'hook pickup-watchdog (১২০সে) + teams/production-operations/scripts/pickup_watchdog.py + test_pickup_watchdog.py ALL PASS; board task সম্পন্ন evidenceসহ',
 'python3 teams/production-operations/scripts/pickup_watchdog.py',
 'pickup-watchdog-orphan-zero', now(), 'pass',
 now() + interval '1 day', 0,
 'Production Operations Monitoring Team', 'fixed-verified'),

('adiba','idle-definition-mismatch','problem',
 'Idle সংজ্ঞা mismatch: dashboard ৪০ idle বনাম idle_scan ৪ idle',
 'Alex দেখেছেন 2026-12-06 ~04:05 +06; report teams/continuous-work-assignment/IDLE-DEFINITION-MISMATCH-2026-12-06.md',
 'Dashboard: running+verification=0 হলেই idle (queue থাকলেও)। idle_scan: queue থাকলে busy। Team universe-ও আলাদা (৪০ বনাম ৪৪)। দুটোই নিজের সংজ্ঞায় সত্য — সংজ্ঞা দুটোই defect।',
 'একক সংজ্ঞা নেই; pickup fix-এর পর মিথ্যা চলছে সরে সত্য পাওয়া হয়েছে বলে dashboard idle বেড়েছে; idle_scan assign 0 hardcode, actuator নেই।',
 'প্রস্তাব: তিন অবস্থা (working / queued-not-working / idle-empty + justified wait badge), একই canonical team registry সব surface-এ। এখনো implement হয়নি।',
 '',
 NULL, NULL, NULL, 'unknown', now() + interval '1 day', 0,
 'Continuous Work Assignment Team', 'open'),

('adiba','queue-justified-wait-split','problem',
 'Queue justified-wait বনাম unjustified-wait ভাগ দৃশ্যমান নয়',
 'System দেখেছে 2026-12-06 (pickup watchdog aggregate; Alex no-pending rule 2026-12-05 13:21 +06)',
 'অনুমোদন-অপেক্ষা/blocked/parked-এ waiting_on+escalation ছাড়া justified বনাম unjustified আলাদা করা যেত না; Alex-কে সব pending একরকম দেখাত।',
 'Wait status-এ waiting_on/escalation বাধ্যতামূলক ছিল না।',
 'Waiting guard (board_dispatch.py: waiting_on+escalation-at বাধ্যতামূলক) + watchdog justified_wait/unjustified_wait আলাদা গণনা। 2026-12-06 04:08 মাপ: justified 63, unjustified 47 — ভাগ কাজ করছে, unjustified drain চলমান।',
 'teams/production-operations/scripts/pickup_watchdog.py counts-এ justified_wait/unjustified_wait আলাদা (hook pickup-watchdog ১২০সে)',
 'python3 teams/production-operations/scripts/pickup_watchdog.py',
 'queue-justified-wait-split', now(), 'pass',
 now() + interval '1 day', 0,
 'Production Operations Monitoring Team', 'fixed-verified'),

('adiba','hr-queue-alarm-replica-hire-pickup','problem',
 'HR queue alarm / replica hire pickup: hire task পাওয়া-তে পড়ে থাকলে spawn হয়নি',
 'Alex নির্দেশ 2026-12-06 02:38 +06 (on-demand hiring permanent); HEARTBEAT check 25',
 'Actionable queue >৩ হলে replica hire dispatch হয়, কিন্তু hire-replica task pickup/spawn না হলে queue কমে না। 2026-12-06 04:08 dry-run: alarm=1, plan_hire=2, hired=0, active=2।',
 'Detection (queue alarm) ছিল, hire→spawn actuator-এর pickup প্রমাণ ছিল না।',
 'on_demand_hiring.py --apply প্রতি heartbeat tick; hire task পরের tick-এও পাওয়া থাকলে ALERT + Jamal/Adiba spawn প্রমাণ। Pickup সত্যিই হচ্ছে কিনা এখনো প্রমাণ বাকি।',
 'teams/hr-coordination/on_demand_hiring.py (HEARTBEAT check 25) + test_on_demand_hiring.py',
 'python3 teams/hr-coordination/on_demand_hiring.py',
 'hr-hiring-script-runs', NULL, 'unknown',
 now() + interval '1 day', 0,
 'HR Coordination Team', 'fixing'),

('adiba','mama-queue-bottleneck','problem',
 'Mama queue bottleneck: medium/large pack verdict-এর অপেক্ষায় কাজ আটকে',
 'Alex অনুমোদন 2026-12-06 01:03 + 01:35 +06 (clone binding Option B+C, five-clone pool)',
 'একজন Mama সব pack দেখলে queue জমে; SLA medium ১২ঘ/large ২৪ঘ। Clone binding শুধু shadow calibration (২০ pack, agreement ≥90%) পাসের পর।',
 'Verdict ক্ষমতা এক জায়গায়; medium pack-এও Mama নিজে লাগত।',
 'Five-clone pool load-balance, medium clone drain, বড়/gate ESCALATE-TO-MAMA; rubric + shadow calibration tracker। Calibration এখনো পাস হয়নি — binding চালু নয়।',
 'teams/mama-assistant/pool/ charter + MAMA-CLONE-SHADOW-CALIBRATION-TRACKER-2026-12-06.md; verdict-record alarm (HEARTBEAT check 16)',
 NULL, NULL, NULL, 'unknown', now() + interval '2 days', 0,
 'Mama Assistant Team', 'fixing'),

('adiba','report-ledger-unreported','problem',
 'Report-ledger unreported: সম্পন্ন কাজ Alex-কে জানানো হয়নি',
 'Alex নির্দেশ 2026-12-06 02:11 + 02:25 +06 (কিছু missing নয়); HEARTBEAT check 22',
 '2026-12-06 04:08 মাপ: completed=997, reported=20, baseline=843, unreported=134, oldest 1.7ঘ — ALARM। Baseline seed-এর পর আবার জমেছে।',
 'সম্পন্ন→Adiba→Alex ধাপের ledger/alarm ছিল না; জানানো হলেও record হতো না।',
 'report_ledger_check.py প্রতি tick + unreported>0 হলে একই tick-এ Alex-কে জানিয়ে --record। এখনো unreported 134 — fix কাজ করছে না পুরোপুরি, recurrence।',
 'teams/monitoring/scripts/report_ledger_check.py (HEARTBEAT check 22) + test_report_ledger_check.py',
 'python3 teams/monitoring/scripts/report_ledger_check.py',
 'report-ledger-unreported-zero', now(), 'fail',
 now() + interval '6 hours', 1,
 'Monitoring Team', 'recurred'),

('adiba','team-reporting-defects','problem',
 'Team-reporting defects: ৮৯ defect / ৩৪ team (প্রথম audit 2026-12-06 02:29)',
 'System দেখেছে 2026-12-06 02:29 +06 (Alex permanent check 02:28); board team-reporting-defects-fix-20261206',
 'Progress বদল নেই, assignee নাম নেই, evidence নেই, pickup নেই — team reporting-এ ফাঁক। Board fix কাজ চলছে (~25%, owner-split dispatch হয়েছে)।',
 'Reporting বাধ্যতামূলক check ছিল না; stale/touch আলাদা করা হতো না।',
 'team_reporting_check.py প্রতি tick (HEARTBEAT check 23) + owner-split fix dispatch। Defect শূন্য প্রমাণ বাকি।',
 'teams/monitoring/scripts/team_reporting_check.py (HEARTBEAT check 23) + test_team_reporting_check.py',
 'python3 teams/monitoring/scripts/team_reporting_check.py',
 'team-reporting-defects-zero', NULL, 'unknown',
 now() + interval '1 day', 0,
 'Monitoring Team', 'fixing'),

('adiba','vault-divergence','problem',
 'Vault divergence: VM vault dirty + hub থেকে পিছিয়ে (recurrence)',
 'System দেখেছে 2026-12-06 (HEARTBEAT check 13); board permanent-fix-vault-divergence-recurrence-20261206',
 'আগের fix-এর ~৩ঘ পর recurrence: dirty 1 file, behind 173। 2026-12-06 04:08: ff-pull OK, dirty 1 file (বয়স 3.3ঘ, owner commit বাকি)। Quality Gate verdict বাকি (board verification)।',
 'All-or-nothing dirty guard + hub ১মি cadence + owner/SLA-হীন alarm।',
 'Overlap-ভিত্তিক ff-pull + fingerprint + 24h dirty SLA alarm + named owner task (teams/permanent-fixer/VAULT-DIVERGENCE-RECURRENCE-FIX-2026-12-06.md)। Checker PASS বাকি।',
 'teams/knowledge-documentation/scripts/vault_sync_check.py (HEARTBEAT check 13)',
 'python3 teams/knowledge-documentation/scripts/vault_sync_check.py',
 'vault-sync-ok', now(), 'pass',
 now() + interval '1 day', 1,
 'Permanent Fixer Team', 'fixing'),

('adiba','zara-cross-task-accept','problem',
 'Zara cross-task accept: কাজ পাঠালেও accept প্রমাণ আসে না',
 'System দেখেছে 2026-12-05/06 (cross-a312db1e L2 alarm; board zara-heartbeat-work-accept-20261206)',
 'Zara-কে cross-task পাঠানো হলেও accept/receipt আসেনি; কাজ অনুমোদন-অপেক্ষা-তে, waiting_on: Alex সরাসরি Zara-কে inbox check/accept বলা + canonical cross-task accept। Escalation expiring।',
 'Zara-র দিকে push/daemon auto-accept setup প্রমাণিত নয়; heartbeat accept loop যাচাই বাকি।',
 'Realtime push/daemon auto-accept setup (Alex নির্দেশ 2026-12-06) + accept প্রমাণ। Alex-এর সরাসরি নির্দেশ ছাড়া এগোচ্ছে না।',
 '',
 NULL, NULL, NULL, 'unknown', now() + interval '1 day', 0,
 'Agent Ecosystem Team', 'open'),

('adiba','dashboard-counts-truth','problem',
 'Dashboard counts সত্য নয়: Done Today/Running/queue সংখ্যা ভুল বা stale',
 'Alex বলেছেন 2026-12-06 (realtime counts exact হতে হবে); audit-fix-dashboard-counts-live-20261206',
 'Capped payload থেকে count হলে সংখ্যা ভুল হয়; stale team/count Alex নিজে ধরে দিচ্ছিলেন। Aggregate SQL-এ সরানো চলমান (projectmgmt card aggregate সহ)।',
 'Payload cap + client-side গণনা; aggregate query সব জায়গায় ছিল না।',
 'Count aggregate SQL থেকে (capped payload নয়), realtime tick update, indexing audit slice। সব surface-এ exact প্রমাণ বাকি।',
 'backend aggregate endpoint + indexing audit; এই registry API-ও aggregate SQL pattern মানে',
 NULL, NULL, NULL, 'unknown', now() + interval '1 day', 0,
 'Backend Team', 'fixing')
ON CONFLICT (tenant_id, entry_key) DO NOTHING;

COMMIT;
