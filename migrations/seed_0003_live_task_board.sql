-- seed_0003_live_task_board.sql — আজকের চলমান কাজ (2026-12-05)
-- উৎস: company/BOARD.md, PENDING-TASKS.md, company/BLOCKER-LOG.md,
--       teams/hr-coordination/QUEUE-DASHBOARD.md + parent dispatch তালিকা।
-- Idempotent upsert (task_key/space_key/list_key)। Secrets নেই।
BEGIN;

INSERT INTO spaces(space_key,name,description,sort_order,created_by) VALUES
 ('mentor-01','Mentor 01','Inner Circle Trader',1,'live-task-board-seed'),
 ('mentor-02','Mentor 02','Rayner Teo',2,'live-task-board-seed'),
 ('mentor-03','Mentor 03','The Trading Channel',3,'live-task-board-seed'),
 ('strategy','Strategy','Strategy building / Nautilus / Deep Analysis',4,'live-task-board-seed'),
 ('backend-infra','Backend/Infra','Backend DB, compute routing, vault',5,'live-task-board-seed'),
 ('teams-operations','Teams/Operations','HR, Mama queue, workflow, board',6,'live-task-board-seed'),
 ('owner','Owner (Alex সিদ্ধান্ত)','Tier C সিদ্ধান্ত — board শুধু দেখায়',7,'live-task-board-seed')
ON CONFLICT (space_key) DO UPDATE SET name=EXCLUDED.name, description=EXCLUDED.description;

INSERT INTO lists(list_key,space_id,name,sort_order,created_by)
SELECT v.list_key, s.id, v.name, v.sort_order, 'live-task-board-seed'
FROM (VALUES
 ('mentor-01-main','mentor-01','Mentor 01 main path',1),
 ('mentor-02-main','mentor-02','Mentor 02 main path',1),
 ('mentor-03-main','mentor-03','Mentor 03 main path',1),
 ('strategy-main','strategy','Strategy / research',1),
 ('backend-main','backend-infra','Backend / infra',1),
 ('operations-main','teams-operations','Operations / governance',1),
 ('owner-decisions','owner','Alex সিদ্ধান্ত pending',1)
) AS v(list_key,space_key,name,sort_order)
JOIN spaces s ON s.space_key=v.space_key
ON CONFLICT (list_key) DO UPDATE SET name=EXCLUDED.name, space_id=EXCLUDED.space_id;

