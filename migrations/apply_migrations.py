#!/usr/bin/env python3
"""Migration runner (M5, P0-4-এ সম্পূর্ণ) — versioned, checksum-tracked,
reproducible.

ক্রম: 0001_schema_v1.sql -> seed_0001.sql -> 0002_hardening.sql
      -> 0003_live_task_board.sql -> seed_0003_live_task_board.sql
      -> 0004_board_api_grant.sql -> 0005_board_notify.sql
      -> 0006_decision_inbox.sql -> 0007_device_metrics.sql
      -> 0008_canonical_registry_mentor_gates.sql
      -> 0009_chat_bridge.sql -> 0010_attention_lifecycle.sql
      -> 0011_chat_read_state.sql -> 0012_tenant_registry.sql
      -> 0013_tenant_rls.sql -> 0014_agent_tokens.sql
প্রতিটা ফাইলের SHA256 schema_migrations-এ থাকে; একই version ভিন্ন
checksum-এ আবার এলে drift error দিয়ে থামে (চুপচাপ চালায় না)।

পূর্বশর্ত (fresh cluster): adiba_api role আগে থাকতে হবে
(backend/deploy/setup_api_user.sh) — 0004/0007-এর GRANT role ছাড়া
ব্যর্থ হবে; runner শুরুতেই যাচাই করে স্পষ্ট বার্তা দিয়ে থামে, অর্ধেক
apply করে না। 0004/0005/0007-এর মূল কপি teams/planning/live-task-board/-এ,
এখানকার কপি byte-identical (sha256 মিলিয়ে রাখতে হবে)।

ব্যবহার (VPS-এ):
  python3 apply_migrations.py --dbname adiba_system --user adiba
  python3 apply_migrations.py --dbname adiba_test --user adiba   # fresh DB প্রমাণ
  python3 apply_migrations.py --list   # dry-run: ক্রম+checksum, DB ছোঁয় না
psql subprocess ব্যবহার করে — বাড়তি dependency নেই।
"""

