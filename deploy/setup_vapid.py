#!/usr/bin/env python3
"""VAPID key setup (PWA push, Alex 2026-12-05 ~16:53 +06)।

VPS-এ root চালান:
  python3 /opt/adiba-backend/deploy/setup_vapid.py
Idempotent: key থাকলে বদলায় না (বদলালে সব browser subscription
মরে যায়, Alex-কে আবার Enable করতে হয়)। Rotation সত্যিই লাগলে
--force — তারপর সব device-এ আবার Enable বাধ্যতামূলক।
Private key: /etc/adiba-dashboard/vapid-private.pem
(root:adiba_api 640, owner-auth.json-এর pattern)। মান কখনো print
নয় — শুধু public key দেখানো হয় (সেটা public by design)।
"""

import argparse
import grp
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "api"))
import webpush  # noqa: E402

KEY_FILE = Path(os.environ.get(
    "ADIBA_VAPID_PRIVATE_FILE", "/etc/adiba-dashboard/vapid-private.pem"))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--force", action="store_true",
                    help="নতুন key (সব subscription আবার Enable লাগবে)")
    args = ap.parse_args()

    if KEY_FILE.exists() and not args.force:
        public = webpush.vapid_public_key()
        if public:
            print(f"VAPID key আগেই আছে, বদলানো হয়নি: {KEY_FILE}")
            print(f"public_key={public}")
            return 0
        print("key ফাইল আছে কিন্তু পড়া যাচ্ছে না — --force দিয়ে "
              "নতুন বানান (subscription আবার Enable লাগবে)",
              file=sys.stderr)
        return 1

    pem, public = webpush.generate_vapid_keypair()
    KEY_FILE.parent.mkdir(parents=True, exist_ok=True)
    tmp = KEY_FILE.with_suffix(".pem.tmp")
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o640)
    with os.fdopen(fd, "wb") as fh:
        fh.write(pem)
    try:
        gid = grp.getgrnam("adiba_api").gr_gid
        os.chown(tmp, 0, gid)
    except (KeyError, PermissionError):
        pass  # group না থাকলে root-only থাকবে; service পড়তে পারবে না
    os.chmod(tmp, 0o640)
    os.replace(tmp, KEY_FILE)
    print(f"VAPID key তৈরি: {KEY_FILE} (640)")
    print(f"public_key={public}")
    if args.force:
        print("সতর্কতা: পুরনো subscription সব মৃত — Alex-কে প্রতিটা "
              "device-এ আবার Enable করতে হবে।")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
