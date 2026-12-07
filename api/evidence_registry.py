#!/usr/bin/env python3
"""Evidence registry — pure logic (2026-12-05)।

বিদ্যমান: GET /api/v1/evidence/search (PostgreSQL FTS, RLS-scoped,
app.py fetch_evidence_search) + dashboard.js Evidence page +
boardTruth() client-side compliance %। গ্যাপ ছিল: সার্ভার-সাইড registry
summary (done task-এর evidence coverage, missing তালিকা, team অনুযায়ী),
broken evidence-ref শ্রেণিবিন্যাস, আর search result dedupe/rank।

সব function pure — DB/network/filesystem ছোঁয় না। Local path আসলেই
আছে কিনা যাচাই করতে চাইলে caller `path_exists` callable inject করবে;
না দিলে verdict "unknown" — অনুমান করে broken/ok বলা হয় না।
সংখ্যা শুধু input row থেকে; done task ০ হলে coverage None (dashboard-এর
compliancePct null-এর সঙ্গে মিলিয়ে), invented % নয়।
Demo Gate LOCKED — এখানে trading/Demo কিছুই নেই।
"""

from urllib.parse import urlparse

DONE_STATUSES = ("সম্পন্ন", "done")
UNKNOWN_TEAM = "UNKNOWN"
_EVIDENCE_FIELDS = ("evidence_link", "evidence_ref", "evidence")
_TEAM_FIELDS = ("canonical_team", "assignee_team", "team_id", "team")


def _evidence_of(task):
    for field in _EVIDENCE_FIELDS:
        value = task.get(field)
        if isinstance(value, str) and value.strip():
            return value.strip()
    return ""


def _team_of(task):
    for field in _TEAM_FIELDS:
        value = task.get(field)
        if isinstance(value, str) and value.strip():
            return value.strip()
    return UNKNOWN_TEAM


def classify_evidence_ref(ref, path_exists=None):
    """একটা evidence ref শ্রেণিবদ্ধ করো: empty / url / local_path / text।

    verdict: "broken" শুধু প্রমাণ থাকলে (empty, malformed URL, বা
    injected path_exists False বললে); "ok" শুধু path_exists True
    বললে; বাকি সব "unknown" — pure function URL fetch বা disk check
    করে না, তাই যাচাই ছাড়া ok/broken দাবি নয়।
    """
    if not isinstance(ref, str) or not ref.strip():
        return {"kind": "empty", "ref": "", "verdict": "broken",
                "reason": "evidence ref empty"}
    value = ref.strip()
    lowered = value.lower()
    if lowered.startswith(("http://", "https://")):
        parsed = urlparse(value)
        if not parsed.netloc or any(c.isspace() for c in value):
            return {"kind": "url", "ref": value, "verdict": "broken",
                    "reason": "malformed url"}
        return {"kind": "url", "ref": value, "verdict": "unknown",
                "reason": "url not fetched (pure check)"}
    if (value.startswith(("/", "~/", "./", "../")) or "/" in value
            or "\\" in value):
        if any(c.isspace() for c in value):
            return {"kind": "local_path", "ref": value,
                    "verdict": "unknown",
                    "reason": "path contains whitespace"}
        if path_exists is None:
            return {"kind": "local_path", "ref": value,
                    "verdict": "unknown",
                    "reason": "existence not checked"}
        exists = bool(path_exists(value))
        return {"kind": "local_path", "ref": value,
                "verdict": "ok" if exists else "broken",
                "reason": "path exists" if exists else "path not found"}
    return {"kind": "text", "ref": value, "verdict": "unknown",
            "reason": "free-text evidence, not a path or url"}


