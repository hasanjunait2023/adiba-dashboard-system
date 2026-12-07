#!/usr/bin/env python3
"""FEBE0505 payload byte metric test (2026-12-07): fake handler দিয়ে
br/gzip/identity/304/401 byte, route counter, Prometheus counter +
resp/static cache gauge, log field (query secret নয়), env off-switch।
DB/network ছাড়া চলে; deploy নয় — code+test slice।"""

import importlib.util
import io
import json
import pathlib
import sys
import time

ROOT = pathlib.Path(__file__).resolve().parents[2]
API = ROOT / "backend" / "api" / "app.py"

passed = failed = 0


def check(name, condition):
    global passed, failed
    if condition:
        passed += 1
        print(f"PASS {name}")
    else:
        failed += 1
        print(f"FAIL {name}")


sys.path.insert(0, str(API.parent))
spec = importlib.util.spec_from_file_location("adiba_api_febe0505", API)
module = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = module
spec.loader.exec_module(module)


class FakeHeaders(dict):
    def get(self, name, default=None):
        return super().get(name, default)


def fake_handler(path="/api/v1/board", accept=None, command="GET",
                 extra_headers=None):
    handler = module.Handler.__new__(module.Handler)
    handler.command = command
    handler.path = path
    headers = {}
    if accept:
        headers["Accept-Encoding"] = accept
    headers.update(extra_headers or {})
    handler.headers = FakeHeaders(headers)
    handler.wfile = io.BytesIO()
    handler.close_connection = False
    handler._metric_started = time.monotonic()
    handler._request_started = time.monotonic()
    handler._first_byte_ms = None
    handler._status_code = None
    handler._resp_bytes = None
    handler._resp_encoding = None
    handler._resp_cache_hit = None
    sent = {}
    handler.sent = sent

    def _headers(status, content_type, length, extra=None,
                 cache="no-store"):
        sent["status"] = status
        sent["length"] = length
        sent["extra"] = dict(extra or {})

    def send_response(code, message=None):
        sent["status"] = code
        handler._status_code = code

    def send_header(name, value):
        sent.setdefault("headers", {})[name] = value

    handler._headers = _headers
    handler.send_response = send_response
    handler.send_header = send_header
    handler.end_headers = lambda: None
    return handler


def route_bytes(route):
    snap = module.request_metrics_snapshot()
    for entry in snap["routes"]:
        if entry["route"] == route:
            return entry["response_bytes_by_encoding"]
    return {}


payload = {"data": "x" * 4000, "items": list(range(200))}
variants = module._json_variants(payload)
check("variant raw/br/gzip তৈরি",
      variants["br"] is not None and variants["gzip"] is not None
      and len(variants["br"]) < len(variants["raw"]))

# --- JSON br / gzip / identity -------------------------------------------
for accept, encoding in (("br", "br"), ("gzip", "gzip"),
                         (None, "identity")):
    handler = fake_handler(accept=accept)
    fresh = module._json_variants(payload)
    handler._send_json_variants(200, fresh, cache_hit=True)
    expected = len(fresh["raw"] if encoding == "identity"
                   else fresh[encoding])
    check(f"json {encoding} handler byte",
          handler._resp_bytes == expected
          and handler._resp_encoding == encoding
          and handler._resp_cache_hit is True)
    check(f"json {encoding} wire byte = Content-Length",
          len(handler.wfile.getvalue()) == expected
          and handler.sent["length"] == expected)

check("route counter encoding অনুযায়ী যোগ",
      route_bytes("GET /api/v1/board").get("br") == len(variants["br"])
      and route_bytes("GET /api/v1/board").get("gzip")
      == len(variants["gzip"])
      and route_bytes("GET /api/v1/board").get("identity")
      == len(variants["raw"]))

# --- 401 identity (ছোট body, compress নয়) ------------------------------
handler = fake_handler(path="/api/v1/board", accept="br")
handler._send_json(401, {"error": "unauthorized",
                         "login": "/api/v1/login"})
expected_401 = len(module._json_variants(
    {"error": "unauthorized", "login": "/api/v1/login"})["raw"])
check("401 identity byte ঠিক",
      handler._resp_bytes == expected_401
      and handler._resp_encoding == "identity"
      and len(handler.wfile.getvalue()) == expected_401)

