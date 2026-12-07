-- data_0001_mentors.sql — P12 migration ধাপ 1: mentors (3 row)
-- উৎস (শুধু পড়া হয়েছে, ফাইল অপরিবর্তিত):
--   mentors/mentor-01/source/INTAKE.md (2026-12-05 05:38 +06)
--   mentors/mentor-02/source/INTAKE.md (2026-12-05 05:44 +06, নাম metadata-যাচাইকৃত)
--   mentors/mentor-03/source/INTAKE.md (2026-12-05 05:52 +06, নাম metadata-যাচাইকৃত)
-- Mentor 01-এর নাম intake-এ প্রথমে "যাচাই সাপেক্ষে" ছিল (NULL);
-- 2026-12-06 backfill: Inner Circle Trader (channel @InnerCircleTrader,
-- canonical registry migration 0008 seed + DECISIONS.md)।
-- Idempotent: আবার চালালে একই 3 row থাকে। ফাইলই source of truth, এটা mirror।

BEGIN;

INSERT INTO mentors (mentor_id, name, channel_url, status, notes, created_by)
VALUES
    ('MENTOR-001', 'Inner Circle Trader',
     'https://www.youtube.com/@InnerCircleTrader/videos', 'ACTIVE',
     'source: mentors/mentor-01/source/INTAKE.md; handle @InnerCircleTrader; name backfilled 2026-12-06, canonical registry 0008',
     'adiba'),
    ('MENTOR-002', 'Rayner Teo',
     'https://www.youtube.com/channel/UCFSn-h8wTnhpKJMteN76Abg', 'ACTIVE',
     'source: mentors/mentor-02/source/INTAKE.md; handle @tradingwithrayner',
     'adiba'),
    ('MENTOR-003', 'The Trading Channel',
     'https://www.youtube.com/channel/UCGL9ubdGcvZh_dvSV2z1hoQ', 'ACTIVE',
     'source: mentors/mentor-03/source/INTAKE.md; handle @thetradingchannel',
     'adiba')
ON CONFLICT (mentor_id) DO UPDATE
SET name = EXCLUDED.name,
    channel_url = EXCLUDED.channel_url,
    status = EXCLUDED.status,
    notes = EXCLUDED.notes;

INSERT INTO audit_log (actor, action, table_name, record_id, created_by)
SELECT 'adiba', 'MENTORS_MIGRATED', 'mentors', 'data_0001', 'adiba'
WHERE NOT EXISTS (
    SELECT 1 FROM audit_log WHERE action = 'MENTORS_MIGRATED'
);

COMMIT;
