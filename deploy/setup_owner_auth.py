#!/usr/bin/env python3
"""Owner email+password setup (Alex 2026-12-05 ~16:25 +06)।

Planning: backend/DASHBOARD-EMAIL-AUTH-PLANNING-2026-12-05.md

ব্যবহার (নতুন VPS-এ root হিসেবে):
  python3 setup_owner_auth.py /root/owner-login.txt [--shred-input]

Input ফাইলের format (দুই লাইন):
  email=...
  password=...

কাজ: scrypt hash (N=2^17, r=8, p=1, salt 16B random) করে
/etc/adiba-dashboard/owner-auth.json-এ atomic write (root:adiba_api
640), আগের ফাইল থাকলে timestamp backup। Plaintext password বা hash
কখনো stdout/stderr/log-এ নয় — শুধু email + success। শেষে নিজে
verify করে প্রমাণ দেয়। --shred-input দিলে input ফাইল overwrite করে
মুছে দেয়। Token retire এই script করে না — Alex email login যাচাই
করার পর আলাদা ধাপ (lockout ঠেকাতে)।
"""

import base64
import datetime
import grp
import hashlib
import hmac
import json
import os
import re
import secrets
import sys

OUT_FILE = os.environ.get(
    "DASHBOARD_OWNER_AUTH_FILE", "/etc/adiba-dashboard/owner-auth.json")
EMAIL_RE = re.compile(r"^[^@\s]{1,64}@[^@\s]{1,190}\.[^@\s]{2,}$")
N, R, P = 131072, 8, 1


def fail(msg):
    sys.stderr.write(f"REFUSE: {msg}\n")
    return 2


def parse_input(path):
    values = {}
    with open(path, "r", encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            key, sep, value = line.partition("=")
            if sep:
                values[key.strip().lower()] = value.strip()
    return values.get("email", ""), values.get("password", "")


def shred(path):
    try:
        size = os.path.getsize(path)
        with open(path, "r+b") as fh:
            fh.write(secrets.token_bytes(size))
            fh.flush()
            os.fsync(fh.fileno())
        os.unlink(path)
    except OSError as exc:
        sys.stderr.write(f"সতর্কতা: input shred হয়নি ({type(exc).__name__})"
                         " — নিজে মুছে ফেলুন\n")


def main(argv):
    args = [a for a in argv[1:] if not a.startswith("--")]
    if len(args) != 1:
        return fail("ব্যবহার: setup_owner_auth.py <credential-file> "
                    "[--shred-input]")
    src = args[0]
    try:
        email, password = parse_input(src)
    except OSError as exc:
        return fail(f"credential ফাইল পড়া যায়নি ({type(exc).__name__})")
    email = email.strip().lower()
    if not EMAIL_RE.match(email) or len(email) > 254:
        return fail("email format ঠিক নয় (email=... লাইন দেখুন)")
    if len(password) < 8:
        return fail("password অন্তত ৮ অক্ষর হতে হবে")
    if len(password) < 14:
        sys.stderr.write("সতর্কতা: password ১৪ অক্ষরের কম — লম্বা "
                         "passphrase নিরাপদ বেশি\n")

    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(
        password.encode("utf-8"), salt=salt, n=N, r=R, p=P,
        dklen=32, maxmem=256 * 1024 * 1024)
    record = {
        "email": email,
        "role": "owner",
        "algo": "scrypt",
        "n": N, "r": R, "p": P,
        "salt": base64.b64encode(salt).decode("ascii"),
        "hash": base64.b64encode(digest).decode("ascii"),
        "created_at": datetime.datetime.now(
            datetime.timezone.utc).isoformat(),
    }

    out_dir = os.path.dirname(OUT_FILE)
    os.makedirs(out_dir, exist_ok=True)
    if os.path.exists(OUT_FILE):
        stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
        os.replace(OUT_FILE, f"{OUT_FILE}.bak-{stamp}")
    tmp = f"{OUT_FILE}.tmp-{os.getpid()}"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o640)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(record, fh, indent=2)
            fh.write("\n")
        try:
            os.chown(tmp, 0, grp.getgrnam("adiba_api").gr_gid)
        except (KeyError, PermissionError, OSError):
            pass  # local test-এ group নাও থাকতে পারে; VPS-এ থাকবে
        os.chmod(tmp, 0o640)
        os.replace(tmp, OUT_FILE)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise

    # প্রমাণ: ফাইল থেকে পড়ে আবার derive করে মেলাও (মান ছাপা নয়)।
    with open(OUT_FILE, "r", encoding="utf-8") as fh:
        saved = json.load(fh)
    check = hashlib.scrypt(
        password.encode("utf-8"),
        salt=base64.b64decode(saved["salt"]),
        n=saved["n"], r=saved["r"], p=saved["p"],
        dklen=32, maxmem=256 * 1024 * 1024)
    if not hmac.compare_digest(check, base64.b64decode(saved["hash"])):
        return fail("verify মেলেনি — setup অসম্পূর্ণ ধরে নিন")

    if "--shred-input" in argv:
        shred(src)
    print(f"OK: owner email login setup সম্পন্ন ({email}); "
          f"record {OUT_FILE} (640)। এখন dashboard-এ email+password "
          "দিয়ে login যাচাই করুন; যাচাইয়ের পর token retire হবে।")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
