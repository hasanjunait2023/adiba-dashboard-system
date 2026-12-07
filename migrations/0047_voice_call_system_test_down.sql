-- 0047 down (ops মাত্র): create_voice_call 0042 সংস্করণে ফেরত
-- (self/test/manual শুধু Alex)। 0042 ফাইল থেকে function আবার
-- প্রয়োগ করলেই হবে; এখানে শুধু record তোলা — function বদলাতে
-- 0042-এর create_voice_call অংশ চালান।
BEGIN;
DELETE FROM schema_migrations WHERE version = '0047';
COMMIT;
