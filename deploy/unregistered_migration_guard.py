#!/usr/bin/env python3
"""FEBE1505 DRAFT guard: numbered migration file বনাম runner entry diff.

উদ্দেশ্য: deploy preflight-এ এমন numbered up-migration ধরা, যা
backend/migrations/-এ আছে কিন্তু apply_migrations.py-র MIGRATIONS
তালিকায় registered নয় (বা উল্টোটা: runner entry আছে, ফাইল নেই)।
এটা শুধু read-only যাচাই — register/apply/DDL কিছুই করে না।

ব্যবহার:
  python3 febe1505_unregistered_migration_guard_draft.py
  python3 febe1505_unregistered_migration_guard_draft.py \
      --migrations-dir /tmp/fixture/migrations \
      --runner /tmp/fixture/migrations/apply_migrations.py

Exit code:
  0 = unregistered/missing/duplicate কিছু নেই
  2 = WARN: unregistered (known-held-সহ) / missing / duplicate আছে
  1 = check নিজেই ব্যর্থ (parse/read error) — নীরব OK নয়

Known-held: নিচের তালিকার হুবহু নম্বর+ফাইলের মিল থাকলে
"WARN-HELD" ছাপা হয়, তবু exit 2 — held জিনিস preflight-এ
দৃশ্যমান থাকবে, চুপচাপ পাশ নয়। একই নম্বরে অন্য ফাইল হলে
সেটা unknown unregistered হিসেবে ধরা পড়বে।
"""

import argparse
import ast
import re
import sys
from collections import Counter
from pathlib import Path

KNOWN_HELD = {
    "0103": (
        "0103_agent_hub_functions.sql",
        "Agent Hub Phase 1 skeleton, ইচ্ছাকৃত unregistered, আলাদা gate; "
        "দেখো teams/backend/RESERVATIONS-ADDENDUM-0103-DRAFT-2026-12-08.md",
    ),
}

NUMBERED_RE = re.compile(r"^(\d{4})_(.+)\.sql$")


def parse_runner(runner_path):
    """AST দিয়ে MIGRATIONS তালিকা পড়ো (runner import/execute নয়)।"""
    tree = ast.parse(runner_path.read_text(encoding="utf-8"),
                     filename=str(runner_path))
    for node in tree.body:
        if not isinstance(node, ast.Assign):
            continue
        if not any(isinstance(t, ast.Name) and t.id == "MIGRATIONS"
                   for t in node.targets):
            continue
        entries = []
        for elt in node.value.elts:
            if not (isinstance(elt, ast.Tuple) and len(elt.elts) == 3):
                raise ValueError("MIGRATIONS entry 3-tuple নয়")
            version, _name, path_expr = elt.elts
            if not (isinstance(version, ast.Constant)
                    and isinstance(version.value, str)):
                raise ValueError("MIGRATIONS version string নয়")
            # HERE / "NNNN_name.sql" আকার আশা করা হয়
            if not (isinstance(path_expr, ast.BinOp)
                    and isinstance(path_expr.op, ast.Div)
                    and isinstance(path_expr.right, ast.Constant)
                    and isinstance(path_expr.right.value, str)):
                raise ValueError(
                    f"MIGRATIONS path HERE / \"...\" আকারে নয়: {version.value}")
            entries.append((version.value, path_expr.right.value))
        return entries
    raise ValueError("MIGRATIONS তালিকা পাওয়া যায়নি")


def main():
    here = Path(__file__).resolve()
    default_dir = here.parents[3] / "backend" / "migrations"
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--migrations-dir", type=Path, default=default_dir)
    ap.add_argument("--runner", type=Path, default=None,
                    help="default: <migrations-dir>/apply_migrations.py")
    args = ap.parse_args()
    mig_dir = args.migrations_dir
    runner = args.runner or (mig_dir / "apply_migrations.py")

    try:
        entries = parse_runner(runner)
        files = sorted(p.name for p in mig_dir.iterdir() if p.is_file())
    except Exception as exc:  # fail-closed: নীরব OK নয়
        print(f"unregistered-migration-guard: CHECK-FAILED {exc}")
        return 1

    numbered = [f for f in files if NUMBERED_RE.match(f)]
    up_files = [f for f in numbered if not f.endswith("_down.sql")]
    down_files = [f for f in numbered if f.endswith("_down.sql")]
    up_prefixes = [NUMBERED_RE.match(f).group(1) for f in up_files]
    down_prefixes = [NUMBERED_RE.match(f).group(1) for f in down_files]

    numbered_entries = [(v, f) for v, f in entries
                        if re.fullmatch(r"\d{4}", v)]
    other_entries = [(v, f) for v, f in entries
                     if not re.fullmatch(r"\d{4}", v)]
    registered_versions = [v for v, _ in numbered_entries]
    registered_files = [f for _, f in numbered_entries]

    unregistered = [(NUMBERED_RE.match(f).group(1), f) for f in up_files
                    if f not in registered_files]
    missing_files = [(v, f) for v, f in entries if f not in files]
    dup_versions = sorted(v for v, c in Counter(registered_versions).items()
                          if c > 1)
    dup_up_prefixes = sorted(p for p, c in Counter(up_prefixes).items()
                             if c > 1)
    # runner version আছে কিন্তু সেই নম্বরের up ফাইল নেই / উল্টোটা
    version_without_file = sorted(set(registered_versions)
                                  - set(up_prefixes))
    prefix_without_entry = sorted(set(up_prefixes)
                                  - set(registered_versions))
    down_without_up = sorted(set(down_prefixes) - set(up_prefixes))
    up_without_down = sorted(set(up_prefixes) - set(down_prefixes))

    print(f"migrations_dir={mig_dir}")
    print(f"runner={runner}")
    print(f"files_total={len(files)} numbered_sql={len(numbered)} "
          f"up={len(up_files)} down={len(down_files)} "
          f"unique_up_prefix={len(set(up_prefixes))}")
    print(f"runner_entries_total={len(entries)} "
          f"numbered_entries={len(numbered_entries)} "
          f"other_entries={len(other_entries)} "
          f"unique_numbered_versions={len(set(registered_versions))}")
    print(f"other_entry_versions={[v for v, _ in other_entries]}")
    print(f"unregistered_up={unregistered}")
    print(f"prefix_without_entry={prefix_without_entry}")
    print(f"version_without_up_file={version_without_file}")
    print(f"missing_entry_files={missing_files}")
    print(f"duplicate_runner_versions={dup_versions}")
    print(f"duplicate_up_prefixes={dup_up_prefixes}")
    print(f"down_without_up={down_without_up}")
    print(f"up_without_down_count={len(up_without_down)} "
          f"up_without_down={up_without_down}")

    warn = False
    for version, fname in unregistered:
        held = KNOWN_HELD.get(version)
        if held and held[0] == fname:
            print(f"WARN-HELD unregistered {version} {fname}: {held[1]}")
        else:
            print(f"WARN unregistered {version} {fname}: "
                  "runner-এ entry নেই — register/gate সিদ্ধান্ত ছাড়া "
                  "deploy preflight পাশ নয়")
        warn = True
    if missing_files or dup_versions or dup_up_prefixes \
            or version_without_file or down_without_up:
        print("WARN runner/file অমিল উপরে দেখো")
        warn = True

    if warn:
        print("unregistered-migration-guard: WARN (exit 2)")
        return 2
    print("unregistered-migration-guard: OK (exit 0)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
