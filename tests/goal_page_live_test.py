#!/usr/bin/env python3
"""Goal page LIVE DB test (0024) — শুধু new VPS-এ root হিসেবে।

Sandbox test task/plan item তৈরি করে dispatch idempotent + chain +
non-owner reject + RLS (adiba_api read-only, অন্য tenant ০ row) +
generate_goal_plan idempotent প্রমাণ করে, শেষে সব test row cleanup
(audit log থাকে — ইতিহাস, test key স্পষ্ট)। Alex-এর আসল কাজে হাত নয়।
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

# seed counts
ok, out = psql("adiba",
               "SELECT (SELECT count(*) FROM goal_roadmap_steps)||'/'||"
               "(SELECT count(*) FROM goal_founder_office)||'/'||"
               "(SELECT count(*) FROM goal_recommendations)||'/'||"
               "(SELECT count(*) FROM goal_tasks)||'/'||"
               "(SELECT count(*) FROM goal_plan_items)")
check("seed counts 8/10/7/12/15", out == "8/10/7/12/15", out)

# sandbox rows (স্পষ্ট test key)
psql("adiba",
     "INSERT INTO goal_tasks(tenant_id,task_key,title,why,category,"
     "owner_team,priority) VALUES ('adiba','test-goal-dispatch-sandbox',"
     "'TEST sandbox dispatch (cleanup হবে)','live test','needed',"
     "'backend','low') ON CONFLICT DO NOTHING;"
     "INSERT INTO goal_plan_items(tenant_id,item_key,period,parent_key,"
     "period_label,title,detail,owner_team,due_label,source) VALUES "
     "('adiba','test-goal-plan-sandbox','day','w-2026w49-goal-page',"
     "'2026-12-05','TEST sandbox plan dispatch','live test','backend',"
     "'test','test') ON CONFLICT DO NOTHING")

# dispatch as adiba_api + Alex actor, দুইবার (idempotent)
ok, first = psql("adiba_api", CTX +
                 "SELECT dispatch_goal_task('test-goal-dispatch-sandbox')")
ok2, second = psql("adiba_api", CTX +
                   "SELECT dispatch_goal_task('test-goal-dispatch-sandbox')")
check("dispatch first", '"already_dispatched": false' in first, first)
check("dispatch idempotent second",
      '"already_dispatched": true' in second
      and "goal-test-goal-dispatch-sandbox" in second, second)

ok, out = psql("adiba",
               "SELECT count(*) FROM tasks WHERE tenant_id='adiba' AND "
               "task_key='goal-test-goal-dispatch-sandbox'")
check("board task একটাই", out == "1", out)
ok, out = psql("adiba",
               "SELECT string_agg(from_actor||'->'||to_actor,', ' "
               "ORDER BY occurred_at,event_key) FROM chain_events "
               "WHERE tenant_id='adiba' AND event_key LIKE "
               "'goal-dispatch:test-goal-dispatch-sandbox:%'")
check("chain Alex->Adiba->team",
      set(out.split(", ")) == {"Alex->Adiba", "Adiba->backend"}, out)
ok, out = psql("adiba",
               "SELECT l.list_key||'/'||t.status FROM tasks t JOIN lists l "
               "ON l.id=t.list_id AND l.tenant_id=t.tenant_id WHERE "
               "t.task_key='goal-test-goal-dispatch-sandbox'")
check("list operations-main", out.startswith("operations-main/"), out)

# plan item dispatch
ok, out = psql("adiba_api", CTX +
               "SELECT dispatch_goal_task('test-goal-plan-sandbox')")
check("plan item dispatch", '"kind": "plan_item"' in out, out)

# non-owner actor reject
bad_ctx = CTX.replace("'Alex'", "'hermes'")
ok, out = psql("adiba_api", bad_ctx +
               "SELECT dispatch_goal_task('mentor01-mechanical-rules')",
               expect_fail=True)
check("non-owner actor rejected", ok and "owner_only" in out, out[:120])

# unknown key 404-ধাঁচ
ok, out = psql("adiba_api", CTX +
               "SELECT dispatch_goal_task('no-such-goal-task')",
               expect_fail=True)
check("unknown key rejected", ok and "goal_task_not_found" in out,
      out[:120])

# adiba_api সরাসরি write পারে না
ok, out = psql("adiba_api",
               "UPDATE goal_tasks SET status='available' WHERE "
               "task_key='test-goal-dispatch-sandbox'", expect_fail=True)
check("adiba_api direct UPDATE denied", ok, out[:120])

# অন্য tenant context-এ ০ row (RLS)
ok, out = psql("adiba_api",
               "SELECT set_config('app.tenant_id','hermes',false),"
               "set_config('app.owner_view','off',false),"
               "set_config('app.actor','hermes',false); "
               "SELECT count(*) FROM goal_tasks")
check("other tenant sees 0 goal tasks", out.endswith("\n0") or out == "0",
      out)

# generate_goal_plan: test label, idempotent, তারপর cleanup
ok, out = psql("adiba",
               "SELECT generate_goal_plan('day','2099-01-01','test')")
check("generate creates stubs", '"created": 5' in out, out)
ok, out = psql("adiba",
               "SELECT generate_goal_plan('day','2099-01-01','test')")
check("generate idempotent", '"created": 0' in out, out)
ok, out = psql("adiba_api", CTX +
               "SELECT generate_goal_plan('day','2099-01-02','test')",
               expect_fail=True)
check("adiba_api cannot generate", ok, out[:120])

# cleanup: test board task/chain/goal rows/generated stubs
psql("adiba",
     "DELETE FROM chain_events WHERE tenant_id='adiba' AND event_key "
     "LIKE 'goal-dispatch:test-goal-%';"
     "DELETE FROM tasks WHERE tenant_id='adiba' AND task_key IN "
     "('goal-test-goal-dispatch-sandbox','goal-test-goal-plan-sandbox');"
     "DELETE FROM goal_tasks WHERE task_key='test-goal-dispatch-sandbox';"
     "DELETE FROM goal_plan_items WHERE item_key='test-goal-plan-sandbox'"
     " OR period_label='2099-01-01'")
ok, out = psql("adiba",
               "SELECT (SELECT count(*) FROM goal_tasks WHERE task_key "
               "LIKE 'test-goal-%') + (SELECT count(*) FROM tasks WHERE "
               "task_key LIKE 'goal-test-goal-%') + (SELECT count(*) FROM "
               "goal_plan_items WHERE period_label='2099-01-01')")
check("cleanup complete", out == "0", out)

print("RESULT:", "FAIL " + str(FAIL) if FAIL else "ALL PASS")
sys.exit(1 if FAIL else 0)
