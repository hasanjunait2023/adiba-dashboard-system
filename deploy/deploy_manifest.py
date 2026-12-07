#!/usr/bin/env python3
"""Deploy sha256 manifest helper (REA code-level, 2026-12-06).

deploy_dashboard.sh-এর hook: shipped/scope ফাইলের নাম+size+sha256
manifest বানানো, আগের manifest-এর সঙ্গে diff সারাংশ, আর VPS-এর
আসল sha256-এর সঙ্গে যাচাই। Local-এ চলে; manifest JSON VPS-এ
/opt/adiba-backend/deploy/manifests/-এ থাকে (served dir-এ নয়,
যাতে manifest নিজেই web-এ serve না হয়)।

Fail-closed: ফাইল না থাকলে / hash না মিললে exit 1 — deploy script
সেটাকে FAIL ধরে থামে। Manifest-এ কোনো credential মান নেই,
শুধু নাম/size/hash।
"""
import argparse
import hashlib
import json
import os
import sys
from datetime import datetime, timezone

SCHEMA = "adiba-deploy-manifest/v1"


def sha256_of(path):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def build(local_dir, files, changed, deploy_ts, remote_dir):
    entries = []
    for name in files:
        path = os.path.join(local_dir, name)
        if not os.path.isfile(path):
            print(f"FAIL: manifest — local ফাইল নেই {path}", file=sys.stderr)
            return None
        entries.append({
            "name": name,
            "size": os.path.getsize(path),
            "sha256": sha256_of(path),
            "changed": name in changed,
        })
    return {
        "schema": SCHEMA,
        "deploy_ts": deploy_ts,
        "generated_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "remote_dir": remote_dir,
        "changed": sorted(changed),
        "files": entries,
    }


def diff_summary(prev, new):
    """আগের manifest-এর সঙ্গে diff; prev None হলে baseline নোট।"""
    new_map = {f["name"]: f for f in new["files"]}
    if not prev:
        return (f"manifest diff: আগের manifest নেই (baseline) — "
                f"{len(new_map)} ফাইল, বদলানো {len(new['changed'])}: "
                f"{', '.join(new['changed']) or 'নেই'}")
    prev_map = {f["name"]: f for f in prev.get("files", [])}
    added = sorted(set(new_map) - set(prev_map))
    removed = sorted(set(prev_map) - set(new_map))
    changed = sorted(n for n in set(new_map) & set(prev_map)
                     if new_map[n]["sha256"] != prev_map[n]["sha256"])
    unchanged = len(set(new_map) & set(prev_map)) - len(changed)
    lines = [f"manifest diff (আগের deploy_ts={prev.get('deploy_ts', '?')}): "
             f"added={len(added)} removed={len(removed)} "
             f"changed={len(changed)} unchanged={unchanged}"]
    for label, names in (("added", added), ("removed", removed),
                         ("changed", changed)):
        if names:
            lines.append(f"  {label}: {', '.join(names)}")
    return "\n".join(lines)


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)

    b = sub.add_parser("build")
    b.add_argument("--local-dir", required=True)
    b.add_argument("--remote-dir", required=True)
    b.add_argument("--deploy-ts", required=True)
    b.add_argument("--changed", default="",
                   help="comma-separated বদলানো ফাইল")
    b.add_argument("--out", required=True)
    b.add_argument("files", nargs="+")

    d = sub.add_parser("diff")
    d.add_argument("--prev", default="", help="আগের manifest path; খালি=নেই")
    d.add_argument("--new", required=True)

    v = sub.add_parser("verify-remote")
    v.add_argument("--manifest", required=True)
    v.add_argument("--remote-sha256", required=True,
                   help="ssh sha256sum output-এর ফাইল (hash  path লাইন)")

    args = ap.parse_args()

    if args.cmd == "build":
        changed = {c for c in args.changed.split(",") if c}
        manifest = build(args.local_dir, args.files, changed,
                         args.deploy_ts, args.remote_dir)
        if manifest is None:
            return 1
        with open(args.out, "w", encoding="utf-8") as fh:
            json.dump(manifest, fh, indent=2, ensure_ascii=False)
            fh.write("\n")
        total = sum(f["size"] for f in manifest["files"])
        print(f"manifest: {len(manifest['files'])} ফাইল, মোট {total} byte, "
              f"বদলানো {len(manifest['changed'])}")
        return 0

    if args.cmd == "diff":
        with open(args.new, encoding="utf-8") as fh:
            new = json.load(fh)
        prev = None
        if args.prev and os.path.isfile(args.prev) \
                and os.path.getsize(args.prev) > 0:
            with open(args.prev, encoding="utf-8") as fh:
                prev = json.load(fh)
        print(diff_summary(prev, new))
        return 0

    if args.cmd == "verify-remote":
        with open(args.manifest, encoding="utf-8") as fh:
            manifest = json.load(fh)
        remote = {}
        with open(args.remote_sha256, encoding="utf-8") as fh:
            for line in fh:
                parts = line.split()
                if len(parts) >= 2:
                    remote[os.path.basename(parts[1].lstrip("*"))] = parts[0]
        bad = []
        for entry in manifest["files"]:
            got = remote.get(entry["name"])
            if got != entry["sha256"]:
                bad.append(f"{entry['name']} (manifest={entry['sha256'][:12]}… "
                           f"remote={(got or 'নেই')[:12]}…)")
        if bad:
            print("FAIL: manifest sha256 VPS-এর সঙ্গে মেলেনি: "
                  + "; ".join(bad), file=sys.stderr)
            return 1
        print(f"manifest verify: {len(manifest['files'])} ফাইলের sha256 "
              f"local=VPS ✓")
        return 0

    return 2


if __name__ == "__main__":
    sys.exit(main())
