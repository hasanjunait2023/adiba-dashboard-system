#!/usr/bin/env python3
"""Brain graph parser — Obsidian second-brain vault -> graph payload.

Alex নির্দেশ 2026-12-05 ~14:20 +06: dashboard Brain page-এ vault-এর
live interactive graph। Planning:
teams/knowledge-documentation/DASHBOARD-BRAIN-PAGE-PLANNING-2026-12-05.md
A-to-Z ধাপ ৬ (2026-12-05): tenant-scope brain + brain:write-inbox।

Vault গঠন (ধাপ ৬):
- Adiba tenant-এর বিদ্যমান folder অক্ষত: root-এর 00-09 folder-ই
  Adiba-র second brain (legacy), সঙ্গে tenants/adiba/।
- tenants/<slug>/ — প্রতি tenant/agent-এর নিজের second brain।
- shared/ — শুধু Alex-অনুমোদিত note; brain:read থাকলে সব tenant দেখে।

দৃশ্যমানতা (hard, cross-match নয়):
- Owner (Alex cookie session): সব, শুধু personal/decision বাদ।
- Agent token tenant=adiba: legacy root + tenants/adiba/ + shared/;
  অন্য tenant-এর folder নয়।
- Agent token অন্য tenant: শুধু tenants/<slug>/ + shared/।
- সবসময় বাদ (সবার জন্য): যেকোনো স্তরে 01-Alex/ (personal),
  06-Decisions/, .obsidian/, .git/, non-Markdown, secret-ধাঁচের
  filename/content।
- অদৃশ্য note-এর দিকে wikilink গেলে edge/ghost দুটোই বাদ, excerpt-
  থেকেও নাম মুছে যায় — অন্য tenant/personal/decision note-এর নাম
  কোনো পথেই ফাঁস নয়। Excluded count-এও অন্য tenant-এর সংখ্যা নয়।

Sync পথ: PC/VM/MCP -> hub bare repo (new VPS
/home/adiba/git/second-brain-vault.git) -> post-receive hook ->
/opt/adiba-backend/brain-vault.git read-only mirror। Graph শুধু
mirror-এর HEAD পড়ে (git CLI, কোনো write নয়, কোনো credential নয়)।
Dashboard service adiba_api user-এ ProtectHome=yes নিয়ে চলে বলে
/home/adiba পড়তে পারে না — mirror /opt-এর নিচে থাকায় sandbox অক্ষত।

Write-inbox (brain:write-inbox scope): API সরাসরি vault-এ লেখে না।
Note যায় staging-এ: BRAIN_INBOX_DIR/<tenant>/inbox/<filename>
(default /opt/adiba-backend/brain-inbox, systemd ReadWritePaths)।
Ops sync (backend/deploy/brain_inbox_sync.sh, adiba user) সেখান থেকে
vault working copy-র tenants/<slug>/inbox/-এ নিয়ে commit+push করে,
তখন mirror হয়ে graph-এ আসে। Tenant principal থেকে আসে, body থেকে
কখনো নয় — অন্য tenant-এর inbox-এ লেখা গঠনগতভাবেই অসম্ভব।
Filename plain .md, traversal/overwrite/secret-content বন্ধ।

Cap: সর্বোচ্চ 500 note, note প্রতি 256 KB। Excerpt plain text;
frontend সবসময় escape করে — raw HTML নয়।
"""

import datetime
import os
import re
import subprocess
import threading

BRAIN_GIT_DIR = os.environ.get(
    "BRAIN_VAULT_GIT", "/opt/adiba-backend/brain-vault.git")
BRAIN_INBOX_DIR = os.environ.get(
    "BRAIN_INBOX_DIR", "/opt/adiba-backend/brain-inbox")

HOME_TENANT = "adiba"  # legacy root folder যার tenant
# যেকোনো স্তরে এই folder নাম থাকলেই বাদ (personal/decision সবসময়)।
ALWAYS_EXCLUDED_PARTS = frozenset({"01-Alex", "06-Decisions",
                                   ".obsidian", ".git"})
