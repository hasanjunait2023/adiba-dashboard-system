#!/usr/bin/env python3
"""KPI aggregation (2026-12-05, Alex অনুমোদিত KPI ধাপ ১) — pure logic।

Board task list + task_scores list থেকে team/agent KPI: period
(today/week/month/all, Asia/Dhaka), completed/running, duration ও
cycle avg/median/p90, evidence rate, stale, rework, difficulty-
weighted score গড় + ৫ মাত্রা গড় + n, scored/unscored, n<5
low_sample, top answers (most/least/best score/best quality)।

DB/network নয় — app.py RLS-scoped row দেয়, এখানে হিসাব।
সৎ নিয়ম (rubric v1): data না থাকলে None (invented number নয়);
n<5 হলে low_sample=true, ranking দাবি নয় (top answer-এও flag);
score না হওয়া কাজ unscored হিসেবে দেখা যায়, ০ ধরে গড় নয়।
Trading সিদ্ধান্ত এখানে নয়; Demo Gate LOCKED অপরিবর্তিত।
"""

import datetime

try:
    from zoneinfo import ZoneInfo
    DHAKA = ZoneInfo("Asia/Dhaka")
except Exception:  # tzdata না থাকলে Dhaka = UTC+6 (DST নেই)
    DHAKA = datetime.timezone(datetime.timedelta(hours=6), "Asia/Dhaka")

DONE = "সম্পন্ন"
RUNNING_STATUSES = ("চলছে", "verification")
STALE_MINUTES = 30
LOW_SAMPLE_N = 5
PERIODS = ("today", "week", "month", "all")
DIMENSIONS = ("quality", "accuracy", "speed", "rework", "improvement")
_DIM_WEIGHT = {"quality": 30, "accuracy": 25, "speed": 15,
               "rework": 15, "improvement": 15}


def parse_time(value):
    """datetime / ISO string / epoch → aware UTC; না পারলে None।"""
    if value is None:
        return None
    if isinstance(value, datetime.datetime):
        dt = value
    elif isinstance(value, (int, float)) and not isinstance(value, bool):
        try:
            dt = datetime.datetime.fromtimestamp(
                value, tz=datetime.timezone.utc)
        except (OverflowError, OSError, ValueError):
            return None
    elif isinstance(value, str):
        text = value.strip()
        if not text:
            return None
        if text.endswith(("Z", "z")):
            text = text[:-1] + "+00:00"
        try:
            dt = datetime.datetime.fromisoformat(text)
        except ValueError:
            return None
    else:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=datetime.timezone.utc)
    return dt.astimezone(datetime.timezone.utc)


def period_bounds(period, now=None):
    """(start_utc, end_utc) Dhaka calendar অনুযায়ী; all → (None, now)।

    today = Dhaka আজ 00:00 থেকে এখন; week = Dhaka সোমবার 00:00
    থেকে; month = Dhaka মাসের ১ তারিখ 00:00 থেকে। ভবিষ্যৎ row
    period-এ ঢোকে না (end = now)।
    """
    now_dt = parse_time(now) or datetime.datetime.now(
        datetime.timezone.utc)
    if period == "all":
        return None, now_dt
    local = now_dt.astimezone(DHAKA)
    if period == "today":
        start_local = local.replace(hour=0, minute=0, second=0,
                                    microsecond=0)
    elif period == "week":
        start_local = (local - datetime.timedelta(days=local.weekday())
                       ).replace(hour=0, minute=0, second=0,
                                 microsecond=0)
    elif period == "month":
        start_local = local.replace(day=1, hour=0, minute=0, second=0,
                                    microsecond=0)
    else:
        raise ValueError(f"period ঠিক নয়: {period!r}")
    return start_local.astimezone(datetime.timezone.utc), now_dt


def _in_period(moment, start, end):
    return moment is not None and moment <= end and (
        start is None or moment >= start)


def percentile(values, q):
    vals = sorted(values)
    if not vals:
        return None
    if len(vals) == 1:
        return float(vals[0])
    pos = q * (len(vals) - 1)
    lo = int(pos)
    hi = min(lo + 1, len(vals) - 1)
    frac = pos - lo
    return float(vals[lo] + (vals[hi] - vals[lo]) * frac)


