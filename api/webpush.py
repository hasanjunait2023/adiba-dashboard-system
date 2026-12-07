#!/usr/bin/env python3
"""Web Push sender — VAPID (RFC 8292) + aes128gcm (RFC 8291).

Alex নির্দেশ 2026-12-05 ~16:53 +06: Chrome PWA install করা app-এ
push notification। Planning:
backend/PWA-PUSH-NOTIFICATION-PLANNING-2026-12-05.md

নিরাপত্তা:
- VAPID private key ফাইল থেকে পড়া হয় (default
  /etc/adiba-dashboard/vapid-private.pem, root:adiba_api 640);
  key-র মান code/log/response-এ কখনো নয়। Public key-ই শুধু
  browser-কে দেওয়া হয় (সেটা public by design)।
- Endpoint শুধু https + পরিচিত push service host allowlist
  (FCM/Mozilla/Apple/WNS) — subscribe endpoint দিয়ে SSRF নয়।
  IP literal, credentials-in-URL, অচেনা host সব refuse।
- Payload সর্বোচ্চ 3800 byte (push service সীমা 4096-এর ভেতরে)।
- cryptography library না থাকলে module import fail করে; app.py
  তখন push endpoint 503 দেয়, বাকি dashboard অক্ষত (fail-closed
  শুধু push-এর জন্য)।
"""

import base64
import hashlib
import hmac
import json
import os
import re
import time
import urllib.error
import urllib.request
from urllib.parse import urlparse

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import (
    decode_dss_signature)
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

VAPID_PRIVATE_FILE = os.environ.get(
    "ADIBA_VAPID_PRIVATE_FILE", "/etc/adiba-dashboard/vapid-private.pem")
# VAPID "sub" claim: যোগাযোগের ঠিকানা (push service চায়)। ব্যক্তিগত
# email নয় — site-এর নিজের URL-ই যথেষ্ট ও নিরাপদ।
VAPID_SUBJECT = os.environ.get(
    "ADIBA_VAPID_SUBJECT", "https://board.junno.qzz.io/")
MAX_PAYLOAD = 3800  # RFC 8291 সীমা 3993-এর ভেতরে
DEFAULT_TTL = 86400  # ১ দিন — ফোন বন্ধ থাকলেও পরে পৌঁছাবে

# পরিচিত push service host (suffix match, dot-boundary সহ)।
PUSH_HOST_SUFFIXES = (
    "fcm.googleapis.com",            # Chrome/Android (FCM)
    "android.googleapis.com",        # পুরনো GCM endpoint
    "push.services.mozilla.com",     # Firefox
    "updates.push.services.mozilla.com",
    "web.push.apple.com",            # Safari/iOS
    "notify.windows.com",            # Edge/WNS (*.notify.windows.com)
)

_vapid_cache = {"mtime": None, "key": None, "public_b64": None}


class PushError(Exception):
    """Push পাঠানো/যাচাই ব্যর্থ — message-এ secret কখনো নয়।"""


def b64url_encode(raw):
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def b64url_decode(text):
    if not isinstance(text, str) or not re.fullmatch(
            r"[A-Za-z0-9_-]+={0,2}", text or ""):
        raise PushError("base64url format ঠিক নয়")
    padded = text.rstrip("=")
    padded += "=" * (-len(padded) % 4)
    try:
        return base64.urlsafe_b64decode(padded.encode("ascii"))
    except Exception:
        raise PushError("base64url decode ব্যর্থ")


def _encode_point(public_key):
    numbers = public_key.public_numbers()
    return b"\x04" + numbers.x.to_bytes(32, "big") \
        + numbers.y.to_bytes(32, "big")