import argparse
import hashlib
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
MIGRATIONS = [
    ("0001", "schema_v1", HERE / "0001_schema_v1.sql"),
    ("seed_0001", "seed_v1", HERE / "seed_0001.sql"),
    ("0002", "hardening", HERE / "0002_hardening.sql"),
    ("0003", "live_task_board", HERE / "0003_live_task_board.sql"),
    ("seed_0003", "seed_live_task_board",
     HERE / "seed_0003_live_task_board.sql"),
    # P0-4: 0004/0005/0007 আগে হাতে প্রয়োগ হতো, এখন runner-এ — সবগুলো
    # idempotent (GRANT পুনরায় চলে, trigger drop+create, IF NOT EXISTS),
    # তাই live DB-তে record না থাকলেও আবার চালানো নিরাপদ।
    ("0004", "board_api_grant", HERE / "0004_board_api_grant.sql"),
    ("0005", "board_notify", HERE / "0005_board_notify.sql"),
    ("0006", "decision_inbox", HERE / "0006_decision_inbox.sql"),
    ("0007", "device_metrics", HERE / "0007_device_metrics.sql"),
    ("0008", "canonical_registry_mentor_gates",
     HERE / "0008_canonical_registry_mentor_gates.sql"),
    # 0009 live-এ হাতে প্রয়োগ হয়েছিল (record ছিল না) — idempotent,
    # runner এখন recordসহ প্রয়োগ করে। 0010 Needs Action lifecycle।
    ("0009", "chat_bridge", HERE / "0009_chat_bridge.sql"),
    ("0010", "attention_lifecycle",
     HERE / "0010_attention_lifecycle.sql"),
    # 0011 chat unread badge backend read-state (Alex bug 2026-12-05)।
    ("0011", "chat_read_state",
     HERE / "0011_chat_read_state.sql"),
    # 0012/0013 A-to-Z ধাপ ১-২: tenant registry + FORCE RLS (grant-aware)।
    # পূর্বশর্ত: backend/deploy/setup_tenant_roles.sh (cluster role)।
    ("0012", "tenant_registry",
     HERE / "0012_tenant_registry.sql"),
    ("0013", "tenant_rls",
     HERE / "0013_tenant_rls.sql"),
    # 0014 A-to-Z ধাপ ৩: token per agent + scope + revoke + grant admin।
    ("0014", "agent_tokens",
     HERE / "0014_agent_tokens.sql"),
    # 0015 A-to-Z ধাপ ৪: owner tenant toggle + All view (scoped
    # owner policy; adiba_api owner_view member, GUC owner-kind gate)।
    ("0015", "owner_tenant_view",
     HERE / "0015_owner_tenant_view.sql"),
    # 0016 A-to-Z ধাপ ৫: cross-task bus + pair kill-switch + tenant
    # suspend দরজা (Brother onboarding ops script-এ, migration-এ নয়)।
    ("0016", "cross_tasks",
     HERE / "0016_cross_tasks.sql"),
    # 0017 Redis plan pre-steps: pg_stat_statements, overview summary,
    # background job queue, FTS evidence search। পূর্বশর্ত setup script
    # pre (worker role + shared_preload_libraries)।
    ("0017", "advanced_backend",
     HERE / "0017_advanced_backend.sql"),
    # 0018 Similar-systems roadmap: Agent Card registry + figure-check।
    ("0018", "agent_cards_figure_checks",
     HERE / "0018_agent_cards_figure_checks.sql"),
    # 0019 Progress floor: running কাজ 0% নয় (status অনুযায়ী trigger)।
    ("0019", "progress_floor",
     HERE / "0019_progress_floor.sql"),
    # 0020 100% কিন্তু done নয় নিষিদ্ধ (Alex dashboard পর্যবেক্ষণ)।
    ("0020", "progress_done_consistency",
     HERE / "0020_progress_done_consistency.sql"),
    # 0021 Tenant/agent edit + soft-delete (Alex 2026-12-05 ~16:28)।
    ("0021", "tenant_edit_delete",
     HERE / "0021_tenant_edit_delete.sql"),
    # 0022 PWA Web Push subscription + audit log (Alex ~16:53)।
    ("0022", "push_subscriptions",
     HERE / "0022_push_subscriptions.sql"),
    # 0023 Tenant-agent chat bridge (Alex 18:20): external tenant main
    # thread seed + owner-only send + agent reply দরজা; brother
    # family read-only DB-তেই।
    ("0023", "tenant_chat_bridge",
     HERE / "0023_tenant_chat_bridge.sql"),
    # 0024 Goal page upgrade (Alex 18:27 + 18:29 monthly/weekly/daily):
    # roadmap/Founder Office/recommendations/tasks/plan items +
    # click-dispatch দরজা (preparation only, Tier C অপরিবর্তিত)।
    ("0024", "goal_page",
     HERE / "0024_goal_page.sql"),
    # 0025 সম্পন্ন CHECK ফাঁক: completed_at NOT NULL + evidence non-empty
    # (DB audit 2026-12-05 18:23; Alex 18:34)। vault-sync backfill
    # created_at দিয়ে (approximation, migration comment-এ স্পষ্ট)।
    ("0025", "done_integrity_checks",
     HERE / "0025_done_integrity_checks.sql"),
    # 0026 Sara bridge presence heartbeat + agent read receipt
    # (board sara-bridge-chat-presence-backend-20261205): agent_presence
    # FORCE RLS + heartbeat/receipt সরু দরজা; chat thread 0023 অপরিবর্তিত।
    ("0026", "agent_presence",
     HERE / "0026_agent_presence.sql"),
    # 0027 device_metrics.mem_balloon (VM balloon RAM সৎ হিসাব) —
    # live-এ হাতে প্রয়োগ হয়েছিল, runner-এ ছিল না; idempotent
    # (ADD COLUMN IF NOT EXISTS) বলে recordসহ আবার চলা নিরাপদ।
    ("0027", "device_mem_balloon",
     HERE / "0027_device_mem_balloon.sql"),
    # 0028 Project Next Steps section (Alex 2026-12-05 রাত): Mentor
    # 01/02/03 next-step pipeline Research→Analysis→Planning→Ready,
    # click-dispatch mentor list-এ, completed অদৃশ্য (preparation only)।
    ("0028", "project_next_steps",
     HERE / "0028_project_next_steps.sql"),
    # 0029 advance resume fix: blocked/parked থেকে queued-তে ফেরা।
    ("0029", "next_step_resume_fix",
     HERE / "0029_next_step_resume_fix.sql"),
    # 0030 Dashboard automation ধাপ ১+২ (Alex 2026-12-05 ~22:56):
    # trigger engine + quick dispatch + pause kill-switch।
    ("0030", "dashboard_automation",
     HERE / "0030_dashboard_automation.sql"),
    # 0031 dispatch bug fix (Alex 2026-12-05 23:07): dispatch মানেই
    # board চলছে 10% + item running (Working section), পাওয়া/0 নয়।
    ("0031", "next_step_dispatch_working",
     HERE / "0031_next_step_dispatch_working.sql"),
    # 0032 tenant dashboard 100% (Boss 2026-12-05 রাত): অটো-সিড
    # দরজা + cross-task own-task mirror + presence offline seed +
    # tenant-ঘটনা notify trigger।
    ("0032", "tenant_autoseed_mirror",
     HERE / "0032_tenant_autoseed_mirror.sql"),
    # 0033 Learning progress DB-sync (Alex 2026-12-05 রাত; board
    # learning-progress-db-sync-20261205): learning_progress FORCE
    # RLS + owner-only set_learning_progress() দরজা।
    ("0033", "learning_progress",
     HERE / "0033_learning_progress.sql"),
    # 0034 0032 দরজার RLS fix (live probe: tenants INSERT refuse)।
    ("0034", "tenant_seed_definer_rls",
     HERE / "0034_tenant_seed_definer_rls.sql"),
    # 0035 definer SELECT (ON CONFLICT arbiter + seed SELECT id)।
    ("0035", "tenant_seed_definer_select",
     HERE / "0035_tenant_seed_definer_select.sql"),
    # 0036 tenant_seed role fix (ALTER ROLE superuser-only probe)।
    ("0036", "tenant_seed_role_fix",
     HERE / "0036_tenant_seed_role_fix.sql"),
    # 0037 trigger engine idle/backlog (Alex 2026-12-05 23:26):
    # team idle / project Ready backlog <3 → auto task, duplicate
    # guard + why-created reason; core ৫ trigger অপরিবর্তিত।
    ("0037", "automation_idle_backlog",
     HERE / "0037_automation_idle_backlog.sql"),
    # 0038 KPI ধাপ ১ (Alex 2026-12-05 23:30): task_scores FORCE
    # RLS + record_task_score() maker-checker দরজা + প্রথম ৩
    # leaderboard score mirror seed।
    ("0038", "task_scores_kpi",
     HERE / "0038_task_scores_kpi.sql"),
    # 0039 record_task_score anchor param INTEGER (live pen-test:
    # integer literal/psycopg int দিয়ে SMALLINT দরজা ডাকা যেত না)।
    ("0039", "task_score_door_integer",
     HERE / "0039_task_score_door_integer.sql"),
    # 0040 KPI rework: adiba_api task_status_events SELECT
    # (FORCE RLS অপরিবর্তিত; live check-এ grant ফাঁক ধরা)।
    ("0040", "kpi_status_events_grant",
     HERE / "0040_kpi_status_events_grant.sql"),
    # 0041 blocked_at column + trigger (Alex 2026-12-05 23:40):
    # blocked clock হুবহু blocked মুহূর্ত থেকে, update-এ restart নয়।
    ("0041", "task_blocked_at",
     HERE / "0041_task_blocked_at.sql"),
    # 0042 PWA voice call core (Alex 2026-12-05 23:40): voice_calls
    # + settings + events FORCE RLS, সরু দরজা, Tier C voice submit
    # DB-তে বন্ধ; auto trigger default OFF, self/test call মাত্র।
    ("0042", "voice_calls",
     HERE / "0042_voice_calls.sql"),
    # 0043 blocked_at ঘড়ি now() -> clock_timestamp() (একই txn-এ
    # re-block-এও হুবহু মুহূর্ত; integration test-এ ধরা)।
    ("0043", "blocked_at_clock_timestamp",
     HERE / "0043_blocked_at_clock_timestamp.sql"),
    # 0044 Mama verdict timestamp (board
    # mama-verdict-timestamp-20261205; 0042 voice_calls সমান্তরাল
    # কাজের জন্য ছাড়া): receipts.verdict_at/verdict + CHECK;
    # backfill নেই (provable নয় বলে পুরনো NULL)।
    ("0044", "mama_verdict_timestamp",
     HERE / "0044_mama_verdict_timestamp.sql"),
    # 0045 progress guard + recurring/waiting (Alex 2026-12-05
    # 23:45; board cleanup-umbrella-progress-guard-20261205):
    # progress_changed_at trigger (touch != progress),
    # is_recurring/recurrence/next_run_at, waiting_on/escalation_at।
    ("0045", "task_progress_guard_recurring",
     HERE / "0045_task_progress_guard_recurring.sql"),
    # 0046 automation assign + unassigned sweep (Alex 2026-12-05
    # 23:45; board cleanup-dedup-seed-20261205): valid team ছাড়া
    # auto task নয়; 30m unassigned auto task parked+evidence।
    ("0046", "automation_assign_unassigned_sweep",
     HERE / "0046_automation_assign_unassigned_sweep.sql"),
    # 0047 voice call: test/manual call Adiba-system actor-এও তৈরি
    # (audit সত্য; self শুধু Alex; auto আগের মতো বন্ধ)।
    ("0047", "voice_call_system_test",
     HERE / "0047_voice_call_system_test.sql"),
    # 0048 Mama verdict 1h-record SLA + pack size/class (Alex
    # 2026-12-05 ~23:48; board
    # mama-verdict-record-sla-packsize-20261205): receipts pack_size/
    # pack_class/verdict_recorded_at + trigger wrapper-এ
    # verdict_record guard (moved-unrecorded >1h / pack SLA overdue)।
    ("0048", "mama_verdict_record_sla_packsize",
     HERE / "0048_mama_verdict_record_sla_packsize.sql"),
    # 0049 verdict-record alarm daily cap-এর পেছনে starve নয়
    # (bugfind: cap 30/30 পূর্ণ থাকায় alarm skipped_cap; pause/
    # duplicate/3-per-run guard অটুট)।
    ("0049", "verdict_record_cap_exempt",
     HERE / "0049_verdict_record_cap_exempt.sql"),
    # 0050 explicit is_ready (Alex 2026-12-05 ~23:54; board
    # backend-is-ready-home-ready-line-20261205): Ready column আর
    # task_key convention নয়, DB field; backfill শুধু যাচাইকৃত
    # m0[123]-ready-* Waiting task, trigger dispatch-এ clear করে।
    ("0050", "task_is_ready",
     HERE / "0050_task_is_ready.sql"),
    # 0051 tenant-mirror owner (Alex 2026-12-06 00:02; board
    # cross-a312db1e-owner-tenant-mirror-fix-20261206): mirror
    # assignee_team NULL -> "Unassigned" মিথ্যা; backfill +
    # sync trigger + mirror function ownerসহ।
    ("0051", "tenant_mirror_owner",
     HERE / "0051_tenant_mirror_owner.sql"),
    # 0052 receipts unique bug fix (2026-12-06; board
    # receipts-unique-bug-fix-20261206): এক submission-এ একাধিক
    # task/pack receipt — unique (tenant, task, recipient,
    # submission), task_id NOT NULL; duplicate একই task আটকায়।
    ("0052", "receipts_unique_per_task",
     HERE / "0052_receipts_unique_per_task.sql"),
    # 0053 dispatch difficulty+expected (2026-12-06; board
    # dispatch-difficulty-expected-time-20261206): tasks.difficulty
    # + expected_minutes nullable (পুরনো/auto NULL সৎ), enforcement
    # board_dispatch create CLI-তে REFUSE।
    ("0053", "task_difficulty_expected",
     HERE / "0053_task_difficulty_expected.sql"),
    # 0054 Ready সংজ্ঞা এক (2026-12-06; board
    # ready-definition-unify-board-next-steps-20261206): canonical
    # Ready = tasks.is_ready + Waiting; project_next_steps
    # stage='ready' linked board task-এরই pipeline দৃশ্য।
    ("0054", "ready_definition_unify",
     HERE / "0054_ready_definition_unify.sql"),
    # 0055 UI preference DB-sync (2026-12-06; board
    # kanban-density-db-sync-20261206): ui_preferences allowlist
    # key/value, owner-only door, FORCE RLS, SSE notify trigger।
    ("0055", "ui_preferences",
     HERE / "0055_ui_preferences.sql"),
    # 0056 auto wake-up call (Alex অনুমোদন 2026-12-06; board
    # live-voice-mic-latency-wakeup-20261206): cooldown +
    # duplicate-purpose guard, settings enabled (quiet/cap অপরিবর্তিত)।
    ("0056", "voice_wakeup_guards",
     HERE / "0056_voice_wakeup_guards.sql"),
    # 0057 Kanban mode DB-sync (2026-12-06; board
    # kanban-mode-db-sync-20261206): set_ui_preference allowlist-এ
    # kanban_mode=normal|interactive; table/RLS reuse, নতুন table নয়।
    ("0057", "ui_preferences_kanban_mode",
     HERE / "0057_ui_preferences_kanban_mode.sql"),
    # 0058 queue_pressure HR alarm sweep-exempt (2026-12-06; board
    # queue-pressure-sweep-exempt-20261206): 0046 30m unassigned
    # sweep auto-queue-* parked করে alarm→action ভাঙত; এখন exempt
    # (manual HR park অক্ষত) + আজকের sweep-parked alarm revive।
    ("0058", "queue_pressure_sweep_exempt",
     HERE / "0058_queue_pressure_sweep_exempt.sql"),
    # 0059 alarm-class sweep-exempt (2026-12-06; board
    # alarm-class-badge-sweep-exempt-heartbeat-20261206):
    # queue_pressure+verdict_record+stale/stale-escalation-*
    # 30m sweep-এ parked নয়, queue badge থেকে আলাদা।
    ("0059", "alarm_class_sweep_exempt",
     HERE / "0059_alarm_class_sweep_exempt.sql"),
    # 0060 Overview panel DB-sync (2026-12-06; board
    # overview-panel-db-sync-shortcuts-20261206):
    # set_ui_preference allowlist-এ overview_panel=open|min;
    # table/RLS reuse, নতুন table নয়।
    ("0060", "ui_preferences_overview_panel",
     HERE / "0060_ui_preferences_overview_panel.sql"),
    # 0061 Theme + chat panel DB-sync (2026-12-06; board
    # theme-chat-panel-db-sync-20261206): set_ui_preference
    # allowlist-এ theme/theme_mode/chat_panel (thread key DB-তে
    # chat_threads যাচাই); table/RLS reuse, নতুন table নয়।
    ("0061", "ui_preferences_theme_chat_panel",
     HERE / "0061_ui_preferences_theme_chat_panel.sql"),
    # 0062 Real-time tick audit (2026-12-06; board
    # dashboard-realtime-tick-audit-fix-20261206): dashboard-visible
    # বাকি সব table-এ board_notify trigger — SSE live থাকলে
    # polling বন্ধ বলে notify-ছাড়া table পুরনো থেকে যেত।
    ("0062", "realtime_notify_coverage",
     HERE / "0062_realtime_notify_coverage.sql"),
    # 0063 Panel width DB-sync (2026-12-06; board
    # panel-resize-hidden-scrollbar-20261206): set_ui_preference
    # allowlist-এ side_panel_width/overview_panel_width (px range
    # DB-তে যাচাই); table/RLS reuse, নতুন table নয়।
    ("0063", "ui_preferences_panel_width",
     HERE / "0063_ui_preferences_panel_width.sql"),
    ("0064", "realtime_pair_blocks_notify",
     HERE / "0064_realtime_pair_blocks_notify.sql"),
    # 0065 Mentor Discovery candidate DB + clone transaction + weekly
    # refresh (Alex 2026-12-06 02:32): candidates/score history/
    # refresh runs FORCE RLS, seed 10, owner-only clone দরজা,
    # Research upsert/complete ও cron schedule/activate দরজা।
    ("0065", "mentor_discovery_clone_db",
     HERE / "0065_mentor_discovery_clone_db.sql"),
    # 0066 Strategy Discovery candidate DB + clone transaction +
    # weekly refresh (Alex 2026-12-06 02:45): 0065 pattern reuse,
    # আলাদা table; seed নেই (Research shortlist upsert করবে),
    # evidence score cap, owner-only clone, Sat 10:00 Dhaka refresh।
    ("0066", "strategy_discovery_clone_db",
     HERE / "0066_strategy_discovery_clone_db.sql"),
    # 0067 Cross-task priority/evidence + UNTRUSTED body mirror
    # (Mama PASS WITH CONDITIONS 2026-12-06; brother receive-only,
    # auto-execution নয়)।
    ("0067", "cross_task_priority_evidence",
     HERE / "0067_cross_task_priority_evidence.sql"),
    # 0068 cross_tasks DELETE notify (indexing audit Slice A
    # 2026-12-06): DELETE-এও SSE, দুই tenant-কেই।
    ("0068", "cross_tasks_delete_notify",
     HERE / "0068_cross_tasks_delete_notify.sql"),
    # 0069 Problem/Decision Registry (Alex 2026-12-06 04:06):
    # problem/সিদ্ধান্ত track + recurrence + re-verify; honesty gate
    # DB-তে (proof+pass ছাড়া fixed-verified নয়); seed আসল ১০টা।
    ("0069", "problem_decision_registry",
     HERE / "0069_problem_decision_registry.sql"),
    # 0070 Board title professional English only (Alex 2026-12-05,
    # board-title-english-rule-20261205): adiba tenant-এ Bengali/
    # non-Latin title DB trigger-এ REFUSE + clone title English।
    ("0070", "board_title_english_only",
     HERE / "0070_board_title_english_only.sql"),
    # 0071 Decision Inbox title professional English only (Alex
    # 2026-12-05, decision-inbox-title-english-20261206): 0070-এর
    # একই guard decision_requests-এ, শুধু adiba tenant।
    ("0071", "decision_title_english_only",
     HERE / "0071_decision_title_english_only.sql"),
    # 0072 Producer waiting guard (Alex 2026-12-06 04:10): DB
    # sweep/producer waiting_on+escalation ছাড়া park করে
    # unjustified wait তৈরি করতে পারবে না; alias gap fixসহ।
    ("0072", "producer_waiting_guard",
     HERE / "0072_producer_waiting_guard.sql"),
    # 0073 Verification checker DB guard (2026-12-06): CLI guard-এর
    # সৎ সীমা বন্ধ — সরাসরি DB producer checker assign প্রমাণ ছাড়া
    # verification-এ পাঠাতে পারবে না (deferred constraint trigger,
    # শুধু adiba); discovery refresh producer checker task+verify
    # event একই transaction-এ তৈরি করে; পুরনো stock অক্ষত।
    ("0073", "verification_checker_db_guard",
     HERE / "0073_verification_checker_db_guard.sql"),
    # 0074 Founder Next Moves (Alex 2026-12-06 04:44): card table
    # + RLS + dispatch/tick/complete/refill সরু দরজা; সবসময় ১৫
    # active slot, pool score ক্রমে refill; Tier C auto নয়।
    ("0074", "founder_next_moves",
     HERE / "0074_founder_next_moves.sql"),
    # 0075 Next Moves upsert auto-refill সরানো (proof-এ ধরা:
    # score ক্রম ভাঙত); refill শুধু dispatch/complete/refill-এ।
    ("0075", "founder_next_moves_upsert_no_refill",
     HERE / "0075_founder_next_moves_upsert_no_refill.sql"),
    # 0076 trigger_type allowlist-এ founder_next_move (proof-এ
    # ধরা: dispatch board task constraint-এ আটকাত)।
    ("0076", "founder_next_move_trigger_type",
     HERE / "0076_founder_next_move_trigger_type.sql"),
    # 0077 B-016 fix (2026-12-06 04:54): tenant_seed Bengali welcome
    # title 0070 guard-এ আটকে cross-task 503; welcome English +
    # existence guard, mirror title adiba-তে English fallback।
    ("0077", "tenant_seed_title_guard_fix",
     HERE / "0077_tenant_seed_title_guard_fix.sql"),
    # 0078 Next Moves actor gate null-safe (seed verification-এ
    # ধরা: app.actor NULL হলে actor_ok(true) দরজা — upsert/
    # tick/complete/refill — three-valued logic-এ খুলে যেত)।
    ("0078", "founder_next_moves_actor_null_gate",
     HERE / "0078_founder_next_moves_actor_null_gate.sql"),
    # 0079 Hermes proposal 3: lightweight progress endpoint দরজা
    # update_task_progress() (write:own, tenant দেয়াল, monotonic,
    # 100 নয়, touch-এ progress ঘড়ি নড়ে না)।
    ("0079", "task_progress_endpoint",
     HERE / "0079_task_progress_endpoint.sql"),
    # 0080 Adiba Personal Kanban (Alex 2026-12-06 05:15/05:17):
    # adiba_personal_tasks + stage/evidence guard দরজা + Problem
    # section severity column/create দরজা + প্রথম card seed।
    ("0080", "adiba_personal_kanban",
     HERE / "0080_adiba_personal_kanban.sql"),
    # 0081 Checker FAIL fix: watcher peer role adiba-কে
    # adiba_personal_tasks SELECT + record_adiba_kanban_watcher
    # EXECUTE (direct write নয়, দরজা দিয়েই লেখা)।
    ("0081", "adiba_kanban_watcher_grant",
     HERE / "0081_adiba_kanban_watcher_grant.sql"),
    # 0082 Founder Next Moves Mentor toggle (Alex 2026-12-06
    # 05:26): founder/mentor আলাদা scope-এ 15+15 active slot,
    # verified-ready mentor plan constraint, atomic dispatch-many,
    # scope-wise refill; Tier C approval-prep মাত্র।
    ("0082", "founder_next_moves_mentor_scope",
     HERE / "0082_founder_next_moves_mentor_scope.sql"),
    # 0083 Adiba Kanban auto-create + stage auto-sync (Alex
    # 2026-12-06 06:15): tasks trigger — Alex-source/--kanban
    # dispatch-এ Received card auto, board status থেকে stage
    # এক ধাপ করে sync, dedup partial unique index।
    ("0083", "adiba_kanban_auto_sync",
     HERE / "0083_adiba_kanban_auto_sync.sql"),
    # 0084 Cross-task status consistency guard (Zara report
    # 2026-12-06 done-vs-blocked অমিল): blocked status + note,
    # done-এ evidence/note বাধ্যতামূলক, transition matrix trigger,
    # decided_at stamp fix, consistency check function।
    ("0084", "cross_task_status_consistency_guard",
     HERE / "0084_cross_task_status_consistency_guard.sql"),
    # 0085 Agent dashboard session verify (Zara Kanban blocked
    # 2026-12-06): Bearer token -> স্বল্পমেয়াদি tenant-scoped
    # read-only session cookie; প্রতি request-এ token_id fresh
    # যাচাই, revoke সঙ্গে সঙ্গে কার্যকর। Owner credential নয়।
    ("0085", "agent_session_verify",
     HERE / "0085_agent_session_verify.sql"),
    # 0086 G2 High fix: board_task_overview security_invoker=true
    # (view owner অধিকারে RLS মূল্যায়ন বন্ধ; tenant leak পথ বন্ধ)।
    ("0086", "board_task_overview_security_invoker",
     HERE / "0086_board_task_overview_security_invoker.sql"),
    # 0087 FR244 Lane E (Alex খরচ-শূন্য, 2026-12-06): V6
    # search_evidence (source prior chain_event 0.3 + শর্তসাপেক্ষ
    # OR-fallback; Lane D pilot recall 0.875) + cost_ledger
    # append-only schema/ingestion দরজা (UNKNOWN সৎ, শূন্য নয়)।
    ("0087", "fr244_v6_search_cost_ledger",
     HERE / "0087_fr244_v6_search_cost_ledger.sql"),
    # 0088 Lane E live test fix: cost_ledger append-only trigger
    # statement-level (row-level RLS 0-row-তে নীরব no-op হতো)।
    ("0088", "cost_ledger_append_only_statement",
     HERE / "0088_cost_ledger_append_only_statement.sql"),
    # 0089 Wave2 Backend: trial registry DB append-only +
    # strict 24-cap/sequential enforce (P0-3; trial শুরু নয়)।
    ("0089", "trial_registry_append_only",
     HERE / "0089_trial_registry_append_only.sql"),
    # 0090 Wave2 Backend: cap-পূর্ণ অবস্থায় idempotent retry
    # pre-check (0089 live test-এ ধরা)।
    ("0090", "trial_registry_idempotent_retry",
     HERE / "0090_trial_registry_idempotent_retry.sql"),
    # 0091 HR rest toggle: rest_mode preference + push suppression।
    ("0091", "ui_preferences_rest_mode",
     HERE / "0091_ui_preferences_rest_mode.sql"),
    # 0092 Cross-task sender-cancel Option B (Alex approve
    # 2026-12-06): cancelled terminal, pending-only, sender-only।
    ("0092", "cross_task_sender_cancel",
     HERE / "0092_cross_task_sender_cancel.sql"),
    # 0093 Mentor Discovery cloned exclusion refill guard
    # (Alex 2026-12-06 14:28): cloned mentor refill-এ ফিরবে না।
    ("0093", "mentor_discovery_cloned_exclude",
     HERE / "0093_mentor_discovery_cloned_exclude.sql"),
    # 0094 tasks_is_ready_sync trigger regex ছয়-mentor
    # (dale/volman/davidd(tech)? ready prefix; app.py filter-এর সঙ্গে)।
    ("0094", "is_ready_six_mentor_prefix",
     HERE / "0094_is_ready_six_mentor_prefix.sql"),
    # 0095 PF Guard B-020 dedup claim (board
    # pf-guard-staging-migrations-20261206-1849): assignment_claims
    # surrogate PK + active partial unique + release trigger guard
    # (checker শর্ত C/E/F) + FORCE RLS। Staging proof + checker
    # PASS ছাড়া live নয়।
    ("0095", "pf_guard_assignment_claims",
     HERE / "0095_pf_guard_assignment_claims.sql"),
    # 0096 PF Guard B-023 receipt correction audit (একই board):
    # receipt_time_corrections append-only + proof/checker purpose/
    # chain trigger guard (শর্ত A/B/C/D/F) + FORCE RLS। Staging
    # proof + checker PASS ছাড়া live নয়।
    ("0096", "pf_guard_receipt_corrections",
     HERE / "0096_pf_guard_receipt_corrections.sql"),
    # 0097 Repository Discovery candidate DB + owner dispatch
    # (board repo-discovery-toggle-20261206): RLS + dispatch board
    # task (Jamal routing), seed research JSON থেকে script-এ।
    ("0097", "repo_discovery_candidates",
     HERE / "0097_repo_discovery_candidates.sql"),
    # 0098 Repo Discovery rank tie-break fit→maintenance (checker
    # C1, board repo-discovery-rank-tiebreak-fix-20261206):
    # recompute ORDER BY score DESC, fit DESC, maintenance DESC,
    # candidate_key + সব tenant rank recompute।
    ("0098", "repo_discovery_rank_tiebreak",
     HERE / "0098_repo_discovery_rank_tiebreak.sql"),
    # 0099 Repository Discovery score history append-only snapshot
    # (board repo-discovery-weekly-refresh-20261206): weekly
    # refresh-এর score/rank ইতিহাস, run_id idempotent।
    ("0099", "repo_discovery_score_history",
     HERE / "0099_repo_discovery_score_history.sql"),
    # 0100 Dashboard Developer Mode Slice 1a backend (board
    # dashboard-developer-mode-slice1a-backend-20261206): dev_comments
    # FORCE RLS + dispatch_dev_comment (maker+checker+chain+receipt,
    # idempotent, Tier C gate) + dev_mode preference allowlist।
    ("0100", "dashboard_developer_mode",
     HERE / "0100_dashboard_developer_mode.sql"),
    # 0101 Audit chain tip fix (board
    # audit-chain-fork-cross-task-fix-20261207): seq inversion
    # (14003/14004) — trigger true-tip select + seq lock-এর পরে,
    # verify hash-link traversal। Audit row mutation নয়।
    ("0101", "audit_chain_tip_fix",
     HERE / "0101_audit_chain_tip_fix.sql"),
    # 0102 Mentor resource ledger (Alex 2026-12-07 transcript live
    # card; board mentor-card-ledger-backend-20261207): hardcoded
    # JS snapshot-এর বদলে DB row + target 100, FORCE RLS,
    # board_notify SSE; লেখক shared/scripts/mentor_ledger_sync.py।
    ("0102", "mentor_resource_ledger",
     HERE / "0102_mentor_resource_ledger.sql"),
    # 0103 agent_hub_functions skeleton ইচ্ছাকৃতভাবে unregistered
    # (আলাদা gate)। 0104 cross mirror accepted-orphan fix (board
    # cross-mirror-orphan-permanent-fix-20261207): accepted mirror
    # receipt ছাড়া চলছে নয় — main হলে justified wait, named হলে
    # queued; ON CONFLICT justified wait overwrite নয়।
    ("0104", "cross_mirror_orphan_fix",
     HERE / "0104_cross_mirror_orphan_fix.sql"),
    # 0105 Kanban sync evidence-refresh fix (board
    # kanban-sync-evidence-refresh-fix-20261207): already
    # final/monitoring card-এ board evidence correction
    # propagate + audit; postgres apply (0083 পথ)।
    ("0105", "kanban_sync_evidence_refresh",
     HERE / "0105_kanban_sync_evidence_refresh.sql"),
    # 0106 cross mirror terminal rejected/cancelled marker (board
    # backend-parked-rejected-mismatch-20261207, Zara audit
    # a3f7a57c): rejected mirror parked + TERMINAL waiting_on +
    # evidence, resumable wait থেকে আলাদা।
    ("0106", "cross_mirror_terminal_rejected",
     HERE / "0106_cross_mirror_terminal_rejected.sql"),
    # 0107 cross-task done-gate (board
    # backend-hermes-done-gate-20261207): done-এ status_note
    # AND evidence_ref দুটোই বাধ্যতামূলক, decide 5-arg।
    ("0107", "cross_task_done_gate",
     HERE / "0107_cross_task_done_gate.sql"),
    # 0108 cross_task_decide nested privilege fix (board
    # backend-cross-task-decide-privilege-20261207): 0107
    # postgres-apply-এ 5-arg owner postgres, adiba EXECUTE
    # ছাড়া wrapper/helper denied — তিন overload-এই
    # adiba+adiba_api explicit EXECUTE। Live apply postgres
    # হিসেবে (5-arg owner), fresh DB-তে adiba-ই চলবে।
    ("0108", "cross_task_decide_grant_fix",
     HERE / "0108_cross_task_decide_grant_fix.sql"),
    # 0109 mentor stage analysis coverage (Alex 2026-12-07 13:01;
    # board mentor-stage-realtime-sync-fix-20261207): Stage 3
    # আসল analysis_done/total, NULL=UNKNOWN।
    ("0109", "mentor_stage_analysis",
     HERE / "0109_mentor_stage_analysis.sql"),
    # 0110 perf phase2 change_log outbox (Alex 2026-12-07 15:37;
    # board perf-phase2-20261207): append-only outbox + tasks
    # capture trigger + pg_notify('chg', seq)।
    ("0110", "change_log_outbox",
     HERE / "0110_change_log_outbox.sql"),
    # 0111 perf phase2 indexes + rollup (board
    # perf-phase2-20261207): tenant-leading keyset index,
    # partial open index, task_counts_daily rollup + RLS।
    ("0111", "perf_indexes_rollup",
     HERE / "0111_perf_indexes_rollup.sql"),
    # 0112 perf chg hub: last_status_at trigger + backfill।
    ("0112", "last_status_at_trigger",
     HERE / "0112_last_status_at_trigger.sql"),
]


