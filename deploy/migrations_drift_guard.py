#!/usr/bin/env python3
"""Migrations drift guard (2026-12-07, board
backend-migrations-deploysync-20261207; ledger checker condition)।

সমস্যা ছিল: DB-তে 0102-0109 applied, অথচ VPS deploy copy
(/home/adiba/adiba-backend/migrations max 0101, /opt/adiba-backend/
migrations max 0105, runner 0102) stale — migration VM-side থেকে
apply হচ্ছিল, deploy sync-এ migrations ছিল না। পরের migration-এ
একই alarm ফিরত।

এই guard VM থেকে SSH-এ live যাচাই করে (read-only):
  1. DB schema_migrations applied version/checksum
  2. local repo runner (backend/migrations/apply_migrations.py)
     registered version + local file checksum
  3. দুই VPS deploy copy-র file checksum + runner registered version

FAIL (exit 2, স্পষ্ট ALARM) যদি:
  - DB applied version local runner-এ নেই, বা file checksum DB-র
    সঙ্গে মেলে না
  - কোনো deploy copy-তে applied version-এর file নেই / checksum
    মেলে না / runner-এ entry নেই
  - numbered migration file runner-এ registered নয় (allowlist
    ছাড়া: 0103 skeleton ইচ্ছাকৃত unregistered, আলাদা gate)
WARN (exit 0): runner-এ আছে কিন্তু DB-তে এখনো applied নয়
(pending migration — apply আলাদা ধাপ), down/seed/data/template/
verify/test file।
Check নিজে ব্যর্থ হলে exit 1 — নীরব OK নয়।
Secret ছাপে না; checksum শুধু প্রথম ১২ hex।
"""
import hashlib
import importlib.util
import re
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
MIG_DIR = HERE.parent / "migrations"
VPS = "root@77.216.198.68"
KEY = "/home/hatch/.ssh/adiba_vps2"
SSH = ["ssh", "-i", KEY, "-o", "BatchMode=yes",
       "-o", "StrictHostKeyChecking=yes",
       "-o", "UserKnownHostsFile=/home/hatch/.ssh/known_hosts",
       "-o", "ConnectTimeout=15", VPS]
DEPLOY_DIRS = ["/home/adiba/adiba-backend/migrations",
               "/opt/adiba-backend/migrations"]
# ইচ্ছাকৃত unregistered skeleton (file header + runner comment প্রমাণ):
# 0103 agent_hub_functions — register+apply আলাদা gate ছাড়া নয়।
UNREGISTERED_ALLOW = {"0103"}
NON_MIGRATION = re.compile(
    r"(_down\.sql$|^seed_|^data_|^template_|^verify_|^test_|\.example$)")


def ssh(cmd):
    r = subprocess.run(SSH + [cmd], capture_output=True, text=True,
                       timeout=60)
    if r.returncode != 0:
        raise RuntimeError(f"ssh ব্যর্থ ({r.returncode}): {cmd[:80]} "
                           f"{r.stderr.strip()[:200]}")
    return r.stdout


def local_runner():
    spec = importlib.util.spec_from_file_location(
        "apply_migrations", MIG_DIR / "apply_migrations.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return {v: (name, path) for v, name, path in mod.MIGRATIONS}


def main():
    fails, warns = [], []
    try:
        runner = local_runner()
        db = {}
        out = ssh("sudo -u adiba psql -h /var/run/postgresql -U adiba "
                  "-d adiba_system -qAt -F'|' -c \"SELECT version,name,"
                  "checksum FROM schema_migrations ORDER BY version;\"")
        for line in out.strip().splitlines():
            v, name, checksum = line.split("|")
            db[v] = (name, checksum)

        # 1) DB applied বনাম local runner/file
        for v, (name, checksum) in sorted(db.items()):
            if v not in runner:
                fails.append(f"DB applied {v} ({name}) local runner-এ "
                             f"নেই — repo DB-র পেছনে")
                continue
            path = runner[v][1]
            if not path.exists():
                fails.append(f"DB applied {v} local file নেই: {path.name}")
            elif hashlib.sha256(path.read_bytes()).hexdigest() != checksum:
                fails.append(f"DB applied {v} local file checksum মেলে না "
                             f"(db {checksum[:12]}…)")
        for v in sorted(runner):
            if v not in db:
                warns.append(f"runner {v} {runner[v][0]} DB-তে এখনো "
                             f"applied নয় (pending)")

        # unregistered numbered file (local)
        registered_files = {p.name for _n, p in runner.values()}
        for f in sorted(MIG_DIR.glob("*.sql")):
            if f.name in registered_files or NON_MIGRATION.search(f.name):
                continue
            version = f.name.split("_")[0]
            if version in UNREGISTERED_ALLOW:
                warns.append(f"{f.name} ইচ্ছাকৃত unregistered skeleton "
                             f"(আলাদা gate) — applied নয়, ঠিক আছে")
            else:
                fails.append(f"{f.name} runner-এ registered নয় — "
                             f"registration বাদ পড়েছে")

        # 2) VPS deploy copy বনাম DB
        for d in DEPLOY_DIRS:
            listing = ssh(f"cd {d} && sha256sum *.sql apply_migrations.py "
                          f"2>/dev/null")
            remote = {}
            for line in listing.strip().splitlines():
                checksum, fname = line.split(None, 1)
                remote[fname.strip().lstrip("*")] = checksum
            runner_text = ssh(f"cat {d}/apply_migrations.py")
            remote_versions = set(re.findall(
                r'\(\s*"(\d{4}|seed_\d{4})"\s*,', runner_text))
            for v, (name, checksum) in sorted(db.items()):
                fname = runner[v][1].name if v in runner else None
                if v not in remote_versions:
                    fails.append(f"{d}: runner-এ applied {v} entry নেই "
                                 f"(deploy copy stale)")
                if fname and remote.get(fname) != checksum:
                    state = ("নেই" if fname not in remote
                             else "checksum মেলে না")
                    fails.append(f"{d}: applied {v} file {fname} {state} "
                                 f"(db {checksum[:12]}…)")
            local_runner_sha = hashlib.sha256(
                (MIG_DIR / "apply_migrations.py").read_bytes()).hexdigest()
            if remote.get("apply_migrations.py") != local_runner_sha:
                fails.append(f"{d}: apply_migrations.py local runner-এর "
                             f"সঙ্গে মেলে না (stale runner)")
    except Exception as exc:  # check ব্যর্থ = নীরব OK নয়
        print(f"MIGRATIONS-DRIFT-GUARD ERROR: {exc}", file=sys.stderr)
        return 1

    for w in warns:
        print(f"WARN: {w}")
    if fails:
        print(f"ALARM MIGRATIONS DRIFT: {len(fails)} mismatch — "
              f"deploy copy/DB মিলছে না, sync করো: "
              f"bash backend/deploy/sync_migrations.sh", file=sys.stderr)
        for f in fails:
            print(f"  DRIFT: {f}", file=sys.stderr)
        return 2
    print(f"OK migrations drift guard: DB applied {len(db)} version, "
          f"local runner {len(runner)}, deploy copy {len(DEPLOY_DIRS)}টি "
          f"— সব checksum মিলেছে")
    return 0


if __name__ == "__main__":
    sys.exit(main())
