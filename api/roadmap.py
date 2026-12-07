#!/usr/bin/env python3
"""Similar-systems roadmap (2026-12-05, Alex অনুমোদন) — pure logic।

KB: teams/research/SIMILAR-SYSTEMS-KNOWLEDGE-BASE-2026-12-05.md §৯
1. Agent Card registry (A2A pattern): identity/skills/security JSON।
2. Security graph / blast radius: কে কার data ছুঁতে পারে।
3. Brain dry_run diff + supersede + brief pack (3-tier)।
4. Figure-check + refusal log: model-এর সংখ্যা brief-এর সঙ্গে মেলানো;
   না মিললে refuse + log (BijectiveLabs pattern)।

সব function pure (DB/network নয়) — app.py payload বানায়, এখানে হিসাব।
Trading সিদ্ধান্ত এখানে নয়; figure-check শুধু যাচাই করে, order দেয় না।
"""

import difflib
import re

CARD_VERSION = "1.0"
# A2A task lifecycle নামের সঙ্গে আমাদের cross-task status মেলানো।
A2A_TASK_STATES = {
    "pending": "submitted", "accepted": "working",
    "rejected": "rejected", "done": "completed",
}


def build_agent_card(tenant, agent_key, name, kind="agent",
                     status="active", skills=None, scopes=None):
    """A2A-ধাঁচের Agent Card (capability discovery)। Secret কখনো নয়।"""
    return {
        "card_version": CARD_VERSION,
        "tenant": tenant, "agent_key": agent_key, "name": name,
        "kind": kind, "status": status,
        "skills": sorted(set(skills or [])),
        "security": {"auth": "bearer-token", "scopes": sorted(set(scopes or [])),
                     "rls": "force", "trading": "none"},
        "endpoints": {"board": "/api/v1/board",
                      "cross_tasks": "/api/v1/cross-tasks",
                      "brain": "/api/v1/brain",
                      "brain_inbox": "/api/v1/brain/inbox"},
        "task_states": dict(A2A_TASK_STATES),
    }


def security_graph(tenants, grants, tokens, pair_blocks):
    """Nodes/edges + প্রতি tenant blast radius।

    grants: active sharing grant dict (grantor/grantee/scope_table/
    access_level); tokens: active token dict (tenant_id/scopes);
    pair_blocks: blocked cross pair dict (tenant_a/tenant_b বা
    from_tenant/to_tenant)। Edge মানে data ছোঁয়ার পথ; block মানে বন্ধ।
    """
    nodes = [{"tenant": t["slug"], "name": t.get("display_name", t["slug"]),
              "kind": t.get("kind", ""), "status": t.get("status", "")}
             for t in tenants]
    edges, reach = [], {t["slug"]: set() for t in tenants}
    for g in grants or []:
        if g.get("revoked_at"):
            continue
        src, dst = g["grantee_tenant_id"], g["grantor_tenant_id"]
        edges.append({"from": src, "to": dst, "kind": "sharing-grant",
                      "scope": g.get("scope_table", ""),
                      "level": g.get("access_level", "read")})
        reach.setdefault(src, set()).add(dst)
    for tok in tokens or []:
        if tok.get("status") not in (None, "active"):
            continue
        edges.append({"from": tok["tenant_id"], "to": tok["tenant_id"],
                      "kind": "token", "scope": ",".join(tok.get("scopes") or []),
                      "level": "own"})
    blocked = []
    for p in pair_blocks or []:
        a = p.get("tenant_a") or p.get("from_tenant")
        b = p.get("tenant_b") or p.get("to_tenant")
        if a and b:
            blocked.append({"from": a, "to": b, "kind": "pair-blocked"})
    # Transitive blast radius (grant chain ধরে কত tenant-এ পৌঁছানো যায়)।
    blast = {}
    for start in reach:
        seen, stack = set(), list(reach[start])
        while stack:
            cur = stack.pop()
            if cur in seen or cur == start:
                continue
            seen.add(cur)
            stack.extend(reach.get(cur, ()))
        blast[start] = sorted(seen)
    return {"nodes": nodes, "edges": edges, "blocked": blocked,
            "blast_radius": blast}


def brain_diff(old_text, new_text, filename="note.md"):
    """dry_run diff: লেখার আগে কী বদলাবে (write করে না)।"""
    old = (old_text or "").splitlines(keepends=True)
    new = (new_text or "").splitlines(keepends=True)
    diff = "".join(difflib.unified_diff(
        old, new, fromfile=f"a/{filename}", tofile=f"b/{filename}"))
    added = sum(1 for ln in diff.splitlines()
                if ln.startswith("+") and not ln.startswith("+++"))
    removed = sum(1 for ln in diff.splitlines()
                  if ln.startswith("-") and not ln.startswith("---"))
    return {"dry_run": True, "filename": filename, "changed": bool(diff),
            "added_lines": added, "removed_lines": removed, "diff": diff[:8000]}


def supersede_frontmatter(old_path, new_path):
    """Supersede pattern: পুরনো note retire, নতুনটা তার জায়গায়।"""
    return {"retire": old_path, "superseded_by": new_path,
            "frontmatter": {"status": "superseded",
                            "superseded_by": f"[[{new_path}]]"}}


def brief_pack(tenant, notes, max_chars=4000):
    """3-tier brief pack: living KB / task contract / frozen handoff।

    notes: [{path, excerpt, tier?}] — tier না থাকলে path থেকে অনুমান।
    Context budget: মোট max_chars, tier ক্রমে।
    """
    tiers = {"living": [], "contract": [], "handoff": []}
    for n in notes or []:
        tier = n.get("tier")
        if tier not in tiers:
            p = (n.get("path") or "").lower()
            tier = ("handoff" if "handoff" in p else
                    "contract" if "contract" in p or "task" in p else "living")
        tiers[tier].append({"path": n.get("path", ""),
                            "excerpt": (n.get("excerpt") or "")[:600]})
    budget, packed = max_chars, {}
    for tier in ("living", "contract", "handoff"):
        packed[tier] = []
        for item in tiers[tier]:
            cost = len(item["path"]) + len(item["excerpt"])
            if cost > budget:
                continue
            budget -= cost
            packed[tier].append(item)
    return {"tenant": tenant, "tiers": packed,
            "chars_used": max_chars - budget, "budget": max_chars}


_NUM = re.compile(r"-?\d+(?:\.\d+)?")


def _numbers(text):
    return [float(x) for x in _NUM.findall(str(text))]


def figure_check(claimed, brief, tolerance=0.001):
    """Model-এর দাবি করা সংখ্যা brief-এর সংখ্যার সঙ্গে মেলানো।

    claimed/brief: dict {নাম: মান বা text}। Brief-এ নেই এমন সংখ্যা
    দাবি করলে mismatch → verdict 'refuse' + refusal log entry।
    """
    brief_nums = []
    for v in (brief or {}).values():
        brief_nums.extend(_numbers(v))
    mismatches = []
    for name, value in (claimed or {}).items():
        for num in _numbers(value):
            if not any(abs(num - b) <= tolerance * max(1.0, abs(b))
                       for b in brief_nums):
                mismatches.append({"figure": name, "claimed": num,
                                   "reason": "brief-এ এই সংখ্যা নেই"})
    verdict = "refuse" if mismatches else "pass"
    return {"verdict": verdict, "mismatches": mismatches,
            "checked": sum(len(_numbers(v)) for v in (claimed or {}).values()),
            "refusal_log": ({"reason": "figure_mismatch",
                             "mismatches": mismatches}
                            if mismatches else None)}
