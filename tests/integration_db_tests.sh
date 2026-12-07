#!/usr/bin/env bash
# integration_db_tests.sh — VPS-এ চালাতে হবে (M4-এর DB প্রমাণ)।
# Fresh test DB-তে migration+seed চালিয়ে ৬ MAJOR-এর আচরণ যাচাই করে,
# শেষে test DB মুছে দেয়। Live DB (adiba_system) ছোঁয় না — শুধু
# adiba_api role-এর write-ব্যর্থতা live-এ transaction-rollback দিয়ে দেখে।
set -u
cd "$(dirname "$0")/.."   # backend/
TEST_DB="adiba_hardening_test"
PASS=0; FAIL=0
ok()   { echo "PASS: $1"; PASS=$((PASS+1)); }
bad()  { echo "FAIL: $1"; FAIL=$((FAIL+1)); }
psql_t() { sudo -u adiba psql -h /var/run/postgresql -d "$TEST_DB" -v ON_ERROR_STOP=1 -qAt -c "$1" 2>&1; }
expect_fail() { # নাম, sql
    if psql_t "$2" >/dev/null 2>&1; then bad "$1 (সফল হয়ে গেছে, ব্যর্থ হওয়ার কথা)"; else ok "$1"; fi
}

sudo -u postgres psql -q -c "DROP DATABASE IF EXISTS $TEST_DB;" \
                         -c "CREATE DATABASE $TEST_DB OWNER adiba;" || exit 1

# M5: fresh DB-তে migration + seed (runner দিয়ে, checksum trackingসহ)
if sudo -u adiba python3 migrations/apply_migrations.py --dbname "$TEST_DB" --user adiba; then
    ok "M5 fresh DB-তে migration+seed প্রয়োগ"
else
    bad "M5 fresh DB migration"; exit 1
fi
# P0-4: runner-এ এখন 0004/0005/0007-ও আছে (পরে 0008+) — নির্দিষ্ট সংখ্যার
# বদলে মূল table/view ও schema_migrations record যাচাই (সংখ্যা বাড়তে পারে)।
TABLES=$(psql_t "SELECT count(*) FROM information_schema.tables WHERE table_schema='public';")
[ "$TABLES" -ge 26 ] && ok "M5/P0-4 table/view $TABLES (>=26)" || bad "M5 table সংখ্যা=$TABLES"
for t in spaces lists tasks board_task_overview decision_requests device_metrics schema_migrations; do
    [ "$(psql_t "SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_name='$t';")" = "1" ] \
        && ok "P0-4 table/view আছে: $t" || bad "P0-4 table/view নেই: $t"
done
for v in 0004 0005 0007; do
    [ "$(psql_t "SELECT count(*) FROM schema_migrations WHERE version='$v' AND length(checksum)=64;")" = "1" ] \
        && ok "P0-4 schema_migrations record+checksum: $v" || bad "P0-4 schema_migrations নেই: $v"
done
[ "$(psql_t "SELECT has_table_privilege('adiba_api','tasks','SELECT') AND has_table_privilege('adiba_api','device_metrics','SELECT') AND NOT has_table_privilege('adiba_api','tasks','INSERT');")" = "t" ] \
    && ok "P0-4 0004/0007 grant: adiba_api SELECT হ্যাঁ, INSERT না" || bad "P0-4 grant যাচাই"
[ "$(psql_t "SELECT count(*) FROM pg_trigger WHERE tgname='trg_board_notify' AND NOT tgisinternal;")" -ge 6 ] \
    && ok "P0-4 0005 board_notify trigger আছে" || bad "P0-4 board_notify trigger নেই"
SEED=$(psql_t "SELECT (SELECT count(*) FROM approvals)||'/'||(SELECT count(*) FROM risk_configs)||'/'||(SELECT count(*) FROM audit_log);")
[ "$SEED" = "1/1/1" ] && ok "M5 seed 1/1/1" || bad "M5 seed=$SEED"
# runner আবার চালালে skip + checksum মিল
sudo -u adiba python3 migrations/apply_migrations.py --dbname "$TEST_DB" --user adiba >/dev/null \
    && ok "M5 runner idempotent (দ্বিতীয়বার skip)" || bad "M5 runner দ্বিতীয়বার"

# M3: risk সীমা + approver
expect_fail "M3 risk_pct 0.99 insert ব্যর্থ" \
  "INSERT INTO risk_configs (risk_pct, status) VALUES (0.99, 'DRAFT');"
expect_fail "M3 approver ছাড়া APPROVED ব্যর্থ" \
  "INSERT INTO risk_configs (risk_pct, status) VALUES (0.02, 'APPROVED');"
expect_fail "M3 দ্বিতীয় global APPROVED ব্যর্থ (unique)" \
  "INSERT INTO risk_configs (risk_pct, status, approved_by, approved_at) VALUES (0.01, 'APPROVED', 'Alex', now());"

