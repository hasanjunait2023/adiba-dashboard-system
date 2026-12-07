#!/usr/bin/env python3
"""Rollup writer: task_counts_daily আজকের snapshot (Perf chg hub)।

প্রতি tenant এক transaction-এ DELETE+INSERT (0111 reconciliation
নকশা); RLS context tenant-প্রতি বসানো, adiba_api role-এ চলে।
Sum যাচাই: rollup sum != tasks count হলে exit 2 (drift সৎভাবে)।
DB সংযোগ env: PGHOST/PGPORT/PGUSER/PGDATABASE (psql pattern)।
Demo LOCKED; trading code নয়।
"""
import os
import sys

import psycopg2


def refresh(conn, day=None):
    """সব tenant-এর আজকের rollup; ফেরত {tenant: total}।"""
    totals = {}
    with conn.cursor() as cur:
        # Tenant discovery owner-view read (RLS-এ adiba_api নিজের
        # tenant ছাড়া tenants দেখে না); লেখা per-tenant context-এই।
        cur.execute(
            "SELECT set_config('app.tenant_id', 'all', true), "
            "set_config('app.owner_view', 'on', true), "
            "set_config('app.actor', 'rollup-writer', true)")
        cur.execute("SELECT slug FROM tenants ORDER BY slug")
        tenants = [r[0] for r in cur.fetchall()]
    conn.rollback()
    for tenant in tenants:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT set_config('app.tenant_id', %s, true), "
                "set_config('app.owner_view', 'off', true), "
                "set_config('app.actor', 'rollup-writer', true)",
                (tenant,))
            cur.execute(
                "DELETE FROM task_counts_daily "
                "WHERE tenant_id = %s AND day = coalesce(%s, "
                "(now() AT TIME ZONE 'Asia/Dhaka')::date)",
                (tenant, day))
            cur.execute(
                "INSERT INTO task_counts_daily "
                "(tenant_id, day, status, task_count) "
                "SELECT tenant_id, coalesce(%s, "
                "(now() AT TIME ZONE 'Asia/Dhaka')::date), "
                "status, count(*) FROM tasks "
                "WHERE tenant_id = %s GROUP BY tenant_id, status",
                (day, tenant))
            cur.execute(
                "SELECT coalesce(sum(task_count),0) "
                "FROM task_counts_daily WHERE tenant_id = %s "
                "AND day = coalesce(%s, "
                "(now() AT TIME ZONE 'Asia/Dhaka')::date)",
                (tenant, day))
            rolled = cur.fetchone()[0]
            cur.execute(
                "SELECT count(*) FROM tasks WHERE tenant_id = %s",
                (tenant,))
            actual = cur.fetchone()[0]
        if rolled != actual:
            conn.rollback()
            raise SystemExit(
                f"rollup drift tenant={tenant} "
                f"rollup={rolled} tasks={actual}")
        conn.commit()
        totals[tenant] = actual
    return totals


def main():
    conn = psycopg2.connect(
        host=os.environ.get("PGHOST", "/var/run/postgresql"),
        port=os.environ.get("PGPORT", "5432"),
        user=os.environ.get("PGUSER", "adiba_api"),
        dbname=os.environ.get("PGDATABASE", "adiba_system"))
    try:
        totals = refresh(conn)
    finally:
        conn.close()
    print("rollup ok", totals)
    return 0


if __name__ == "__main__":
    sys.exit(main())