TENANT_SLUG_RE = re.compile(r"^[a-z][a-z0-9-]{1,40}$")
INBOX_FILENAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 _\-]{0,118}\.md$")
SECRET_FILENAME = re.compile(
    r"(token|secret|password|passwd|credential|private[-_ ]?key|\.env)",
    re.IGNORECASE)
SECRET_CONTENT = re.compile(
    r"(-----BEGIN [A-Z ]*PRIVATE KEY-----"
    r"|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}"
    r"|sk-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}"
    r"|password\s*[:=]\s*\S{4,}"
    r"|bearer\s+[A-Za-z0-9._-]{24,})",
    re.IGNORECASE)
WIKILINK = re.compile(r"!?\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]")
MAX_NOTES = 500
MAX_NOTE_BYTES = 256 * 1024

_cache = {"commit": None, "payloads": {}}
_cache_lock = threading.Lock()


def visible_roots(tenant, owner=False):
    """Principal-এর দৃশ্যমান root তালিকা (report/UI-র জন্য)।"""
    if owner:
        return ["*"]
    if tenant == HOME_TENANT:
        return ["(legacy root)", "tenants/adiba/", "shared/"]
    return [f"tenants/{tenant}/", "shared/"]


def path_visible(path, tenant, owner=False):
    """Vault-relative path এই principal-এর কাছে দৃশ্যমান কি না।

    tenant অবৈধ হলে fail-closed (কিছুই নয়, shared-ও নয়)।
    """
    parts = path.split("/")
    if any(part in ("..", ".", "") for part in parts):
        return False
    if any(part in ALWAYS_EXCLUDED_PARTS for part in parts):
        return False
    if owner:
        return True
    if not tenant or not TENANT_SLUG_RE.match(tenant):
        return False
    if parts[0] == "shared":
        return len(parts) > 1
    if parts[0] == "tenants":
        return len(parts) > 2 and parts[1] == tenant
    # Legacy root (00-09, root note) শুধু Adiba tenant-এর।
    return tenant == HOME_TENANT


def _git(*args):
    """Mirror repo-তে read-only git; ব্যর্থ হলে None।"""
    env = dict(os.environ)
    env.update({"GIT_CONFIG_NOSYSTEM": "1", "HOME": "/nonexistent",
                "GIT_TERMINAL_PROMPT": "0"})
    try:
        out = subprocess.run(
            ["git", "--git-dir", BRAIN_GIT_DIR, *args],
            capture_output=True, timeout=10, env=env)
    except (OSError, subprocess.TimeoutExpired):
        return None
    if out.returncode != 0:
        return None
    return out.stdout


def _head():
    raw = _git("rev-parse", "HEAD")
    if raw is None:
        return None, None
    commit = raw.decode("ascii", "replace").strip()
    raw_time = _git("log", "-1", "--format=%cI", "HEAD")
    commit_time = (raw_time.decode("utf-8", "replace").strip()
                   if raw_time else None)
    return commit, commit_time


def _parse_frontmatter(text):
    meta, body = {}, text
    if text.startswith("---\n"):
        end = text.find("\n---", 4)
        if end != -1:
            for line in text[4:end].splitlines():
                m = re.match(r"^([A-Za-z_-]+):\s*(.*)$", line)
                if m:
                    meta[m.group(1).lower()] = m.group(2).strip()
            body = text[end + 4:].lstrip("\n")
    return meta, body


def _tags(meta):
    raw = meta.get("tags", "")
    raw = raw.strip("[]")
    return [t.strip().strip("\"'") for t in raw.split(",") if t.strip()]


def _excerpt(body, hidden_basenames=frozenset(), limit=240):
    lines = []
    for line in body.splitlines():
        line = line.strip()
        if not line or line.startswith((">", "|", "```")):
            continue
        line = re.sub(r"^#+\s*", "", line)
        line = re.sub(r"^\s*[-*]\s+", "", line)
        # অদৃশ্য note-এর wikilink excerpt-এ নামসহ আসবে না।
        line = WIKILINK.sub(
            lambda m: "" if m.group(1).strip().rsplit("/", 1)[-1]
            .lower() in hidden_basenames else m.group(1), line)
        line = re.sub(r"[*_`]", "", line)
        line = re.sub(r"\s{2,}", " ", line).strip()
        if line:
            lines.append(line)
        if sum(len(x) for x in lines) > limit:
            break
    text = " ".join(lines)
    return text[:limit].rstrip() + ("…" if len(text) > limit else "")


