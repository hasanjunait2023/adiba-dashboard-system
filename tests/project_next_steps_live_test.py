#!/usr/bin/env python3
"""Project Next Steps LIVE DB test (0028) — শুধু new VPS-এ root হিসেবে।

Sandbox item দিয়ে প্রমাণ: Ready-only dispatch, idempotent দ্বিতীয়
click, chain Alex->Adiba->team, mentor list, non-owner reject,
stage-skip refuse, WIP limit, evidence ছাড়া advance নয়,
board সম্পন্ন (evidence) -> item done (অদৃশ্য), RLS অন্য tenant ০ row,
adiba_api read-only, generate/reconcile idempotent।
শেষে সব test row cleanup (audit log থাকে — ইতিহাস, test key স্পষ্ট)।
Alex-এর আসল কাজে হাত নয়; আসল chat thread-এ fake message নয়।
"""

import subprocess
import sys

FAIL = []


def psql(user, sql, expect_fail=False):
    r = subprocess.run(
        ["sudo", "-u", user, "psql", "-h", "/var/run/postgresql",
         "-U", user, "-d", "adiba_system", "-v", "ON_ERROR_STOP=1",
         "-qAt", "-c", sql],
        capture_output=True, text=True)
    if expect_fail:
        return r.returncode != 0, (r.stdout + r.stderr).strip()
    if r.returncode != 0:
        print("PSQL FAIL:", sql[:120], "\n", r.stdout, r.stderr)
        FAIL.append(sql[:80])
    return r.returncode == 0, r.stdout.strip()


def check(name, cond, detail=""):
    print(("PASS " if cond else "FAIL ") + name
          + (f" | {detail}" if detail else ""))
    if not cond:
        FAIL.append(name)


CTX = ("SELECT set_config('app.tenant_id','adiba',false),"
       "set_config('app.owner_view','off',false),"
       "set_config('app.actor','Alex',false); ")
AGENT_CTX = ("SELECT set_config('app.tenant_id','adiba',false),"
             "set_config('app.owner_view','off',false),"
             "set_config('app.actor','hermes',false); ")

# seed: প্রতি project ready ১ + research ১
ok, out = psql("adiba",
               "SELECT space_key||':'||stage||':'||count(*) "
               "FROM project_next_steps WHERE stage IN ('ready','research') "
               "GROUP BY space_key,stage ORDER BY 1")
check("seed ready+research per mentor",
      out.count(":ready:1") == 3 and out.count(":research:1") == 3, out)

# sandbox items (স্পষ্ট test key)
psql("adiba",
     "INSERT INTO project_next_steps(tenant_id,item_key,space_key,"
     "mentor_id,title,why,detail,stage,owner_team_key,priority,"
     "sort_order,gate,evidence_ref) VALUES "
     "('adiba','test-next-step-sandbox','mentor-01','MENTOR-001',"
     "'TEST sandbox next step (cleanup হবে)','live test','verify',"
     "'ready','backend','low',99,'none','live-test'),"
     "('adiba','test-next-step-queued','mentor-01','MENTOR-001',"
     "'TEST sandbox queued (cleanup হবে)','live test','verify',"
     "'queued','backend','low',98,'none','live-test') "
     "ON CONFLICT DO NOTHING")

# Ready নয় এমন item dispatch refuse (409 পথ)
ok, out = psql("adiba_api",
               CTX + "SELECT dispatch_project_next_step("
               "'test-next-step-queued')", expect_fail=True)
check("queued dispatch refused", ok and "next_step_not_ready" in out, out)

# non-owner (agent actor) dispatch refuse
ok, out = psql("adiba_api",
               AGENT_CTX + "SELECT dispatch_project_next_step("
               "'test-next-step-sandbox')", expect_fail=True)
check("non-owner dispatch refused", ok and "owner_only" in out, out)

# owner dispatch + idempotent দ্বিতীয় click
ok, out = psql("adiba_api",
               CTX + "SELECT dispatch_project_next_step("
               "'test-next-step-sandbox')")
check("owner dispatch ok",
      '"board_task_key": "next-test-next-step-sandbox"' in out
      and '"already_dispatched": false' in out, out)
ok, out = psql("adiba_api",
               CTX + "SELECT dispatch_project_next_step("
               "'test-next-step-sandbox')")
check("second click idempotent same board key",
      '"already_dispatched": true' in out
      and "next-test-next-step-sandbox" in out, out)
ok, out = psql("adiba",
               "SELECT l.list_key||'/'||t.status||'/'||t.gate FROM tasks t "
               "JOIN lists l ON l.id=t.list_id AND l.tenant_id=t.tenant_id "
               "WHERE t.task_key='next-test-next-step-sandbox'")
check("board task in mentor-01-main", out.startswith("mentor-01-main/"),
      out)
ok, out = psql("adiba",
               "SELECT count(*) FROM chain_events c JOIN tasks t "
               "ON t.id=c.task_id WHERE t.task_key="
               "'next-test-next-step-sandbox' AND c.event_type='dispatch'")