def load_vapid_key():
    """(private_key, public_key_b64url) অথবা (None, None)।

    mtime বদলালে আবার পড়ে (rotation-এ restart লাগে না)। ফাইল
    না থাকলে/ভুল হলে None — fail-closed, ভুয়া key নয়।
    """
    try:
        mtime = os.path.getmtime(VAPID_PRIVATE_FILE)
    except OSError:
        return None, None
    if _vapid_cache["mtime"] == mtime and _vapid_cache["key"] is not None:
        return _vapid_cache["key"], _vapid_cache["public_b64"]
    try:
        with open(VAPID_PRIVATE_FILE, "rb") as fh:
            key = serialization.load_pem_private_key(fh.read(), None)
        if not isinstance(key, ec.EllipticCurvePrivateKey) \
                or not isinstance(key.curve, ec.SECP256R1):
            return None, None
        public_b64 = b64url_encode(_encode_point(key.public_key()))
    except Exception:
        return None, None
    _vapid_cache.update(mtime=mtime, key=key, public_b64=public_b64)
    return key, public_b64


def vapid_public_key():
    return load_vapid_key()[1]


def validate_endpoint(endpoint):
    """Endpoint যাচাই — ঠিক হলে normalized URL, নইলে PushError।

    SSRF রক্ষা: https মাত্র, host allowlist, URL-এ credential নয়,
    IP literal নয়, port শুধু default/443।
    """
    if not isinstance(endpoint, str) or not (20 <= len(endpoint) <= 1024):
        raise PushError("endpoint ঠিক নয়")
    parsed = urlparse(endpoint)
    if parsed.scheme != "https" or not parsed.hostname:
        raise PushError("endpoint https হতে হবে")
    if parsed.username or parsed.password:
        raise PushError("endpoint-এ credential চলবে না")
    if parsed.port not in (None, 443):
        raise PushError("endpoint port ঠিক নয়")
    host = parsed.hostname.lower()
    if re.fullmatch(r"[0-9.]+", host) or ":" in host:
        raise PushError("endpoint IP literal চলবে না")
    if not any(host == suffix or host.endswith("." + suffix)
               for suffix in PUSH_HOST_SUFFIXES):
        raise PushError("অচেনা push service host")
    if not parsed.path or parsed.path == "/":
        raise PushError("endpoint path ঠিক নয়")
    return endpoint


def validate_subscription_keys(p256dh_b64, auth_b64):
    """(ua_public_bytes, auth_secret_bytes) — format+curve যাচাই।"""
    ua_public = b64url_decode(p256dh_b64)
    auth_secret = b64url_decode(auth_b64)
    if len(ua_public) != 65 or ua_public[0] != 0x04:
        raise PushError("p256dh key ঠিক নয়")
    if len(auth_secret) != 16:
        raise PushError("auth secret ঠিক নয়")
    try:
        # Curve-এ আছে কিনা যাচাই (RFC 8291 §7) — invalid point refuse।
        ec.EllipticCurvePublicKey.from_encoded_point(
            ec.SECP256R1(), ua_public)
    except Exception:
        raise PushError("p256dh key curve-এ নেই")
    return ua_public, auth_secret


def _hkdf_expand(prk, info, length):
    # RFC 5869 expand; আমাদের length সবসময় ≤ 32 (এক block-ই যথেষ্ট,
    # তবু সাধারণ loop রাখা হলো যাতে ভুল length-এও ঠিক থাকে)।
    out = b""
    block = b""
    counter = 1
    while len(out) < length:
        block = hmac.new(prk, block + info + bytes([counter]),
                         hashlib.sha256).digest()
        out += block
        counter += 1
    return out[:length]


def encrypt_payload(plaintext, ua_public, auth_secret,
                    sender_private=None, salt=None):
    """RFC 8291 aes128gcm body তৈরি। Test-এর জন্য sender/salt দেওয়া
    যায় (known-answer vector); production-এ দুটোই random।"""
    if len(plaintext) > MAX_PAYLOAD:
        raise PushError("payload অনেক বড়")
    if sender_private is None:
        sender_private = ec.generate_private_key(ec.SECP256R1())
    if salt is None:
        salt = os.urandom(16)
    as_public = _encode_point(sender_private.public_key())
    ua_key = ec.EllipticCurvePublicKey.from_encoded_point(
        ec.SECP256R1(), ua_public)
    ecdh_secret = sender_private.exchange(ec.ECDH(), ua_key)
    prk_key = hmac.new(auth_secret, ecdh_secret, hashlib.sha256).digest()
    key_info = b"WebPush: info\x00" + ua_public + as_public
    ikm = _hkdf_expand(prk_key, key_info, 32)
    prk = hmac.new(salt, ikm, hashlib.sha256).digest()
    cek = _hkdf_expand(prk, b"Content-Encoding: aes128gcm\x00", 16)
    nonce = _hkdf_expand(prk, b"Content-Encoding: nonce\x00", 12)
    # Single record: plaintext + 0x02 delimiter (RFC 8188)।
    ciphertext = AESGCM(cek).encrypt(nonce, plaintext + b"\x02", None)
    record_size = 4096
    header = salt + record_size.to_bytes(4, "big") \
        + bytes([len(as_public)]) + as_public
    return header + ciphertext


