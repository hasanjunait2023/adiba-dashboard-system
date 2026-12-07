#!/usr/bin/env python3
"""External watcher Settings card (2026-12-06; board
settings-cf-ntfy-card-20261206)।

Alex অনুমোদন 2026-12-06 00:48 +06: Cloudflare Worker cron +
ntfy push ($0), UptimeRobot বাতিল। Deploy-এ scoped CF API token
লাগে — সেটা chat-এ নয়, dashboard Settings owner-only card থেকে
ElevenLabs key-এর একই pattern-এ VPS secure file-এ যাবে।
ntfy topic-ও একই card-এ owner-only reveal, যাতে Alex ফোনে
ntfy app-এ subscribe করতে পারেন; topic chat/log/board-এ নয়।

নিরাপত্তা:
- সব route owner session only (app.py `_require_owner`; agent
  token admin scope থাকলেও 403)। POST Origin check app.py-তে।
- Token মান response/log/DB/audit-এ কখনো নয়; audit শুধু ঘটনা।
- Provider verify (CF token verify, active) ছাড়া সংরক্ষণ নয়;
  atomic write, mode 600, dir fsync best-effort (0730 dir)।
- Status শুধু bool; topic reveal আলাদা POST + confirm + no-store
  + rate-limit, যাতে prefetch/ভুল click-এ ফাঁস না হয়।
"""

import datetime
import json
import os
import re
import sys
import tempfile
import time
import urllib.error
import urllib.request
from zoneinfo import ZoneInfo

import resilience

DHAKA = ZoneInfo("Asia/Dhaka")
PRIVATE_DIR = "/root/.adiba-private"
CF_TOKEN_FILE = PRIVATE_DIR + "/cloudflare.token"
NTFY_TOPIC_FILE = PRIVATE_DIR + "/ntfy-topic"
CF_API = "https://api.cloudflare.com/client/v4"
# CF API token: সাধারণত 40 অক্ষর [A-Za-z0-9_-]; সীমা ঢিলে রাখা
# হলেও whitespace/quote/লম্বা garbage ঢুকবে না।
_TOKEN_RE = re.compile(r"^[A-Za-z0-9_-]{20,200}$")
_TOPIC_RE = re.compile(r"^[A-Za-z0-9_-]{8,128}$")

_rate = {}


class WatcherError(Exception):
    def __init__(self, status, message, code=None):
        super().__init__(message)
        self.status = status
        self.message = message
        self.code = code


def _rate_limited(bucket, limit, window):
    now = time.time()
    hits = [t for t in _rate.get(bucket, []) if now - t < window]
    if len(hits) >= limit:
        _rate[bucket] = hits
        return True
    hits.append(now)
    _rate[bucket] = hits
    return False


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None  # authenticated request-এ redirect অনুসরণ নয়


class _CfUnavailable(Exception):
    """CF dependency ব্যর্থ (network/5xx) — breaker গুনবে।"""


# FR244 Lane B (2026-12-06): কম-ঝুঁকির outbound path-এ circuit
# breaker — owner-only, বিরল verify call; টানা ৩ dependency ব্যর্থতায়
# ৬০s fail-fast (মরা CF-কে আঘাত নয়), তারপর half-open probe।
# 4xx (ভুল token) dependency ব্যর্থতা নয় — breaker গোনে না।
_cf_breaker = resilience.CircuitBreaker(
    "cloudflare-verify", failure_threshold=3, reset_timeout=60.0,
    failure_exceptions=(_CfUnavailable,))


def cf_breaker_snapshot():
    return _cf_breaker.snapshot()


def _cf_verify_once(api_token):
    req = urllib.request.Request(
        CF_API + "/user/tokens/verify",
        headers={"Authorization": "Bearer " + api_token,
                 "Accept": "application/json",
                 **resilience.propagation_headers()})
    opener = urllib.request.build_opener(_NoRedirect)
    try:
        with opener.open(req, timeout=10) as resp:
            raw = resp.read(65536)
            return resp.status, json.loads(raw.decode("utf-8"))
    except urllib.error.HTTPError as exc:
        if exc.code >= 500:
            raise _CfUnavailable("cf http %d" % exc.code)
        return exc.code, None
    except Exception as exc:
        raise _CfUnavailable(type(exc).__name__)


def _cf_verify(api_token):
    """CF token verify; (status, payload|None)। মান log হয় না।
    Breaker open/dependency ব্যর্থ হলে (0, None) — আগের contract।"""
    try:
        return _cf_breaker.call(_cf_verify_once, api_token)
    except (resilience.CircuitOpenError, _CfUnavailable):
        return 0, None


def _read_private(path, pattern):
    try:
        with open(path, "r", encoding="utf-8") as fh:
            value = fh.read(512).strip()
    except OSError:
        return None
    return value if pattern.match(value) else None


def watcher_status():
    """Configured কিনা শুধু — মান/দৈর্ঘ্য কখনো ফেরত নয়।"""
    return {
        "cloudflare_configured":
            _read_private(CF_TOKEN_FILE, _TOKEN_RE) is not None,
        "ntfy_topic_configured":
            _read_private(NTFY_TOPIC_FILE, _TOPIC_RE) is not None,
    }


