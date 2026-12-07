-- 0055 down (ops মাত্র): UI preference table + দরজা তোলা।
-- সতর্কতা: Alex-এর synced preference মুছে যাবে (device
-- localStorage cache থাকবে, UI compact default-এ ফিরতে পারে) —
-- দরকার হলে আগে export। ক্রম: আগে app.py/dashboard.js আগের
-- backup-এ ফেরত, তারপর এই down।
BEGIN;
DROP TRIGGER IF EXISTS trg_board_notify ON ui_preferences;
DROP FUNCTION IF EXISTS set_ui_preference(TEXT, TEXT);
DROP TABLE IF EXISTS ui_preferences;
DELETE FROM schema_migrations WHERE version = '0055';
COMMIT;
