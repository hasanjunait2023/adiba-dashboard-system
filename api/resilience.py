#!/usr/bin/env python3
"""Request-id tracing helper + circuit breaker (2026-12-06)।

উৎস: teams/research/YOUTUBE10-FULL-B-SYSTEM-2026-12-06.md লাইন 58,68 —
own code-এ request-id/correlation tracing ০ hit, circuit breaker ০;
timeout সর্বত্র, retry আংশিক। এই module সেই দুই gap-এর সবচেয়ে ছোট
নিরাপদ ভিত্তি: pure logic, stdlib মাত্র (open-source-first — বাইরের
dependency নয়, নিজস্ব ছোট module), DB/network/file কিছুই ছোঁয় না।

**Production wiring এখানে নেই ইচ্ছাকৃতভাবে** — app.py/worker-এ বসানো,
deploy/restart আলাদা সিদ্ধান্ত/কাজ। Caller পরে:
- HTTP handler-এ `extract_request_id(headers)` -> `request_id_scope(rid)`
  -> response/outbound header-এ `propagation_headers()`।
- বাইরের call (DB/HTTP/daemon) ঘিরে `CircuitBreaker(...).call(fn, ...)`,
  open হলে `CircuitOpenError` ধরে fail-fast / fallback।

Request-id নিয়ম:
- নতুন id: uuid4 hex (32 অক্ষর)।
- বাইরে থেকে আসা id (X-Request-Id / X-Correlation-Id) শুধু নিরাপদ
  আকারে গ্রহণ: [A-Za-z0-9._-]{1,128} — log injection / header
  smuggling-এর পথ বন্ধ; অবৈধ হলে নতুন id তৈরি (চুপচাপ বিশ্বাস নয়)।
- contextvars-এ রাখা: thread/async দুটোতেই propagation, global নয়।

Circuit breaker নিয়ম (closed -> open -> half-open -> closed):
- closed: call যায়; টানা `failure_threshold` ব্যর্থতায় open।
  সফল call টানা-ব্যর্থতার গণনা reset করে।
- open: call যায় না, `CircuitOpenError` (retry_after সহ) — fail-fast,
  মরা dependency-কে আঘাত নয়। `reset_timeout` সেকেন্ড পর half-open।
- half-open: সীমিত probe (`half_open_max_calls` একসঙ্গে);
  `success_threshold` টানা সফল probe-এ closed, একটা ব্যর্থতাতেই
  আবার open (নতুন reset_timeout)।
- Thread-safe (lock); clock injectable (test-এ fake clock)।
- কোন exception ব্যর্থতা গুনবে তা caller ঠিক করে
  (`failure_exceptions`); বাকি exception breaker না ছুঁয়ে উঠে যায়।

Trading সিদ্ধান্ত এখানে নেই। Demo Gate LOCKED — এই module শুধু
id তৈরি/বহন আর call gate হিসাব করে, কোনো trade/order নয়।
"""

import contextvars
import re
import threading
import time
import uuid
from contextlib import contextmanager

# ---------------------------------------------------------------- request-id

REQUEST_ID_HEADER = "X-Request-Id"
CORRELATION_ID_HEADER = "X-Correlation-Id"
_ACCEPTED_HEADERS = (REQUEST_ID_HEADER.lower(), CORRELATION_ID_HEADER.lower())
_VALID_ID = re.compile(r"[A-Za-z0-9._-]{1,128}\Z")

_current_request_id = contextvars.ContextVar(
    "adiba_request_id", default=None)


def new_request_id():
    """নতুন request-id: uuid4 hex, 32 অক্ষর।"""
    return uuid.uuid4().hex


def valid_request_id(value):
    """বাইরে থেকে আসা id নিরাপদ আকারে আছে কিনা।"""
    return isinstance(value, str) and bool(_VALID_ID.match(value))


def extract_request_id(headers):
    """Header mapping থেকে request-id: বৈধ থাকলে সেটাই, নইলে নতুন।

    Header নাম case-insensitive; X-Request-Id আগে, তারপর
    X-Correlation-Id। headers None/অচেনা হলে নতুন id।
    """
    if headers:
        try:
            items = headers.items()
        except AttributeError:
            items = ()
        lowered = {}
        for name, value in items:
            if isinstance(name, str):
                lowered.setdefault(name.lower(), value)
        for header in _ACCEPTED_HEADERS:
            value = lowered.get(header)
            if valid_request_id(value):
                return value
    return new_request_id()


