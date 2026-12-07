-- 0018 down: agent_cards + figure_checks ফেলে দেওয়া (data export আগে)।
BEGIN;
DROP TABLE IF EXISTS figure_checks;
DROP TABLE IF EXISTS agent_cards;
COMMIT;