INSERT INTO tasks(task_key,list_id,title,description,status,assignee_team,device,gate,priority,progress_pct,evidence_link,source_ref,created_by)
SELECT v.task_key, l.id, v.title, v.description, v.status, v.team, v.device, v.gate, v.priority, v.progress, v.evidence, v.source_ref, 'live-task-board-seed'
FROM (VALUES
 ('mentor-01-main-path','mentor-01-main','Mentor 01 — resource→transcript→rules','Resource map + Batch A transcript সম্পন্ন; rule candidate আছে, mechanical definition বাকি','চলছে','Mentor 01 team','multiple','mama','high',30,'mentors/mentor-01/source/INTAKE.md','MEMORY.md / BOARD.md'),
 ('mentor-02-main-path','mentor-02-main','Mentor 02 — main path closure','Mama শর্তসহ অনুমোদন; evidence search, P1–P15 (24-trial cap), fidelity holdout; pre-registration/backtest এখনো নয়','চলছে','Mentor 02 team','multiple','mama','high',45,'mentors/mentor-02/source/INTAKE.md','MEMORY.md'),
 ('mentor-03-batch-a','mentor-03-main','Mentor 03 — Batch A caption transcript','Resource map 426 ID যাচাই; caption fetch HTTP 429-এ parked, cooldown পর এক probe','blocked','Mentor 03 team','new_vps','mama','high',20,'mentors/mentor-03/source/INTAKE.md','BLOCKER-LOG.md B-002'),
 ('routing-v2','backend-main','Compute routing v2 (Option ক)','কার্যকর 2026-12-05; metric calibration 2026-12-12','verification','DevOps/Adiba','multiple','none','high',90,'teams/deep-analysis/cases/2026-12-05-routing-planning-v2.md','AGENTS.md'),
 ('never-give-up','operations-main','Never-give-up code of conduct','কার্যকর 2026-12-05; blocker protocol + BLOCKER-LOG চালু; calibration 2026-12-12','verification','Blocker-Solver/Adiba','multiple','none','high',90,'company/BLOCKER-LOG.md','AGENTS.md'),
 ('vault-sync','backend-main','Vault sync','সম্পন্ন (parent dispatch অনুযায়ী seed)','সম্পন্ন','Knowledge & Documentation','pc','none','normal',100,'teams/knowledge-documentation/OBSIDIAN-SECOND-BRAIN-PLAN-2026-12-05.md','parent dispatch 2026-12-05'),
 ('nautilus-planning','strategy-main','Nautilus synthetic backtest planning','শুধু planning, execution হয়নি; v2.0.0rc11 build+smoke PASS নতুন VPS-এ','planning','Software Development','new_vps','none','normal',40,'teams/software-development/NAUTILUS-SYNTHETIC-BACKTEST-PLANNING-2026-12-05.md','planning file'),
 ('deep-analysis','strategy-main','Deep Analysis cases','Routing/never-give-up/compute root-cause case চলমান ধারা','চলছে','Deep Analysis','VM','none','normal',60,'teams/deep-analysis/cases/','parent dispatch 2026-12-05'),
 ('mama-queue-41','operations-main','Mama queue — ৪১ pack verdict অপেক্ষা','সব summary/QA প্রস্তুত, receiptসহ পাঠানো; verdict বাকি, SLA মাঝারি ১২ঘ/বড় ২৪ঘ','অনুমোদন-অপেক্ষা','Mama (advisory)','VM','mama','urgent',80,'teams/hr-coordination/QUEUE-DASHBOARD.md','BLOCKER-LOG.md B-001'),
 ('p12-postgres-backend','backend-main','P12 — PostgreSQL system DB + Backend API','Implementation সম্পন্ন; বাকি file→DB migration ধাপ, API auth, backup schedule, Mama মতামত','চলছে','Backend team','new_vps','mama','high',70,'backend/BACKEND-IMPLEMENTATION-REPORT-2026-12-05.md','PENDING-TASKS.md P12'),
 ('p13-step11','backend-main','P13 — Step 11 gap-closing','৯/৯ probe PASS; Mama fix তালিকা চলছে, তারপর G4 cross-check; Demo Gate LOCKED','চলছে','Integration + QA/Risk','multiple','mama','high',75,'integration/security-verification/STEP-11-IMPLEMENTATION-REPORT.md','PENDING-TASKS.md P13'),
 ('live-task-board-step1','operations-main','Live Task Board ধাপ ১ — data model + seed','এই migration+seed; ধাপ ২ dispatch বাঁধা, ধাপ ৩ dashboard পরে','verification','Backend worker','new_vps','none','high',90,'teams/planning/LIVE-TASK-BOARD-CLICKUP-STYLE-PLANNING-2026-12-05.md','planning §৬ ধাপ ১'),
 ('demo-gate','owner-decisions','Demo Gate — LOCKED','Validated Engine + Alex scope অনুমোদন ছাড়া খুলবে না','parked','Alex (Tier C)','unknown','alex_tier_c','urgent',0,'company/BOARD.md','BOARD.md C-Trading'),
 ('p3-demo-forward-test','owner-decisions','P3 — Demo forward test অনুমোদন','Engine validated হলে Demo ধাপে Alex Tier C সিদ্ধান্ত','parked','Alex (Tier C)','unknown','alex_tier_c','high',0,'PENDING-TASKS.md','PENDING-TASKS.md P3'),
 ('p17-raw-spread','owner-decisions','P17 — Raw Spread Demo/spec সিদ্ধান্ত','Cost calibration NOT READY; Demo ধাপের আগে Alex সিদ্ধান্ত','parked','Alex (Tier C)','unknown','alex_tier_c','normal',10,'PENDING-TASKS.md','PENDING-TASKS.md P17'),
 ('p15-tunnel-rotation','owner-decisions','P15 — Old VPS tunnel credential rotation','Alex পরে করবেন বলেছেন; চাপ নয় (বিস্তারিত board-এ নয়)','parked','Alex (Tier C)','old_vps','alex_tier_c','high',0,'teams/security/SECURITY-AUDIT-2026-12-05.md','PENDING-TASKS.md P15'),
 ('hr-assignment-ledger','operations-main','HR assignment ledger — প্রথম আসল entry','Ledger খালি ছিল; প্রথম মাঝারি কাজ HR loop দিয়ে end-to-end','পাওয়া','HR Coordination','VM','none','normal',10,'teams/hr-coordination/ASSIGNMENT-LEDGER.md','BOARD.md C-Operations'),
 ('sr-20261205-001','operations-main','SR-20261205-001 — central index v1','OPEN ticket; coordinator অগ্রাধিকার ঠিক করে Knowledge Team spawn','পাওয়া','Knowledge & Documentation','VM','none','normal',10,'company/requests/SR-20261205-001.md','BOARD.md C-Operations'),
 ('live-ingest-proof','backend-main','Live market-data ingest প্রমাণ','Backend/DB নকশা সম্পন্ন; live ingest প্রমাণ বাকি','চলছে','Data Engineering','new_vps','none','high',30,'backend/BACKEND-DB-DESIGN.md','BOARD.md C-Engineering'),
 ('vm-ram-routing','backend-main','VM RAM চাপ — routing নিয়ন্ত্রণ','ভারী কাজ নতুন VPS-এ; heartbeat routing check প্রতি tick','চলছে','DevOps/Adiba','multiple','none','normal',60,'company/BLOCKER-LOG.md','BLOCKER-LOG.md B-003')
) AS v(task_key,list_key,title,description,status,team,device,gate,priority,progress,evidence,source_ref)
JOIN lists l ON l.list_key=v.list_key
ON CONFLICT (task_key) DO UPDATE SET
  list_id=EXCLUDED.list_id, title=EXCLUDED.title, description=EXCLUDED.description,
  status=EXCLUDED.status, assignee_team=EXCLUDED.assignee_team, device=EXCLUDED.device,
  gate=EXCLUDED.gate, priority=EXCLUDED.priority, progress_pct=EXCLUDED.progress_pct,
  evidence_link=EXCLUDED.evidence_link, source_ref=EXCLUDED.source_ref;