def get_request_id():
    """বর্তমান context-এর request-id, না থাকলে None।"""
    return _current_request_id.get()


def set_request_id(request_id):
    """বর্তমান context-এ id বসাও; reset token ফেরত (caller reset করবে)।"""
    if not valid_request_id(request_id):
        raise ValueError("invalid request_id: %r" % (request_id,))
    return _current_request_id.set(request_id)


def reset_request_id(token):
    _current_request_id.reset(token)


@contextmanager
def request_id_scope(request_id=None):
    """Scope-এর ভেতর request-id সক্রিয়; বেরোলেই আগের অবস্থা ফেরত।

    request_id না দিলে নতুন তৈরি হয়। Scope-এর id yield হয়।
    """
    rid = request_id if request_id is not None else new_request_id()
    token = set_request_id(rid)
    try:
        yield rid
    finally:
        reset_request_id(token)


def propagation_headers(request_id=None):
    """Outbound/response-এ বহনের header dict।

    request_id না দিলে বর্তমান context-এরটা; তাও না থাকলে নতুন তৈরি
    করে context-এ বসায় না (শুধু header-এ যায়) — caller চাইলে scope নেবে।
    """
    rid = request_id or get_request_id() or new_request_id()
    if not valid_request_id(rid):
        raise ValueError("invalid request_id: %r" % (rid,))
    return {REQUEST_ID_HEADER: rid}


# ------------------------------------------------------------ circuit breaker

CLOSED = "closed"
OPEN = "open"
HALF_OPEN = "half_open"


class CircuitOpenError(Exception):
    """Breaker open/half-open-সীমা পূর্ণ: call চালানো হয়নি।"""

    def __init__(self, name, state, retry_after_seconds):
        self.name = name
        self.state = state
        self.retry_after_seconds = max(0.0, float(retry_after_seconds))
        super().__init__(
            "circuit %r is %s; retry after %.3fs"
            % (name, state, self.retry_after_seconds))