def _duration_stats(values):
    vals = [float(v) for v in values]
    if not vals:
        return {"count": 0, "avg_seconds": None, "median_seconds": None,
                "p90_seconds": None}
    return {"count": len(vals),
            "avg_seconds": round(sum(vals) / len(vals), 3),
            "median_seconds": round(percentile(vals, 0.5), 3),
            "p90_seconds": round(percentile(vals, 0.9), 3)}


def _team_of(task):
    team = task.get("canonical_team") or task.get("assignee_team") \
        or task.get("team") or task.get("team_id")
    team = str(team).strip() if team else ""
    return team or None


def _agent_of(task):
    agent = task.get("assignee_agent") or task.get("agent")
    agent = str(agent).strip() if agent else ""
    return agent or None


def _new_slot(name):
    return {"name": name, "completed": 0, "running": 0,
            "running_only": 0, "verification": 0, "open": 0,
            "_duration": [], "_cycle": [], "_evidence": 0,
            "stale": 0, "_rework_tasks": 0, "_rework_events": 0,
            "_history_tasks": 0, "_scores": []}


def _score_summary(scores):
    """Weighted গড় (কঠিনতা ওজন) + সরল গড় + ৫ মাত্রা + n + flag।"""
    rows = []
    for s in scores:
        try:
            total = float(s["total_score"])
            weight = float(s.get("difficulty_weight") or 1.0)
        except (KeyError, TypeError, ValueError):
            continue
        if weight <= 0:
            continue
        rows.append((s, total, weight))
    n = len(rows)
    if n == 0:
        return {"n": 0, "weighted_avg": None, "simple_avg": None,
                "dimensions": {d: None for d in DIMENSIONS},
                "dimension_points": {d: None for d in DIMENSIONS},
                "red_line_count": 0, "low_sample": True}
    wsum = sum(w for _s, _t, w in rows)
    dims, points = {}, {}
    for d in DIMENSIONS:
        vals = [(float(s[d]), w) for s, _t, w in rows
                if isinstance(s.get(d), (int, float))
                and not isinstance(s.get(d), bool)]
        if vals:
            avg = sum(v * w for v, w in vals) / sum(w for _v, w in vals)
            dims[d] = round(avg, 3)
            points[d] = round(_DIM_WEIGHT[d] * avg / 5, 3)
        else:
            dims[d] = None
            points[d] = None
    return {
        "n": n,
        "weighted_avg": round(
            sum(t * w for _s, t, w in rows) / wsum, 3),
        "simple_avg": round(sum(t for _s, t, _w in rows) / n, 3),
        "dimensions": dims,
        "dimension_points": points,
        "red_line_count": sum(1 for s, _t, _w in rows
                              if s.get("red_line")),
        "low_sample": n < LOW_SAMPLE_N,
    }


def _finalize(slot):
    completed = slot["completed"]
    history = slot["_history_tasks"]
    return {
        "name": slot["name"],
        "completed": completed,
        "running": slot["running"],
        "running_only": slot["running_only"],
        "verification": slot["verification"],
        "open": slot["open"],
        "duration": _duration_stats(slot["_duration"]),
        "cycle": _duration_stats(slot["_cycle"]),
        "evidence_rate": (round(slot["_evidence"] / completed, 4)
                          if completed else None),
        "evidence_count": slot["_evidence"],
        "stale": slot["stale"],
        # Rework: status history থাকা completed-এর মধ্যে ফেরত-যাওয়া
        # হার; history data না থাকলে None (০ বানানো নয়)।
        "rework_rate": (round(slot["_rework_tasks"] / history, 4)
                        if history else None),
        "rework_tasks": slot["_rework_tasks"],
        "rework_events": slot["_rework_events"],
        "rework_basis_n": history,
        "score": _score_summary(slot["_scores"]),
    }


