-- 0022 down: push table দুটো সরানো (ops মাত্র; subscription data
-- যাবে — browser-এ আবার Enable করতে হবে)।
BEGIN;
DROP TABLE IF EXISTS push_notifications;
DROP TABLE IF EXISTS push_subscriptions;
COMMIT;