def registry_summary(tasks, missing_cap=20, path_exists=None):
    """Done task থেকে evidence registry summary।

    tasks: board payload-এর task dict (status/evidence_link/
    assignee_team/task_key/title)। শুধু done (সম্পন্ন/done) গোনা হয়।
    missing তালিকা missing_cap-এ capped, কিন্তু missing_total সবসময়
    আসল সংখ্যা; cap কাটলে missing_truncated=True।
    """
    cap = max(0, int(missing_cap))
    done, invalid = [], 0
    for task in tasks or []:
        if not isinstance(task, dict):
            invalid += 1
        elif task.get("status") in DONE_STATUSES:
            done.append(task)

    with_evidence, missing, broken = [], [], []
    ref_kinds, ref_owners, by_team = {}, {}, {}
    for task in done:
        team = _team_of(task)
        bucket = by_team.setdefault(team, {"team": team, "done": 0,
                                           "with_evidence": 0,
                                           "missing": 0})
        bucket["done"] += 1
        ref = _evidence_of(task)
        if not ref:
            bucket["missing"] += 1
            missing.append({"task_key": task.get("task_key") or "",
                            "title": task.get("title") or "",
                            "team": team})
            continue
        bucket["with_evidence"] += 1
        with_evidence.append(task)
        info = classify_evidence_ref(ref, path_exists=path_exists)
        ref_kinds[info["kind"]] = ref_kinds.get(info["kind"], 0) + 1
        ref_owners.setdefault(ref, []).append(task.get("task_key") or "")
        if info["verdict"] == "broken":
            broken.append({"task_key": task.get("task_key") or "",
                           "team": team, "ref": ref,
                           "reason": info["reason"]})

    total = len(done)
    for bucket in by_team.values():
        bucket["coverage_pct"] = round(
            bucket["with_evidence"] / bucket["done"] * 100, 1)
    missing.sort(key=lambda m: (m["team"], m["task_key"]))
    duplicates = [{"ref": ref, "count": len(keys),
                   "task_keys": sorted(keys)[:cap]}
                  for ref, keys in sorted(ref_owners.items())
                  if len(keys) > 1]
    return {
        "done_total": total,
        "with_evidence": len(with_evidence),
        "missing_total": len(missing),
        "coverage_pct": (round(len(with_evidence) / total * 100, 1)
                         if total else None),
        "missing": missing[:cap],
        "missing_truncated": len(missing) > cap,
        "by_team": sorted(by_team.values(),
                          key=lambda b: (-b["missing"], b["team"])),
        "ref_kinds": ref_kinds,
        "broken_refs": broken[:cap],
        "broken_total": len(broken),
        "duplicate_refs": duplicates[:cap],
        "duplicate_ref_total": len(duplicates),
        "invalid_rows": invalid,
    }


def _rank_of(item):
    try:
        return float(item.get("rank"))
    except (TypeError, ValueError):
        return 0.0


def _dedupe_key(item):
    tenant = item.get("tenant_id") or ""
    source_type = item.get("source_type") or ""
    source_key = item.get("source_key") or ""
    if source_key:
        return (tenant, source_type, source_key)
    fallback = (item.get("evidence_ref") or item.get("title") or "")
    return (tenant, source_type, "ref:" + str(fallback).strip().lower())


def dedupe_rank_results(items, limit=None):
    """FTS search result dedupe + rank-sort (pure post-processing)।

    একই (tenant_id, source_type, source_key) একাধিকবার এলে সবচেয়ে
    বেশি rank-এর row থাকে (rank সমান হলে নতুন updated_at)। Sort:
    rank desc, updated_at desc, source_key asc — deterministic।
    Input row বদলানো হয় না।
    """
    rows = [i for i in (items or []) if isinstance(i, dict)]
    best = {}
    for item in rows:
        key = _dedupe_key(item)
        current = best.get(key)
        candidate = (_rank_of(item), str(item.get("updated_at") or ""))
        if current is None or candidate > (
                _rank_of(current), str(current.get("updated_at") or "")):
            best[key] = item
    ranked = sorted(
        best.values(),
        key=lambda i: (-_rank_of(i),
                       _ReverseStr(str(i.get("updated_at") or "")),
                       str(i.get("source_key") or "")))
    total_out = len(ranked)
    if limit is not None:
        ranked = ranked[:max(0, int(limit))]
    return {"items": ranked, "total_in": len(rows),
            "total_out": total_out,
            "duplicates_removed": len(rows) - total_out,
            "returned": len(ranked)}


class _ReverseStr(str):
    """updated_at desc sort-এর জন্য উল্টো string তুলনা।"""

    def __lt__(self, other):
        return str(self) > str(other)