def compute_kpi(tasks, scores, period="week", now=None):
    """Task + score list → KPI payload (JSON-serializable)।

    সংজ্ঞা (সৎ label payload-এর definitions-এও যায়):
    - completed: status সম্পন্ন ও completed_at period-এ
      (completed_at না থাকলে updated_at fallback, count আলাদা)।
    - running/open/stale: বর্তমান snapshot (period নয়) — চলছে/
      verification, stale = 30m+ update নেই (stale guard threshold)।
    - duration: created_at → completed; cycle: started_at →
      completed (started না থাকলে cycle-এ ঢোকে না, ভরাট নয়)।
    - score: created_at (score মুহূর্ত) period-এ।
    - scored/unscored: period-এর completed-এর মধ্যে task_key মিলিয়ে
      score আছে/নেই; period-এর মোট score আলাদা field-এ (ledger
      assignment-এর score board task-এর সঙ্গে না মিললেও হারায় না)।
    """
    if period not in PERIODS:
        raise ValueError(f"period ঠিক নয়: {period!r}")
    now_dt = parse_time(now) or datetime.datetime.now(
        datetime.timezone.utc)
    start, end = period_bounds(period, now_dt)
    task_rows = [t for t in (tasks or []) if isinstance(t, dict)]
    score_rows = [s for s in (scores or []) if isinstance(s, dict)]

    quality = {"completed_without_completed_at": 0,
               "negative_duration_excluded": 0,
               "future_dated_excluded": 0,
               "unknown_team_tasks": 0, "unknown_agent_tasks": 0}

    period_scores = [s for s in score_rows
                     if _in_period(parse_time(s.get("created_at")),
                                   start, end)]
    scored_keys = {(s.get("tenant_id"), s.get("task_key"))
                   for s in score_rows}

    teams, agents = {}, {}
    completed_total = scored_completed = 0

    def slot_for(store, name):
        return store.setdefault(name, _new_slot(name))

    for task in task_rows:
        team, agent = _team_of(task), _agent_of(task)
        if team is None:
            quality["unknown_team_tasks"] += 1
        if agent is None:
            quality["unknown_agent_tasks"] += 1
        slots = []
        if team:
            slots.append(slot_for(teams, team))
        if agent:
            slots.append(slot_for(agents, agent))
        status = task.get("status")
        updated = parse_time(task.get("updated_at"))
        if status != DONE:
            for slot in slots:
                slot["open"] += 1
                # Headline সংজ্ঞা হুবহু (Alex 04:32): running =
                # চলছে non-recurring, verification আলাদা;
                # "running" মোট = দুটোর যোগ (active), label-এ
                # স্পষ্ট — একা "running" বলে চালানো নয়।
                if status in RUNNING_STATUSES and \
                        not task.get("is_recurring"):
                    slot["running"] += 1
                    if status == "চলছে":
                        slot["running_only"] += 1
                    else:
                        slot["verification"] += 1
                    if updated and (now_dt - updated).total_seconds() \
                            > STALE_MINUTES * 60:
                        slot["stale"] += 1
            continue
        finished = parse_time(task.get("completed_at"))
        if finished is None:
            quality["completed_without_completed_at"] += 1
            finished = updated
        if finished is not None and finished > end:
            quality["future_dated_excluded"] += 1
            continue
        if not _in_period(finished, start, end):
            continue
        completed_total += 1
        if (task.get("tenant_id"), task.get("task_key")) in scored_keys:
            scored_completed += 1
        created = parse_time(task.get("created_at"))
        started = parse_time(task.get("started_at"))
        evidence = bool(str(task.get("evidence_link") or "").strip())
        rework_events = task.get("rework_events")
        has_history = isinstance(task.get("status_events"), int) \
            and not isinstance(task.get("status_events"), bool) \
            and task["status_events"] > 0
        for slot in slots:
            slot["completed"] += 1
            if evidence:
                slot["_evidence"] += 1
            if created and finished:
                dur = (finished - created).total_seconds()
                if dur < 0:
                    quality["negative_duration_excluded"] += 1
                else:
                    slot["_duration"].append(dur)
            if started and finished:
                dur = (finished - started).total_seconds()
                if dur < 0:
                    quality["negative_duration_excluded"] += 1
                else:
                    slot["_cycle"].append(dur)
            if has_history:
                slot["_history_tasks"] += 1
                if isinstance(rework_events, int) \
                        and not isinstance(rework_events, bool) \
                        and rework_events > 0:
                    slot["_rework_tasks"] += 1
                    slot["_rework_events"] += rework_events

    # Score team/agent slot-এ (score-only team-ও সারি পায়)।
    for s in period_scores:
        team = str(s.get("team") or "").strip() or None
        agent = str(s.get("agent") or "").strip() or None
        if team:
            slot_for(teams, team)["_scores"].append(s)
        if agent:
            slot_for(agents, agent)["_scores"].append(s)

    team_rows = sorted((_finalize(s) for s in teams.values()),
                       key=lambda r: (-r["completed"], r["name"]))
    agent_rows = sorted((_finalize(s) for s in agents.values()),
                        key=lambda r: (-r["completed"], r["name"]))

    def top_work(rows, most=True):
        active = [r for r in rows if r["completed"] > 0 or r["open"] > 0]
        if not active:
            return None
        target = (max if most else min)(
            r["completed"] for r in active)
        winners = [r["name"] for r in active
                   if r["completed"] == target]
        return {"names": winners, "completed": target,
                "tie": len(winners) > 1}

    def top_score(rows, key):
        cands = []
        for r in rows:
            sc = r["score"]
            value = sc["weighted_avg"] if key == "weighted_avg" \
                else sc["dimensions"]["quality"]
            if value is not None:
                cands.append((value, r))
        if not cands:
            return None
        best = max(v for v, _r in cands)
        winners = [r for v, r in cands if v == best]
        return {"names": [r["name"] for r in winners], "value": best,
                "n": {r["name"]: r["score"]["n"] for r in winners},
                "low_sample": any(r["score"]["low_sample"]
                                  for r in winners),
                "tie": len(winners) > 1}

    return {
        "period": period,
        "timezone": "Asia/Dhaka",
        "generated_at": now_dt.isoformat(),
        "period_start": start.isoformat() if start else None,
        "period_end": end.isoformat(),
        "totals": {
            "completed": completed_total,
            "running": sum(r["running"] for r in team_rows),
            "running_only": sum(r["running_only"]
                                for r in team_rows),
            "verification": sum(r["verification"]
                                for r in team_rows),
            "open": sum(r["open"] for r in team_rows),
            "stale": sum(r["stale"] for r in team_rows),
            "scored_in_period": len(period_scores),
            "scored_completed": scored_completed,
            "unscored_completed": completed_total - scored_completed,
            "score": _score_summary(period_scores),
        },
        "top": {
            "most_work": top_work(team_rows, most=True),
            "least_work": top_work(team_rows, most=False),
            "best_score": top_score(team_rows, "weighted_avg"),
            "best_quality": top_score(team_rows, "quality"),
        },
        "teams": team_rows,
        "agents": agent_rows,
        "data_quality": quality,
        "definitions": {
            "completed": "status সম্পন্ন, completed_at period-এর ভেতরে "
                         "(Asia/Dhaka)",
            "running": "active snapshot: চলছে (running_only) + "
                       "verification, দুটোই non-recurring — "
                       "headline সংজ্ঞা হুবহু (period-বাঁধা নয়)",
            "duration": "created_at → completed_at",
            "cycle": "started_at → completed_at (started_at না থাকলে "
                     "বাদ, ভরাট নয়)",
            "stale": f"running কাজে {STALE_MINUTES} মিনিটের বেশি "
                     "update নেই (বর্তমান snapshot)",
            "rework": "verification/সম্পন্ন থেকে চলছে/পাওয়া-তে ফেরত "
                      "status event; history থাকা completed-ই "
                      "denominator, না থাকলে null",
            "score": "difficulty-weighted গড়; n<5 low_sample, "
                     "ranking দাবি নয় (rubric v1)",
            "least_work": "সক্রিয় team-দের (completed বা open কাজ "
                          "আছে) মধ্যে সবচেয়ে কম completed",
        },
    }
