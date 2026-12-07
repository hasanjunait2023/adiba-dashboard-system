-- 0007_device_metrics.sql — Devices page live metrics (2026-12-05)
-- Alex: VM + 2 VPS + local PC real-time RAM/CPU/storage/pressure.
-- Collector (VM cron, 1 min) upserts; dashboard reads read-only.
-- Offline device = online=false + note, never invented numbers.
BEGIN;
CREATE TABLE IF NOT EXISTS device_metrics (
  device_key   text PRIMARY KEY,
  label        text NOT NULL,
  role         text NOT NULL DEFAULT '',
  hostname     text,
  online       boolean NOT NULL DEFAULT false,
  cpu_count    integer,
  load1        double precision,
  load5        double precision,
  load15       double precision,
  cpu_pct      double precision,
  mem_total    bigint,
  mem_available bigint,
  disk_total   bigint,
  disk_free    bigint,
  uptime_s     bigint,
  note         text NOT NULL DEFAULT '',
  checked_at   timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON device_metrics TO adiba_api;
DROP TRIGGER IF EXISTS trg_board_notify ON device_metrics;
CREATE TRIGGER trg_board_notify AFTER INSERT OR UPDATE OR DELETE
  ON device_metrics FOR EACH ROW EXECUTE FUNCTION board_notify();
COMMIT;
