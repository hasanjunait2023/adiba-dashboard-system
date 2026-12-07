#!/bin/bash
# Gitleaks second scan with fingerprint baseline (2026-12-06).
# Canonical scope: backend code subset (api tests migrations deploy worker
# agent-daemon market-data + top-level md), run from backend/ so fingerprints
# in ../.gitleaksignore (relative to backend/) match. data/ and backtesting/
# are out of scope (separate large job). Findings print rule+file+line only;
# --redact=100 always. Exit: 0 clean, 7 finding, other = error.
# Binary: $GITLEAKS_BIN, else PATH, else VPS isolation install.
set -u
BACKEND_DIR="$(cd "$(dirname "$0")/.." && pwd)"
GL="${GITLEAKS_BIN:-}"
[ -z "$GL" ] && GL="$(command -v gitleaks || true)"
[ -z "$GL" ] && [ -x "$HOME/adiba-heavy/gitleaks-install-20261206/gitleaks" ] && \
  GL="$HOME/adiba-heavy/gitleaks-install-20261206/gitleaks"
if [ -z "$GL" ]; then
  echo "gitleaks binary পাওয়া যায়নি (GITLEAKS_BIN/PATH/VPS isolation) — scan হয়নি" >&2
  exit 2
fi
REPORT="${1:-/tmp/gitleaks-backend-report.json}"
# Stage the canonical subset so data/backtesting never enter the scan.
STAGE="$(mktemp -d)"; trap 'rm -rf "$STAGE"' EXIT
for d in api tests migrations deploy worker agent-daemon market-data; do
  cp -r "$BACKEND_DIR/$d" "$STAGE/" 2>/dev/null || true
done
cp "$BACKEND_DIR"/*.md "$STAGE/" 2>/dev/null || true
cp "$BACKEND_DIR/.gitleaksignore" "$STAGE/.gitleaksignore"
find "$STAGE" -name '__pycache__' -type d -prune -exec rm -rf {} + 2>/dev/null
find "$STAGE" -name '*.bak-*' -delete 2>/dev/null
cd "$STAGE"
"$GL" detect --no-git --source . --redact=100 \
  --baseline-path "$BACKEND_DIR/deploy/gitleaks-baseline.json" \
  --report-format json --report-path "$REPORT" --exit-code 7
RC=$?
if [ "$RC" -eq 0 ]; then echo "gitleaks: CLEAN (baselineসহ finding 0) report=$REPORT";
elif [ "$RC" -eq 7 ]; then echo "gitleaks: FINDING আছে — report-এ rule+file+line দেখো: $REPORT" >&2;
else echo "gitleaks: error exit=$RC" >&2; fi
exit "$RC"
