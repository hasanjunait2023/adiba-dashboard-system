-- 0086 down (rollback): security_invoker বন্ধ — G2 leak পথ আবার খুলবে,
-- শুধু জরুরি rollback-এ, কারণ record করে।
BEGIN;
ALTER VIEW public.board_task_overview SET (security_invoker = false);
COMMIT;