def _section(path):
    parts = path.split("/")
    if parts[0] == "tenants" and len(parts) > 2:
        return f"tenants/{parts[1]}"
    return parts[0] if len(parts) > 1 else "Root"


def _is_moc(path, meta):
    name = path.rsplit("/", 1)[-1][:-3]
    return name.endswith("MOC") or "moc" in _tags(meta)


def build_graph(tenant=None, owner=False):
    """(payload, error) — mirror না থাকলে (None, কারণ)।

    Default fail-closed: tenant না দিলে কিছুই দেখা যাবে না।
    Owner view চাইলে owner=True স্পষ্ট লাগবে; app.py principal
    থেকে tenant/owner পাঠায়।
    """
    commit, commit_time = _head()
    if commit is None:
        return None, "brain vault mirror unavailable"
    cache_key = (commit, tenant, bool(owner))
    with _cache_lock:
        if cache_key in _cache["payloads"]:
            return _cache["payloads"][cache_key], None

    raw = _git("ls-tree", "-r", "-z", "HEAD")
    if raw is None:
        return None, "brain vault mirror unavailable"
    entries = []
    for item in raw.split(b"\0"):
        if not item:
            continue
        meta_part, _, path_b = item.partition(b"\t")
        fields = meta_part.split()
        if len(fields) != 3 or fields[1] != b"blob":
            continue
        entries.append((path_b.decode("utf-8", "replace"),
                        fields[2].decode("ascii", "replace")))

    md_entries = [(p, oid) for p, oid in entries
                  if p.lower().endswith(".md")]
    # অদৃশ্য সব note-এর basename — link/ghost/excerpt-এ নাম ফাঁস বন্ধ।
    # Count-এ অন্য tenant-এর সংখ্যা যাবে না: folder count শুধু
    # personal/decision বাদের, তাও শুধু owner/Adiba-legacy view-তে।
    hidden_basenames = set()
    excluded = {"folder": 0, "secret": 0, "oversize": 0, "links": 0}
    for path, _oid in md_entries:
        if not path_visible(path, tenant, owner):
            hidden_basenames.add(path.rsplit("/", 1)[-1][:-3].lower())
            if (owner or tenant == HOME_TENANT) and any(
                    part in ALWAYS_EXCLUDED_PARTS
                    for part in path.split("/")):
                excluded["folder"] += 1

    allowed = [(p, oid) for p, oid in md_entries
               if path_visible(p, tenant, owner)]
    notes = {}
    for path, oid in allowed[:MAX_NOTES]:
        if SECRET_FILENAME.search(path):
            excluded["secret"] += 1
            hidden_basenames.add(path.rsplit("/", 1)[-1][:-3].lower())
            continue
        blob = _git("cat-file", "-p", oid)
        if blob is None:
            continue
        if len(blob) > MAX_NOTE_BYTES:
            excluded["oversize"] += 1
            hidden_basenames.add(path.rsplit("/", 1)[-1][:-3].lower())
            continue
        text = blob.decode("utf-8", "replace")
        if SECRET_CONTENT.search(text):
            excluded["secret"] += 1
            hidden_basenames.add(path.rsplit("/", 1)[-1][:-3].lower())
            continue
        meta, body = _parse_frontmatter(text)
        title = meta.get("title", "").strip("\"'") or \
            path.rsplit("/", 1)[-1][:-3]
        notes[path] = {
            "id": path, "title": title, "section": _section(path),
            "status": meta.get("status", ""), "tags": _tags(meta),
            "updated": meta.get("updated", ""),
            "author": meta.get("author", ""),
            "excerpt": "",  # hidden set চূড়ান্ত হলে নিচে বসে
            "words": len(body.split()),
            "moc": _is_moc(path, meta),
            "ghost": False,
            "_body": body,
            "_links": [m.group(1).strip()
                       for m in WIKILINK.finditer(body)],
        }
    if len(allowed) > MAX_NOTES:
        excluded["oversize"] += len(allowed) - MAX_NOTES
        for path, _oid in allowed[MAX_NOTES:]:
            hidden_basenames.add(path.rsplit("/", 1)[-1][:-3].lower())
    # দৃশ্যমান note-এর নিজের নাম hidden নয় (একই basename অন্য
    # tenant-এ থাকলে link নিজেরটাতেই যাবে, excerpt-এ নাম থাকবে)।
    for path in notes:
        hidden_basenames.discard(path.rsplit("/", 1)[-1][:-3].lower())
    for note in notes.values():
        note["excerpt"] = _excerpt(note.pop("_body"),
                                   frozenset(hidden_basenames))

    by_basename, by_path = {}, {}
    for path in notes:
        by_basename.setdefault(
            path.rsplit("/", 1)[-1][:-3].lower(), path)
        by_path[path[:-3].lower()] = path

    edges, seen_edges = [], set()

    def add_edge(src, dst, kind):
        if src == dst or (src, dst, kind) in seen_edges:
            return
        seen_edges.add((src, dst, kind))
        edges.append({"source": src, "target": dst, "kind": kind})

    ghosts = {}
    for path, note in notes.items():
        for target in note.pop("_links"):
            key = target.lower()
            if key in by_path:
                add_edge(path, by_path[key], "wikilink")
            elif key in by_basename:
                add_edge(path, by_basename[key], "wikilink")
            elif key.rsplit("/", 1)[-1] in hidden_basenames:
                excluded["links"] += 1
            else:
                ghost_id = "ghost:" + target
                if ghost_id not in ghosts:
                    ghosts[ghost_id] = {
                        "id": ghost_id, "title": target,
                        "section": "Unresolved", "status": "",
                        "tags": [], "updated": "", "author": "",
                        "excerpt": "Unresolved wikilink — this note "
                                   "does not exist in the vault yet.",
                        "words": 0, "moc": False, "ghost": True}
                add_edge(path, ghost_id, "wikilink")

    # Structural edge: section MOC -> ওই section-এর বাকি note।
    # Wikilink sparse বলে graph অর্থবহ রাখতে; kind আলাদা, UI-তে
    # আলাদা ধাঁচে দেখায় — mentor/knowledge দাবি নয়, শুধু folder গঠন।
    moc_by_section = {}
    for path, note in notes.items():
        if note["moc"] and note["section"] != "Root":
            moc_by_section.setdefault(note["section"], path)
    for path, note in notes.items():
        moc = moc_by_section.get(note["section"])
        if moc and moc != path:
            add_edge(moc, path, "structural")

    all_nodes = list(notes.values()) + list(ghosts.values())
    degree = {n["id"]: 0 for n in all_nodes}
    for e in edges:
        degree[e["source"]] += 1
        degree[e["target"]] += 1
    for n in all_nodes:
        n["degree"] = degree[n["id"]]
    all_nodes.sort(key=lambda n: (n["section"], n["title"].lower()))

    sections = sorted({n["section"] for n in all_nodes})
    payload = {
        "commit": commit,
        "commit_short": commit[:7],
        "commit_time": commit_time,
        "generated_at": datetime.datetime.now(
            datetime.timezone.utc).isoformat(),
        "tenant_scope": "owner" if owner else tenant,
        "visible_roots": visible_roots(tenant, owner),
        "counts": {
            "notes": len(notes),
            "wikilinks": sum(1 for e in edges if e["kind"] == "wikilink"),
            "structural": sum(1 for e in edges
                              if e["kind"] == "structural"),
            "ghosts": len(ghosts),
            "excluded": excluded,
        },
        "sections": sections,
        "nodes": all_nodes,
        "edges": edges,
    }
    with _cache_lock:
        if _cache["commit"] != commit:
            _cache.update(commit=commit, payloads={})
        _cache["payloads"][cache_key] = payload
    return payload, None