def vapid_authorization(endpoint, private_key, public_b64,
                        subject=None, now=None):
    """RFC 8292: Authorization: vapid t=<JWT>, k=<public key>।"""
    parsed = urlparse(endpoint)
    audience = f"{parsed.scheme}://{parsed.netloc}"
    issued = int(now if now is not None else time.time())
    header = {"typ": "JWT", "alg": "ES256"}
    claims = {"aud": audience, "exp": issued + 12 * 3600,
              "sub": subject or VAPID_SUBJECT}
    signing_input = (
        b64url_encode(json.dumps(header, separators=(",", ":")).encode())
        + "." + b64url_encode(
            json.dumps(claims, separators=(",", ":")).encode()))
    der = private_key.sign(signing_input.encode("ascii"),
                           ec.ECDSA(hashes.SHA256()))
    r, s = decode_dss_signature(der)
    signature = r.to_bytes(32, "big") + s.to_bytes(32, "big")
    jwt = signing_input + "." + b64url_encode(signature)
    return f"vapid t={jwt}, k={public_b64}"


def send_push(endpoint, p256dh_b64, auth_b64, payload,
              ttl=DEFAULT_TTL, urgency="normal", topic=None,
              timeout=10):
    """এক subscription-এ push পাঠায়। ফেরত: (http_status, detail)।

    Network/HTTP ব্যর্থতায় status 0/আসল code — exception নয়, যাতে
    caller sent/failed সৎভাবে গুনতে পারে। 404/410 মানে subscription
    মৃত (caller disable করবে)। Secret/endpoint log-এ নয়।
    """
    endpoint = validate_endpoint(endpoint)
    ua_public, auth_secret = validate_subscription_keys(
        p256dh_b64, auth_b64)
    if isinstance(payload, (dict, list)):
        plaintext = json.dumps(payload, ensure_ascii=False,
                               separators=(",", ":")).encode("utf-8")
    elif isinstance(payload, str):
        plaintext = payload.encode("utf-8")
    else:
        plaintext = bytes(payload)
    private_key, public_b64 = load_vapid_key()
    if private_key is None:
        raise PushError("VAPID key configure হয়নি")
    body = encrypt_payload(plaintext, ua_public, auth_secret)
    headers = {
        "Authorization": vapid_authorization(
            endpoint, private_key, public_b64),
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        "TTL": str(max(0, min(int(ttl), 4 * 7 * 86400))),
        "Urgency": urgency if urgency in
        ("very-low", "low", "normal", "high") else "normal",
    }
    if topic and re.fullmatch(r"[A-Za-z0-9_-]{1,32}", topic):
        headers["Topic"] = topic
    request = urllib.request.Request(
        endpoint, data=body, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(request, timeout=timeout) as resp:
            return resp.status, "accepted"
    except urllib.error.HTTPError as exc:
        # Push service-এর উত্তরই প্রমাণ; body পড়া হয় না (অপ্রয়োজনীয়)।
        return exc.code, f"push service HTTP {exc.code}"
    except Exception as exc:
        return 0, f"network: {type(exc).__name__}"


def generate_vapid_keypair():
    """নতুন P-256 keypair: (private_pem_bytes, public_b64url)।"""
    key = ec.generate_private_key(ec.SECP256R1())
    pem = key.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption())
    return pem, b64url_encode(_encode_point(key.public_key()))
