-- 0027: device_metrics.mem_balloon (2026-12-05, Boss screenshot root cause)
-- VM is a ballooned guest: /proc/meminfo Balloon ~6.26GB of 8.1GB total is
-- reclaimed by the hypervisor, not used by our processes (anon ~0.65GB).
-- Devices page computed RAM% against MemTotal and showed a misleading 96%.
-- Store balloon so the page can show effective RAM (total - balloon) and
-- label the host-reclaimed part honestly. NULL = not applicable/unknown.
ALTER TABLE device_metrics ADD COLUMN IF NOT EXISTS mem_balloon bigint;