INSERT INTO subtasks(subtask_key,task_id,title,status,assignee_team,device,progress_pct,evidence_link,sort_order,created_by)
SELECT v.k, t.id, v.title, v.status, v.team, v.device, v.progress, v.evidence, v.ord, 'live-task-board-seed'
FROM (VALUES
 ('m01-resource','mentor-01-main-path','Resource map','সম্পন্ন','Mentor 01 team','VM',100,'mentors/mentor-01/source/INTAKE.md',1),
 ('m01-batch-a','mentor-01-main-path','Batch A transcript','সম্পন্ন','Mentor 01 team','multiple',100,'mentors/mentor-01/source/INTAKE.md',2),
 ('m01-mechanical','mentor-01-main-path','Mechanical rule definition','চলছে','Mentor 01 team','VM',20,NULL,3),
 ('m02-register','mentor-02-main-path','Candidate register (34)','সম্পন্ন','Mentor 02 team','VM',100,'mentors/mentor-02/source/INTAKE.md',1),
 ('m02-evidence','mentor-02-main-path','Time-boxed evidence search','চলছে','Mentor 02 team','VM',40,NULL,2),
 ('m02-holdout','mentor-02-main-path','Fidelity holdout labeling','পাওয়া','Mentor 02 team','VM',0,NULL,3),
 ('m03-map','mentor-03-batch-a','Resource map (426 ID)','সম্পন্ন','Mentor 03 team','new_vps',100,'mentors/mentor-03/source/INTAKE.md',1),
 ('m03-caption','mentor-03-batch-a','Batch A caption fetch (cooldown probe)','blocked','Mentor 03 team','new_vps',0,NULL,2),
 ('p12-schema','p12-postgres-backend','Schema v1 + API skeleton + restore drill','সম্পন্ন','Backend team','new_vps',100,'backend/BACKEND-IMPLEMENTATION-REPORT-2026-12-05.md',1),
 ('p12-migration','p12-postgres-backend','File→DB migration ধাপে ধাপে','চলছে','Backend team','new_vps',30,NULL,2),
 ('p12-auth','p12-postgres-backend','API auth (frontend-এর আগে)','পাওয়া','Backend team','new_vps',0,NULL,3),
 ('p13-probes','p13-step11','৯/৯ probe PASS','সম্পন্ন','Integration + QA/Risk','VM',100,'integration/security-verification/STEP-11-IMPLEMENTATION-REPORT.md',1),
 ('p13-fixes','p13-step11','Mama fix তালিকা','চলছে','Integration + QA/Risk','VM',50,NULL,2),
 ('p13-g4','p13-step11','Mama G4 cross-check','অনুমোদন-অপেক্ষা','Mama (advisory)','VM',0,NULL,3),
 ('board-schema','live-task-board-step1','Schema migration (0003)','সম্পন্ন','Backend worker','new_vps',100,'teams/planning/live-task-board/0003_live_task_board.sql',1),
 ('board-seed','live-task-board-step1','Seed + verification query','সম্পন্ন','Backend worker','new_vps',100,'teams/planning/live-task-board/seed_0003_live_task_board.sql',2),
 ('mama-prep','mama-queue-41','৪১ pack summary/QA প্রস্তুতি','সম্পন্ন','HR replica teams','VM',100,'teams/hr-coordination/QUEUE-DASHBOARD.md',1),
 ('mama-verdict','mama-queue-41','Mama verdict','অনুমোদন-অপেক্ষা','Mama (advisory)','VM',0,NULL,2)
) AS v(k,task_key,title,status,team,device,progress,evidence,ord)
JOIN tasks t ON t.task_key=v.task_key
ON CONFLICT (subtask_key) DO UPDATE SET title=EXCLUDED.title, status=EXCLUDED.status,
  progress_pct=EXCLUDED.progress_pct, evidence_link=EXCLUDED.evidence_link;

