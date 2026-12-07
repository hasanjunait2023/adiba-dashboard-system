-- 0109 Mentor stage analysis coverage (Alex 2026-12-07 13:01 +06:
-- mentor stage card real-time sync নয়, resource analysis আটকে;
-- board mentor-stage-realtime-sync-fix-20261207, checker
-- mentor-stage-realtime-sync-checker-20261207, maker!=checker)।
-- Stage 3 "Resources analysis" এতদিন transcript target coverage
-- দেখাত — আসল analysis coverage-এর জন্য analysis_done/total।
-- NULL = UNKNOWN (source config নেই), বানানো নয়। একমাত্র লেখক
-- shared/scripts/mentor_ledger_sync.py; board_notify trigger
-- 0102-তেই আছে, row বদলালে SSE refetch। Idempotent।
-- Down: 0109_mentor_stage_analysis_down.sql (ops মাত্র)।
BEGIN;

ALTER TABLE public.mentor_resource_ledger
    ADD COLUMN IF NOT EXISTS analysis_done INTEGER
        CHECK (analysis_done IS NULL OR analysis_done >= 0),
    ADD COLUMN IF NOT EXISTS analysis_total INTEGER
        CHECK (analysis_total IS NULL OR analysis_total > 0);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'mentor_ledger_analysis_bounds'
          AND conrelid = 'public.mentor_resource_ledger'::regclass
    ) THEN
        ALTER TABLE public.mentor_resource_ledger
            ADD CONSTRAINT mentor_ledger_analysis_bounds
            CHECK ((analysis_done IS NULL) = (analysis_total IS NULL)
                   AND (analysis_done IS NULL
                        OR analysis_done <= analysis_total));
    END IF;
END $$;

COMMIT;