class CircuitBreaker:
    """Thread-safe circuit breaker: closed/open/half-open।

    failure_threshold: টানা ব্যর্থতা কত হলে open (default 5)।
    reset_timeout: open থাকার সেকেন্ড, তারপর half-open probe (default 30)।
    success_threshold: half-open-এ টানা সফল probe কত হলে closed (default 1)।
    half_open_max_calls: half-open-এ একসঙ্গে probe সীমা (default 1)।
    failure_exceptions: কোন exception ব্যর্থতা গুনবে (default Exception)।
    clock: monotonic সেকেন্ড দেওয়া callable (test-এ fake)।
    """

    def __init__(self, name, failure_threshold=5, reset_timeout=30.0,
                 success_threshold=1, half_open_max_calls=1,
                 failure_exceptions=(Exception,), clock=time.monotonic):
        if not isinstance(name, str) or not name:
            raise ValueError("name must be a non-empty string")
        if int(failure_threshold) < 1:
            raise ValueError("failure_threshold must be >= 1")
        if float(reset_timeout) <= 0:
            raise ValueError("reset_timeout must be > 0")
        if int(success_threshold) < 1:
            raise ValueError("success_threshold must be >= 1")
        if int(half_open_max_calls) < 1:
            raise ValueError("half_open_max_calls must be >= 1")
        self.name = name
        self.failure_threshold = int(failure_threshold)
        self.reset_timeout = float(reset_timeout)
        self.success_threshold = int(success_threshold)
        self.half_open_max_calls = int(half_open_max_calls)
        self.failure_exceptions = tuple(failure_exceptions)
        self._clock = clock
        self._lock = threading.Lock()
        self._state = CLOSED
        self._consecutive_failures = 0
        self._consecutive_successes = 0
        self._opened_at = None
        self._half_open_in_flight = 0
        self._total_calls = 0
        self._total_failures = 0
        self._total_rejected = 0

    # -- অবস্থা ------------------------------------------------------------
    def _refresh_locked(self):
        """open-এর reset_timeout পেরোলে half-open (lock ধরা অবস্থায়)।"""
        if (self._state == OPEN and self._opened_at is not None
                and self._clock() - self._opened_at >= self.reset_timeout):
            self._state = HALF_OPEN
            self._consecutive_successes = 0
            self._half_open_in_flight = 0

    @property
    def state(self):
        with self._lock:
            self._refresh_locked()
            return self._state

    def snapshot(self):
        """Ops/dashboard-এর জন্য ছোট dict; secret কিছু নেই।"""
        with self._lock:
            self._refresh_locked()
            retry_after = 0.0
            if self._state == OPEN and self._opened_at is not None:
                retry_after = max(
                    0.0,
                    self.reset_timeout - (self._clock() - self._opened_at))
            return {
                "name": self.name,
                "state": self._state,
                "consecutive_failures": self._consecutive_failures,
                "consecutive_successes": self._consecutive_successes,
                "failure_threshold": self.failure_threshold,
                "reset_timeout": self.reset_timeout,
                "retry_after_seconds": retry_after,
                "total_calls": self._total_calls,
                "total_failures": self._total_failures,
                "total_rejected": self._total_rejected,
            }

    # -- gate --------------------------------------------------------------
    def _acquire_locked(self):
        """Call চালানোর অনুমতি; না হলে CircuitOpenError (lock ধরা)।"""
        self._refresh_locked()
        if self._state == CLOSED:
            return
        if self._state == OPEN:
            retry_after = self.reset_timeout - (
                self._clock() - self._opened_at)
            self._total_rejected += 1
            raise CircuitOpenError(self.name, OPEN, retry_after)
        # half-open: সীমিত probe
        if self._half_open_in_flight >= self.half_open_max_calls:
            self._total_rejected += 1
            raise CircuitOpenError(self.name, HALF_OPEN, 0.0)
        self._half_open_in_flight += 1

    def _record_success_locked(self):
        self._total_calls += 1
        if self._state == HALF_OPEN:
            self._half_open_in_flight = max(
                0, self._half_open_in_flight - 1)
            self._consecutive_successes += 1
            if self._consecutive_successes >= self.success_threshold:
                self._state = CLOSED
                self._consecutive_failures = 0
                self._consecutive_successes = 0
                self._opened_at = None
        else:
            self._consecutive_failures = 0

    def _record_failure_locked(self):
        self._total_calls += 1
        self._total_failures += 1
        if self._state == HALF_OPEN:
            self._half_open_in_flight = max(
                0, self._half_open_in_flight - 1)
            self._trip_locked()
            return
        self._consecutive_failures += 1
        if self._consecutive_failures >= self.failure_threshold:
            self._trip_locked()

    def _trip_locked(self):
        self._state = OPEN
        self._opened_at = self._clock()
        self._consecutive_successes = 0
        self._half_open_in_flight = 0

    # -- public call ---------------------------------------------------------
    def call(self, fn, *args, **kwargs):
        """fn চালাও breaker gate দিয়ে।

        Open/half-open-সীমায় fn চালানোই হয় না (CircuitOpenError)।
        failure_exceptions-এর বাইরের exception breaker না ছুঁয়ে ওঠে —
        তবে half-open probe slot ছেড়ে দেওয়া হয়, নইলে আটকে থাকত।
        """
        with self._lock:
            self._acquire_locked()
            was_half_open = self._state == HALF_OPEN
        try:
            result = fn(*args, **kwargs)
        except self.failure_exceptions:
            with self._lock:
                self._record_failure_locked()
            raise
        except BaseException:
            if was_half_open:
                with self._lock:
                    if self._state == HALF_OPEN:
                        self._half_open_in_flight = max(
                            0, self._half_open_in_flight - 1)
            raise
        with self._lock:
            self._record_success_locked()
        return result

    def reset(self):
        """হাতে closed-এ ফেরত (ops/test); counter মোটগুলো থাকে।"""
        with self._lock:
            self._state = CLOSED
            self._consecutive_failures = 0
            self._consecutive_successes = 0
            self._opened_at = None
            self._half_open_in_flight = 0