INSERT INTO chain_events(event_key,task_id,from_actor,to_actor,event_type,note,occurred_at,created_by)
SELECT v.k, t.id, v.frm, v.dst, v.typ, v.note, v.at::timestamptz, 'live-task-board-seed'
FROM (VALUES
 ('ce-mama41-submit','mama-queue-41','Adiba','Mama','submit','৪১ pack receiptসহ পাঠানো','2026-12-05 12:46+06'),
 ('ce-mama41-followup','mama-queue-41','Adiba','Mama','submit','Follow-up pack','2026-12-05 12:48+06'),
 ('ce-p13-submit','p13-step11','Adiba','Mama','submit','Step 11 pack পাঠানো','2026-12-05 00:06+06'),
 ('ce-board-dispatch','live-task-board-step1','Alex','Adiba','dispatch','Live Task Board নির্দেশ ~13:00','2026-12-05 13:00+06'),
 ('ce-board-worker','live-task-board-step1','Adiba','Backend worker','dispatch','ধাপ ১ data model + seed','2026-12-05 13:01+06'),
 ('ce-routing','routing-v2','Alex','Adiba','decision','Routing v2 Option ক অনুমোদন','2026-12-05 12:56+06'),
 ('ce-ngu','never-give-up','Alex','Adiba','decision','Never-give-up Option গ অনুমোদন','2026-12-05 12:56+06'),
 ('ce-p12','p12-postgres-backend','Alex','Adiba','decision','Backend implementation go-ahead','2026-12-05 05:08+06')
) AS v(k,task_key,frm,dst,typ,note,at)
JOIN tasks t ON t.task_key=v.task_key
ON CONFLICT (event_key) DO NOTHING;

INSERT INTO receipts(receipt_key,task_id,recipient,submission_id,submitted_at,note,created_by)
SELECT v.k, t.id, v.recipient, v.sub, v.at::timestamptz, v.note, 'live-task-board-seed'
FROM (VALUES
 ('rc-mama41-main','mama-queue-41','Mama','f156caf0','2026-12-05 12:46+06','৪১ pack মূল submission (BLOCKER-LOG B-001)'),
 ('rc-mama41-followup','mama-queue-41','Mama','465268a1','2026-12-05 12:48+06','Follow-up submission'),
 ('rc-p13-step11','p13-step11','Mama','d9440a35','2026-12-05 00:06+06','Step 11 pack (PENDING P13)')
) AS v(k,task_key,recipient,sub,at,note)
JOIN tasks t ON t.task_key=v.task_key
ON CONFLICT (receipt_key) DO NOTHING;

INSERT INTO blockers(blocker_key,task_id,title,reason,owner,next_action,next_action_at,escalation_step,status,opened_at,created_by)
SELECT v.k, t.id, v.title, v.reason, v.owner, v.next_action, v.next_at::timestamptz, v.step, 'OPEN', '2026-12-05 12:56+06'::timestamptz, 'live-task-board-seed'
FROM (VALUES
 ('B-001','mama-queue-41','Mama gate verdict বাকি','৪১ pack প্রস্তুত ও receiptসহ পাঠানো, verdict আসেনি','Adiba/Mama','Verdict এলে একই ঘণ্টায় dispatch; SLA timeout-এ Alex-কে জানিয়ে এগোনো',NULL,'৪'),
 ('B-002','mentor-03-batch-a','Mentor 03 caption HTTP 429','YouTube bot-check নতুন VPS-এ; bypass নয়','Mentor 03 team','Cooldown শেষে এক probe; 429 এলে আবার park',NULL,'০–১'),
 ('B-003','vm-ram-routing','VM RAM ওঠানামা','আজ 165–1313 Mi available; coordinator ধীর হওয়ার ঝুঁকি','DevOps/Adiba','Heartbeat routing check; RAM-আটকে কাজ >০ হলে একই tick route বদল',NULL,'১')
) AS v(k,task_key,title,reason,owner,next_action,next_at,step)
JOIN tasks t ON t.task_key=v.task_key
ON CONFLICT (blocker_key) DO UPDATE SET title=EXCLUDED.title, reason=EXCLUDED.reason,
  owner=EXCLUDED.owner, next_action=EXCLUDED.next_action, task_id=EXCLUDED.task_id;

COMMIT;
