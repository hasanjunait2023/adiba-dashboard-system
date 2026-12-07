#!/usr/bin/env python3
"""verify_deploy permission normalize + green health gate tests.

Regression: 2026-12-07 green (8092) crash-loop — deploy preserved
660 files / 770 dirs from a umask-007 checkout, adiba_api could not
read app.py or chdir into api/. Deployed modes must be normalized:
dirs 755, files 644 (755 if exec), sensitive-named config 600.
"""
import importlib.util
import os
import pathlib
import stat
import subprocess
import sys
import tempfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location(
    "verify_deploy", ROOT / "deploy" / "verify_deploy.py")
vd = importlib.util.module_from_spec(spec)
spec.loader.exec_module(vd)

PASS = FAIL = 0


def check(name, cond):
    global PASS, FAIL
    if cond:
        PASS += 1
        print(f"PASS: {name}")
    else:
        FAIL += 1
        print(f"FAIL: {name}")


def mode(p):
    return stat.S_IMODE(pathlib.Path(p).stat().st_mode)


def make_source(base: pathlib.Path) -> pathlib.Path:
    src = base / "src"
    (src / "api").mkdir(parents=True)
    (src / "deploy").mkdir(parents=True)
    (src / "api" / "app.py").write_text("x = 1\n")
    (src / "api" / "dashboard.js").write_text("var x = 1;\n")
    (src / "api" / "tokens.css").write_text(":root {}\n")
    (src / "deploy" / "voice-key.conf").write_text("placeholder\n")
    (src / "deploy" / "run.sh").write_text("#!/bin/sh\nexit 0\n")
    # umask-007 checkout modes that broke green
    for p in src.rglob("*"):
        os.chmod(p, 0o770 if p.is_dir() else 0o660)
    os.chmod(src / "deploy" / "run.sh", 0o770)
    return src


with tempfile.TemporaryDirectory() as td:
    base = pathlib.Path(td)
    src = make_source(base)
    target = base / "target"
    (target / "api").mkdir(parents=True)
    (target / "api" / "old.txt").write_text("old\n")
    os.chmod(target, 0o770)
    os.chmod(target / "api", 0o770)
    os.chmod(target / "api" / "old.txt", 0o660)

    n = vd.sync(src, target)
    violations = vd.normalize_permissions(target)
    check("sync copied files", n >= 5)
    check("no permission violations", violations == [])
    check("target dir 755", mode(target) == 0o755)
    check("api dir 755 (was 770)", mode(target / "api") == 0o755)
    check("app.py 644 (was 660)", mode(target / "api" / "app.py") == 0o644)
    check("dashboard.js 644",
          mode(target / "api" / "dashboard.js") == 0o644)
    check("tokens.css 644 (code, not secret)",
          mode(target / "api" / "tokens.css") == 0o644)
    check("voice-key.conf 600 (sensitive)",
          mode(target / "deploy" / "voice-key.conf") == 0o600)
    check("run.sh 755 (exec preserved)",
          mode(target / "deploy" / "run.sh") == 0o755)
    check("pre-existing old.txt 644",
          mode(target / "api" / "old.txt") == 0o644)

    # Full CLI: green health gate fail -> exit 3 + rollback
    target2 = base / "target2"
    (target2 / "api").mkdir(parents=True)
    (target2 / "api" / "app.py").write_text("old = True\n")
    r = subprocess.run(
        [sys.executable, str(ROOT / "deploy" / "verify_deploy.py"),
         "--source", str(src), "--target", str(target2),
         "--extra-health-url", "http://127.0.0.1:9/api/v1/health",
         "--health-retries", "1"],
        capture_output=True, text=True)
    check("green health fail exits 3", r.returncode == 3)
    check("rollback restored old app.py",
          (target2 / "api" / "app.py").read_text() == "old = True\n")
    check("rollback tree permissions normalized",
          mode(target2 / "api") == 0o755
          and mode(target2 / "api" / "app.py") == 0o644)

    # Full CLI: no health URL -> deploy ok, modes normalized
    target3 = base / "target3"
    target3.mkdir()
    r = subprocess.run(
        [sys.executable, str(ROOT / "deploy" / "verify_deploy.py"),
         "--source", str(src), "--target", str(target3)],
        capture_output=True, text=True)
    check("deploy without health url exits 0", r.returncode == 0)
    check("deployed app.py 644",
          mode(target3 / "api" / "app.py") == 0o644)
    check("permissions OK line printed", "permissions OK" in r.stdout)

print(f"---\nPASS={PASS} FAIL={FAIL}")
sys.exit(1 if FAIL else 0)