# --- Static 200 br + 304 -------------------------------------------------
real_static_entry = module._static_entry
body, gz, br = b"y" * 3000, b"g" * 900, b"b" * 700
module._static_entry = lambda fname: (body, gz, '"etag123"', br)
try:
    handler = fake_handler(path="/dashboard.js", accept="br")
    handler._send_static("dashboard.js", "application/javascript")
    check("static br byte ঠিক",
          handler._resp_bytes == len(br)
          and handler._resp_encoding == "br"
          and len(handler.wfile.getvalue()) == len(br))
    check("static route counter-এ",
          route_bytes("GET /dashboard.js").get("br") == len(br))

    handler = fake_handler(
        path="/dashboard.js", accept="br",
        extra_headers={"If-None-Match": '"etag123-br"'})
    handler._send_static("dashboard.js", "application/javascript")
    check("304 byte 0 identity, body নেই",
          handler.sent["status"] == 304
          and handler._resp_bytes == 0
          and handler._resp_encoding == "identity"
          and handler.wfile.getvalue() == b"")
finally:
    module._static_entry = real_static_entry

# --- Prometheus counter + gauge ------------------------------------------
module._resp_cache.clear()
module._resp_cache[("/api/v1/board", "owner", "adiba", "adiba")] = (
    time.monotonic() + 2,
    {"raw": b"r" * 1000, "br": b"b" * 250, "gzip": False},
    0, time.monotonic())
module._static_cache["febe0505-test.js"] = (
    (0, 0), b"s" * 500, b"g" * 200, '"e"', b"b" * 150)
try:
    text = module.prometheus_metrics_text()
finally:
    module._resp_cache.clear()
    del module._static_cache["febe0505-test.js"]
check("prometheus http_response_bytes_total",
      f'http_response_bytes_total{{route="GET /api/v1/board",'
      f'encoding="br"}} {len(variants["br"])}' in text)
check("resp_cache gauge exact (lazy gzip False = 0)",
      "resp_cache_entries 1" in text
      and 'resp_cache_bytes{variant="raw"} 1000' in text
      and 'resp_cache_bytes{variant="br"} 250' in text
      and 'resp_cache_bytes{variant="gzip"} 0' in text)
check("static_cache gauge",
      'static_cache_bytes{variant="raw"}' in text
      and "static_cache_entries" in text)

# --- Log field + query secret নয় -----------------------------------------
handler = fake_handler(path="/api/v1/board?token=SECRETXYZ",
                       accept="gzip")
captured = io.StringIO()
real_stderr = sys.stderr
sys.stderr = captured
try:
    handler._resilience_wrap(
        lambda: handler._send_json(200, payload))
finally:
    sys.stderr = real_stderr
log_line = captured.getvalue().strip().splitlines()[-1]
record = json.loads(log_line)
check("log response_bytes/content_encoding/cache_hit field",
      record["response_bytes"] == len(variants["gzip"])
      and record["content_encoding"] == "gzip"
      and record["cache_hit"] is None
      and record["path"] == "/api/v1/board")
check("log-এ query secret নেই", "SECRETXYZ" not in log_line)

# --- Off-switch: ADIBA_PAYLOAD_METRIC=0 ----------------------------------
before = dict(route_bytes("GET /api/v1/board"))
module._PAYLOAD_METRIC = False
try:
    handler = fake_handler(accept="br")
    handler._send_json_variants(200, module._json_variants(payload))
    text_off = module.prometheus_metrics_text()
    captured = io.StringIO()
    sys.stderr = captured
    try:
        handler2 = fake_handler()
        handler2._resilience_wrap(
            lambda: handler2._send_json(200, {"ok": True}))
    finally:
        sys.stderr = real_stderr
    record_off = json.loads(
        captured.getvalue().strip().splitlines()[-1])
finally:
    module._PAYLOAD_METRIC = True
check("off-switch handler field বসে না",
      handler._resp_bytes is None and handler._resp_encoding is None)
check("off-switch counter বাড়ে না",
      route_bytes("GET /api/v1/board") == before)
check("off-switch prometheus byte/gauge নেই, duration আছে",
      "http_response_bytes_total" not in text_off
      and "resp_cache_entries" not in text_off
      and "adiba_http_endpoint_duration_seconds" in text_off)
check("off-switch log field নেই",
      "response_bytes" not in record_off
      and record_off["event"] == "http_request")

# --- Cardinality: অজানা encoding identity-তে -----------------------------
module.record_request_metric("GET", "/api/v1/febe0505-card", 200, 1,
                             response_bytes=10,
                             content_encoding="zstd-evil-label")
check("অজানা encoding identity bucket-এ",
      route_bytes("GET /api/v1/febe0505-card") == {"identity": 10})

print(f"\n{passed} passed, {failed} failed")
if __name__ == "__main__":
    raise SystemExit(1 if failed else 0)
elif failed:
    raise AssertionError(f"payload metric febe0505: {failed} failed")