def tenant_note_counts():
    """{slug: note_count} tenants/<slug>/ থেকে (owner hub-এর জন্য)।

    Mirror না থাকলে None (বানানো সংখ্যা নয়)। Commit অনুযায়ী cache —
    vault বদলালেই নতুন count, dashboard payload-এ Brain visibility
    real-time। Personal/decision/secret-ধাঁচের note গোনা হয় না।
    """
    commit, _ = _head()
    if commit is None:
        return None
    with _cache_lock:
        cached = _cache.get("tenant_counts")
        if cached and cached[0] == commit:
            return dict(cached[1])
    raw = _git("ls-tree", "-r", "-z", "--name-only", "HEAD")
    if raw is None:
        return None
    counts = {}
    for item in raw.split(b"\0"):
        if not item:
            continue
        path = item.decode("utf-8", "replace")
        parts = path.split("/")
        if len(parts) < 3 or parts[0] != "tenants":
            continue
        if not path.lower().endswith(".md"):
            continue
        if any(part in ALWAYS_EXCLUDED_PARTS for part in parts):
            continue
        if SECRET_FILENAME.search(path):
            continue
        slug = parts[1]
        if TENANT_SLUG_RE.match(slug):
            counts[slug] = counts.get(slug, 0) + 1
    with _cache_lock:
        _cache["tenant_counts"] = (commit, dict(counts))
    return counts


