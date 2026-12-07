-- Down 0021: deleted tenant থাকলে status check ফেরানো যাবে না —
-- আগে সেগুলো suspended করে নিতে হবে (ইচ্ছাকৃত বাধা)।
BEGIN;
DROP FUNCTION IF EXISTS admin_update_tenant(TEXT,TEXT,TEXT);
DROP FUNCTION IF EXISTS admin_delete_tenant(TEXT,TEXT);
ALTER TABLE tenants DROP CONSTRAINT IF EXISTS tenants_status_check;
ALTER TABLE tenants ADD CONSTRAINT tenants_status_check
    CHECK (status IN ('active','suspended'));
COMMIT;
