#!/usr/bin/env python3
"""Adiba Backend API + Dashboard App (Option ক, 2026-12-05).

Alex approval ~13:17 +06: বর্তমান Python API + PostgreSQL + SSE বাড়িয়ে
পূর্ণাঙ্গ Dashboard App; Node.js Phase 2 পুনর্মূল্যায়ন।
Planning: teams/planning/live-task-board/DASHBOARD-APP-FULL-PLANNING-2026-12-05.md

নিরাপত্তা সীমা (hard):
- Bind শুধু 127.0.0.1 (localhost-only)। 0.0.0.0 কখনো নয়, env দিয়েও নয়।
  বাইরে থেকে পথ একটাই: Caddy (board.junno.qzz.io, Cloudflare proxied)
  -> 127.0.0.1:8090। Public unauthenticated নয়।
- Auth: email+password login (POST /api/v1/login, Alex 2026-12-05
  ~16:25; planning backend/DASHBOARD-EMAIL-AUTH-PLANNING-2026-12-05.md)
  -> HttpOnly+Secure+SameSite=Strict session cookie (HMAC-signed expiry)।
  Owner credential-এর plaintext এই code-এ নেই; app শুধু scrypt hash
  record ফাইল পড়ে (default /etc/adiba-dashboard/owner-auth.json,
  root:adiba_api 640, setup: backend/deploy/setup_owner_auth.py)।
  Transition: owner configure না হওয়া পর্যন্ত পুরনো token login
  (SHA256 hash ফাইল /etc/adiba-dashboard/token.sha256) fallback হিসেবে
  থাকে; Alex email login যাচাই করলে token retire হবে। দুটোর একটাও
  না থাকলে login fail-closed (503)। ভুল email-এও dummy scrypt verify
  (enumeration ঠেকাতে), error generic। Login rate-limit: IP প্রতি
  ১০ ব্যর্থ/১০ মিনিট + global ৩০/১০ মিনিট।
- POST Origin check (P0, 2026-12-05): সব POST-এ (login/logout/decisions)
  Origin থাকলে ঠিক https://board.junno.qzz.io হতে হবে; Origin না থাকলে
  Referer থাকলে একই origin হতে হবে; Sec-Fetch-Site: cross-site হলে 403।
  দুটোই অনুপস্থিত হলে অনুমতি — browser POST-এ Origin সবসময় পাঠায় ও
  আক্রমণকারী তা দমন করতে পারে না, তাই অনুপস্থিতি মানেই non-browser
  client (curl/ops/drill), যার ambient cookie authority নেই; SameSite=
  Strict-এর ওপর এটা defense-in-depth। ভুল origin -> 403।
- সব data endpoint auth-বাঁধা। Public শুধু: GET /api/v1/health (ok/db মাত্র),
  SPA shell (/, /board, /dashboard.css, /dashboard.js — কোনো data নেই),
  POST /api/v1/login।
- একমাত্র write: POST /api/v1/decisions (auth) — DB-তে সরু SECURITY
  DEFINER function submit_decision() (migration 0006)। adiba_api role
  read-only SELECT + ওই function EXECUTE মাত্র; সরাসরি table write নেই।
- Order/trade পাঠানোর কোনো endpoint নেই — trade path এই API দিয়ে নয়।
  Decision approve = scope-বাঁধা record; execution Tier C gate দিয়েই।
- DB: PgBouncer Unix socket transaction pool (peer auth, TCP নেই),
  ব্যর্থ হলে direct unix socket fallback; LISTEN সবসময় direct।
  Password code-এ নেই; host/db/user hard-coded।
- Tenant RLS (0013, A-to-Z ধাপ ২): প্রতি DB transaction-এ SET LOCAL
  app.tenant_id=<principal tenant> + app.owner_view='off' +
  app.actor=<principal actor>। ধাপ ৪ (0015): owner_view='on' শুধু
  Alex owner cookie session-এর tenant toggle/All view-তে
  (owner-kind gate; agent token-এ read:all থাকলেও নয়), scoped
  policy + read-only। Sharing grant থাকলে RLS scope অনুযায়ী
  SELECT দেবে, লেখা কখনো grant দিয়ে নয়।
- Token per agent (0014, A-to-Z ধাপ ৩): Authorization: Bearer <raw>
  -> SHA256 hash -> verify_agent_token() (DB-তে hash মাত্র, revoke/
  expire/suspend হলে সঙ্গে সঙ্গে 401, cache নেই)। Principal =
  (tenant, agent, scopes); প্রতি endpoint scope-বাঁধা, denial 403।
  Dashboard cookie session = Alex owner principal (সব scope)।
  Admin (token issue/rotate/revoke, sharing grant তৈরি/revoke)
  শুধু owner session; DB দরজাও app.actor='Alex' ছাড়া refuse করে।
  Raw token শুধু issue/rotate response-এ একবার, log-এ কখনো নয়।
  Rate-limit প্রতি token (DB-র rate_limit_per_min, in-memory window)।

Endpoint:
- GET  /api/v1/health          -> {"status":"ok","db":"ok"|"unavailable"}
- POST /api/v1/login           -> session cookie (email+password যাচাই;
  transition-এ {token} fallback-ও চলে)
- POST /api/v1/logout          -> cookie মুছে দেয়
- POST /api/v1/agent-session   -> (agent Bearer, read:own) ২ ঘণ্টার
  tenant-scoped read-only session cookie (0085; owner credential
  sharing নয়, প্রতি request-এ DB fresh যাচাই, revoke সঙ্গে সঙ্গে)
- GET  /api/v1/session         -> (read:own) principal পরিচয়
- GET  /api/v1/dashboard       -> (auth) সব data aggregate এক payload-এ
  ?tenant=<slug>|all শুধু Alex owner session (ধাপ ৪ toggle/All,
  owner-kind gate; agent token-এ অন্য tenant/All = 403)। Row-এ
  tenant_id badge field; payload-এ tenants/tenant_view meta।
  All-agents hub (owner session মাত্র): cross_tasks (সাম্প্রতিক
  ২০০, owner_view='all' read-only) + tenant_overview (প্রতি
  tenant-এর counts); agent principal-এ দুটোই খালি list — অন্য
  tenant-এর অস্তিত্ব/counts ফাঁস নয়। Hub-এ hub_chat_threads
  (কোন tenant-এর chat thread আছে) owner-only।
- Chat bridge (0023, Alex 18:20): external tenant প্রতি main thread
  (hermes-main/sara-main; brother family read-only, thread নেই)।
  POST /api/v1/chat/messages (owner session মাত্র) {thread_key,
  body, tenant?} -> সেই tenant-এর thread-এ from_alex; agent token
  এখানে 403 (Alex সাজা নয়)। POST /api/v1/chat/reply (write:own,
  agent principal মাত্র) -> নিজের thread-এ to_alex, DB দরজা
  agent_key=token agent বাঁধে। GET /api/v1/chat/threads ও
  GET /api/v1/chat/messages?thread_key=&since=&pending=1
  (read:own) agent poll; owner ?tenant= দিয়ে পড়েন। POST
  /api/v1/chat/read (owner) {thread_key, tenant?} badge clear।
  SSE আগের board/events-ই (chat insert tenant channel-এ notify)।
- Presence + read receipt (0026, Sara bridge): POST
  /api/v1/chat/presence {status?} (write:own, agent মাত্র;
  online/busy/away heartbeat, ফেরত pending_count), POST
  /api/v1/chat/receipt {thread_key} (write:own, agent মাত্র;
  from_alex delivered/read চিহ্ন + presence refresh), GET
  /api/v1/chat/presence (read:own; agent নিজের, owner ?tenant=)।
  Thread/hub payload-এ agent presence field, message-এ
  agent_delivered_at/agent_read_at (backward-compat নতুন field)।
- GET  /api/v1/task-flow       -> (read:own) Live Task Flow: newest-first
  task card (default 30, max 60; সম্পন্ন শুধু শেষ 24h retention) +
  per-task chain_events grouped, actor→team registry mapping (C1),
  server_time; RLS tenant scope (?tenant= board-এর একই নিয়ম)
- GET  /api/v1/board           -> (auth) Live Task Board payload (?tenant= একই)
- GET  /api/v1/board/events    -> (auth) SSE real-time (pg_notify,
  ?tenant= channel; owner All সব tenant-এর event পায়; change_log
  থাকলে id: <seq> + Last-Event-ID replay (cap 500, বেশি gap-এ
  resync), না থাকলে পুরনো আচরণ হুবহু)
- GET  /api/v2/changes         -> (read:own) change_log delta slice:
  ?after=<seq>&limit= tenant scope-এ seq>after row (row_jsonসহ),
  X-Snapshot-Seq; gap>cap হলে resync=true (পুরো refetch)
- GET  /api/v2/tasks           -> (read:own) per-route slice: keyset
  pagination cursor=(updated_at,id) base64, limit cap 100,
  ?tenant= board-এর একই নিয়ম; change_log থাকলে ETag +
  X-Snapshot-Seq (max seq), না থাকলে header ছাড়াই 200
- GET  /api/v1/brain           -> (brain:read) vault graph payload,
  tenant-scope (ধাপ ৬): agent শুধু নিজের tenants/<slug>/ + shared/
  (adiba-র legacy root-সহ); owner avatar-switcher view অনুযায়ী
  ?tenant=<slug> = ঠিক সেই agent-এর brain, ?tenant=all = সব
  (01-Alex/06-Decisions/secret সবসময় বাদ; agent অন্য tenant 403)
- POST /api/v1/brain/inbox     -> (brain:write-inbox) {filename, content}
  শুধু নিজের tenant inbox staging-এ নতুন .md; traversal/overwrite নয়
- POST /api/v1/decisions       -> (auth) {request_key, verdict, note}
- POST /api/v1/attention/actions -> (auth) Needs Action ack/snooze/clear
  {item_id, action, snooze_hours} — সরু SECURITY DEFINER function
  submit_attention_action() (migration 0010); ack != resolve,
  snooze সময়বাঁধা, critical snooze UI দেয় না।
- GET  /api/v1/goal            -> (read:own) Goal page payload:
  {goal, roadmap[], founder_office[], recommendations[], tasks[],
  plan:{months[], weeks[], today[]}} (migration 0024, Alex 18:27/18:29;
  সৎ সংখ্যা Engine 0/Demo 0/revenue $0, Demo Gate LOCKED)।
- POST /api/v1/goal/tasks/dispatch -> (owner session মাত্র, Origin
  check global) {task_key} goal task বা plan item -> board task
  (operations-main, chain Alex->Adiba->team), idempotent।
  Preparation task মাত্র — trade/Demo/money কখনো নয়, Tier C Alex-এরই।
- GET  /api/v1/projects/next-steps -> (read:own) Mentor 01/02/03
  project-wise next steps {projects:[{space_key, mentor_id, progress,
  items[] (done বাদে), completed[], completed_count}]} (migration
  0028, Alex 2026-12-05 রাত; completed অদৃশ্য, history collapsed)।
- POST /api/v1/projects/next-steps/dispatch -> (owner session মাত্র)
  {item_key} Ready item -> board task (mentor-0X-main, chain
  Alex->Adiba->team), idempotent। Preparation মাত্র, Tier C Alex-এরই।
- POST /api/v1/automation/quick-dispatch -> (owner session মাত্র)
  {title, detail?, team_key?, priority?, list_key?} board task +
  chain Alex->Adiba->team + receipt সঙ্গে সঙ্গে (migration 0030,
  Alex 2026-12-05 ~22:56)। Tier C ভাষা হলে gate alex_tier_c +
  decision card; dispatch মানেই Tier C অনুমোদন নয়।
- POST /api/v1/automation/pause -> (owner session মাত্র)
  {paused, reason?} automation pause kill-switch; paused থাকলে
  trigger engine auto task তৈরি করে না (manual dispatch চলবে)।
  Automation state/counts dashboard payload-এ (automation_* query)।
- GET  /api/v1/mentor-discovery/candidates -> (owner session মাত্র)
  candidate DB (migration 0065): score+কারণ, photo, status/rank ও
  সর্বশেষ weekly refresh run। Agent token 403।
- POST /api/v1/mentor-discovery/clone -> (owner session মাত্র)
  {candidate_key} এক DB transaction-এ mentor project/list/team/
  chat thread/board task+receipt; duplicate idempotent। Folder ও
  Muse side chat clone subtask-এ dispatch (pending স্পষ্ট)। Tier C
  কখনো নয়, Demo Gate LOCKED।
- GET  /api/v1/strategy-discovery/candidates -> (owner session only)
  strategy candidate DB (migration 0066): toggle data contract
  (id/name/author/source_url/logic_summary/result_evidence/
  evidence_status/resources/why_us/score/score_breakdown/red_flags/
  automation_fit/system_alignment/license/status/rank) + latest
  weekly refresh run. Agent token 403.
- POST /api/v1/strategy-discovery/clone -> (owner session only)
  {candidate_key} one DB transaction: strategy project/list/team/
  chat thread/board task+receipt; duplicate idempotent. Folder +
  Muse side chat clone subtask dispatch (pending explicit).
  Tier C never, Demo Gate LOCKED.
- GET  /api/v1/repo-discovery/candidates -> (owner session only)
  repository candidate DB (migration 0097): toggle data contract
  (id/name/owner/repo_url/category/description/stars/license/
  last_activity/score/score_breakdown/built_strategy/evidence_status/
  how_it_helps/red_flags/status/rank/dispatch_status). Agent token 403.
- POST /api/v1/repo-discovery/dispatch -> (owner session only)
  {candidate_key} one DB transaction: board task (strategy-main,
  Jamal routing) + receipt; duplicate idempotent, rejected refused.
  Dispatch is analysis/integration work, never Demo/live/trade.
- POST /api/v1/dev-mode/comments -> (owner session only) Developer
  Mode comment {kind, route, page, layout_key, parent_key,
  section_title, anchor, body, context, idempotency_key} এক DB
  transaction-এ comment + maker task (Frontend Team, Jamal routing)
  + checker task (আসল checker নাম) + chain Alex->Adiba->Jamal +
  receipt (migration 0100)। Kind: edit/new_section/new_page/bug/
  motion/text/other; anchor (plus-button): before:/after:<layout_key>
  বা end_of_page। Duplicate idempotency_key-তে আগের receipt।
  Tier C ভাষা হলে gate alex_tier_c + decision card; dispatch মানেই
  Tier C অনুমোদন নয়, auto-execute কখনো নয়। Agent token 403।
- GET  /api/v1/dev-mode/comments?route=&limit=&offset= -> (owner
  session only) comment তালিকা board task থেকে derived statusসহ
  (status-এর একটাই সত্য board; dev_comments-এ status column নেই)।
- GET  /api/v1/problem-registry -> (owner session মাত্র)
  Problem/Decision Registry (migration 0069, Alex 2026-12-06):
  {summary:{total,open,fixing,fixed_verified,recurred,
  decisions_total,decisions_working,problems_total,problems_fixed},
  entries:[সব field]} — summary aggregate SQL থেকে, capped নয়।
  Unauth 401, agent token 403।
- GET  /api/v1/next-moves?scope=founder|mentor (alias
  /api/next-moves) -> (owner session মাত্র) Founder Next Moves
  (migration 0074+0082, Alex 2026-12-06): প্রতিটা scope-এ
  {active:[15 slot], completed, dispatched, pool_count,
  active_count, target:15, pool_low, counts, scope}।
  Mentor scope শুধু verified-ready mentor project plan।
  Unauth 401, agent token 403।
- POST /api/v1/next-moves/dispatch {card_key} -> board task
  (Jamal handoff, gate field অনুযায়ী board gate; Tier C task
  অনুমোদন-অপেক্ষা + decision card, auto execution নয়),
  status=dispatched + refill। Idempotent।
- POST /api/v1/next-moves/dispatch-many {card_keys:[1..15]} ->
  এক transaction-এ atomic multiple dispatch + board_task_keys +
  scope refill (একটি ব্যর্থ হলে পুরো batch rollback)।
- POST /api/v1/next-moves/tick {card_key, ticked} -> tick mark।
- POST /api/v1/next-moves/complete {card_key} -> completed +
  scope refill। POST /api/v1/next-moves/refill {scope?} ->
  নির্দিষ্ট/দুই scope pool score ক্রমে 15 পূরণ।
  POST /api/v1/next-moves/cards {card:{...}} -> research
  pool/active card upsert (acted card locked; mentor card-এ
  project/roadmap/goal/validation basis বাধ্যতামূলক)।
- GET  /api/v1/adiba-kanban -> (owner session মাত্র) Adiba
  Personal Kanban (migration 0080, Alex 2026-12-06 05:15):
  {stages:[received..monitoring], columns:{stage:[card]},
  counts}। Unauth 401, agent token 403।
- POST /api/v1/adiba-kanban/create {card:{card_key,title,
  alex_instruction,board_task_key?,owner_team?,gate?}} ->
  Received card। POST /api/v1/adiba-kanban/advance {card_key,
  to_stage, evidence?, board_task_key?, owner_team?} -> এক ধাপ
  guard, Final-এ evidence বাধ্যতামূলক। POST
  /api/v1/adiba-kanban/watcher-result {card_key, status:
  maintained|broken, note?} -> final/monitoring re-verify ফল।
- GET  /api/v1/adiba-kanban/problems -> Problem section
  (Alex 05:17): registry problem entry severity/status/owner/
  re-verify/recurrence + severity counts। POST
  /api/v1/adiba-kanban/problems {title, severity, source?,
  description?, owner_team?, entry_key?} -> registry-তে open
  problem। Tier C advance = প্রস্তুতি, execution নয়।
- GET  /api/v1/learning/progress -> (owner session মাত্র) Learning
  page Mark-learned progress (migration 0033, Alex 2026-12-05 রাত);
  mobile/desktop/Android একই DB সত্য। Agent token 403।
- POST /api/v1/learning/progress -> (owner session মাত্র)
  {card_key, learned} সরু set_learning_progress() দরজা দিয়ে upsert;
  unmark-ও tombstone row হিসেবে sync হয়।
- GET  /api/v1/preferences -> (owner session মাত্র) UI preference
  (migration 0055+0057+0060, Alex 2026-12-06):
  {items:{kanban_density:..., kanban_mode:...,
  overview_panel:...}}; সব device/browser-এ একই।
  Agent token 403, unauth 401।
- POST /api/v1/preferences -> (owner session মাত্র) {key, value}
  allowlist মাত্র (kanban_density=compact|comfortable,
  kanban_mode=normal|interactive, overview_panel=open|min),
  সরু set_ui_preference() দরজা দিয়ে upsert; SSE-তে অন্য
  device live।
- GET  /api/v1/kpi?period=today|week|month|all -> (read:own) KPI
  ধাপ ১ (migration 0038, Alex 2026-12-05 23:30): team/agent
  aggregation — completed/running, duration/cycle avg/median/p90,
  evidence rate, stale, rework, difficulty-weighted score + ৫
  মাত্রা + n (n<5 low_sample), scored/unscored, top answers।
  Period Asia/Dhaka; ?tenant= owner view একই নিয়মে; agent শুধু
  নিজের tenant (RLS)। Invented data নয় — missing হলে null।
- GET  /api/v1/mentors|engines|jobs -> (auth) তালিকা (?limit=)
- GET  /api/v1/evidence/search?q= -> (read:own) PostgreSQL FTS,
  RLS-scoped evidence (task/decision/blocker/gate/milestone/receipt)
- GET  /api/v1/background-jobs -> (read:own) নিজের tenant job তালিকা
- POST /api/v1/background-jobs -> (write:own) allowlist job enqueue
  (overview.refresh/evidence.maintain/diagnostic.noop মাত্র)
- GET  /api/v1/metrics/performance -> (owner) endpoint p50/p95/p99 +
  pg_stat_statements snapshot + pool counter
- GET  /api/v1/metrics/prometheus -> (localhost scrape মাত্র) endpoint
  duration + first-byte histogram আলাদা, SSE বাদ
- GET  /api/v1/access          -> (owner) tenant/agent/token/grant তালিকা
- POST /api/v1/access/tokens   -> (owner) token issue, raw একবারই
- POST /api/v1/access/tokens/rotate|revoke -> (owner)
- POST /api/v1/access/grants   -> (owner) Alex-approved sharing grant
- POST /api/v1/access/grants/revoke -> (owner)
- POST /api/v1/access/tenants -> (owner) নতুন tenant + অটো-সিড
  (agent/space/list/team/chat/presence/card/milestone/DB role;
  migration 0032) — নতুন agent সঙ্গে সঙ্গে dashboard-এ 100% দৃশ্যমান;
  token আলাদা দরজায় (raw একবারই)
- POST /api/v1/access/tenants/seed -> (owner) বিদ্যমান tenant
  repair/re-seed (idempotent, data overwrite নয়)
- POST /api/v1/access/tenants/status -> (owner) tenant suspend/reactivate
- POST /api/v1/access/tenants/update -> (owner) tenant display_name/kind edit
- POST /api/v1/access/tenants/delete -> (owner) tenant soft-delete (confirm=slug)
  (kill-switch: suspend হলে ওই tenant-এর token সঙ্গে সঙ্গে 401)
- POST /api/v1/access/cross-pairs/block|unblock -> (owner) pair kill-switch
- GET  /api/v1/cross-tasks     -> (read:own) নিজে জড়িত cross-task;
  ?tenant= owner view একই নিয়মে (ধাপ ৫ bus, 0016);
  ?from_tenant=/?to_tenant= সমর্থিত নয় — অন্য tenant 403, নইলে 400
  (silently ignored নয়, Hermes audit af837c92)
- POST /api/v1/cross-tasks     -> (task:delegate) {to_tenant, to_agent?,
  title, body} অন্য tenant-কে কাজ; Tier C trigger পথই নেই
- POST /api/v1/cross-tasks/<id>/accept|reject|done|block|unblock
  -> (write:own) শুধু receiver tenant; sender নিজের task accept
  করতে পারে না; done/block-এ {note} বাধ্যতামূলক (0084 guard,
  না থাকলে 422 — 503 নয়)
- POST /api/v1/cross-tasks/<id>/cancel -> (task:delegate) শুধু
  sender tenant, শুধু pending, {note} বাধ্যতামূলক (0092 Option B;
  receiver 403, accepted/blocked/done/rejected 409, note ছাড়া 422)
- POST /api/v1/tasks/<task_key>/progress -> (write:own)
  {progress_pct 0-99, note?<=1000} নিজের tenant-এর চলছে/verification
  কাজে সরু update_task_progress() দরজা (0079, Hermes proposal 3);
  monotonic, 100/সম্পন্ন এই পথে নয়, pct না বাড়লে
  progress_changed_at নড়ে না (touch-only নয়)
- GET  /api/v1/push/vapid-public-key -> (public) VAPID public key
  (public by design; private key ফাইলে, কখনো response-এ নয়)
- GET  /api/v1/push/status     -> (owner) push configured কিনা +
  active subscription সংখ্যা (endpoint/keys ফেরত নয়)
- POST /api/v1/push/subscribe  -> (owner) browser subscription রাখা
  (endpoint https + push host allowlist, SSRF বন্ধ; 0022)
- POST /api/v1/push/unsubscribe -> (owner) subscription বন্ধ
- POST /api/v1/push/test       -> (owner) নিজের device-এ test push;
  dead subscription (404/410) নিজে disable, audit log থাকে।
  Agent token দিয়ে Alex-এর ফোনে push পাঠানোর পথ নেই; Adiba
  Alex-এর নির্দেশে VPS CLI (backend/deploy/send_push.py) দিয়ে
  পাঠান, সেটাও একই audit log-এ।
- Voice call core (0042, Alex 2026-12-05 23:40; api/voice_calls.py):
  POST /api/v1/voice-calls (owner) {source self|test|manual, push?}
  -> briefing packসহ call + push (payload-এ শুধু call_id);
  GET /api/v1/voice-calls[/<id>] (owner) তালিকা/call+briefing;
  POST /api/v1/voice-calls/<id>/action {answer|later|decline|end};
  POST /api/v1/voice-calls/<id>/decision {request_key, verdict,
  note?, confirm:true} — Tier C DB-তে refuse, শুধু জানানো;
  GET/POST /api/v1/voice-calls/settings (owner; auto trigger
  default OFF); GET /api/v1/voice-tools/get-pending-decisions|
  get-project-status|get-system-status (owner; scoped tools)।
  Agent token এখানে 403; auto call এখনো চালু নয়।
  ElevenLabs live (2026-12-06): POST /api/v1/voice-calls/<id>/signed-url
  (owner, answered call) -> একবারের wss signed_url; key শুধু
  /root/.adiba-private/elevenlabs.key (600) থেকে, না থাকলে 503
  voice_not_configured। GET /api/v1/voice-calls/key-status (owner,
  configured bool মাত্র); POST /api/v1/voice-calls/key-config (owner,
  Origin check) {api_key, confirm:true} -> provider যাচাই + atomic
  600 write, মান log/response-এ কখনো নয়।
- External watcher Settings card (2026-12-06;
  api/watcher_config.py): GET /api/v1/watcher-config/status
  (owner, bool মাত্র); POST /api/v1/watcher-config/cloudflare
  (owner, Origin) {api_token, confirm:true} -> CF verify +
  atomic 600 /root/.adiba-private/cloudflare.token, মান
  log/response/DB-তে নয়; POST /api/v1/watcher-config/ntfy-topic
  (owner, Origin) {confirm:true} -> topic reveal no-store।
  Agent token এখানে 403।
- GET  /, /board               -> dashboard.html SPA shell
অন্য path -> 404 JSON; অনুমোদিত নয় এমন method -> 405 JSON।
DB unavailable হলে data endpoint -> 503 JSON (health তবু 200)।
"""

import base64
import concurrent.futures
import datetime
import gzip
try:
    import brotli as _brotli
except ImportError:  # brotli না থাকলে gzip-ই চলবে (fail-safe)
    _brotli = None
import hashlib
import hmac
import json
import os
import queue
import re
import secrets
import select
import socket
import sys
import threading
import time
from decimal import Decimal
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

import brain as brain_graph
import evidence_registry
import flow_metrics
import kpi_metrics
import ops_health
import ops_probes
import presence_sla
import resilience
import roadmap
import voice_calls
import watcher_config
try:
    import webpush as webpush_mod
except Exception:  # cryptography না থাকলে push 503, dashboard অক্ষত
    webpush_mod = None

# --- Config -----------------------------------------------------------------
BIND_HOST = "127.0.0.1"  # hard-coded: localhost-only, বদলানো যাবে না
try:
    API_PORT = int(os.environ.get("API_PORT", "8090"))
except ValueError:
    API_PORT = 8090
if not (1 <= API_PORT <= 65535):
    API_PORT = 8090

API_TENANT = "adiba"  # owner/dashboard-এর নিজের tenant

# Scope catalog (0014 DB CHECK-এর সঙ্গে হুবহু; trading:* নেই — Tier C,
# কোনো endpoint নেই, agent token-এ issue অসম্ভব)।
SCOPE_CATALOG = (
    "read:own", "write:own", "read:all", "decision:submit",
    "task:delegate", "brain:read", "brain:write-inbox",
    "device:control", "admin:access",
)
# Planning §৫: read:all শুধু Alex owner; admin:access-ও owner session।
# Agent token-এ এই দুই scope issue করা যাবে না (UI/API/CLI guard)।
OWNER_ONLY_SCOPES = frozenset({"read:all", "admin:access"})
AGENT_SCOPE_CATALOG = tuple(
    scope for scope in SCOPE_CATALOG if scope not in OWNER_ONLY_SCOPES)
# Sharing grant scope_table allowlist (0012 CHECK-এর সঙ্গে হুবহু)।
GRANT_SCOPE_TABLES = (
    "*", "mentors", "trading_rules", "strategies", "engines",
    "risk_configs", "backtest_runs", "signals", "order_records",
    "position_records", "journal_trades", "jobs", "approvals",
    "decisions", "audit_log", "spaces", "lists", "tasks", "subtasks",
    "chain_events", "receipts", "blockers", "task_status_events",
    "decision_requests", "decision_responses", "device_metrics",
    "teams", "team_aliases", "agents", "mentor_gate_status",
    "project_milestones", "chat_threads", "chat_messages",
    "attention_actions", "attention_action_events",
)
GRANT_ACCESS_LEVELS = ("read", "analysis", "export")
DB_HOST = "/var/run/postgresql"
DB_POOL_HOST = "/run/adiba-pgbouncer"
DB_POOL_PORT = 6432
DB_NAME = "adiba_system"
DB_USER = "adiba_api"
BACKGROUND_JOB_TYPES = (
    "overview.refresh", "evidence.maintain", "diagnostic.noop")

# Token hash ফাইলের পথ env দিয়ে বদলানো যায় (local test-এর জন্য);
# token-এর মান কখনো env/code/log-এ নয়।
TOKEN_HASH_FILE = os.environ.get(
    "DASHBOARD_TOKEN_HASH_FILE", "/etc/adiba-dashboard/token.sha256")
# Owner email+password-এর scrypt hash record (plaintext কখনো নয়);
# পথ env দিয়ে বদলানো যায় শুধু local test-এর জন্য।
OWNER_AUTH_FILE = os.environ.get(
    "DASHBOARD_OWNER_AUTH_FILE", "/etc/adiba-dashboard/owner-auth.json")
SESSION_COOKIE = "adiba_session"
SESSION_TTL = 7 * 24 * 3600  # ৭ দিন
# Agent dashboard session (0085, Zara Kanban blocked 2026-12-06):
# agent নিজের Bearer token বদলে স্বল্পমেয়াদি tenant-scoped
# read-only cookie পায় — owner credential sharing কখনো নয়।
# Cookie-তে শুধু token_id+expiry (HMAC-signed); tenant/agent/scope
# প্রতি request-এ DB থেকে fresh (revoke সঙ্গে সঙ্গে কার্যকর)।
AGENT_SESSION_COOKIE = "adiba_agent_session"
AGENT_SESSION_TTL = 2 * 3600  # ২ ঘণ্টা, renewal নেই
AGENT_SESSION_SCOPES = frozenset({"read:own", "brain:read"})
LOGIN_WINDOW = 600           # ১০ মিনিট
LOGIN_MAX_PER_IP = 10
LOGIN_MAX_GLOBAL = 30
MAX_BODY = 16384
SECRET_RE = re.compile(
    r"(password|passwd|api[_-]?key|secret|private[_-]?key|"
    r"BEGIN [A-Z ]*PRIVATE|sk-[A-Za-z0-9]{16,})", re.IGNORECASE)
# Board/decision title professional English only (Alex 2026-12-05;
# CLI guard + DB trigger migration 0070/0071 একই নিয়ম)। Quick
# dispatch-এ DB পর্যন্ত যাওয়ার আগেই পরিষ্কার UI error — নইলে
# trigger exception অজানা error হয়ে "db unavailable" দেখাত।
TITLE_NON_ENGLISH_RE = re.compile(
    "[\u0980-\u09ff\u0900-\u097f\u0600-\u06ff\u0400-\u04ff"
    "\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]")
TITLE_ENGLISH_ERROR = (
    "Please write the work title in professional English only "
    "(Alex's rule) — Bengali detail can go in the detail box below.")
VERDICTS = ("approve", "reject", "defer", "note")
ALLOWED_ORIGIN = "https://board.junno.qzz.io"

DEFAULT_LIMIT = 20
MAX_LIMIT = 100

LIST_TABLES = {
    "/api/v1/mentors": "mentors",
    "/api/v1/engines": "engines",
    "/api/v1/jobs": "jobs",
}
LIST_COLUMNS = {
    "mentors": ["id", "mentor_id", "name", "status", "created_at",
                "updated_at"],
    "engines": ["id", "engine_id", "strategy_version", "execution_mode",
                "lifecycle_state", "created_at", "updated_at"],
    "jobs": ["id", "job_id", "job_name", "status", "started_at",
             "expected_finish_at", "owner_agent", "created_at", "updated_at"],
}

try:
    import psycopg2 as _pg
except ImportError:
    try:
        import psycopg as _pg
    except ImportError:
        _pg = None


_pool_metrics = {"pool_connects": 0, "direct_connects": 0,
                 "pool_fallbacks": 0, "connect_failures": 0}
_pool_metrics_lock = threading.Lock()
_pool_alert_last = {"at": 0.0}


def _pool_metric(name):
    with _pool_metrics_lock:
        _pool_metrics[name] += 1
        count = _pool_metrics[name]
    # Mama শর্ত 2026-12-06 (Redis pre-steps): pool fallback শুধু
    # counter নয়, alert-ও — journal-এ WARNING (৬০s rate-limit,
    # log flood নয়) + owner metrics snapshot-এ alerts তালিকা।
    if name in ("pool_fallbacks", "connect_failures"):
        now = time.time()
        with _pool_metrics_lock:
            due = now - _pool_alert_last["at"] >= 60
            if due:
                _pool_alert_last["at"] = now
        if due:
            sys.stderr.write(
                f"ALERT pool_fallback: {name}={count} "
                "(PgBouncer pool ব্যর্থ, direct fallback চলছে; "
                "owner metrics /api/v1/metrics/performance দেখুন)\n")


def db_connect(direct=False):
    """PgBouncer transaction pool; LISTEN-এর জন্য direct=True।

    Pool socket না থাকলে/ব্যর্থ হলে direct fallback (dashboard বন্ধ
    নয়), counter-এ ধরা থাকে যাতে owner metrics-এ দেখা যায়। সব
    transaction SET LOCAL ব্যবহার করে, তাই pool-এ tenant context
    পরের request-এ ফাঁস হয় না।
    """
    if _pg is None:
        return None
    if not direct:
        try:
            # application_name দিলে PgBouncer server connection reuse
            # বন্ধ করে দেয়; pool পথে তাই startup parameter নয়।
            conn = _pg.connect(
                host=DB_POOL_HOST, port=DB_POOL_PORT, dbname=DB_NAME,
                user=DB_USER, connect_timeout=2)
            _pool_metric("pool_connects")
            return conn
        except Exception:
            _pool_metric("pool_fallbacks")
    try:
        conn = _pg.connect(
            host=DB_HOST, dbname=DB_NAME, user=DB_USER,
            connect_timeout=3,
            application_name=("adiba-api-listener" if direct
                              else "adiba-api-direct"))
        _pool_metric("direct_connects")
        return conn
    except Exception:
        _pool_metric("connect_failures")
        return None


# --- Endpoint latency metrics (p50/p95/p99, in-memory) ----------------------
# Duration (পুরো response লেখা শেষ) আর first-byte (response-ready /
# header পাঠানোর মুহূর্ত) আলাদা histogram (p95 fix 2026-12-06): Caddy
# metric-এ path label নেই আর ওর response-duration TTFB নয়, তাই
# endpoint-ভিত্তিক p95 alert এই backend histogram থেকেই আসে। SSE
# long-lived বলে দুটো থেকেই বাদ।
_request_metrics = {}
_request_metrics_lock = threading.Lock()
# Payload byte metric (FEBE0505, FEBE0405 §৩ নকশা): response wire
# byte + encoding log/counter-এ, resp-cache gauge Prometheus-এ।
# আচরণ বদল নয় — শুধু len() মাপ। Rollback/off-switch:
# env ADIBA_PAYLOAD_METRIC=0 (log field, byte counter, gauge বন্ধ;
# duration metric আগের মতোই)।
_PAYLOAD_METRIC = os.environ.get("ADIBA_PAYLOAD_METRIC", "1") != "0"
_PAYLOAD_ENCODINGS = ("br", "gzip", "identity")
_METRIC_SAMPLES_PER_ROUTE = 500
_METRIC_BUCKETS_SECONDS = (0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5,
                           1.0, 2.5, 5.0, 10.0)


def _metric_route(method, path):
    path = re.sub(r"/[0-9a-f]{8}-[0-9a-f-]{27,}/", "/<id>/", path)
    return f"{method} {path}"


def record_request_metric(method, path, status, duration_ms,
                          first_byte_ms=None, response_bytes=None,
                          content_encoding=None):
    if path == "/api/v1/board/events":
        return  # SSE long-lived; latency percentile নষ্ট করবে
    key = _metric_route(method, path)
    with _request_metrics_lock:
        entry = _request_metrics.setdefault(
            key, {"count": 0, "errors": 0, "samples": [],
                  "first_byte_samples": [],
                  "duration_buckets": [0] * len(_METRIC_BUCKETS_SECONDS),
                  "duration_sum_seconds": 0.0,
                  "first_byte_buckets":
                      [0] * len(_METRIC_BUCKETS_SECONDS),
                  "first_byte_count": 0,
                  "first_byte_sum_seconds": 0.0})
        entry["count"] += 1
        if status is None or status >= 500:
            entry["errors"] += 1
        # Payload byte counter (FEBE0505): একই lock, O(1)।
        # Encoding bounded set-এর বাইরে হলে identity — label
        # cardinality কখনো client header দিয়ে বাড়বে না; route
        # label বিদ্যমান _metric_route-ই (নতুন cardinality নয়)।
        if _PAYLOAD_METRIC and response_bytes is not None:
            encoding = content_encoding \
                if content_encoding in _PAYLOAD_ENCODINGS \
                else "identity"
            by_encoding = entry.setdefault("bytes_by_encoding", {})
            by_encoding[encoding] = (
                by_encoding.get(encoding, 0)
                + max(0, int(response_bytes)))
        entry["samples"].append(float(duration_ms))
        if len(entry["samples"]) > _METRIC_SAMPLES_PER_ROUTE:
            del entry["samples"][:-_METRIC_SAMPLES_PER_ROUTE]
        duration_seconds = float(duration_ms) / 1000.0
        entry["duration_sum_seconds"] = (
            entry.get("duration_sum_seconds", 0.0) + duration_seconds)
        buckets = entry.setdefault(
            "duration_buckets", [0] * len(_METRIC_BUCKETS_SECONDS))
        for index, bound in enumerate(_METRIC_BUCKETS_SECONDS):
            if duration_seconds <= bound:
                buckets[index] += 1
        # First-byte (TTFB proxy; LLM TTFT নয় — backend-এ LLM
        # streaming path নেই, FR244 Lane B 2026-12-06): response-ready
        # মুহূর্ত পর্যন্ত সময়, মোট duration থেকে আলাদা।
        if first_byte_ms is not None:
            fb = entry.setdefault("first_byte_samples", [])
            fb.append(float(first_byte_ms))
            if len(fb) > _METRIC_SAMPLES_PER_ROUTE:
                del fb[:-_METRIC_SAMPLES_PER_ROUTE]
            first_byte_seconds = float(first_byte_ms) / 1000.0
            entry["first_byte_count"] = (
                entry.get("first_byte_count", 0) + 1)
            entry["first_byte_sum_seconds"] = (
                entry.get("first_byte_sum_seconds", 0.0)
                + first_byte_seconds)
            fb_buckets = entry.setdefault(
                "first_byte_buckets",
                [0] * len(_METRIC_BUCKETS_SECONDS))
            for index, bound in enumerate(_METRIC_BUCKETS_SECONDS):
                if first_byte_seconds <= bound:
                    fb_buckets[index] += 1


def _percentile(samples, pct):
    if not samples:
        return None
    ordered = sorted(samples)
    index = min(len(ordered) - 1,
                max(0, int((pct / 100) * (len(ordered) - 1))))
    return round(ordered[index], 3)


def request_metrics_snapshot():
    with _request_metrics_lock:
        snapshot = {
            key: {"count": value["count"], "errors": value["errors"],
                  "samples": list(value["samples"]),
                  "first_byte_samples":
                      list(value.get("first_byte_samples") or []),
                  "bytes_by_encoding":
                      dict(value.get("bytes_by_encoding") or {})}
            for key, value in _request_metrics.items()}
        pool = dict(_pool_metrics)
    routes = []
    for key, value in sorted(snapshot.items()):
        samples = value["samples"]
        routes.append({
            "route": key,
            "count": value["count"],
            "errors": value["errors"],
            "sample_count": len(samples),
            "avg_ms": (round(sum(samples) / len(samples), 3)
                       if samples else None),
            "p50_ms": _percentile(samples, 50),
            "p95_ms": _percentile(samples, 95),
            "p99_ms": _percentile(samples, 99),
            "max_ms": round(max(samples), 3) if samples else None,
            "first_byte_p50_ms": _percentile(
                value["first_byte_samples"], 50),
            "first_byte_p95_ms": _percentile(
                value["first_byte_samples"], 95),
            "response_bytes_total":
                sum(value["bytes_by_encoding"].values()),
            "response_bytes_by_encoding": value["bytes_by_encoding"],
        })
    alerts = []
    if pool.get("pool_fallbacks"):
        alerts.append(
            f"pool_fallbacks={pool['pool_fallbacks']} "
            "(PgBouncer pool ব্যর্থ হয়ে direct fallback হয়েছে)")
    if pool.get("connect_failures"):
        alerts.append(
            f"connect_failures={pool['connect_failures']} "
            "(DB connection ব্যর্থ হয়েছে)")
    return {"routes": routes, "pool": pool, "alerts": alerts}


def _variant_bytes(variants):
    """{'raw': n, 'br': n, 'gzip': n} — variant dict থেকে byte যোগ।
    gzip lazy-তে None/False থাকতে পারে, সেটা 0।"""
    totals = {"raw": 0, "br": 0, "gzip": 0}
    for name in totals:
        body = (variants or {}).get(name)
        if isinstance(body, (bytes, bytearray)):
            totals[name] += len(body)
    return totals


def _resp_cache_gauge():
    """(entries, {'raw','br','gzip'} byte) — scrape-সময়ে যোগ
    (FEBE0505)। Entry সংখ্যা bounded (path×principal×view), তাই
    rebuild-প্রতি aggregate রাখার drift ঝুঁকি ছাড়াই exact মান;
    lazy gzip বসলে পরের scrape-এই ধরা পড়ে। Key/tenant label
    নয় — শুধু মোট, secret/cardinality সুরক্ষা অটুট।"""
    totals = {"raw": 0, "br": 0, "gzip": 0}
    with _resp_cache_lock:
        entries = list(_resp_cache.values())
    for _expires, variants, _generation, _built_at in entries:
        for name, count in _variant_bytes(variants).items():
            totals[name] += count
    return len(entries), totals


def _static_cache_gauge():
    """(entries, {'raw','gzip','br'} byte) — _static_cache scrape
    যোগ (bounded ~80 ফাইল)। Cache dict module-এর পরে তৈরি বলে
    globals() দিয়ে পড়া; না থাকলে (0, শূন্য)।"""
    totals = {"raw": 0, "gzip": 0, "br": 0}
    cache = globals().get("_static_cache") or {}
    lock = globals().get("_static_lock")
    if lock is not None:
        with lock:
            entries = list(cache.values())
    else:
        entries = list(cache.values())
    for _key, body, gz, _etag, br in entries:
        for name, part in (("raw", body), ("gzip", gz), ("br", br)):
            if isinstance(part, (bytes, bytearray)):
                totals[name] += len(part)
    return len(entries), totals


def prometheus_metrics_text():
    """Endpoint duration + first-byte histogram, Prometheus text format।

    Route label-এ method+path (UUID <id>-তে normalize করা); SSE
    record-ই হয় না। শুধু localhost scrape-এর জন্য (Handler guard)।
    """
    with _request_metrics_lock:
        snapshot = {
            key: {"count": value["count"],
                  "duration_buckets":
                      list(value.get("duration_buckets")
                           or [0] * len(_METRIC_BUCKETS_SECONDS)),
                  "duration_sum_seconds":
                      value.get("duration_sum_seconds", 0.0),
                  "first_byte_buckets":
                      list(value.get("first_byte_buckets")
                           or [0] * len(_METRIC_BUCKETS_SECONDS)),
                  "first_byte_count":
                      value.get("first_byte_count", 0),
                  "first_byte_sum_seconds":
                      value.get("first_byte_sum_seconds", 0.0),
                  "bytes_by_encoding":
                      dict(value.get("bytes_by_encoding") or {})}
            for key, value in _request_metrics.items()}
    lines = [
        "# HELP adiba_http_endpoint_duration_seconds "
        "Endpoint total response duration (SSE excluded).",
        "# TYPE adiba_http_endpoint_duration_seconds histogram",
        "# HELP adiba_http_endpoint_first_byte_seconds "
        "Endpoint time to response-ready/first byte (SSE excluded).",
        "# TYPE adiba_http_endpoint_first_byte_seconds histogram",
    ]
    for route, value in sorted(snapshot.items()):
        label = route.replace("\\", "\\\\").replace('"', '\\"')
        for name, buckets, count, total in (
                ("adiba_http_endpoint_duration_seconds",
                 value["duration_buckets"], value["count"],
                 value["duration_sum_seconds"]),
                ("adiba_http_endpoint_first_byte_seconds",
                 value["first_byte_buckets"],
                 value["first_byte_count"],
                 value["first_byte_sum_seconds"])):
            for bound, bucket_count in zip(
                    _METRIC_BUCKETS_SECONDS, buckets):
                lines.append(
                    f'{name}_bucket{{route="{label}",'
                    f'le="{bound:g}"}} {bucket_count}')
            lines.append(
                f'{name}_bucket{{route="{label}",le="+Inf"}} {count}')
            lines.append(f'{name}_sum{{route="{label}"}} {total:.6f}')
            lines.append(f'{name}_count{{route="{label}"}} {count}')
    if _PAYLOAD_METRIC:
        # Payload byte counter + cache gauge (FEBE0505)।
        # ADIBA_PAYLOAD_METRIC=0 হলে এই block-ই আসে না।
        lines += [
            "# HELP http_response_bytes_total "
            "Response body bytes by route and content encoding "
            "(SSE excluded).",
            "# TYPE http_response_bytes_total counter",
        ]
        for route, value in sorted(snapshot.items()):
            label = route.replace("\\", "\\\\").replace('"', '\\"')
            for encoding in _PAYLOAD_ENCODINGS:
                count = value["bytes_by_encoding"].get(encoding)
                if count:
                    lines.append(
                        f'http_response_bytes_total{{route="{label}",'
                        f'encoding="{encoding}"}} {count}')
        for prefix, help_text, gauge in (
                ("resp_cache",
                 "Response micro-cache entries and variant bytes.",
                 _resp_cache_gauge),
                ("static_cache",
                 "Static asset cache entries and variant bytes.",
                 _static_cache_gauge)):
            entries, totals = gauge()
            lines += [
                f"# HELP {prefix}_entries {help_text}",
                f"# TYPE {prefix}_entries gauge",
                f"{prefix}_entries {entries}",
                f"# HELP {prefix}_bytes {help_text}",
                f"# TYPE {prefix}_bytes gauge",
            ]
            for variant in ("raw", "br", "gzip"):
                lines.append(
                    f'{prefix}_bytes{{variant="{variant}"}} '
                    f'{totals[variant]}')
    return "\n".join(lines) + "\n"


# --- Response micro-cache: /dashboard + /board (superfast 2026-12-06) -----
# Payload 2MB raw / 330KB gzip, build p50 ~370ms — অথচ একই
# payload একই মুহূর্তে অনেক client/tab/SSE-refetch চায়। Serialized
# + compressed variant 2s cache: hit মানে DB/compress ছাড়াই
# ~1ms। নিরাপত্তা: key-তে principal kind+tenant+view — owner
# payload agent কখনো পাবে না, এক tenant অন্যেরটা নয় (pen-test
# tests/test_superfast_backend.py)। যেকোনো board NOTIFY এলেই
# পুরো cache ফাঁকা (listen loop) — SSE পেয়ে client refetch
# করার আগেই invalidation পৌঁছায়; NOTIFY-ছাড়া বদলে TTL-ই
# ঊর্ধ্বসীমা (2s)। Rollback: env ADIBA_RESP_CACHE_TTL=0।
try:
    _RESP_CACHE_TTL = float(os.environ.get("ADIBA_RESP_CACHE_TTL", "2"))
except ValueError:
    _RESP_CACHE_TTL = 2.0
# SWR (p95 fix 2026-12-06): NOTIFY প্রতি board বদলে আসে, আগের
# পথে cache ফাঁকা + generation guard-এ build ফল বাতিল হতো বলে
# hit মাত্র ~28%, বাকি request ~0.7-4s cold build খেত (route
# p95 4.125s)। এখন NOTIFY শুধু dirty mark করে: শেষ সম্পূর্ণ
# payload সঙ্গে সঙ্গে serve (stale bound নিচে), background warm
# rebuild করে atomic swap + SSE resync broadcast — client
# refetch-এ নতুনটা hit পায়। Freshness lag = এক build সময়,
# আগের পথেও caller build শুরুর snapshot-ই পেত, শুধু অপেক্ষা
# করে। Rollback: env ADIBA_RESP_SWR=0 (আগের clear-পথ)।
_RESP_SWR = os.environ.get("ADIBA_RESP_SWR", "1") != "0"
try:
    _RESP_STALE_MAX = float(
        os.environ.get("ADIBA_RESP_STALE_MAX", "30"))
except ValueError:
    _RESP_STALE_MAX = 30.0
_resp_cache = {}  # key -> (expires, variants, generation, built_at)
_resp_cache_lock = threading.Lock()
_resp_build_locks = {}  # key -> Lock (single-flight)
# Warm-on-invalidate: সম্প্রতি ব্যবহৃত key-র builder মনে রেখে
# dirty হলেই debounce করে background rebuild। NOTIFY ঝড়ে
# timer অনন্ত পিছোবে না — max-wait cap। Rollback:
# env ADIBA_RESP_CACHE_WARM=0।
_RESP_CACHE_WARM = os.environ.get("ADIBA_RESP_CACHE_WARM", "1") != "0"
# Lag 1852 (2026-12-07): NOTIFY ঝড়ে (মাপা tasks update ~26/min,
# chain ~13/min) আগের debounce 0.05s/max-wait 0.5s-এ warm
# rebuild প্রায় প্রতি সেকেন্ডে full payload (42+ query +
# serialize + brotli) বানাত — container CPU ~35%, load 11+/
# 6 core, সব request-এর tail বাড়ত। এখন coalesce জানালা বড়
# + warm cycle-এর মধ্যে ন্যূনতম ব্যবধান: rebuild হার বাঁধা
# (~20/min ঊর্ধ্বসীমা), stale-serve (bound 30s) অপরিবর্তিত,
# SSE event সঙ্গে সঙ্গে যায়, swap-এর পর resync আগের মতোই।
# Freshness lag ঊর্ধ্বসীমা ~min-interval + এক build সময়।
# Rollback/টিউন: env ADIBA_RESP_WARM_DEBOUNCE=0.05
# ADIBA_RESP_WARM_MAX_WAIT=0.5 ADIBA_RESP_WARM_MIN_INTERVAL=0।
def _resp_env_float(name, default):
    try:
        return max(0.0, float(os.environ.get(name, default)))
    except ValueError:
        return float(default)


_RESP_WARM_DEBOUNCE = _resp_env_float(
    "ADIBA_RESP_WARM_DEBOUNCE", "0.3")
_RESP_WARM_MAX_WAIT = _resp_env_float(
    "ADIBA_RESP_WARM_MAX_WAIT", "3")
_RESP_WARM_MIN_INTERVAL = _resp_env_float(
    "ADIBA_RESP_WARM_MIN_INTERVAL", "3")
_RESP_BUILDER_TTL = 600.0      # 10 মিনিট অব্যবহৃত key warm নয়
_resp_generation = 0           # NOTIFY dirty generation
_resp_hard_generation = 0      # hard clear generation
_resp_builders = {}     # key -> (builder, last_used_monotonic)
# Anon profiling 0158 (2026-12-07): ভিন্ন key-র সমান্তরাল বড়
# payload build-এ freed memory glibc arena retention-এ RSS-এ
# আটকে থাকে (synthetic: 32-thread build RSS 446MiB, sequential
# 25MiB, tracemalloc current ~0 — leak নয়)। তাই warm +
# request-triggered দুই পথেই global rebuild concurrency বাঁধা।
# Rollback/টিউন: env ADIBA_RESP_REBUILD_CONCURRENCY (default 2)।
try:
    _RESP_REBUILD_CONCURRENCY = max(1, int(os.environ.get(
        "ADIBA_RESP_REBUILD_CONCURRENCY", "2")))
except ValueError:
    _RESP_REBUILD_CONCURRENCY = 2
_resp_rebuild_sem = threading.BoundedSemaphore(
    _RESP_REBUILD_CONCURRENCY)
_resp_warm_timer = None
_resp_dirty_since = None
_resp_last_warm_at = None     # শেষ warm cycle শুরুর monotonic


def _schedule_warm_locked():
    """Lock ধরা অবস্থায় warm timer বসাও (debounce + max-wait
    + min-interval; lag 1852 coalesce)।"""
    global _resp_warm_timer, _resp_dirty_since
    if not (_RESP_CACHE_WARM and _RESP_CACHE_TTL > 0
            and _resp_builders):
        return
    now = time.monotonic()
    if _resp_dirty_since is None:
        _resp_dirty_since = now
    delay = min(_RESP_WARM_DEBOUNCE,
                max(0.0, _RESP_WARM_MAX_WAIT
                    - (now - _resp_dirty_since)))
    if _resp_last_warm_at is not None:
        # আগের warm cycle শুরুর পর min-interval না পেরোলে
        # পরের cycle ততক্ষণ পিছোবে — NOTIFY যতই আসুক
        # rebuild হার বাঁধা (max-wait-এর ওপরে এই cap)।
        delay = max(delay, _RESP_WARM_MIN_INTERVAL
                    - (now - _resp_last_warm_at))
    if _resp_warm_timer is not None:
        _resp_warm_timer.cancel()
    _resp_warm_timer = threading.Timer(delay, _resp_cache_warm)
    _resp_warm_timer.daemon = True
    _resp_warm_timer.start()


def _resp_cache_invalidate(warm=False):
    global _resp_generation, _resp_hard_generation
    global _resp_warm_timer, _resp_dirty_since
    with _resp_cache_lock:
        _resp_generation += 1
        if warm and _RESP_SWR:
            # NOTIFY পথ: entry থাকে, dirty mark + background
            # rebuild; request stale-serve করে অপেক্ষা করে না।
            _schedule_warm_locked()
            return
        # Hard clear (warm=False / SWR rollback): আগের আচরণ।
        _resp_cache.clear()
        _resp_hard_generation += 1
        _resp_dirty_since = None
        if _resp_warm_timer is not None:
            _resp_warm_timer.cancel()
            _resp_warm_timer = None
        if warm:
            _schedule_warm_locked()


def _resp_entry_state(entry, now):
    """(fresh_current, stale_servable) — entry tuple বা None।"""
    if not entry:
        return False, False
    expires, _variants, generation, built_at = entry
    fresh = expires > now and generation == _resp_generation
    servable = _RESP_SWR and (now - built_at) <= _RESP_STALE_MAX
    return fresh, servable


def _resp_cache_rebuild(key, builder):
    """Single-flight build + atomic swap। ফেরত (variants|None,
    swapped) — payload None (DB fail) হলে পুরনো entry থাকে,
    hard clear চলাকালে হলে ফল caller পায় কিন্তু cache-এ
    বসে না (stale resurrection নয়)।"""
    with _resp_cache_lock:
        build_lock = _resp_build_locks.setdefault(
            key, threading.Lock())
    with build_lock:
        now = time.monotonic()
        with _resp_cache_lock:
            entry = _resp_cache.get(key)
            fresh, _servable = _resp_entry_state(entry, now)
            if fresh:
                return entry[1], False
            generation = _resp_generation
            hard = _resp_hard_generation
        # Global bound (0158): single-flight শুধু একই key বাঁধে;
        # ভিন্ন key-র build+serialize+compress একসঙ্গে সীমিত।
        # Builder নিজে cached_json_variants ডাকে না (fetch_*
        # সরাসরি), তাই semaphore-এ deadlock নেই।
        with _resp_rebuild_sem:
            payload = builder()
            if payload is None:
                return None, False
            # Lazy gzip (A2): cached build-এ শুধু raw+br; gzip
            # client চাইলে send পথে একবার বানিয়ে variants-এই
            # বসে (~94ms/build সাশ্রয়, মাপা 2026-12-06)।
            variants = _json_variants(payload, want_gzip=False)
        swapped = False
        with _resp_cache_lock:
            if hard == _resp_hard_generation:
                _resp_cache[key] = (
                    time.monotonic() + _RESP_CACHE_TTL, variants,
                    generation, time.monotonic())
                swapped = True
                if generation != _resp_generation:
                    # Build চলাকালে আবার NOTIFY — swap হলো,
                    # কিন্তু dirty; পরের warm আবার বানাবে।
                    _schedule_warm_locked()
        if swapped and len(key) >= 4:
            # SSE client refetch করে নতুন payload hit পাক —
            # নইলে quiet period-এ stale serve-এর পর UI পুরনো
            # থাকত পরের NOTIFY পর্যন্ত। Key-র view-ই tenant
            # scope (isolation অটুট); resync refetch hit বলে
            # loop হয় না।
            try:
                _sse_broadcast(f"{key[3]}:resync:UPDATE:", key[3])
            except Exception:
                pass
        return variants, swapped


def _resp_cache_warm():
    global _resp_dirty_since, _resp_last_warm_at
    now = time.monotonic()
    with _resp_cache_lock:
        _resp_last_warm_at = now
        stale = [k for k, (_b, used) in _resp_builders.items()
                 if now - used > _RESP_BUILDER_TTL]
        for k in stale:
            del _resp_builders[k]
        jobs = [(k, b) for k, (b, _u) in _resp_builders.items()]
    for key, builder in jobs:
        try:
            _resp_cache_rebuild(key, builder)
        except Exception:
            pass  # warm ব্যর্থ = stale bound পর্যন্ত serve, তারপর sync
    with _resp_cache_lock:
        now = time.monotonic()
        pending = False
        for key, _builder in jobs:
            entry = _resp_cache.get(key)
            fresh, _servable = _resp_entry_state(entry, now)
            if not fresh:
                pending = True
                break
        if pending and _resp_builders:
            # Build চলাকালে NOTIFY / ব্যর্থ rebuild — আবার চেষ্টা,
            # max-wait নতুন cycle থেকে (ঝড়ে busy-loop নয়)।
            _resp_dirty_since = now
            _schedule_warm_locked()
        else:
            _resp_dirty_since = None


def _json_variants(payload, want_gzip=True, want_br=True):
    """{'raw': bytes, 'gzip': bytes|None, 'br': bytes|None} —
    একবার serialize+compress, cache hit-এ আবার নয়। সরাসরি
    response-এ শুধু client-এর চাওয়া encoding-ই compress হয়।"""
    body = json.dumps(payload, default=_json_default,
                      ensure_ascii=False,
                      separators=(",", ":")).encode("utf-8")
    # ETag (perf Phase 1, F9): volatile generated_at/host বাদে
    # content hash — data একই থাকলে client 304 পেয়ে parse/
    # stringify/diff পুরো বাদ দিতে পারে।
    etag_src = body
    if isinstance(payload, dict) and (
            "generated_at" in payload or "host" in payload):
        trimmed = {k: v for k, v in payload.items()
                   if k not in ("generated_at", "host")}
        etag_src = json.dumps(trimmed, default=_json_default,
                              ensure_ascii=False,
                              separators=(",", ":")).encode("utf-8")
    variants = {"raw": body, "gzip": None, "br": None,
                "etag": '"' + hashlib.sha256(etag_src).hexdigest()[:32] + '"'}
    if len(body) >= 512:
        if want_gzip:
            gz = gzip.compress(body, compresslevel=6, mtime=0)
            if len(gz) < len(body):
                variants["gzip"] = gz
        if want_br and _brotli is not None:
            try:
                # q5 মাপা: dashboard 375KB বনাম gzip 618KB;
                # cache-এ একবারই খরচ, background rebuild-এ।
                br = _brotli.compress(body, quality=5)
                if len(br) < len(body):
                    variants["br"] = br
            except Exception:
                pass
    return variants


def cached_json_variants(key, builder):
    """(variants|None, cache_hit) — builder() payload বা None
    (DB fail হলে cache নয়, পরের request আবার চেষ্টা করবে)।
    Fresh entry hit; dirty/expired entry stale bound-এর মধ্যে
    সঙ্গে সঙ্গে serve + background rebuild (SWR); entry নেই/
    bound পেরোলে single-flight synchronous build।"""
    if _RESP_CACHE_TTL <= 0:
        # Rollback পথেও global bound (FEBE0205): TTL=0 চালালেই
        # unbounded সমান্তরাল build ফিরবে না।
        with _resp_rebuild_sem:
            payload = builder()
            return (None, False) if payload is None else (
                _json_variants(payload, want_gzip=False), False)
    now = time.monotonic()
    with _resp_cache_lock:
        _resp_builders[key] = (builder, now)
        entry = _resp_cache.get(key)
        fresh, servable = _resp_entry_state(entry, now)
        if fresh:
            return entry[1], True
        if servable:
            _schedule_warm_locked()
            return entry[1], True
    variants, _swapped = _resp_cache_rebuild(key, builder)
    return variants, False

def _close_db(conn):
    """Transaction শেষ করে close — নইলে PgBouncer server connection
    reuse না করে ফেলে দেয় (pooling-এর লাভ নষ্ট)।"""
    if conn is None:
        return
    try:
        conn.rollback()
    except Exception:
        pass
    try:
        conn.close()
    except Exception:
        pass


def _set_tenant_context(cur, tenant=API_TENANT, actor="Alex",
                        owner_view=False):
    """RLS tenant context (0013): transaction-এর ভেতরে SET LOCAL।

    set_config(..., true) = SET LOCAL-এর সমতুল্য; transaction শেষে
    নিজে মুছে যায়, connection pool-এ অন্য tenant-এ ফাঁস হয় না।
    owner_view default off। ধাপ ৪ (0015): শুধু Alex owner cookie
    session-এর tenant toggle/All view-তে on (Handler owner-kind
    gate পেরোলেই); agent token-এ কখনো নয়, read:all scope থাকলেও
    নয়। owner_view on থাকলে DB write policy বন্ধ (read-only)।
    app.actor: admin দরজা (0014) শুধু 'Alex' (owner session) মানলেই
    চলে; agent token request-এ actor=agent_key।
    """
    cur.execute(
        "SELECT set_config('app.tenant_id', %s, true), "
        "set_config('app.owner_view', %s, true), "
        "set_config('app.actor', %s, true)",
        (tenant, "on" if owner_view else "off", actor))


def db_ok():
    conn = db_connect()
    if conn is None:
        return False
    try:
        cur = conn.cursor()
        cur.execute("SELECT 1")
        cur.fetchone()
        cur.close()
        return True
    except Exception:
        return False
    finally:
        try:
            _close_db(conn)
        except Exception:
            pass


# --- Auth: token hash + HMAC session cookie ---------------------------------
_token_cache = {"mtime": None, "hash": None}
_token_lock = threading.Lock()


def token_hash():
    """Hash ফাইল থেকে SHA256 hex (mtime বদলালে আবার পড়ে — rotation-এ
    restart লাগে না)। ফাইল না থাকলে/ভুল হলে None (fail-closed)।"""
    try:
        mtime = os.path.getmtime(TOKEN_HASH_FILE)
    except OSError:
        return None
    with _token_lock:
        if _token_cache["mtime"] == mtime and _token_cache["hash"]:
            return _token_cache["hash"]
        try:
            with open(TOKEN_HASH_FILE, "r", encoding="utf-8") as fh:
                value = fh.read().strip().lower()
        except OSError:
            return None
        if not re.fullmatch(r"[0-9a-f]{64}", value):
            return None
        _token_cache.update(mtime=mtime, hash=value)
        return value


# --- Owner email+password (scrypt hash record ফাইল) -------------------------
_owner_cache = {"mtime": None, "record": None}
_owner_lock = threading.Lock()
# একসঙ্গে সর্বোচ্চ ২টা scrypt verify — unauthenticated CPU/memory DoS সীমা।
_scrypt_sem = threading.BoundedSemaphore(2)
_SCRYPT_DEFAULT = {"n": 131072, "r": 8, "p": 1}
# ভুল email-এ dummy verify-এর স্থির salt/hash (আসল credential নয়)।
_DUMMY_SALT = bytes(range(16))
_DUMMY_HASH = bytes(range(32))


def owner_auth_record():
    """Owner hash record dict অথবা None (configure হয়নি/ভুল ফাইল —
    fail-closed)। mtime বদলালে আবার পড়ে (setup-এ restart লাগে না)।
    Parameter bound check: দূষিত ফাইলে বিশাল scrypt দিয়ে DoS নয়।"""
    try:
        mtime = os.path.getmtime(OWNER_AUTH_FILE)
    except OSError:
        return None
    with _owner_lock:
        if _owner_cache["mtime"] == mtime:
            return _owner_cache["record"]
        record = None
        try:
            with open(OWNER_AUTH_FILE, "r", encoding="utf-8") as fh:
                raw = json.load(fh)
            n, r, p = int(raw["n"]), int(raw["r"]), int(raw["p"])
            salt = base64.b64decode(raw["salt"], validate=True)
            digest = base64.b64decode(raw["hash"], validate=True)
            email = str(raw["email"]).strip().lower()
            if (raw.get("algo") == "scrypt" and "@" in email
                    and 16384 <= n <= 262144 and n & (n - 1) == 0
                    and 1 <= r <= 8 and 1 <= p <= 2
                    and len(salt) == 16 and len(digest) == 32):
                record = {"email": email, "n": n, "r": r, "p": p,
                          "salt": salt, "hash": digest}
        except (OSError, ValueError, KeyError, TypeError):
            record = None
        _owner_cache.update(mtime=mtime, record=record)
        return record


def _scrypt_digest(password, salt, n, r, p):
    with _scrypt_sem:
        return hashlib.scrypt(
            password.encode("utf-8"), salt=salt, n=n, r=r, p=p,
            dklen=32, maxmem=256 * 1024 * 1024)


def verify_owner_login(email, password):
    """True/False, অথবা None = owner configure হয়নি (503)।
    ভুল email-এও dummy scrypt চলে — timing দিয়ে enumeration নয়।
    Email/password কখনো log নয়।"""
    record = owner_auth_record()
    if record is None:
        return None
    if not isinstance(email, str) or not isinstance(password, str) \
            or len(email) > 254 or not password or len(password) > 1024:
        _scrypt_digest("dummy", _DUMMY_SALT, **_SCRYPT_DEFAULT)
        return False
    if email.strip().lower() != record["email"]:
        dummy = _scrypt_digest(password, _DUMMY_SALT, **_SCRYPT_DEFAULT)
        hmac.compare_digest(dummy, _DUMMY_HASH)
        return False
    digest = _scrypt_digest(password, record["salt"],
                            record["n"], record["r"], record["p"])
    return hmac.compare_digest(digest, record["hash"])


def _session_key():
    """Session HMAC key: owner configure হলে তার hash record থেকে
    derived (setup/password বদলে পুরনো session নিজে invalid);
    transition-এ owner না থাকলে আগের token hash (চলমান session
    অক্ষত)। দুটোই না থাকলে None — fail-closed।"""
    record = owner_auth_record()
    if record is not None:
        return hashlib.sha256(
            b"adiba-owner-session:" + record["hash"]).digest()
    th = token_hash()
    return bytes.fromhex(th) if th else None


def make_session():
    key = _session_key()
    if not key:
        return None
    expiry = str(int(time.time()) + SESSION_TTL)
    sig = hmac.new(key, expiry.encode(), hashlib.sha256)
    return f"{expiry}.{sig.hexdigest()}"


def session_valid(cookie_header):
    key = _session_key()
    if not key or not cookie_header:
        return False
    value = None
    for part in cookie_header.split(";"):
        part = part.strip()
        if part.startswith(SESSION_COOKIE + "="):
            value = part[len(SESSION_COOKIE) + 1:]
            break
    if not value or "." not in value:
        return False
    expiry, sig = value.rsplit(".", 1)
    try:
        if int(expiry) < int(time.time()):
            return False
    except ValueError:
        return False
    expected = hmac.new(key, expiry.encode(),
                        hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, sig)


def session_renewal_cookie(cookie_header):
    """Sliding renewal (Alex 2026-12-05 reload-login অভিযোগ): valid
    session-এর অর্ধেকের বেশি মেয়াদ পেরোলে নতুন ৭ দিনের cookie দাও,
    যাতে সক্রিয় ব্যবহারে reload-এ কখনো login না চায়। Token rotation
    হলে পুরনো session এমনিতেই invalid — renewal সেটা বদলায় না।"""
    if not session_valid(cookie_header):
        return None
    for part in cookie_header.split(";"):
        part = part.strip()
        if part.startswith(SESSION_COOKIE + "="):
            expiry = int(part[len(SESSION_COOKIE) + 1:].rsplit(".", 1)[0])
            break
    else:
        return None
    if expiry - int(time.time()) > SESSION_TTL // 2:
        return None
    session = make_session()
    if not session:
        return None
    return (f"{SESSION_COOKIE}={session}; Path=/; HttpOnly; "
            f"Secure; SameSite=Strict; Max-Age={SESSION_TTL}")


# Login rate-limit (in-memory; restart-এ reset — token entropy-ই মূল রক্ষা)
_login_fails = {}        # ip -> [timestamps]
_login_fails_global = []
_login_lock = threading.Lock()


def login_rate_limited(ip):
    now = time.time()
    with _login_lock:
        _login_fails_global[:] = [t for t in _login_fails_global
                                  if now - t < LOGIN_WINDOW]
        fails = [t for t in _login_fails.get(ip, [])
                 if now - t < LOGIN_WINDOW]
        _login_fails[ip] = fails
        return (len(fails) >= LOGIN_MAX_PER_IP
                or len(_login_fails_global) >= LOGIN_MAX_GLOBAL)


def login_record_fail(ip):
    now = time.time()
    with _login_lock:
        _login_fails.setdefault(ip, []).append(now)
        _login_fails_global.append(now)


# --- Principal: owner cookie session অথবা agent Bearer token (0014) -------
# Principal dict: kind owner|agent, tenant, agent, actor, scopes(set),
# token_id, rate_limit_per_min। Owner = Alex dashboard session।
OWNER_PRINCIPAL = {
    "kind": "owner", "tenant": API_TENANT, "agent": "alex-owner",
    "actor": "Alex", "scopes": frozenset(SCOPE_CATALOG),
    "token_id": None, "rate_limit_per_min": None,
}
BEARER_RE = re.compile(r"^Bearer ([A-Za-z0-9._~-]{20,200})$")


def verify_bearer_token(raw):
    """Raw token -> principal অথবা None। DB-তে hash lookup প্রতি
    request-এ (cache নেই — revoke সঙ্গে সঙ্গে 401)। Raw/hash log নয়।"""
    if not isinstance(raw, str) or not raw:
        return None
    digest = hashlib.sha256(raw.encode("utf-8")).hexdigest()
    conn = db_connect()
    if conn is None:
        return None
    try:
        cur = conn.cursor()
        cur.execute("SET LOCAL statement_timeout = '3s'")
        cur.execute("SELECT verify_agent_token(%s)", (digest,))
        row = cur.fetchone()
        conn.commit()  # last_used_at update
        cur.close()
        result = row[0] if row else None
        if isinstance(result, str):
            result = json.loads(result)
        if not result:
            return None
        scopes = frozenset(s for s in result.get("scopes") or []
                           if s in SCOPE_CATALOG)
        return {
            "kind": "agent",
            "tenant": result["tenant_id"],
            "agent": result["agent_key"],
            "actor": result["agent_key"],
            "scopes": scopes,
            "token_id": str(result["token_id"]),
            "rate_limit_per_min": result.get("rate_limit_per_min") or 120,
        }
    except Exception as exc:
        try:
            conn.rollback()
        except Exception:
            pass
        sys.stderr.write(f"verify_agent_token ব্যর্থ: {type(exc).__name__}\n")
        return None
    finally:
        try:
            _close_db(conn)
        except Exception:
            pass


def _agent_session_key():
    key = _session_key()
    if not key:
        return None
    return hashlib.sha256(b"adiba-agent-session:" + key).digest()


def make_agent_session(principal):
    """Bearer principal -> signed cookie value (token_id+expiry মাত্র)
    অথবা None (key/token_id নেই — fail-closed)।"""
    key = _agent_session_key()
    token_id = (principal or {}).get("token_id")
    if not key or not token_id:
        return None
    payload = json.dumps(
        {"v": 1, "tid": str(token_id),
         "exp": int(time.time()) + AGENT_SESSION_TTL},
        separators=(",", ":")).encode("utf-8")
    body = base64.urlsafe_b64encode(payload).decode("ascii").rstrip("=")
    sig = hmac.new(key, body.encode("ascii"), hashlib.sha256).hexdigest()
    return f"{body}.{sig}"


def _parse_agent_session(cookie_header):
    """Cookie -> token_id অথবা None (signature/expiry/shape যাচাই)।"""
    key = _agent_session_key()
    if not key or not cookie_header:
        return None
    value = None
    for part in cookie_header.split(";"):
        part = part.strip()
        if part.startswith(AGENT_SESSION_COOKIE + "="):
            value = part[len(AGENT_SESSION_COOKIE) + 1:]
            break
    if not value or "." not in value:
        return None
    body, sig = value.rsplit(".", 1)
    expected = hmac.new(key, body.encode("ascii"),
                        hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, sig):
        return None
    try:
        padded = body + "=" * (-len(body) % 4)
        payload = json.loads(base64.urlsafe_b64decode(padded))
    except (ValueError, UnicodeDecodeError):
        return None
    if not isinstance(payload, dict) or payload.get("v") != 1:
        return None
    tid, exp = payload.get("tid"), payload.get("exp")
    if not isinstance(tid, str) or not re.fullmatch(
            r"[0-9a-fA-F-]{36}", tid):
        return None
    if not isinstance(exp, int) or exp < int(time.time()):
        return None
    return tid


def verify_agent_session_db(token_id):
    """token_id -> fresh principal অথবা None (0085 দরজা; revoke/
    expire/suspend সঙ্গে সঙ্গে None)। Scope এখানে ছাঁটা হয় না।"""
    conn = db_connect()
    if conn is None:
        return None
    try:
        cur = conn.cursor()
        cur.execute("SET LOCAL statement_timeout = '3s'")
        cur.execute("SELECT verify_agent_session(%s::uuid)", (token_id,))
        row = cur.fetchone()
        conn.commit()  # last_used_at update
        cur.close()
        result = row[0] if row else None
        if isinstance(result, str):
            result = json.loads(result)
        if not result:
            return None
        scopes = frozenset(s for s in result.get("scopes") or []
                           if s in SCOPE_CATALOG)
        return {
            "kind": "agent",
            "tenant": result["tenant_id"],
            "agent": result["agent_key"],
            "actor": result["agent_key"],
            "scopes": scopes,
            "token_id": str(result["token_id"]),
            "rate_limit_per_min": result.get("rate_limit_per_min") or 120,
        }
    except Exception as exc:
        try:
            conn.rollback()
        except Exception:
            pass
        sys.stderr.write(
            f"verify_agent_session ব্যর্থ: {type(exc).__name__}\n")
        return None
    finally:
        try:
            _close_db(conn)
        except Exception:
            pass


def agent_session_principal(cookie_header, verifier=None):
    """Agent session cookie -> read-only principal অথবা None।
    Scope = DB scope ∩ AGENT_SESSION_SCOPES; read:own না থাকলে
    session-ই নয় (dashboard-watch-এর ন্যূনতম শর্ত)।"""
    token_id = _parse_agent_session(cookie_header)
    if token_id is None:
        return None
    principal = (verifier or verify_agent_session_db)(token_id)
    if principal is None:
        return None
    scopes = frozenset(principal["scopes"]) & AGENT_SESSION_SCOPES
    if "read:own" not in scopes:
        return None
    principal = dict(principal)
    principal["scopes"] = scopes
    principal["via"] = "agent_session"
    return principal


# Rate-limit প্রতি token: in-memory sliding window (restart-এ reset;
# DB-র rate_limit_per_min মানই সীমা, token entropy মূল রক্ষা)।
_token_hits = {}
_token_hits_lock = threading.Lock()


def token_rate_limited(token_id, limit_per_min):
    if not token_id or not limit_per_min:
        return False
    now = time.time()
    with _token_hits_lock:
        hits = [t for t in _token_hits.get(token_id, [])
                if now - t < 60]
        if len(hits) >= int(limit_per_min):
            _token_hits[token_id] = hits
            return True
        hits.append(now)
        _token_hits[token_id] = hits
        return False


def principal_has_scope(principal, scope):
    return bool(principal) and scope in principal["scopes"]


# --- Read queries (fixed, allowlist; user input SQL-এ নেই) -------------------
# Mentor Ready equivalence (idle1054, 2026-12-06): mentor_ready_count
# Mentor Chain ready_rows()/classify()==auto_permitted-এর হুবহু SQL রূপ —
# status পাওয়া + ছয়-mentor ready prefix key + gate স্পষ্ট none +
# key token allowlist (dry+run joined রূপসহ) + key-তে Tier C/Mama
# hard-hold token নয় + title-এ affirmative Tier C শব্দ নয় (negation-এর
# ২ token-এর মধ্যে হলে বাদ)। Token = [a-z0-9]+ (classify _tokens হুবহু;
# substring নয়, তাই delivery/labeler ধরা পড়ে না)। শব্দ তালিকা
# teams/project-delivery/mentor_chain_agent.py-র প্রতিচ্ছবি — drift
# backend/tests/test_mentor_ready_count.py দুই তালিকা মিলিয়ে ধরে;
# chain-এ তালিকা বদলালে test FAIL করে এখানে হালনাগাদ বাধ্যতামূলক।
MENTOR_READY_ALLOWLIST_TOKENS = (
    "prep", "glossary", "checker", "evidence", "audit", "recheck",
    "recompute", "checklist", "examples", "sync", "dryrun", "read")
MENTOR_READY_TIER_C_TOKENS = (
    "demo", "forward", "live", "trade", "trading", "execution",
    "execute", "order", "broker", "exness", "mt5", "account",
    "connect", "credential", "credentials", "password", "login",
    "risk", "mandate", "money", "payment", "pay", "purchase", "buy",
    "subscription", "cost", "public", "publish", "deposit",
    "withdraw", "withdrawal")
MENTOR_READY_MAMA_WORK_TOKENS = (
    "backtest", "freeze", "frozen", "prereg", "preregistration",
    "lock", "shadow", "caption", "captions", "fetch", "extraction",
    "extract", "label", "labeling", "labelling", "score", "scoring",
    "seed", "holdoutlabeling")
MENTOR_READY_NEGATION_TOKENS = ("not", "no", "never", "without", "non")


def _sql_text_array(tokens):
    return "ARRAY[" + ",".join("'%s'" % t for t in tokens) + "]::text[]"


_MENTOR_KEY_TOKENS_SQL = (
    "array_remove(regexp_split_to_array("
    "lower(coalesce(task_key, '')), '[^a-z0-9]+'), '')")
# CASE guard: ভারী token/title যাচাই শুধু candidate row-তে চলবে।
MENTOR_READY_FILTER_SQL = (
    "(CASE WHEN status = 'পাওয়া' "
    "AND task_key ~ '^(m0[123]|dale|davidd(tech)?)-ready-' "
    "AND lower(btrim(coalesce(gate, ''), E' \\t\\n\\r\\f\\v')) = 'none' "
    "THEN ((" + _MENTOR_KEY_TOKENS_SQL + " && "
    + _sql_text_array(MENTOR_READY_ALLOWLIST_TOKENS)
    + " OR " + _MENTOR_KEY_TOKENS_SQL
    + " @> ARRAY['dry', 'run']::text[]) "
    "AND NOT (" + _MENTOR_KEY_TOKENS_SQL + " && "
    + _sql_text_array(MENTOR_READY_TIER_C_TOKENS) + ") "
    "AND NOT (" + _MENTOR_KEY_TOKENS_SQL + " && "
    + _sql_text_array(MENTOR_READY_MAMA_WORK_TOKENS) + ") "
    "AND NOT EXISTS (SELECT 1 FROM ("
    "SELECT tok, lag(tok) OVER (ORDER BY idx) AS p1, "
    "lag(tok, 2) OVER (ORDER BY idx) AS p2 FROM unnest("
    "array_remove(regexp_split_to_array("
    "lower(coalesce(title, '')), '[^a-z0-9]+'), '')) "
    "WITH ORDINALITY AS u(tok, idx)) s "
    "WHERE s.tok = ANY("
    + _sql_text_array(MENTOR_READY_TIER_C_TOKENS) + ") "
    "AND coalesce(s.p1, '') <> ALL("
    + _sql_text_array(MENTOR_READY_NEGATION_TOKENS) + ") "
    "AND coalesce(s.p2, '') <> ALL("
    + _sql_text_array(MENTOR_READY_NEGATION_TOKENS) + "))) "
    "ELSE false END)")

BOARD_QUERIES = {
    # category/is_mentor_project (indexing audit 2026-12-06): clone
    # mentor project (mentor-<candidate>) grouping-এর backend সত্য —
    # frontend regex অনুমান নয়, এই field-ই default। Additive।
    "spaces": "SELECT tenant_id, space_key, name, description, sort_order, "
              "CASE WHEN space_key LIKE 'mentor-%' THEN 'mentor' "
              "ELSE 'system' END AS category, "
              "(space_key LIKE 'mentor-%') AS is_mentor_project "
              "FROM spaces "
              "ORDER BY sort_order, name LIMIT 100",
    "lists": "SELECT l.tenant_id, l.list_key, l.name, l.description, l.sort_order, "
             "s.space_key FROM lists l JOIN spaces s ON s.id = l.space_id "
             "AND s.tenant_id = l.tenant_id "
             "ORDER BY l.sort_order, l.name LIMIT 200",
    # Per-tenant limit (0032): All view-তে Adiba-র ৪০০+ task অন্য
    # tenant-এর task ঠেলে বাদ দেবে না — প্রতি tenant নিজের সেরা ৫০০।
    "tasks": "SELECT tenant_id, space, list, task_key, title, status, "
             "assignee_team, assignee_agent, device, gate, priority, "
             "progress_pct, evidence_link, source_ref, created_at, "
             "updated_at, open_blockers, receipts, description, due_at, "
             "started_at, completed_at, blocked_at, list_key, space_key, "
             "team_id, "
             "origin, trigger_type, trigger_reason, canonical_team, "
             "team_kind, is_recurring, recurrence, next_run_at, "
             "progress_changed_at, waiting_on, escalation_at, "
             "is_ready, spawn_receipts FROM ("
             "SELECT t.tenant_id, o.space, o.list, o.task_key, o.title, "
             "o.status, o.assignee_team, o.assignee_agent, o.device, "
             "o.gate, o.priority, o.progress_pct, o.evidence_link, "
             "o.source_ref, o.created_at, o.updated_at, "
             "o.open_blockers, o.receipts, t.description, t.due_at, "
             "t.started_at, t.completed_at, t.blocked_at, l.list_key, "
             "s.space_key, "
             "t.team_id, t.origin, t.trigger_type, t.trigger_reason, "
             "tm.name AS canonical_team, tm.kind AS team_kind, "
             # 0045: recurring badge/next-run + progress ঘড়ি +
             # waiting_on — frontend এই field নামই পড়ে।
             "t.is_recurring, t.recurrence, t.next_run_at, "
             "t.progress_changed_at, t.waiting_on, t.escalation_at, "
             # 0050: explicit Ready flag — Kanban/Home এই field
             # পড়ে, task_key convention আর নয়।
             "t.is_ready, "
             # Spawn-receipt badge (2026-12-06): Running task-এ
             # আসল worker spawn-এর প্রমাণ (board_dispatch guard
             # একই সংজ্ঞা) — 0 হলে NO SPAWN RECEIPT badge।
             "(SELECT count(*) FROM chain_events c "
             "WHERE c.tenant_id = t.tenant_id AND c.task_id = t.id "
             "AND c.event_type = 'handoff' "
             "AND c.note LIKE 'spawn receipt:%') AS spawn_receipts, "
             "row_number() OVER (PARTITION BY t.tenant_id "
             # R2 tie-breaker (indexing QA 2026-12-06): bulk-touch-এ
             # শত শত task একই updated_at — task_key ছাড়া window
             # অনির্ধারিত, payload সংখ্যা লাফাত।
             "ORDER BY o.updated_at DESC, o.task_key) AS _rn "
             "FROM board_task_overview o "
             "JOIN tasks t ON t.task_key = o.task_key "
             "AND t.tenant_id = o.tenant_id "
             "JOIN lists l ON l.id = t.list_id "
             "JOIN spaces s ON s.id = l.space_id "
             "LEFT JOIN teams tm ON tm.team_key = t.team_id "
             # team join tenant-বাঁধা: অন্য tenant-এর একই team_key
             # নাম ফাঁস/মিশবে না (0032 audit)।
             "AND tm.tenant_id = t.tenant_id"
             ") _t WHERE _rn <= 500 ORDER BY updated_at DESC, task_key",
    "subtasks": "SELECT st.tenant_id, st.subtask_key, t.task_key, st.title, st.status, "
                "st.assignee_team, st.assignee_agent, st.device, "
                "st.progress_pct, st.evidence_link, st.sort_order, "
                "st.updated_at FROM subtasks st "
                "JOIN tasks t ON t.id = st.task_id "
                "ORDER BY st.sort_order, st.created_at, st.subtask_key LIMIT 1000",
    "chain_events": "SELECT c.tenant_id, c.event_key, t.task_key, c.from_actor, "
                    "c.to_actor, c.event_type, c.note, c.occurred_at "
                    "FROM chain_events c JOIN tasks t ON t.id = c.task_id "
                    "ORDER BY c.occurred_at DESC, c.event_key LIMIT 1000",
    # verdict_at/verdict (0044): Mama verdict latency-র আসল timestamp;
    # পুরনো receipt-এ NULL (unknown, invented নয়)। একই RLS দেয়াল।
    # pack_size/pack_class/verdict_recorded_at (0048): pack SLA +
    # 1h-record lag; পুরনো row-তে NULL।
    "receipts": "SELECT r.tenant_id, r.receipt_key, t.task_key, r.recipient, "
                "r.submission_id, r.submitted_at, r.note, r.verdict_at, "
                "r.verdict, r.verdict_by, r.verdict_evidence, "
                "r.pack_size, r.pack_class, r.verdict_recorded_at "
                "FROM receipts r "
                "LEFT JOIN tasks t ON t.id = r.task_id "
                "ORDER BY r.submitted_at DESC, r.receipt_key LIMIT 500",
    "blockers": "SELECT b.tenant_id, b.blocker_key, t.task_key, b.title, b.reason, "
                "b.owner, b.next_action, b.next_action_at, "
                "b.escalation_step, b.status, b.opened_at, b.resolved_at, "
                "b.resolution "
                "FROM blockers b LEFT JOIN tasks t ON t.id = b.task_id "
                "ORDER BY (b.status = 'OPEN') DESC, b.opened_at, b.blocker_key LIMIT 500",
}

DASH_QUERIES = dict(BOARD_QUERIES)
DASH_QUERIES.update({
    # Home "New tasks by hour" (Boss 2026-12-05): শেষ 24 ঘণ্টায় তৈরি
    # task — মূল tasks query updated_at LIMIT 500 বলে নতুন task বাদ
    # পড়তে পারত, তাই created_at-ভিত্তিক আলাদা query। RLS tenant
    # context একই পথে; fixed SQL, user input নেই।
    "hourly_new_tasks":
        "SELECT t.tenant_id, t.task_key, t.title, t.status, "
        "t.assignee_team, t.device, t.priority, t.created_at, "
        "t.team_id, tm.name AS canonical_team "
        "FROM tasks t "
        # team join tenant-বাঁধা (superfast audit 2026-12-06): আগে
        # tenant শর্ত ছিল না — অন্য tenant-এর একই team_key নাম
        # মিশতে/row duplicate হতে পারত (hourly_completed-এ ছিল)।
        "LEFT JOIN teams tm ON tm.team_key = t.team_id "
        "AND tm.tenant_id = t.tenant_id "
        "WHERE t.created_at > now() - interval '6 hours' "
        "ORDER BY t.created_at DESC LIMIT 5000",
    # Home "Completed by hour" (Boss 2026-12-05 23:31): শেষ 24 ঘণ্টায়
    # সম্পন্ন task — completed_at trigger-বসানো সত্যিকারের timestamp
    # (0025 CHECK: সম্পন্ন ⇒ completed_at NOT NULL)। একই RLS tenant
    # context; team join tenant-বাঁধা; fixed SQL, user input নেই।
    "hourly_completed_tasks":
        "SELECT t.tenant_id, t.task_key, t.title, t.status, "
        "t.assignee_team, t.device, t.priority, t.created_at, "
        "t.started_at, t.completed_at, t.evidence_link, "
        "t.team_id, tm.name AS canonical_team "
        "FROM tasks t "
        "LEFT JOIN teams tm ON tm.team_key = t.team_id "
        "AND tm.tenant_id = t.tenant_id "
        "WHERE t.status = 'সম্পন্ন' AND t.completed_at IS NOT NULL "
        "AND t.completed_at > now() - interval '6 hours' "
        "ORDER BY t.completed_at DESC LIMIT 5000",
    # Payload trim (2026-12-07): hourly detail list শুধু শেষ 6h
    # (Home card-এর display window); 24h মোট এই aggregate থেকে —
    # আগের 24h detail list-ই payload-এর বড় অংশ ছিল।
    "hourly_totals":
        "SELECT (SELECT count(*) FROM tasks "
        "WHERE created_at > now() - interval '24 hours')::int "
        "AS new24, (SELECT count(*) FROM tasks "
        "WHERE status = 'সম্পন্ন' AND completed_at IS NOT NULL "
        "AND completed_at > now() - interval '24 hours')::int "
        "AS done24",
    # Indexing audit Slice A (2026-12-06): cap-proof aggregate।
    # hourly list detail-এর জন্য (cap 5000, live 1168/24h);
    # সংখ্যার সত্য এই aggregate — tenant+Dhaka-hour bucket।
    "hourly_task_counts":
        "SELECT tenant_id, hour_start, "
        "sum(new_count)::int AS new_count, "
        "sum(done_count)::int AS done_count FROM ("
        "SELECT tenant_id, "
        "date_trunc('hour', created_at AT TIME ZONE 'Asia/Dhaka') "
        "AS hour_start, 1 AS new_count, 0 AS done_count FROM tasks "
        "WHERE created_at > now() - interval '24 hours' "
        "UNION ALL "
        "SELECT tenant_id, "
        "date_trunc('hour', completed_at AT TIME ZONE 'Asia/Dhaka') "
        "AS hour_start, 0 AS new_count, 1 AS done_count FROM tasks "
        "WHERE status = 'সম্পন্ন' AND completed_at IS NOT NULL "
        "AND completed_at > now() - interval '24 hours'"
        ") h GROUP BY tenant_id, hour_start "
        "ORDER BY tenant_id, hour_start",
    # Daily Analytics (Alex 2026-12-06): মাসের work curve —
    # শেষ 31 Dhaka date (আজসহ) tenant প্রতি new/done, hourly
    # aggregate-এরই ধাঁচে cap-proof। Range শর্ত index-বান্ধব
    # superset, Dhaka date শর্ত exact window। RLS tenant
    # context একই পথে; fixed SQL, user input নেই। সংজ্ঞা
    # headline done_today/incoming_today-এর হুবহু (created_at
    # date / সম্পন্ন completed_at date, Dhaka)।
    "daily_task_counts":
        "SELECT tenant_id, day::text AS day, "
        "sum(new_count)::int AS new_count, "
        "sum(done_count)::int AS done_count FROM ("
        "SELECT tenant_id, "
        "(created_at AT TIME ZONE 'Asia/Dhaka')::date AS day, "
        "1 AS new_count, 0 AS done_count FROM tasks "
        "WHERE created_at > now() - interval '31 days' "
        "AND (created_at AT TIME ZONE 'Asia/Dhaka')::date >= "
        "(now() AT TIME ZONE 'Asia/Dhaka')::date - 30 "
        "UNION ALL "
        "SELECT tenant_id, "
        "(completed_at AT TIME ZONE 'Asia/Dhaka')::date AS day, "
        "0 AS new_count, 1 AS done_count FROM tasks "
        "WHERE status = 'সম্পন্ন' AND completed_at IS NOT NULL "
        "AND completed_at > now() - interval '31 days' "
        "AND (completed_at AT TIME ZONE 'Asia/Dhaka')::date >= "
        "(now() AT TIME ZONE 'Asia/Dhaka')::date - 30"
        ") d GROUP BY tenant_id, day "
        "ORDER BY tenant_id, day",
    # Headline count truth এক জায়গায় (indexing audit 2026-12-06):
    # tenant প্রতি total/running/verification/queue(alarm বাদ)/
    # alarm/ready/blocked/parked/done/done-today(Dhaka)/incoming।
    # সংজ্ঞা team_work_stats-এর হুবহু একই — দুই জায়গায় দুই সংখ্যা নয়।
    "headline_counts":
        "SELECT tenant_id, count(*)::int AS total_tasks, "
        "count(*) FILTER (WHERE status = 'চলছে' "
        "AND NOT coalesce(is_recurring, false))::int "
        "AS running_count, "
        "count(*) FILTER (WHERE status = 'verification' "
        "AND NOT coalesce(is_recurring, false))::int "
        "AS verification_count, "
        # Verification age KPI (2026-12-06): oldest/p50/p95 age
        # (সেকেন্ড) — verification না থাকলে NULL (বানানো নয়)।
        # Trigger: queue>10/oldest>15m = ১ replica, >20/>30m = ২
        # (verification_age_check.py, heartbeat check ২৮)।
        "max(extract(epoch FROM (now() - coalesce((SELECT max(e.occurred_at) FROM task_status_events e WHERE e.task_id = tasks.id AND e.tenant_id = tasks.tenant_id AND e.to_status = 'verification'), progress_changed_at, updated_at, created_at)))) "
        "FILTER (WHERE status = 'verification' "
        "AND NOT coalesce(is_recurring, false))::bigint "
        "AS verification_oldest_age_seconds, "
        "(percentile_disc(0.5) WITHIN GROUP (ORDER BY "
        "extract(epoch FROM (now() - coalesce((SELECT max(e.occurred_at) FROM task_status_events e WHERE e.task_id = tasks.id AND e.tenant_id = tasks.tenant_id AND e.to_status = 'verification'), progress_changed_at, updated_at, created_at)))) "
        "FILTER (WHERE status = 'verification' "
        "AND NOT coalesce(is_recurring, false)))::bigint "
        "AS verification_p50_age_seconds, "
        "(percentile_disc(0.95) WITHIN GROUP (ORDER BY "
        "extract(epoch FROM (now() - coalesce((SELECT max(e.occurred_at) FROM task_status_events e WHERE e.task_id = tasks.id AND e.tenant_id = tasks.tenant_id AND e.to_status = 'verification'), progress_changed_at, updated_at, created_at)))) "
        "FILTER (WHERE status = 'verification' "
        "AND NOT coalesce(is_recurring, false)))::bigint "
        "AS verification_p95_age_seconds, "
        "count(*) FILTER (WHERE status IN "
        "('পাওয়া', 'planning', 'অনুমোদন-অপেক্ষা') "
        "AND NOT is_ready "
        "AND coalesce(trigger_type, '') NOT IN "
        "('queue_pressure', 'verdict_record', 'stale') "
        "AND task_key NOT LIKE 'stale-escalation-%' "
        "AND coalesce(source_ref, '') NOT LIKE "
        "'stale-task-guard:%')::int AS queue_tasks, "
        # Queue split (Alex 2026-12-06 03:59): actionable queue =
        # পাওয়া+planning; justified wait = অনুমোদন-অপেক্ষা/
        # blocked/parked। Ready + alarm-class দুটো থেকেই বাদ।
        "count(*) FILTER (WHERE status IN ('পাওয়া', 'planning') "
        "AND NOT is_ready "
        "AND coalesce(trigger_type, '') NOT IN "
        "('queue_pressure', 'verdict_record', 'stale') "
        "AND task_key NOT LIKE 'stale-escalation-%' "
        "AND coalesce(source_ref, '') NOT LIKE "
        "'stale-task-guard:%')::int AS actionable_queue_tasks, "
        "count(*) FILTER (WHERE status IN "
        "('অনুমোদন-অপেক্ষা', 'blocked', 'parked') "
        "AND NOT is_ready "
        "AND coalesce(trigger_type, '') NOT IN "
        "('queue_pressure', 'verdict_record', 'stale') "
        "AND task_key NOT LIKE 'stale-escalation-%' "
        "AND coalesce(source_ref, '') NOT LIKE "
        "'stale-task-guard:%')::int AS justified_wait_tasks, "
        "count(*) FILTER (WHERE status = 'অনুমোদন-অপেক্ষা' "
        "AND NOT is_ready "
        "AND coalesce(trigger_type, '') NOT IN "
        "('queue_pressure', 'verdict_record', 'stale') "
        "AND task_key NOT LIKE 'stale-escalation-%' "
        "AND coalesce(source_ref, '') NOT LIKE "
        "'stale-task-guard:%')::int AS awaiting_count, "
        "count(*) FILTER (WHERE status IN "
        "('পাওয়া', 'planning', 'অনুমোদন-অপেক্ষা') "
        "AND (coalesce(trigger_type, '') IN "
        "('queue_pressure', 'verdict_record', 'stale') "
        "OR task_key LIKE 'stale-escalation-%' "
        "OR coalesce(source_ref, '') LIKE "
        "'stale-task-guard:%'))::int AS alarm_tasks, "
        "count(*) FILTER (WHERE status IN "
        "('পাওয়া', 'planning', 'অনুমোদন-অপেক্ষা') "
        "AND is_ready)::int AS ready_count, "
        # Mentor Ready (idle1026 + idle1054 equivalence): dashboard
        # ready_count (is_ready+Waiting) বনাম Mentor Chain Ready অমিল
        # মেলাতে chain classify()==auto_permitted-এর হুবহু SQL রূপ
        # (MENTOR_READY_FILTER_SQL, উপরে) — held কাজ গোনা হয় না।
        "count(*) FILTER (WHERE " + MENTOR_READY_FILTER_SQL
        + ")::int AS mentor_ready_count, "
        "count(*) FILTER (WHERE status = 'blocked')::int "
        "AS blocked_count, "
        "count(*) FILTER (WHERE status = 'parked')::int "
        "AS parked_count, "
        "count(*) FILTER (WHERE status = 'সম্পন্ন')::int "
        "AS done_count, "
        "count(*) FILTER (WHERE status = 'সম্পন্ন' "
        "AND completed_at IS NOT NULL "
        "AND (completed_at AT TIME ZONE 'Asia/Dhaka')::date = "
        "(now() AT TIME ZONE 'Asia/Dhaka')::date)::int "
        "AS done_today, "
        "count(*) FILTER (WHERE "
        "(created_at AT TIME ZONE 'Asia/Dhaka')::date = "
        "(now() AT TIME ZONE 'Asia/Dhaka')::date)::int "
        "AS incoming_today, "
        # Number truth (Alex 04:32): headline এক aggregate-এ
        # সম্পূর্ণ — mama_open + recurring_active-ও এখানেই,
        # frontend-কে দ্বিতীয় উৎসে যেতে হবে না।
        "count(*) FILTER (WHERE gate IN ('mama', 'mama_then_alex') "
        "AND status IN "
        "('পাওয়া', 'planning', 'অনুমোদন-অপেক্ষা', 'চলছে', "
        "'verification', 'blocked'))::int AS mama_open_count, "
        "count(*) FILTER (WHERE status IN ('চলছে', 'verification') "
        "AND coalesce(is_recurring, false))::int "
        "AS recurring_active_count "
        "FROM tasks GROUP BY tenant_id ORDER BY tenant_id",
    # R1 attention truth (indexing QA recheck 2026-12-06): Needs
    # Action/Board Truth capped 500 payload গুনত — queue alarm,
    # stale, done-evidence সংখ্যা ভুল হতো। Per-team queue সত্য
    # team_work_stats.queue_tasks-এ আগেই আছে; এখানে tenant প্রতি
    # বাকি exact aggregate: stale (progress ঘড়ি 5m+ Alex 03:57;
    # stale_30m_count পুরনো ladder-এর জন্য আলাদা সত্য, touch নয়),
    # unjustified/justified wait (metadata+ভবিষ্যৎ escalation),
    # done evidence, receipt-ছাড়া gate pack। Frontend এই field
    # পড়বে, payload গুনবে না।
    "attention_truth":
        "SELECT tenant_id, "
        "count(*) FILTER (WHERE status IN ('চলছে', 'verification') "
        "AND NOT coalesce(is_recurring, false) "
        "AND coalesce(progress_changed_at, created_at) "
        "< now() - interval '30 minutes')::int AS stale_30m_count, "
        "count(*) FILTER (WHERE status IN ('চলছে', 'verification') "
        "AND NOT coalesce(is_recurring, false) "
        "AND coalesce(progress_changed_at, created_at) "
        "< now() - interval '5 minutes')::int AS stale_5m_count, "
        "count(*) FILTER (WHERE status IN "
        "('অনুমোদন-অপেক্ষা', 'blocked', 'parked') "
        "AND (coalesce(btrim(waiting_on), '') = '' "
        "OR escalation_at IS NULL OR escalation_at <= now()))::int "
        "AS unjustified_wait_count, "
        "count(*) FILTER (WHERE status IN "
        "('অনুমোদন-অপেক্ষা', 'blocked', 'parked') "
        "AND coalesce(btrim(waiting_on), '') <> '' "
        "AND escalation_at > now())::int "
        "AS justified_wait_count, "
        "count(*) FILTER (WHERE status = 'সম্পন্ন')::int "
        "AS done_count, "
        "count(*) FILTER (WHERE status = 'সম্পন্ন' "
        "AND coalesce(btrim(evidence_link), '') <> '')::int "
        "AS done_with_evidence_count, "
        "count(*) FILTER (WHERE gate IN "
        "('mama', 'mama_then_alex', 'alex_tier_c') "
        "AND status = 'অনুমোদন-অপেক্ষা' AND NOT EXISTS "
        "(SELECT 1 FROM receipts r WHERE r.task_id = tasks.id "
        "AND r.tenant_id = tasks.tenant_id))::int "
        "AS receiptless_gate_count "
        "FROM tasks GROUP BY tenant_id ORDER BY tenant_id",
    # R1 stale তালিকা: exact count উপরে, তালিকা সবচেয়ে পুরনো
    # আগে deterministic (progress ঘড়ি, tie task_key), cap 100 —
    # cap ছুঁলে count-এর সঙ্গে মিলিয়ে frontend "showing X of Y"
    # দেখাতে পারবে, নীরব truncation নয়।
    "attention_stale_tasks":
        "SELECT tenant_id, task_key, title, status, assignee_team, "
        "team_id, assignee_agent, gate, progress_pct, "
        "progress_changed_at, created_at FROM tasks "
        "WHERE status IN ('চলছে', 'verification') "
        "AND NOT coalesce(is_recurring, false) "
        "AND coalesce(progress_changed_at, created_at) "
        "< now() - interval '5 minutes' "
        "ORDER BY coalesce(progress_changed_at, created_at), "
        "task_key LIMIT 100",
    # Home Running card work stats (2026-12-06): tasks payload
    # per-tenant 500 cap বলে frontend হিসাব পুরো DB-র সত্য নয় —
    # তাই tenant+team প্রতি read-only aggregate। queue = Waiting/
    # Planning/Awaiting Approval, Ready (is_ready) বাদ; delivered_
    # today = আজকের Asia/Dhaka তারিখে সম্পন্ন; running_count =
    # চলছে, verification_count = verification (Quality Gate
    # condition 2, 2026-12-06 — card-এর Running/Verification সংখ্যা
    # 500-cap payload থেকে নয়, aggregate থেকেই); current = চলছে/
    # verification-এর সবচেয়ে পুরনো (started_at, না থাকলে
    # created_at; tie-তে task_key) task + তার space (project) +
    # current_started_at = ওই coalesce(started_at, created_at)
    # (elapsed দেখানোর ভিত্তি; current না থাকলে NULL)।
    # team_id NULL task হারায় না: canonical_team fallback
    # assignee_team/'Unassigned team' (frontend teamNameOf একই
    # নিয়ম)। Group tenant+canonical_team — frontend bucket-ও
    # নামভিত্তিক, তাই একই নামের NULL-team_id task আলাদা row হয়ে
    # merge-এ হারায় না; team_id = registry-তে মেলা team_id
    # (না থাকলে যেকোনো team_id, সব NULL হলে NULL)।
    # team/list/space join সব tenant-বাঁধা; RLS tenant context
    # _run_queries-এর একই পথে; fixed SQL, user input নেই।
    "team_work_stats":
        "WITH base AS ("
        "SELECT t.tenant_id, t.team_id, "
        "(tm.team_key IS NOT NULL) AS team_resolved, "
        "coalesce(nullif(tm.name, ''), nullif(t.assignee_team, ''), "
        "'Unassigned team') AS canonical_team, "
        "t.task_key, t.title, t.status, t.is_ready, t.list_id, t.is_recurring, "
        "t.gate, "
        # Right overview panel (Alex 2026-12-06 01:29): worker =
        # assignee_agent distinct; scheduled = recurring/recurrence/
        # next_run (scheduled_tasks query-র একই সংজ্ঞা)।
        "t.assignee_agent, t.recurrence, t.next_run_at, "
        # Alarm-class (0059): queue থেকে আলাদা badge count।
        "t.trigger_type, t.source_ref, "
        "t.started_at, t.created_at, t.completed_at, "
        # Verification age KPI (2026-12-06, HR trigger): ঢোকার সময়
        # task_status_events-এর সর্বশেষ to_status='verification';
        # event না থাকলে progress/updated/created fallback —
        # verification_age_check.py-র হুবহু একই সংজ্ঞা।
        # Aggregate-join (idle0854, IDLE0812 measure): correlated
        # subquery সব task row-তে চলত (20.96ms/8524 buffer);
        # একবারের GROUP BY join 6.41ms/504 buffer, equivalence
        # mismatch 0/2367। GROUP BY+JOIN দুটোই tenant_id বাঁধা —
        # tenant বাদ দিলে cross-tenant max মিশবে।
        "coalesce(ev.entered_at, "
        "t.progress_changed_at, t.updated_at, t.created_at) "
        "AS verification_entered_at, t.progress_changed_at, "
        "t.updated_at "
        "FROM tasks t "
        "LEFT JOIN teams tm ON tm.team_key = t.team_id "
        "AND tm.tenant_id = t.tenant_id "
        "LEFT JOIN (SELECT task_id, tenant_id, "
        "max(occurred_at) AS entered_at "
        "FROM task_status_events "
        "WHERE to_status = 'verification' "
        "GROUP BY task_id, tenant_id) ev "
        "ON ev.task_id = t.id AND ev.tenant_id = t.tenant_id"
        "), agg AS ("
        "SELECT tenant_id, "
        "coalesce(max(team_id) FILTER (WHERE team_resolved), "
        "max(team_id)) AS team_id, canonical_team, "
        "count(*)::int AS total_tasks, "
        # Queue = waiting/planning/awaiting, Ready + alarm-class
        # (queue_pressure/verdict_record/stale/stale-escalation-*)
        # বাদ — alarm আলাদা badge, queue threshold ফোলায় না।
        "count(*) FILTER (WHERE status IN "
        "('পাওয়া', 'planning', 'অনুমোদন-অপেক্ষা') "
        "AND NOT is_ready "
        "AND coalesce(trigger_type, '') NOT IN "
        "('queue_pressure', 'verdict_record', 'stale') "
        "AND task_key NOT LIKE 'stale-escalation-%' "
        "AND coalesce(source_ref, '') NOT LIKE "
        "'stale-task-guard:%')::int AS queue_tasks, "
        # Queue split (Alex 2026-12-06 03:59): actionable =
        # পাওয়া+planning; justified wait = অনুমোদন-অপেক্ষা/
        # blocked/parked; Ready + alarm-class বাদ।
        "count(*) FILTER (WHERE status IN ('পাওয়া', 'planning') "
        "AND NOT is_ready "
        "AND coalesce(trigger_type, '') NOT IN "
        "('queue_pressure', 'verdict_record', 'stale') "
        "AND task_key NOT LIKE 'stale-escalation-%' "
        "AND coalesce(source_ref, '') NOT LIKE "
        "'stale-task-guard:%')::int AS actionable_queue_tasks, "
        "count(*) FILTER (WHERE status IN "
        "('অনুমোদন-অপেক্ষা', 'blocked', 'parked') "
        "AND NOT is_ready "
        "AND coalesce(trigger_type, '') NOT IN "
        "('queue_pressure', 'verdict_record', 'stale') "
        "AND task_key NOT LIKE 'stale-escalation-%' "
        "AND coalesce(source_ref, '') NOT LIKE "
        "'stale-task-guard:%')::int AS justified_wait_tasks, "
        "count(*) FILTER (WHERE status = 'অনুমোদন-অপেক্ষা' "
        "AND NOT is_ready "
        "AND coalesce(trigger_type, '') NOT IN "
        "('queue_pressure', 'verdict_record', 'stale') "
        "AND task_key NOT LIKE 'stale-escalation-%' "
        "AND coalesce(source_ref, '') NOT LIKE "
        "'stale-task-guard:%')::int AS awaiting_count, "
        "count(*) FILTER (WHERE status IN "
        "('পাওয়া', 'planning', 'অনুমোদন-অপেক্ষা') "
        "AND (coalesce(trigger_type, '') IN "
        "('queue_pressure', 'verdict_record', 'stale') "
        "OR task_key LIKE 'stale-escalation-%' "
        "OR coalesce(source_ref, '') LIKE "
        "'stale-task-guard:%'))::int AS alarm_tasks, "
        "count(*) FILTER (WHERE status = 'সম্পন্ন' "
        "AND completed_at IS NOT NULL "
        "AND (completed_at AT TIME ZONE 'Asia/Dhaka')::date = "
        "(now() AT TIME ZONE 'Asia/Dhaka')::date)::int "
        "AS delivered_today, "
        "count(*) FILTER (WHERE status = 'চলছে' "
        "AND NOT coalesce(is_recurring, false))::int "
        "AS running_count, "
        "count(*) FILTER (WHERE status = 'verification' "
        "AND NOT coalesce(is_recurring, false))::int "
        "AS verification_count, "
        # Verification age KPI (2026-12-06): team প্রতি oldest/p50/
        # p95 age (সেকেন্ড), verification না থাকলে NULL।
        "max(extract(epoch FROM (now() - verification_entered_at))) "
        "FILTER (WHERE status = 'verification' "
        "AND NOT coalesce(is_recurring, false))::bigint "
        "AS verification_oldest_age_seconds, "
        "(percentile_disc(0.5) WITHIN GROUP (ORDER BY "
        "extract(epoch FROM (now() - verification_entered_at))) "
        "FILTER (WHERE status = 'verification' "
        "AND NOT coalesce(is_recurring, false)))::bigint "
        "AS verification_p50_age_seconds, "
        "(percentile_disc(0.95) WITHIN GROUP (ORDER BY "
        "extract(epoch FROM (now() - verification_entered_at))) "
        "FILTER (WHERE status = 'verification' "
        "AND NOT coalesce(is_recurring, false)))::bigint "
        "AS verification_p95_age_seconds, "
        # Overview panel বাড়তি হিসাব (2026-12-06): blocked/scheduled/
        # আজ incoming, running worker (distinct assignee_agent),
        # আজ delivered-এর work time যোগ + delivery গড় — শুধু
        # started_at থাকলেই, না থাকলে NULL (বানানো নয়)।
        "count(*) FILTER (WHERE status = 'blocked')::int "
        "AS blocked_count, "
        # Count truth (Alex 2026-12-06 02:29): Done Today/Running
        # capped 500 payload থেকে গুনলে সংখ্যা হুট করে কমে —
        # সব headline count এই aggregate থেকেই যাবে।
        "count(*) FILTER (WHERE status = 'সম্পন্ন')::int "
        "AS done_count, "
        "count(*) FILTER (WHERE status = 'parked')::int "
        "AS parked_count, "
        # Org overlay open (indexing audit B বাকি ৩): frontend
        # OPEN_STATUSES হুবহু — done/parked বাদ সব।
        "count(*) FILTER (WHERE status IN "
        "('পাওয়া', 'planning', 'অনুমোদন-অপেক্ষা', 'চলছে', "
        "'verification', 'blocked'))::int AS open_count, "
        "count(*) FILTER (WHERE status IN "
        "('পাওয়া', 'planning', 'অনুমোদন-অপেক্ষা') "
        "AND is_ready)::int AS ready_count, "
        # Mentor Ready (idle1026+idle1054): headline_counts-এর হুবহু
        # একই MENTOR_READY_FILTER_SQL, team-প্রতি — দুই সংখ্যা নয়।
        "count(*) FILTER (WHERE " + MENTOR_READY_FILTER_SQL
        + ")::int AS mentor_ready_count, "
        # Mama সংজ্ঞা একটাই (indexing audit B): mama +
        # mama_then_alex দুটোই Mama gate-এ আটকে — frontend
        # kpis/sidebar/Home/mobile একই সংখ্যা পড়ে।
        "count(*) FILTER (WHERE gate IN ('mama', 'mama_then_alex') "
        "AND status IN "
        "('পাওয়া', 'planning', 'অনুমোদন-অপেক্ষা', 'চলছে', "
        "'verification', 'blocked'))::int AS mama_open_count, "
        "count(*) FILTER (WHERE status <> 'সম্পন্ন' AND "
        "(coalesce(is_recurring, false) OR recurrence IS NOT NULL "
        "OR next_run_at IS NOT NULL))::int AS scheduled_count, "
        "count(*) FILTER (WHERE "
        "(created_at AT TIME ZONE 'Asia/Dhaka')::date = "
        "(now() AT TIME ZONE 'Asia/Dhaka')::date)::int "
        "AS incoming_today, "
        "count(DISTINCT assignee_agent) FILTER (WHERE status IN "
        "('চলছে', 'verification') "
        "AND NOT coalesce(is_recurring, false) "
        "AND nullif(assignee_agent, '') IS NOT NULL)::int "
        "AS workers_running, "
        # Alex 2026-12-06 02:10 "2 workers মানে?": workers শুধু
        # নাম-লেখা assignee_agent গোনে; বেশিরভাগ running কাজে
        # নামই থাকে না (live 55 active-এর 5টায় নাম, distinct 2)।
        # Coverage (কয়টা active কাজে নাম আছে) পাশাপাশি যাবে,
        # যাতে সংখ্যাটা মোট worker বলে ভুল না পড়া যায়।
        "count(*) FILTER (WHERE status IN "
        "('চলছে', 'verification') "
        "AND NOT coalesce(is_recurring, false) "
        "AND nullif(assignee_agent, '') IS NOT NULL)::int "
        "AS active_with_agent, "
        "sum(extract(epoch FROM (completed_at - started_at))) "
        "FILTER (WHERE status = 'সম্পন্ন' AND started_at IS NOT NULL "
        "AND completed_at IS NOT NULL AND completed_at >= started_at "
        "AND (completed_at AT TIME ZONE 'Asia/Dhaka')::date = "
        "(now() AT TIME ZONE 'Asia/Dhaka')::date)::bigint "
        "AS work_seconds_today, "
        "avg(extract(epoch FROM (completed_at - started_at))) "
        "FILTER (WHERE status = 'সম্পন্ন' AND started_at IS NOT NULL "
        "AND completed_at IS NOT NULL AND completed_at >= started_at "
        "AND (completed_at AT TIME ZONE 'Asia/Dhaka')::date = "
        "(now() AT TIME ZONE 'Asia/Dhaka')::date)::bigint "
        "AS avg_delivery_seconds_today, "
        # Indexing QA recheck R1/R9 (2026-12-06): Needs Action queue
        # alarm aggregate queue_tasks দিয়েই উঠবে (capped window নয়);
        # oldest queue বয়সও aggregate। recurring active donut-এর
        # বাদ-পড়া slice (headline running recurring বাদ দেয়)।
        "min(created_at) FILTER (WHERE status IN "
        "('পাওয়া', 'planning', 'অনুমোদন-অপেক্ষা') "
        "AND NOT is_ready "
        "AND coalesce(trigger_type, '') NOT IN "
        "('queue_pressure', 'verdict_record', 'stale') "
        "AND task_key NOT LIKE 'stale-escalation-%' "
        "AND coalesce(source_ref, '') NOT LIKE "
        "'stale-task-guard:%') AS oldest_queue_created_at, "
        "min(created_at) FILTER (WHERE status IN "
        "('পাওয়া', 'planning') "
        "AND NOT is_ready "
        "AND coalesce(trigger_type, '') NOT IN "
        "('queue_pressure', 'verdict_record', 'stale') "
        "AND task_key NOT LIKE 'stale-escalation-%' "
        "AND coalesce(source_ref, '') NOT LIKE "
        "'stale-task-guard:%') "
        "AS oldest_actionable_queue_created_at, "
        "count(*) FILTER (WHERE status IN ('চলছে', 'verification') "
        "AND coalesce(is_recurring, false))::int "
        "AS recurring_active_count "
        "FROM base GROUP BY tenant_id, canonical_team"
        "), current_task AS ("
        "SELECT DISTINCT ON (b.tenant_id, b.canonical_team) "
        "b.tenant_id, b.canonical_team, "
        "b.task_key AS current_task_key, b.title AS current_title, "
        "s.name AS current_project, b.status AS current_status, "
        "coalesce(b.started_at, b.created_at) AS current_started_at "
        "FROM base b "
        "LEFT JOIN lists l ON l.id = b.list_id "
        "AND l.tenant_id = b.tenant_id "
        "LEFT JOIN spaces s ON s.id = l.space_id "
        "AND s.tenant_id = b.tenant_id "
        "WHERE b.status IN ('চলছে', 'verification') "
        "AND NOT coalesce(b.is_recurring, false) "
        "ORDER BY b.tenant_id, b.canonical_team, "
        "coalesce(b.started_at, b.created_at) ASC, b.task_key ASC"
        ") "
        "SELECT a.tenant_id, a.team_id, a.canonical_team, "
        "a.total_tasks, a.queue_tasks, a.alarm_tasks, a.delivered_today, "
        "a.running_count, a.verification_count, "
        "a.verification_oldest_age_seconds, "
        "a.verification_p50_age_seconds, "
        "a.verification_p95_age_seconds, "
        "a.blocked_count, a.done_count, a.parked_count, "
        "a.open_count, a.actionable_queue_tasks, "
        "a.awaiting_count, a.justified_wait_tasks, "
        "a.ready_count, a.mentor_ready_count, a.mama_open_count, "
        "a.scheduled_count, a.incoming_today, "
        "a.workers_running, a.active_with_agent, "
        "a.work_seconds_today, "
        "a.avg_delivery_seconds_today, "
        "a.oldest_queue_created_at, "
        "a.oldest_actionable_queue_created_at, "
        "a.recurring_active_count, "
        "c.current_task_key, c.current_title, c.current_project, "
        "c.current_status, c.current_started_at "
        "FROM agg a "
        "LEFT JOIN current_task c ON c.tenant_id = a.tenant_id "
        "AND c.canonical_team = a.canonical_team "
        "ORDER BY a.tenant_id, a.canonical_team, a.team_id",
    # Mama column breakdown (indexing audit B বাকি ২, 2026-12-06):
    # Mama page-এর column badge/receipt/awaiting/total capped
    # 500 payload থেকে গোনা হতো — tenant প্রতি এক row aggregate।
    # সংজ্ঞা একটাই: gate mama+mama_then_alex (mama_open_count-এর
    # হুবহু); column status ভাগ pageMama-র হুবহু (waiting-এ
    # parkedসহ, তাই waiting+working+delivered+done=total);
    # open = OPEN_STATUSES (parked বাদ, Queue open-এর সংজ্ঞা);
    # with_receipt = receipt আছে এমন task সংখ্যা (row নয়),
    # receipts join tenant-বাঁধা। RLS একই পথে, fixed SQL।
    "mama_breakdown":
        "SELECT t.tenant_id, count(*)::int AS total_count, "
        "count(*) FILTER (WHERE t.status IN ('পাওয়া', 'planning', "
        "'অনুমোদন-অপেক্ষা', 'blocked', 'parked'))::int "
        "AS waiting_count, "
        "count(*) FILTER (WHERE t.status = 'চলছে')::int "
        "AS working_count, "
        "count(*) FILTER (WHERE t.status = 'verification')::int "
        "AS delivered_count, "
        "count(*) FILTER (WHERE t.status = 'সম্পন্ন')::int "
        "AS done_count, "
        "count(*) FILTER (WHERE t.status = 'অনুমোদন-অপেক্ষা')::int "
        "AS awaiting_count, "
        "count(*) FILTER (WHERE t.status IN ('পাওয়া', 'planning', "
        "'অনুমোদন-অপেক্ষা', 'চলছে', 'verification', 'blocked'))::int "
        "AS open_count, "
        "count(*) FILTER (WHERE EXISTS (SELECT 1 FROM receipts r "
        "WHERE r.tenant_id = t.tenant_id "
        "AND r.task_id = t.id))::int AS with_receipt_count "
        "FROM tasks t "
        "WHERE t.gate IN ('mama', 'mama_then_alex') "
        "GROUP BY t.tenant_id ORDER BY t.tenant_id",
    # Indexing QA recheck R1 (2026-12-06): Board Truth সংখ্যা
    # capped 500 window নয় — tenant প্রতি এক row aggregate।
    # stale = isStaleTask হুবহু (progress ঘড়ি 5m+, alarm বাদ);
    # spawn_less = Running অথচ spawn receipt নেই (badge count);
    # receipt-less = boardTruth হুবহু; done evidence সত্য count।
    "board_truth":
        "SELECT tenant_id, "
        "count(*) FILTER (WHERE status IN ('চলছে', 'verification') "
        "AND NOT coalesce(is_recurring, false) "
        "AND coalesce(trigger_type, '') NOT IN "
        "('queue_pressure', 'verdict_record', 'stale') "
        "AND task_key NOT LIKE 'stale-escalation-%' "
        "AND coalesce(source_ref, '') NOT LIKE "
        "'stale-task-guard:%' "
        "AND coalesce(progress_changed_at, updated_at) "
        "<= now() - interval '5 minutes')::int AS stale_count, "
        "count(*) FILTER (WHERE status = 'চলছে' "
        "AND NOT coalesce(is_recurring, false) "
        "AND coalesce(trigger_type, '') NOT IN "
        "('queue_pressure', 'verdict_record', 'stale') "
        "AND task_key NOT LIKE 'stale-escalation-%' "
        "AND coalesce(source_ref, '') NOT LIKE "
        "'stale-task-guard:%' "
        "AND NOT EXISTS (SELECT 1 FROM chain_events c "
        "WHERE c.tenant_id = tasks.tenant_id "
        "AND c.task_id = tasks.id "
        "AND c.event_type = 'handoff' "
        "AND c.note LIKE 'spawn receipt:%'))::int "
        "AS spawn_less_count, "
        "count(*) FILTER (WHERE gate IN "
        "('mama', 'alex_tier_c', 'mama_then_alex') "
        "AND status IN ('অনুমোদন-অপেক্ষা', 'verification') "
        "AND NOT EXISTS (SELECT 1 FROM receipts r "
        "WHERE r.tenant_id = tasks.tenant_id "
        "AND r.task_id = tasks.id))::int AS receipt_less_count, "
        "count(*) FILTER (WHERE status = 'সম্পন্ন')::int "
        "AS done_total, "
        "count(*) FILTER (WHERE status = 'সম্পন্ন' "
        "AND btrim(coalesce(evidence_link, '')) <> '')::int "
        "AS done_evidence "
        "FROM tasks GROUP BY tenant_id ORDER BY tenant_id",
    # R1 detail: Needs Action per-task item window-এর বাইরে
    # থাকলেও উঠবে — শুধু attention-যোগ্য open task (stale/
    # blocked/gate-wait/Mama-SLA/Tier-C-wait), সবচেয়ে পুরনো
    # progress আগে, cap 2000 (সংখ্যার সত্য উপরের aggregate +
    # team_work_stats queue; list detail মাত্র)।
    "attention_tasks":
        "SELECT t.tenant_id, t.task_key, t.title, t.status, "
        "t.assignee_team, t.assignee_agent, t.team_id, "
        "coalesce(nullif(tm.name, ''), nullif(t.assignee_team, ''), "
        "'Unassigned team') AS canonical_team, "
        "t.gate, t.priority, t.progress_pct, t.due_at, "
        "t.created_at, t.updated_at, t.progress_changed_at, "
        "t.trigger_type, t.source_ref, t.is_ready, t.is_recurring, "
        "(SELECT count(*) FROM receipts r "
        "WHERE r.tenant_id = t.tenant_id AND r.task_id = t.id) "
        "AS receipts, "
        "(SELECT count(*) FROM chain_events c "
        "WHERE c.tenant_id = t.tenant_id AND c.task_id = t.id "
        "AND c.event_type = 'handoff' "
        "AND c.note LIKE 'spawn receipt:%') AS spawn_receipts "
        "FROM tasks t "
        "LEFT JOIN teams tm ON tm.team_key = t.team_id "
        "AND tm.tenant_id = t.tenant_id "
        "WHERE t.status IN ('পাওয়া', 'planning', "
        "'অনুমোদন-অপেক্ষা', 'চলছে', 'verification', 'blocked') "
        "AND (t.status = 'blocked' "
        "OR (t.status IN ('চলছে', 'verification') "
        "AND NOT coalesce(t.is_recurring, false) "
        "AND coalesce(t.trigger_type, '') NOT IN "
        "('queue_pressure', 'verdict_record', 'stale') "
        "AND t.task_key NOT LIKE 'stale-escalation-%' "
        "AND coalesce(t.source_ref, '') NOT LIKE "
        "'stale-task-guard:%' "
        "AND coalesce(t.progress_changed_at, t.updated_at) "
        "<= now() - interval '5 minutes') "
        "OR (t.status = 'চলছে' "
        "AND NOT coalesce(t.is_recurring, false) "
        "AND coalesce(t.trigger_type, '') NOT IN "
        "('queue_pressure', 'verdict_record', 'stale') "
        "AND t.task_key NOT LIKE 'stale-escalation-%' "
        "AND coalesce(t.source_ref, '') NOT LIKE "
        "'stale-task-guard:%' "
        "AND NOT EXISTS (SELECT 1 FROM chain_events c "
        "WHERE c.tenant_id = t.tenant_id AND c.task_id = t.id "
        "AND c.event_type = 'handoff' "
        "AND c.note LIKE 'spawn receipt:%')) "
        "OR (t.gate IN ('mama', 'alex_tier_c', 'mama_then_alex') "
        "AND t.status IN ('অনুমোদন-অপেক্ষা', 'verification')) "
        "OR (t.gate IN ('mama', 'mama_then_alex') "
        "AND t.status <> 'parked' "
        "AND coalesce((SELECT max(r.submitted_at) FROM receipts r "
        "WHERE r.tenant_id = t.tenant_id AND r.task_id = t.id), "
        "t.created_at) <= now() - interval '9 hours')) "
        "OR (t.trigger_type = 'dev_mode_comment' "
        "AND t.status IN ('পাওয়া', 'planning')) "
        "ORDER BY coalesce(t.progress_changed_at, t.updated_at) ASC, "
        "t.task_key ASC LIMIT 2000",
    # R5: parked breakdown সত্য — সব parked task-এর হালকা row
    # (reason heuristic frontend-এই, এক সংজ্ঞা) + same-title
    # sibling হিসাব SQL-এ (duplicate নিয়মের pool cap-proof)।
    # A1 (2026-12-06 lag fix): title-count একবার aggregate করে
    # LEFT JOIN — আগের correlated subquery প্রতি parked row-তে
    # পুরো tasks scan করত (~1.35–1.46s)। Semantics হুবহু এক:
    # total = একই tenant-এ একই lower(btrim(title))-এর সব task
    # (নিজেসহ); open = সেগুলোর মধ্যে status parked/সম্পন্ন নয়
    # (নিজে parked বলে aggregate-এ এমনিতেই বাদ)। NULL title-এ
    # join মেলে না → coalesce 0, আগের count-এর মতোই। Tenant
    # isolation: GROUP BY + JOIN দুটোই tenant_id বাঁধা, RLS একই।
    "parked_tasks":
        "SELECT t.tenant_id, t.task_key, t.title, t.status, "
        "t.gate, t.origin, t.description, t.waiting_on, "
        "t.source_ref, t.evidence_link, "
        "t.trigger_reason, "
        "coalesce(tc.same_title_total, 0) AS same_title_total, "
        "coalesce(tc.same_title_open, 0) AS same_title_open "
        "FROM tasks t "
        "LEFT JOIN ("
        "SELECT o.tenant_id, lower(btrim(o.title)) AS title_key, "
        "count(*) AS same_title_total, "
        "count(*) FILTER (WHERE o.status NOT IN "
        "('parked', 'সম্পন্ন')) AS same_title_open "
        "FROM tasks o "
        "GROUP BY o.tenant_id, lower(btrim(o.title))"
        ") tc ON tc.tenant_id = t.tenant_id "
        "AND tc.title_key = lower(btrim(t.title)) "
        "WHERE t.status = 'parked' "
        "ORDER BY t.updated_at DESC, t.task_key ASC LIMIT 2000",
    # Home Scheduled work (Alex 2026-12-06 00:19): recurring/
    # scheduled আলাদা section, Running নয়। Cap-proof আলাদা query;
    # tenant-bound joins, RLS একই পথে, fixed SQL।
    "scheduled_tasks":
        "SELECT t.tenant_id, t.task_key, t.title, t.status, "
        "t.assignee_team, t.team_id, "
        "coalesce(nullif(tm.name, ''), nullif(t.assignee_team, ''), "
        "'Unassigned team') AS canonical_team, "
        "s.name AS project, t.is_recurring, t.recurrence, "
        "t.next_run_at, t.due_at, t.updated_at "
        "FROM tasks t "
        "LEFT JOIN teams tm ON tm.team_key = t.team_id "
        "AND tm.tenant_id = t.tenant_id "
        "LEFT JOIN lists l ON l.id = t.list_id "
        "AND l.tenant_id = t.tenant_id "
        "LEFT JOIN spaces s ON s.id = l.space_id "
        "AND s.tenant_id = t.tenant_id "
        "WHERE t.status <> 'সম্পন্ন' "
        "AND (coalesce(t.is_recurring, false) "
        "OR t.recurrence IS NOT NULL OR t.next_run_at IS NOT NULL) "
        "ORDER BY t.next_run_at ASC NULLS LAST, t.title ASC LIMIT 200",
    "decision_requests":
        "SELECT dr.tenant_id, dr.request_key, t.task_key, dr.project_key, dr.title, "
        "dr.context, dr.options, dr.recommendation, dr.risk_note, dr.tier, "
        "dr.status, dr.requested_by, dr.due_at, dr.deferred_until, "
        "dr.created_at, dr.updated_at FROM decision_requests dr "
        "LEFT JOIN tasks t ON t.id = dr.task_id "
        "ORDER BY (dr.status IN ('pending','deferred')) DESC, "
        "dr.created_at LIMIT 500",
    "decision_responses":
        "SELECT resp.tenant_id, dr.request_key, resp.verdict, resp.note, resp.decided_by, "
        "resp.source, resp.decided_at, resp.acknowledged_at, "
        "resp.acknowledged_by FROM decision_responses resp "
        "JOIN decision_requests dr ON dr.id = resp.request_id "
        "ORDER BY resp.decided_at DESC LIMIT 500",
    "device_metrics":
        "SELECT tenant_id, device_key, label, role, hostname, online, cpu_count, "
        "load1, load5, load15, cpu_pct, mem_total, mem_available, mem_balloon, "
        "disk_total, disk_free, uptime_s, note, checked_at "
        "FROM device_metrics ORDER BY device_key",
    # P0-1 canonical registry + P0-2 mentor gates (migration 0008);
    # frontend পরে ব্যবহার করবে, পুরনো field সব অপরিবর্তিত।
    "teams":
        "SELECT t.tenant_id, t.team_key, t.name, t.kind, t.parent_team_key, "
        "t.is_standing, t.sort_order, "
        "(SELECT count(*) FROM tasks k WHERE k.team_id = t.team_key AND k.tenant_id = t.tenant_id) "
        "AS task_count, "
        "(SELECT count(*) FROM tasks k WHERE k.team_id = t.team_key "
        "AND k.tenant_id = t.tenant_id AND k.status = 'চলছে' "
        "AND NOT coalesce(k.is_recurring, false)) "
        "AS running_count "
        "FROM teams t ORDER BY t.sort_order, t.name LIMIT 200",
    "mentor_gates":
        "SELECT g.tenant_id, g.mentor_id, m.name AS mentor_name, g.project_key, "
        "g.stage, g.gate, g.verdict, g.conditions, g.condition_progress, "
        "g.fidelity_metric, g.fidelity_value, g.fidelity_n, "
        "g.candidate_state, g.spec_state, g.ready_for_test, "
        "g.next_action, g.owner_team_key, tm.name AS owner_team, "
        "g.due_at, g.evidence_ref, g.source_hash, g.updated_by, "
        "g.updated_at FROM mentor_gate_status g "
        "LEFT JOIN mentors m ON m.mentor_id = g.mentor_id "
        "AND m.tenant_id = g.tenant_id "
        "LEFT JOIN teams tm ON tm.team_key = g.owner_team_key "
        "AND tm.tenant_id = g.tenant_id "
        "ORDER BY g.mentor_id, g.updated_at DESC LIMIT 100",
    # Mentor resource ledger (Alex 2026-12-07 transcript live card;
    # board mentor-card-ledger-backend-20261207): hardcoded JS
    # snapshot-এর বদলে DB row — একমাত্র লেখক
    # shared/scripts/mentor_ledger_sync.py (ফাইল গুনে upsert),
    # board_notify trigger-এ SSE refetch। total/target_done NULL =
    # UNKNOWN, frontend % বানায় না। Fixed SQL, user input নেই, RLS
    # tenant context একই পথে। Migration 0102 আগে apply না হলে এই
    # query deploy নয় (fail = পুরো payload 503)।
    "mentor_resource_ledger":
        "SELECT tenant_id, mentor_key, total, transcript_done, "
        "blocked, target_total, target_done, analysis_done, "
        "analysis_total, inventory_state, "
        "inventory_note, caption_accuracy, source, provenance, "
        "counted_at, updated_by, updated_at "
        "FROM mentor_resource_ledger "
        "ORDER BY mentor_key LIMIT 100",
    "chat_threads":
        "SELECT ct.tenant_id, ct.thread_key, ct.name, ct.agent_name, "
        "ct.agent_key, ct.kind, ct.sort_order, "
        "ct.last_read_at, "
        "ap.status AS agent_presence_status, "
        "ap.last_heartbeat_at AS agent_last_heartbeat_at, "
        "coalesce(ap.last_heartbeat_at > now() - interval '90 seconds', false) "
        "AS agent_is_online, "
        "(SELECT count(*) FROM chat_messages cm WHERE cm.thread_id = ct.id "
        "AND cm.direction = 'from_alex' AND cm.status IN ('sent','delivered')) "
        "AS pending_count, "
        "(SELECT count(*) FROM chat_messages cm WHERE cm.thread_id = ct.id "
        "AND cm.direction = 'to_alex' "
        "AND cm.created_at > coalesce(ct.last_read_at, "
        "'-infinity'::timestamptz)) "
        "AS unread_count FROM chat_threads ct "
        "LEFT JOIN agent_presence ap ON ap.tenant_id = ct.tenant_id "
        "AND ap.agent_key = ct.agent_key WHERE ct.active "
        "ORDER BY ct.sort_order, ct.name LIMIT 100",
    "chat_messages":
        # Per-tenant limit (0032): All view-তে এক tenant-এর chat
        # অন্যেরটা বাদ দেবে না।
        "SELECT tenant_id, id, thread_key, agent_name, direction, "
        "body, status, created_at, agent_delivered_at, "
        "agent_read_at, acknowledged_at, acknowledged_by FROM ("
        "SELECT cm.tenant_id, cm.id::text AS id, ct.thread_key, "
        "ct.agent_name, cm.direction, cm.body, cm.status, "
        "cm.created_at, cm.agent_delivered_at, cm.agent_read_at, "
        "cm.acknowledged_at, cm.acknowledged_by, "
        "row_number() OVER (PARTITION BY cm.tenant_id "
        "ORDER BY cm.created_at DESC) AS _rn "
        "FROM chat_messages cm JOIN chat_threads ct "
        "ON ct.id = cm.thread_id AND ct.tenant_id = cm.tenant_id"
        ") _m WHERE _rn <= 300 ORDER BY created_at DESC",
    # Tenant A-to-Z (0032): নিজের project registry (spaces) task
    # countsসহ, presence row, নিজে জড়িত cross-task — RLS-scoped,
    # প্রতি tenant view-তে নিজেরটাই, All view-তে সবার (badgeসহ)।
    # P95 fix (2026-12-06): ~20 correlated subquery (প্রতি space-এ
    # tasks scan + RLS InitPlan বিস্ফোরণ, planning ~62ms, মোট
    # ~120ms) সরিয়ে দুটো aggregate LEFT JOIN — parked_tasks A1-এর
    # একই পথ। Semantics হুবহু: live equivalence adiba/all দুই
    # view-তেই row-for-row identical, 120ms -> 28ms। Duplicate
    # alias (tasks_verification/parked দুবার ছিল) শেষ সংজ্ঞাটাই
    # রাখা — dict-এ আগেও শেষটাই জিতত। Tenant isolation:
    # GROUP BY + JOIN দুটোই tenant_id বাঁধা, RLS একই পথে।
    # Clone mentor classification (Alex 2026-12-06 17:47):
    # Dale/Volman/DaviddTech কাজ strategy-main list-এ dispatch
    # হয় (dispatch list-এ clone mentor list নেই), list-space
    # দিয়ে গুনলে নিজ mentor project ফাঁকা দেখাত। নিয়ম: mentor
    # team (mentor-<slug>-team) কাজ = ওই mentor space-এর কাজ,
    # space থাকলেই; না থাকলে list-space-ই। প্রতিটা task ঠিক
    # এক bucket-এ (LATERAL LIMIT 1, dup space-এও দ্বিগুণ নয়),
    # মোট যোগ অপরিবর্তিত — live যাচাই 4031=4031। Frontend
    # taskProjectSpaceKey হুবহু একই নিয়ম।
    # Mentor-first ordering (febe1905): LIMIT 200 truncation-এ
    # mentor space সুরক্ষিত; consumer space_key দিয়ে filter করে,
    # mentor-দের ভিতরে sort_order অপরিবর্তিত।
    "tenant_projects":
        "SELECT s.tenant_id, s.space_key, s.name, s.description, "
        "s.sort_order, "
        "CASE WHEN s.space_key LIKE 'mentor-%' THEN 'mentor' ELSE 'system' END AS category, "
        "(s.space_key LIKE 'mentor-%') AS is_mentor_project, "
        "coalesce(la.lists_count, 0) AS lists_count, "
        "coalesce(ta.tasks_total, 0) AS tasks_total, "
        "coalesce(ta.tasks_running, 0) AS tasks_running, "
        "coalesce(ta.tasks_verification, 0) AS tasks_verification, "
        "coalesce(ta.tasks_parked, 0) AS tasks_parked, "
        "coalesce(ta.tasks_done, 0) AS tasks_done, "
        "ta.last_task_at, "
        "coalesce(ta.tasks_blocked, 0) AS tasks_blocked, "
        "coalesce(ta.tasks_queue, 0) AS tasks_queue, "
        "coalesce(ta.tasks_alarm, 0) AS tasks_alarm, "
        "coalesce(ta.tasks_open, 0) AS tasks_open, "
        "coalesce(ta.tasks_ready, 0) AS tasks_ready, "
        "coalesce(ta.workers_running, 0) AS workers_running, "
        "coalesce(ta.teams_running, 0) AS teams_running, "
        "coalesce(ta.delivered_today, 0) AS delivered_today, "
        "coalesce(ta.incoming_today, 0) AS incoming_today, "
        "ta.last_instruction_at, "
        "ta.oldest_running_started_at, "
        "coalesce(ta.tasks_stale, 0) AS tasks_stale, "
        "coalesce(ta.tasks_receipt_less, 0) AS tasks_receipt_less, "
        "coalesce(ta.tasks_mama_waiting, 0) AS tasks_mama_waiting "
        "FROM spaces s "
        "LEFT JOIN ( "
        "  SELECT l.tenant_id, l.space_id, count(*) AS lists_count "
        "  FROM lists l GROUP BY l.tenant_id, l.space_id "
        ") la ON la.tenant_id = s.tenant_id AND la.space_id = s.id "
        "LEFT JOIN ( "
        "  SELECT k.tenant_id, coalesce(ms.id, l2.space_id) AS space_id, "
        "    count(*) AS tasks_total, "
        "    count(*) FILTER (WHERE k.status = 'চলছে' AND NOT coalesce(k.is_recurring, false)) AS tasks_running, "
        "    count(*) FILTER (WHERE k.status = 'verification') AS tasks_verification, "
        "    count(*) FILTER (WHERE k.status = 'parked') AS tasks_parked, "
        "    count(*) FILTER (WHERE k.status = 'সম্পন্ন') AS tasks_done, "
        "    max(k.updated_at) AS last_task_at, "
        "    count(*) FILTER (WHERE k.status = 'blocked') AS tasks_blocked, "
        "    count(*) FILTER (WHERE k.status IN ('পাওয়া', 'planning', 'অনুমোদন-অপেক্ষা') AND NOT k.is_ready AND coalesce(k.trigger_type, '') NOT IN ('queue_pressure', 'verdict_record', 'stale') AND k.task_key NOT LIKE 'stale-escalation-%' AND coalesce(k.source_ref, '') NOT LIKE 'stale-task-guard:%') AS tasks_queue, "
        "    count(*) FILTER (WHERE k.status IN ('পাওয়া', 'planning', 'অনুমোদন-অপেক্ষা') AND (coalesce(k.trigger_type, '') IN ('queue_pressure', 'verdict_record', 'stale') OR k.task_key LIKE 'stale-escalation-%' OR coalesce(k.source_ref, '') LIKE 'stale-task-guard:%')) AS tasks_alarm, "
        "    count(*) FILTER (WHERE k.status IN ('পাওয়া', 'planning', 'অনুমোদন-অপেক্ষা', 'চলছে', 'verification', 'blocked')) AS tasks_open, "
        "    count(*) FILTER (WHERE k.status IN ('পাওয়া', 'planning', 'অনুমোদন-অপেক্ষা') AND k.is_ready) AS tasks_ready, "
        "    count(DISTINCT k.assignee_agent) FILTER (WHERE k.status IN ('চলছে', 'verification') AND NOT coalesce(k.is_recurring, false) AND nullif(k.assignee_agent, '') IS NOT NULL) AS workers_running, "
        "    count(DISTINCT coalesce(nullif(tm2.name, ''), nullif(k.assignee_team, ''), 'Unassigned team')) FILTER (WHERE k.status IN ('চলছে', 'verification') AND NOT coalesce(k.is_recurring, false)) AS teams_running, "
        "    count(*) FILTER (WHERE k.status = 'সম্পন্ন' AND k.completed_at IS NOT NULL AND (k.completed_at AT TIME ZONE 'Asia/Dhaka')::date = (now() AT TIME ZONE 'Asia/Dhaka')::date) AS delivered_today, "
        "    count(*) FILTER (WHERE (k.created_at AT TIME ZONE 'Asia/Dhaka')::date = (now() AT TIME ZONE 'Asia/Dhaka')::date) AS incoming_today, "
        "    max(k.created_at) AS last_instruction_at, "
        "    min(coalesce(k.started_at, k.created_at)) FILTER (WHERE k.status IN ('চলছে', 'verification') AND NOT coalesce(k.is_recurring, false)) AS oldest_running_started_at, "
        "    count(*) FILTER (WHERE k.status IN ('চলছে', 'verification') AND coalesce(k.trigger_type, '') NOT IN ('queue_pressure', 'verdict_record', 'stale') AND k.task_key NOT LIKE 'stale-escalation-%' AND coalesce(k.source_ref, '') NOT LIKE 'stale-task-guard:%' AND coalesce(k.progress_changed_at, k.updated_at) <= now() - interval '5 minutes') AS tasks_stale, "
        "    count(*) FILTER (WHERE k.gate <> 'none' AND k.status IN ('অনুমোদন-অপেক্ষা', 'verification') AND NOT EXISTS (SELECT 1 FROM receipts r WHERE r.tenant_id = k.tenant_id AND r.task_id = k.id)) AS tasks_receipt_less, "
        "    count(*) FILTER (WHERE k.gate <> 'none' AND k.status IN ('অনুমোদন-অপেক্ষা', 'verification') AND EXISTS (SELECT 1 FROM receipts r WHERE r.tenant_id = k.tenant_id AND r.task_id = k.id)) AS tasks_mama_waiting "
        "  FROM tasks k "
        "  JOIN lists l2 ON l2.id = k.list_id AND l2.tenant_id = k.tenant_id "
        "  LEFT JOIN teams tm2 ON tm2.team_key = k.team_id AND tm2.tenant_id = k.tenant_id "
        "  LEFT JOIN LATERAL (SELECT ms.id FROM spaces ms "
        "    WHERE ms.tenant_id = k.tenant_id "
        "    AND k.team_id ~ '^mentor-.+-team$' "
        "    AND ms.space_key = regexp_replace(k.team_id, '-team$', '') "
        "    ORDER BY ms.sort_order LIMIT 1) ms ON true "
        "  GROUP BY k.tenant_id, coalesce(ms.id, l2.space_id) "
        ") ta ON ta.tenant_id = s.tenant_id AND ta.space_id = s.id "
        "ORDER BY s.tenant_id, (s.space_key LIKE 'mentor-%') DESC, s.sort_order, s.name "
        "LIMIT 200 ",
    "agent_presence":
        "SELECT ap.tenant_id, ap.agent_key, ap.status, "
        "ap.last_heartbeat_at, ap.updated_at, "
        "coalesce(ap.last_heartbeat_at > now() - interval '90 seconds',"
        " false) AS is_online "
        "FROM agent_presence ap "
        "ORDER BY ap.tenant_id, ap.agent_key LIMIT 100",
    "cross_tasks_own":
        "SELECT id::text AS id, from_tenant, from_agent, to_tenant, "
        "to_agent, title, body, status, created_at, updated_at, "
        "decided_at, decided_by FROM cross_tasks "
        "ORDER BY created_at DESC, id LIMIT 200",
    "attention_actions":
        "SELECT tenant_id, item_id, state, acknowledged_at, acknowledged_by, "
        "snoozed_until, snoozed_by, updated_at FROM attention_actions "
        "ORDER BY updated_at DESC, item_id LIMIT 500",
    "project_milestones":
        "SELECT tenant_id, milestone_key, project_key, title, stage, verdict, "
        "next_action, owner_team_key, due_at, evidence_ref, updated_by, "
        "updated_at FROM project_milestones "
        "ORDER BY updated_at DESC, milestone_key LIMIT 100",
    "mentors":
        "SELECT tenant_id, mentor_id, name, status, channel_url, notes, created_at, "
        "updated_at FROM mentors ORDER BY mentor_id LIMIT 100",
    "strategies":
        "SELECT s.tenant_id, s.strategy_id, s.name, s.current_version, s.status, "
        "m.mentor_id, s.created_at, s.updated_at FROM strategies s "
        "LEFT JOIN mentors m ON m.id = s.mentor_id "
        "AND m.tenant_id = s.tenant_id "
        "ORDER BY s.created_at LIMIT 200",
    "trading_rules":
        "SELECT r.tenant_id, r.rule_id, r.rule_type, r.current_version, r.status, "
        "m.mentor_id, left(r.definition::text, 2000) AS definition_text, "
        "left(r.source_refs::text, 1000) AS source_refs_text, "
        "r.created_at, r.updated_at FROM trading_rules r "
        "LEFT JOIN mentors m ON m.id = r.mentor_id "
        "AND m.tenant_id = r.tenant_id "
        "ORDER BY r.created_at LIMIT 500",
    "engines":
        "SELECT e.tenant_id, e.engine_id, e.strategy_version, e.execution_mode, "
        "e.lifecycle_state, e.development_status, m.mentor_id, "
        "e.created_at, e.updated_at FROM engines e "
        "LEFT JOIN mentors m ON m.id = e.mentor_id "
        "AND m.tenant_id = e.tenant_id "
        "ORDER BY e.created_at LIMIT 200",
    "backtest_runs":
        "SELECT b.tenant_id, b.run_id, b.strategy_version, b.status, b.started_at, "
        "b.finished_at, b.metrics, b.report_ref, b.dataset_version, "
        "m.mentor_id FROM backtest_runs b "
        "LEFT JOIN engines e ON e.id = b.engine_id "
        "AND e.tenant_id = b.tenant_id "
        "LEFT JOIN mentors m ON m.id = e.mentor_id "
        "AND m.tenant_id = e.tenant_id "
        "ORDER BY b.created_at DESC LIMIT 200",
    "journal_recent":
        "SELECT j.tenant_id, j.trade_id::text AS trade_id, j.instrument, j.direction, "
        "j.entry_price, j.exit_price, j.net_pnl, j.gross_pnl, "
        "j.r_multiple, j.entry_time, j.exit_time, j.strategy_id, "
        "j.entry_reason, j.exit_reason, m.mentor_id "
        "FROM journal_trades j "
        "LEFT JOIN engines e ON e.id = j.engine_id "
        "AND e.tenant_id = j.tenant_id "
        "LEFT JOIN mentors m ON m.id = e.mentor_id "
        "AND m.tenant_id = e.tenant_id "
        "ORDER BY j.entry_time DESC NULLS LAST LIMIT 200",
    "journal_agg":
        "SELECT count(*) AS trades, coalesce(sum(net_pnl),0) AS net_pnl, "
        "coalesce(sum(gross_pnl),0) AS gross_pnl, "
        "count(*) FILTER (WHERE net_pnl > 0) AS wins, "
        "count(*) FILTER (WHERE net_pnl < 0) AS losses, "
        "avg(r_multiple) AS avg_r, "
        "coalesce(sum(spread_cost),0) AS spread_cost, "
        "coalesce(sum(commission_cost),0) AS commission_cost, "
        "coalesce(sum(slippage_cost),0) AS slippage_cost "
        "FROM journal_trades",
    "journal_by_mentor":
        "SELECT m.mentor_id, count(*) AS trades, "
        "coalesce(sum(j.net_pnl),0) AS net_pnl, "
        "count(*) FILTER (WHERE j.net_pnl > 0) AS wins "
        "FROM journal_trades j "
        "LEFT JOIN engines e ON e.id = j.engine_id "
        "AND e.tenant_id = j.tenant_id "
        "LEFT JOIN mentors m ON m.id = e.mentor_id "
        "AND m.tenant_id = e.tenant_id "
        "GROUP BY m.mentor_id",
    "journal_periods":
        "SELECT p.period, count(j.*) AS trades, "
        "coalesce(sum(j.net_pnl),0) AS net_pnl, "
        "count(*) FILTER (WHERE j.net_pnl > 0) AS wins, "
        "count(*) FILTER (WHERE j.net_pnl < 0) AS losses, "
        "coalesce(sum(j.r_multiple),0) AS net_r, "
        "avg(j.r_multiple) AS expectancy_r, "
        "coalesce(sum(j.net_pnl) FILTER (WHERE j.net_pnl > 0),0) "
        "AS gross_win, "
        "coalesce(sum(j.net_pnl) FILTER (WHERE j.net_pnl < 0),0) "
        "AS gross_loss "
        "FROM (VALUES ('weekly', 7), ('monthly', 30), "
        "('two_month', 60), ('lifetime', NULL)) AS p(period, days) "
        "LEFT JOIN journal_trades j ON p.days IS NULL "
        "OR j.entry_time >= now() - make_interval(days => p.days) "
        "GROUP BY p.period, p.days ORDER BY p.days NULLS LAST",
    "journal_by_engine":
        "SELECT e.engine_id, count(*) AS trades, "
        "coalesce(sum(j.net_pnl),0) AS net_pnl, "
        "count(*) FILTER (WHERE j.net_pnl > 0) AS wins, "
        "count(*) FILTER (WHERE j.net_pnl < 0) AS losses, "
        "coalesce(sum(j.r_multiple),0) AS net_r, "
        "avg(j.r_multiple) AS expectancy_r, "
        "coalesce(sum(j.net_pnl) FILTER (WHERE j.net_pnl > 0),0) "
        "AS gross_win, "
        "coalesce(sum(j.net_pnl) FILTER (WHERE j.net_pnl < 0),0) "
        "AS gross_loss "
        "FROM journal_trades j "
        "LEFT JOIN engines e ON e.id = j.engine_id "
        "AND e.tenant_id = j.tenant_id "
        "GROUP BY e.engine_id",
    "risk_configs":
        "SELECT rc.tenant_id, rc.risk_pct, rc.kill_switch_threshold, rc.max_drawdown_pct, "
        "rc.max_portfolio_exposure_pct, rc.status, rc.approved_by, "
        "rc.approved_at, e.engine_id FROM risk_configs rc "
        "LEFT JOIN engines e ON e.id = rc.engine_id "
        "AND e.tenant_id = rc.tenant_id "
        "ORDER BY rc.created_at LIMIT 100",
    "approvals":
        "SELECT tenant_id, approval_id, item, scope, status, decided_by, decided_at, "
        "expiry, created_at FROM approvals ORDER BY created_at DESC "
        "LIMIT 200",
    "decisions_register":
        "SELECT tenant_id, decision_id, title, decision, scope, decided_by, "
        "decided_at FROM decisions ORDER BY created_at DESC LIMIT 200",
    "audit_recent":
        "SELECT tenant_id, seq, actor, action, table_name, record_id, acted_at "
        "FROM audit_log ORDER BY seq DESC LIMIT 100",
    "jobs":
        "SELECT tenant_id, job_id, job_name, status, started_at, expected_finish_at, "
        "owner_agent, timeout_reason FROM jobs "
        "ORDER BY created_at DESC LIMIT 200",
    "counts":
        "SELECT (SELECT count(*) FROM signals) AS signals, "
        "(SELECT count(*) FROM order_records) AS orders, "
        "(SELECT count(*) FROM position_records) AS positions, "
        "(SELECT count(*) FROM position_records WHERE status='OPEN') "
        "AS open_positions, "
        "(SELECT count(*) FROM decision_requests "
        " WHERE status IN ('pending','deferred')) AS decisions_pending, "
        "(SELECT count(*) FROM decision_responses "
        " WHERE acknowledged_at IS NULL) AS decisions_unack, "
        "(SELECT count(*) FROM chain_events) AS chain_events_total, "
        "(SELECT count(*) FROM tasks) AS tasks_total, "
        # Indexing QA recheck R6/R10: open blockers + distinct
        # worker মোট aggregate (capped list / team-যোগ নয়)।
        "(SELECT count(*) FROM blockers WHERE status = 'OPEN') "
        "AS open_blockers, "
        "(SELECT count(DISTINCT (tenant_id, assignee_agent)) "
        "FROM tasks WHERE status IN ('চলছে', 'verification') "
        "AND NOT coalesce(is_recurring, false) "
        "AND nullif(assignee_agent, '') IS NOT NULL) "
        "AS workers_running_total",
    # Automation ধাপ ১+২ (0030): pause state + আজকের loop counts +
    # সাম্প্রতিক audit event (কেন তৈরি)। RLS একই পথে, fixed SQL।
    "automation_settings":
        "SELECT tenant_id, paused, paused_by, paused_at, "
        "pause_reason, daily_cap, updated_at "
        "FROM automation_settings ORDER BY tenant_id LIMIT 20",
    "automation_counts":
        "SELECT "
        "(SELECT count(*) FROM tasks WHERE origin='auto' "
        " AND (created_at AT TIME ZONE 'Asia/Dhaka')::date "
        "     = (now() AT TIME ZONE 'Asia/Dhaka')::date) "
        " AS auto_created_today, "
        "(SELECT count(*) FROM tasks WHERE origin='alex_dispatch' "
        " AND (created_at AT TIME ZONE 'Asia/Dhaka')::date "
        "     = (now() AT TIME ZONE 'Asia/Dhaka')::date) "
        " AS alex_dispatched_today, "
        "(SELECT count(*) FROM tasks WHERE origin='auto' "
        " AND status NOT IN ('সম্পন্ন','parked')) AS auto_open, "
        # Verification সংজ্ঞা headline-এর হুবহু: non-recurring।
        "(SELECT count(*) FROM tasks WHERE status='verification' "
        " AND NOT coalesce(is_recurring, false)) "
        " AS in_verification, "
        "(SELECT count(*) FROM decision_requests "
        " WHERE status IN ('pending','deferred')) "
        " AS decisions_pending",
    "automation_events":
        "SELECT tenant_id, event_key, trigger_type, outcome, "
        "task_key, decision_request_key, reason, created_at "
        "FROM automation_events ORDER BY created_at DESC, event_key LIMIT 50",
})

# Route slice (payload trim 2026-12-07): ?slice=<name> দিলে শুধু
# ওই route-এর query চলবে + hub শুধু দরকারি slice-এ। Default
# (slice নেই/full) আগের পুরো payload — parity অপরিবর্তিত।
# React route-গুলো slice ব্যবহার করে; পুরনো UI full-ই নেয়।
DASH_SLICES = {
    "core": ("spaces", "lists", "tasks", "headline_counts",
             "attention_truth", "counts"),
    "home": ("spaces", "lists", "tasks", "headline_counts",
             "attention_truth", "attention_tasks", "hourly_new_tasks",
             "hourly_completed_tasks", "hourly_totals",
             "hourly_task_counts", "daily_task_counts", "mentors",
             "mentor_gates", "mentor_resource_ledger", "teams",
             "counts"),
    "kanban": ("spaces", "lists", "tasks", "teams",
               "headline_counts", "counts"),
    "timeline": ("tasks", "counts"),
    "decisions": ("decision_requests", "decision_responses",
                  "headline_counts", "counts"),
    "chats": ("chat_threads", "chat_messages", "agent_presence",
              "counts"),
    "agents": ("teams", "agent_presence", "tasks", "counts"),
    "projects": ("spaces", "lists", "tasks", "mentors",
                 "mentor_gates", "engines", "teams",
                 "decision_requests", "counts"),
    "devices": ("device_metrics", "tasks", "counts"),
    "finance": ("journal_agg", "journal_recent",
                "journal_by_mentor", "counts"),
    "risk": ("risk_configs", "approvals", "engines", "tasks",
             "counts"),
}
# Hub (cross_tasks/tenant_overview/agent_cards) শুধু এই slice-এ;
# বাকি slice-এ hub query-ই চলে না (CPU + byte দুটোই বাঁচে)।
DASH_HUB_SLICES = frozenset({"home", "agents"})


def _strip_null_rows(payload):
    """Slice payload-এ row-র None field বাদ — wire byte কমে,
    React optional-chaining-এ undefined == অনুপস্থিত। Full
    payload অপরিবর্তিত (পুরনো UI-র null-নির্ভর পথ নিরাপদ)।"""
    for key, val in list(payload.items()):
        if isinstance(val, list):
            payload[key] = [
                {k: v for k, v in row.items() if v is not None}
                if isinstance(row, dict) else row for row in val]
    return payload

# App release manifest (interconnected finalization 2026-12-05):
# একটাই publish জায়গা — /opt/adiba-backend/app/ (app-version.json +
# adiba-command.apk + adiba-command-setup.exe)। Manifest + download
# public: এতে secret নেই, data login ছাড়া মেলে না; Windows shell-এর
# কাছে session cookie সরাসরি নেই বলে public manifest-ই সহজ পথ।
# Publish = ফাইল + app-version.json বদল; Android/Windows client
# নিজে নতুন version জেনে notification/update করবে।
APP_PUBLISH_DIR = "/opt/adiba-backend/app"
_ANDROID_MANIFEST_KEYS = ("version_code", "version_name", "notes", "sha256")
_WINDOWS_MANIFEST_KEYS = ("version", "notes", "sha256")

# Publish ফাইলের sha256 cache: (path, mtime_ns, size) → hex digest।
# Manifest প্রতি request-এ আসে, তাই ফাইল না বদলালে আবার hash নয়।
# Per-path eviction (2026-12-06 checker শর্ত): নতুন hash শুধু একই
# path-এর পুরনো entry মোছে (path-প্রতি সর্বোচ্চ ১টা, bounded) —
# আগের clear() APK ও installer একে অপরকে evict করত বলে দুটো
# ফাইল থাকলে cache কখনোই hit হতো না, প্রতি request-এ দুটোই hash।
_PUBLISH_SHA256_CACHE = {}


def _publish_file_sha256(env_var, default_name):
    """Publish করা ফাইলের আসল sha256, না থাকলে None।

    Download handler-এর একই path নিয়ম (env override, নইলে
    APP_PUBLISH_DIR/default_name) — manifest-এর sha256 যেন ঠিক
    downloadable ফাইলেরই হয়, হাতে লেখা মানের উপর নির্ভর নয়।
    """
    path = os.environ.get(
        env_var, os.path.join(APP_PUBLISH_DIR, default_name))
    try:
        st = os.stat(path)
    except OSError:
        return None
    key = (path, st.st_mtime_ns, st.st_size)
    cached = _PUBLISH_SHA256_CACHE.get(key)
    if cached is not None:
        return cached
    digest = hashlib.sha256()
    try:
        with open(path, "rb") as fh:
            for chunk in iter(lambda: fh.read(1024 * 1024), b""):
                digest.update(chunk)
    except OSError:
        return None
    value = digest.hexdigest()
    for stale in [k for k in _PUBLISH_SHA256_CACHE if k[0] == path]:
        del _PUBLISH_SHA256_CACHE[stale]
    _PUBLISH_SHA256_CACHE[key] = value
    return value


def app_release_manifest():
    """GET /api/v1/app/latest-এর body।

    Default = এখন publish করা version (Android 1.2/code 3,
    Windows 1.1.0); app-version.json (env ADIBA_APP_VERSION_FILE)
    থাকলে merge — nested {"android": {...}, "windows": {...}} আর
    পুরনো flat android field দুটোই চলবে। apk_url/installer_url
    সবসময় canonical endpoint, manifest দিয়ে বদলানো যায় না।
    Top-level field = android (পুরনো client backward-compat)।
    """
    android = {"version_code": 3, "version_name": "1.2",
               "apk_url": "/api/v1/app/apk", "notes": "", "sha256": ""}
    windows = {"version": "1.1.0",
               "installer_url": "/api/v1/app/windows-installer",
               "notes": "", "sha256": ""}
    try:
        with open(os.environ.get(
                "ADIBA_APP_VERSION_FILE",
                os.path.join(APP_PUBLISH_DIR, "app-version.json")),
                encoding="utf-8") as fh:
            published = json.load(fh)
    except (OSError, ValueError):
        published = {}
    if isinstance(published, dict):
        # পুরনো flat format: top-level field মানেই android।
        for key in _ANDROID_MANIFEST_KEYS:
            if key in published:
                android[key] = published[key]
        for section, target, keys in (
                ("android", android, _ANDROID_MANIFEST_KEYS),
                ("windows", windows, _WINDOWS_MANIFEST_KEYS)):
            values = published.get(section)
            if isinstance(values, dict):
                for key in keys:
                    if key in values:
                        target[key] = values[key]
    # sha256 auto-compute (2026-12-06): publish ফাইল থাকলে তার আসল
    # hash-ই manifest-এ যাবে — app-version.json-এ হাতে লেখা sha256
    # ফাঁকা/পুরনো হলেও client fail-closed update বাতিল করবে না, আর
    # ভুল hash দিয়ে ভুল ফাইল pass-ও হবে না। ফাইল না থাকলে published
    # মানই থাকে (download তখন 404, সৎ অবস্থা)।
    apk_sha256 = _publish_file_sha256(
        "ADIBA_APK_PATH", "adiba-command.apk")
    if apk_sha256 is not None:
        android["sha256"] = apk_sha256
    installer_sha256 = _publish_file_sha256(
        "ADIBA_WINDOWS_INSTALLER_PATH", "adiba-command-setup.exe")
    if installer_sha256 is not None:
        windows["sha256"] = installer_sha256
    try:
        android["version_code"] = int(android["version_code"])
    except (TypeError, ValueError):
        android["version_code"] = 3
    for section in (android, windows):
        for key in ("version_name", "version", "notes", "sha256"):
            if key in section and not isinstance(section[key], str):
                section[key] = str(section[key])
    return {"android": android, "windows": windows,
            "version_code": android["version_code"],
            "version_name": android["version_name"],
            "apk_url": android["apk_url"],
            "notes": android["notes"],
            "sha256": android["sha256"]}


_HERE = os.path.dirname(os.path.abspath(__file__))
STATIC_FILES = {
    "/": ("dashboard.html", "text/html; charset=utf-8"),
    "/board": ("dashboard.html", "text/html; charset=utf-8"),
    "/dashboard.css": ("dashboard.css", "text/css; charset=utf-8"),
    "/dashboard-critical.css": ("dashboard-critical.css",
                                "text/css; charset=utf-8"),
    "/dashboard.js": ("dashboard.js",
                      "application/javascript; charset=utf-8"),
    # Virtual Office Phase 1 (2026-12-05): lazy-loaded only on
    # #/office; Three.js r160 vendored locally (MIT, no CDN/CSP).
    "/office.js": ("office.js",
                   "application/javascript; charset=utf-8"),
    "/three.module.min.js": ("three.module.min.js",
                             "application/javascript; charset=utf-8"),
    # Virtual Office Phase 2 (2026-12-05): vendored r160 GLTFLoader
    # + custom Blender CEO-desk glTF; lazy, office page only.
    "/gltf-loader.js": ("gltf-loader.js",
                        "application/javascript; charset=utf-8"),
    "/buffer-geometry-utils.js": ("buffer-geometry-utils.js",
                        "application/javascript; charset=utf-8"),
    "/ceo-cabin-desk.glb": ("ceo-cabin-desk.glb",
                            "model/gltf-binary"),
    "/THREE-LICENSE.txt": ("THREE-LICENSE.txt",
                           "text/plain; charset=utf-8"),
    "/adiba-avatar.webp": ("adiba-avatar.webp", "image/webp"),
    # Mentor Discovery photos (Alex 2026-12-06 02:04): আসল
    # public photo/banner/book-cover, report-এ source।
    "/mentor-trader-dale.webp": ("mentor-trader-dale.webp", "image/webp"),
    "/mentor-daviddtech.webp": ("mentor-daviddtech.webp", "image/webp"),
    "/mentor-kevin-davey.webp": ("mentor-kevin-davey.webp", "image/webp"),
    "/mentor-secret-mindset.webp": ("mentor-secret-mindset.webp", "image/webp"),
    "/mentor-bob-volman.webp": ("mentor-bob-volman.webp", "image/webp"),
    "/mentor-lance-beggs.webp": ("mentor-lance-beggs.webp", "image/webp"),
    "/mentor-smb-capital.webp": ("mentor-smb-capital.webp", "image/webp"),
    "/mentor-brad-goh.webp": ("mentor-brad-goh.webp", "image/webp"),
    "/mentor-smart-risk.webp": ("mentor-smart-risk.webp", "image/webp"),
    "/mentor-tom-hougaard.webp": ("mentor-tom-hougaard.webp", "image/webp"),
    "/mentor-al-brooks.webp": ("mentor-al-brooks.webp", "image/webp"),
    "/mentor-linda-raschke.webp": ("mentor-linda-raschke.webp", "image/webp"),
    "/mentor-trading-rush.webp": ("mentor-trading-rush.webp", "image/webp"),
    "/mentor-andrew-aziz.webp": ("mentor-andrew-aziz.webp", "image/webp"),
    "/mentor-anna-coulling.webp": ("mentor-anna-coulling.webp", "image/webp"),
    # Versioned filename policy (2026-12-06): content বদলালে নতুন
    # -v<N> file, পুরনো overwrite নয় — CDN stale crop recurrence রোধ।
    # পুরনো unversioned এক release rollback-এর জন্য থাকে।
    "/mentor-andrew-aziz-v2.webp": ("mentor-andrew-aziz-v2.webp", "image/webp"),
    "/mentor-anna-coulling-v2.webp": ("mentor-anna-coulling-v2.webp", "image/webp"),
    # Home stage card আসল ছবি (Alex 2026-12-06 23:50): M01-03
    # official channel/site + clone square crop, self-hosted।
    "/mentor-01.webp": ("mentor-01.webp", "image/webp"),
    "/mentor-02.webp": ("mentor-02.webp", "image/webp"),
    "/mentor-03.webp": ("mentor-03.webp", "image/webp"),
    "/mentor-trader-dale-stage.webp": ("mentor-trader-dale-stage.webp", "image/webp"),
    "/mentor-bob-volman-stage.webp": ("mentor-bob-volman-stage.webp", "image/webp"),
    "/mentor-daviddtech-stage.webp": ("mentor-daviddtech-stage.webp", "image/webp"),
    "/mentor-brad-goh-stage.webp": ("mentor-brad-goh-stage.webp", "image/webp"),
    "/mentor-kevin-davey-stage.webp": ("mentor-kevin-davey-stage.webp", "image/webp"),
    "/mentor-jadecap-stage.webp": ("mentor-jadecap-stage.webp", "image/webp"),
    "/mentor-secret-mindset-stage.webp": ("mentor-secret-mindset-stage.webp", "image/webp"),
    # Premium font (2026-12-05): Geist variable self-hosted, OFL 1.1.
    "/Geist-Variable.woff2": ("Geist-Variable.woff2", "font/woff2"),
    "/GeistMono-Variable.woff2": ("GeistMono-Variable.woff2", "font/woff2"),
    "/GEIST-LICENSE.txt": ("GEIST-LICENSE.txt", "text/plain; charset=utf-8"),
    "/manifest.webmanifest": ("manifest.webmanifest",
                              "application/manifest+json; charset=utf-8"),
    "/sw.js": ("sw.js", "application/javascript; charset=utf-8"),
    "/icon-192.png": ("icon-192.png", "image/png"),
    "/icon-512.png": ("icon-512.png", "image/png"),
    "/icon-maskable-512.png": ("icon-maskable-512.png", "image/png"),
    "/apple-touch-icon.png": ("apple-touch-icon.png", "image/png"),
    # Voice call screen (0042): standalone overlay, dashboard.js
    # ছোঁয়া ছাড়াই #/call/<id> + Test call বোতাম।
    "/voice-call.js": ("voice-call.js",
                       "application/javascript; charset=utf-8"),
    "/voice-call.css": ("voice-call.css",
                        "text/css; charset=utf-8"),
    # Adiba live presence animation sample (Alex 2026-12-06 21:40):
    # আলাদা lazy asset, dashboard.js/css ছোঁয়া নয়; remove সহজ।
    "/presence-anim.js": ("presence-anim.js",
                          "application/javascript; charset=utf-8"),
    "/presence-anim.css": ("presence-anim.css",
                           "text/css; charset=utf-8"),
    # Loading polish (Alex 2026-12-06 22:15): boot crossfade +
    # staggered entrance, standalone; dashboard.js ছোঁয়া নয়।
    "/loading-polish.js": ("loading-polish.js",
                           "application/javascript; charset=utf-8"),
    # Code-split (2026-12-06): route data chunk, lazy load shudhu
    # oi route-e (dashboard.js loadRouteChunk, versioned meta URL).
    "/chunk-learning-data.js": ("chunk-learning-data.js",
                                "application/javascript; charset=utf-8"),
    "/chunk-mentor-discovery-data.js": (
        "chunk-mentor-discovery-data.js",
        "application/javascript; charset=utf-8"),
    "/chunk-task-flow.js": ("chunk-task-flow.js",
                            "application/javascript; charset=utf-8"),
    # Exact Adiba avatar assets (Alex 2026-12-06 21:46 follow-up):
    # her own avatar image/videos self-hosted byte-identical
    # (sha256 source-এর সঙ্গে মিল report-এ), substitute নয়।
    # Overlay lazy-load করে, একবারে একটা video।
    "/adiba-presence-poster.webp": ("adiba-presence-poster.webp",
                                    "image/webp"),
    "/adiba-presence-idle.mp4": ("adiba-presence-idle.mp4",
                                 "video/mp4"),
    "/adiba-presence-working.mp4": ("adiba-presence-working.mp4",
                                    "video/mp4"),
    "/adiba-presence-making.mp4": ("adiba-presence-making.mp4",
                                   "video/mp4"),
    "/adiba-presence-milestone.mp4": ("adiba-presence-milestone.mp4",
                                      "video/mp4"),
}

# Perf Phase 4 (2026-12-07): React stack behind ?ui=v2 feature flag.
# Default UI unchanged: / and /board serve dashboard.html unless the
# request carries ui=v2; built assets live in web/dist (committed,
# synced by verify_deploy) and are served under /web-v2/. Shell only,
# no data — same public class as dashboard.html; data APIs stay auth.
WEB_V2_DIST = os.path.join(os.path.dirname(_HERE), "web", "dist")
_WEB_V2_TYPES = {".html": "text/html; charset=utf-8",
                 ".js": "application/javascript; charset=utf-8",
                 ".css": "text/css; charset=utf-8",
                 ".json": "application/json; charset=utf-8",
                 ".svg": "image/svg+xml", ".png": "image/png",
                 ".webp": "image/webp", ".ico": "image/x-icon",
                 ".woff2": "font/woff2"}


def web_v2_file(rel):
    """(abspath, ctype, cache) for a /web-v2/<rel> asset or None.

    Traversal-safe: resolved path must stay inside web/dist; unknown
    extensions and missing files return None (404, never a listing).
    Hashed build assets are immutable; index.html always revalidates.
    """
    rel = (rel or "").strip("/")
    if not rel:
        rel = "index.html"
    ext = os.path.splitext(rel)[1].lower()
    ctype = _WEB_V2_TYPES.get(ext)
    if ctype is None:
        return None
    root = os.path.realpath(WEB_V2_DIST)
    full = os.path.realpath(os.path.join(root, rel))
    if full != root and not full.startswith(root + os.sep):
        return None
    if not os.path.isfile(full):
        return None
    cache = ("public, max-age=0, must-revalidate" if rel == "index.html"
             else "public, max-age=31536000, immutable")
    return full, ctype, cache


_web_v2_cache = {}  # full path -> ((mtime_ns, size), raw, gzip|None, br|None)
_web_v2_cache_lock = threading.Lock()


def _web_v2_entry(full):
    """(raw, gzip|None, br|None) — mtime/size বদলালে আবার compress;
    প্রতি request-এ disk read + compression নয়। 512B-এর ছোট বা
    compression-এ না কমা ফাইলে variant None (raw-ই যায়)।"""
    try:
        st = os.stat(full)
    except OSError:
        return None
    key = (st.st_mtime_ns, st.st_size)
    with _web_v2_cache_lock:
        hit = _web_v2_cache.get(full)
    if hit is not None and hit[0] == key:
        return hit[1:]
    try:
        with open(full, "rb") as fh:
            raw = fh.read()
    except OSError:
        return None
    gz = br = None
    if len(raw) >= 512:
        cand = gzip.compress(raw, compresslevel=9, mtime=0)
        gz = cand if len(cand) < len(raw) else None
        if _brotli is not None:
            try:
                cand = _brotli.compress(raw, quality=11)
                br = cand if len(cand) < len(raw) else None
            except Exception:
                br = None
    with _web_v2_cache_lock:
        _web_v2_cache[full] = (key, raw, gz, br)
    return raw, gz, br


# Adiba live presence sample (Alex 2026-12-06 21:40): call state
# in-memory only, DB migration নয় — restart-এ silent (fail-silent,
# নিরাপদ)। Agent প্রতি call turn-এ POST on_call refresh করে; TTL
# 120s পেরোলে auto-silent (call-end event platform দেয় না — সৎ
# সীমা, planning teams/frontend/ADIBA-LIVE-PRESENCE-ANIMATION-
# SAMPLE-PLANNING-2026-12-06.md)।
PRESENCE_CALL_TTL = 120
_presence_call = {"state": "off", "updated_at": 0.0, "source": None}
_presence_lock = threading.Lock()


def presence_call_set(state, source, now=None):
    """state 'on_call'|'off' বসাও; অজানা হলে None (handler 400)।"""
    if state not in ("on_call", "off"):
        return None
    now = time.time() if now is None else now
    with _presence_lock:
        _presence_call.update(
            state=state, updated_at=now,
            source=((source or "")[:40] or None))
    return presence_call_snapshot(now)


def presence_call_snapshot(now=None):
    """TTL পেরোলে on_call False — auto-silent-এর একমাত্র সত্য।"""
    now = time.time() if now is None else now
    with _presence_lock:
        state = _presence_call["state"]
        updated = _presence_call["updated_at"]
        source = _presence_call["source"]
    age = max(0.0, now - updated) if updated else None
    on_call = state == "on_call" and age is not None \
        and age <= PRESENCE_CALL_TTL
    return {"on_call": on_call,
            "state": "on_call" if on_call else "off",
            "source": source if on_call else None,
            "ttl_seconds": PRESENCE_CALL_TTL,
            "age_seconds": round(age, 1) if age is not None else None,
            "expires_in_seconds": round(PRESENCE_CALL_TTL - age, 1)
            if on_call else 0}

# Perf (2026-12-05): static asset in-memory cache + gzip + ETag।
# HTML সবসময় revalidate (নতুন deploy সঙ্গে সঙ্গে), js/css/webp অল্প
# max-age + stale-while-revalidate — repeat load browser/CF cache থেকে,
# মেয়াদ শেষে ETag 304 (body নেই)। Auth JSON কখনো cache নয় (no-store)।
STATIC_CACHE_CONTROL = {
    "dashboard.html": "public, max-age=0, must-revalidate",
    "dashboard.js": "public, max-age=30, stale-while-revalidate=120",
    "dashboard.css": "public, max-age=30, stale-while-revalidate=120",
    "dashboard-critical.css":
        "public, max-age=30, stale-while-revalidate=120",
    "office.js": "public, max-age=30, stale-while-revalidate=120",
    # Code-split chunk: unversioned short cache, versioned (?v=hash)
    # URL immutable (niche _VERSIONED_ASSETS) — office.js dhancha.
    "chunk-learning-data.js":
        "public, max-age=30, stale-while-revalidate=120",
    "chunk-mentor-discovery-data.js":
        "public, max-age=30, stale-while-revalidate=120",
    "chunk-task-flow.js":
        "public, max-age=30, stale-while-revalidate=120",
    # Content-stable vendor file; office.js imports it with
    # ?v=<version> so an upgrade busts this long cache.
    "three.module.min.js":
        "public, max-age=604800, stale-while-revalidate=2592000",
    "gltf-loader.js":
        "public, max-age=604800, stale-while-revalidate=2592000",
    "buffer-geometry-utils.js":
        "public, max-age=604800, stale-while-revalidate=2592000",
    # Versioned URL (?v=<date>) busts this long cache on re-export.
    "ceo-cabin-desk.glb":
        "public, max-age=604800, stale-while-revalidate=2592000",
    "THREE-LICENSE.txt": "public, max-age=604800",
    "Geist-Variable.woff2": "public, max-age=604800, immutable",
    "GeistMono-Variable.woff2": "public, max-age=604800, immutable",
    "GEIST-LICENSE.txt": "public, max-age=604800",
    "adiba-avatar.webp": "public, max-age=86400, stale-while-revalidate=604800",
    "mentor-trader-dale.webp": "public, max-age=86400, stale-while-revalidate=604800",
    "mentor-daviddtech.webp": "public, max-age=86400, stale-while-revalidate=604800",
    "mentor-kevin-davey.webp": "public, max-age=86400, stale-while-revalidate=604800",
    "mentor-secret-mindset.webp": "public, max-age=86400, stale-while-revalidate=604800",
    "mentor-bob-volman.webp": "public, max-age=86400, stale-while-revalidate=604800",
    "mentor-lance-beggs.webp": "public, max-age=86400, stale-while-revalidate=604800",
    "mentor-smb-capital.webp": "public, max-age=86400, stale-while-revalidate=604800",
    "mentor-brad-goh.webp": "public, max-age=86400, stale-while-revalidate=604800",
    "mentor-smart-risk.webp": "public, max-age=86400, stale-while-revalidate=604800",
    "mentor-tom-hougaard.webp": "public, max-age=86400, stale-while-revalidate=604800",
    "mentor-al-brooks.webp": "public, max-age=86400, stale-while-revalidate=604800",
    "mentor-linda-raschke.webp": "public, max-age=86400, stale-while-revalidate=604800",
    "mentor-trading-rush.webp": "public, max-age=86400, stale-while-revalidate=604800",
    "mentor-andrew-aziz.webp": "public, max-age=86400, stale-while-revalidate=604800",
    "mentor-anna-coulling.webp": "public, max-age=86400, stale-while-revalidate=604800",
    "mentor-andrew-aziz-v2.webp": "public, max-age=604800, immutable",
    "mentor-anna-coulling-v2.webp": "public, max-age=604800, immutable",
    "mentor-01.webp": "public, max-age=86400, stale-while-revalidate=604800",
    "mentor-02.webp": "public, max-age=86400, stale-while-revalidate=604800",
    "mentor-03.webp": "public, max-age=86400, stale-while-revalidate=604800",
    "mentor-trader-dale-stage.webp": "public, max-age=86400, stale-while-revalidate=604800",
    "mentor-bob-volman-stage.webp": "public, max-age=86400, stale-while-revalidate=604800",
    "mentor-daviddtech-stage.webp": "public, max-age=86400, stale-while-revalidate=604800",
    "mentor-brad-goh-stage.webp": "public, max-age=86400, stale-while-revalidate=604800",
    "mentor-kevin-davey-stage.webp": "public, max-age=86400, stale-while-revalidate=604800",
    "mentor-jadecap-stage.webp": "public, max-age=86400, stale-while-revalidate=604800",
    "mentor-secret-mindset-stage.webp": "public, max-age=86400, stale-while-revalidate=604800",
    # PWA: SW + manifest always revalidate so updates land immediately;
    # icons are content-stable, cache long.
    "sw.js": "public, max-age=0, must-revalidate",
    "manifest.webmanifest": "public, max-age=0, must-revalidate",
    "icon-192.png": "public, max-age=604800, stale-while-revalidate=2592000",
    "icon-512.png": "public, max-age=604800, stale-while-revalidate=2592000",
    "icon-maskable-512.png":
        "public, max-age=604800, stale-while-revalidate=2592000",
    "apple-touch-icon.png":
        "public, max-age=604800, stale-while-revalidate=2592000",
    # Exact avatar presence media: content-stable, long cache যাতে
    # repeat dashboard load-এ video আবার download না হয়।
    "adiba-presence-poster.webp":
        "public, max-age=604800, stale-while-revalidate=2592000",
    "adiba-presence-idle.mp4":
        "public, max-age=604800, stale-while-revalidate=2592000",
    "adiba-presence-working.mp4":
        "public, max-age=604800, stale-while-revalidate=2592000",
    "adiba-presence-making.mp4":
        "public, max-age=604800, stale-while-revalidate=2592000",
    "adiba-presence-milestone.mp4":
        "public, max-age=604800, stale-while-revalidate=2592000",
}
_COMPRESSIBLE = ("text/", "application/javascript", "application/json")
# Binary media compress করে লাভ নেই (serve-ও হয় না, _COMPRESSIBLE
# check) — আগে mp4/webp/png/font-এরও gz+br বানাত, প্রথম video
# request-এ অকারণ CPU/delay। Extension দেখে skip।
_BINARY_EXTS = (".mp4", ".webm", ".webp", ".png", ".jpg", ".jpeg",
                ".gif", ".woff2", ".glb", ".ico")
_static_cache = {}
_static_lock = threading.Lock()
_static_build_locks = {}


_MIN_GUARDED = ("dashboard.js", "dashboard.css", "dashboard-critical.css")


def _static_entry(fname):
    """(body, gzip_body|None, etag, brotli_body|None) — mtime/size বদলালেই
    refresh। Brotli (2026-12-05 latency): একবার compress করে cache, প্রতি
    request-এ নয়। Per-file build lock: prewarm thread ও প্রথম request
    একই ফাইল দুইবার compress করত (cold js 8.18s মাপা) — এখন একজন
    বানায়, বাকিরা cache-এর জন্য অপেক্ষা করে। Quality 9 (11 নয়):
    VPS মাপে js 1.65s->0.14s, size +8%; cached asset-এ এই tradeoff
    cold latency-র পক্ষে।"""
    path = os.path.join(_HERE, fname)
    st = os.stat(path)
    key = (st.st_mtime_ns, st.st_size)
    if fname in _MIN_GUARDED:
        # O12: deploy-time min rebuild changes only the manifest/min
        # files; manifest stat in the key lets a no-restart static
        # deploy pick up the fresh min (or drop a stale one).
        try:
            mst = os.stat(os.path.join(_HERE, "static-manifest.json"))
            key = key + (mst.st_mtime_ns, mst.st_size)
        except OSError:
            pass
    with _static_lock:
        hit = _static_cache.get(fname)
        if hit and hit[0] == key:
            return hit[1], hit[2], hit[3], hit[4]
        build_lock = _static_build_locks.setdefault(fname, threading.Lock())
    with build_lock:
        with _static_lock:
            hit = _static_cache.get(fname)
            if hit and hit[0] == key:
                return hit[1], hit[2], hit[3], hit[4]
        with open(path, "rb") as fh:
            body = fh.read()
        # Phase 5 bundle: serve esbuild-minified variant only when
        # static-manifest.json source hash matches current source —
        # stale min can never ship; mismatch/missing -> source body.
        if fname in _MIN_GUARDED:
            try:
                with open(os.path.join(_HERE, "static-manifest.json"),
                          encoding="utf-8") as fh:
                    _man = json.load(fh).get(fname) or {}
                if (_man.get("source_sha256")
                        == hashlib.sha256(body).hexdigest()):
                    with open(os.path.join(_HERE, _man["min_file"]),
                              "rb") as fh:
                        _min = fh.read()
                    if (hashlib.sha256(_min).hexdigest()
                            == _man.get("min_sha256")):
                        body = _min
            except (OSError, ValueError, KeyError):
                pass
        etag = '"' + hashlib.sha256(body).hexdigest()[:32] + '"'
        # Parallel compress (superfast realtime 2026-12-06):
        # আগে gz9+br9 serial চলত — dashboard.js (747KB) cold
        # origin-এ 742ms মাপা। দুটো variant thread-এ একসঙ্গে;
        # cold ≈ ধীরটার সময়, যোগফল নয়। ফল byte-identical।
        gz = br = None
        if len(body) >= 512 and not fname.endswith(_BINARY_EXTS):
            def _gz():
                nonlocal gz
                cand = gzip.compress(body, compresslevel=9, mtime=0)
                gz = cand if len(cand) < len(body) else None

            def _br():
                nonlocal br
                if _brotli is None:
                    return
                try:
                    cand = _brotli.compress(body, quality=9)
                    if len(cand) < len(body):
                        br = cand
                except Exception:
                    br = None
            workers = [threading.Thread(target=fn)
                       for fn in (_gz, _br)]
            for w in workers:
                w.start()
            for w in workers:
                w.join()
        with _static_lock:
            _static_cache[fname] = (key, body, gz, etag, br)
        return body, gz, etag, br


# Versioned asset URL (2026-12-05): Cloudflare Browser Cache TTL override
# (max-age=14400) browser-কে পুরনো js/css ধরে রাখতে বাধ্য করত। HTML
# serve-এর সময় asset URL-এ content-hash (?v=<sha12>) বসে; HTML নিজে
# max-age=0 revalidate হয় বলে নতুন deploy-এ browser নতুন URL পায়,
# পুরনো cache অপ্রাসঙ্গিক। Versioned URL immutable cache পায়।
_VERSIONED_ASSETS = ("dashboard.js", "dashboard.css",
                     "dashboard-critical.css", "adiba-avatar.webp",
                     "voice-call.js", "voice-call.css", "office.js",
                     "presence-anim.js", "presence-anim.css",
                     "chunk-learning-data.js",
                     "chunk-mentor-discovery-data.js",
                     "chunk-task-flow.js",
                     "loading-polish.js", "icon-192.png",
                     "icon-512.png", "icon-maskable-512.png",
                     "apple-touch-icon.png")


_version_cache = {}


def _asset_version(fname):
    """Content-hash version (?v=<sha12>) — hash-only, compression নয়।

    আগে _static_entry() ডাকত, ফলে deploy/restart-এর পর প্রথম root
    request-এ dashboard.js+css-এর brotli-11 compression synchronously
    চলত (~5s cold hit, 2026-12-05 root-cause report)। Version-এর জন্য
    শুধু sha256 লাগে; mtime/size বদলালেই re-hash, নইলে cache।
    মান আগের মতোই: etag sha256[:32]-এর প্রথম 12 char।"""
    path = os.path.join(_HERE, fname)
    try:
        st = os.stat(path)
    except OSError:
        return None
    key = (st.st_mtime_ns, st.st_size)
    with _static_lock:
        hit = _version_cache.get(fname)
        if hit and hit[0] == key:
            return hit[1]
    try:
        with open(path, "rb") as fh:
            version = hashlib.sha256(fh.read()).hexdigest()[:12]
    except OSError:
        return None
    with _static_lock:
        _version_cache[fname] = (key, version)
        fresh = _static_cache.get(fname)
        stale = not fresh or fresh[0] != key
    if stale:
        # File বদলেছে (static deploy, restart ছাড়া): HTML
        # request-এর সময়ই background-এ compress শুরু — asset
        # request আসতে আসতে cache গরম, visitor cold খায় না।
        # Per-file build lock dedup করে (একটাই build)।
        threading.Thread(target=_static_entry, args=(fname,),
                         daemon=True).start()
    return version


def _prewarm_static():
    """Startup-এ background-এ static cache গরম করা (daemon thread)।

    Root এখন hash-only বলে cold-এও দ্রুত, কিন্তু প্রথম dashboard.js/css
    request-এ brotli-11 compression যেন visitor না খায় — তাই versioned
    asset + html আগেই compress করে cache। ব্যর্থ হলে নীরব (request
    path আগের মতোই নিজে cache ভরবে)।"""
    for fname in _VERSIONED_ASSETS + ("dashboard.html",):
        try:
            _static_entry(fname)
            _asset_version(fname)
        except Exception:
            pass


def _versioned_html(body):
    """dashboard.html-এর asset URL-এ ?v=<hash> বসিয়ে (body, etag)।"""
    text = body.decode("utf-8")
    for fname in _VERSIONED_ASSETS:
        version = _asset_version(fname)
        if version:
            text = text.replace('"/%s"' % fname,
                                '"/%s?v=%s"' % (fname, version))
    out = text.encode("utf-8")
    return out, '"' + hashlib.sha256(out).hexdigest()[:32] + '"'


_versioned_html_cache = {"key": None, "value": None}


def _versioned_html_entry(body):
    """(body, gzip|None, etag, brotli|None) — HTML content +
    asset version set বদলালেই refresh, নইলে cache থেকেই।"""
    key = (hashlib.sha256(body).hexdigest(),
           tuple(_asset_version(f) for f in _VERSIONED_ASSETS))
    with _static_lock:
        if _versioned_html_cache["key"] == key:
            return _versioned_html_cache["value"]
    out, etag = _versioned_html(body)
    gz = gzip.compress(out, compresslevel=9, mtime=0) \
        if len(out) >= 512 else None
    if gz is not None and len(gz) >= len(out):
        gz = None
    br = None
    if _brotli is not None and len(out) >= 512:
        try:
            cand = _brotli.compress(out, quality=11)
            if len(cand) < len(out):
                br = cand
        except Exception:
            br = None
    value = (out, gz, etag, br)
    with _static_lock:
        _versioned_html_cache.update(key=key, value=value)
    return value


def _versioned_manifest(body):
    """manifest.webmanifest-এর icon/shortcut src-এ ?v=<hash> (body, etag)।

    FEBE0605: manifest plain src দিত বলে browser plain icon URL
    fetch করত (max-age=604800, immutable নয়), অথচ
    _VERSIONED_ASSETS-এ icon থাকায় hash-versioned URL immutable
    পায়। HTML-এর _versioned_html-এর মতোই serve-এর সময়
    _asset_version hash বসে; hardcoded hash নয়, icon বদলালে
    hash নিজে বদলায়। ETag rewritten body থেকে — icon বদলালে
    manifest revalidation-এ 304 stale নয়। Already-versioned src
    ('"/icon-192.png?v=..."') match করে না, double version হয় না।
    """
    text = body.decode("utf-8")
    for fname in _VERSIONED_ASSETS:
        if not fname.endswith(".png"):
            continue
        version = _asset_version(fname)
        if version:
            text = text.replace('"/%s"' % fname,
                                '"/%s?v=%s"' % (fname, version))
    out = text.encode("utf-8")
    return out, '"' + hashlib.sha256(out).hexdigest()[:32] + '"'


def host_metrics():
    """নতুন VPS-এর নিজের live মাপ (app যেখানে চলে)। ব্যর্থ হলে None।"""
    out = {"hostname": os.uname().nodename}
    try:
        out["loadavg"] = [round(x, 2) for x in os.getloadavg()]
    except OSError:
        out["loadavg"] = None
    try:
        mem = {}
        with open("/proc/meminfo", encoding="utf-8") as fh:
            for line in fh:
                parts = line.split()
                if parts and parts[0] in ("MemTotal:", "MemAvailable:"):
                    mem[parts[0][:-1]] = int(parts[1]) * 1024
        out["mem_total"] = mem.get("MemTotal")
        out["mem_available"] = mem.get("MemAvailable")
    except (OSError, ValueError, IndexError):
        out["mem_total"] = out["mem_available"] = None
    try:
        st = os.statvfs("/")
        out["disk_total"] = st.f_blocks * st.f_frsize
        out["disk_free"] = st.f_bavail * st.f_frsize
    except OSError:
        out["disk_total"] = out["disk_free"] = None
    try:
        with open("/proc/uptime", encoding="utf-8") as fh:
            out["uptime_s"] = int(float(fh.read().split()[0]))
    except (OSError, ValueError, IndexError):
        out["uptime_s"] = None
    return out


def _view_context(principal, view):
    """(tenant_ctx, owner_view) — ধাপ ৪ owner-kind gate-এর DB রূপ।
    Owner session + view অন্য tenant/'all' হলেই owner_view on;
    agent principal-এ view যা-ই আসুক নিজের tenant, owner_view off
    (Handler আগেই 403 দেয়, এটা defense-in-depth)।"""
    principal = principal or OWNER_PRINCIPAL
    if principal["kind"] == "owner" and view and view != API_TENANT:
        return view, True
    return principal["tenant"], False


def _brain_view_context(principal, view):
    """(tenant, owner) — avatar switcher-এর Brain scope।
    Owner + view slug = ঠিক সেই agent-এর brain (owner=False,
    tenant-scope); owner + 'all'/param-ছাড়া = সব tenant (আগের
    owner API আচরণ অপরিবর্তিত; dashboard সবসময় explicit
    ?tenant= পাঠায়); agent principal সবসময় নিজের tenant
    (Handler আগেই অন্য view-তে 403 দেয়)।"""
    principal = principal or OWNER_PRINCIPAL
    if principal["kind"] == "owner":
        if view in (None, "all"):
            return principal["tenant"], True
        return view, False
    return principal["tenant"], False


def fetch_tenants():
    """Owner toggle-এর tenant তালিকা (registry)। Owner context-এই
    ডাকা হয় (Handler gate); অন্য কারো জন্য নয়।"""
    conn = db_connect()
    if conn is None:
        return None
    try:
        cur = conn.cursor()
        cur.execute("SET LOCAL statement_timeout = '3s'")
        _set_tenant_context(cur, "all", "Alex", owner_view=True)
        cur.execute(
            "SELECT slug, display_name, kind, status FROM tenants "
            "WHERE status <> 'deleted' "
            "ORDER BY created_at, slug LIMIT 100")
        rows = [dict(zip(("slug", "display_name", "kind", "status"), r))
                for r in cur.fetchall()]
        cur.close()
        return rows
    except Exception as exc:
        sys.stderr.write(f"fetch_tenants ব্যর্থ: {type(exc).__name__}\n")
        return None
    finally:
        try:
            _close_db(conn)
        except Exception:
            pass


# All-agents hub (owner-only, read-only): cross_tasks সাম্প্রতিক তালিকা +
# প্রতি tenant overview counts। দুটোই owner_view='all' context-এ চলে
# (0015/0016 scoped owner policy; write policy বন্ধ), তাই view যাই হোক
# Alex পুরো hub দেখেন — tenants তালিকার মতোই। Agent principal-এর জন্য
# এই query চলেই না (_attach_hub_payload খালি list দেয়)।
HUB_CROSS_TASKS_SQL = (
    "SELECT id::text AS id, from_tenant, from_agent, to_tenant, "
    "to_agent, title, body, status, created_at, updated_at, "
    "decided_at, decided_by FROM cross_tasks "
    "ORDER BY created_at DESC LIMIT 200")
# SLA pending বয়সের নির্ভুল উৎস (2026-12-05 accuracy fix): উপরের
# LIMIT 200 payload থেকে সবচেয়ে পুরনো pending বাদ পড়তে পারত, তাই
# বয়স কম দেখাত। এই aggregate পুরো cross_tasks-এর ওপর প্রতি
# to_tenant-এ min(created_at) + live pending count দেয় — কোনো
# LIMIT নেই (group সংখ্যা tenant সংখ্যায় বাঁধা)। RLS: শুধু
# fetch_hub_payload-এর owner_view='all' read-only context-এ চলে,
# HUB_CROSS_TASKS_SQL-এর একই policy; agent principal-এ এই query
# চলেই না (_attach_hub_payload খালি hub দেয়)। Parameter নেই,
# তাই injection পথও নেই।
HUB_OLDEST_PENDING_SQL = (
    "SELECT to_tenant AS tenant_id, "
    "count(*)::int AS cross_in_pending_live, "
    "min(created_at) AS oldest_pending_at "
    "FROM cross_tasks WHERE status = 'pending' "
    "GROUP BY to_tenant")
HUB_TENANT_OVERVIEW_SQL = (
    "SELECT t.slug AS tenant_id, t.slug, t.display_name, t.kind, "
    "t.status, "
    "coalesce(a.agents, 0)::int AS agents, "
    "coalesce(a.agents_active, 0)::int AS agents_active, "
    "coalesce(k.tasks_total, 0)::int AS tasks_total, "
    "coalesce(k.tasks_open, 0)::int AS tasks_open, "
    "coalesce(k.tasks_running, 0)::int AS tasks_running, "
    "coalesce(k.tasks_blocked, 0)::int AS tasks_blocked, "
    "coalesce(k.tasks_done, 0)::int AS tasks_done, "
    "coalesce(d.decisions_pending, 0)::int AS decisions_pending, "
    "coalesce(b.blockers_open, 0)::int AS blockers_open, "
    "coalesce(c.chat_pending, 0)::int AS chat_pending, "
    "coalesce(ci.cross_in_total, 0)::int AS cross_in_total, "
    "coalesce(ci.cross_in_pending, 0)::int AS cross_in_pending, "
    "coalesce(co.cross_out_total, 0)::int AS cross_out_total, "
    "coalesce(co.cross_out_pending, 0)::int AS cross_out_pending "
    "FROM tenants t "
    "LEFT JOIN (SELECT tenant_id, count(*) AS agents, "
    "count(*) FILTER (WHERE status = 'active') AS agents_active "
    "FROM agents GROUP BY tenant_id) a ON a.tenant_id = t.slug "
    "LEFT JOIN (SELECT tenant_id, count(*) AS tasks_total, "
    "count(*) FILTER (WHERE status <> 'সম্পন্ন') AS tasks_open, "
    "count(*) FILTER (WHERE status = 'চলছে' "
    "AND NOT coalesce(is_recurring, false)) AS tasks_running, "
    "count(*) FILTER (WHERE status = 'blocked') AS tasks_blocked, "
    "count(*) FILTER (WHERE status = 'সম্পন্ন') AS tasks_done "
    "FROM tasks GROUP BY tenant_id) k ON k.tenant_id = t.slug "
    "LEFT JOIN (SELECT tenant_id, count(*) AS decisions_pending "
    "FROM decision_requests "
    "WHERE status IN ('pending', 'deferred') "
    "GROUP BY tenant_id) d ON d.tenant_id = t.slug "
    "LEFT JOIN (SELECT tenant_id, count(*) AS blockers_open "
    "FROM blockers WHERE status = 'OPEN' "
    "GROUP BY tenant_id) b ON b.tenant_id = t.slug "
    "LEFT JOIN (SELECT tenant_id, count(*) AS chat_pending "
    "FROM chat_messages WHERE direction = 'from_alex' "
    "AND status IN ('sent', 'delivered') "
    "GROUP BY tenant_id) c ON c.tenant_id = t.slug "
    "LEFT JOIN (SELECT to_tenant, count(*) AS cross_in_total, "
    "count(*) FILTER (WHERE status = 'pending') AS cross_in_pending "
    "FROM cross_tasks GROUP BY to_tenant) ci ON ci.to_tenant = t.slug "
    "LEFT JOIN (SELECT from_tenant, count(*) AS cross_out_total, "
    "count(*) FILTER (WHERE status = 'pending') AS cross_out_pending "
    "FROM cross_tasks GROUP BY from_tenant) co "
    "ON co.from_tenant = t.slug "
    # Audit 2026-12-05: deleted tenant (news/pen-test ইত্যাদি) hub-এ
    # দেখানো যাবে না — fetch_tenants-এর একই নিয়ম।
    "WHERE t.status <> 'deleted' "
    "ORDER BY t.created_at, t.slug LIMIT 100")


HUB_TENANT_OVERVIEW_SUMMARY_SQL = (
    "SELECT tenant_id, slug, display_name, kind, status, agents, "
    "agents_active, tasks_total, tasks_open, tasks_running, "
    "tasks_blocked, tasks_done, decisions_pending, blockers_open, "
    "chat_pending, cross_in_total, cross_in_pending, cross_out_total, "
    "cross_out_pending, refreshed_at, "
    "extract(epoch FROM (now() - refreshed_at)) AS summary_age_seconds "
    "FROM tenant_overview_summary WHERE status <> 'deleted' "
    "ORDER BY tenant_id LIMIT 100")


HUB_AGENT_CARDS_SQL = (
    "SELECT tenant_id, agent_key, card, card_version, updated_at "
    "FROM agent_cards ORDER BY tenant_id, agent_key LIMIT 200")
HUB_GRANTS_SQL = (
    "SELECT grantor_tenant_id, grantee_tenant_id, scope_table, "
    "access_level, expires_at FROM tenant_sharing_grants "
    "WHERE revoked_at IS NULL AND expires_at > now() LIMIT 200")
HUB_TOKENS_SQL = (
    "SELECT tenant_id, agent_key, scopes, status FROM agent_tokens "
    "WHERE status = 'active' LIMIT 200")
HUB_PAIRS_SQL = (
    "SELECT tenant_a, tenant_b FROM cross_task_pair_blocks LIMIT 200")
# Hub chat (0023): কোন tenant-এর chat thread আছে + pending/unread —
# hub send thread-এ যাবে নাকি cross-task, dashboard এটা দেখে ঠিক করে।
HUB_CHAT_THREADS_SQL = (
    "SELECT ct.tenant_id, ct.thread_key, ct.name, ct.agent_name, "
    "ct.agent_key, ap.status AS agent_presence_status, "
    "ap.last_heartbeat_at AS agent_last_heartbeat_at, "
    "coalesce(ap.last_heartbeat_at > now() - interval '90 seconds', false) "
    "AS agent_is_online, "
    "(SELECT count(*) FROM chat_messages cm WHERE cm.thread_id = ct.id "
    "AND cm.direction = 'from_alex' "
    "AND cm.status IN ('sent','delivered')) AS pending_count, "
    "(SELECT count(*) FROM chat_messages cm WHERE cm.thread_id = ct.id "
    "AND cm.direction = 'to_alex' "
    "AND cm.created_at > coalesce(ct.last_read_at, "
    "'-infinity'::timestamptz)) AS unread_count "
    "FROM chat_threads ct "
    "LEFT JOIN agent_presence ap ON ap.tenant_id = ct.tenant_id "
    "AND ap.agent_key = ct.agent_key WHERE ct.active "
    "ORDER BY ct.tenant_id, ct.sort_order LIMIT 100")


# Tenant live counts (0032): summary table-এ নেই এমন A-to-Z ক্ষেত্র —
# presence/chat/project/card/token/last-activity প্রতি tenant, live
# query (owner all context)। Brain count vault থেকে python-এ মেশে।
HUB_TENANT_LIVE_SQL = (
    "SELECT t.slug AS tenant_id, "
    "(SELECT count(*) FROM spaces s WHERE s.tenant_id = t.slug) "
    "AS spaces_count, "
    "(SELECT count(*) FROM lists l WHERE l.tenant_id = t.slug) "
    "AS lists_count, "
    "(SELECT count(*) FROM teams tm WHERE tm.tenant_id = t.slug) "
    "AS teams_count, "
    "(SELECT count(*) FROM agent_cards ac WHERE ac.tenant_id = t.slug) "
    "AS agent_cards_count, "
    "(SELECT count(*) FROM agent_tokens tk WHERE tk.tenant_id = t.slug "
    "AND tk.status = 'active') AS tokens_active, "
    "(SELECT count(*) FROM chat_threads ct WHERE ct.tenant_id = t.slug "
    "AND ct.active) AS chat_threads_count, "
    "(SELECT count(*) FROM chat_messages cm WHERE cm.tenant_id = t.slug) "
    "AS chat_messages_count, "
    "(SELECT ap.status FROM agent_presence ap "
    "WHERE ap.tenant_id = t.slug ORDER BY ap.agent_key LIMIT 1) "
    "AS presence_status, "
    "(SELECT max(ap.last_heartbeat_at) FROM agent_presence ap "
    "WHERE ap.tenant_id = t.slug) AS last_heartbeat_at, "
    "coalesce((SELECT max(ap.last_heartbeat_at) FROM agent_presence ap "
    "WHERE ap.tenant_id = t.slug) > now() - interval '90 seconds', "
    "false) AS is_online, "
    "greatest("
    "(SELECT max(k.updated_at) FROM tasks k WHERE k.tenant_id = t.slug),"
    "(SELECT max(c.updated_at) FROM cross_tasks c "
    "WHERE c.from_tenant = t.slug OR c.to_tenant = t.slug),"
    "(SELECT max(cm.created_at) FROM chat_messages cm "
    "WHERE cm.tenant_id = t.slug),"
    "(SELECT max(ap.last_heartbeat_at) FROM agent_presence ap "
    "WHERE ap.tenant_id = t.slug)) AS last_activity_at "
    "FROM tenants t WHERE t.status <> 'deleted' "
    "ORDER BY t.created_at, t.slug LIMIT 100")


def fetch_hub_payload():
    """Owner hub অংশ: {cross_tasks, tenant_overview} অথবা None।
    শুধু owner principal-এর জন্য ডাকা হয় (_attach_hub_payload gate);
    owner_view='all' read-only, কোনো write পথ নেই। Overview fresh
    materialized summary (0017, worker প্রতি ৩০s refresh) থেকে;
    summary খালি/stale (>120s) হলে live aggregate fallback।"""
    conn = db_connect()
    if conn is None:
        return None
    try:
        cur = conn.cursor()
        cur.execute("SET LOCAL statement_timeout = '3s'")
        _set_tenant_context(cur, "all", "Alex", owner_view=True)
        hub = {}
        cur.execute(HUB_TENANT_OVERVIEW_SUMMARY_SQL)
        cols = [d[0] for d in cur.description]
        summary = [dict(zip(cols, row)) for row in cur.fetchall()]
        ages = [row.get("summary_age_seconds") for row in summary
                if row.get("summary_age_seconds") is not None]
        # নতুন tenant summary refresh-এর (৩০s) আগেই overview-তে
        # আসতে হবে (0032): summary-র tenant set live registry-র
        # সঙ্গে না মিললে live fallback — auto-show-তে অপেক্ষা নয়।
        cur.execute(
            "SELECT slug FROM tenants WHERE status <> 'deleted'")
        live_slugs = {row[0] for row in cur.fetchall()}
        summary_slugs = {row.get("slug") for row in summary}
        if summary and ages and max(float(age) for age in ages) <= 120 \
                and summary_slugs == live_slugs:
            hub["tenant_overview"] = summary
            hub["tenant_overview_source"] = "materialized_summary"
            hub["tenant_overview_refreshed_at"] = max(
                row["refreshed_at"] for row in summary)
        else:
            cur.execute(HUB_TENANT_OVERVIEW_SQL)
            cols = [d[0] for d in cur.description]
            hub["tenant_overview"] = [
                dict(zip(cols, row)) for row in cur.fetchall()]
            hub["tenant_overview_source"] = "live_fallback"
            hub["tenant_overview_refreshed_at"] = None
        cur.execute(HUB_CROSS_TASKS_SQL)
        cols = [d[0] for d in cur.description]
        hub["cross_tasks"] = [
            dict(zip(cols, row)) for row in cur.fetchall()]
        for key, sql in (("agent_cards", HUB_AGENT_CARDS_SQL),
                         ("hub_chat_threads", HUB_CHAT_THREADS_SQL),
                         ("tenant_live", HUB_TENANT_LIVE_SQL),
                         ("_oldest_pending", HUB_OLDEST_PENDING_SQL),
                         ("_grants", HUB_GRANTS_SQL),
                         ("_tokens", HUB_TOKENS_SQL),
                         ("_pairs", HUB_PAIRS_SQL)):
            cur.execute(sql)
            cols = [d[0] for d in cur.description]
            hub[key] = [dict(zip(cols, row)) for row in cur.fetchall()]
        cur.close()
        # Live counts + Brain note count overview row-এ মেশানো —
        # panel এক জায়গা থেকেই A-to-Z পায় (0032)। Brain mirror
        # না থাকলে brain_notes=None (বানানো সংখ্যা নয়)।
        try:
            brain_counts = brain_graph.tenant_note_counts()
        except Exception:
            brain_counts = None
        live_by_slug = {row["tenant_id"]: row
                        for row in hub.get("tenant_live", [])}
        # SQL aggregate থেকে নির্ভুল oldest pending (LIMIT 200
        # payload নয়)। Aggregate-এ tenant না থাকা মানেই pending
        # ০ — query ব্যর্থ হলে পুরো hub-ই None (fail-closed),
        # তাই অনুপস্থিতি কখনো "জানা নেই" নয়।
        pending_by_slug = {row["tenant_id"]: row
                           for row in hub.pop("_oldest_pending", [])}
        for row in hub["tenant_overview"]:
            pending = pending_by_slug.get(row.get("slug")) or {}
            row["oldest_pending_at"] = pending.get("oldest_pending_at")
            row["cross_in_pending_live"] = int(
                pending.get("cross_in_pending_live") or 0)
            live = live_by_slug.get(row.get("slug")) or {}
            for field in ("spaces_count", "lists_count", "teams_count",
                          "agent_cards_count", "tokens_active",
                          "chat_threads_count", "chat_messages_count",
                          "presence_status", "last_heartbeat_at",
                          "is_online", "last_activity_at"):
                row[field] = live.get(field)
            row["brain_path"] = f"tenants/{row.get('slug')}/"
            row["brain_notes"] = (brain_counts.get(row.get("slug"), 0)
                                  if brain_counts is not None
                                  else None)
        hub["security_graph"] = roadmap.security_graph(
            hub["tenant_overview"], hub.pop("_grants"),
            hub.pop("_tokens"), hub.pop("_pairs"))
        # Presence/SLA (Mama order শেষ ধাপ, Alex 2026-12-05):
        # heartbeat-ই প্রমাণ, fake online নয়; Brother read-only।
        # Pending বয়স SQL aggregate (oldest_pending_at) থেকে —
        # LIMIT 200 cross_tasks payload থেকে নয় (accuracy fix)।
        try:
            hub["presence_sla"] = presence_sla.summarize_presence([
                presence_sla.agent_from_tenant_overview(
                    row,
                    pending_since=row.get("oldest_pending_at"),
                    read_only=row.get("slug") == "brother",
                )
                for row in hub.get("tenant_overview", [])
            ])
        except Exception as exc:
            sys.stderr.write(
                f"presence_sla ব্যর্থ: {type(exc).__name__}\n")
            hub["presence_sla"] = None
        return hub
    except Exception as exc:
        sys.stderr.write(f"fetch_hub_payload ব্যর্থ: {type(exc).__name__}\n")
        return None
    finally:
        try:
            _close_db(conn)
        except Exception:
            pass


def _attach_hub_payload(payload, principal):
    """True হলে payload তৈরি। Agent-এ খালি list (owner-only);
    owner-এ DB ব্যর্থ হলে False — dashboard 503, অর্ধেক hub নয়।"""
    principal = principal or OWNER_PRINCIPAL
    if principal["kind"] != "owner":
        payload["cross_tasks"] = []
        payload["tenant_overview"] = []
        payload["tenant_live"] = []
        payload["agent_cards"] = []
        payload["hub_chat_threads"] = []
        payload["security_graph"] = {"nodes": [], "edges": [],
                                     "blocked": [], "blast_radius": {}}
        payload["presence_sla"] = None
        payload["tenant_overview_source"] = "owner_only"
        payload["tenant_overview_refreshed_at"] = None
        return True
    hub = fetch_hub_payload()
    if hub is None:
        return False
    payload.update(hub)
    return True


# Superfast (Alex 2026-12-06): dashboard-এর 42 query sequential
# চলত — DB execution মোট ~50ms হলেও প্রতি query-র parse/plan
# (RLS InitPlan) + row→dict মিলে p50 ~290ms। Query-গুলো স্বাধীন,
# তাই bounded worker-এ parallel: প্রতি worker নিজের pool
# connection + নিজের transaction-এ একই tenant context (SET
# LOCAL, RLS দেয়াল হুবহু আগের মতো)। PgBouncer pool_size=10
# বলে instance-প্রতি মোট query connection semaphore-এ বাঁধা —
# দুটো instance + অন্য client মিলেও pool queue-তে ডুববে না।
_QUERY_WORKERS = 4
_query_conn_sem = threading.BoundedSemaphore(8)


def _run_query_chunk(items, tenant_ctx, actor, owner_view, results):
    with _query_conn_sem:
        conn = db_connect()
        if conn is None:
            raise RuntimeError("db unavailable")
        try:
            cur = conn.cursor()
            cur.execute("SET LOCAL statement_timeout = '5s'")
            _set_tenant_context(cur, tenant_ctx, actor,
                                owner_view=owner_view)
            for key, sql in items:
                cur.execute(sql)
                cols = [d[0] for d in cur.description]
                results[key] = [dict(zip(cols, row))
                                for row in cur.fetchall()]
            cur.close()
        finally:
            _close_db(conn)


def _run_queries(queries, principal=None, view=None):
    principal = principal or OWNER_PRINCIPAL
    tenant_ctx, owner_view = _view_context(principal, view)
    items = list(queries.items())
    # Round-robin chunk: ভারী query (tasks/chain/hourly) আলাদা
    # worker-এ ছড়িয়ে পড়ে, এক worker-এ জমে না।
    workers = min(_QUERY_WORKERS, len(items))
    chunks = [items[i::workers] for i in range(workers)]
    results = {}
    try:
        if workers == 1:
            _run_query_chunk(chunks[0], tenant_ctx,
                             principal["actor"], owner_view, results)
        else:
            with concurrent.futures.ThreadPoolExecutor(
                    max_workers=workers) as pool:
                futures = [pool.submit(
                    _run_query_chunk, chunk, tenant_ctx,
                    principal["actor"], owner_view, results)
                    for chunk in chunks]
                for future in futures:
                    future.result()  # যেকোনো fail = পুরো payload fail
    except Exception as exc:
        # Fail-closed আগের মতোই: অর্ধেক payload নয়, 503।
        sys.stderr.write(f"queries ব্যর্থ: {type(exc).__name__}\n")
        return None
    payload = {"generated_at": datetime.datetime.now(
        datetime.timezone.utc).isoformat()}
    for key, _sql in items:  # key-র ক্রম আগের মতোই
        payload[key] = results[key]
    return payload


def fetch_board(principal=None, view=None):
    principal = principal or OWNER_PRINCIPAL
    # Tenant তালিকা board query-র পাশাপাশি parallel (owner শুধু)।
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        payload_f = pool.submit(_run_queries, BOARD_QUERIES,
                                principal, view)
        tenants_f = pool.submit(fetch_tenants) \
            if principal["kind"] == "owner" else None
        payload = payload_f.result()
        tenants = tenants_f.result() if tenants_f else None
    if payload is not None:
        _attach_tenant_meta(payload, principal, view, tenants=tenants)
    return payload


def _attach_tenant_meta(payload, principal, view, tenants=None):
    principal = principal or OWNER_PRINCIPAL
    payload["tenant_view"] = view or principal["tenant"]
    payload["principal_kind"] = principal["kind"]
    if principal["kind"] == "owner":
        payload["tenants"] = tenants if tenants is not None \
            else fetch_tenants() or []
    else:
        # Agent অন্য tenant-এর অস্তিত্বও জানবে না।
        payload["tenants"] = [{"slug": principal["tenant"],
                               "display_name": principal["tenant"],
                               "kind": "agent", "status": "active"}]


_deploy_cache = {"key": None, "value": None}


def deploy_hashes():
    """চলমান server-এর নিজের ফাইলের SHA256 (Settings deploy-hash UI)।

    কোন version live চলছে Alex/Adiba যাচাই করতে পারবেন। mtime+size
    বদলালেই আবার হিসাব; token/secret এখানে নেই।
    """
    names = ("app.py", "brain.py", "dashboard.html", "dashboard.js",
             "dashboard.css")
    try:
        key = tuple((n, os.stat(os.path.join(_HERE, n)).st_mtime_ns,
                     os.stat(os.path.join(_HERE, n)).st_size)
                    for n in names)
    except OSError:
        return {"files": {}}
    if _deploy_cache["key"] == key:
        return _deploy_cache["value"]
    files = {}
    for name in names:
        try:
            with open(os.path.join(_HERE, name), "rb") as fh:
                data = fh.read()
            files[name] = {"sha256": hashlib.sha256(data).hexdigest(),
                           "bytes": len(data)}
        except OSError:
            files[name] = {"sha256": None, "bytes": None}
    value = {"files": files}
    _deploy_cache.update(key=key, value=value)
    return value


def fetch_dashboard(principal=None, view=None, slice_name=None):
    principal = principal or OWNER_PRINCIPAL
    # Superfast (2026-12-06): dash query / hub / tenant তালিকা —
    # তিনটাই স্বাধীন, sequential অপেক্ষা নয়। Hub শুধু owner-এর
    # (agent-এ _attach_hub_payload আগের মতো খালি list বসায়)।
    queries = DASH_QUERIES
    want_hub = slice_name is None or slice_name in DASH_HUB_SLICES
    if slice_name is not None:
        queries = {k: DASH_QUERIES[k]
                   for k in DASH_SLICES[slice_name]
                   if k in DASH_QUERIES}
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        payload_f = pool.submit(_run_queries, queries,
                                principal, view)
        hub_f = pool.submit(fetch_hub_payload) \
            if principal["kind"] == "owner" and want_hub else None
        tenants_f = pool.submit(fetch_tenants) \
            if principal["kind"] == "owner" else None
        payload = payload_f.result()
        hub = hub_f.result() if hub_f else None
        tenants = tenants_f.result() if tenants_f else None
    if payload is None:
        return None
    _attach_tenant_meta(payload, principal, view, tenants=tenants)
    if principal["kind"] == "owner":
        if want_hub:
            if hub is None:
                return None  # অর্ধেক hub নয়, আগের মতোই 503
            payload.update(hub)
    elif want_hub and not _attach_hub_payload(payload, principal):
        return None
    if slice_name is not None:
        payload["slice"] = slice_name
        return _strip_null_rows(payload)
    payload["host"] = host_metrics()
    payload["deploy"] = deploy_hashes()
    # Flow metrics + evidence registry + operations health (Alex
    # 2026-12-05, Mama order): pure aggregation over this payload's
    # own RLS-scoped tasks/devices — no extra query, honest nulls.
    try:
        tasks = payload.get("tasks") or []
        payload["flow_metrics"] = flow_metrics.compute_flow_metrics(
            tasks, receipts=payload.get("receipts") or [])
        payload["evidence_registry"] = \
            evidence_registry.registry_summary(tasks)
        now = datetime.datetime.now(datetime.timezone.utc)
        devices = []
        for d in payload.get("device_metrics") or []:
            age = None
            checked = d.get("checked_at")
            if checked is not None:
                try:
                    age = max(0.0, (now - checked).total_seconds())
                except Exception:
                    age = None
            devices.append({"status": "ok" if d.get("online") else "down",
                            "age_seconds": age})
        payload["ops_health"] = ops_health.aggregate_health({
            **ops_probes.collect_probes(),
            "db": {"status": "ok", "age_seconds": 0},
            "api": {"status": "ok", "age_seconds": 0},
            "devices": devices,
            "collector": {"status": "ok" if devices else "unknown",
                          "age_seconds": min(
                              (d["age_seconds"] for d in devices
                               if d["age_seconds"] is not None),
                              default=None)},
        })
    except Exception as exc:  # dashboard অক্ষত, metric ব্যর্থ হলে সৎ null
        sys.stderr.write(f"flow/ops/evidence aggregation ব্যর্থ: "
                         f"{type(exc).__name__}\n")
        payload.setdefault("flow_metrics", None)
        payload.setdefault("evidence_registry", None)
        payload.setdefault("ops_health", None)
    _annotate_capped_sample(payload)
    return payload


def _annotate_capped_sample(payload):
    """flow/evidence capped tasks payload থেকে হিসাব — সৎ flag।

    Indexing audit 2026-12-06: adiba tasks 1094+, payload cap
    500/tenant; sample_size/total_tasks/truncated না থাকলে
    ওই count-গুলো পুরো DB-র সত্য বলে ভুল পড়া যেত। Total
    headline_counts aggregate থেকে (cap-proof); না থাকলে
    total None, truncated অজানা বলে True নয় — sample-ই শুধু।
    """
    sample = len(payload.get("tasks") or [])
    total = None
    rows = payload.get("headline_counts") or []
    if rows:
        try:
            total = sum(int(r.get("total_tasks") or 0)
                        for r in rows)
        except (TypeError, ValueError):
            total = None
    for key in ("flow_metrics", "evidence_registry"):
        section = payload.get(key)
        if isinstance(section, dict):
            section["sample_size"] = sample
            section["total_tasks"] = total
            section["truncated"] = bool(
                total is not None and sample < total)
    return payload


def fetch_list(table, limit, principal=None, offset=0):
    assert table in LIST_COLUMNS, f"allowlist-এর বাইরের table: {table}"
    columns = LIST_COLUMNS[table]
    conn = db_connect()
    if conn is None:
        return None
    try:
        cur = conn.cursor()
        cur.execute("SET LOCAL statement_timeout = '3s'")
        principal = principal or OWNER_PRINCIPAL
        _set_tenant_context(cur, principal["tenant"], principal["actor"])
        cur.execute(f"SELECT COUNT(*) FROM {table}")
        total = cur.fetchone()[0]
        cur.execute(
            f"SELECT {', '.join(columns)} FROM {table} "
            "ORDER BY created_at LIMIT %s OFFSET %s",
            (limit, offset))
        items = [dict(zip(columns, row)) for row in cur.fetchall()]
        cur.close()
        return items, total
    except Exception as exc:
        sys.stderr.write(f"fetch_list({table}) ব্যর্থ: {type(exc).__name__}\n")
        return None
    finally:
        try:
            _close_db(conn)
        except Exception:
            pass


def submit_decision(request_key, verdict, note, principal=None):
    """(status_code, payload) — সরু SECURITY DEFINER function দিয়েই লেখা।"""
    conn = db_connect()
    if conn is None:
        return 503, {"error": "db unavailable"}
    try:
        cur = conn.cursor()
        cur.execute("SET LOCAL statement_timeout = '5s'")
        principal = principal or OWNER_PRINCIPAL
        _set_tenant_context(cur, principal["tenant"], principal["actor"])
        cur.execute("SELECT submit_decision(%s, %s, %s, %s)",
                    (request_key, verdict, note, principal["actor"]))
        result = cur.fetchone()[0]
        conn.commit()
        cur.close()
        if isinstance(result, str):
            result = json.loads(result)
        return 200, {"ok": True, "result": result}
    except Exception as exc:
        try:
            conn.rollback()
        except Exception:
            pass
        msg = str(exc)
        if "request_not_found" in msg:
            return 404, {"error": "decision request পাওয়া যায়নি"}
        if "already_decided" in msg:
            return 409, {"error": "এই সিদ্ধান্ত আগেই দেওয়া হয়েছে"}
        if "invalid_verdict" in msg or "note_required" in msg \
                or "note_too_long" in msg:
            return 400, {"error": "verdict/note ঠিক নয়"}
        sys.stderr.write(f"submit_decision ব্যর্থ: {type(exc).__name__}\n")
        return 503, {"error": "db unavailable"}
    finally:
        try:
            _close_db(conn)
        except Exception:
            pass


def _chat_error(exc, where):
    """DB chat দরজার exception -> (status, payload)। অজানা হলে 503 —
    ভেতরের বার্তা client-এ ফাঁস নয়, log-এ শুধু type।"""
    msg = str(exc)
    if "chat_read_only" in msg:
        return 403, {"error": "এই tenant read-only — chat পাঠানো যাবে না"}
    if "owner_only" in msg or "agent_mismatch" in msg \
            or "chat_reply_forbidden" in msg \
            or "presence_forbidden" in msg \
            or "owner_view_read_only" in msg:
        return 403, {"error": "scope_denied"}
    if "thread_not_found" in msg:
        return 404, {"error": "chat পাওয়া যায়নি"}
    if "tenant_not_found" in msg:
        return 404, {"error": "tenant পাওয়া যায়নি"}
    if "invalid_body" in msg:
        return 400, {"error": "message ঠিক নয়"}
    if "invalid_status" in msg:
        return 400, {"error": "presence status ঠিক নয়"}
    sys.stderr.write(f"{where} ব্যর্থ: {type(exc).__name__}\n")
    return 503, {"error": "db unavailable"}


def _chat_door(sql, params, tenant, actor, where):
    """সরু SECURITY DEFINER chat দরজা চালানো — tenant/actor GUC
    principal থেকে (Handler gate পেরিয়ে), owner_view সবসময় off
    (All view write DB-তেও refused)।"""
    conn = db_connect()
    if conn is None:
        return 503, {"error": "db unavailable"}
    try:
        cur = conn.cursor()
        cur.execute("SET LOCAL statement_timeout = '5s'")
        _set_tenant_context(cur, tenant, actor)
        cur.execute(sql, params)
        result = cur.fetchone()[0]
        conn.commit(); cur.close()
        if isinstance(result, str):
            result = json.loads(result)
        return 200, {"ok": True, "result": result}
    except Exception as exc:
        try: conn.rollback()
        except Exception: pass
        return _chat_error(exc, where)
    finally:
        try: _close_db(conn)
        except Exception: pass


def submit_chat_message(thread_key, body, principal=None, tenant=None):
    """Owner send (0023): target tenant-এর thread-এ from_alex।
    Handler owner-kind gate দেয়; DB দরজাও app.actor='Alex' +
    family read-only যাচাই করে (defense-in-depth)।"""
    principal = principal or OWNER_PRINCIPAL
    target = tenant or principal["tenant"]
    return _chat_door(
        "SELECT submit_chat_message(%s, %s, %s)",
        (thread_key, body, principal["actor"]),
        target, principal["actor"], "submit_chat_message")


def submit_chat_reply(thread_key, body, principal=None):
    """Agent reply (0023): নিজের tenant-এর নিজের thread-এ to_alex।
    Tenant/actor principal (token) থেকে — body থেকে কখনো নয়।"""
    principal = principal or OWNER_PRINCIPAL
    return _chat_door(
        "SELECT submit_chat_reply(%s, %s, %s)",
        (thread_key, body, principal["actor"]),
        principal["tenant"], principal["actor"], "submit_chat_reply")


def submit_chat_read(thread_key, principal=None, tenant=None):
    """Thread পড়া হয়েছে, unread badge clear (0011; 0023-এ
    tenant-targeted — Hermes view-র badge hermes thread-এই clear)।"""
    principal = principal or OWNER_PRINCIPAL
    target = tenant or principal["tenant"]
    return _chat_door(
        "SELECT mark_chat_read(%s, %s)",
        (thread_key, principal["actor"]),
        target, principal["actor"], "mark_chat_read")


PRESENCE_STATUSES = ("online", "busy", "away")


def submit_chat_presence(status="online", principal=None):
    """Agent presence heartbeat (0026): নিজের tenant-এ নিজের
    presence; tenant/actor principal (token) থেকে — body থেকে নয়।
    ফেরতে pending_count — এক call-এই poll সিদ্ধান্ত।"""
    principal = principal or OWNER_PRINCIPAL
    return _chat_door(
        "SELECT submit_presence_heartbeat(%s)",
        (status,),
        principal["tenant"], principal["actor"],
        "submit_presence_heartbeat")


def submit_chat_receipt(thread_key, principal=None):
    """Agent read receipt (0026): নিজের thread-এর from_alex
    delivered/read চিহ্ন; DB দরজা agent_key বাঁধে।"""
    principal = principal or OWNER_PRINCIPAL
    return _chat_door(
        "SELECT mark_agent_chat_read(%s)",
        (thread_key,),
        principal["tenant"], principal["actor"],
        "mark_agent_chat_read")


CHAT_PRESENCE_SQL = (
    "SELECT ap.tenant_id, ap.agent_key, ap.status, "
    "ap.last_heartbeat_at, ap.updated_at, "
    "coalesce(ap.last_heartbeat_at > now() - interval '90 seconds', false) "
    "AS is_online, "
    "(SELECT count(*) FROM chat_messages cm "
    "WHERE cm.tenant_id = ap.tenant_id "
    "AND cm.direction = 'from_alex' "
    "AND cm.status IN ('sent','delivered')) AS pending_count "
    "FROM agent_presence ap "
    "ORDER BY ap.tenant_id, ap.agent_key LIMIT 100")


def fetch_chat_presence(principal, view):
    """Presence তালিকা (read:own): agent নিজের tenant; owner view
    scoped (0015 owner policy) — অন্য tenant ফাঁস নয়।"""
    conn = db_connect()
    if conn is None:
        return None
    try:
        cur = conn.cursor()
        cur.execute("SET LOCAL statement_timeout = '3s'")
        tenant_ctx, owner_view = _view_context(principal, view)
        _set_tenant_context(cur, tenant_ctx, principal["actor"],
                            owner_view=owner_view)
        cur.execute(CHAT_PRESENCE_SQL)
        cols = [d[0] for d in cur.description]
        items = [dict(zip(cols, row)) for row in cur.fetchall()]
        cur.close()
        return items
    except Exception as exc:
        sys.stderr.write(
            f"fetch_chat_presence ব্যর্থ: {type(exc).__name__}\n")
        return None
    finally:
        try:
            _close_db(conn)
        except Exception:
            pass


CHAT_THREADS_SQL = (
    "SELECT ct.tenant_id, ct.thread_key, ct.name, ct.agent_name, "
    "ct.agent_key, ct.kind, ct.sort_order, ct.last_read_at, "
    "ap.status AS agent_presence_status, "
    "ap.last_heartbeat_at AS agent_last_heartbeat_at, "
    "coalesce(ap.last_heartbeat_at > now() - interval '90 seconds', false) "
    "AS agent_is_online, "
    "(SELECT count(*) FROM chat_messages cm WHERE cm.thread_id = ct.id "
    "AND cm.direction = 'from_alex' "
    "AND cm.status IN ('sent','delivered')) AS pending_count, "
    "(SELECT count(*) FROM chat_messages cm WHERE cm.thread_id = ct.id "
    "AND cm.direction = 'to_alex' "
    "AND cm.created_at > coalesce(ct.last_read_at, "
    "'-infinity'::timestamptz)) AS unread_count "
    "FROM chat_threads ct "
    "LEFT JOIN agent_presence ap ON ap.tenant_id = ct.tenant_id "
    "AND ap.agent_key = ct.agent_key WHERE ct.active "
    "ORDER BY ct.sort_order, ct.name LIMIT 100")


def fetch_chat_threads(principal, view):
    """Chat thread তালিকা (read:own poll/discovery)। Agent নিজের
    tenant; owner view scoped (0015 owner policy)।"""
    conn = db_connect()
    if conn is None:
        return None
    try:
        cur = conn.cursor()
        cur.execute("SET LOCAL statement_timeout = '3s'")
        tenant_ctx, owner_view = _view_context(principal, view)
        _set_tenant_context(cur, tenant_ctx, principal["actor"],
                            owner_view=owner_view)
        cur.execute(CHAT_THREADS_SQL)
        cols = [d[0] for d in cur.description]
        items = [dict(zip(cols, row)) for row in cur.fetchall()]
        cur.close()
        return items
    except Exception as exc:
        sys.stderr.write(f"fetch_chat_threads ব্যর্থ: {type(exc).__name__}\n")
        return None
    finally:
        try:
            _close_db(conn)
        except Exception:
            pass


def fetch_chat_messages(principal, view, thread_key=None, since=None,
                        pending=False, limit=20):
    """Chat message poll (read:own): ascending, since/pending filter।
    RLS tenant দেয়ালই scope — agent অন্য tenant-এর row পায় না।"""
    conn = db_connect()
    if conn is None:
        return None
    try:
        cur = conn.cursor()
        cur.execute("SET LOCAL statement_timeout = '3s'")
        tenant_ctx, owner_view = _view_context(principal, view)
        _set_tenant_context(cur, tenant_ctx, principal["actor"],
                            owner_view=owner_view)
        sql = ("SELECT cm.tenant_id, cm.id::text AS id, ct.thread_key, "
               "ct.agent_name, cm.direction, cm.body, cm.status, "
               "cm.created_at, cm.agent_delivered_at, "
               "cm.agent_read_at, cm.acknowledged_at, "
               "cm.acknowledged_by, cm.reply_to::text AS reply_to "
               "FROM chat_messages cm "
               "JOIN chat_threads ct ON ct.id = cm.thread_id "
               "AND ct.tenant_id = cm.tenant_id WHERE ct.active")
        params = []
        if thread_key:
            sql += " AND ct.thread_key = %s"
            params.append(thread_key)
        if since:
            sql += " AND cm.created_at > %s"
            params.append(since)
        if pending:
            sql += (" AND cm.direction = 'from_alex' "
                    "AND cm.status IN ('sent','delivered')")
        sql += " ORDER BY cm.created_at, cm.id LIMIT %s"
        params.append(limit)
        cur.execute(sql, params)
        cols = [d[0] for d in cur.description]
        items = [dict(zip(cols, row)) for row in cur.fetchall()]
        cur.close()
        return items
    except Exception as exc:
        sys.stderr.write(
            f"fetch_chat_messages ব্যর্থ: {type(exc).__name__}\n")
        return None
    finally:
        try:
            _close_db(conn)
        except Exception:
            pass


ATTENTION_ACTIONS = ("acknowledge", "snooze", "clear")
SNOOZE_HOURS = (1, 4, 24, 72)


def submit_attention_action(item_id, action, snooze_hours, principal=None):
    """(status, payload) — সরু SECURITY DEFINER function দিয়েই লেখা।"""
    conn = db_connect()
    if conn is None:
        return 503, {"error": "db unavailable"}
    try:
        cur = conn.cursor()
        cur.execute("SET LOCAL statement_timeout = '5s'")
        principal = principal or OWNER_PRINCIPAL
        _set_tenant_context(cur, principal["tenant"], principal["actor"])
        cur.execute(
            "SELECT submit_attention_action(%s, %s, %s, %s)",
            (item_id, action, snooze_hours, principal["actor"]))
        result = cur.fetchone()[0]
        conn.commit()
        cur.close()
        if isinstance(result, str):
            result = json.loads(result)
        return 200, {"ok": True, "result": result}
    except Exception as exc:
        try:
            conn.rollback()
        except Exception:
            pass
        msg = str(exc)
        if any(k in msg for k in ("invalid_item_id", "invalid_action",
                                  "invalid_snooze_hours")):
            return 400, {"error": "attention action ঠিক নয়"}
        sys.stderr.write(
            f"submit_attention_action ব্যর্থ: {type(exc).__name__}\n")
        return 503, {"error": "db unavailable"}
    finally:
        try:
            _close_db(conn)
        except Exception:
            pass


# --- Goal page (0024, Alex 2026-12-05 18:27 + 18:29) ---------------------
# সৎ সংখ্যা: Engine 0, Demo 0, revenue $0 — curated constant, উৎস
# Founder Office brief; বাকি সব DB (goal_* table, RLS-scoped)।
GOAL_SUMMARY = {
    "title": "Master Goal",
    "target_usd": 500000,
    "period_label": "Dec 2026 – Jun 2027 (6 months)",
    "monthly_equivalent_usd": 83333,
    "dream_monthly_usd": 100000,
    "dream_label": "Dream: $100K / month profitable portfolio",
    "aspirational": True,
    "engines_validated": 0,
    "demo_trades": 0,
    "revenue_usd": 0,
    "ready_for_test": 0,
    "demo_gate": "LOCKED",
    "as_of": "2026-12-05",
    "source": "teams/owner-advisory/FOUNDER-OFFICE-BRIEF-2026-12-05.md",
}

GOAL_QUERIES = {
    "roadmap": (
        "SELECT step_key AS key, title, description, status, evidence, "
        "gate_note, sort_order FROM goal_roadmap_steps "
        "ORDER BY sort_order"),
    "founder_office": (
        "SELECT role_key AS key, role_name, layer, doing_now, cadence, "
        "next_output, status, sort_order FROM goal_founder_office "
        "ORDER BY sort_order"),
    "recommendations": (
        "SELECT rec_key AS key, title, detail, evidence, source_team, "
        "priority, sort_order FROM goal_recommendations "
        "ORDER BY sort_order"),
    "tasks": (
        "SELECT task_key AS key, title, why, category, owner_team, "
        "priority, status, board_task_key, dispatched_at, sort_order "
        "FROM goal_tasks ORDER BY sort_order"),
    "_plan": (
        "SELECT item_key AS key, period, parent_key, period_label, "
        "title, detail, owner_team, status, due_label, source, "
        "priority, board_task_key, dispatched_at, sort_order "
        "FROM goal_plan_items ORDER BY sort_order"),
}


def fetch_goal(principal=None):
    """Goal page payload; DB ব্যর্থ হলে None (503)। Plan item period
    অনুযায়ী ভাগ: months/weeks/today (সবচেয়ে সাম্প্রতিক period_label
    প্রতি period-এ — পুরনো সপ্তাহ/দিন page-এ জমে না)।"""
    payload = _run_queries(GOAL_QUERIES, principal,
                           (principal or OWNER_PRINCIPAL)["tenant"])
    if payload is None:
        return None
    plan_items = payload.pop("_plan", [])
    plan = {"months": [], "weeks": [], "today": []}
    bucket = {"month": "months", "week": "weeks", "day": "today"}
    latest = {}
    for item in plan_items:
        period = item.get("period")
        label = item.get("period_label") or ""
        if period in bucket and label > latest.get(period, ""):
            latest[period] = label
    for item in plan_items:
        period = item.get("period")
        if period in bucket \
                and item.get("period_label") == latest.get(period):
            plan[bucket[period]].append(item)
    return {"goal": dict(GOAL_SUMMARY),
            "roadmap": payload.get("roadmap", []),
            "founder_office": payload.get("founder_office", []),
            "recommendations": payload.get("recommendations", []),
            "tasks": payload.get("tasks", []),
            "plan": plan,
            "generated_at": payload.get("generated_at")}


def submit_goal_dispatch(task_key, principal=None):
    """(status, payload) — সরু SECURITY DEFINER dispatch_goal_task()।
    Handler owner-kind gate দেয়; DB দরজাও app.actor='Alex' বাঁধে।"""
    conn = db_connect()
    if conn is None:
        return 503, {"error": "db unavailable"}
    try:
        cur = conn.cursor()
        cur.execute("SET LOCAL statement_timeout = '5s'")
        principal = principal or OWNER_PRINCIPAL
        _set_tenant_context(cur, principal["tenant"], principal["actor"])
        cur.execute("SELECT dispatch_goal_task(%s)", (task_key,))
        result = cur.fetchone()[0]
        conn.commit()
        cur.close()
        if isinstance(result, str):
            result = json.loads(result)
        return 200, {"ok": True, "result": result}
    except Exception as exc:
        try:
            conn.rollback()
        except Exception:
            pass
        msg = str(exc)
        if "owner_only" in msg or "owner_view_read_only" in msg:
            return 403, {"error": "শুধু Alex owner session"}
        if "goal_task_not_found" in msg:
            return 404, {"error": "goal task পাওয়া যায়নি"}
        if "invalid_task_key" in msg:
            return 400, {"error": "task_key ঠিক নয়"}
        sys.stderr.write(
            f"dispatch_goal_task ব্যর্থ: {type(exc).__name__}\n")
        return 503, {"error": "db unavailable"}
    finally:
        try:
            _close_db(conn)
        except Exception:
            pass


# --- Project Next Steps (0028, Alex 2026-12-05 রাত) ---------------------
# Mentor 01/02/03 project-wise next steps: Research -> Analysis ->
# Planning -> Ready pipeline, Alex dispatch/discuss, completed অদৃশ্য
# (items-এ done নেই; completed[] collapsed history-র জন্য)। Progress-এর
# roadmap/task অংশ frontend mentorProjectSummary থেকে — একই সত্য,
# এখানে শুধু next-step হিসাব। DB ব্যর্থ হলে None (503), বানানো নয়।
NEXT_STEP_STAGES = ("queued", "research", "analysis", "planning",
                    "ready", "dispatched", "running", "blocked",
                    "parked", "done")
NEXT_STEPS_QUERY = (
    "SELECT p.item_key AS key, p.space_key, p.mentor_id, p.title, "
    "p.why, p.detail, p.stage, p.category, p.roadmap_stage_key, "
    "p.owner_team_key AS owner_team, p.source_team, p.priority, "
    "p.sort_order, p.gate, p.evidence_ref, p.stage_evidence, "
    "p.board_task_key, p.dispatched_at, p.completed_at, "
    "p.completion_evidence, p.discuss_thread_key, "
    "p.last_discussed_at, p.updated_at, t.status AS board_status, "
    "t.progress_pct AS board_progress, "
    # 0054: canonical Ready = board task is_ready + Waiting;
    # stage='ready' সেই task-এরই pipeline দৃশ্য, আলাদা সংজ্ঞা নয়।
    "t.is_ready AS board_is_ready "
    "FROM project_next_steps p "
    "LEFT JOIN tasks t ON t.tenant_id = p.tenant_id "
    "AND t.task_key = p.board_task_key "
    "ORDER BY p.space_key, p.sort_order, p.item_key")


# 0054 canonical Ready: শুধু is_ready=true + Waiting status।
# আগে অনুমোদন-অপেক্ষা মানেই "ready" ছিল (তৃতীয় সংজ্ঞা) — এখন
# is_ready ছাড়া awaiting = planning (queue), Ready নয়।
_TASK_STAGE = {"পাওয়া": "queued", "planning": "planning",
               "অনুমোদন-অপেক্ষা": "planning", "চলছে": "running",
               "verification": "running", "blocked": "blocked",
               "parked": "parked", "সম্পন্ন": "done"}
_WAITING_STATUSES = ("পাওয়া", "planning", "অনুমোদন-অপেক্ষা")


def _task_stage(task):
    """Board task -> next-step stage; Ready শুধু canonical পথে।"""
    if task.get("is_ready") and task.get("status") in _WAITING_STATUSES:
        return "ready"
    return _TASK_STAGE.get(task.get("status"), "queued")


def fetch_project_next_steps(principal=None, view=None):
    """{projects:[...], generated_at}; DB ব্যর্থ হলে None (503)।

    Adiba view: Mentor 01/02/03 next-step pipeline (0028 অপরিবর্তিত)।
    অন্য tenant view / agent principal (0032): সেই tenant-এর নিজের
    project registry (spaces) + নিজের board task-ই item — mentor
    project অন্যের ঘরে দেখানো নয়, নিজের project খালিও নয়।
    """
    principal = principal or OWNER_PRINCIPAL
    effective = view or principal["tenant"]
    if effective not in (API_TENANT, "all"):
        payload = _run_queries(
            {"_projects": DASH_QUERIES["tenant_projects"],
             "_tasks": BOARD_QUERIES["tasks"]},
            principal, effective)
        if payload is None:
            return None
        tasks = payload.pop("_tasks", [])
        out = []
        for proj in payload.pop("_projects", []):
            items, completed = [], []
            for task in tasks:
                if task.get("space_key") != proj["space_key"]:
                    continue
                item = {
                    "key": task["task_key"], "space_key":
                    proj["space_key"], "mentor_id": None,
                    "title": task["title"],
                    "stage": _task_stage(task),
                    "board_status": task["status"],
                    "board_is_ready": bool(task.get("is_ready")),
                    "board_progress": task.get("progress_pct"),
                    "board_task_key": task["task_key"],
                    "priority": task.get("priority"),
                    "gate": task.get("gate"),
                    "evidence_ref": task.get("evidence_link"),
                    "updated_at": task.get("updated_at"),
                    "tenant_id": task.get("tenant_id")}
                (completed if item["stage"] == "done"
                 else items).append(item)
            counts = {stage: 0 for stage in NEXT_STEP_STAGES}
            for item in items + completed:
                counts[item["stage"]] += 1
            total = len(items) + len(completed)
            out.append({
                "space_key": proj["space_key"], "mentor_id": None,
                "name": proj["name"], "tenant_id": proj["tenant_id"],
                "items": items, "completed": completed,
                "completed_count": len(completed),
                "progress": {
                    "next_done": len(completed),
                    "next_total": total,
                    "next_pct": (round(len(completed) / total * 100)
                                 if total else None),
                    "stage_counts": counts}})
        # Canonical Ready মোট (0054): Home/Kanban-এর একই সংখ্যা।
        ready_total = sum(1 for t in tasks if _task_stage(t) == "ready")
        return {"projects": out, "tenant_view": effective,
                "ready_total": ready_total,
                "ready_definition": "tasks.is_ready + Waiting status",
                "generated_at": payload.get("generated_at")}
    payload = _run_queries(
        {"_items": NEXT_STEPS_QUERY,
         "_ready": ("SELECT count(*)::int AS ready_total FROM tasks "
                    "WHERE is_ready AND status IN "
                    "('পাওয়া','planning','অনুমোদন-অপেক্ষা')")},
        principal, principal["tenant"])
    if payload is None:
        return None
    rows = payload.pop("_items", [])
    ready_rows = payload.pop("_ready", []) or []
    ready_total = (ready_rows[0].get("ready_total")
                   if ready_rows else None)
    projects = {}
    for row in rows:
        space = row.get("space_key")
        # Alex 2026-12-06 02:47: Discovery clone mentor project
        # (mentor-<candidate>) mentor projects-এরই অংশ, system নয়।
        if not (isinstance(space, str)
                and re.fullmatch(r"mentor-[a-z0-9]+(?:-[a-z0-9]+)*",
                                 space)):
            continue
        proj = projects.setdefault(space, {
            "space_key": space, "mentor_id": row.get("mentor_id"),
            "items": [], "completed": []})
        if row.get("stage") == "done":
            proj["completed"].append(row)
        else:
            proj["items"].append(row)
    out = []
    core = ("mentor-01", "mentor-02", "mentor-03")
    for space in core + tuple(s for s in projects if s not in core):
        proj = projects.get(space)
        if proj is None:
            continue
        counts = {stage: 0 for stage in NEXT_STEP_STAGES}
        for row in proj["items"] + proj["completed"]:
            if row.get("stage") in counts:
                counts[row["stage"]] += 1
        total = len(proj["items"]) + len(proj["completed"])
        proj["completed_count"] = len(proj["completed"])
        proj["progress"] = {
            "next_done": len(proj["completed"]),
            "next_total": total,
            "next_pct": (round(len(proj["completed"]) / total * 100)
                         if total else None),
            "stage_counts": counts}
        out.append(proj)
    # next_steps_ready = stage='ready' item (canonical board Ready-র
    # subset, 0054); ready_total = পুরো board Ready (Home/Kanban)।
    return {"projects": out, "ready_total": ready_total,
            "next_steps_ready": sum(
                1 for r in rows if r.get("stage") == "ready"),
            "ready_definition": "tasks.is_ready + Waiting status",
            "generated_at": payload.get("generated_at")}


def submit_project_next_step_dispatch(item_key, principal=None):
    """(status, payload) — সরু SECURITY DEFINER
    dispatch_project_next_step()। Handler owner-kind gate দেয়; DB
    দরজাও app.actor='Alex' + Ready-only বাঁধে।"""
    conn = db_connect()
    if conn is None:
        return 503, {"error": "db unavailable"}
    try:
        cur = conn.cursor()
        cur.execute("SET LOCAL statement_timeout = '5s'")
        principal = principal or OWNER_PRINCIPAL
        _set_tenant_context(cur, principal["tenant"], principal["actor"])
        cur.execute("SELECT dispatch_project_next_step(%s)", (item_key,))
        result = cur.fetchone()[0]
        conn.commit()
        cur.close()
        if isinstance(result, str):
            result = json.loads(result)
        return 200, {"ok": True, "result": result}
    except Exception as exc:
        try:
            conn.rollback()
        except Exception:
            pass
        msg = str(exc)
        if "owner_only" in msg or "owner_view_read_only" in msg:
            return 403, {"error": "শুধু Alex owner session"}
        if "next_step_not_found" in msg:
            return 404, {"error": "next step পাওয়া যায়নি"}
        if "next_step_not_ready" in msg:
            return 409, {"error": "item এখনো Ready নয় — Research, "
                                   "Analysis, Planning শেষ হলে dispatch"}
        if "invalid_item_key" in msg:
            return 400, {"error": "item_key ঠিক নয়"}
        sys.stderr.write(
            f"dispatch_project_next_step ব্যর্থ: {type(exc).__name__}\n")
        return 503, {"error": "db unavailable"}
    finally:
        try:
            _close_db(conn)
        except Exception:
            pass


# --- Dashboard automation ধাপ ১+২ (0030, Alex 2026-12-05 ~22:56) ---------
# Trigger engine ops/worker-এ (run_automation_triggers, adiba_api-কে
# EXECUTE নয়); API-তে শুধু Alex-এর দুটো সরু দরজা: quick dispatch +
# pause kill-switch। Tier C কখনো auto নয় — DB দরজাই gate বাঁধে।
def _automation_call(sql, params, principal, errors):
    """(status, payload) — সরু SECURITY DEFINER দরজা দিয়েই লেখা।"""
    conn = db_connect()
    if conn is None:
        return 503, {"error": "db unavailable"}
    try:
        cur = conn.cursor()
        cur.execute("SET LOCAL statement_timeout = '5s'")
        _set_tenant_context(cur, principal["tenant"], principal["actor"])
        cur.execute(sql, params)
        result = cur.fetchone()[0]
        conn.commit()
        cur.close()
        if isinstance(result, str):
            result = json.loads(result)
        return 200, {"ok": True, "result": result}
    except Exception as exc:
        try:
            conn.rollback()
        except Exception:
            pass
        msg = str(exc)
        for needle, status, text in errors:
            if needle in msg:
                return status, {"error": text}
        sys.stderr.write(
            f"automation door ব্যর্থ: {type(exc).__name__}\n")
        return 503, {"error": "db unavailable"}
    finally:
        try:
            _close_db(conn)
        except Exception:
            pass


def submit_quick_dispatch(title, detail, team_key, priority, list_key,
                          principal=None):
    principal = principal or OWNER_PRINCIPAL
    return _automation_call(
        "SELECT quick_dispatch_task(%s, %s, %s, %s, %s)",
        (title, detail, team_key, priority, list_key), principal,
        [("owner_only", 403, "শুধু Alex owner session"),
         ("owner_view_read_only", 403, "শুধু Alex owner session"),
         ("secret_like_text", 400,
          "secret-ধাঁচের লেখা board-এ রাখা যাবে না"),
         ("team_not_found", 404, "team পাওয়া যায়নি"),
         ("list_not_found", 404, "list পাওয়া যায়নি"),
         # DB title guard (0070) backstop: API pre-check পেরিয়ে
         # গেলেও UI-তে পরিষ্কার বার্তা, "db unavailable" নয়।
         ("title professional English only", 400,
          TITLE_ENGLISH_ERROR),
         ("invalid_", 400, "dispatch input ঠিক নয়")])


def submit_automation_pause(paused, reason, principal=None):
    principal = principal or OWNER_PRINCIPAL
    return _automation_call(
        "SELECT set_automation_pause(%s, %s)", (paused, reason),
        principal,
        [("owner_only", 403, "শুধু Alex owner session"),
         ("owner_view_read_only", 403, "শুধু Alex owner session"),
         ("invalid_", 400, "pause input ঠিক নয়")])


# --- Mentor Discovery candidate DB + clone (0065, Alex 2026-12-06) ---
# Candidate সত্য DB-তে; dashboard curated array শুধু offline fallback।
# Clone client থেকে শুধু candidate_key নেয় — mentor তথ্য DB row থেকে,
# তাই browser বানানো নাম/score ঢোকাতে পারে না। এক transaction-এ
# project/list/team/coordinator/chat thread/board task+chain; folder
# scaffold ও Muse side chat subtask dispatch (receipt-এ pending)।
_MENTOR_DISCOVERY_SQL = (
    "SELECT candidate_key AS key, name, channel, "
    "channel_url AS \"channelUrl\", website, style, instruments, "
    "timeframes, background, core_strategy AS \"coreStrategy\", "
    "automation_fit AS \"automationFit\", "
    "reputation_evidence AS reputation, resources, "
    "red_flags AS \"redFlags\", scores, "
    "score_reasons AS \"scoreReasons\", total_score AS total, chance, "
    "photo_src, photo_kind, status, rank_position, source_ref, "
    "last_researched_at, cloned_mentor_id, cloned_project_key, "
    "cloned_board_task_key, cloned_chat_thread_key, cloned_at, "
    "updated_at FROM mentor_discovery_candidates "
    "WHERE status <> 'rejected' "
    "ORDER BY CASE status WHEN 'shortlisted' THEN 0 ELSE 1 END, "
    "rank_position NULLS LAST, total_score DESC, candidate_key "
    "LIMIT 50")
_MENTOR_REFRESH_SQL = (
    "SELECT run_key, scheduled_for, status, board_task_key, "
    "candidate_count_before, candidate_count_after, summary, "
    "evidence_ref, started_at, completed_at, updated_at "
    "FROM mentor_discovery_refresh_runs "
    "ORDER BY scheduled_for DESC LIMIT 1")


def fetch_mentor_discovery_candidates(principal=None):
    """{candidates, refresh, tenant}; DB ব্যর্থ হলে None (503)।"""
    principal = principal or OWNER_PRINCIPAL
    conn = db_connect()
    if conn is None:
        return None
    try:
        cur = conn.cursor()
        cur.execute("SET LOCAL statement_timeout = '3s'")
        _set_tenant_context(cur, principal["tenant"],
                            principal["actor"])
        cur.execute(_MENTOR_DISCOVERY_SQL)
        cols = [d[0] for d in cur.description]
        candidates = []
        for row in cur.fetchall():
            item = dict(zip(cols, row))
            item["photo"] = {"src": item.pop("photo_src"),
                             "kind": item.pop("photo_kind")}
            candidates.append(item)
        cur.execute(_MENTOR_REFRESH_SQL)
        cols = [d[0] for d in cur.description]
        row = cur.fetchone()
        refresh = dict(zip(cols, row)) if row else None
        cur.close()
        # Cloned exclusion (Alex 2026-12-06 14:28): main discovery
        # count শুধু shortlisted; cloning/cloned আলাদা count-এ —
        # frontend main grid-এ cloned দেখায় না, আলাদা section-এ।
        counts = {
            "shortlisted": sum(
                1 for c in candidates
                if c.get("status") == "shortlisted"),
            "cloned": sum(
                1 for c in candidates
                if c.get("status") in ("cloning", "cloned")),
            "total": len(candidates)}
        return {"ok": True, "candidates": candidates,
                "counts": counts,
                "refresh": refresh, "tenant": principal["tenant"],
                "source": "db"}
    except Exception as exc:
        sys.stderr.write(
            "fetch_mentor_discovery_candidates ব্যর্থ: "
            f"{type(exc).__name__}\n")
        return None
    finally:
        try:
            _close_db(conn)
        except Exception:
            pass


def submit_mentor_clone(candidate_key, principal=None):
    principal = principal or OWNER_PRINCIPAL
    return _automation_call(
        "SELECT clone_mentor_candidate(%s)", (candidate_key,),
        principal,
        [("owner_only", 403, "শুধু Alex owner session"),
         ("owner_view_read_only", 403, "শুধু Alex owner session"),
         ("candidate_not_found", 404, "candidate পাওয়া যায়নি"),
         ("candidate_rejected", 409, "candidate rejected — clone নয়"),
         ("invalid_", 400, "candidate_key ঠিক নয়")])


# --- Strategy Discovery candidate DB + clone (0066, Alex 2026-12-06) --
# Mentor Discovery (0065) pattern; toggle data contract planning doc
# teams/project-delivery/STRATEGY-DISCOVERY-SYSTEM-PLANNING-2026-12-06.md
# Clone client থেকে শুধু candidate_key — strategy তথ্য DB row থেকে।
_STRATEGY_DISCOVERY_SQL = (
    "SELECT candidate_key AS id, name, author, source_url, style, "
    "instruments, timeframes, logic_summary, result_evidence, "
    "evidence_status, resources, why_us, scores, score_reasons, "
    "total_score AS score, red_flags, automation_fit, "
    "system_alignment, license, status, rank_position AS rank, "
    "source_ref, last_researched_at, cloned_project_key, "
    "cloned_board_task_key, cloned_chat_thread_key, cloned_at, "
    "updated_at FROM strategy_discovery_candidates "
    "WHERE status <> 'rejected' "
    "ORDER BY CASE status WHEN 'shortlisted' THEN 0 ELSE 1 END, "
    "rank_position NULLS LAST, total_score DESC, candidate_key "
    "LIMIT 50")
_STRATEGY_REFRESH_SQL = (
    "SELECT run_key, scheduled_for, status, board_task_key, "
    "candidate_count_before, candidate_count_after, summary, "
    "evidence_ref, started_at, completed_at, updated_at "
    "FROM strategy_discovery_refresh_runs "
    "ORDER BY scheduled_for DESC LIMIT 1")
_STRATEGY_SCORE_KEYS = ("clarity", "evidence", "fit", "resources",
                        "alignment")

# Problem/Decision Registry (0069, Alex 2026-12-06 04:06): summary
# aggregate SQL থেকে (capped payload থেকে গণনা নয় — dashboard
# counts-truth defect-এর পুনরাবৃত্তি নয়), entries সব field, LIMIT
# নেই। decisions_working = decision + fixed-verified; problems_fixed
# = problem + fixed-verified।
_PROBLEM_REGISTRY_SUMMARY_SQL = (
    "SELECT count(*) AS total, "
    "count(*) FILTER (WHERE status='open') AS open, "
    "count(*) FILTER (WHERE status='fixing') AS fixing, "
    "count(*) FILTER (WHERE status='fixed-verified') "
    "AS fixed_verified, "
    "count(*) FILTER (WHERE status='recurred') AS recurred, "
    "count(*) FILTER (WHERE kind='decision') AS decisions_total, "
    "count(*) FILTER (WHERE kind='decision' "
    "AND status='fixed-verified') AS decisions_working, "
    "count(*) FILTER (WHERE kind='problem') AS problems_total, "
    "count(*) FILTER (WHERE kind='problem' "
    "AND status='fixed-verified') AS problems_fixed, "
    "count(*) FILTER (WHERE kind='problem' "
    "AND severity='critical' AND status<>'fixed-verified') "
    "AS problems_critical_open, "
    "count(*) FILTER (WHERE kind='problem' "
    "AND severity='high' AND status<>'fixed-verified') "
    "AS problems_high_open, "
    "count(*) FILTER (WHERE kind='problem' "
    "AND severity='medium' AND status<>'fixed-verified') "
    "AS problems_medium_open, "
    "count(*) FILTER (WHERE kind='problem' "
    "AND severity='low' AND status<>'fixed-verified') "
    "AS problems_low_open "
    "FROM problem_decision_registry")
_PROBLEM_REGISTRY_ENTRIES_SQL = (
    "SELECT id, tenant_id, entry_key AS key, kind, title, source, "
    "description, "
    "root_cause, permanent_fix, automation_proof, verify_command, "
    "check_key, last_verified_at, last_verify_result, verify_due_at, "
    "recurrence_count, owner_team, status, severity, "
    "created_at, updated_at "
    "FROM problem_decision_registry "
    "ORDER BY CASE status WHEN 'recurred' THEN 0 WHEN 'open' THEN 1 "
    "WHEN 'fixing' THEN 2 ELSE 3 END, updated_at DESC, entry_key")


def fetch_problem_registry(principal=None):
    """{summary, entries, tenant}; DB ব্যর্থ হলে None (503)।"""
    principal = principal or OWNER_PRINCIPAL
    conn = db_connect()
    if conn is None:
        return None
    try:
        cur = conn.cursor()
        cur.execute("SET LOCAL statement_timeout = '3s'")
        _set_tenant_context(cur, principal["tenant"],
                            principal["actor"])
        cur.execute(_PROBLEM_REGISTRY_SUMMARY_SQL)
        cols = [d[0] for d in cur.description]
        summary = dict(zip(cols, cur.fetchone()))
        cur.execute(_PROBLEM_REGISTRY_ENTRIES_SQL)
        cols = [d[0] for d in cur.description]
        entries = [dict(zip(cols, row)) for row in cur.fetchall()]
        cur.close()
        return {"ok": True, "summary": summary, "entries": entries,
                "tenant": principal["tenant"], "source": "db"}
    except Exception as exc:
        sys.stderr.write(
            "fetch_problem_registry ব্যর্থ: "
            f"{type(exc).__name__}\n")
        return None
    finally:
        try:
            _close_db(conn)
        except Exception:
            pass


# Live Task Flow (Alex 2026-12-06 14:08; planning
# teams/frontend/LIVE-TASK-FLOW-PAGE-PLANNING-2026-12-06.md;
# checker PASS WITH CONDITIONS C1-C7 binding)।
# C6 scope (Alex correction 2026-12-06 14:24): canvas-এ শুধু not-done
# কাজ (gate pass হয়ে সম্পন্ন না হওয়া পর্যন্ত node canvas-এ); সম্পন্ন
# কাজ canvas থেকে সরে "Completed today" dropdown-এ (completed_at আজ,
# Asia/Dhaka দিন)। Canvas newest-first (updated_at DESC), limit
# default 30 max 60। C1: chain_events-এ per-hop team
# field নেই — actor→team mapping শুধু registry থেকে: agents.name→
# team, team_aliases/teams.name/team_key মিললে সেই team, 'Adiba'
# explicit CEO/Pilot (C3); না মিললে None (frontend "team unknown",
# initials avatar) — বর্তমান assignee_team কোনো hop-এ বসে না।
# C2 branch: schema-তে help/branch event নেই; deterministic নিয়ম
# frontend-এ (note-এ explicit 'branch:'/'help:' prefix অথবা একই
# from_actor থেকে আগের to_actor-তে ফেরত না গিয়ে নতুন to_actor-এ
# dispatch/handoff যখন আগের hop এখনো submit/report করেনি — নিয়ম
# dashboard.js taskFlowNodes-এ লিখিত, অনুমানে branch নয়)।
TASK_FLOW_DEFAULT_LIMIT = 30
TASK_FLOW_MAX_LIMIT = 60
_TASK_FLOW_TASKS_SQL = (
    "SELECT t.id, t.tenant_id, t.task_key, t.title, t.status, "
    "t.assignee_team, t.assignee_agent, t.team_id, "
    "tm.name AS canonical_team, t.device, t.gate, t.priority, "
    "t.progress_pct, t.evidence_link, t.created_at, t.started_at, "
    "t.completed_at, t.blocked_at, t.updated_at, t.waiting_on "
    "FROM tasks t "
    "LEFT JOIN teams tm ON tm.team_key = t.team_id "
    "AND tm.tenant_id = t.tenant_id "
    "WHERE t.status <> 'সম্পন্ন' "
    "ORDER BY t.updated_at DESC, t.task_key LIMIT %s")
# Completed today (Asia/Dhaka calendar day) for the dropdown; done
# work leaves the canvas. completed_at is timestamptz; the Dhaka
# day bounds are computed in SQL so no client clock is trusted.
_TASK_FLOW_COMPLETED_TODAY_SQL = (
    "SELECT t.task_key, t.title, t.status, t.assignee_team, "
    "t.assignee_agent, tm.name AS canonical_team, t.progress_pct, "
    "t.evidence_link, t.created_at, t.started_at, t.completed_at, "
    "t.updated_at, count(*) OVER () AS total_count "
    "FROM tasks t "
    "LEFT JOIN teams tm ON tm.team_key = t.team_id "
    "AND tm.tenant_id = t.tenant_id "
    "WHERE t.status = 'সম্পন্ন' AND t.completed_at >= "
    "(date_trunc('day', now() AT TIME ZONE 'Asia/Dhaka') "
    "AT TIME ZONE 'Asia/Dhaka') "
    "AND t.completed_at < "
    "((date_trunc('day', now() AT TIME ZONE 'Asia/Dhaka') "
    "+ interval '1 day') AT TIME ZONE 'Asia/Dhaka') "
    "ORDER BY t.completed_at DESC, t.task_key LIMIT 100")
_TASK_FLOW_EVENTS_SQL = (
    "SELECT c.task_id, c.event_key, c.from_actor, c.to_actor, "
    "c.event_type, left(coalesce(c.note,''), 300) AS note, "
    "c.occurred_at FROM chain_events c "
    "WHERE c.task_id = ANY(%s::uuid[]) "
    "ORDER BY c.occurred_at ASC, c.event_key LIMIT 2000")


def _norm_actor(value):
    return " ".join(str(value or "").strip().lower().split())


def _actor_team_map(cur):
    """Registry lookup: normalized actor/team/alias -> team name."""
    mapping = {"adiba": "CEO / Pilot", "alex": "Owner",
               # Jamal = work harness/dispatcher (Alex 2026-12-05),
               # Project Delivery Office-এর routing ভূমিকা।
               "jamal": "Project Delivery Office"}
    cur.execute("SELECT team_key, name FROM teams LIMIT 300")
    team_names = {}
    for team_key, name in cur.fetchall():
        team_names[team_key] = name
        mapping[_norm_actor(name)] = name
        mapping[_norm_actor(team_key)] = name
        mapping[_norm_actor(str(team_key).replace("-", " "))] = name
    cur.execute("SELECT alias_normalized, team_key FROM team_aliases "
                "LIMIT 1000")
    for alias, team_key in cur.fetchall():
        if team_key in team_names:
            mapping[_norm_actor(alias)] = team_names[team_key]
    cur.execute("SELECT name, team_key FROM agents LIMIT 1000")
    for name, team_key in cur.fetchall():
        if team_key in team_names:
            mapping.setdefault(_norm_actor(name), team_names[team_key])
    return mapping


def _resolve_actor_team(team_map, actor):
    """Exact registry match; else longest registry team/alias name
    contained in the actor string (e.g. '<Team> Replica 2',
    '<Team> Lead'). Deterministic, registry-only; no match -> None
    (frontend: initials + 'team unknown', C1)."""
    norm = _norm_actor(actor)
    if not norm:
        return None
    if norm in team_map:
        return team_map[norm]
    best = None
    for key, team in team_map.items():
        if len(key) >= 5 and key in norm:
            if best is None or len(key) > len(best[0]):
                best = (key, team)
    return best[1] if best else None


def fetch_task_flow(principal=None, view=None, limit=None):
    """{ok, server_time, limit, tasks:[{..., events:[...]}]};
    DB ব্যর্থ হলে None (503)। RLS: _view_context + tenant context,
    board-এর একই দেয়াল।"""
    principal = principal or OWNER_PRINCIPAL
    try:
        limit = int(limit)
    except (TypeError, ValueError):
        limit = TASK_FLOW_DEFAULT_LIMIT
    limit = max(1, min(TASK_FLOW_MAX_LIMIT, limit))
    tenant_ctx, owner_view = _view_context(principal, view)
    conn = db_connect()
    if conn is None:
        return None
    try:
        cur = conn.cursor()
        cur.execute("SET LOCAL statement_timeout = '3s'")
        _set_tenant_context(cur, tenant_ctx, principal["actor"],
                            owner_view)
        team_map = _actor_team_map(cur)
        cur.execute(_TASK_FLOW_TASKS_SQL, (limit,))
        cols = [d[0] for d in cur.description]
        tasks = [dict(zip(cols, row)) for row in cur.fetchall()]
        events_by_task = {}
        if tasks:
            cur.execute(_TASK_FLOW_EVENTS_SQL,
                        ([t["id"] for t in tasks],))
            ecols = [d[0] for d in cur.description]
            for row in cur.fetchall():
                ev = dict(zip(ecols, row))
                ev["from_team"] = _resolve_actor_team(
                    team_map, ev.get("from_actor"))
                ev["to_team"] = _resolve_actor_team(
                    team_map, ev.get("to_actor"))
                events_by_task.setdefault(
                    ev.pop("task_id"), []).append(ev)
        for task in tasks:
            task["events"] = events_by_task.get(task.pop("id"), [])
        cur.execute(_TASK_FLOW_COMPLETED_TODAY_SQL)
        ccols = [d[0] for d in cur.description]
        completed_today = [dict(zip(ccols, row))
                           for row in cur.fetchall()]
        completed_total = (completed_today[0].pop("total_count")
                           if completed_today else 0)
        for row in completed_today[1:]:
            row.pop("total_count", None)
        cur.close()
        return {"ok": True,
                "server_time": datetime.datetime.now(
                    datetime.timezone.utc).isoformat(),
                "limit": limit, "count": len(tasks),
                "completed_today": completed_today,
                "completed_today_count": completed_total,
                "retention": "canvas: open (not-done) tasks only, "
                             "newest-first; completed today "
                             "(Asia/Dhaka) in dropdown",
                "tasks": tasks, "source": "db"}
    except Exception as exc:
        sys.stderr.write(
            "fetch_task_flow ব্যর্থ: " f"{type(exc).__name__}\n")
        return None
    finally:
        try:
            _close_db(conn)
        except Exception:
            pass


# Founder Next Moves (0074+0082, Alex 2026-12-06 04:44/05:26):
# founder ও mentor আলাদা scope, প্রতিটিতে 15 active slot;
# dispatch/complete-এ scope pool থেকে refill DB দরজাতেই।
# Mentor card verified-ready plan (strategy validated দাবি নয়)।
NEXT_MOVE_SCOPES = ("founder", "mentor")
_NEXT_MOVES_CARD_SQL = (
    "SELECT id, card_key, card_key AS key, title, why_now, "
    "expected_outcome, category, owner_team_key, owner_team, "
    "difficulty, expected_minutes, gate, status, "
    "(status = 'ticked') AS ticked, score, source_basis, "
    "scope, mentor_project, roadmap_stage, goal_link, "
    "validation_status, validation_basis, "
    "board_task_key, created_at, updated_at, acted_at, "
    "completed_at FROM founder_next_moves ")
_NEXT_MOVES_COUNTS_SQL = (
    "SELECT count(*) FILTER (WHERE status IN ('active','ticked')) "
    "AS active_count, "
    "count(*) FILTER (WHERE status = 'pool') AS pool_count, "
    "count(*) FILTER (WHERE status = 'dispatched') "
    "AS dispatched_count, "
    "count(*) FILTER (WHERE status = 'completed') "
    "AS completed_count, count(*) AS total "
    "FROM founder_next_moves WHERE scope = %s")
_NEXT_MOVE_ERRORS = [
    ("owner_only", 403, "শুধু Alex owner session"),
    ("owner_view_read_only", 403, "শুধু Alex owner session"),
    ("card_not_found", 404, "card পাওয়া যায়নি"),
    ("card_not_active", 409, "card এখন active নয়"),
    ("card_locked", 409, "acted card বদলানো যাবে না"),
    ("team_not_found", 404, "team পাওয়া যায়নি"),
    ("list_not_found", 404, "list পাওয়া যায়নি"),
    ("invalid_", 400, "card input ঠিক নয়"),
]


def fetch_next_moves(principal=None, scope="founder"):
    """Scope-wise {active, completed, dispatched, pool_count};
    DB ব্যর্থ হলে None (503)। Active slot ঠিক ১৫ পর্যন্ত।"""
    if scope not in NEXT_MOVE_SCOPES:
        return None
    principal = principal or OWNER_PRINCIPAL
    conn = db_connect()
    if conn is None:
        return None
    try:
        cur = conn.cursor()
        cur.execute("SET LOCAL statement_timeout = '3s'")
        _set_tenant_context(cur, principal["tenant"],
                            principal["actor"])
        cur.execute(_NEXT_MOVES_COUNTS_SQL, (scope,))
        cols = [d[0] for d in cur.description]
        counts = dict(zip(cols, cur.fetchone()))
        cur.execute(_NEXT_MOVES_CARD_SQL
                    + "WHERE scope = %s "
                      "AND status IN ('active','ticked') "
                      "ORDER BY score DESC, created_at ASC, "
                      "card_key ASC LIMIT 15", (scope,))
        cols = [d[0] for d in cur.description]
        active = [dict(zip(cols, row)) for row in cur.fetchall()]
        cur.execute(_NEXT_MOVES_CARD_SQL
                    + "WHERE scope = %s AND status = 'completed' "
                      "ORDER BY completed_at DESC NULLS LAST, "
                      "card_key ASC LIMIT 20", (scope,))
        cols = [d[0] for d in cur.description]
        completed = [dict(zip(cols, row))
                     for row in cur.fetchall()]
        cur.execute(_NEXT_MOVES_CARD_SQL
                    + "WHERE scope = %s AND status = 'dispatched' "
                      "ORDER BY acted_at DESC NULLS LAST, "
                      "card_key ASC LIMIT 20", (scope,))
        cols = [d[0] for d in cur.description]
        dispatched = [dict(zip(cols, row))
                      for row in cur.fetchall()]
        cur.close()
        return {"ok": True, "scope": scope, "active": active,
                "completed": completed, "dispatched": dispatched,
                "active_count": counts["active_count"],
                "pool_count": counts["pool_count"],
                "pool_low": counts["pool_count"] < 10,
                "target": 15, "counts": counts,
                "tenant": principal["tenant"], "source": "db"}
    except Exception as exc:
        sys.stderr.write(
            "fetch_next_moves ব্যর্থ: "
            f"{type(exc).__name__}\n")
        return None
    finally:
        try:
            _close_db(conn)
        except Exception:
            pass


def submit_next_move_dispatch(card_key, principal=None):
    principal = principal or OWNER_PRINCIPAL
    return _automation_call(
        "SELECT dispatch_founder_next_move(%s)", (card_key,),
        principal, _NEXT_MOVE_ERRORS)


def submit_next_move_dispatch_many(card_keys, principal=None):
    principal = principal or OWNER_PRINCIPAL
    return _automation_call(
        "SELECT dispatch_many_founder_next_moves(%s::text[])",
        (card_keys,), principal, _NEXT_MOVE_ERRORS)


def submit_next_move_tick(card_key, ticked, principal=None):
    principal = principal or OWNER_PRINCIPAL
    return _automation_call(
        "SELECT tick_founder_next_move(%s, %s)",
        (card_key, ticked), principal, _NEXT_MOVE_ERRORS)


def submit_next_move_complete(card_key, principal=None):
    principal = principal or OWNER_PRINCIPAL
    return _automation_call(
        "SELECT complete_founder_next_move(%s)", (card_key,),
        principal, _NEXT_MOVE_ERRORS)


def submit_next_move_refill(principal=None, scope=None):
    principal = principal or OWNER_PRINCIPAL
    if scope in NEXT_MOVE_SCOPES:
        return _automation_call(
            "SELECT refill_founder_next_moves_scope(%s)", (scope,),
            principal, _NEXT_MOVE_ERRORS)
    return _automation_call(
        "SELECT refill_founder_next_moves()", (),
        principal, _NEXT_MOVE_ERRORS)


def submit_next_move_card(card, principal=None):
    principal = principal or OWNER_PRINCIPAL
    return _automation_call(
        "SELECT upsert_founder_next_move(%s::jsonb)",
        (json.dumps(card),), principal, _NEXT_MOVE_ERRORS)


# Adiba Personal Kanban (0080, Alex 2026-12-06 05:15/05:17):
# Alex-Adiba sync surface; stage guard + Final evidence DB
# দরজাতেই, count aggregate SQL থেকে। Problem section একই
# registry সত্য (severityসহ) — duplicate তালিকা নয়।
ADIBA_KANBAN_STAGES = ("received", "planning", "jamal", "team",
                       "checker", "final", "monitoring")
_ADIBA_KANBAN_CARD_SQL = (
    "SELECT id, card_key, card_key AS key, title, "
    "alex_instruction, stage, board_task_key, owner_team, gate, "
    "evidence, watcher_status, watcher_note, "
    "last_watcher_check_at, stage_changed_at, completed_at, "
    "created_at, updated_at, "
    "EXTRACT(EPOCH FROM (now() - stage_changed_at))::bigint "
    "AS stage_age_seconds, "
    "EXTRACT(EPOCH FROM (now() - created_at))::bigint "
    "AS age_seconds FROM adiba_personal_tasks "
    "WHERE tenant_id = %s "
    "ORDER BY CASE stage WHEN 'received' THEN 0 "
    "WHEN 'planning' THEN 1 WHEN 'jamal' THEN 2 WHEN 'team' "
    "THEN 3 WHEN 'checker' THEN 4 WHEN 'final' THEN 5 ELSE 6 "
    "END, stage_changed_at ASC, card_key ASC")
_ADIBA_KANBAN_COUNTS_SQL = (
    "SELECT count(*) AS total, "
    + ", ".join(
        "count(*) FILTER (WHERE stage='%s') AS %s" % (s, s)
        for s in ADIBA_KANBAN_STAGES)
    + ", count(*) FILTER (WHERE watcher_status='broken') "
      "AS watcher_broken FROM adiba_personal_tasks "
      "WHERE tenant_id = %s")
_ADIBA_KANBAN_ERRORS = [
    ("owner_only", 403, "শুধু Alex owner session"),
    ("owner_view_read_only", 403, "শুধু Alex owner session"),
    ("card_not_found", 404, "card পাওয়া যায়নি"),
    ("board_task_not_found", 404, "board task পাওয়া যায়নি"),
    ("card_exists", 409, "card আগেই আছে"),
    ("problem_exists", 409, "problem আগেই আছে"),
    ("evidence_required", 409,
     "Final-এ evidence বাধ্যতামূলক"),
    ("invalid_transition", 409, "stage transition ঠিক নয়"),
    ("invalid_", 400, "input ঠিক নয়"),
]


def fetch_adiba_kanban(principal=None):
    """{stages, columns, cards, counts}; DB ব্যর্থ হলে None।"""
    principal = principal or OWNER_PRINCIPAL
    conn = db_connect()
    if conn is None:
        return None
    try:
        cur = conn.cursor()
        cur.execute("SET LOCAL statement_timeout = '3s'")
        _set_tenant_context(cur, principal["tenant"],
                            principal["actor"])
        # adiba_api ops বলে RLS bypass হতে পারে — tenant filter
        # explicit (অন্য tenant card এই surface-এ নয়)।
        cur.execute(_ADIBA_KANBAN_COUNTS_SQL,
                    (principal["tenant"],))
        cols = [d[0] for d in cur.description]
        counts = dict(zip(cols, cur.fetchone()))
        cur.execute(_ADIBA_KANBAN_CARD_SQL, (principal["tenant"],))
        cols = [d[0] for d in cur.description]
        cards = [dict(zip(cols, row)) for row in cur.fetchall()]
        cur.close()
        columns = {stage: [] for stage in ADIBA_KANBAN_STAGES}
        for card in cards:
            columns[card["stage"]].append(card)
        return {"ok": True, "stages": list(ADIBA_KANBAN_STAGES),
                "columns": columns, "cards": cards,
                "counts": counts, "tenant": principal["tenant"],
                "source": "db"}
    except Exception as exc:
        sys.stderr.write(
            "fetch_adiba_kanban ব্যর্থ: "
            f"{type(exc).__name__}\n")
        return None
    finally:
        try:
            _close_db(conn)
        except Exception:
            pass


def fetch_adiba_kanban_problems(principal=None):
    """Problem section: registry problem entry + severity counts;
    DB ব্যর্থ হলে None।"""
    payload = fetch_problem_registry(principal)
    if payload is None:
        return None
    problems = [e for e in payload["entries"]
                if e["kind"] == "problem"
                and e.get("tenant_id", payload["tenant"])
                == payload["tenant"]]
    # severity ক্রম: critical আগে, তারপর status জরুরিত্ব।
    sev_rank = {"critical": 0, "high": 1, "medium": 2, "low": 3}
    status_rank = {"recurred": 0, "open": 1, "fixing": 2,
                   "fixed-verified": 3}
    problems.sort(key=lambda e: (
        status_rank.get(e["status"], 4),
        sev_rank.get(e.get("severity"), 4)))
    counts = {"total": len(problems)}
    for sev in ("critical", "high", "medium", "low"):
        counts[sev + "_open"] = sum(
            1 for e in problems if e.get("severity") == sev
            and e["status"] != "fixed-verified")
    for st in ("open", "fixing", "fixed-verified", "recurred"):
        counts[st.replace("-", "_")] = sum(
            1 for e in problems if e["status"] == st)
    return {"ok": True, "problems": problems, "counts": counts,
            "summary": payload["summary"],
            "tenant": payload["tenant"], "source": "db"}


def submit_adiba_kanban_create(card, principal=None):
    principal = principal or OWNER_PRINCIPAL
    return _automation_call(
        "SELECT create_adiba_personal_task(%s::jsonb)",
        (json.dumps(card),), principal, _ADIBA_KANBAN_ERRORS)


def submit_adiba_kanban_advance(card_key, to_stage, evidence=None,
                                board_task_key=None,
                                owner_team=None, principal=None):
    principal = principal or OWNER_PRINCIPAL
    return _automation_call(
        "SELECT advance_adiba_personal_task(%s, %s, %s, %s, %s)",
        (card_key, to_stage, evidence, board_task_key, owner_team),
        principal, _ADIBA_KANBAN_ERRORS)


def submit_adiba_kanban_watcher(card_key, status, note=None,
                                principal=None):
    principal = principal or OWNER_PRINCIPAL
    return _automation_call(
        "SELECT record_adiba_kanban_watcher(%s, %s, %s)",
        (card_key, status, note), principal, _ADIBA_KANBAN_ERRORS)


def submit_problem_create(problem, principal=None):
    principal = principal or OWNER_PRINCIPAL
    return _automation_call(
        "SELECT create_problem_registry_entry(%s::jsonb)",
        (json.dumps(problem),), principal, _ADIBA_KANBAN_ERRORS)


def fetch_strategy_discovery_candidates(principal=None):
    """{candidates, refresh, tenant}; DB ব্যর্থ হলে None (503)।"""
    principal = principal or OWNER_PRINCIPAL
    conn = db_connect()
    if conn is None:
        return None
    try:
        cur = conn.cursor()
        cur.execute("SET LOCAL statement_timeout = '3s'")
        _set_tenant_context(cur, principal["tenant"],
                            principal["actor"])
        cur.execute(_STRATEGY_DISCOVERY_SQL)
        cols = [d[0] for d in cur.description]
        candidates = []
        for row in cur.fetchall():
            item = dict(zip(cols, row))
            scores = item.pop("scores") or {}
            reasons = item.pop("score_reasons") or {}
            item["score_breakdown"] = {
                key: {"score": scores.get(key),
                      "reason": reasons.get(key)}
                for key in _STRATEGY_SCORE_KEYS}
            candidates.append(item)
        cur.execute(_STRATEGY_REFRESH_SQL)
        cols = [d[0] for d in cur.description]
        row = cur.fetchone()
        refresh = dict(zip(cols, row)) if row else None
        cur.close()
        return {"ok": True, "candidates": candidates,
                "refresh": refresh, "tenant": principal["tenant"],
                "source": "db"}
    except Exception as exc:
        sys.stderr.write(
            "fetch_strategy_discovery_candidates failed: "
            f"{type(exc).__name__}\n")
        return None
    finally:
        try:
            _close_db(conn)
        except Exception:
            pass


def submit_strategy_clone(candidate_key, principal=None):
    principal = principal or OWNER_PRINCIPAL
    return _automation_call(
        "SELECT clone_strategy_candidate(%s)", (candidate_key,),
        principal,
        [("owner_only", 403, "owner session only"),
         ("owner_view_read_only", 403, "owner session only"),
         ("candidate_not_found", 404, "candidate not found"),
         ("candidate_rejected", 409, "candidate rejected"),
         ("invalid_", 400, "candidate_key invalid")])

# --- Repository Discovery candidate DB + dispatch (0097, Alex
# 2026-12-06; board repo-discovery-toggle-20261206) ---
# Strategy Discovery (0066) pattern; dispatch client থেকে শুধু
# candidate_key — repo তথ্য DB row থেকে। Dispatch = board task
# (Jamal routing), Demo/live/trade নয়।
_REPO_DISCOVERY_SQL = (
    "SELECT candidate_key AS id, name, owner, repo_url, category, "
    "description, stars, license, last_activity, "
    "score_total AS score, scores, score_reasons, built_strategy, "
    "evidence_status, how_it_helps, red_flags, status, rank, "
    "dispatch_status, dispatched_at, dispatched_board_task_key, "
    "source_ref, last_researched_at, updated_at "
    "FROM repo_discovery_candidates "
    "ORDER BY CASE status WHEN 'shortlisted' THEN 0 "
    "WHEN 'conditional' THEN 1 ELSE 2 END, "
    "rank NULLS LAST, score_total DESC, candidate_key "
    "LIMIT 50")
_REPO_SCORE_DIMS = (("license", 15), ("maintenance", 15),
                    ("security", 15), ("fit", 20),
                    ("evidence", 20), ("integration", 15))


def fetch_repo_discovery_candidates(principal=None):
    """{candidates, tenant}; DB ব্যর্থ হলে None (503)।"""
    principal = principal or OWNER_PRINCIPAL
    conn = db_connect()
    if conn is None:
        return None
    try:
        cur = conn.cursor()
        cur.execute("SET LOCAL statement_timeout = '3s'")
        _set_tenant_context(cur, principal["tenant"],
                            principal["actor"])
        cur.execute(_REPO_DISCOVERY_SQL)
        cols = [d[0] for d in cur.description]
        candidates = []
        for row in cur.fetchall():
            item = dict(zip(cols, row))
            scores = item.pop("scores") or {}
            reasons = item.pop("score_reasons") or {}
            item["score_breakdown"] = {
                key: {"score": scores.get(key), "max": dim_max,
                      "reason": reasons.get(key)}
                for key, dim_max in _REPO_SCORE_DIMS}
            candidates.append(item)
        cur.close()
        return {"ok": True, "candidates": candidates,
                "tenant": principal["tenant"], "source": "db"}
    except Exception as exc:
        sys.stderr.write(
            "fetch_repo_discovery_candidates failed: "
            f"{type(exc).__name__}\n")
        return None
    finally:
        try:
            _close_db(conn)
        except Exception:
            pass


def submit_repo_dispatch(candidate_key, principal=None):
    principal = principal or OWNER_PRINCIPAL
    return _automation_call(
        "SELECT dispatch_repo_candidate(%s)", (candidate_key,),
        principal,
        [("owner_only", 403, "owner session only"),
         ("owner_view_read_only", 403, "owner session only"),
         ("candidate_not_found", 404, "candidate not found"),
         ("candidate_rejected", 409, "candidate rejected"),
         ("invalid_", 400, "candidate_key invalid")])


# --- Dashboard Developer Mode Slice 1a backend (0100, Alex
# 2026-12-06 22:59; board dashboard-developer-mode-slice1a-backend-
# 20261206) --- Owner-only comment dispatch: এক transaction-এ
# comment + maker task (Frontend Team, Jamal routing) + checker
# task (আসল checker নাম, pool rotation DB দরজায়) + chain
# Alex->Adiba->Jamal + receipt। Status board task থেকে derived
# (dev_comments-এ status column নেই — একটাই সত্য)। Plus-button
# (Slice 2) kind new_section/new_page + anchor backend-এ ready।
# Tier C ভাষা হলে gate+decision card; dispatch মানেই অনুমোদন নয়।
DEV_COMMENT_KINDS = ("edit", "new_section", "new_page", "bug",
                     "motion", "text", "other")
DEV_COMMENT_CONTEXT_CAP = 4096
_DEV_IDEMPOTENCY_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9-]{7,79}")
_DEV_ANCHOR_RE = re.compile(r"(before|after):.+", re.DOTALL)
_DEV_CONTROL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
# Board status -> Alex-এর দেখা derived status (planning §৫.৩)।
DEV_STATUS_MAP = {
    "পাওয়া": ("received", "Received — planning"),
    "planning": ("planning", "Received — planning"),
    "চলছে": ("working", "Working"),
    "verification": ("checking", "Checking"),
    "সম্পন্ন": ("done", "Done"),
    "blocked": ("blocked", "Blocked"),
    "parked": ("blocked", "Blocked — waiting"),
    "অনুমোদন-অপেক্ষা": ("waiting_tier_c",
                          "Waiting for your Tier C approval"),
}


def dev_redact_context(value):
    """Context snapshot server-side redact+cap (DB দরজায়ও একই
    backstop, শর্ত ৫): secret-ধাঁচের string [redacted], লম্বা
    string 600 অক্ষরে cap; nested object/array-ও।"""
    if isinstance(value, str):
        if SECRET_RE.search(value):
            return "[redacted]"
        return value[:600]
    if isinstance(value, dict):
        return {str(k)[:80]: dev_redact_context(v)
                for k, v in list(value.items())[:40]}
    if isinstance(value, list):
        return [dev_redact_context(v) for v in value[:20]]
    if isinstance(value, (int, float, bool)) or value is None:
        return value
    return str(value)[:600]


def dev_comment_input(data):
    """POST body যাচাই -> (clean dict, None) বা (None, error)।
    DB দরজা একই নিয়ম আবার enforce করে (client বিশ্বাস নয়)।"""
    if not isinstance(data, dict):
        return None, "JSON body required"
    kind = data.get("kind") or "edit"
    body = data.get("body")
    idem = data.get("idempotency_key")
    if kind not in DEV_COMMENT_KINDS:
        return None, "kind invalid"
    if not isinstance(body, str) \
            or not (3 <= len(body.strip()) <= 4000):
        return None, "body must be 3-4000 characters"
    if SECRET_RE.search(body):
        return None, "secret-like text cannot be stored on the board"
    if not isinstance(idem, str) \
            or not _DEV_IDEMPOTENCY_RE.fullmatch(idem):
        return None, "idempotency_key invalid"
    clean = {"kind": kind, "body": body.strip(),
             "idempotency_key": idem}
    caps = {"route": 160, "page": 80, "layout_key": 240,
            "parent_key": 240, "section_title": 200, "anchor": 260}
    for field, cap in caps.items():
        value = data.get(field)
        if value is None or value == "":
            clean[field] = None
            continue
        if not isinstance(value, str) or len(value.strip()) > cap \
                or _DEV_CONTROL_RE.search(value):
            return None, f"{field} invalid"
        clean[field] = value.strip()
    if clean["section_title"] \
            and SECRET_RE.search(clean["section_title"]):
        return None, "secret-like text cannot be stored on the board"
    anchor = clean["anchor"]
    if anchor is not None and anchor != "end_of_page" \
            and not _DEV_ANCHOR_RE.fullmatch(anchor):
        return None, "anchor invalid"
    context = data.get("context") or {}
    if not isinstance(context, dict):
        return None, "context must be an object"
    context = dev_redact_context(context)
    if len(json.dumps(context, ensure_ascii=False)
           .encode("utf-8")) > DEV_COMMENT_CONTEXT_CAP:
        return None, "context too large (max 4KB)"
    clean["context"] = context
    return clean, None


def submit_dev_comment(clean, principal=None):
    principal = principal or OWNER_PRINCIPAL
    return _automation_call(
        "SELECT dispatch_dev_comment(%s,%s,%s,%s,%s,%s,%s,%s,"
        "%s::jsonb,%s)",
        (clean["kind"], clean["route"], clean["page"],
         clean["layout_key"], clean["parent_key"],
         clean["section_title"], clean["anchor"], clean["body"],
         json.dumps(clean["context"], ensure_ascii=False),
         clean["idempotency_key"]),
        principal,
        [("owner_only", 403, "owner session only"),
         ("owner_view_read_only", 403, "owner session only"),
         ("secret_like_text", 400,
          "secret-like text cannot be stored on the board"),
         ("invalid_", 400, "dev comment input invalid"),
         ("team_not_found", 503, "db unavailable"),
         ("list_not_found", 503, "db unavailable")])


_DEV_COMMENTS_SQL = (
    "SELECT c.comment_key, c.kind, c.route, c.page, c.layout_key, "
    "c.parent_key, c.section_title, c.anchor, c.body, c.context, "
    "c.gate, c.board_task_key, c.checker_task_key, c.checker_agent, "
    "c.created_at, c.updated_at, m.status AS board_status, "
    "m.updated_at AS board_updated_at, "
    "m.evidence_link, m.waiting_on, m.assignee_agent, "
    "k.status AS checker_status "
    "FROM dev_comments c "
    "LEFT JOIN tasks m ON m.tenant_id = c.tenant_id "
    "AND m.task_key = c.board_task_key "
    "LEFT JOIN tasks k ON k.tenant_id = c.tenant_id "
    "AND k.task_key = c.checker_task_key "
    "WHERE (%s::text IS NULL OR c.route = %s) "
    "ORDER BY c.created_at DESC, c.comment_key DESC "
    "LIMIT %s OFFSET %s")


def fetch_dev_comments(route=None, limit=50, offset=0, principal=None):
    """{ok, comments, total, tenant}; DB ব্যর্থ হলে None (503)।
    Status board task join থেকে derived — দ্বিতীয় সত্য নয়।"""
    principal = principal or OWNER_PRINCIPAL
    limit = max(1, min(int(limit), 100))
    offset = max(0, int(offset))
    conn = db_connect()
    if conn is None:
        return None
    try:
        cur = conn.cursor()
        cur.execute("SET LOCAL statement_timeout = '3s'")
        _set_tenant_context(cur, principal["tenant"],
                            principal["actor"])
        cur.execute(
            "SELECT count(*) FROM dev_comments "
            "WHERE (%s::text IS NULL OR route = %s)", (route, route))
        total = cur.fetchone()[0]
        cur.execute(_DEV_COMMENTS_SQL, (route, route, limit, offset))
        cols = [d[0] for d in cur.description]
        comments = []
        for row in cur.fetchall():
            item = dict(zip(cols, row))
            code, label = DEV_STATUS_MAP.get(
                item.get("board_status"),
                ("received", "Received — planning"))
            item["status"] = code
            item["status_label"] = label
            comments.append(item)
        cur.close()
        return {"ok": True, "comments": comments, "total": total,
                "limit": limit, "offset": offset,
                "tenant": principal["tenant"], "source": "db"}
    except Exception as exc:
        sys.stderr.write(
            f"fetch_dev_comments failed: {type(exc).__name__}\n")
        return None
    finally:
        try:
            _close_db(conn)
        except Exception:
            pass


# --- KPI aggregation (0038, Alex 2026-12-05 23:30, KPI ধাপ ১) --------
# Board tasks + task_scores RLS-scoped পড়ে kpi_metrics pure logic-এ
# aggregation। Fixed SQL, user input শুধু period allowlist যাচাই হয়ে
# Python-এ যায়, SQL-এ নয়। Task limit প্রতি tenant 5000 (board-এর
# 500 cap KPI-তে চলবে না — completed ইতিহাস লাগে); limit ছুঁলে
# payload-এ truncated=true সৎ flag।
_KPI_TASKS_SQL = (
    "SELECT t.tenant_id, t.task_key, t.status, t.assignee_team, "
    "t.is_recurring, "
    "t.assignee_agent, t.evidence_link, t.created_at, t.started_at, "
    "t.completed_at, t.updated_at, tm.name AS canonical_team, "
    "(SELECT count(*) FROM task_status_events e "
    " WHERE e.task_id = t.id AND e.tenant_id = t.tenant_id) "
    "AS status_events, "
    "(SELECT count(*) FROM task_status_events e "
    " WHERE e.task_id = t.id AND e.tenant_id = t.tenant_id "
    " AND e.from_status IN ('verification', 'সম্পন্ন') "
    " AND e.to_status IN ('চলছে', 'পাওয়া')) AS rework_events "
    "FROM tasks t "
    "LEFT JOIN teams tm ON tm.team_key = t.team_id "
    "AND tm.tenant_id = t.tenant_id "
    "ORDER BY t.updated_at DESC, t.task_key LIMIT 5001")
_KPI_SCORES_SQL = (
    "SELECT tenant_id, task_key, team, agent, quality, accuracy, "
    "speed, rework, improvement, difficulty, difficulty_weight, "
    "red_line, total_score, reason, scorer, evidence, created_at "
    "FROM task_scores ORDER BY created_at DESC, task_key LIMIT 5001")


def fetch_kpi(period, principal=None, view=None):
    """KPI payload; DB ব্যর্থ হলে None (503) — বানানো সংখ্যা নয়।"""
    principal = principal or OWNER_PRINCIPAL
    conn = db_connect()
    if conn is None:
        return None
    try:
        cur = conn.cursor()
        cur.execute("SET LOCAL statement_timeout = '5s'")
        tenant_ctx, owner_view = _view_context(principal, view)
        _set_tenant_context(cur, tenant_ctx, principal["actor"],
                            owner_view=owner_view)
        cur.execute(_KPI_TASKS_SQL)
        cols = [d[0] for d in cur.description]
        tasks = [dict(zip(cols, row)) for row in cur.fetchall()]
        cur.execute(_KPI_SCORES_SQL)
        cols = [d[0] for d in cur.description]
        scores = [dict(zip(cols, row)) for row in cur.fetchall()]
        cur.close()
        truncated = len(tasks) > 5000 or len(scores) > 5000
        payload = kpi_metrics.compute_kpi(
            tasks[:5000], scores[:5000], period=period)
        payload["ok"] = True
        payload["tenant_view"] = view or principal["tenant"]
        payload["truncated"] = truncated
        payload["recent_scores"] = scores[:50]
        return payload
    except Exception as exc:
        sys.stderr.write(f"fetch_kpi ব্যর্থ: {type(exc).__name__}\n")
        return None
    finally:
        try:
            _close_db(conn)
        except Exception:
            pass


# --- Learning progress DB-sync (0033, Alex 2026-12-05 রাত) -------------
# Mark-learned progress localStorage থেকে DB-তে: mobile/desktop/
# Android একই সত্য। Owner session মাত্র (Handler gate + DB দরজা
# app.actor='Alex'); agent token/other tenant-এর পথ নেই। Frontend
# localStorage cache + pending queue offline fallback হিসেবে রাখে।
def fetch_learning_progress(principal=None):
    """{items:[{card_key, learned, updated_at}], tenant}; DB ব্যর্থ
    হলে None (503) — বানানো progress নয়, frontend cache দেখাবে।"""
    principal = principal or OWNER_PRINCIPAL
    conn = db_connect()
    if conn is None:
        return None
    try:
        cur = conn.cursor()
        cur.execute("SET LOCAL statement_timeout = '3s'")
        _set_tenant_context(cur, principal["tenant"],
                            principal["actor"])
        cur.execute(
            "SELECT card_key, learned, learned_at, updated_at "
            "FROM learning_progress ORDER BY card_key LIMIT 500")
        cols = [d[0] for d in cur.description]
        items = [dict(zip(cols, row)) for row in cur.fetchall()]
        cur.close()
        return {"ok": True, "items": items,
                "tenant": principal["tenant"]}
    except Exception as exc:
        sys.stderr.write(
            f"fetch_learning_progress ব্যর্থ: {type(exc).__name__}\n")
        return None
    finally:
        try:
            _close_db(conn)
        except Exception:
            pass


def submit_learning_progress(card_key, learned, principal=None):
    """(status, payload) — সরু SECURITY DEFINER দরজা দিয়েই লেখা।"""
    principal = principal or OWNER_PRINCIPAL
    conn = db_connect()
    if conn is None:
        return 503, {"error": "db unavailable"}
    try:
        cur = conn.cursor()
        cur.execute("SET LOCAL statement_timeout = '5s'")
        _set_tenant_context(cur, principal["tenant"],
                            principal["actor"])
        cur.execute("SELECT set_learning_progress(%s, %s)",
                    (card_key, learned))
        result = cur.fetchone()[0]
        conn.commit()
        cur.close()
        if isinstance(result, str):
            result = json.loads(result)
        return 200, {"ok": True, "result": result}
    except Exception as exc:
        try:
            conn.rollback()
        except Exception:
            pass
        msg = str(exc)
        if "owner_only" in msg or "owner_view_read_only" in msg:
            return 403, {"error": "শুধু Alex owner session"}
        if "invalid_learning_progress" in msg:
            return 400, {"error": "card_key/learned ঠিক নয়"}
        sys.stderr.write(
            f"set_learning_progress ব্যর্থ: {type(exc).__name__}\n")
        return 503, {"error": "db unavailable"}
    finally:
        try:
            _close_db(conn)
        except Exception:
            pass


# --- UI preference DB-sync (0055+0057+0060+0061+0063, Alex) ---------
# Kanban density (compact/comfortable), mode (normal/interactive),
# overview panel (open/min), theme (৬টি) + theme_mode (light/dark),
# chat panel (খোলা thread key / closed) ও panel width
# (side_panel_width 180–360, overview_panel_width 260–560 px)
# localStorage থেকে DB-তে: সব
# device/browser-এ একই পছন্দ। Owner
# session মাত্র (Handler gate + DB দরজা app.actor='Alex'); agent
# token/other tenant-এর পথ নেই।
# Allowlist DB function-এর সঙ্গে হুবহু — নতুন preference দুই জায়গাতেই
# (DB function বদলাতে ছোট migration লাগে, 0057 তার প্রমাণ)।
# chat_panel-এর মান dynamic (thread key): এখানে আকার যাচাই মাত্র,
# আসল thread আছে কিনা DB দরজা chat_threads দেখে refuse করে।
UI_PREFERENCE_ALLOWLIST = {
    "kanban_density": ("compact", "comfortable"),
    "kanban_mode": ("normal", "interactive"),
    "overview_panel": ("open", "min"),
    "theme": ("black", "sky", "emerald", "sunset", "graphite",
              "royal"),
    "theme_mode": ("light", "dark"),
    "chat_panel": ("closed",),
    "rest_mode": ("on", "off"),
    "dev_mode": ("on", "off"),
    "side_panel_width": (),
    "overview_panel_width": (),
}

_CHAT_PANEL_VALUE_RE = re.compile(r"[a-z][a-z0-9-]{1,60}")
# Panel width (0063): px সংখ্যা string, range DB দরজার সঙ্গে হুবহু।
UI_PREFERENCE_WIDTH_RANGES = {
    "side_panel_width": (180, 360),
    "overview_panel_width": (260, 560),
}


def ui_preference_value_ok(key, value):
    """Allowlist যাচাই — chat_panel-এ thread-key আকারও চলবে
    (অস্তিত্ব DB দরজায় যাচাই হয়, এখানে নয়); panel width-এ
    ৩-অঙ্কের px সংখ্যা range-এর ভিতরে থাকতে হবে।"""
    if not isinstance(key, str) or not isinstance(value, str):
        return False
    if value in UI_PREFERENCE_ALLOWLIST.get(key, ()):
        return True
    if key in UI_PREFERENCE_WIDTH_RANGES:
        lo, hi = UI_PREFERENCE_WIDTH_RANGES[key]
        return bool(re.fullmatch(r"[0-9]{3}", value)) \
            and lo <= int(value) <= hi
    return key == "chat_panel" and bool(
        _CHAT_PANEL_VALUE_RE.fullmatch(value))


def fetch_ui_preferences(principal=None):
    """{items:{key:value}, tenant}; DB ব্যর্থ হলে None (503) —
    বানানো preference নয়, frontend localStorage cache দেখাবে।"""
    principal = principal or OWNER_PRINCIPAL
    conn = db_connect()
    if conn is None:
        return None
    try:
        cur = conn.cursor()
        cur.execute("SET LOCAL statement_timeout = '3s'")
        _set_tenant_context(cur, principal["tenant"],
                            principal["actor"])
        cur.execute(
            "SELECT pref_key, pref_value FROM ui_preferences "
            "ORDER BY pref_key LIMIT 100")
        items = {row[0]: row[1] for row in cur.fetchall()
                 if ui_preference_value_ok(row[0], row[1])}
        cur.close()
        return {"ok": True, "items": items,
                "tenant": principal["tenant"]}
    except Exception as exc:
        sys.stderr.write(
            f"fetch_ui_preferences ব্যর্থ: {type(exc).__name__}\n")
        return None
    finally:
        try:
            _close_db(conn)
        except Exception:
            pass


def submit_ui_preference(key, value, principal=None):
    """(status, payload) — সরু SECURITY DEFINER দরজা দিয়েই লেখা।"""
    principal = principal or OWNER_PRINCIPAL
    conn = db_connect()
    if conn is None:
        return 503, {"error": "db unavailable"}
    try:
        cur = conn.cursor()
        cur.execute("SET LOCAL statement_timeout = '5s'")
        _set_tenant_context(cur, principal["tenant"],
                            principal["actor"])
        cur.execute("SELECT set_ui_preference(%s, %s)", (key, value))
        result = cur.fetchone()[0]
        conn.commit()
        cur.close()
        if isinstance(result, str):
            result = json.loads(result)
        return 200, {"ok": True, "result": result}
    except Exception as exc:
        try:
            conn.rollback()
        except Exception:
            pass
        msg = str(exc)
        if "owner_only" in msg or "owner_view_read_only" in msg:
            return 403, {"error": "শুধু Alex owner session"}
        if "invalid_ui_preference" in msg:
            return 400, {"error": "key/value ঠিক নয়"}
        sys.stderr.write(
            f"set_ui_preference ব্যর্থ: {type(exc).__name__}\n")
        return 503, {"error": "db unavailable"}
    finally:
        try:
            _close_db(conn)
        except Exception:
            pass


# --- Cross-task bus (0016, A-to-Z ধাপ ৫) -----------------------------------
# Brother token-এ task:delegate নেই (শুধু গ্রহণ): create task:delegate,
# accept/reject/done write:own — receiver-এর নিজের ঘরে লেখা।
CROSS_TASK_STATUSES = ("pending", "accepted", "blocked",
                       "rejected", "done", "cancelled")


def cross_tenant_filter_error(principal, qs):
    """GET /cross-tasks-এ from_tenant/to_tenant filter param guard।

    এই param সমর্থিত নয় — আগে silently ignored হতো (Hermes tenant
    isolation audit af837c92, 2026-12-07: leak ছিল না, RLS own-data
    only, কিন্তু caller ভাবত filter কাজ করছে)। এখন স্পষ্ট error:
    অন্য tenant চাইলে 403 scope_denied (_tenant_view-এর একই নিয়ম),
    নিজের tenant/owner হলেও 400 (filter বাস্তবায়িত নয়, superset
    ফেরত দেওয়া মিথ্যা)। সব param-এর সব মান (duplicate-সহ) আগে
    scan হয়: mixed own+other হলেও অন্য tenant-এর মান থাকলেই
    403 অগ্রাধিকার পায় (checker শর্ত 2026-12-07 — আগে প্রথম মান
    own হলে 400 এসে cross_filter_denied log হতো না)। খালি মান
    উপস্থিত ধরা হয় না। from_agent/to_agent-ও সমর্থিত নয়
    (fetch_cross_tasks-এ agent filter নেই — checker শর্ত ৩
    residual, febe1405): non-empty মান থাকলে 400, তবে অন্য
    tenant-এর মান থাকলে 403-ই আগে। owner= param-ও একই scan-এ
    (Hermes finding 462c3104, 2026-12-07: owner=other silently
    ignored হয়ে নিজের list ফিরত — leak নয়, guard অসংগতি)।
    ফেরত (status, payload) অথবা None।"""
    present = [(param, wanted)
               for param in ("from_tenant", "to_tenant", "owner")
               for wanted in (qs.get(param) or [])
               if wanted]
    if (principal["kind"] != "owner"
            and any(wanted != principal["tenant"]
                    and not (param == "owner" and wanted == "own")
                    for param, wanted in present)):
        return 403, {"error": "scope_denied",
                     "required_scope": "read:all"}
    if present:
        return 400, {"error": f"{present[0][0]} filter সমর্থিত নয়; "
                              "?tenant= view ব্যবহার করুন"}
    agent_present = [param
                     for param in ("from_agent", "to_agent")
                     if any(qs.get(param) or [])]
    if agent_present:
        return 400, {"error": f"{agent_present[0]} filter সমর্থিত "
                              "নয়; ?tenant= view ব্যবহার করুন"}
    return None


def list_filter_error(principal, qs):
    """GET /mentors|/engines|/jobs-এ অসমর্থিত filter guard।

    এই list endpoint শুধু limit/offset পড়ে (febe1505 audit
    2026-12-07: ?tenant=/?status= silently ignored — status
    column থাকায় caller ভাবত filter কাজ করছে, superset ফেরত
    যেত; অন্য tenant চাইলেও নিজের data নীরবে)। cross-tasks
    pattern: অন্য tenant-এর মান (duplicate-সহ scan) থাকলে
    non-owner-এর 403 scope_denied আগে, নইলে non-empty
    tenant/from_tenant/to_tenant/status → 400। খালি মান
    উপস্থিত নয়। ফেরত (status, payload) অথবা None।"""
    present = [(param, wanted)
               for param in ("tenant", "from_tenant", "to_tenant",
                             "owner")
               for wanted in (qs.get(param) or [])
               if wanted]
    if (principal["kind"] != "owner"
            and any(wanted != principal["tenant"]
                    and not (param == "owner" and wanted == "own")
                    for param, wanted in present)):
        return 403, {"error": "scope_denied",
                     "required_scope": "read:all"}
    if present:
        return 400, {"error": f"{present[0][0]} filter সমর্থিত নয়; "
                              "এই endpoint-এ শুধু limit/offset"}
    if any(qs.get("status") or []):
        return 400, {"error": "status filter সমর্থিত নয়; "
                              "এই endpoint-এ শুধু limit/offset"}
    return None


def owner_param_error(principal, qs):
    """board/brain-জাতীয় endpoint-এ owner= param guard।

    owner= কোনো endpoint-এই সমর্থিত filter নয় (client কেউ
    ব্যবহার করে না — grep 2026-12-07); আগে silently ignored হতো
    (Hermes finding 462c3104: /cross-tasks-এ owner=other → 200
    নিজের list, leak নয় কিন্তু guard অসংগতি; board/brain audit-এ
    একই অবস্থা)। cross-tasks pattern: অন্য tenant-এর মান
    (duplicate-সহ scan) থাকলে non-owner-এর 403 scope_denied
    আগে, নইলে non-empty owner= → 400 (?tenant= view-ই পথ)।
    খালি মান উপস্থিত নয়। ফেরত (status, payload) অথবা None।"""
    present = [wanted for wanted in (qs.get("owner") or [])
               if wanted]
    if (principal["kind"] != "owner"
            and any(wanted != principal["tenant"] and wanted != "own"
                    for wanted in present)):
        return 403, {"error": "scope_denied",
                     "required_scope": "read:all"}
    if present:
        return 400, {"error": "owner filter সমর্থিত নয়; "
                              "?tenant= view ব্যবহার করুন"}
    return None


def background_jobs_filter_error(principal, qs):
    """GET /background-jobs-এ অসমর্থিত filter guard।

    এই endpoint শুধু tenant view + limit পড়ে (febe1505 audit
    2026-12-07: ?status= silently ignored — background_jobs-এ
    status column থাকায় caller ভাবত filter কাজ করছে, superset
    ফেরত যেত; read:own agent-ও পৌঁছায়। Caller audit febe1605:
    dashboard/script কেউ status= পাঠায় না, তাই filter বাস্তবায়ন
    নয়, cross-tasks/jobs pattern-এ স্পষ্ট error)। অন্য tenant-এর
    মান (from_tenant/to_tenant/owner, duplicate-সহ scan) থাকলে
    non-owner-এর 403 scope_denied আগে, নইলে non-empty
    status/from_tenant/to_tenant/owner → 400। খালি মান উপস্থিত
    নয়; tenant/limit অক্ষত। ফেরত (status, payload) অথবা None।"""
    present = [(param, wanted)
               for param in ("from_tenant", "to_tenant", "owner")
               for wanted in (qs.get(param) or [])
               if wanted]
    if (principal["kind"] != "owner"
            and any(wanted != principal["tenant"]
                    and not (param == "owner" and wanted == "own")
                    for param, wanted in present)):
        return 403, {"error": "scope_denied",
                     "required_scope": "read:all"}
    if present:
        return 400, {"error": f"{present[0][0]} filter সমর্থিত নয়; "
                              "এই endpoint-এ শুধু tenant/limit"}
    if any(qs.get("status") or []):
        return 400, {"error": "status filter সমর্থিত নয়; "
                              "এই endpoint-এ শুধু tenant/limit"}
    return None


def board_taskflow_filter_error(principal, qs):
    """GET /board + /task-flow + /dashboard + /board/events-এ
    অসমর্থিত filter guard।

    এই endpointগুলো শুধু tenant view (+ task-flow-তে limit,
    dashboard-এ slice) পড়ে
    (febe1605 সুপারিশ ২: ?status= silently ignored — board/task
    payload-এ status থাকায় caller ভাবত filter কাজ করছে, superset
    ফেরত যেত। Caller audit febe1705: dashboard task-flow-তে শুধু
    limit+tenant পাঠায়, board-এ সরাসরি fetch-ই নেই (SSE tenant
    মাত্র) — কেউ status= পাঠায় না, তাই filter বাস্তবায়ন নয়,
    febe1905-এ একই guard /dashboard (বৈধ tenant+slice) ও
    /board/events (বৈধ tenant মাত্র)-এও: dashboard.js দুটোতেই
    শুধু tenant= পাঠায়, অন্য caller-রাও status/owner/from_tenant/
    to_tenant পাঠায় না (audit 2026-12-07),
    cross/jobs/background-jobs pattern-এ স্পষ্ট error)। অন্য
    tenant-এর মান (from_tenant/to_tenant/owner, duplicate-সহ scan)
    থাকলে non-owner-এর 403 scope_denied আগে, নইলে non-empty
    status/from_tenant/to_tenant/owner → 400। খালি মান উপস্থিত
    নয়; tenant/limit অক্ষত। ফেরত (status, payload) অথবা None।"""
    present = [(param, wanted)
               for param in ("from_tenant", "to_tenant", "owner")
               for wanted in (qs.get(param) or [])
               if wanted]
    if (principal["kind"] != "owner"
            and any(wanted != principal["tenant"]
                    and not (param == "owner" and wanted == "own")
                    for param, wanted in present)):
        return 403, {"error": "scope_denied",
                     "required_scope": "read:all"}
    if present:
        return 400, {"error": f"{present[0][0]} filter সমর্থিত নয়; "
                              "?tenant= view ব্যবহার করুন"}
    if any(qs.get("status") or []):
        return 400, {"error": "status filter সমর্থিত নয়; "
                              "?tenant= view ব্যবহার করুন"}
    return None


def fetch_cross_tasks(principal, view, limit, status=None):
    """নিজে জড়িত cross-task (RLS sender+receiver; owner view scoped)।"""
    conn = db_connect()
    if conn is None:
        return None
    try:
        cur = conn.cursor()
        cur.execute("SET LOCAL statement_timeout = '3s'")
        tenant_ctx, owner_view = _view_context(principal, view)
        _set_tenant_context(cur, tenant_ctx, principal["actor"],
                            owner_view=owner_view)
        sql = ("SELECT id, from_tenant, from_agent, to_tenant, to_agent, "
               "title, body, status, priority, evidence_ref, "
               "created_at, updated_at, decided_at, "
               "decided_by FROM cross_tasks")
        params = []
        if status:
            sql += " WHERE status = %s"
            params.append(status)
        sql += " ORDER BY created_at DESC LIMIT %s"
        params.append(limit)
        cur.execute(sql, params)
        cols = [d[0] for d in cur.description]
        items = [dict(zip(cols, row)) for row in cur.fetchall()]
        for item in items:
            # Mama শর্ত 2026-12-06: body untrusted — receiver
            # যাচাই ছাড়া নির্দেশ হিসেবে execute নয়।
            item["body_untrusted"] = True
        cur.close()
        return items
    except Exception as exc:
        sys.stderr.write(f"fetch_cross_tasks ব্যর্থ: {type(exc).__name__}\n")
        return None
    finally:
        try:
            _close_db(conn)
        except Exception:
            pass


def _cross_call(sql, params, principal):
    """(status, payload) — সরু SECURITY DEFINER দরজা দিয়েই লেখা।"""
    conn = db_connect()
    if conn is None:
        return 503, {"error": "db unavailable"}
    try:
        cur = conn.cursor()
        cur.execute("SET LOCAL statement_timeout = '5s'")
        _set_tenant_context(cur, principal["tenant"], principal["actor"])
        cur.execute(sql, params)
        result = cur.fetchone()[0]
        conn.commit()
        cur.close()
        if isinstance(result, str):
            result = json.loads(result)
        return 200, {"ok": True, "result": result}
    except Exception as exc:
        try:
            conn.rollback()
        except Exception:
            pass
        msg = str(exc)
        if "cross_task_not_found" in msg or "tenant_not_found" in msg \
                or "agent_not_found" in msg:
            return 404, {"error": "পাওয়া যায়নি"}
        if "not_receiver" in msg:
            return 403, {"error": "শুধু receiver tenant সিদ্ধান্ত নেবে"}
        # 0092 sender-cancel: এই branch-গুলো invalid_ catch-এর
        # আগে (checker condition 2) — নইলে 422 কখনো আসবে না।
        if "not_sender" in msg:
            return 403, {"error": "শুধু sender tenant cancel করতে পারবে"}
        if "cancel_reason_required" in msg:
            return 422, {"error": "cancel-এ কারণ লাগবে — "
                                  "body-তে {\"note\": \"...\"} পাঠান"}
        if "pair_blocked" in msg:
            return 403, {"error": "এই জোড়ার cross-task বন্ধ (kill-switch)"}
        if "tenant_suspended" in msg:
            return 403, {"error": "tenant suspended"}
        if "invalid_transition" in msg:
            return 409, {"error": "এই অবস্থা থেকে এই সিদ্ধান্ত হয় না"}
        # 0084 guard: এগুলো DB down নয়, সৎ refuse — 503 সাজানো
        # যাবে না (Zara report cross-05e18b15: done 503 দেখাত)।
        if "done_evidence_required" in msg:
            return 422, {"error": "done-এ status_note এবং "
                                  "evidence_ref দুটোই লাগবে (0107) — "
                                  "body-তে {\"note\": \"...\", "
                                  "\"evidence_ref\": \"...\"} পাঠান"}
        if "blocked_reason_required" in msg:
            return 422, {"error": "block-এ কারণ লাগবে — "
                                  "body-তে {\"note\": \"...\"} পাঠান"}
        if "owner_view_read_only" in msg or "tenant_required" in msg:
            return 403, {"error": "এই session-এ cross-task সিদ্ধান্ত হয় না"}
        if "same_tenant" in msg or "invalid_" in msg \
                or "violates check constraint" in msg:
            return 400, {"error": "cross-task input ঠিক নয়"}
        sys.stderr.write(f"cross_call ব্যর্থ: {type(exc).__name__}\n")
        return 503, {"error": "db unavailable"}
    finally:
        try:
            _close_db(conn)
        except Exception:
            pass


CROSS_TASK_PRIORITIES = ("low", "normal", "high", "urgent")


def create_cross_task(to_tenant, to_agent, title, body, principal,
                      priority="normal", evidence_ref=None):
    # Owner session-এর from_agent registry-র 'alex' (actor Alex-ই থাকে)।
    from_agent = "alex" if principal["kind"] == "owner" \
        else principal["agent"]
    status, payload = _cross_call(
        "SELECT cross_task_create(%s, %s, %s, %s, %s, %s, %s, %s)",
        (to_tenant, to_agent, title, body, from_agent,
         principal["actor"], priority, evidence_ref), principal)
    return (201 if status == 200 else status), payload


def decide_cross_task(task_id, action, principal, note=None,
                      evidence_ref=None):
    # 0107 5-arg: done-এ status_note AND evidence_ref দুটোই DB
    # guard-এ বাধ্যতামূলক (Hermes খালি done pattern বন্ধ);
    # receiver evidence_ref এখানে দিতে পারে।
    return _cross_call(
        "SELECT cross_task_decide(%s, %s, %s, %s, %s)",
        (task_id, action, principal["actor"], note, evidence_ref),
        principal)


def cancel_cross_task(task_id, principal, note=None):
    # 0092 Option B: sender-only, pending-only, note বাধ্যতামূলক।
    # DB sender check-ই আসল authority; scope task:delegate দরজা।
    return _cross_call(
        "SELECT cross_task_cancel(%s, %s, %s)",
        (task_id, principal["actor"], note), principal)


# --- Task progress endpoint (0079, Hermes UI proposal 3) ------------------
# Agent (write:own) নিজের tenant-এর চলছে/verification কাজে
# progress_pct + note; লেখা সরু SECURITY DEFINER দরজা দিয়েই।
# Tenant দেয়াল DB-তে: অন্য tenant-এর task = 404 (ফাঁস নয়)।
def submit_task_progress(task_key, progress_pct, note, principal):
    """(status, payload) — সরু SECURITY DEFINER দরজা দিয়েই লেখা।"""
    conn = db_connect()
    if conn is None:
        return 503, {"error": "db unavailable"}
    try:
        cur = conn.cursor()
        cur.execute("SET LOCAL statement_timeout = '5s'")
        _set_tenant_context(cur, principal["tenant"],
                            principal["actor"])
        cur.execute(
            "SELECT update_task_progress(%s, %s, %s)",
            (task_key, progress_pct, note))
        result = cur.fetchone()[0]
        conn.commit()
        cur.close()
        if isinstance(result, str):
            result = json.loads(result)
        return 200, {"ok": True, "result": result}
    except Exception as exc:
        try:
            conn.rollback()
        except Exception:
            pass
        msg = str(exc)
        if "task_not_found" in msg:
            return 404, {"error": "পাওয়া যায়নি"}
        if "invalid_transition" in msg:
            return 409, {"error": "শুধু চলছে/verification কাজে "
                                  "progress দেওয়া যায়"}
        if "owner_view_read_only" in msg \
                or "tenant_required" in msg \
                or "actor_required" in msg:
            return 403, {"error": "scope_denied"}
        if "invalid_progress" in msg:
            return 400, {"error": "progress_pct/note ঠিক নয়"}
        sys.stderr.write(
            f"update_task_progress ব্যর্থ: {type(exc).__name__}\n")
        return 503, {"error": "db unavailable"}
    finally:
        try:
            _close_db(conn)
        except Exception:
            pass


# --- Advanced backend (0017): FTS, job queue, performance metrics ----------
def fetch_evidence_search(principal, view, query, limit):
    """RLS-scoped FTS; view owner-kind gate Handler পেরিয়ে এসেছে।"""
    conn = db_connect()
    if conn is None:
        return None
    try:
        cur = conn.cursor()
        cur.execute("SET LOCAL statement_timeout = '3s'")
        tenant_ctx, owner_view = _view_context(principal, view)
        _set_tenant_context(cur, tenant_ctx, principal["actor"],
                            owner_view=owner_view)
        cur.execute(
            "SELECT tenant_id, source_type, source_key, title, "
            "evidence_ref, snippet, rank, updated_at "
            "FROM search_evidence(%s, %s)", (query, limit))
        cols = [d[0] for d in cur.description]
        items = [dict(zip(cols, row)) for row in cur.fetchall()]
        cur.close()
        return items
    except Exception as exc:
        sys.stderr.write(
            f"evidence_search ব্যর্থ: {type(exc).__name__}\n")
        return None
    finally:
        try:
            _close_db(conn)
        except Exception:
            pass


def fetch_background_jobs(principal, view, limit):
    conn = db_connect()
    if conn is None:
        return None
    try:
        cur = conn.cursor()
        cur.execute("SET LOCAL statement_timeout = '3s'")
        tenant_ctx, owner_view = _view_context(principal, view)
        _set_tenant_context(cur, tenant_ctx, principal["actor"],
                            owner_view=owner_view)
        cur.execute(
            "SELECT id::text AS id, tenant_id, job_type, payload, status, "
            "priority, run_after, attempts, max_attempts, dedupe_key, "
            "last_error, result, created_by, created_at, updated_at, "
            "completed_at FROM background_jobs "
            "ORDER BY created_at DESC LIMIT %s", (limit,))
        cols = [d[0] for d in cur.description]
        items = [dict(zip(cols, row)) for row in cur.fetchall()]
        cur.close()
        return items
    except Exception as exc:
        sys.stderr.write(
            f"background_jobs ব্যর্থ: {type(exc).__name__}\n")
        return None
    finally:
        try:
            _close_db(conn)
        except Exception:
            pass


def enqueue_background_job(job_type, payload, dedupe_key, priority,
                           delay_seconds, max_attempts, principal):
    conn = db_connect()
    if conn is None:
        return 503, {"error": "db unavailable"}
    try:
        cur = conn.cursor()
        cur.execute("SET LOCAL statement_timeout = '5s'")
        _set_tenant_context(cur, principal["tenant"], principal["actor"])
        cur.execute(
            "SELECT enqueue_background_job(%s, %s::jsonb, %s, %s, %s, %s, %s)",
            (job_type, json.dumps(payload, ensure_ascii=False),
             dedupe_key, priority, delay_seconds, max_attempts,
             principal["actor"]))
        result = cur.fetchone()[0]
        conn.commit()
        cur.close()
        if isinstance(result, str):
            result = json.loads(result)
        return (200 if result.get("deduplicated") else 201), {
            "ok": True, "result": result}
    except Exception as exc:
        try:
            conn.rollback()
        except Exception:
            pass
        msg = str(exc)
        if "tenant_suspended" in msg:
            return 403, {"error": "tenant suspended"}
        if "invalid_" in msg or "violates check constraint" in msg:
            return 400, {"error": "job input ঠিক নয়"}
        sys.stderr.write(
            f"enqueue_background_job ব্যর্থ: {type(exc).__name__}\n")
        return 503, {"error": "db unavailable"}
    finally:
        try:
            _close_db(conn)
        except Exception:
            pass


def fetch_performance_metrics():
    """Owner-only: app p95 + pg_stat_statements + queue/summary অবস্থা।"""
    payload = request_metrics_snapshot()
    conn = db_connect()
    if conn is None:
        return 503, {"error": "db unavailable", **payload}
    try:
        cur = conn.cursor()
        cur.execute("SET LOCAL statement_timeout = '5s'")
        _set_tenant_context(cur, "all", "Alex", owner_view=True)
        cur.execute("SELECT owner_pg_stat_snapshot(%s)", (20,))
        pg_stats = cur.fetchone()[0]
        if isinstance(pg_stats, str):
            pg_stats = json.loads(pg_stats)
        cur.execute(
            "SELECT status, count(*) FROM background_jobs GROUP BY status")
        job_counts = {row[0]: row[1] for row in cur.fetchall()}
        cur.execute(
            "SELECT max(refreshed_at), count(*) "
            "FROM tenant_overview_summary")
        refreshed_at, summary_rows = cur.fetchone()
        cur.close()
        payload = request_metrics_snapshot()
        payload.update({
            "pg_stat_statements": pg_stats,
            "background_jobs": job_counts,
            "tenant_overview_summary": {
                "rows": summary_rows,
                "refreshed_at": refreshed_at,
            },
        })
        return 200, payload
    except Exception as exc:
        sys.stderr.write(
            f"performance_metrics ব্যর্থ: {type(exc).__name__}\n")
        return 503, {"error": "db unavailable", **payload}
    finally:
        try:
            _close_db(conn)
        except Exception:
            pass


# --- Access admin: token + sharing grant (0014, owner session মাত্র) -------
def _admin_call(sql, params):
    """(status, payload) — SECURITY DEFINER admin দরজা; app.actor='Alex'
    owner context-এই বসে (Handler owner যাচাই আগেই করে)।"""
    conn = db_connect()
    if conn is None:
        return 503, {"error": "db unavailable"}
    try:
        cur = conn.cursor()
        cur.execute("SET LOCAL statement_timeout = '5s'")
        _set_tenant_context(cur, API_TENANT, "Alex")
        cur.execute(sql, params)
        result = cur.fetchone()[0]
        conn.commit()
        cur.close()
        if isinstance(result, str):
            result = json.loads(result)
        return 200, {"ok": True, "result": result}
    except Exception as exc:
        try:
            conn.rollback()
        except Exception:
            pass
        msg = str(exc)
        if "token_not_found" in msg or "grant_not_found" in msg \
                or "pair_block_not_found" in msg \
                or "tenant_not_found" in msg:
            return 404, {"error": "পাওয়া যায়নি (আগেই বাতিল হতে পারে)"}
        if "admin_forbidden" in msg:
            return 403, {"error": "শুধু Alex owner session"}
        if "invalid_" in msg or "violates check constraint" in msg \
                or "violates foreign key constraint" in msg \
                or "violates unique constraint" in msg \
                or "adiba_suspend_forbidden" in msg \
                or "adiba_delete_forbidden" in msg:
            return 400, {"error": "input ঠিক নয় (tenant/agent/scope/"
                                   "মেয়াদ/duplicate grant যাচাই করুন)"}
        sys.stderr.write(f"admin_call ব্যর্থ: {type(exc).__name__}\n")
        return 503, {"error": "db unavailable"}
    finally:
        try:
            _close_db(conn)
        except Exception:
            pass


def record_figure_check(principal, subject, claimed, brief):
    """Figure-check চালিয়ে refusal logসহ DB-তে রাখে (নিজের tenant)।"""
    result = roadmap.figure_check(claimed, brief)
    conn = db_connect()
    if conn is None:
        return None
    try:
        cur = conn.cursor()
        _set_tenant_context(cur, principal["tenant"], principal["actor"])
        cur.execute(
            "INSERT INTO figure_checks (tenant_id, subject, claimed, "
            "brief, verdict, mismatches, created_by) "
            "VALUES (%s,%s,%s::jsonb,%s::jsonb,%s,%s::jsonb,%s) "
            "RETURNING id::text",
            (principal["tenant"], subject, json.dumps(claimed),
             json.dumps(brief), result["verdict"],
             json.dumps(result["mismatches"]), principal["actor"]))
        result["id"] = cur.fetchone()[0]
        conn.commit(); cur.close()
        return result
    except Exception as exc:
        sys.stderr.write(f"figure_check ব্যর্থ: {type(exc).__name__}\n")
        return None
    finally:
        try: _close_db(conn)
        except Exception: pass


def seed_brain_moc(slug, display_name):
    """নতুন tenant-এর Brain folder অটো-সিড (0032): inbox staging-এ
    MOC note — sync timer (২ মিনিট) vault tenants/<slug>/inbox/-এ
    নিয়ে commit/push করলে Brain graph-এ folder live। আগেই থাকলে
    overwrite নয়; ব্যর্থ হলে সৎ status, tenant তৈরি আটকায় না।"""
    safe_name = re.sub(r"[^A-Za-z0-9 _-]", "", display_name or slug)
    safe_name = re.sub(r"\s+", " ", safe_name).strip()[:60] or slug
    filename = f"00-{safe_name} Tenant MOC.md"
    content = (
        f"# {display_name} Tenant MOC\n\n"
        f"{display_name} tenant-এর নিজের second brain "
        f"(`tenants/{slug}/`)। নিজের note এখানে; নতুন note "
        "`inbox/` দিয়ে আসে (brain:write-inbox)। অন্য tenant-এর "
        "folder দেখা যায় না — shared/ শুধু পড়া, লেখা Alex/Adiba "
        "অনুমোদনে।\n")
    try:
        rel = brain_graph.write_inbox(slug, filename, content)
        return {"brain_seed": rel, "brain_seed_status": "staged"}
    except brain_graph.InboxWriteError as exc:
        status = "exists" if exc.status == 409 else "failed"
        return {"brain_seed": f"tenants/{slug}/inbox/{filename}",
                "brain_seed_status": status}


def fetch_access():
    status, payload = _admin_call("SELECT admin_access_overview()", ())
    if status != 200:
        return status, payload
    result = payload["result"]
    result["scope_catalog"] = list(AGENT_SCOPE_CATALOG)
    result["grant_scope_tables"] = list(GRANT_SCOPE_TABLES)
    result["grant_access_levels"] = list(GRANT_ACCESS_LEVELS)
    return 200, result


def _new_raw_token():
    return "adk_" + secrets.token_urlsafe(32)


def issue_agent_token(tenant, agent, label, scopes, expires_days,
                      rate_limit):
    raw = _new_raw_token()
    digest = hashlib.sha256(raw.encode("utf-8")).hexdigest()
    status, payload = _admin_call(
        "SELECT admin_issue_token(%s, %s, %s, %s, %s, %s, %s)",
        (tenant, agent, label, digest, scopes, expires_days, rate_limit))
    if status != 200:
        return status, payload
    # Raw একবারই — এই response ছাড়া কোথাও নয় (DB/log-এ hash মাত্র)।
    payload["raw_token_once"] = raw
    payload["warning"] = ("এই token আর দেখানো হবে না — এখনই নিরাপদ "
                          "জায়গায় রাখুন, chat-এ পাঠাবেন না।")
    return 200, payload


def rotate_agent_token(token_id, expires_days):
    raw = _new_raw_token()
    digest = hashlib.sha256(raw.encode("utf-8")).hexdigest()
    status, payload = _admin_call(
        "SELECT admin_rotate_token(%s, %s, %s)",
        (token_id, digest, expires_days))
    if status != 200:
        return status, payload
    payload["raw_token_once"] = raw
    payload["warning"] = ("নতুন token আর দেখানো হবে না — পুরনোটা "
                          "বাতিল হয়ে গেছে।")
    return 200, payload



# --- PWA Web Push (Alex 2026-12-05 ~16:53, migration 0022) ----------------
# Subscription শুধু Alex owner session থেকে; endpoint/keys response বা
# log-এ কখনো নয়। পাঠানো webpush.py (VAPID + aes128gcm, RFC vector
# test প্রমাণিত)। Dead subscription (push service 404/410) নিজে
# disable হয়, প্রতিটা পাঠানো push_notifications audit log-এ থাকে।

def push_configured():
    return webpush_mod is not None \
        and webpush_mod.vapid_public_key() is not None


def _push_db(sql, params, fetch="all"):
    """Tenant contextসহ এক query; (rows|None)। DB ব্যর্থ হলে None।"""
    conn = db_connect()
    if conn is None:
        return None
    try:
        cur = conn.cursor()
        cur.execute("SET LOCAL statement_timeout = '5s'")
        _set_tenant_context(cur, API_TENANT, "Alex")
        cur.execute(sql, params)
        rows = cur.fetchall() if fetch == "all" else None
        conn.commit()
        cur.close()
        return rows if fetch == "all" else True
    except Exception as exc:
        try:
            conn.rollback()
        except Exception:
            pass
        sys.stderr.write(f"push_db ব্যর্থ: {type(exc).__name__}\n")
        return None
    finally:
        try:
            _close_db(conn)
        except Exception:
            pass


def push_status():
    if not push_configured():
        return {"configured": False, "subscriptions": 0}
    rows = _push_db(
        "SELECT count(*) FROM push_subscriptions "
        "WHERE tenant_id = %s AND disabled_at IS NULL", (API_TENANT,))
    if rows is None:
        return None
    return {"configured": True, "subscriptions": int(rows[0][0]),
            "public_key": webpush_mod.vapid_public_key()}


def push_subscribe(endpoint, p256dh, auth, user_agent):
    """(status, payload) — upsert; একই endpoint আবার এলে হালনাগাদ।"""
    if not push_configured():
        return 503, {"error": "push এখনো configure হয়নি"}
    try:
        endpoint = webpush_mod.validate_endpoint(endpoint)
        webpush_mod.validate_subscription_keys(p256dh, auth)
    except webpush_mod.PushError as exc:
        return 400, {"error": str(exc)}
    endpoint_hash = hashlib.sha256(endpoint.encode("utf-8")).hexdigest()
    rows = _push_db(
        "INSERT INTO push_subscriptions (tenant_id, endpoint, "
        "endpoint_hash, p256dh, auth, user_agent) "
        "VALUES (%s, %s, %s, %s, %s, %s) "
        "ON CONFLICT (tenant_id, endpoint_hash) DO UPDATE SET "
        "p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, "
        "user_agent = EXCLUDED.user_agent, disabled_at = NULL, "
        "failure_count = 0, last_seen_at = now() "
        "RETURNING id::text",
        (API_TENANT, endpoint, endpoint_hash, p256dh, auth,
         (user_agent or "")[:300]))
    if rows is None:
        return 503, {"error": "db unavailable"}
    return 200, {"ok": True, "subscribed": True}


def push_unsubscribe(endpoint):
    if not isinstance(endpoint, str):
        return 400, {"error": "endpoint ঠিক নয়"}
    endpoint_hash = hashlib.sha256(endpoint.encode("utf-8")).hexdigest()
    rows = _push_db(
        "UPDATE push_subscriptions SET disabled_at = now() "
        "WHERE tenant_id = %s AND endpoint_hash = %s "
        "AND disabled_at IS NULL RETURNING id::text",
        (API_TENANT, endpoint_hash))
    if rows is None:
        return 503, {"error": "db unavailable"}
    return 200, {"ok": True, "removed": len(rows)}


def rest_mode_on():
    """Rest mode (0091): ui_preferences rest_mode='on' কিনা।
    DB পড়া না গেলে False — push বন্ধ করে দেওয়া fail-closed নয়,
    critical খবর আটকানো বেশি ক্ষতিকর।"""
    rows = _push_db(
        "SELECT pref_value FROM ui_preferences "
        "WHERE tenant_id = %s AND pref_key = 'rest_mode'",
        (API_TENANT,))
    return bool(rows) and rows[0][0] == "on"


def send_push_to_owner(title, body, url="/#/alerts", tag="adiba",
                       source="dashboard", created_by="Alex",
                       urgency="normal", kind="alert"):
    """Alex-এর সব active subscription-এ পাঠায়; (status, payload)।

    DB transaction-এর ভেতরে network নয়: আগে তালিকা, তারপর পাঠানো,
    শেষে ফলাফল+audit একসঙ্গে। কোনো subscription না থাকলে সৎ
    উত্তর (sent 0) — ভুয়া success নয়।
    Rest mode on থাকলে normal/low urgency push suppressed হয়
    (audit log-এ [rest-suppressed] record থাকে, digest-এ যাবে);
    high urgency (voice call/critical trigger) সবসময় যাবে —
    Alex rest-এ থাকলেও জরুরি খবর আটকাবে না।
    """
    if not push_configured():
        return 503, {"error": "push এখনো configure হয়নি"}
    if urgency != "high" and rest_mode_on():
        _push_db(
            "INSERT INTO push_notifications (tenant_id, title, body, "
            "url, tag, source, created_by, sent_count, failed_count) "
            "VALUES (%s, %s, %s, %s, %s, %s, %s, 0, 0)",
            (API_TENANT, ("[rest-suppressed] " + title)[:200],
             body[:1000], url[:300], tag[:64], source[:40],
             created_by[:80]), fetch="none")
        return 200, {"ok": True, "sent": 0, "failed": 0,
                     "subscriptions": 0, "dead_disabled": 0,
                     "rest_suppressed": True}
    rows = _push_db(
        "SELECT id::text, endpoint, p256dh, auth "
        "FROM push_subscriptions WHERE tenant_id = %s "
        "AND disabled_at IS NULL ORDER BY created_at", (API_TENANT,))
    if rows is None:
        return 503, {"error": "db unavailable"}
    payload = {"title": title, "body": body, "url": url, "tag": tag,
               "kind": kind}
    sent = failed = 0
    dead_ids, fail_ids, ok_ids = [], [], []
    for sub_id, endpoint, p256dh, auth in rows:
        try:
            status, _detail = webpush_mod.send_push(
                endpoint, p256dh, auth, payload, urgency=urgency,
                topic=re.sub(r"[^A-Za-z0-9_-]", "-", tag)[:32])
        except webpush_mod.PushError:
            status = 0
        if 200 <= status < 300:
            sent += 1
            ok_ids.append(sub_id)
        else:
            failed += 1
            if status in (404, 410):
                dead_ids.append(sub_id)
            else:
                fail_ids.append(sub_id)
    # ফলাফল + audit: ব্যর্থ হলেও notification log থাকবে।
    _push_db(
        "UPDATE push_subscriptions SET disabled_at = now(), "
        "failure_count = failure_count + 1 "
        "WHERE tenant_id = %s AND id = ANY(%s::uuid[])",
        (API_TENANT, dead_ids), fetch="none") if dead_ids else None
    _push_db(
        "UPDATE push_subscriptions "
        "SET failure_count = failure_count + 1 "
        "WHERE tenant_id = %s AND id = ANY(%s::uuid[])",
        (API_TENANT, fail_ids), fetch="none") if fail_ids else None
    _push_db(
        "UPDATE push_subscriptions SET failure_count = 0, "
        "last_seen_at = now() "
        "WHERE tenant_id = %s AND id = ANY(%s::uuid[])",
        (API_TENANT, ok_ids), fetch="none") if ok_ids else None
    _push_db(
        "INSERT INTO push_notifications (tenant_id, title, body, url, "
        "tag, source, created_by, sent_count, failed_count) "
        "VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)",
        (API_TENANT, title[:200], body[:1000], url[:300], tag[:64],
         source[:40], created_by[:80], sent, failed), fetch="none")
    return 200, {"ok": True, "sent": sent, "failed": failed,
                 "subscriptions": len(rows),
                 "dead_disabled": len(dead_ids)}


# Voice call core (0042): dependency বসানো — logic api/voice_calls.py-তে,
# এখানে শুধু hook (parallel কাজের সঙ্গে সংঘর্ষ এড়াতে minimal)।
voice_calls.init(db_connect=db_connect,
                 set_tenant_context=_set_tenant_context,
                 close_db=_close_db, send_push=send_push_to_owner,
                 api_tenant=API_TENANT, secret_re=SECRET_RE)


# --- Perf Phase 2: /api/v2 slice + SSE delta (change_log) ------------------
# change_log (parallel lane-এর migration) এখনো apply না হলেও সব পথ
# graceful: v2 slice ETag/X-Snapshot-Seq ছাড়া 200, SSE পুরনো আচরণ
# হুবহু (id/replay নেই)। Table থাকলে ধরে নেওয়া আকার: seq (bigint,
# monotonic), tenant_id (text); বাকি column নামের ওপর নির্ভর নয় —
# replay row to_jsonb দিয়ে পড়ে legacy tenant:table:op:key payload-ই
# বানায় (পুরো row client-এ ফাঁস নয়)।

_SSE_REPLAY_CAP = 500
_change_log_cache = {"at": 0.0, "exists": None}
_change_log_cache_lock = threading.Lock()


def _v2_cursor_encode(updated_at, task_id):
    """Keyset cursor: base64url(JSON{updated_at,id}) — opaque client-এর
    কাছে, কিন্তু নিজেরা validate করে তবেই SQL-এ যায়।"""
    stamp = updated_at.isoformat() \
        if isinstance(updated_at, datetime.datetime) else str(updated_at)
    raw = json.dumps({"u": stamp, "i": str(task_id)},
                     separators=(",", ":")).encode("utf-8")
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def _v2_cursor_decode(raw):
    """(updated_at datetime, id str) অথবা ValueError (route 400 দেয়)।"""
    if not raw or len(raw) > 512:
        raise ValueError("cursor")
    try:
        padded = raw + "=" * (-len(raw) % 4)
        data = json.loads(base64.urlsafe_b64decode(
            padded.encode("ascii")).decode("utf-8"))
        stamp = datetime.datetime.fromisoformat(
            str(data["u"]).replace("Z", "+00:00"))
        task_id = str(data["i"])
    except Exception:
        raise ValueError("cursor") from None
    if stamp.tzinfo is None:
        stamp = stamp.replace(tzinfo=datetime.timezone.utc)
    if not re.fullmatch(
            r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-"
            r"[0-9a-fA-F]{4}-[0-9a-fA-F]{12}", task_id):
        raise ValueError("cursor")
    return stamp, task_id


def _change_log_max_seq(cur, view):
    """change_log-এর max(seq) tenant scope-এ; table/column না থাকলে
    None (503 নয়)। SAVEPOINT: ভুল query transaction বিষাক্ত করবে না,
    একই transaction-এর আসল query চলবে। খালি table = 0 (snapshot)।"""
    try:
        cur.execute("SAVEPOINT perf2_change_log")
        cur.execute("SELECT to_regclass('public.change_log')")
        row = cur.fetchone()
        if not row or row[0] is None:
            cur.execute("RELEASE SAVEPOINT perf2_change_log")
            return None
        if view == "all":
            cur.execute("SELECT max(seq) FROM change_log")
        else:
            cur.execute("SELECT max(seq) FROM change_log "
                        "WHERE tenant_id = %s", (view,))
        value = cur.fetchone()[0]
        cur.execute("RELEASE SAVEPOINT perf2_change_log")
        return int(value or 0)
    except Exception:
        try:
            cur.execute("ROLLBACK TO SAVEPOINT perf2_change_log")
            cur.execute("RELEASE SAVEPOINT perf2_change_log")
        except Exception:
            pass
        return None


def _change_log_current_seq(tenant):
    """Broadcast-এর জন্য tenant-এর বর্তমান max seq, অথবা None।
    NOTIFY payload-এ seq না থাকলে এই পথ; table না থাকলে negative
    cache 60s — প্রতি notify-তে DB ছোঁয়া নয়। ব্যর্থতা = None,
    broadcast কখনো আটকায় না।"""
    now = time.time()
    with _change_log_cache_lock:
        if _change_log_cache["exists"] is False \
                and now - _change_log_cache["at"] < 60:
            return None
    conn = db_connect()
    if conn is None:
        return None
    try:
        cur = conn.cursor()
        cur.execute("SET LOCAL statement_timeout = '2s'")
        _set_tenant_context(cur, tenant, "sse")
        seq = _change_log_max_seq(cur, tenant)
        cur.close()
    except Exception:
        seq = None
    finally:
        _close_db(conn)
    with _change_log_cache_lock:
        _change_log_cache.update(at=now, exists=seq is not None)
    return seq or None


def fetch_tasks_v2(principal=None, view=None, limit=DEFAULT_LIMIT,
                   cursor=None):
    """GET /api/v2/tasks slice: (payload, headers) অথবা (None, {})
    DB ব্যর্থ হলে। ভুল cursor-এ ValueError। Ordering updated_at
    DESC, id DESC; keyset শর্ত (updated_at,id) < cursor — offset-এর
    মতো গভীর page-এ ধীর নয়, মাঝে insert হলেও page সরে না।
    Tenant scope: _view_context + RLS + explicit tenant শর্ত
    (defense-in-depth); owner All-এই শুধু সব tenant।"""
    principal = principal or OWNER_PRINCIPAL
    view = view or principal["tenant"]
    limit = max(1, min(int(limit or DEFAULT_LIMIT), MAX_LIMIT))
    keyset = _v2_cursor_decode(cursor) if cursor else None
    conn = db_connect()
    if conn is None:
        return None, {}
    try:
        cur = conn.cursor()
        cur.execute("SET LOCAL statement_timeout = '3s'")
        tenant_ctx, owner_view = _view_context(principal, view)
        _set_tenant_context(cur, tenant_ctx, principal["actor"],
                            owner_view=owner_view)
        # Snapshot seq row query-র আগে: header-এর seq পর্যন্ত অবস্থা
        # client পেয়েছে বলে ধরা যায়, পরের বদল SSE/replay-তে আসবে।
        seq = _change_log_max_seq(cur, view)
        where, params = [], []
        if view != "all":
            where.append("t.tenant_id = %s")
            params.append(view)
        if keyset:
            where.append("(t.updated_at, t.id) < (%s, %s::uuid)")
            params.extend(keyset)
        cur.execute(
            "SELECT t.id::text AS id, t.tenant_id, t.task_key, "
            "t.title, t.status, t.assignee_team, t.assignee_agent, "
            "t.team_id, t.device, t.gate, t.priority, "
            "t.progress_pct, l.list_key, s.space_key, "
            "t.created_at, t.updated_at, t.completed_at, "
            "t.blocked_at FROM tasks t "
            "LEFT JOIN lists l ON l.id = t.list_id "
            "AND l.tenant_id = t.tenant_id "
            "LEFT JOIN spaces s ON s.id = l.space_id "
            "AND s.tenant_id = t.tenant_id "
            + ("WHERE " + " AND ".join(where) + " " if where else "")
            + "ORDER BY t.updated_at DESC, t.id DESC LIMIT %s",
            tuple(params) + (limit + 1,))
        cols = [d[0] for d in cur.description]
        rows = [dict(zip(cols, row)) for row in cur.fetchall()]
        cur.close()
    except Exception as exc:
        sys.stderr.write(
            f"fetch_tasks_v2 ব্যর্থ: {type(exc).__name__}\n")
        return None, {}
    finally:
        _close_db(conn)
    items = rows[:limit]
    next_cursor = None
    if len(rows) > limit and items:
        next_cursor = _v2_cursor_encode(items[-1]["updated_at"],
                                        items[-1]["id"])
    payload = {"items": items, "next_cursor": next_cursor,
               "limit": limit, "snapshot_seq": seq,
               "tenant_view": view}
    headers = {}
    if seq is not None:
        # ETag page-নির্দিষ্ট: একই seq হলেও অন্য cursor/limit/view
        # অন্য ETag — ভুল 304 নয়।
        page_key = hashlib.sha1(
            f"{view}|{limit}|{cursor or ''}".encode()).hexdigest()[:12]
        headers = {"ETag": f'W/"v2tasks-{seq}-{page_key}"',
                   "X-Snapshot-Seq": str(seq)}
    return payload, headers


def _change_log_payload(row, view):
    """change_log row (dict) -> legacy tenant:table:op:key payload।
    Column নামের একাধিক সম্ভাব্য রূপ; অজানা হলে নিরাপদ default।
    Colon/newline ছাঁটা — payload কাঠামো ভাঙা/জাল event নয়।"""
    def pick(*names):
        for name in names:
            value = row.get(name)
            if value not in (None, ""):
                return re.sub(r"[:\r\n]", "_", str(value))[:200]
        return ""
    tenant = pick("tenant_id") or (view if view != "all" else "")
    # 0110 schema: entity/op/entity_key; বাকিগুলো ভবিষ্যৎ রূপের জন্য।
    table = pick("entity", "table_name", "entity_table", "table",
                 "source_table") or "change_log"
    op = (pick("op", "operation", "action") or "UPDATE").upper()
    if op not in ("INSERT", "UPDATE", "DELETE"):
        op = "UPDATE"
    key = pick("entity_key", "key", "task_key", "row_key",
               "entity_id")
    return f"{tenant}:{table}:{op}:{key}"


def _sse_replay(principal, view, last_event_id):
    """Last-Event-ID replay: (items[(seq,payload)], max_seq, resync)।
    change_log/DB না থাকলে ([], None, False) — পুরনো আচরণ হুবহু।
    Gap cap-এর বেশি (>500) বা last_id max-এর এগিয়ে (DB reset)
    হলে resync=True: client পুরো refetch করবে, অর্ধেক replay নয়।
    Tenant filter explicit + RLS context দুটোই।"""
    principal = principal or OWNER_PRINCIPAL
    view = view or principal["tenant"]
    conn = db_connect()
    if conn is None:
        return [], None, False
    try:
        cur = conn.cursor()
        cur.execute("SET LOCAL statement_timeout = '3s'")
        tenant_ctx, owner_view = _view_context(principal, view)
        _set_tenant_context(cur, tenant_ctx, principal["actor"],
                            owner_view=owner_view)
        max_seq = _change_log_max_seq(cur, view)
        if max_seq is None or last_event_id is None:
            cur.close()
            return [], max_seq, False
        if last_event_id > max_seq:
            cur.close()
            return [], max_seq, True
        if view == "all":
            cur.execute(
                "SELECT seq, to_jsonb(c) FROM change_log c "
                "WHERE seq > %s ORDER BY seq ASC LIMIT %s",
                (last_event_id, _SSE_REPLAY_CAP + 1))
        else:
            cur.execute(
                "SELECT seq, to_jsonb(c) FROM change_log c "
                "WHERE seq > %s AND tenant_id = %s "
                "ORDER BY seq ASC LIMIT %s",
                (last_event_id, view, _SSE_REPLAY_CAP + 1))
        rows = cur.fetchall()
        cur.close()
    except Exception as exc:
        sys.stderr.write(
            f"sse_replay ব্যর্থ: {type(exc).__name__}\n")
        return [], None, False
    finally:
        _close_db(conn)
    if len(rows) > _SSE_REPLAY_CAP:
        return [], max_seq, True
    items = []
    for seq, row in rows:
        if isinstance(row, str):
            try:
                row = json.loads(row)
            except ValueError:
                row = {}
        items.append((int(seq),
                      _change_log_payload(row or {}, view)))
    return items, max_seq, False


def _sse_parse_seq(payload):
    """NOTIFY payload tenant:table:op:key[:seq] -> (seq|None, payload)।
    Seq থাকলে ছেঁটে legacy ৪-অংশের payload-ই client পায়।"""
    parts = payload.split(":")
    if len(parts) == 5 and parts[4].isdigit() \
            and parts[2].upper() in ("INSERT", "UPDATE", "DELETE"):
        return int(parts[4]), ":".join(parts[:4])
    return None, payload


def _chg_delta(row):
    """change_log row dict -> client delta dict (row_jsonসহ)।
    Frontend row patch-এর জন্য; tenant/entity/op/key/seq বাধ্যতামূলক।"""
    row_json = row.get("row_json") or {}
    if isinstance(row_json, str):
        try:
            row_json = json.loads(row_json)
        except ValueError:
            row_json = {}
    return {"type": "chg", "seq": int(row.get("seq") or 0),
            "tenant": row.get("tenant_id") or "",
            "entity": row.get("entity") or "",
            "op": row.get("op") or "UPDATE",
            "key": row.get("entity_key") or "",
            "row": row_json if isinstance(row_json, dict) else {}}


def fetch_changes_v2(principal=None, view=None, after=0,
                     limit=DEFAULT_LIMIT):
    """GET /api/v2/changes: (payload, headers) অথবা (None, {})।
    Tenant scope RLS + explicit শর্ত; after-এর পর cap-এর বেশি
    gap হলে resync=true, items খালি (অর্ধেক delta নয়)।"""
    principal = principal or OWNER_PRINCIPAL
    view = view or principal["tenant"]
    limit = max(1, min(int(limit or DEFAULT_LIMIT), 500))
    after = max(0, int(after or 0))
    conn = db_connect()
    if conn is None:
        return None, {}
    try:
        cur = conn.cursor()
        cur.execute("SET LOCAL statement_timeout = '3s'")
        tenant_ctx, owner_view = _view_context(principal, view)
        _set_tenant_context(cur, tenant_ctx, principal["actor"],
                            owner_view=owner_view)
        max_seq = _change_log_max_seq(cur, view)
        if max_seq is None:
            cur.close()
            return {"items": [], "snapshot_seq": None,
                    "resync": False, "tenant_view": view}, {}
        if after > max_seq or max_seq - after > _SSE_REPLAY_CAP:
            cur.close()
            return {"items": [], "snapshot_seq": max_seq,
                    "resync": True, "tenant_view": view}, \
                {"X-Snapshot-Seq": str(max_seq)}
        if view == "all":
            cur.execute(
                "SELECT seq, tenant_id, entity, op, entity_key, "
                "row_json FROM change_log WHERE seq > %s "
                "ORDER BY seq ASC LIMIT %s", (after, limit))
        else:
            cur.execute(
                "SELECT seq, tenant_id, entity, op, entity_key, "
                "row_json FROM change_log WHERE seq > %s "
                "AND tenant_id = %s ORDER BY seq ASC LIMIT %s",
                (after, view, limit))
        cols = [d[0] for d in cur.description]
        rows = [dict(zip(cols, r)) for r in cur.fetchall()]
        cur.close()
    except Exception as exc:
        sys.stderr.write(
            f"fetch_changes_v2 ব্যর্থ: {type(exc).__name__}\n")
        return None, {}
    finally:
        _close_db(conn)
    items = [_chg_delta(r) for r in rows]
    return {"items": items, "snapshot_seq": max_seq,
            "resync": False, "tenant_view": view}, \
        {"X-Snapshot-Seq": str(max_seq)}


def _fetch_change_row(seq):
    """LISTEN chg seq -> delta dict অথবা None। Owner-view read:
    hub সব tenant-এর row পড়ে, broadcast tenant filter-এই যায় —
    client-এর কাছে অন্য tenant-এর row পৌঁছায় না।"""
    conn = db_connect()
    if conn is None:
        return None
    try:
        cur = conn.cursor()
        cur.execute("SET LOCAL statement_timeout = '2s'")
        _set_tenant_context(cur, "all", "chg-hub", owner_view=True)
        cur.execute(
            "SELECT seq, tenant_id, entity, op, entity_key, "
            "row_json FROM change_log WHERE seq = %s", (seq,))
        row = cur.fetchone()
        cols = [d[0] for d in cur.description] if row else []
        cur.close()
        if not row:
            return None
        return _chg_delta(dict(zip(cols, row)))
    except Exception:
        return None
    finally:
        _close_db(conn)


def _gateway_publish(delta):
    """Go gateway hub-এ delta forward (env থাকলেই): 
    GATEWAY_PUBLISH_URL + GATEWAY_PUBLISH_KEY। ব্যর্থতা নীরব —
    Python SSE পথই primary, gateway staging fan-out।"""
    url = os.environ.get("GATEWAY_PUBLISH_URL", "")
    key = os.environ.get("GATEWAY_PUBLISH_KEY", "")
    if not url or not key:
        return
    try:
        import urllib.request
        body = json.dumps(
            {"tenant": delta["tenant"],
             "data": json.dumps(delta, separators=(",", ":"))},
            separators=(",", ":")).encode()
        req = urllib.request.Request(
            url, data=body, method="POST",
            headers={"Content-Type": "application/json",
                     "X-Publish-Key": key})
        urllib.request.urlopen(req, timeout=2).close()
    except Exception:
        pass


# --- Real-time: PG NOTIFY -> SSE ---------------------------------------------
_SSE_CLIENTS = []
_SSE_LOCK = threading.Lock()
_SSE_MAX_CLIENTS = 20


def _sse_broadcast(payload, tenant, seq=None):
    # একই tenant-এর client; owner All client ('all') সব পায় (ধাপ ৪)।
    # Perf Phase 2: queue item (seq|None, payload)। Seq-এর পথ তিনটা:
    # caller সরাসরি, NOTIFY payload-এর ৫ম অংশ, নইলে change_log
    # max(seq) lookup (table না থাকলে None = পুরনো আচরণ হুবহু)।
    if seq is None:
        seq, payload = _sse_parse_seq(payload)
    if seq is None and ":resync:" not in payload:
        seq = _change_log_current_seq(tenant)
    with _SSE_LOCK:
        clients = [c for c in _SSE_CLIENTS
                   if c["tenant"] in (tenant, "all")]
    for c in clients:
        try:
            c["q"].put_nowait((seq, payload))
        except queue.Full:
            # Event চুপচাপ হারানো নয় (tick audit 2026-12-06):
            # queue খালি করে resync marker — client refetch করলেই
            # সর্বশেষ অবস্থা পাবে, মাঝের event লাগবে না।
            try:
                while True:
                    c["q"].get_nowait()
            except queue.Empty:
                pass
            try:
                c["q"].put_nowait((seq, f"{tenant}:resync:UPDATE:"))
            except queue.Full:
                pass


def _listen_loop():
    while True:
        conn = db_connect(direct=True)
        if conn is None:
            time.sleep(5)
            continue
        try:
            conn.set_isolation_level(0)
            cur = conn.cursor()
            cur.execute("LISTEN board_events")
            cur.execute("LISTEN chg")
            cur.close()
            while True:
                ops_probes.sse_note(clients=len(_SSE_CLIENTS))
                if select.select([conn], [], [], 30) == ([], [], []):
                    continue
                conn.poll()
                while conn.notifies:
                    note = conn.notifies.pop(0)
                    if note.channel == "chg":
                        # change_log delta: row পড়ে tenant-filtered
                        # SSE broadcast + gateway fan-out। Seq parse
                        # না হলে বাদ (জাল payload নয়)।
                        if note.payload.isdigit():
                            delta = _fetch_change_row(
                                int(note.payload))
                            if delta and delta["tenant"]:
                                _resp_cache_invalidate(warm=True)
                                _sse_broadcast(
                                    json.dumps(
                                        delta,
                                        separators=(",", ":")),
                                    delta["tenant"],
                                    seq=delta["seq"])
                                _gateway_publish(delta)
                        continue
                    # payload tenant:table:op:key (0013) — ঘটনা শুধু
                    # নিজের tenant-এর client-এর কাছে (cross-match /
                    # অস্তিত্ব ফাঁস রোধ); legacy payload বাদ।
                    tenant = note.payload.split(":", 1)[0]
                    if tenant and ":" in note.payload:
                        # Data বদলেছে — micro-cache ফাঁকা, যাতে
                        # SSE পেয়ে refetch করা client পুরনো
                        # payload না পায় (superfast 2026-12-06)।
                        _resp_cache_invalidate(warm=True)
                        _sse_broadcast(note.payload, tenant)
        except Exception as exc:
            sys.stderr.write(f"listen_loop ব্যর্থ: {type(exc).__name__}\n")
            time.sleep(5)
        finally:
            try:
                _close_db(conn)
            except Exception:
                pass


def parse_limit(query):
    raw = parse_qs(query).get("limit", [None])[0]
    if raw is None:
        return DEFAULT_LIMIT
    try:
        value = int(raw)
    except (TypeError, ValueError):
        return DEFAULT_LIMIT
    if value < 1:
        return DEFAULT_LIMIT
    return min(value, MAX_LIMIT)


def parse_offset(query):
    """Pagination offset (indexing audit 2026-12-06): list endpoint-এ
    limit-এর বাইরের row পৌঁছানোর পথ; ভুল/ঋণাত্মক = 0।"""
    raw = parse_qs(query).get("offset", [None])[0]
    try:
        value = int(raw)
    except (TypeError, ValueError):
        return 0
    return max(0, min(value, 100000))


def _json_default(obj):
    if isinstance(obj, Decimal):
        return float(obj)
    return str(obj)


# Learning page YouTube player (2026-12-05): shudhu nocookie embed +
# thumbnail host, er beshi kichu noy. frame-ancestors 'none' thake —
# dashboard nije onno site-e embed hobe na.
# ElevenLabs live voice (2026-12-06): CDN নয়, সরাসরি WebSocket
# protocol — connect-src-তে শুধু provider-এর wss host; script 'self'-ই।
CSP = ("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
       "img-src 'self' data: https://i.ytimg.com; "
       "connect-src 'self' wss://api.elevenlabs.io; "
       "font-src 'self'; frame-src https://www.youtube-nocookie.com; "
       "frame-ancestors 'none'; base-uri 'none'; form-action 'self'")


class Handler(BaseHTTPRequestHandler):
    server_version = "AdibaDashboard/1.0"
    # HTTP/1.1 keep-alive: প্রতি asset-এ নতুন TCP connection নয়।
    # সব response-এ Content-Length আছে; SSE-তে Connection: close।
    protocol_version = "HTTP/1.1"

    # -- resilience wiring (FR244 Lane B, 2026-12-06) -----------------------
    # প্রতি request: X-Request-Id extract/validate (অবৈধ হলে নতুন),
    # contextvar scope, response header-এ একই id, শেষে এক লাইন
    # structured JSON log (query string নয় — secret leak পথ বন্ধ)।
    def send_response(self, code, message=None):
        self._status_code = code
        started = getattr(self, "_request_started", None)
        if started is not None and \
                getattr(self, "_first_byte_ms", None) is None:
            self._first_byte_ms = (time.monotonic() - started) * 1000
        super().send_response(code, message)
        rid = resilience.get_request_id()
        if rid:
            self.send_header(resilience.REQUEST_ID_HEADER, rid)

    def _note_response(self, response_bytes, content_encoding,
                       cache_hit=None):
        """Payload metric field (FEBE0505): body বাছাইয়ের পর
        len(body) + encoding মনে রাখা — log line ও route counter
        এখান থেকেই পড়ে। Flag off হলে কিছুই বসে না।"""
        if not _PAYLOAD_METRIC:
            return
        self._resp_bytes = max(0, int(response_bytes))
        self._resp_encoding = content_encoding \
            if content_encoding in _PAYLOAD_ENCODINGS else "identity"
        if cache_hit is not None:
            self._resp_cache_hit = bool(cache_hit)

    def _resilience_wrap(self, impl):
        self._request_started = time.monotonic()
        self._first_byte_ms = None
        self._status_code = None
        self._resp_bytes = None
        self._resp_encoding = None
        self._resp_cache_hit = None
        rid = resilience.extract_request_id(self.headers)
        with resilience.request_id_scope(rid):
            try:
                impl()
            finally:
                dur_ms = (time.monotonic()
                          - self._request_started) * 1000
                try:
                    # Path মাত্র, query string নয় — secret leak পথ
                    # বন্ধ আগের মতোই; byte field-এও tenant/query
                    # label নেই (FEBE0505)।
                    record = {
                        "ts": datetime.datetime.now(
                            datetime.timezone.utc).isoformat(),
                        "event": "http_request",
                        "request_id": rid,
                        "method": self.command,
                        "path": urlparse(self.path).path,
                        "status": self._status_code,
                        "duration_ms": round(dur_ms, 3),
                        "first_byte_ms": (
                            round(self._first_byte_ms, 3)
                            if self._first_byte_ms is not None
                            else None),
                        "instance": os.environ.get(
                            "ADIBA_INSTANCE", "blue"),
                    }
                    if _PAYLOAD_METRIC:
                        record["response_bytes"] = self._resp_bytes
                        record["content_encoding"] = \
                            self._resp_encoding
                        record["cache_hit"] = self._resp_cache_hit
                    sys.stderr.write(json.dumps(
                        record, ensure_ascii=False) + "\n")
                except Exception:
                    pass  # log ব্যর্থতায় request ভাঙা নয়

    def do_GET(self):
        self._resilience_wrap(self._do_GET_impl)

    def do_POST(self):
        self._resilience_wrap(self._do_POST_impl)

    def do_HEAD(self):
        self._resilience_wrap(self._do_HEAD_impl)

    # -- helpers -------------------------------------------------------------
    def _accepts_encoding(self, enc):
        for part in (self.headers.get("Accept-Encoding") or "").split(","):
            bits = [b.strip() for b in part.split(";")]
            if bits and bits[0].lower() in (enc, "*"):
                if any(b.replace(" ", "") == "q=0" for b in bits[1:]):
                    continue
                return True
        return False

    def _accepts_gzip(self):
        return self._accepts_encoding("gzip")

    def _headers(self, status, content_type, length, extra=None,
                 cache="no-store"):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(length))
        self.send_header("Cache-Control", cache)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy", CSP)
        for key, value in (extra or {}).items():
            # list value = একই header একাধিকবার (যেমন logout-এ
            # owner + agent session দুই Set-Cookie)।
            if isinstance(value, (list, tuple)):
                for item in value:
                    self.send_header(key, item)
            else:
                self.send_header(key, value)
        self.end_headers()

    def _send_json(self, status, payload, extra=None,
                   cache="no-store"):
        started = getattr(self, "_metric_started", None)
        # Compact + ensure_ascii=False: Bengali \uXXXX escape-এ payload
        # প্রায় দ্বিগুণ হতো; UTF-8-তে সরাসরি অনেক ছোট।
        accepts_br = self._accepts_encoding("br")
        variants = _json_variants(
            payload, want_br=accepts_br,
            want_gzip=not accepts_br and self._accepts_gzip())
        self._send_json_variants(status, variants, extra,
                                 started=started, cache=cache)

    def _send_json_variants(self, status, variants, extra=None,
                            started=None, cache_hit=None,
                            cache="no-store"):
        if started is None:
            started = getattr(self, "_metric_started", None)
        extra = dict(extra or {})
        extra.setdefault("Vary", "Accept-Encoding")
        # Brotli আগে (superfast 2026-12-06): JSON-এ gzip-এর চেয়ে
        # ~40% ছোট wire; না থাকলে/না চাইলে gzip, নইলে raw।
        encoding = "identity"
        if variants.get("br") is not None \
                and self._accepts_encoding("br"):
            body = variants["br"]
            encoding = "br"
            extra["Content-Encoding"] = "br"
        elif self._accepts_gzip() and (
                variants.get("gzip") is not None
                or len(variants["raw"]) >= 512):
            # Lazy gzip (p95 fix): cached build gzip বানায় না;
            # gzip-only client এলে একবার বানিয়ে variants-এই
            # বসে, পরের hit-এ আবার নয়।
            if variants.get("gzip") is None:
                gz = gzip.compress(variants["raw"],
                                   compresslevel=6, mtime=0)
                variants["gzip"] = gz \
                    if len(gz) < len(variants["raw"]) else False
            if variants["gzip"]:
                body = variants["gzip"]
                encoding = "gzip"
                extra["Content-Encoding"] = "gzip"
            else:
                body = variants["raw"]
        else:
            body = variants["raw"]
        # ETag/304 (perf Phase 1, F9): GET/HEAD JSON-এ If-None-Match
        # মিললে body পাঠানোই নয়। Auth/no-store অপরিবর্তিত।
        # Caller নিজে ETag দিলে (Phase 2 v2 seq-ETag) সেটাই জেতে,
        # Phase 1 hash-ETag overwrite নয়; ETag=None মানে caller
        # ETag চায় না (change_log নেই) — তখনও hash-ETag নয়।
        caller_etag = "ETag" in extra
        if extra.get("ETag") is None:
            extra.pop("ETag", None)
        etag = None if caller_etag else variants.get("etag")
        if etag and status == 200 and self.command in ("GET", "HEAD"):
            variant_etag = etag[:-1] + (
                '-br"' if encoding == "br" else
                '-gz"' if encoding == "gzip" else '"')
            extra["ETag"] = variant_etag
            inm = self.headers.get("If-None-Match") or ""
            candidates = [t.strip().removeprefix("W/")
                          for t in inm.split(",")]
            if "*" in candidates or variant_etag in candidates:
                self._note_response(0, "identity", cache_hit=cache_hit)
                self._headers(304, "application/json; charset=utf-8",
                              0, {"ETag": variant_etag,
                                  "Vary": "Accept-Encoding"},
                              cache=cache)
                if started is not None:
                    self._record_route_metric(304, 0, "identity")
                return
        self._note_response(len(body), encoding,
                            cache_hit=cache_hit)
        first_byte_ms = None
        if started is not None:
            # First-byte proxy = response-ready মুহূর্ত (header
            # পাঠানোর ঠিক আগে); মোট duration write শেষে মাপা হয়
            # — দুটো এক মান নয় (p95 fix 2026-12-06)।
            first_byte_ms = (time.monotonic() - started) * 1000
            self._metric_started = None
            # Server-Timing: browser DevTools-এই দেখা যাবে server
            # কত ms নিল, cache hit কিনা — অনুমান নয়, মাপ।
            timing = f"app;dur={first_byte_ms:.1f}"
            if cache_hit is not None:
                timing += f", cache;desc={'hit' if cache_hit else 'miss'}"
            extra.setdefault("Server-Timing", timing)
        self._headers(status, "application/json; charset=utf-8",
                      len(body), extra, cache=cache)
        if self.command != "HEAD":
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError, OSError):
                self.close_connection = True
        if started is not None:
            record_request_metric(
                self.command, urlparse(self.path).path, status,
                (time.monotonic() - started) * 1000,
                first_byte_ms=first_byte_ms,
                response_bytes=len(body),
                content_encoding=encoding)

    def _send_cached_json(self, path, principal, view, builder,
                          extra=None, cache="no-store"):
        """Dashboard/board payload micro-cache দিয়ে (key-তে
        principal kind+tenant+view — tenant isolation অটুট)।
        Builder None দিলে আগের মতোই 503।"""
        key = (path, principal["kind"], principal["tenant"],
               view or principal["tenant"])
        variants, cache_hit = cached_json_variants(key, builder)
        if variants is None:
            self._send_json(503, {"error": "db unavailable"})
            return
        self._send_json_variants(200, variants, extra,
                                 cache_hit=cache_hit, cache=cache)

    def _record_route_metric(self, status, response_bytes,
                              content_encoding):
        """Static/304-ও route metric-এ (FEBE0505; আগে duration/
        byte কোনোটাই আসত না)। Duration _metric_started (GET) বা
        _request_started (HEAD) থেকে; দুটোই না থাকলে record নয়।"""
        started = getattr(self, "_metric_started", None) \
            or getattr(self, "_request_started", None)
        if started is None:
            return
        self._metric_started = None
        record_request_metric(
            self.command, urlparse(self.path).path, status,
            (time.monotonic() - started) * 1000,
            first_byte_ms=getattr(self, "_first_byte_ms", None),
            response_bytes=response_bytes,
            content_encoding=content_encoding)

    def _send_web_v2(self, rel):
        found = web_v2_file(rel)
        if found is None:
            self._send_json(404, {"error": "web-v2 asset not found"})
            return
        full, ctype, cache = found
        entry = _web_v2_entry(full)
        if entry is None:
            self._send_json(404, {"error": "web-v2 asset not found"})
            return
        raw, gz, br = entry
        # Perf (Claude review loop 2026-12-07): v2 bundle আগে identity
        # (230KB raw) যেত; এখন cached br/gzip — ~72KB gz।
        body, encoding, extra = raw, "identity", {"Vary": "Accept-Encoding"}
        if br is not None and self._accepts_encoding("br"):
            body, encoding = br, "br"
        elif gz is not None and self._accepts_gzip():
            body, encoding = gz, "gzip"
        if encoding != "identity":
            extra["Content-Encoding"] = encoding
        self._note_response(len(body), encoding)
        self._headers(200, ctype, len(body), extra=extra, cache=cache)
        if self.command != "HEAD":
            self.wfile.write(body)
        self._record_route_metric(200, len(body), encoding)

    def _send_static(self, fname, ctype, version=None):
        try:
            body, gz, etag, br = _static_entry(fname)
        except OSError:
            self._send_json(404, {"error": "dashboard not deployed"})
            return
        if fname == "dashboard.html":
            # Versioned HTML variant cache (superfast 2026-12-06):
            # আগে প্রতি root request-এ (304 revalidation-সহ)
            # gzip-9 + brotli-11 আবার চলত — root p50 8ms বনাম
            # asset 2.6ms। HTML/asset version বদলালেই নতুন key।
            body, gz, etag, br = _versioned_html_entry(body)
        elif fname == "manifest.webmanifest":
            # FEBE0605: icon/shortcut src hash-versioned — browser
            # immutable URL fetch করবে। ctype manifest+json
            # _COMPRESSIBLE-এ নেই বলে gz/br variant serve হয় না;
            # stale compressed body যেন না যায় তাই None।
            body, etag = _versioned_manifest(body)
            gz = br = None
        cache = STATIC_CACHE_CONTROL.get(fname, "public, max-age=0, must-revalidate")
        if version and fname in _VERSIONED_ASSETS \
                and version == _asset_version(fname):
            # Hash মিলেছে মানেই এই URL-এর content কখনো বদলাবে না।
            cache = "public, max-age=31536000, immutable"
        compressible = ctype.startswith(_COMPRESSIBLE)
        use_br = br is not None and compressible \
            and self._accepts_encoding("br")
        use_gz = not use_br and gz is not None and self._accepts_gzip() \
            and compressible
        variant_etag = etag[:-1] + ('-br"' if use_br else
                                    '-gz"' if use_gz else '"')
        inm = self.headers.get("If-None-Match") or ""
        candidates = [t.strip().removeprefix("W/") for t in inm.split(",")]
        if "*" in candidates or variant_etag in candidates:
            self.send_response(304)
            self.send_header("ETag", variant_etag)
            self.send_header("Cache-Control", cache)
            self.send_header("Vary", "Accept-Encoding")
            self.send_header("Content-Length", "0")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            # 304-এ body নেই — wire byte 0, encoding identity
            # (variant etag যেটাই হোক, FEBE0405 §৩.১)।
            self._note_response(0, "identity")
            self._record_route_metric(304, 0, "identity")
            return
        extra = {"ETag": variant_etag, "Vary": "Accept-Encoding"}
        encoding = "identity"
        if use_br:
            body = br
            encoding = "br"
            extra["Content-Encoding"] = "br"
        elif use_gz:
            body = gz
            encoding = "gzip"
            extra["Content-Encoding"] = "gzip"
        self._note_response(len(body), encoding)
        self._headers(200, ctype, len(body), extra, cache=cache)
        if self.command != "HEAD":
            self.wfile.write(body)
        self._record_route_metric(200, len(body), encoding)

    def _client_ip(self):
        # Cloudflare proxied হলে আসল IP এই header-এ; সরাসরি origin-এ
        # header জাল করা যায় বলে global rate-limit-ও আছে (উপরে দেখুন)।
        cf = self.headers.get("CF-Connecting-IP")
        if cf and re.fullmatch(r"[0-9a-fA-F:.]{3,45}", cf.strip()):
            return cf.strip()
        return self.client_address[0]

    def _authed(self):
        return session_valid(self.headers.get("Cookie"))

    def _principal(self):
        """Owner cookie session অথবা agent Bearer token (0014)।
        প্রতি request-এ নতুন করে যাচাই (revoke সঙ্গে সঙ্গে কার্যকর)।"""
        if self._authed():
            return OWNER_PRINCIPAL
        auth = self.headers.get("Authorization") or ""
        if auth.strip():
            # Bearer header থাকলে সেটাই সিদ্ধান্ত — ভুল Bearer-এ
            # agent-session cookie fallback নয়।
            m = BEARER_RE.match(auth.strip())
            if not m:
                return None
            principal = verify_bearer_token(m.group(1))
        else:
            # 0085: agent session cookie (read-only, DB fresh যাচাই)।
            principal = agent_session_principal(
                self.headers.get("Cookie"))
        if principal is None:
            return None
        if token_rate_limited(principal["token_id"],
                               principal["rate_limit_per_min"]):
            return {"rate_limited": True}
        return principal

    def _require_scope(self, scope):
        """Principal ফেরত দেয়; না পারলে 401/403/429 পাঠিয়ে None।"""
        principal = self._principal()
        if principal is None:
            sys.stderr.write(
                f"auth_fail ip={self._client_ip()} "
                f"path={urlparse(self.path).path}\n")
            self._send_json(401, {"error": "unauthorized",
                                  "login": "/api/v1/login"})
            return None
        if principal.get("rate_limited"):
            self._send_json(429, {"error": "rate limit — একটু পরে "
                                           "আবার চেষ্টা করুন"})
            return None
        if not principal_has_scope(principal, scope):
            sys.stderr.write(
                f"scope_denied tenant={principal['tenant']} "
                f"agent={principal['agent']} required={scope} "
                f"path={urlparse(self.path).path}\n")
            self._send_json(403, {"error": "scope_denied",
                                  "required_scope": scope})
            return None
        return principal

    def _require_owner(self):
        principal = self._require_scope("admin:access")
        if principal is None:
            return None
        if principal["kind"] != "owner":
            # admin:access scope থাকলেও agent token-এ admin নয় —
            # শুধু Alex owner session (DB দরজাও একই নিয়মে refuse করে)।
            self._send_json(403, {"error": "শুধু Alex owner session"})
            return None
        return principal

    def _tenant_view(self, principal, query):
        """?tenant= view যাচাই (ধাপ ৪ owner-kind gate)।
        ফেরত: view slug/'all', অথবা None (error পাঠানো হয়ে গেছে)।
        Agent token অন্য tenant/All চাইলে 403 — read:all scope
        থাকলেও নয়, শুধু Alex owner cookie session।"""
        raw = (parse_qs(query).get("tenant") or [None])[0]
        if not raw:
            return principal["tenant"]
        if principal["kind"] != "owner":
            if raw != principal["tenant"]:
                sys.stderr.write(
                    f"tenant_view_denied tenant={principal['tenant']} "
                    f"agent={principal['agent']} wanted={raw[:41]}\n")
                self._send_json(403, {"error": "scope_denied",
                                      "required_scope": "read:all"})
                return None
            return raw
        if raw == "all":
            return "all"
        if not re.fullmatch(r"[a-z][a-z0-9-]{1,40}", raw):
            self._send_json(400, {"error": "tenant ঠিক নয়"})
            return None
        if raw != API_TENANT:
            tenants = fetch_tenants()
            if tenants is None:
                self._send_json(503, {"error": "db unavailable"})
                return None
            if raw not in {t["slug"] for t in tenants}:
                self._send_json(404, {"error": "tenant পাওয়া যায়নি"})
                return None
        return raw

    def _reject_owner_param(self, principal, parsed):
        """owner= param guard (462c3104): reject হলে True
        (error পাঠানো হয়ে গেছে), নইলে False। 403-এ log।"""
        error = owner_param_error(principal, parse_qs(parsed.query))
        if error is None:
            return False
        status_code, payload = error
        if status_code == 403:
            sys.stderr.write(
                f"owner_param_denied tenant={principal['tenant']} "
                f"agent={principal['agent']} path={parsed.path}\n")
        self._send_json(status_code, payload)
        return True

    def _reject_board_taskflow_filter(self, principal, parsed):
        """board/task-flow status= guard (febe1705): reject হলে
        True (error পাঠানো হয়ে গেছে), নইলে False। 403-এ log।"""
        error = board_taskflow_filter_error(
            principal, parse_qs(parsed.query))
        if error is None:
            return False
        status_code, payload = error
        if status_code == 403:
            sys.stderr.write(
                f"board_taskflow_filter_denied "
                f"tenant={principal['tenant']} "
                f"agent={principal['agent']} path={parsed.path}\n")
        self._send_json(status_code, payload)
        return True

    def _origin_ok(self):
        """POST CSRF defense-in-depth (সিদ্ধান্ত docstring-এ)।"""
        if self.headers.get("Sec-Fetch-Site", "").strip() == "cross-site":
            return False
        origin = self.headers.get("Origin")
        if origin:
            return origin.strip() == ALLOWED_ORIGIN
        referer = self.headers.get("Referer")
        if referer:
            referer = referer.strip()
            return referer == ALLOWED_ORIGIN \
                or referer.startswith(ALLOWED_ORIGIN + "/")
        return True  # non-browser client; browser Origin দমন করতে পারে না

    def _require_auth(self):
        if self._authed():
            return True
        sys.stderr.write(
            f"auth_fail ip={self._client_ip()} path={urlparse(self.path).path}\n")
        self._send_json(401, {"error": "unauthorized",
                              "login": "/api/v1/login"})
        return False

    def _read_json_body(self):
        # do_POST body আগেই পড়ে রাখে (_raw_body) — early return
        # (401/403) হলেও unread body keep-alive connection বিষাক্ত
        # করে না (Quality Gate 2026-12-05: পরের request 501 হতো)।
        raw = getattr(self, "_raw_body", None)
        if raw is None:
            try:
                length = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                length = 0
            if length <= 0 or length > MAX_BODY:
                return None
            raw = self.rfile.read(length)
        if not raw or len(raw) > MAX_BODY:
            return None
        try:
            data = json.loads(raw.decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            return None
        return data if isinstance(data, dict) else None

    def _send_app_download(self, env_var, default_name, filename,
                           content_type, error):
        """Public app download (APK/Windows installer)।

        Publish dir /opt/adiba-backend/app/, env override আগের মতো।
        ফাইল না থাকলে 404 — publish হয়নি বলে সৎ উত্তর, ভুয়া 200 নয়।
        """
        path = os.environ.get(
            env_var, os.path.join(APP_PUBLISH_DIR, default_name))
        try:
            with open(path, "rb") as fh:
                body = fh.read()
        except OSError:
            self._send_json(404, {"error": error})
            return
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header(
            "Content-Disposition",
            f'attachment; filename="{filename}"')
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self._note_response(len(body), "identity")
        self.wfile.write(body)
        # APK/installer-ই সবচেয়ে বড় একক payload — counter-এর
        # বাইরে রাখলে metric অসম্পূর্ণ থাকত (FEBE0505)।
        self._record_route_metric(200, len(body), "identity")

    # -- GET -----------------------------------------------------------------
    def _do_GET_impl(self):
        self._metric_started = time.monotonic()
        parsed = urlparse(self.path)
        path = parsed.path.rstrip("/") or "/"

        if path == "/api/v1/health":
            # গভীর healthcheck (advanced infra ধাপ ১, 2026-12-05):
            # ?deep=1 হলে DB/auth fail-এ 503 — Caddy active healthcheck
            # অসুস্থ blue/green upstream নিজে বাদ দেয়। সাধারণ health
            # আগের মতোই 200 (monitor compat)।
            started = time.monotonic()
            db = db_ok()
            auth = owner_auth_record() is not None \
                or token_hash() is not None
            deep = (parse_qs(parsed.query).get("deep") or [None])[0] == "1"
            healthy = db and auth
            self._send_json(503 if deep and not healthy else 200, {
                "status": "ok" if healthy else "degraded",
                "db": "ok" if db else "unavailable",
                "auth_configured": auth,
                "instance": os.environ.get("ADIBA_INSTANCE", "blue"),
                "port": API_PORT,
                "db_check_ms": round((time.monotonic() - started) * 1000, 1),
                # FR244 Lane B: circuit breaker অবস্থা (secret নেই)।
                "resilience": {
                    "cloudflare_verify":
                        watcher_config.cf_breaker_snapshot(),
                },
            })
            return

        if path == "/api/v1/metrics/prometheus":
            # Prometheus scrape শুধু সরাসরি localhost থেকে: Caddy
            # proxied public request-ও 127.0.0.1 দেখায়, তাই
            # forwarded header থাকলেই refuse (p95 fix 2026-12-06)।
            forwarded = any(self.headers.get(name) for name in (
                "X-Forwarded-For", "CF-Connecting-IP", "X-Real-IP"))
            if forwarded or self.client_address[0] not in (
                    "127.0.0.1", "::1"):
                self._send_json(403, {"error": "localhost only"})
                return
            body = prometheus_metrics_text().encode("utf-8")
            self._note_response(len(body), "identity")
            self._headers(200, "text/plain; version=0.0.4; "
                          "charset=utf-8", len(body))
            self.wfile.write(body)
            return

        # Perf Phase 4 flag: ?ui=v2 on the shell routes serves the
        # React build; anything else (incl. no flag) is the old UI.
        if path in ("/", "/board") and \
                (parse_qs(parsed.query).get("ui") or [None])[0] == "v2":
            self._send_web_v2("index.html")
            return
        if path == "/web-v2" or path.startswith("/web-v2/"):
            self._send_web_v2(path[len("/web-v2"):])
            return

        if path in STATIC_FILES:
            fname, ctype = STATIC_FILES[path]
            version = (parse_qs(parsed.query).get("v") or [None])[0]
            self._send_static(fname, ctype, version=version)
            return

        # App update পথ (interconnected finalization 2026-12-05):
        # manifest + Android APK + Windows installer — তিনটাই public
        # (secret নেই; login ছাড়া কোনো data মেলে না)। একটাই manifest
        # থেকে সব client নতুন version জানে, বারবার download নয়।
        if path == "/api/v1/app/latest":
            self._send_json(200, app_release_manifest())
            return

        if path == "/api/v1/push/vapid-public-key":
            # Public key public-ই (browser/SW subscribe-এ লাগে);
            # private key কখনো নয়। Configure না হলে সৎ 503।
            if not push_configured():
                self._send_json(503, {"error": "push configure হয়নি"})
                return
            self._send_json(200, {
                "public_key": webpush_mod.vapid_public_key()})
            return

        if path == "/api/v1/push/status":
            if self._require_owner() is None:
                return
            status_payload = push_status()
            if status_payload is None:
                self._send_json(503, {"error": "db unavailable"})
                return
            self._send_json(200, status_payload)
            return

        if path == "/api/v1/presence/call":
            # Presence sample read: শুধু Alex owner session।
            if self._require_owner() is None:
                return
            self._send_json(200, presence_call_snapshot())
            return

        if path.startswith(("/api/v1/voice-calls",
                            "/api/v1/voice-tools/")):
            voice_calls.handle_get(self, path, parsed.query)
            return

        if path.startswith("/api/v1/watcher-config"):
            watcher_config.handle_get(self, path, parsed.query)
            return

        if path == "/api/v1/app/apk":
            self._send_app_download(
                "ADIBA_APK_PATH", "adiba-command.apk",
                "adiba-command.apk",
                "application/vnd.android.package-archive",
                "apk not published")
            return

        if path == "/api/v1/app/windows-installer":
            self._send_app_download(
                "ADIBA_WINDOWS_INSTALLER_PATH",
                "adiba-command-setup.exe",
                "adiba-command-setup.exe",
                "application/octet-stream",
                "windows installer not published")
            return

        if path == "/api/v1/session":
            # বর্তমান principal পরিচয় (owner/agent/session-cookie) —
            # dashboard-watch agent নিজের tenant/scope যাচাই করে।
            principal = self._require_scope("read:own")
            if principal is None:
                return
            self._send_json(200, {
                "kind": principal["kind"],
                "tenant": principal["tenant"],
                "agent": principal["agent"],
                "scopes": sorted(principal["scopes"]),
                "via": principal.get("via") or (
                    "owner_session" if principal["kind"] == "owner"
                    else "bearer"),
            })
            return

        if path == "/api/v1/dashboard":
            principal = self._require_scope("read:own")
            if principal is None:
                return
            view = self._tenant_view(principal, parsed.query)
            if view is None:
                return
            # status/from_tenant/to_tenant/owner silently ignore
            # নয় (febe1905): অন্য tenant 403, নিজের/status 400;
            # tenant/slice অক্ষত।
            if self._reject_board_taskflow_filter(principal, parsed):
                return
            slice_name = (parse_qs(parsed.query).get("slice")
                          or [None])[0]
            if slice_name == "full":
                slice_name = None
            if slice_name is not None \
                    and slice_name not in DASH_SLICES:
                self._send_json(400, {"error": "unknown slice"})
                return
            headers = {}
            if principal.get("kind") == "owner":
                renewal = session_renewal_cookie(
                    self.headers.get("Cookie"))
                if renewal:
                    headers["Set-Cookie"] = renewal
            self._send_cached_json(
                path + "?slice=" + (slice_name or "full"),
                principal, view,
                lambda: fetch_dashboard(principal, view,
                                        slice_name), headers,
                cache="private, no-cache")
            return

        if path == "/api/v1/goal":
            principal = self._require_scope("read:own")
            if principal is None:
                return
            payload = fetch_goal(principal)
            if payload is None:
                self._send_json(503, {"error": "db unavailable"})
                return
            self._send_json(200, payload)
            return

        if path == "/api/v1/learning/progress":
            # Learning progress (0033): শুধু Alex owner session —
            # agent token দিয়ে Alex-এর progress পড়ার পথ নেই।
            principal = self._require_owner()
            if principal is None:
                return
            payload = fetch_learning_progress(principal)
            if payload is None:
                self._send_json(503, {"error": "db unavailable"})
                return
            self._send_json(200, payload)
            return

        if path == "/api/v1/mentor-discovery/candidates":
            # Candidate DB (0065): শুধু Alex owner session।
            principal = self._require_owner()
            if principal is None:
                return
            payload = fetch_mentor_discovery_candidates(principal)
            if payload is None:
                self._send_json(503, {"error": "db unavailable"})
                return
            self._send_json(200, payload)
            return

        if path == "/api/v1/problem-registry":
            # Problem/Decision Registry (0069): শুধু Alex owner
            # session — unauth 401, agent token 403।
            principal = self._require_owner()
            if principal is None:
                return
            payload = fetch_problem_registry(principal)
            if payload is None:
                self._send_json(503, {"error": "db unavailable"})
                return
            self._send_json(200, payload)
            return

        if path in ("/api/v1/next-moves", "/api/next-moves"):
            # Founder Next Moves (0074+0082): শুধু Alex owner
            # session — unauth 401, agent token 403। Scope
            # founder (default) অথবা mentor।
            principal = self._require_owner()
            if principal is None:
                return
            scope = (parse_qs(parsed.query).get("scope")
                     or ["founder"])[0]
            if scope not in NEXT_MOVE_SCOPES:
                self._send_json(400, {"error": "scope ঠিক নয়"})
                return
            payload = fetch_next_moves(principal, scope)
            if payload is None:
                self._send_json(503, {"error": "db unavailable"})
                return
            self._send_json(200, payload)
            return

        if path in ("/api/v1/adiba-kanban",
                    "/api/v1/adiba-kanban/problems"):
            # Adiba Personal Kanban (0080): শুধু Alex owner
            # session — unauth 401, agent token 403।
            principal = self._require_owner()
            if principal is None:
                return
            if path.endswith("/problems"):
                payload = fetch_adiba_kanban_problems(principal)
            else:
                payload = fetch_adiba_kanban(principal)
            if payload is None:
                self._send_json(503, {"error": "db unavailable"})
                return
            self._send_json(200, payload)
            return

        if path == "/api/v1/strategy-discovery/candidates":
            # Strategy candidate DB (0066): Alex owner session only.
            principal = self._require_owner()
            if principal is None:
                return
            payload = fetch_strategy_discovery_candidates(principal)
            if payload is None:
                self._send_json(503, {"error": "db unavailable"})
                return
            self._send_json(200, payload)
            return

        if path == "/api/v1/repo-discovery/candidates":
            # Repository candidate DB (0097): Alex owner session only.
            principal = self._require_owner()
            if principal is None:
                return
            payload = fetch_repo_discovery_candidates(principal)
            if payload is None:
                self._send_json(503, {"error": "db unavailable"})
                return
            self._send_json(200, payload)
            return

        if path == "/api/v1/dev-mode/comments":
            # Developer Mode comments (0100): Alex owner session
            # only; status board task থেকে derived।
            principal = self._require_owner()
            if principal is None:
                return
            query = parse_qs(parsed.query)
            route = (query.get("route") or [None])[0]
            if route is not None and (len(route) > 160
                                      or _DEV_CONTROL_RE.search(route)):
                self._send_json(400, {"error": "route invalid"})
                return
            try:
                limit = int((query.get("limit") or ["50"])[0])
                offset = int((query.get("offset") or ["0"])[0])
            except ValueError:
                self._send_json(400, {"error": "limit/offset invalid"})
                return
            payload = fetch_dev_comments(route, limit, offset,
                                         principal)
            if payload is None:
                self._send_json(503, {"error": "db unavailable"})
                return
            self._send_json(200, payload)
            return

        if path == "/api/v1/preferences":
            # UI preference (0055): শুধু Alex owner session —
            # agent token দিয়ে Alex-এর preference পড়ার পথ নেই।
            principal = self._require_owner()
            if principal is None:
                return
            payload = fetch_ui_preferences(principal)
            if payload is None:
                self._send_json(503, {"error": "db unavailable"})
                return
            # Sara load fix: ETag 304 + private, no-cache
            # (dashboard-এর একই নিয়ম; অন্য JSON no-store-ই থাকে)।
            self._send_json(200, payload,
                            cache="private, no-cache")
            return

        if path == "/api/v1/kpi":
            # KPI ধাপ ১ (0038): read:own, নিজের tenant; owner
            # ?tenant= view একই gate-এ। Period allowlist মাত্র।
            principal = self._require_scope("read:own")
            if principal is None:
                return
            view = self._tenant_view(principal, parsed.query)
            if view is None:
                return
            period = (parse_qs(parsed.query).get("period")
                      or ["week"])[0]
            if period not in kpi_metrics.PERIODS:
                self._send_json(400, {"error": "period ঠিক নয়",
                                      "allowed": list(
                                          kpi_metrics.PERIODS)})
                return
            payload = fetch_kpi(period, principal, view)
            if payload is None:
                self._send_json(503, {"error": "db unavailable"})
                return
            self._send_json(200, payload)
            return

        if path == "/api/v1/projects/next-steps":
            principal = self._require_scope("read:own")
            if principal is None:
                return
            view = self._tenant_view(principal, parsed.query)
            if view is None:
                return
            payload = fetch_project_next_steps(principal, view)
            if payload is None:
                self._send_json(503, {"error": "db unavailable"})
                return
            self._send_json(200, payload)
            return

        if path == "/api/v1/task-flow":
            principal = self._require_scope("read:own")
            if principal is None:
                return
            view = self._tenant_view(principal, parsed.query)
            if view is None:
                return
            # status/from_tenant/to_tenant/owner silently ignore
            # নয় (febe1705): অন্য tenant 403, নিজের/owner/status
            # 400; tenant/limit অক্ষত।
            if self._reject_board_taskflow_filter(principal, parsed):
                return
            raw_limit = (parse_qs(parsed.query).get("limit")
                         or [None])[0]
            payload = fetch_task_flow(principal, view, raw_limit)
            if payload is None:
                self._send_json(503, {"error": "db unavailable"})
                return
            self._send_json(200, payload)
            return

        if path == "/api/v1/board":
            principal = self._require_scope("read:own")
            if principal is None:
                return
            view = self._tenant_view(principal, parsed.query)
            if view is None:
                return
            if self._reject_owner_param(principal, parsed):
                return
            # status/from_tenant/to_tenant silently ignore নয়
            # (febe1705): অন্য tenant 403, নিজের/status 400।
            if self._reject_board_taskflow_filter(principal, parsed):
                return
            self._send_cached_json(
                path, principal, view,
                lambda: fetch_board(principal, view))
            return

        if path == "/api/v1/board/events":
            principal = self._require_scope("read:own")
            if principal is None:
                return
            view = self._tenant_view(principal, parsed.query)
            if view is None:
                return
            if self._reject_owner_param(principal, parsed):
                return
            # status/from_tenant/to_tenant silently ignore নয়
            # (febe1905): অন্য tenant 403, নিজের/status 400;
            # tenant অক্ষত (owner উপরের guard-এই)।
            if self._reject_board_taskflow_filter(principal, parsed):
                return
            self._serve_sse(principal, view)
            return

        if path == "/api/v2/changes":
            principal = self._require_scope("read:own")
            if principal is None:
                return
            view = self._tenant_view(principal, parsed.query)
            if view is None:
                return
            if self._reject_owner_param(principal, parsed):
                return
            raw_after = (parse_qs(parsed.query).get("after")
                         or ["0"])[0]
            if not str(raw_after).isdigit():
                self._send_json(400, {"error": "after ঠিক নয়"})
                return
            payload, headers = fetch_changes_v2(
                principal, view, int(raw_after),
                parse_limit(parsed.query))
            if payload is None:
                self._send_json(503, {"error": "db unavailable"})
                return
            send_headers = dict(headers)
            send_headers.setdefault("ETag", None)
            self._send_json(200, payload, extra=send_headers)
            return

        if path == "/api/v2/tasks":
            # Perf Phase 2 per-route slice: board payload-এর বদলে
            # শুধু tasks, keyset page। Auth/tenant নিয়ম board-এরই।
            principal = self._require_scope("read:own")
            if principal is None:
                return
            view = self._tenant_view(principal, parsed.query)
            if view is None:
                return
            if self._reject_owner_param(principal, parsed):
                return
            cursor = (parse_qs(parsed.query).get("cursor")
                      or [None])[0]
            try:
                payload, headers = fetch_tasks_v2(
                    principal, view, parse_limit(parsed.query),
                    cursor)
            except ValueError:
                self._send_json(400, {"error": "cursor ঠিক নয়"})
                return
            if payload is None:
                self._send_json(503, {"error": "db unavailable"})
                return
            etag = headers.get("ETag")
            if etag:
                inm = self.headers.get("If-None-Match") or ""
                candidates = [t.strip().removeprefix("W/")
                              for t in inm.split(",")]
                if "*" in candidates \
                        or etag.removeprefix("W/") in candidates:
                    self.send_response(304)
                    self.send_header("ETag", etag)
                    self.send_header("X-Snapshot-Seq",
                                     headers["X-Snapshot-Seq"])
                    self.send_header("Cache-Control", "no-store")
                    self.send_header("Content-Length", "0")
                    self.send_header("X-Content-Type-Options",
                                     "nosniff")
                    self.end_headers()
                    self._note_response(0, "identity")
                    self._record_route_metric(304, 0, "identity")
                    return
            # ETag key সবসময়: change_log না থাকলে None =
            # _send_json-এর Phase 1 hash-ETag-ও suppress।
            send_headers = dict(headers)
            send_headers.setdefault("ETag", None)
            self._send_json(200, payload, extra=send_headers)
            return

        if path == "/api/v1/brain":
            principal = self._require_scope("brain:read")
            if principal is None:
                return
            # Avatar switcher (2026-12-05): ?tenant= owner-kind
            # gate পেরিয়ে সেই agent-এর brain; 'all' = সব; agent
            # token অন্য tenant/All চাইলে 403 (ধাপ ৪ নিয়ম)।
            view = self._tenant_view(principal, parsed.query)
            if view is None:
                return
            if self._reject_owner_param(principal, parsed):
                return
            if principal["kind"] == "owner" and not (
                    parse_qs(parsed.query).get("tenant") or [None])[0]:
                view = None  # param ছাড়া owner = আগের full view
            brain_tenant, brain_owner = _brain_view_context(
                principal, view)
            payload, err = brain_graph.build_graph(
                tenant=brain_tenant, owner=brain_owner)
            if payload is None:
                self._send_json(503, {"error": err})
                return
            self._send_json(200, payload)
            return

        if path == "/api/v1/agent-cards":
            principal = self._require_scope("read:own")
            if principal is None:
                return
            view = self._tenant_view(principal, parsed.query)
            if view is None:
                return
            if self._reject_owner_param(principal, parsed):
                return
            payload = _run_queries(
                {"agent_cards": HUB_AGENT_CARDS_SQL}, principal, view)
            if payload is None:
                self._send_json(503, {"error": "db unavailable"})
                return
            self._send_json(200, {"items": payload["agent_cards"]})
            return

        if path == "/api/v1/brain/brief":
            principal = self._require_scope("brain:read")
            if principal is None:
                return
            view = self._tenant_view(principal, parsed.query)
            if view is None:
                return
            if self._reject_owner_param(principal, parsed):
                return
            brain_tenant, brain_owner = _brain_view_context(
                principal, view)
            graph, err = brain_graph.build_graph(
                tenant=brain_tenant, owner=brain_owner)
            if graph is None:
                self._send_json(503, {"error": err})
                return
            notes = [{"path": n.get("path") or n.get("id", ""),
                      "excerpt": n.get("excerpt", "")}
                     for n in graph.get("nodes", [])]
            self._send_json(200, roadmap.brief_pack(
                brain_tenant or "all", notes))
            return

        if path == "/api/v1/access":
            if self._require_owner() is None:
                return
            status, payload = fetch_access()
            self._send_json(status, payload)
            return

        if path == "/api/v1/cross-tasks":
            principal = self._require_scope("read:own")
            if principal is None:
                return
            view = self._tenant_view(principal, parsed.query)
            if view is None:
                return
            # from_tenant/to_tenant/from_agent/to_agent silently
            # ignore নয় (Hermes audit af837c92): অন্য tenant 403,
            # নিজের/owner/agent-filter 400।
            filter_error = cross_tenant_filter_error(
                principal, parse_qs(parsed.query))
            if filter_error is not None:
                status_code, payload = filter_error
                if status_code == 403:
                    sys.stderr.write(
                        f"cross_filter_denied "
                        f"tenant={principal['tenant']} "
                        f"agent={principal['agent']}\n")
                self._send_json(status_code, payload)
                return
            status_filter = (parse_qs(parsed.query).get("status")
                             or [None])[0]
            if status_filter and status_filter not in CROSS_TASK_STATUSES:
                self._send_json(400, {"error": "status ঠিক নয়"})
                return
            items = fetch_cross_tasks(
                principal, view, parse_limit(parsed.query), status_filter)
            if items is None:
                self._send_json(503, {"error": "db unavailable"})
                return
            self._send_json(200, {"items": items,
                                  "tenant": principal["tenant"]})
            return

        if path in ("/api/v1/chat/threads", "/api/v1/chat/messages",
                    "/api/v1/chat/presence"):
            # Agent poll (0023) + presence (0026): read:own, নিজের
            # tenant; owner ?tenant= দিয়ে সেই agent-এর chat/presence
            # পড়েন (view gate)।
            principal = self._require_scope("read:own")
            if principal is None:
                return
            view = self._tenant_view(principal, parsed.query)
            if view is None:
                return
            if path == "/api/v1/chat/presence":
                items = fetch_chat_presence(principal, view)
                if items is None:
                    self._send_json(503, {"error": "db unavailable"})
                    return
                self._send_json(200, {"items": items, "tenant": view})
                return
            if path == "/api/v1/chat/threads":
                items = fetch_chat_threads(principal, view)
                if items is None:
                    self._send_json(503, {"error": "db unavailable"})
                    return
                self._send_json(200, {"items": items, "tenant": view})
                return
            qs = parse_qs(parsed.query)
            thread_key = (qs.get("thread_key") or [None])[0]
            if thread_key is not None and not re.fullmatch(
                    r"[A-Za-z0-9._-]{1,80}", thread_key):
                self._send_json(400, {"error": "thread_key ঠিক নয়"})
                return
            since = (qs.get("since") or [None])[0]
            if since is not None:
                try:
                    since = datetime.datetime.fromisoformat(
                        since.replace("Z", "+00:00"))
                except ValueError:
                    self._send_json(400, {"error": "since ঠিক নয়"})
                    return
            pending = (qs.get("pending") or ["0"])[0] == "1"
            items = fetch_chat_messages(
                principal, view, thread_key, since, pending,
                parse_limit(parsed.query))
            if items is None:
                self._send_json(503, {"error": "db unavailable"})
                return
            self._send_json(200, {"items": items, "tenant": view})
            return

        if path == "/api/v1/evidence/search":
            principal = self._require_scope("read:own")
            if principal is None:
                return
            view = self._tenant_view(principal, parsed.query)
            if view is None:
                return
            query = (parse_qs(parsed.query).get("q") or [""])[0].strip()
            if not query or len(query) > 200 or SECRET_RE.search(query):
                self._send_json(400, {"error": "search query ঠিক নয়"})
                return
            items = fetch_evidence_search(
                principal, view, query, parse_limit(parsed.query))
            if items is None:
                self._send_json(503, {"error": "db unavailable"})
                return
            self._send_json(200, {"items": items, "query": query,
                                  "tenant": view})
            return

        if path == "/api/v1/background-jobs":
            principal = self._require_scope("read:own")
            if principal is None:
                return
            view = self._tenant_view(principal, parsed.query)
            if view is None:
                return
            # status/from_tenant/to_tenant/owner silently ignore
            # নয় (febe1605): অন্য tenant 403, নিজের/owner/status
            # 400; tenant/limit অক্ষত।
            filter_error = background_jobs_filter_error(
                principal, parse_qs(parsed.query))
            if filter_error is not None:
                status_code, payload = filter_error
                if status_code == 403:
                    sys.stderr.write(
                        f"background_jobs_filter_denied "
                        f"tenant={principal['tenant']} "
                        f"agent={principal['agent']}\n")
                self._send_json(status_code, payload)
                return
            items = fetch_background_jobs(
                principal, view, parse_limit(parsed.query))
            if items is None:
                self._send_json(503, {"error": "db unavailable"})
                return
            self._send_json(200, {"items": items, "tenant": view})
            return

        if path == "/api/v1/metrics/performance":
            if self._require_owner() is None:
                return
            status, payload = fetch_performance_metrics()
            self._send_json(status, payload)
            return

        table = LIST_TABLES.get(path)
        if table is not None:
            principal = self._require_scope("read:own")
            if principal is None:
                return
            # tenant/status filter silently ignore নয় (febe1505
            # audit): অন্য tenant 403, নিজের/owner/status 400।
            filter_error = list_filter_error(
                principal, parse_qs(parsed.query))
            if filter_error is not None:
                status_code, payload = filter_error
                if status_code == 403:
                    sys.stderr.write(
                        f"list_filter_denied "
                        f"tenant={principal['tenant']} "
                        f"agent={principal['agent']}\n")
                self._send_json(status_code, payload)
                return
            result = fetch_list(table, parse_limit(parsed.query),
                                principal,
                                offset=parse_offset(parsed.query))
            if result is None:
                self._send_json(503, {"error": "db unavailable"})
                return
            items, total = result
            self._send_json(200, {"items": items, "total": total,
                                  "offset": parse_offset(
                                      parsed.query),
                                  "limit": parse_limit(
                                      parsed.query)})
            return

        self._send_json(404, {"error": "not found", "path": path})

    # -- POST ----------------------------------------------------------------
    def _do_POST_impl(self):
        self._metric_started = time.monotonic()
        path = urlparse(self.path).path.rstrip("/") or "/"
        # Body আগেই পড়ো: auth/origin early return-এ unread body
        # পরের keep-alive request-কে 501 বানাত (gate প্রমাণিত)।
        # সীমার বড় body হলে connection বন্ধ করে 413।
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = -1
        if length < 0:
            self.close_connection = True
            self._send_json(400, {"error": "Content-Length ঠিক নয়"},
                            {"Connection": "close"})
            return
        if length > MAX_BODY:
            self.close_connection = True
            self._send_json(413, {"error": "body অনেক বড়"},
                            {"Connection": "close"})
            return
        self._raw_body = self.rfile.read(length) if length > 0 else b""

        if not self._origin_ok():
            sys.stderr.write(
                f"origin_reject ip={self._client_ip()} path={path}\n")
            self._send_json(403, {"error": "origin not allowed"})
            return

        if path == "/api/v1/presence/call":
            # Presence sample set: owner session অথবা agent token
            # (write:own) — call turn-এ agent on_call refresh করে,
            # শেষে off অথবা TTL 120s auto-silent। নতুন secret নয়।
            principal = self._require_scope("write:own")
            if principal is None:
                return
            data = self._read_json_body() or {}
            source = data.get("source")
            snapshot = presence_call_set(
                data.get("state"),
                source if isinstance(source, str)
                else principal["agent"])
            if snapshot is None:
                self._send_json(400, {"error": "state on_call|off"})
                return
            self._send_json(200, snapshot)
            return

        if path == "/api/v1/login":
            ip = self._client_ip()
            if login_rate_limited(ip):
                sys.stderr.write(f"auth_rate_limited ip={ip}\n")
                self._send_json(429, {"error": "অনেকবার ভুল চেষ্টা — "
                                              "১০ মিনিট পরে আবার চেষ্টা করুন"})
                return
            data = self._read_json_body() or {}
            if "email" in data or "password" in data:
                # প্রধান পথ: owner email+password (generic error —
                # কোনটা ভুল তা বলা হয় না)।
                result = verify_owner_login(data.get("email"),
                                            data.get("password"))
                if result is None:
                    self._send_json(503, {
                        "error": "email login এখনো configure হয়নি"})
                    return
                ok = result
            else:
                # Transition fallback: পুরনো token login (Android app
                # সহ)। Owner setup যাচাইয়ের পর retire হবে।
                th = token_hash()
                if not th:
                    self._send_json(503, {
                        "error": "auth এখনো configure হয়নি"})
                    return
                token = data.get("token")
                ok = isinstance(token, str) and hmac.compare_digest(
                    hashlib.sha256(token.encode("utf-8")).hexdigest(), th)
            if not ok:
                login_record_fail(ip)
                sys.stderr.write(f"auth_fail ip={ip} path=/api/v1/login\n")
                self._send_json(401, {"error": "email বা password ঠিক নয়"})
                return
            session = make_session()
            cookie = (f"{SESSION_COOKIE}={session}; Path=/; HttpOnly; "
                      f"Secure; SameSite=Strict; Max-Age={SESSION_TTL}")
            self._send_json(200, {"ok": True}, {"Set-Cookie": cookie})
            return

        if path == "/api/v1/agent-session":
            # 0085 exchange: agent নিজের Bearer token দিয়ে স্বল্প-
            # মেয়াদি read-only dashboard session cookie নেয়।
            # Owner session-এর এটা লাগে না; cookie-only principal
            # আবার exchange করতে পারে না (Bearer বাধ্যতামূলক)।
            if not (self.headers.get("Authorization") or "").strip():
                self._send_json(401, {
                    "error": "agent Bearer token দরকার",
                    "login": "/api/v1/login"})
                return
            principal = self._require_scope("read:own")
            if principal is None:
                return
            if principal["kind"] != "agent":
                self._send_json(403, {
                    "error": "agent session শুধু agent token-এর জন্য"})
                return
            value = make_agent_session(principal)
            if not value:
                self._send_json(503, {
                    "error": "auth এখনো configure হয়নি"})
                return
            cookie = (f"{AGENT_SESSION_COOKIE}={value}; Path=/; "
                      f"HttpOnly; Secure; SameSite=Strict; "
                      f"Max-Age={AGENT_SESSION_TTL}")
            sys.stderr.write(
                f"agent_session_issued tenant={principal['tenant']} "
                f"agent={principal['agent']}\n")
            self._send_json(200, {
                "ok": True, "tenant": principal["tenant"],
                "agent": principal["agent"],
                "scopes": sorted(
                    principal["scopes"] & AGENT_SESSION_SCOPES),
                "expires_in": AGENT_SESSION_TTL,
            }, {"Set-Cookie": cookie})
            return

        if path == "/api/v1/logout":
            cookies = [
                f"{SESSION_COOKIE}=; Path=/; HttpOnly; Secure; "
                "SameSite=Strict; Max-Age=0",
                f"{AGENT_SESSION_COOKIE}=; Path=/; HttpOnly; Secure; "
                "SameSite=Strict; Max-Age=0",
            ]
            self._send_json(200, {"ok": True}, {"Set-Cookie": cookies})
            return

        if path == "/api/v1/decisions":
            principal = self._require_scope("decision:submit")
            if principal is None:
                return
            data = self._read_json_body()
            if data is None:
                self._send_json(400, {"error": "JSON body দরকার"})
                return
            request_key = data.get("request_key")
            verdict = data.get("verdict")
            note = data.get("note")
            if not isinstance(request_key, str) \
                    or not re.fullmatch(r"[A-Za-z0-9._-]{1,120}",
                                        request_key):
                self._send_json(400, {"error": "request_key ঠিক নয়"})
                return
            if verdict not in VERDICTS:
                self._send_json(400, {"error": "verdict ঠিক নয়"})
                return
            if note is not None and not isinstance(note, str):
                self._send_json(400, {"error": "note ঠিক নয়"})
                return
            if note and SECRET_RE.search(note):
                self._send_json(400, {"error": "note-এ secret-ধাঁচের লেখা "
                                              "রাখা যাবে না"})
                return
            status, payload = submit_decision(request_key, verdict, note,
                                              principal)
            self._send_json(status, payload)
            return

        if path in ("/api/v1/chat/messages", "/api/v1/chat/reply",
                    "/api/v1/chat/read", "/api/v1/chat/presence",
                    "/api/v1/chat/receipt"):
            # Chat bridge (0023): messages/read শুধু Alex owner
            # session (tenant-targeted); reply শুধু agent principal
            # (নিজের tenant/thread, DB দরজা agent_key বাঁধে)।
            # Presence/receipt (0026): শুধু agent principal।
            principal = self._require_scope("write:own")
            if principal is None:
                return
            data = self._read_json_body()
            if data is None:
                self._send_json(400, {"error": "JSON body দরকার"})
                return
            if path == "/api/v1/chat/presence":
                if principal["kind"] == "owner":
                    self._send_json(403, {
                        "error": "presence শুধু agent-এর — owner "
                                 "heartbeat দিতে পারবেন না"})
                    return
                status = data.get("status") or "online"
                if status not in PRESENCE_STATUSES:
                    self._send_json(400, {
                        "error": "presence status ঠিক নয় — "
                                 "online/busy/away"})
                    return
                status_code, payload = submit_chat_presence(
                    status, principal)
                self._send_json(status_code, payload)
                return
            thread_key = data.get("thread_key")
            if not isinstance(thread_key, str) or not re.fullmatch(
                    r"[A-Za-z0-9._-]{1,80}", thread_key):
                self._send_json(400, {"error": "thread_key ঠিক নয়"})
                return
            if path == "/api/v1/chat/reply":
                if principal["kind"] == "owner":
                    self._send_json(403, {
                        "error": "reply শুধু agent-এর — owner send "
                                 "/api/v1/chat/messages দিয়ে"})
                    return
                body = data.get("body")
                if not isinstance(body, str) or not body.strip() \
                        or len(body) > 4000:
                    self._send_json(400, {"error": "message ঠিক নয়"})
                    return
                if SECRET_RE.search(body):
                    self._send_json(400, {
                        "error": "message-এ secret-ধাঁচের লেখা "
                                 "রাখা যাবে না"})
                    return
                status, payload = submit_chat_reply(
                    thread_key, body, principal)
                self._send_json(status, payload)
                return
            if path == "/api/v1/chat/receipt":
                if principal["kind"] == "owner":
                    self._send_json(403, {
                        "error": "read receipt শুধু agent-এর — "
                                 "owner /api/v1/chat/read দিয়ে"})
                    return
                status, payload = submit_chat_receipt(
                    thread_key, principal)
                self._send_json(status, payload)
                return
            # messages + read: owner-kind gate (agent token 403)।
            if principal["kind"] != "owner":
                self._send_json(403, {
                    "error": "শুধু Alex owner session — agent reply "
                             "/api/v1/chat/reply দিয়ে"})
                return
            tenant = data.get("tenant") or principal["tenant"]
            if not isinstance(tenant, str) or tenant == "all" \
                    or not re.fullmatch(r"[a-z][a-z0-9-]{1,40}", tenant):
                self._send_json(400, {"error": "tenant ঠিক নয় — "
                                              "নির্দিষ্ট agent বেছে নিন"})
                return
            if tenant != API_TENANT:
                tenants = fetch_tenants()
                if tenants is None:
                    self._send_json(503, {"error": "db unavailable"})
                    return
                if tenant not in {t["slug"] for t in tenants}:
                    self._send_json(404,
                                    {"error": "tenant পাওয়া যায়নি"})
                    return
            if path == "/api/v1/chat/read":
                status, payload = submit_chat_read(
                    thread_key, principal, tenant)
                self._send_json(status, payload)
                return
            body = data.get("body")
            if not isinstance(body, str) or not body.strip() \
                    or len(body) > 4000:
                self._send_json(400, {"error": "message ঠিক নয়"})
                return
            if SECRET_RE.search(body):
                self._send_json(400, {"error": "message-এ secret-ধাঁচের "
                                              "লেখা রাখা যাবে না"})
                return
            status, payload = submit_chat_message(
                thread_key, body, principal, tenant)
            self._send_json(status, payload)
            return

        if path == "/api/v1/attention/actions":
            principal = self._require_scope("write:own")
            if principal is None:
                return
            data = self._read_json_body()
            if data is None:
                self._send_json(400, {"error": "JSON body দরকার"})
                return
            item_id = data.get("item_id")
            action = data.get("action")
            snooze_hours = data.get("snooze_hours")
            if not isinstance(item_id, str) or not re.fullmatch(
                    r"[A-Za-z0-9:._-]{1,160}", item_id):
                self._send_json(400, {"error": "item_id ঠিক নয়"})
                return
            if action not in ATTENTION_ACTIONS:
                self._send_json(400, {"error": "action ঠিক নয়"})
                return
            if action == "snooze" and snooze_hours not in SNOOZE_HOURS:
                self._send_json(400, {"error": "snooze_hours ঠিক নয়"})
                return
            if action != "snooze":
                snooze_hours = None
            status, payload = submit_attention_action(
                item_id, action, snooze_hours, principal)
            self._send_json(status, payload)
            return

        if path == "/api/v1/goal/tasks/dispatch":
            # Goal click-dispatch (0024): শুধু Alex owner session
            # (agent token 403; Origin check do_POST-এ global)।
            # Preparation task মাত্র — Tier C কখনো নয়।
            principal = self._require_owner()
            if principal is None:
                return
            data = self._read_json_body()
            if data is None:
                self._send_json(400, {"error": "JSON body দরকার"})
                return
            task_key = data.get("task_key")
            if not isinstance(task_key, str) or not re.fullmatch(
                    r"[a-z0-9][a-z0-9-]{1,80}", task_key):
                self._send_json(400, {"error": "task_key ঠিক নয়"})
                return
            status, payload = submit_goal_dispatch(task_key, principal)
            self._send_json(status, payload)
            return

        if path == "/api/v1/projects/next-steps/dispatch":
            # Next-step click-dispatch (0028): শুধু Alex owner session
            # (agent token 403; Origin check do_POST-এ global)।
            # Ready item মাত্র; preparation task, Tier C কখনো নয়।
            principal = self._require_owner()
            if principal is None:
                return
            data = self._read_json_body()
            if data is None:
                self._send_json(400, {"error": "JSON body দরকার"})
                return
            item_key = data.get("item_key")
            if not isinstance(item_key, str) or not re.fullmatch(
                    r"[a-z0-9][a-z0-9-]{1,80}", item_key):
                self._send_json(400, {"error": "item_key ঠিক নয়"})
                return
            status, payload = submit_project_next_step_dispatch(
                item_key, principal)
            self._send_json(status, payload)
            return

        if path == "/api/v1/automation/quick-dispatch":
            # Quick dispatch (0030): শুধু Alex owner session।
            # Receipt সঙ্গে সঙ্গে; Tier C ভাষা DB দরজায় gate+card।
            principal = self._require_owner()
            if principal is None:
                return
            data = self._read_json_body()
            if data is None:
                self._send_json(400, {"error": "JSON body দরকার"})
                return
            title = data.get("title")
            detail = data.get("detail") or ""
            team_key = data.get("team_key") or None
            priority = data.get("priority") or "normal"
            list_key = data.get("list_key") or "operations-main"
            if not isinstance(title, str) \
                    or not (3 <= len(title.strip()) <= 200) \
                    or not isinstance(detail, str) \
                    or len(detail) > 2000 \
                    or (team_key is not None and (
                        not isinstance(team_key, str)
                        or not re.fullmatch(r"[a-z0-9][a-z0-9-]{1,60}",
                                            team_key))) \
                    or priority not in ("low", "normal", "high",
                                        "urgent") \
                    or list_key not in ("mentor-01-main",
                                        "mentor-02-main",
                                        "mentor-03-main",
                                        "strategy-main", "backend-main",
                                        "operations-main",
                                        "owner-decisions"):
                self._send_json(400, {"error": "dispatch input ঠিক নয়"})
                return
            if SECRET_RE.search(title) or SECRET_RE.search(detail):
                self._send_json(400, {
                    "error": "secret-ধাঁচের লেখা board-এ রাখা যাবে না"})
                return
            if TITLE_NON_ENGLISH_RE.search(title):
                self._send_json(400, {"error": TITLE_ENGLISH_ERROR})
                return
            status, payload = submit_quick_dispatch(
                title.strip(), detail.strip(), team_key, priority,
                list_key, principal)
            self._send_json(status, payload)
            return

        if path == "/api/v1/automation/pause":
            # Pause kill-switch (0030): শুধু Alex owner session।
            principal = self._require_owner()
            if principal is None:
                return
            data = self._read_json_body()
            if data is None or not isinstance(data.get("paused"), bool):
                self._send_json(400, {"error": "paused (true/false) দরকার"})
                return
            reason = data.get("reason") or ""
            if not isinstance(reason, str) or len(reason) > 500 \
                    or SECRET_RE.search(reason):
                self._send_json(400, {"error": "pause reason ঠিক নয়"})
                return
            status, payload = submit_automation_pause(
                data["paused"], reason.strip(), principal)
            self._send_json(status, payload)
            return

        if path == "/api/v1/mentor-discovery/clone":
            # Clone (0065): শুধু Alex owner session; body-তে শুধু
            # candidate_key — বাকি তথ্য DB row থেকে, বানানো নয়।
            principal = self._require_owner()
            if principal is None:
                return
            data = self._read_json_body()
            if data is None:
                self._send_json(400, {"error": "JSON body দরকার"})
                return
            candidate_key = data.get("candidate_key")
            if not isinstance(candidate_key, str) or not re.fullmatch(
                    r"[a-z0-9][a-z0-9-]{1,60}", candidate_key):
                self._send_json(400,
                                {"error": "candidate_key ঠিক নয়"})
                return
            status, payload = submit_mentor_clone(
                candidate_key, principal)
            self._send_json(status, payload)
            return

        if path == "/api/v1/strategy-discovery/clone":
            # Clone the Strategy (0066): Alex owner session only;
            # body only candidate_key, rest from DB row.
            principal = self._require_owner()
            if principal is None:
                return
            data = self._read_json_body()
            if data is None:
                self._send_json(400, {"error": "JSON body required"})
                return
            # Frontend toggle {strategy_id} পাঠায়, mentor pattern
            # {candidate_key} — দুটোই একই candidate id।
            candidate_key = (data.get("candidate_key")
                             or data.get("strategy_id"))
            if not isinstance(candidate_key, str) or not re.fullmatch(
                    r"[a-z0-9][a-z0-9-]{1,60}", candidate_key):
                self._send_json(400,
                                {"error": "candidate_key invalid"})
                return
            status, payload = submit_strategy_clone(
                candidate_key, principal)
            self._send_json(status, payload)
            return

        if path == "/api/v1/repo-discovery/dispatch":
            # Dispatch (0097): Alex owner session only; body only
            # candidate_key, rest from DB row. Board task, not trade.
            principal = self._require_owner()
            if principal is None:
                return
            data = self._read_json_body()
            if data is None:
                self._send_json(400, {"error": "JSON body required"})
                return
            candidate_key = data.get("candidate_key")
            if not isinstance(candidate_key, str) or not re.fullmatch(
                    r"[a-z0-9][a-z0-9-]{1,60}", candidate_key):
                self._send_json(400,
                                {"error": "candidate_key invalid"})
                return
            status, payload = submit_repo_dispatch(
                candidate_key, principal)
            self._send_json(status, payload)
            return

        if path == "/api/v1/dev-mode/comments":
            # Developer Mode dispatch (0100): Alex owner session
            # only. Receipt সঙ্গে সঙ্গে; Tier C ভাষা DB দরজায়
            # gate+decision card, dispatch মানেই অনুমোদন নয়।
            principal = self._require_owner()
            if principal is None:
                return
            data = self._read_json_body()
            if data is None:
                self._send_json(400, {"error": "JSON body required"})
                return
            clean, error = dev_comment_input(data)
            if clean is None:
                self._send_json(400, {"error": error})
                return
            status, payload = submit_dev_comment(clean, principal)
            self._send_json(status, payload)
            return

        if path in ("/api/v1/next-moves/dispatch",
                    "/api/next-moves/dispatch",
                    "/api/v1/next-moves/dispatch-many",
                    "/api/next-moves/dispatch-many",
                    "/api/v1/next-moves/tick",
                    "/api/next-moves/tick",
                    "/api/v1/next-moves/complete",
                    "/api/next-moves/complete",
                    "/api/v1/next-moves/refill",
                    "/api/next-moves/refill",
                    "/api/v1/next-moves/cards",
                    "/api/next-moves/cards"):
            # Founder Next Moves (0074+0082): শুধু Alex owner
            # session; body-তে card_key/card_keys — card তথ্য DB
            # row থেকে। Tier C dispatch auto execution নয়।
            principal = self._require_owner()
            if principal is None:
                return
            action = path.rsplit("/", 1)[-1]
            data = self._read_json_body()
            if action == "refill":
                scope = (data or {}).get("scope")
                if scope is not None and scope not in NEXT_MOVE_SCOPES:
                    self._send_json(400, {"error": "scope ঠিক নয়"})
                    return
                status, payload = submit_next_move_refill(
                    principal, scope)
                self._send_json(status, payload)
                return
            if data is None:
                self._send_json(400, {"error": "JSON body দরকার"})
                return
            if action == "dispatch-many":
                card_keys = data.get("card_keys")
                if not isinstance(card_keys, list) \
                        or not 1 <= len(card_keys) <= 15 \
                        or len(set(card_keys)) != len(card_keys) \
                        or any(not isinstance(k, str)
                               or not re.fullmatch(
                                   r"[a-z0-9][a-z0-9-]{2,80}", k)
                               for k in card_keys):
                    self._send_json(400,
                                    {"error": "card_keys ঠিক নয়"})
                    return
                status, payload = submit_next_move_dispatch_many(
                    card_keys, principal)
                self._send_json(status, payload)
                return
            if action == "cards":
                card = data.get("card") or data
                if not isinstance(card, dict) or not isinstance(
                        card.get("card_key"), str) \
                        or not re.fullmatch(
                            r"[a-z0-9][a-z0-9-]{2,80}",
                            card["card_key"]):
                    self._send_json(400,
                                    {"error": "card ঠিক নয়"})
                    return
                if card.get("scope", "founder") not in NEXT_MOVE_SCOPES:
                    self._send_json(400, {"error": "scope ঠিক নয়"})
                    return
                status, payload = submit_next_move_card(
                    card, principal)
                self._send_json(status, payload)
                return
            card_key = (data.get("card_key") or data.get("key"))
            if not isinstance(card_key, str) or not re.fullmatch(
                    r"[a-z0-9][a-z0-9-]{2,80}", card_key):
                self._send_json(400,
                                {"error": "card_key ঠিক নয়"})
                return
            if action == "dispatch":
                status, payload = submit_next_move_dispatch(
                    card_key, principal)
            elif action == "tick":
                ticked = data.get("ticked", True)
                if not isinstance(ticked, bool):
                    self._send_json(400,
                                    {"error": "ticked ঠিক নয়"})
                    return
                status, payload = submit_next_move_tick(
                    card_key, ticked, principal)
            else:
                status, payload = submit_next_move_complete(
                    card_key, principal)
            self._send_json(status, payload)
            return

        if path in ("/api/v1/adiba-kanban/create",
                    "/api/v1/adiba-kanban/advance",
                    "/api/v1/adiba-kanban/watcher-result",
                    "/api/v1/adiba-kanban/problems"):
            # Adiba Personal Kanban (0080): শুধু Alex owner
            # session; stage/evidence/severity guard DB দরজায়।
            # Secret-ধাঁচের লেখা DB-তে যাওয়ার আগেই refuse।
            principal = self._require_owner()
            if principal is None:
                return
            data = self._read_json_body()
            if data is None:
                self._send_json(400, {"error": "JSON body দরকার"})
                return
            if SECRET_RE.search(json.dumps(data, ensure_ascii=False)):
                self._send_json(400, {
                    "error": "secret-ধাঁচের লেখা রাখা যাবে না"})
                return
            action = path.rsplit("/", 1)[-1]
            if action == "create":
                card = data.get("card") or data
                if not isinstance(card, dict) or not isinstance(
                        card.get("card_key"), str) \
                        or not re.fullmatch(
                            r"[a-z0-9][a-z0-9-]{2,80}",
                            card["card_key"]) \
                        or not isinstance(card.get("title"), str) \
                        or TITLE_NON_ENGLISH_RE.search(card["title"]) \
                        or not isinstance(
                            card.get("alex_instruction"), str) \
                        or len(card["alex_instruction"].strip()) < 8:
                    self._send_json(400, {"error": "card ঠিক নয়"})
                    return
                status, payload = submit_adiba_kanban_create(
                    card, principal)
            elif action == "problems":
                problem = data.get("problem") or data
                if not isinstance(problem, dict) \
                        or not isinstance(problem.get("title"), str) \
                        or len(problem["title"].strip()) < 8 \
                        or problem.get("severity") not in (
                            "critical", "high", "medium", "low"):
                    self._send_json(400, {
                        "error": "title/severity ঠিক নয়"})
                    return
                status, payload = submit_problem_create(
                    problem, principal)
            else:
                card_key = (data.get("card_key")
                            or data.get("key"))
                if not isinstance(card_key, str) \
                        or not re.fullmatch(
                            r"[a-z0-9][a-z0-9-]{2,80}", card_key):
                    self._send_json(400,
                                    {"error": "card_key ঠিক নয়"})
                    return
                if action == "advance":
                    to_stage = data.get("to_stage")
                    if to_stage not in ADIBA_KANBAN_STAGES:
                        self._send_json(400,
                                        {"error": "to_stage ঠিক নয়"})
                        return
                    status, payload = submit_adiba_kanban_advance(
                        card_key, to_stage,
                        data.get("evidence"),
                        data.get("board_task_key"),
                        data.get("owner_team"), principal)
                else:  # watcher-result
                    watcher_status = data.get("status")
                    if watcher_status not in ("maintained",
                                              "broken"):
                        self._send_json(400,
                                        {"error": "status ঠিক নয়"})
                        return
                    status, payload = submit_adiba_kanban_watcher(
                        card_key, watcher_status,
                        data.get("note"), principal)
            self._send_json(status, payload)
            return

        if path == "/api/v1/learning/progress":
            # Learning progress (0033): শুধু Alex owner session
            # (agent token 403; Origin check do_POST-এ global)।
            principal = self._require_owner()
            if principal is None:
                return
            data = self._read_json_body()
            if data is None:
                self._send_json(400, {"error": "JSON body দরকার"})
                return
            card_key = data.get("card_key")
            learned = data.get("learned")
            if not isinstance(card_key, str) or not re.fullmatch(
                    r"[a-z0-9][a-z0-9-]{1,80}", card_key) \
                    or not isinstance(learned, bool):
                self._send_json(400, {
                    "error": "card_key/learned ঠিক নয়"})
                return
            status, payload = submit_learning_progress(
                card_key, learned, principal)
            self._send_json(status, payload)
            return

        if path == "/api/v1/preferences":
            # UI preference (0055): শুধু Alex owner session
            # (agent token 403; Origin check do_POST-এ global)।
            principal = self._require_owner()
            if principal is None:
                return
            data = self._read_json_body()
            if data is None:
                self._send_json(400, {"error": "JSON body দরকার"})
                return
            key = data.get("key")
            value = data.get("value")
            if not ui_preference_value_ok(key, value):
                self._send_json(400, {"error": "key/value ঠিক নয়"})
                return
            status, payload = submit_ui_preference(
                key, value, principal)
            self._send_json(status, payload)
            return

        if path == "/api/v1/brain/diff":
            # Roadmap ধাপ ৩: dry_run diff — লেখার আগে দেখা, write নয়।
            principal = self._require_scope("brain:read")
            if principal is None:
                return
            data = self._read_json_body()
            if data is None or not isinstance(data.get("new_text"), str):
                self._send_json(400, {"error": "new_text দরকার"})
                return
            self._send_json(200, roadmap.brain_diff(
                data.get("old_text") or "", data["new_text"],
                str(data.get("filename") or "note.md")[:120]))
            return

        if path == "/api/v1/figure-check":
            # Roadmap ধাপ ৪: সংখ্যা brief-এর সঙ্গে মেলানো; refuse log DB-তে।
            principal = self._require_scope("write:own")
            if principal is None:
                return
            data = self._read_json_body()
            if data is None or not isinstance(data.get("claimed"), dict) \
                    or not isinstance(data.get("brief"), dict):
                self._send_json(400, {"error": "claimed+brief dict দরকার"})
                return
            result = record_figure_check(
                principal, str(data.get("subject") or "figure-check")[:200],
                data["claimed"], data["brief"])
            if result is None:
                self._send_json(503, {"error": "db unavailable"})
                return
            self._send_json(200, result)
            return

        if path == "/api/v1/brain/inbox":
            # ধাপ ৬: brain:write-inbox — শুধু নিজের tenant inbox।
            # Tenant principal থেকে, body থেকে কখনো নয়; filename
            # plain .md, traversal/overwrite/secret বন্ধ (brain.py)।
            principal = self._require_scope("brain:write-inbox")
            if principal is None:
                return
            data = self._read_json_body()
            if data is None:
                self._send_json(400, {"error": "JSON body দরকার"})
                return
            try:
                rel = brain_graph.write_inbox(
                    principal["tenant"], data.get("filename"),
                    data.get("content"))
            except brain_graph.InboxWriteError as exc:
                self._send_json(exc.status, {"error": str(exc)})
                return
            sys.stderr.write(
                f"brain_inbox tenant={principal['tenant']} "
                f"agent={principal['agent']} path={rel}\n")
            self._send_json(201, {"ok": True, "path": rel,
                                  "sync": "staging; vault sync-এর পর "
                                          "graph-এ আসবে"})
            return

        if path == "/api/v1/background-jobs":
            principal = self._require_scope("write:own")
            if principal is None:
                return
            data = self._read_json_body()
            if data is None:
                self._send_json(400, {"error": "JSON body দরকার"})
                return
            job_type = data.get("job_type")
            payload = data.get("payload") or {}
            dedupe_key = data.get("dedupe_key")
            priority = data.get("priority", 100)
            delay_seconds = data.get("delay_seconds", 0)
            max_attempts = data.get("max_attempts", 3)
            if job_type not in BACKGROUND_JOB_TYPES \
                    or not isinstance(payload, dict) \
                    or set(payload) - {"message"} \
                    or (payload.get("message") is not None and (
                        not isinstance(payload["message"], str)
                        or len(payload["message"]) > 200)) \
                    or (dedupe_key is not None and (
                        not isinstance(dedupe_key, str)
                        or not re.fullmatch(r"[A-Za-z0-9._:-]{1,120}",
                                            dedupe_key))) \
                    or isinstance(priority, bool) \
                    or not isinstance(priority, int) \
                    or not (0 <= priority <= 100) \
                    or isinstance(delay_seconds, bool) \
                    or not isinstance(delay_seconds, int) \
                    or not (0 <= delay_seconds <= 86400) \
                    or isinstance(max_attempts, bool) \
                    or not isinstance(max_attempts, int) \
                    or not (1 <= max_attempts <= 10):
                self._send_json(400, {"error": "job input ঠিক নয়"})
                return
            payload_text = json.dumps(payload, ensure_ascii=False)
            if len(payload_text.encode("utf-8")) > 4096 \
                    or SECRET_RE.search(payload_text):
                self._send_json(400, {"error": "job payload ঠিক নয়"})
                return
            status, result = enqueue_background_job(
                job_type, payload, dedupe_key, priority, delay_seconds,
                max_attempts, principal)
            self._send_json(status, result)
            return

        if path == "/api/v1/cross-tasks":
            principal = self._require_scope("task:delegate")
            if principal is None:
                return
            data = self._read_json_body()
            if data is None:
                self._send_json(400, {"error": "JSON body দরকার"})
                return
            to_tenant = data.get("to_tenant")
            to_agent = data.get("to_agent")
            title = data.get("title")
            body = data.get("body") or ""
            priority = data.get("priority") or "normal"
            evidence_ref = data.get("evidence_ref")
            if not isinstance(to_tenant, str) or not re.fullmatch(
                    r"[a-z][a-z0-9-]{1,40}", to_tenant) \
                    or (to_agent is not None and (
                        not isinstance(to_agent, str)
                        or not re.fullmatch(r"[A-Za-z0-9._-]{1,80}",
                                            to_agent))) \
                    or not isinstance(title, str) \
                    or not (1 <= len(title.strip()) <= 200) \
                    or not isinstance(body, str) or len(body) > 4000 \
                    or priority not in CROSS_TASK_PRIORITIES \
                    or (evidence_ref is not None and (
                        not isinstance(evidence_ref, str)
                        or not (1 <= len(evidence_ref.strip()) <= 500))):
                self._send_json(400, {"error": "cross-task input ঠিক নয়"})
                return
            if SECRET_RE.search(title) or SECRET_RE.search(body) \
                    or (evidence_ref
                        and SECRET_RE.search(evidence_ref)):
                self._send_json(400, {"error": "cross-task-এ secret-ধাঁচের "
                                              "লেখা রাখা যাবে না"})
                return
            status, payload = create_cross_task(
                to_tenant, to_agent, title.strip(), body, principal,
                priority=priority,
                evidence_ref=(evidence_ref.strip()
                              if evidence_ref else None))
            self._send_json(status, payload)
            return

        decide_match = re.fullmatch(
            r"/api/v1/cross-tasks/([0-9a-f-]{36})"
            r"/(accept|reject|done|block|unblock)",
            path)
        if decide_match:
            principal = self._require_scope("write:own")
            if principal is None:
                return
            data = self._read_json_body() or {}
            # status_note alias: DB column-এর নামে পাঠালেও গ্রহণ
            # (Hermes 2026-12-07: status_note field ignore হয়ে
            # valid done-ও 422 খেয়েছিল)।
            note = data.get("note")
            if note is None:
                note = data.get("status_note")
            evidence_ref = data.get("evidence_ref")
            if note is not None and not isinstance(note, str):
                self._send_json(400, {"error": "note লেখা (string) হতে হবে"})
                return
            if evidence_ref is not None and (
                    not isinstance(evidence_ref, str)
                    or not (1 <= len(evidence_ref.strip()) <= 500)):
                self._send_json(400, {"error": "evidence_ref ঠিক নয়"})
                return
            if (note and SECRET_RE.search(note)) or (
                    evidence_ref and SECRET_RE.search(evidence_ref)):
                self._send_json(400, {"error": "cross-task-এ secret-ধাঁচের "
                                              "লেখা রাখা যাবে না"})
                return
            status, payload = decide_cross_task(
                decide_match.group(1), decide_match.group(2), principal,
                note=(note.strip() if note else None),
                evidence_ref=(evidence_ref.strip()
                              if evidence_ref else None))
            self._send_json(status, payload)
            return

        cancel_match = re.fullmatch(
            r"/api/v1/cross-tasks/([0-9a-f-]{36})/cancel", path)
        if cancel_match:
            # 0092: delegate scope-ই cancel দরজা (brother
            # receive-only সীমা অটুট); DB sender check authority।
            principal = self._require_scope("task:delegate")
            if principal is None:
                return
            data = self._read_json_body() or {}
            note = data.get("note")
            if note is not None and not isinstance(note, str):
                self._send_json(400, {"error": "note লেখা (string) হতে হবে"})
                return
            if note and SECRET_RE.search(note):
                self._send_json(400, {"error": "cross-task-এ secret-ধাঁচের "
                                              "লেখা রাখা যাবে না"})
                return
            status, payload = cancel_cross_task(
                cancel_match.group(1), principal,
                note=(note.strip() if note else None))
            self._send_json(status, payload)
            return

        progress_match = re.fullmatch(
            r"/api/v1/tasks/([A-Za-z0-9][A-Za-z0-9._-]{1,140})/progress",
            path)
        if progress_match:
            principal = self._require_scope("write:own")
            if principal is None:
                return
            data = self._read_json_body()
            if data is None:
                self._send_json(400, {"error": "JSON body দরকার"})
                return
            progress_pct = data.get("progress_pct")
            note = data.get("note")
            if not isinstance(progress_pct, int) \
                    or isinstance(progress_pct, bool) \
                    or not (0 <= progress_pct <= 99) \
                    or (note is not None and (
                        not isinstance(note, str)
                        or len(note) > 1000)):
                self._send_json(400, {
                    "error": "progress_pct (0-99)/note ঠিক নয়; "
                             "100/সম্পন্ন verification+evidence পথে"})
                return
            if note and SECRET_RE.search(note):
                self._send_json(400, {"error": "note-এ secret-ধাঁচের "
                                              "লেখা রাখা যাবে না"})
                return
            status, payload = submit_task_progress(
                progress_match.group(1), progress_pct,
                note.strip() if note else None, principal)
            self._send_json(status, payload)
            return

        if path.startswith("/api/v1/voice-tools/"):
            # Dashboard call-Adiba webhook tool (2026-12-06): owner
            # session নয়, tool-secret header gate voice_calls-এ;
            # read-only tool + relay_task মাত্র, write tool নেই।
            voice_calls.handle_tool_post(self, path)
            return

        if path.startswith("/api/v1/voice-calls"):
            voice_calls.handle_post(self, path)
            return

        if path.startswith("/api/v1/watcher-config"):
            watcher_config.handle_post(self, path)
            return

        if path in ("/api/v1/push/subscribe",
                    "/api/v1/push/unsubscribe",
                    "/api/v1/push/test"):
            # শুধু Alex owner session — agent token দিয়ে Alex-এর
            # ফোনে notification পাঠানো/বন্ধ করার পথ নেই।
            if self._require_owner() is None:
                return
            data = self._read_json_body() or {}
            if path == "/api/v1/push/subscribe":
                keys = data.get("keys") or {}
                status, payload = push_subscribe(
                    data.get("endpoint"), keys.get("p256dh"),
                    keys.get("auth"),
                    self.headers.get("User-Agent") or "")
                self._send_json(status, payload)
                return
            if path == "/api/v1/push/unsubscribe":
                status, payload = push_unsubscribe(data.get("endpoint"))
                self._send_json(status, payload)
                return
            # test: Alex নিজের device-এ যাচাই করবেন
            title = data.get("title") or "Adiba — test notification"
            body_text = data.get("body") or (
                "বস, push notification কাজ করছে। "
                "এবার থেকে দরকারি খবর এখানেই পাবেন।")
            if not isinstance(title, str) or not isinstance(body_text, str) \
                    or len(title) > 150 or len(body_text) > 800 \
                    or SECRET_RE.search(title + body_text):
                self._send_json(400, {"error": "test input ঠিক নয়"})
                return
            status, payload = send_push_to_owner(
                title.strip(), body_text.strip(), url="/#/alerts",
                tag="adiba-test", source="dashboard-test",
                created_by="Alex", urgency="high")
            self._send_json(status, payload)
            return

        if path.startswith("/api/v1/access/"):
            self._handle_access_post(path)
            return

        self._send_json(405, {"error": "method not allowed",
                              "method": self.command, "path": path})

    def _handle_access_post(self, path):
        """Token/grant admin (0014) — শুধু Alex owner session।"""
        if self._require_owner() is None:
            return
        data = self._read_json_body()
        if data is None:
            self._send_json(400, {"error": "JSON body দরকার"})
            return

        def _slug(value, maxlen=80):
            return isinstance(value, str) and re.fullmatch(
                r"[A-Za-z0-9._-]{1,%d}" % maxlen, value)

        def _days(value):
            return isinstance(value, int) \
                and not isinstance(value, bool) \
                and 1 <= value <= 366

        if path == "/api/v1/access/tokens":
            tenant, agent = data.get("tenant_id"), data.get("agent_key")
            label, scopes = data.get("label"), data.get("scopes")
            days, rate = data.get("expires_days"), \
                data.get("rate_limit_per_min", 120)
            if not _slug(tenant, 41) or not _slug(agent) \
                    or not isinstance(label, str) \
                    or not (1 <= len(label.strip()) <= 120) \
                    or not isinstance(scopes, list) or not scopes \
                    or any(s not in AGENT_SCOPE_CATALOG for s in scopes) \
                    or not _days(days) \
                    or not isinstance(rate, int)                     or isinstance(rate, bool)                     or not (1 <= rate <= 10000):
                self._send_json(400, {"error": "token input ঠিক নয়"})
                return
            status, payload = issue_agent_token(
                tenant, agent, label.strip(), sorted(set(scopes)),
                days, rate)
            self._send_json(status, payload)
            return

        if path == "/api/v1/access/tokens/rotate":
            token_id, days = data.get("token_id"), \
                data.get("expires_days", 90)
            if not _slug(token_id, 36) or not _days(days):
                self._send_json(400, {"error": "rotate input ঠিক নয়"})
                return
            status, payload = rotate_agent_token(token_id, days)
            self._send_json(status, payload)
            return

        if path == "/api/v1/access/tokens/revoke":
            token_id, reason = data.get("token_id"), data.get("reason")
            if not _slug(token_id, 36) or (reason is not None
                                           and not isinstance(reason, str)):
                self._send_json(400, {"error": "revoke input ঠিক নয়"})
                return
            status, payload = _admin_call(
                "SELECT admin_revoke_token(%s, %s)", (token_id, reason))
            self._send_json(status, payload)
            return

        if path == "/api/v1/access/grants":
            grantor = data.get("grantor_tenant_id")
            grantee = data.get("grantee_tenant_id")
            scope_table = data.get("scope_table")
            level = data.get("access_level", "read")
            days = data.get("expires_days")
            approval_ref = data.get("approval_ref")
            reason = data.get("reason")
            if not _slug(grantor, 41) or not _slug(grantee, 41) \
                    or grantor == grantee \
                    or scope_table not in GRANT_SCOPE_TABLES \
                    or level not in GRANT_ACCESS_LEVELS \
                    or not _days(days) \
                    or not isinstance(reason, str) \
                    or not (1 <= len(reason.strip()) <= 500) \
                    or (approval_ref is not None
                        and not isinstance(approval_ref, str)):
                self._send_json(400, {"error": "grant input ঠিক নয় "
                                              "(কারণ বাধ্যতামূলক)"})
                return
            status, payload = _admin_call(
                "SELECT admin_create_sharing_grant"
                "(%s, %s, %s, %s, %s, %s, %s)",
                (grantor, grantee, scope_table, level, days,
                 approval_ref or "dashboard-owner-approval",
                 reason.strip()))
            self._send_json(status, payload)
            return

        if path == "/api/v1/access/grants/revoke":
            grant_id, reason = data.get("grant_id"), data.get("reason")
            if not _slug(grant_id, 36) or (reason is not None
                                           and not isinstance(reason, str)):
                self._send_json(400, {"error": "revoke input ঠিক নয়"})
                return
            status, payload = _admin_call(
                "SELECT admin_revoke_sharing_grant(%s, %s)",
                (grant_id, reason))
            self._send_json(status, payload)
            return

        if path == "/api/v1/access/tenants":
            # নতুন agent অটো-সিডসহ (0032): slug কঠোর regex —
            # DB role নামও এই slug থেকেই, তাই hyphen-সহ নিরাপদ।
            tenant_id = data.get("tenant_id") or data.get("slug")
            display_name = data.get("display_name")
            kind = data.get("kind", "external")
            if not isinstance(tenant_id, str) or not re.fullmatch(
                    r"[a-z][a-z0-9-]{1,40}", tenant_id) \
                    or not isinstance(display_name, str) \
                    or not (1 <= len(display_name.strip()) <= 80) \
                    or kind not in ("family", "external"):
                self._send_json(400, {"error": "tenant input ঠিক নয় "
                                              "(slug/display_name/kind)"})
                return
            status_code, payload = _admin_call(
                "SELECT admin_create_tenant(%s, %s, %s)",
                (tenant_id, display_name.strip(), kind))
            if status_code == 200:
                payload["result"].update(
                    seed_brain_moc(tenant_id, display_name.strip()))
            self._send_json(status_code, payload)
            return

        if path == "/api/v1/access/tenants/seed":
            tenant_id = data.get("tenant_id") or data.get("slug")
            if not _slug(tenant_id, 41):
                self._send_json(400, {"error": "tenant seed input ঠিক নয়"})
                return
            status_code, payload = _admin_call(
                "SELECT admin_seed_tenant(%s)", (tenant_id,))
            if status_code == 200:
                payload["result"].update(seed_brain_moc(
                    tenant_id,
                    payload["result"].get("display_name")
                    or tenant_id))
            self._send_json(status_code, payload)
            return

        if path == "/api/v1/access/tenants/status":
            tenant_id, status = data.get("tenant_id"), data.get("status")
            if not _slug(tenant_id, 41) \
                    or status not in ("active", "suspended"):
                self._send_json(400, {"error": "tenant status input ঠিক নয়"})
                return
            status_code, payload = _admin_call(
                "SELECT admin_set_tenant_status(%s, %s)",
                (tenant_id, status))
            self._send_json(status_code, payload)
            return

        if path == "/api/v1/access/tenants/update":
            tenant_id = data.get("tenant_id")
            display_name = data.get("display_name")
            kind = data.get("kind")
            if not _slug(tenant_id, 41) \
                    or not isinstance(display_name, str) \
                    or not (1 <= len(display_name.strip()) <= 80) \
                    or kind not in ("alex", "family", "external"):
                self._send_json(400, {"error": "tenant edit input ঠিক নয়"})
                return
            status_code, payload = _admin_call(
                "SELECT admin_update_tenant(%s, %s, %s)",
                (tenant_id, display_name.strip(), kind))
            self._send_json(status_code, payload)
            return

        if path == "/api/v1/access/tenants/delete":
            tenant_id = data.get("tenant_id")
            confirm = data.get("confirm")
            if not _slug(tenant_id, 41) or confirm != tenant_id:
                self._send_json(400, {"error": "delete confirm slug হুবহু লাগবে"})
                return
            status_code, payload = _admin_call(
                "SELECT admin_delete_tenant(%s, %s)",
                (tenant_id, confirm))
            self._send_json(status_code, payload)
            return

        if path in ("/api/v1/access/cross-pairs/block",
                    "/api/v1/access/cross-pairs/unblock"):
            tenant_a = data.get("tenant_a")
            tenant_b = data.get("tenant_b")
            reason = data.get("reason")
            if not _slug(tenant_a, 41) or not _slug(tenant_b, 41) \
                    or tenant_a == tenant_b \
                    or (reason is not None
                        and not isinstance(reason, str)):
                self._send_json(400, {"error": "pair input ঠিক নয়"})
                return
            if path.endswith("/block"):
                status_code, payload = _admin_call(
                    "SELECT admin_block_cross_pair(%s, %s, %s)",
                    (tenant_a, tenant_b, reason))
            else:
                status_code, payload = _admin_call(
                    "SELECT admin_unblock_cross_pair(%s, %s)",
                    (tenant_a, tenant_b))
            self._send_json(status_code, payload)
            return

        self._send_json(404, {"error": "not found", "path": path})

    def _sse_still_authorized(self, principal):
        """SSE long-lived: revoke/expire/session-শেষ হলে stream বন্ধ
        (audit 2026-12-05 — আগে connect-এর পর যাচাই ছিল না, revoked
        token অনির্দিষ্টকাল event পেত)। প্রতি heartbeat চক্রে (<=15s)
        যাচাই; agent token DB-তে আবার verify (cache নেই)।"""
        if principal["kind"] == "owner":
            return session_valid(self.headers.get("Cookie"))
        auth = self.headers.get("Authorization") or ""
        m = BEARER_RE.match(auth.strip())
        if not m:
            return False
        again = verify_bearer_token(m.group(1))
        return bool(again) and again["tenant"] == principal["tenant"] \
            and "read:own" in again["scopes"]

    def _serve_sse(self, principal=None, view=None):
        principal = principal or OWNER_PRINCIPAL
        q = queue.Queue(maxsize=100)
        # Channel = view (owner All='all' সব event পায়; agent নিজেরটাই,
        # _tenant_view gate পেরিয়ে এসেছে)।
        client = {"tenant": view or principal["tenant"], "q": q}
        with _SSE_LOCK:
            if len(_SSE_CLIENTS) >= _SSE_MAX_CLIENTS:
                self._send_json(503, {"error": "too many event clients"})
                return
            _SSE_CLIENTS.append(client)
        try:
            self.send_response(200)
            self.send_header("Content-Type",
                             "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Connection", "close")
            self.send_header("X-Accel-Buffering", "no")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            self.wfile.write(b"retry: 3000\n\n")
            self.wfile.flush()
            # Perf Phase 2 delta: Last-Event-ID এলে change_log থেকে
            # replay (tenant filter, cap 500); gap বেশি/DB reset হলে
            # resync data event (বিদ্যমান convention — frontend
            # refetch করে)। change_log না থাকলে কিছুই নয়, পুরনো
            # আচরণ হুবহু। Client আগেই registered, তাই replay চলার
            # সময়ের live event queue-তে জমে — replay-র seq পর্যন্ত
            # duplicate নিচে ছাঁটা হয়।
            last_raw = (self.headers.get("Last-Event-ID")
                        or "").strip()
            last_id = int(last_raw) if last_raw.isdigit() else None
            try:
                replay, max_seq, resync = _sse_replay(
                    principal, client["tenant"], last_id)
            except Exception:
                replay, max_seq, resync = [], None, False
            sent_upto = 0
            if resync:
                data = json.dumps(
                    {"event": f"{client['tenant']}:resync:UPDATE:",
                     "seq": max_seq,
                     "at": datetime.datetime.now(
                         datetime.timezone.utc).isoformat()})
                self.wfile.write(
                    f"id: {max_seq}\ndata: {data}\n\n".encode("utf-8"))
                sent_upto = max_seq or 0
            elif replay:
                for seq, payload in replay:
                    data = json.dumps(
                        {"event": payload, "seq": seq,
                         "at": datetime.datetime.now(
                             datetime.timezone.utc).isoformat()})
                    self.wfile.write(
                        f"id: {seq}\ndata: {data}\n\n".encode("utf-8"))
                sent_upto = max_seq or replay[-1][0]
            elif last_id is None and max_seq:
                # Id-only block: browser lastEventId মনে রাখে, event
                # dispatch হয় না — পরের reconnect-এ replay সম্ভব।
                self.wfile.write(f"id: {max_seq}\n\n".encode("utf-8"))
                sent_upto = max_seq
            self.wfile.flush()
            while True:
                if not self._sse_still_authorized(principal):
                    break
                try:
                    item = q.get(timeout=15)
                    seq, payload = item if isinstance(item, tuple) \
                        else (None, item)
                    if seq and seq <= sent_upto:
                        continue  # replay-তেই পাঠানো হয়েছে
                    event = {"event": payload,
                             "at": datetime.datetime.now(
                                 datetime.timezone.utc).isoformat()}
                    if seq:
                        event["seq"] = seq
                        sent_upto = seq
                    data = json.dumps(event)
                    prefix = f"id: {seq}\n" if seq else ""
                    self.wfile.write(
                        f"{prefix}data: {data}\n\n".encode("utf-8"))
                except queue.Empty:
                    # Named ping (2026-12-06 live-fix): comment heartbeat
                    # JS দেখতে পায় না, তাই silently-dead stream (CF/
                    # deploy drop, onerror ছাড়া) client ধরতে পারত না।
                    # ping listener শুধু lastSseAt হালনাগাদ করে,
                    # refetch নয় — খরচ শূন্য।
                    self.wfile.write(b"event: ping\ndata: {}\n\n")
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, OSError):
            pass
        finally:
            with _SSE_LOCK:
                if client in _SSE_CLIENTS:
                    _SSE_CLIENTS.remove(client)

    def _method_not_allowed(self):
        self._send_json(405, {"error": "method not allowed",
                              "method": self.command})

    def _do_HEAD_impl(self):
        # Monitoring/cache validation-এর জন্য: static + health-এ header
        # মাত্র (body নেই), বাকি সব 405 আগের মতোই।
        parsed = urlparse(self.path)
        path = parsed.path.rstrip("/") or "/"
        # O11 (Claude review loop): /web-v2 asset ও ?ui=v2 shell-এও
        # HEAD — _send_web_v2 HEAD-এ body লেখে না।
        if path in ("/", "/board") and \
                (parse_qs(parsed.query).get("ui") or [None])[0] == "v2":
            self._send_web_v2("index.html")
            return
        if path == "/web-v2" or path.startswith("/web-v2/"):
            self._send_web_v2(path[len("/web-v2"):])
            return
        if path in STATIC_FILES:
            fname, ctype = STATIC_FILES[path]
            version = (parse_qs(parsed.query).get("v") or [None])[0]
            self._send_static(fname, ctype, version=version)
            return
        if path == "/api/v1/health":
            db = db_ok()
            auth = owner_auth_record() is not None \
                or token_hash() is not None
            self._send_json(200, {
                "status": "ok" if db and auth else "degraded",
                "db": "ok" if db else "unavailable",
                "auth_configured": auth,
            })
            return
        self._method_not_allowed()

    def _do_405(self):
        self._resilience_wrap(self._method_not_allowed)

    do_PUT = _do_405
    do_PATCH = _do_405
    do_DELETE = _do_405
    do_OPTIONS = _do_405

    def log_message(self, fmt, *args):
        # Structured http_request JSON line-ই access log (FR244
        # Lane B); default unstructured line duplicate হতো।
        pass


class DashboardServer(ThreadingHTTPServer):
    """TCP_NODELAY স্থায়ী fix (2026-12-06, DevOps measure)।

    Nagle + delayed-ACK: pooled keepalive conn-এ ছোট response-এর
    total-এ +40ms tail জমত (first byte 2-8ms, total 43-50ms)।
    Accept করা প্রতি socket-এ NODELAY বসালে headers/body আলাদা
    write হলেও stall নেই — Caddy upstream keepalive ফেরানো যায়।
    request_queue_size: default backlog 5, burst-এ ঝুঁকি — 128।
    """

    daemon_threads = True
    request_queue_size = 128

    def get_request(self):
        request, client_address = super().get_request()
        try:
            request.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        except OSError:
            pass  # NODELAY না বসলে connection তবু চলবে (fail-safe)
        return request, client_address


def main():
    threading.Thread(target=_prewarm_static, daemon=True,
                     name="static-prewarm").start()
    threading.Thread(target=_listen_loop, daemon=True,
                     name="board-listen").start()
    server = DashboardServer((BIND_HOST, API_PORT), Handler)
    print(f"Adiba Dashboard API listening on http://{BIND_HOST}:{API_PORT} "
          f"(db driver: {'present' if _pg else 'MISSING'}, "
          f"auth: {'configured' if token_hash() else 'NOT configured'})",
          flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
