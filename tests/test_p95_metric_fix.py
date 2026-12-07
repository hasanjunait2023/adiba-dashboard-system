#!/usr/bin/env python3
"""P95 metric fix test (2026-12-06): duration বনাম first-byte আলাদা,
endpoint-ভিত্তিক histogram, flapping alert-এর স্থায়ী সমাধান। DB ছাড়া চলে।"""

import importlib.util
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
API = ROOT / "backend" / "api" / "app.py"
RULES = ROOT / "backend" / "deploy" / "docker" / "prometheus-rules.yml"
PROM = ROOT / "backend" / "deploy" / "docker" / "prometheus.yml"
GRAFANA = (ROOT / "backend" / "deploy" / "docker" /
           "grafana-provisioning" / "dashboards" / "json" /
           "adiba-infra.json")

passed = failed = 0


def check(name, condition):
    global passed, failed
    if condition:
        passed += 1
        print(f"PASS {name}")
    else:
        failed += 1
        print(f"FAIL {name}")


api = API.read_text(encoding="utf-8")
rules = RULES.read_text(encoding="utf-8")
prom = PROM.read_text(encoding="utf-8")
grafana = GRAFANA.read_text(encoding="utf-8")

# Rule-এর নাম/বর্ণনা আর query এক হতে হবে: Caddy response-duration-কে
# TTFB বলা যাবে না (ওটা response লেখার সময়, first byte নয়)।
check("Caddy duration-কে TTFB বলা নেই",
      "p95 TTFB" not in rules and "p95 ttfb" not in grafana)
check("endpoint duration alert আছে",
      "AdibaEndpointDurationP95High" in rules
      and "adiba_http_endpoint_duration_seconds_bucket" in rules)
check("endpoint first-byte alert আলাদা",
      "AdibaEndpointFirstByteP95High" in rules
      and "adiba_http_endpoint_first_byte_seconds_bucket" in rules)
check("alert route-ভিত্তিক (sum by le,route)",
      rules.count("sum by (le, route)") >= 2)
check("কম traffic-এ flap নয় (traffic guard)",
      rules.count("_count[10m])) > 0.01") >= 2)
check("flapping guard keep_firing_for",
      rules.count("keep_firing_for: 10m") >= 2)
check("Prometheus backend endpoint scrape করে",
      "job_name: adiba-api" in prom
      and "/api/v1/metrics/prometheus" in prom
      and "127.0.0.1:8094" in prom)
check("metrics endpoint localhost-only guard",
      "/api/v1/metrics/prometheus" in api
      and "X-Forwarded-For" in api)

sys.path.insert(0, str(API.parent))
spec = importlib.util.spec_from_file_location("adiba_api_p95", API)
module = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = module
spec.loader.exec_module(module)

# duration 3s কিন্তু first byte 100ms — দুটো histogram-এ আলাদা পড়বে।
module.record_request_metric("GET", "/api/v1/board", 200, 3000,
                             first_byte_ms=100)
module.record_request_metric("GET", "/api/v1/board", 200, 200,
                             first_byte_ms=150)
module.record_request_metric("GET", "/api/v1/board/events", 200, 99999,
                             first_byte_ms=99999)
text = module.prometheus_metrics_text()
check("duration histogram route labelসহ",
      'adiba_http_endpoint_duration_seconds_bucket'
      '{route="GET /api/v1/board",le="2.5"} 1' in text
      and 'adiba_http_endpoint_duration_seconds_bucket'
      '{route="GET /api/v1/board",le="5"} 2' in text)
check("first-byte histogram আলাদা মান",
      'adiba_http_endpoint_first_byte_seconds_bucket'
      '{route="GET /api/v1/board",le="0.25"} 2' in text)
check("duration/first-byte count আলাদা series",
      'adiba_http_endpoint_duration_seconds_count'
      '{route="GET /api/v1/board"} 2' in text
      and 'adiba_http_endpoint_first_byte_seconds_count'
      '{route="GET /api/v1/board"} 2' in text)
check("SSE histogram-এও বাদ", "board/events" not in text)
snapshot = module.request_metrics_snapshot()
route = snapshot["routes"][0]
check("snapshot duration/first-byte আলাদা",
      route["p95_ms"] == 200.0
      and route["first_byte_p95_ms"] == 100.0)

print(f"\n{passed} passed, {failed} failed")
if __name__ == "__main__":
    raise SystemExit(1 if failed else 0)
elif failed:
    raise AssertionError(f"p95 metric fix: {failed} failed")