def psql(args, sql=None, file=None):
    cmd = ["psql", "-h", args.host, "-U", args.user, "-d", args.dbname,
           "-v", "ON_ERROR_STOP=1", "-qAt"]
    if file is not None:
        cmd += ["-f", str(file)]
        inp = None
    else:
        inp = sql
    r = subprocess.run(cmd, input=inp, capture_output=True, text=True)
    if r.returncode != 0:
        sys.stderr.write(r.stdout + r.stderr)
        raise SystemExit(f"psql ব্যর্থ (exit {r.returncode})")
    return r.stdout.strip()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--host", default="/var/run/postgresql")
    ap.add_argument("--dbname", default="adiba_system")
    ap.add_argument("--user", default="adiba")
    ap.add_argument("--list", action="store_true",
                    help="dry-run: ক্রম, ফাইল ও checksum দেখাও, DB ছোঁয়ো না")
    args = ap.parse_args()

    if args.list:
        for i, (version, name, path) in enumerate(MIGRATIONS, 1):
            if not path.exists():
                raise SystemExit(f"ফাইল নেই: {path}")
            checksum = hashlib.sha256(path.read_bytes()).hexdigest()
            print(f"{i}. {version} {name} {path.name} {checksum[:12]}…")
        print(f"মোট {len(MIGRATIONS)} migration — dry-run, DB অপরিবর্তিত")
        return

    # সব ফাইল আছে কিনা আগেই যাচাই — মাঝপথে FileNotFound দিয়ে অর্ধেক
    # apply নয় (deploy-এ ফাইল বাদ পড়লে শুরুতেই স্পষ্ট বার্তা)।
    missing = [str(p) for _v, _n, p in MIGRATIONS if not p.exists()]
    if missing:
        raise SystemExit("migration ফাইল নেই: " + ", ".join(missing))

    # পূর্বশর্ত: 0004/0007 adiba_api role-এ GRANT দেয় — role না থাকলে
    # অর্ধেক apply না করে শুরুতেই থামো (fresh cluster-এ আগে
    # backend/deploy/setup_api_user.sh)।
    role = psql(args, sql=(
        "SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api';"))
    if role != "1":
        raise SystemExit(
            "adiba_api role নেই — আগে backend/deploy/setup_api_user.sh "
            "চালাও, তারপর migration runner আবার চালাও")

    # tracking table bootstrap (0002-তেও আছে, IF NOT EXISTS)
    psql(args, sql="""
        CREATE TABLE IF NOT EXISTS schema_migrations (
            version TEXT PRIMARY KEY, name TEXT NOT NULL,
            checksum TEXT NOT NULL,
            applied_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            applied_by TEXT NOT NULL DEFAULT current_user);
    """)

    for version, name, path in MIGRATIONS:
        checksum = hashlib.sha256(path.read_bytes()).hexdigest()
        existing = psql(args, sql=(
            "SELECT checksum FROM schema_migrations "
            f"WHERE version = '{version}';"))
        if existing:
            if existing != checksum:
                raise SystemExit(
                    f"DRIFT: {version} আগের checksum {existing[:12]}…, "
                    f"ফাইলের {checksum[:12]}… — থামানো হলো")
            print(f"{version} {name}: আগেই প্রয়োগ, checksum মিলেছে — skip")
            continue
        print(f"{version} {name}: প্রয়োগ হচ্ছে…")
        psql(args, file=path)
        psql(args, sql=(
            "INSERT INTO schema_migrations (version, name, checksum) "
            f"VALUES ('{version}', '{name}', '{checksum}') "
            "ON CONFLICT (version) DO NOTHING;"))
        print(f"{version} {name}: সম্পন্ন ({checksum[:12]}…)")

    tables = psql(args, sql=(
        "SELECT count(*) FROM information_schema.tables "
        "WHERE table_schema = 'public';"))
    print(f"public table/view মোট: {tables} "
          "(domain + board + decision + device_metrics + schema_migrations)")


if __name__ == "__main__":
    main()