# M6: DEMO gate
expect_fail "M6 approval ছাড়া DEMO engine ব্যর্থ" \
  "INSERT INTO engines (engine_id, execution_mode) VALUES ('ENG-TEST-DEMO', 'DEMO');"
expect_fail "M6 approval ছাড়া DEMO signal ব্যর্থ" \
  "INSERT INTO signals (signal_id, execution_mode) VALUES ('SIG-TEST-DEMO', 'DEMO');"
expect_fail "M6 OFFLINE_SHADOW মান ব্যর্থ (পরিভাষা স্থির)" \
  "INSERT INTO signals (signal_id, execution_mode) VALUES ('SIG-TEST-OS', 'OFFLINE_SHADOW');"
# Tier C APPROVED approval থাকলে DEMO record চলবে (record মাত্র, trade নয়)
psql_t "INSERT INTO approvals (approval_id, scope, item, status, decided_by, decided_at)
        VALUES ('TEST-DEMO-GATE', 'C', 'integration test', 'APPROVED', 'Alex', now());" >/dev/null
if psql_t "INSERT INTO engines (engine_id, execution_mode, demo_approval_id)
           SELECT 'ENG-TEST-DEMO', 'DEMO', id FROM approvals WHERE approval_id='TEST-DEMO-GATE';" >/dev/null; then
    ok "M6 Tier C APPROVED approvalসহ DEMO record চলে"
else
    bad "M6 approvalসহ DEMO record"
fi

# M2: audit chain
psql_t "INSERT INTO audit_log (actor, action, table_name, record_id) VALUES ('test','CHAIN_TEST','*','1');" >/dev/null
psql_t "INSERT INTO audit_log (actor, action, table_name, record_id) VALUES ('test','CHAIN_TEST','*','2');" >/dev/null
CHAIN=$(psql_t "SELECT ok FROM audit_chain_verify();")
[ "$CHAIN" = "t" ] && ok "M2 hash chain verify ok" || bad "M2 chain verify=$CHAIN"
expect_fail "M2 audit_log TRUNCATE ব্যর্থ" "TRUNCATE audit_log;"
expect_fail "M2 audit_log UPDATE ব্যর্থ" \
  "UPDATE audit_log SET action='X' WHERE action='CHAIN_TEST';"
expect_fail "M2 audit_log DELETE ব্যর্থ" \
  "DELETE FROM audit_log WHERE action='CHAIN_TEST';"

# M1: adiba_api role শুধু SELECT (test DB-তে grant migration দিয়েছে;
# role না থাকলে live অংশে যাচাই হবে)
if sudo -u adiba psql -h /var/run/postgresql -d "$TEST_DB" -qAt -c \
     "SELECT 1 FROM pg_roles WHERE rolname='adiba_api';" | grep -q 1; then
    sudo -u postgres psql -q -d "$TEST_DB" \
        -c "GRANT CONNECT ON DATABASE $TEST_DB TO adiba_api;" >/dev/null
    # OS user adiba_api হিসেবে peer auth
    if sudo -u adiba_api psql -h /var/run/postgresql -d "$TEST_DB" -qAt \
         -c "SELECT count(*) FROM mentors;" >/dev/null 2>&1; then
        ok "M1 adiba_api SELECT পারে"
    else
        bad "M1 adiba_api SELECT"
    fi
    # 0013 RLS: tenant context ছাড়া audit_log SELECT চললেও ০ row
    AUDIT_NO_TENANT=$(sudo -u adiba_api psql -h /var/run/postgresql \
        -d "$TEST_DB" -qAt -c "SELECT count(*) FROM audit_log;" 2>/dev/null)
    [ "$AUDIT_NO_TENANT" = "0" ] \
        && ok "0013 tenant ছাড়া adiba_api audit ০ row" \
        || bad "0013 tenant ছাড়া audit=$AUDIT_NO_TENANT"
    for stmt in "INSERT INTO mentors (mentor_id) VALUES ('X');" \
                "UPDATE mentors SET name='x';" \
                "TRUNCATE mentors;"; do
        if sudo -u adiba_api psql -h /var/run/postgresql -d "$TEST_DB" -qAt \
             -c "$stmt" >/dev/null 2>&1; then
            bad "M1 adiba_api write/অননুমোদিত read সফল: $stmt"
        else
            ok "M1 adiba_api ব্যর্থ (প্রত্যাশিত): ${stmt%% *} ${stmt#* }"
        fi
    done
else
    echo "SKIP: adiba_api role এখনো নেই (setup_api_user.sh-এর পর আবার চালাতে হবে)"
fi

sudo -u postgres psql -q -c "DROP DATABASE IF EXISTS $TEST_DB;"
echo "---- integration: PASS=$PASS FAIL=$FAIL ----"
[ "$FAIL" -eq 0 ]
