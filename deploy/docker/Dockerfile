# Adiba API + worker image (advanced infra step 2, 2026-12-05)
# PostgreSQL stays OUTSIDE the container (systemd on the VPS).
FROM python:3.12-slim
# cryptography: Web Push VAPID/aes128gcm (0022)। Container-এ
# /etc/adiba-dashboard mount না থাকলে push 503 — dashboard অক্ষত।
# psycopg2-binary: host-এর সঙ্গে exact parity (app psycopg2 prefer করে;
# psycopg3-তে _listen_loop-এর set_isolation_level/notifies API নেই —
# SSE LISTEN ভাঙে, cutover 2026-12-06-এ ধরা পড়েছে)।
# brotli: host parity — না থাকলে container primary (8094) static asset
# gzip পাঠায় (dashboard.js 224078B), origin Brotli 190545B নয়; সেই
# gzip variant-ই Cloudflare cache-এ জমে (2026-12-06 ধরা পড়েছে,
# board dashboard-cloudflare-cache-rule-20261206)।
# Exact pins (2026-12-06, board idle0654-devops-dockerfile-pin-20261206):
# versions measured in the live API container (parity report) so a rebuild
# cannot silently drift. Bump deliberately with import/encoding re-verify.
RUN pip install --no-cache-dir "psycopg2-binary==2.9.13" "cryptography==51.0.1" "brotli==1.2.1"
# git CLI parity (2026-12-06, board brain-mirror-503-fix-20261206):
# brain.py mirror পড়তে git subprocess চালায় — slim image-এ git না থাকলে
# mount থাকলেও GET /api/v1/brain 503 "brain vault mirror unavailable"।
# শুধু read-only git command (rev-parse/ls-tree/cat-file/log) চলে।
RUN apt-get update \
 && apt-get install -y --no-install-recommends git \
 && rm -rf /var/lib/apt/lists/*
# Cutover parity (2026-12-06): app /root/.adiba-private পড়ে (voice key);
# container uid 999 যাতে bind-mount-এ পৌঁছাতে পারে /root traverse (711)
# লাগে — systemd-তে ProtectHome=tmpfs+BindPaths একই কাজ করত। Host /root
# অপরিবর্তিত; mount-এর ভেতরের permission আগের মতোই (0730/600)।
RUN mkdir -p /root/.adiba-private && chmod 711 /root
WORKDIR /opt/adiba-backend
COPY api/ /opt/adiba-backend/api/
COPY worker/ /opt/adiba-backend/worker/
# Drop backup files from the image layer copy above is not possible post-copy;
# build context .dockerignore excludes *.bak* instead.
CMD ["python3", "/opt/adiba-backend/api/app.py"]