check("chain Alex->Adiba->team (2 events)", out == "2", out)

# stage skip refuse + evidence ছাড়া advance নয় + WIP limit
ok, out = psql("adiba",
               "SELECT advance_project_next_step('test-next-step-queued',"
               "'planning','evidence')", expect_fail=True)
check("stage skip refused", ok and "next_step_stage_skip" in out, out)
ok, out = psql("adiba",
               "SELECT advance_project_next_step('test-next-step-queued',"
               "'research','')", expect_fail=True)
check("advance without evidence refused",
      ok and "evidence_required" in out, out)
# mentor-01 pipeline-এ আসল research item আছে — WIP ১, sandbox ঢুকবে না
ok, out = psql("adiba",
               "SELECT advance_project_next_step('test-next-step-queued',"
               "'research','live test evidence')", expect_fail=True)
check("WIP limit (pipeline busy)", ok and "next_step_wip_limit" in out,
      out)
# blocked -> resume আগের stage-এই
ok, out = psql("adiba",
               "SELECT advance_project_next_step('test-next-step-queued',"
               "'blocked','live test blocker')")
check("hold blocked ok", '"stage": "blocked"' in out, out)
ok, out = psql("adiba",
               "SELECT advance_project_next_step('test-next-step-queued',"
               "'research','resume wrong stage')", expect_fail=True)
check("resume wrong stage refused",
      ok and "next_step_resume_stage" in out, out)
ok, out = psql("adiba",
               "SELECT advance_project_next_step('test-next-step-queued',"
               "'queued','blocker cleared')")
check("resume to queued ok", '"stage": "queued"' in out, out)

# board চলছে -> running; সম্পন্ন evidenceসহ -> done (অদৃশ্য)
psql("adiba",
     "UPDATE tasks SET status='চলছে', progress_pct=50 "
     "WHERE task_key='next-test-next-step-sandbox'")
ok, out = psql("adiba",
               "SELECT stage FROM project_next_steps "
               "WHERE item_key='test-next-step-sandbox'")
check("board running syncs item running", out == "running", out)
psql("adiba",
     "UPDATE tasks SET status='সম্পন্ন', progress_pct=100, "
     "evidence_link='live-test-evidence.md', completed_at=now() "
     "WHERE task_key='next-test-next-step-sandbox'")
ok, out = psql("adiba",
               "SELECT stage||'/'||completion_evidence "
               "FROM project_next_steps "
               "WHERE item_key='test-next-step-sandbox'")
check("board done+evidence syncs item done",
      out == "done/live-test-evidence.md", out)

# RLS: অন্য tenant context-এ ০ row; adiba_api write নয়
ok, out = psql("adiba_api",
               "SELECT set_config('app.tenant_id','hermes',false),"
               "set_config('app.owner_view','off',false); "
               "SELECT count(*) FROM project_next_steps")
check("RLS other tenant 0 rows", out.endswith("\n0") or out == "0", out)
ok, out = psql("adiba_api",
               CTX + "UPDATE project_next_steps SET title='x' "
               "WHERE item_key='test-next-step-queued'", expect_fail=True)
check("adiba_api cannot write", ok, out[:120])
ok, out = psql("adiba_api",
               "SELECT advance_project_next_step('test-next-step-queued',"
               "'research','x')", expect_fail=True)
check("adiba_api cannot advance pipeline", ok, out[:120])

# generate + reconcile idempotent (দ্বিতীয় run-এ নতুন row ০)
ok, out1 = psql("adiba", "SELECT generate_project_next_steps()")
ok, out2 = psql("adiba", "SELECT generate_project_next_steps()")
check("generate idempotent", '"created": 0' in out2, f"{out1} -> {out2}")
ok, out = psql("adiba", "SELECT reconcile_project_next_steps()")
check("reconcile runs", '"done":' in out, out)
# worker script dry-run + আসল run
r = subprocess.run(
    ["sudo", "-u", "adiba", "python3",
     "/opt/adiba-backend/worker/project_next_steps_generate.py"],
    capture_output=True, text=True)
check("worker runs", r.returncode == 0, (r.stdout + r.stderr).strip())

# cleanup sandbox (audit থাকে)
psql("adiba",
     "DELETE FROM chain_events WHERE task_id IN (SELECT id FROM tasks "
     "WHERE task_key='next-test-next-step-sandbox');"
     "DELETE FROM tasks WHERE task_key='next-test-next-step-sandbox';"
     "DELETE FROM project_next_steps WHERE item_key IN "
     "('test-next-step-sandbox','test-next-step-queued')")
ok, out = psql("adiba",
               "SELECT count(*) FROM project_next_steps "
               "WHERE item_key LIKE 'test-next-step-%'")
check("cleanup done", out == "0", out)

print("LIVE TEST:", "FAIL " + ", ".join(FAIL) if FAIL else "ALL PASS")
sys.exit(1 if FAIL else 0)
