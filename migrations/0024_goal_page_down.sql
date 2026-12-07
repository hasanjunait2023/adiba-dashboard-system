-- 0024 down (ops মাত্র): goal page table + function সরানো।
-- সতর্কতা: dispatch হয়ে যাওয়া board task/chain/audit থাকে (ইতিহাস
-- মোছা হয় না); শুধু goal page-এর curated data যাবে।
BEGIN;
DROP FUNCTION IF EXISTS dispatch_goal_task(TEXT);
DROP FUNCTION IF EXISTS generate_goal_plan(TEXT,TEXT,TEXT);
DROP TABLE IF EXISTS goal_plan_items;
DROP TABLE IF EXISTS goal_tasks;
DROP TABLE IF EXISTS goal_recommendations;
DROP TABLE IF EXISTS goal_founder_office;
DROP TABLE IF EXISTS goal_roadmap_steps;
DELETE FROM schema_migrations WHERE version = '0024';
COMMIT;