class InboxWriteError(ValueError):
    """Write-inbox প্রত্যাখ্যান; status HTTP code বহন করে।"""

    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def write_inbox(tenant, filename, content, inbox_dir=None):
    """নিজের tenant inbox staging-এ নতুন note; vault path ফেরত দেয়।

    Tenant principal থেকে আসে (caller-এর দায়িত্ব); এখানে slug যাচাই,
    filename plain .md (traversal অসম্ভব), overwrite নয় (O_EXCL),
    secret filename/content নয়, size cap। ব্যর্থতায় InboxWriteError।
    """
    if not tenant or not TENANT_SLUG_RE.match(tenant):
        raise InboxWriteError("tenant ঠিক নয়", 403)
    if not isinstance(filename, str) \
            or not INBOX_FILENAME_RE.match(filename) \
            or ".." in filename:
        raise InboxWriteError(
            "filename plain .md নাম হতে হবে (path নয়)")
    if SECRET_FILENAME.search(filename):
        raise InboxWriteError("filename-এ secret-ধাঁচের শব্দ নয়")
    if not isinstance(content, str) or not content.strip():
        raise InboxWriteError("content দরকার")
    data = content.encode("utf-8")
    if len(data) > MAX_NOTE_BYTES:
        raise InboxWriteError("note অনেক বড় (সর্বোচ্চ 256 KB)", 413)
    if SECRET_CONTENT.search(content):
        raise InboxWriteError("note-এ secret-ধাঁচের লেখা রাখা যাবে না")

    base = os.path.realpath(inbox_dir or BRAIN_INBOX_DIR)
    target_dir = os.path.join(base, tenant, "inbox")
    # Symlink/traversal প্রতিরোধ: চূড়ান্ত পথ staging-এর ভেতরেই।
    if os.path.commonpath([base, os.path.realpath(target_dir)]) != base:
        raise InboxWriteError("inbox path ঠিক নয়", 403)
    # 0o770 + staging root-এর setgid (group=adiba): sync user
    # staging থেকে সরাতে/পড়তে পারবে। chmod করা যাবে না — group-এর
    # সদস্য নয় বলে kernel setgid মুছে দেয়, তখন file-এর group
    # adiba_api হয়ে sync পড়তে পারে না (live pen-test-এ ধরা)।
    # Service drop-in-এ UMask=0007, যাতে mode umask-এ না কাটে।
    os.makedirs(target_dir, mode=0o770, exist_ok=True)
    target = os.path.join(target_dir, filename)
    if os.path.dirname(os.path.realpath(target)) != \
            os.path.realpath(target_dir):
        raise InboxWriteError("inbox path ঠিক নয়", 403)
    try:
        fd = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o640)
    except FileExistsError:
        raise InboxWriteError(
            "এই নামে note আগেই আছে — overwrite নয়", 409)
    except OSError:
        raise InboxWriteError("inbox-এ লেখা যায়নি", 503)
    with os.fdopen(fd, "wb") as fh:
        fh.write(data)
    return f"tenants/{tenant}/inbox/{filename}"
