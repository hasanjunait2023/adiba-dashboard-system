#!/usr/bin/env python3
"""Phase 5 bundle slice: esbuild minify dashboard.js/css (open-source).

Generates api/dashboard.min.js, api/dashboard.min.css and
api/static-manifest.json {source_sha256, min_sha256, sizes}.
app.py serves the min variant only when the manifest source hash
matches the current source file — stale min can never ship.
Fail-closed: esbuild missing -> exit 2, nothing written.
Usage: build_static.py [--root <repo>]  (ESBUILD env or PATH/npx)
"""
import argparse, gzip, hashlib, json, os, pathlib, shutil, subprocess, sys
try:
    import brotli
except ImportError:
    brotli = None

TARGETS = [("dashboard.js", "dashboard.min.js", 150_000),
           ("dashboard.css", "dashboard.min.css", 30_000),
           # Render-blocking first-paint sheet (Claude review loop):
           # 133KB raw with comments was parsed before first paint.
           ("dashboard-critical.css", "dashboard-critical.min.css",
            30_000)]


# Reproducible build (Claude review loop 2026-12-07): unpinned npx
# esbuild gave different min output per machine (e.g. "@media (" vs
# "@media("), so the committed manifest could not be re-derived.
# ESBUILD env still wins; otherwise this exact version via npx.
ESBUILD_VERSION = "0.28.2"


def find_esbuild():
    cand = os.environ.get("ESBUILD")
    if cand:
        return [cand]
    if shutil.which("npx"):
        return ["npx", "--yes", f"esbuild@{ESBUILD_VERSION}"]
    return None


def sizes(data):
    return {"raw": len(data), "gzip": len(gzip.compress(data, 9)),
            "brotli": len(brotli.compress(data, quality=11))
            if brotli else None}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", default=str(pathlib.Path(__file__).parent.parent))
    args = ap.parse_args()
    api = pathlib.Path(args.root) / "api"
    cmd = find_esbuild()
    if not cmd:
        print("BLOCK: esbuild not found (ESBUILD/PATH/npx)", file=sys.stderr)
        return 2
    manifest = {}
    for src_name, min_name, budget in TARGETS:
        src, out = api / src_name, api / min_name
        r = subprocess.run(cmd + [str(src), "--minify", f"--outfile={out}"],
                           capture_output=True, text=True)
        if r.returncode != 0:
            print(r.stderr[-2000:], file=sys.stderr)
            return 2
        sdata, mdata = src.read_bytes(), out.read_bytes()
        manifest[src_name] = {
            "min_file": min_name,
            "source_sha256": hashlib.sha256(sdata).hexdigest(),
            "min_sha256": hashlib.sha256(mdata).hexdigest(),
            "source": sizes(sdata), "min": sizes(mdata),
            "budget_br": budget,
            "budget_pass": (sizes(mdata)["brotli"] or sizes(mdata)["gzip"])
                           <= budget,
        }
    (api / "static-manifest.json").write_text(
        json.dumps(manifest, indent=1) + "\n")
    print(json.dumps(manifest, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
