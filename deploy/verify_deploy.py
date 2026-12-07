#!/usr/bin/env python3
"""Verify-then-deploy for adiba-dashboard-system.

Usage:
  verify_deploy.py --source <checkout> --target <server backend dir>
                   [--health-url URL] [--dry-run]

Steps: secret scan -> syntax tests -> backup -> sync text files
(binary assets on target preserved) -> min-bundle freshness (O12) ->
healthcheck -> rollback on failure.
Exit 0 = deployed (or dry-run OK), 2 = verification failed (no deploy),
3 = deploy/health failed and rollback attempted.
"""
import argparse, hashlib, json, pathlib, re, shutil, subprocess, sys, urllib.request

SECRET_PATTERNS = [
    r"ghp_[A-Za-z0-9]{20,}", r"github_pat_[A-Za-z0-9_]{20,}",
    r"(?<![A-Za-z])sk-[A-Za-z0-9_-]{20,}", r"AKIA[0-9A-Z]{16}",
    r"-----BEGIN [A-Z ]*PRIVATE KEY-----", r"xox[baprs]-[A-Za-z0-9-]{10,}",
]
# Lines that are themselves secret-detection regexes are not secrets.
REGEX_LINE = re.compile(r"re\.compile|SECRET|pattern|gitleaks", re.I)
# web: Phase 4 React source + committed web/dist (served ?ui=v2)
SYNC_DIRS = ["api", "migrations", "deploy", "tests", "worker", "agent-daemon", "web"]
BINARY_EXT = {".webp", ".png", ".mp4", ".woff2", ".glb", ".jpg", ".jpeg",
              ".gif", ".ico", ".pdf", ".zip", ".gz", ".db", ".sqlite"}


def secret_scan(source: pathlib.Path) -> list[str]:
    findings = []
    if shutil.which("gitleaks"):
        r = subprocess.run(["gitleaks", "detect", "--source", str(source),
                            "--no-git", "--redact", "-q"],
                           capture_output=True, text=True)
        if r.returncode != 0:
            findings.append("gitleaks: findings present (redacted)")
        return findings
    pats = [re.compile(p) for p in SECRET_PATTERNS]
    for p in source.rglob("*"):
        if not p.is_file() or p.suffix.lower() in BINARY_EXT:
            continue
        if ".git" in p.parts:
            continue
        try:
            text = p.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            continue
        for i, line in enumerate(text.splitlines(), 1):
            if REGEX_LINE.search(line):
                continue
            if any(pat.search(line) for pat in pats):
                findings.append(f"{p.relative_to(source)}:{i}")
    return findings


def syntax_tests(source: pathlib.Path) -> list[str]:
    errors = []
    for d in SYNC_DIRS:
        if (source / d).exists():
            r = subprocess.run([sys.executable, "-m", "compileall", "-q",
                                str(source / d)], capture_output=True, text=True)
            if r.returncode != 0:
                errors.append(f"compileall {d}: {r.stderr.strip()[:200]}")
    if shutil.which("node"):
        for f in sorted((source / "api").glob("*.js")):
            if "three" in f.name or "gltf" in f.name or "buffer" in f.name:
                continue
            r = subprocess.run(["node", "--check", str(f)],
                               capture_output=True, text=True)
            if r.returncode != 0:
                errors.append(f"node --check {f.name}")
    return errors


def sync(source: pathlib.Path, target: pathlib.Path) -> int:
    n = 0
    for d in SYNC_DIRS:
        for p in (source / d).rglob("*"):
            if not p.is_file() or "__pycache__" in p.parts or "node_modules" in p.parts:
                continue
            if p.suffix.lower() in BINARY_EXT:
                continue  # server assets preserved
            out = target / p.relative_to(source)
            out.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(p, out)
            n += 1
    return n


def stale_min_sources(root: pathlib.Path) -> list[str]:
    """Sources whose minified variant no longer matches static-manifest.

    app.py serves the min file only on an exact source/min hash match,
    so a stale manifest silently ships the unminified source (~30%
    bigger). Missing manifest = nothing to check."""
    api = root / "api"
    try:
        man = json.loads((api / "static-manifest.json").read_text())
    except (OSError, ValueError):
        return []
    stale = []
    for src, entry in man.items():
        try:
            sdata = (api / src).read_bytes()
            mdata = (api / entry["min_file"]).read_bytes()
        except (OSError, KeyError, TypeError):
            stale.append(src)
            continue
        if (hashlib.sha256(sdata).hexdigest() != entry.get("source_sha256")
                or hashlib.sha256(mdata).hexdigest()
                != entry.get("min_sha256")):
            stale.append(src)
    return stale


def ensure_fresh_min(target: pathlib.Path, build_script: pathlib.Path,
                     timeout: int = 180) -> str:
    """O12 (Claude review loop): rebuild min bundles in the deployed tree
    when a dashboard.js/css edit landed without build_static.py.
    Non-fatal: on any failure the server keeps serving the (correct,
    unminified) source via its manifest guard. Returns a status line."""
    stale = stale_min_sources(target)
    if not stale:
        return "min bundles fresh"
    try:
        r = subprocess.run([sys.executable, str(build_script),
                            "--root", str(target)],
                           capture_output=True, text=True, timeout=timeout)
    except (OSError, subprocess.TimeoutExpired) as exc:
        return f"WARN min rebuild skipped ({type(exc).__name__}); stale={stale}"
    if r.returncode != 0 or stale_min_sources(target):
        return f"WARN min rebuild failed rc={r.returncode}; stale={stale}"
    return f"min bundles rebuilt: {stale}"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--source", required=True)
    ap.add_argument("--target", required=True)
    ap.add_argument("--health-url", default="")
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()
    source, target = pathlib.Path(a.source), pathlib.Path(a.target)

    findings = secret_scan(source)
    if findings:
        print("VERIFY FAIL secret scan:", findings[:10]); return 2
    errors = syntax_tests(source)
    if errors:
        print("VERIFY FAIL tests:", errors[:10]); return 2
    print("verify: secret scan clean, syntax tests pass")
    if a.dry_run:
        print("dry-run: no deploy"); return 0

    backup = target.with_name(target.name + ".pre-deploy-backup")
    if backup.exists():
        shutil.rmtree(backup)
    if target.exists():
        shutil.copytree(target, backup, ignore=shutil.ignore_patterns(
            "__pycache__", "*.pyc"))
    n = sync(source, target)
    print(f"deployed {n} files -> {target}")
    print(ensure_fresh_min(target, source / "deploy" / "build_static.py"))
    if a.health_url:
        try:
            with urllib.request.urlopen(a.health_url, timeout=10) as r:
                ok = r.status == 200
        except Exception:
            ok = False
        if not ok:
            print("healthcheck FAIL, rolling back")
            if backup.exists():
                shutil.rmtree(target)
                shutil.copytree(backup, target)
            return 3
        print("healthcheck OK")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