def _atomic_write_600(path, value):
    directory = os.path.dirname(path)
    tmp = None
    try:
        fd, tmp = tempfile.mkstemp(prefix=".watcher-", dir=directory)
        try:
            os.fchmod(fd, 0o600)
            os.write(fd, (value + "\n").encode("utf-8"))
            os.fsync(fd)
        finally:
            os.close(fd)
        os.replace(tmp, path)
        tmp = None
        os.chmod(path, 0o600)
        # Dir fsync best-effort: private dir 0730 (group wx, no r)
        # বলে O_RDONLY EACCES দিতে পারে — মান ততক্ষণে save হয়ে
        # গেছে, মিথ্যা error দেখানো যাবে না (ElevenLabs শিক্ষা)।
        try:
            dir_fd = os.open(directory, os.O_RDONLY)
            try:
                os.fsync(dir_fd)
            finally:
                os.close(dir_fd)
        except OSError:
            pass
    except OSError:
        if tmp:
            try:
                os.unlink(tmp)
            except OSError:
                pass
        raise WatcherError(503, "সংরক্ষণের জায়গা প্রস্তুত নয় — "
                                "Adiba-কে জানান",
                           code="watcher_store_unavailable")


def _audit(event):
    sys.stderr.write(
        event + " actor=Alex at="
        + datetime.datetime.now(DHAKA).isoformat() + "\n")


def configure_cloudflare_token(api_token, confirm):
    """Owner form থেকে scoped token: CF-এ যাচাই -> atomic 600।"""
    if _rate_limited("cf_config", 5, 3600):
        raise WatcherError(429, "অনেকবার চেষ্টা — এক ঘণ্টা পরে আবার",
                           code="rate_limited")
    if confirm is not True:
        raise WatcherError(400, "confirm ছাড়া token বসানো নয়")
    if not isinstance(api_token, str) \
            or not _TOKEN_RE.match(api_token.strip()):
        raise WatcherError(400, "token-এর format ঠিক নয় — "
                                "পুরোটা paste করুন")
    api_token = api_token.strip()
    status, payload = _cf_verify(api_token)
    if status in (400, 401, 403):
        raise WatcherError(400, "Cloudflare এই token গ্রহণ করেনি — "
                                "সংরক্ষণ হয়নি। Scoped token ঠিক "
                                "আছে কিনা দেখুন বস",
                           code="cloudflare_auth_failed")
    result = (payload or {}).get("result") or {}
    if status != 200 or (payload or {}).get("success") is not True:
        raise WatcherError(502, "Cloudflare-এ পৌঁছানো যায়নি — "
                                "সংরক্ষণ হয়নি, আবার চেষ্টা করুন",
                           code="cloudflare_unavailable")
    if result.get("status") != "active":
        raise WatcherError(400, "Cloudflare token active নয় — "
                                "সংরক্ষণ হয়নি",
                           code="cloudflare_token_inactive")
    _atomic_write_600(CF_TOKEN_FILE, api_token)
    _audit("cloudflare_token_configured")
    return {"ok": True, "cloudflare_configured": True}


def reveal_ntfy_topic(confirm):
    """Owner-only topic reveal; confirm + rate-limit বাধ্যতামূলক।"""
    if _rate_limited("ntfy_reveal", 20, 3600):
        raise WatcherError(429, "অনেকবার চেষ্টা — এক ঘণ্টা পরে আবার",
                           code="rate_limited")
    if confirm is not True:
        raise WatcherError(400, "confirm ছাড়া topic দেখানো নয়")
    topic = _read_private(NTFY_TOPIC_FILE, _TOPIC_RE)
    if topic is None:
        raise WatcherError(503, "ntfy topic এখনো তৈরি হয়নি — "
                                "Adiba-কে জানান",
                           code="ntfy_topic_missing")
    _audit("ntfy_topic_revealed")
    return {"ok": True, "topic": topic,
            "subscribe_url": "https://ntfy.sh/" + topic}


# --- HTTP handler (app.py থেকে delegate; owner gate এখানেই) ----------------

_NO_STORE = {"Cache-Control": "no-store"}


def _send_error(handler, exc):
    payload = {"error": exc.message}
    if exc.code:
        payload["code"] = exc.code
    handler._send_json(exc.status, payload, _NO_STORE)


def handle_get(handler, path, query):
    if handler._require_owner() is None:
        return
    try:
        if path == "/api/v1/watcher-config/status":
            handler._send_json(200, watcher_status(), _NO_STORE)
            return
        handler._send_json(404, {"error": "পাওয়া যায়নি"}, _NO_STORE)
    except WatcherError as exc:
        _send_error(handler, exc)


def handle_post(handler, path):
    if handler._require_owner() is None:
        return
    data = handler._read_json_body()
    if data is None:
        handler._send_json(400, {"error": "JSON body দরকার"},
                           _NO_STORE)
        return
    try:
        if path == "/api/v1/watcher-config/cloudflare":
            handler._send_json(200, configure_cloudflare_token(
                data.get("api_token"), data.get("confirm")),
                _NO_STORE)
            return
        if path == "/api/v1/watcher-config/ntfy-topic":
            handler._send_json(200, reveal_ntfy_topic(
                data.get("confirm")), _NO_STORE)
            return
        handler._send_json(404, {"error": "পাওয়া যায়নি"}, _NO_STORE)
    except WatcherError as exc:
        _send_error(handler, exc)
