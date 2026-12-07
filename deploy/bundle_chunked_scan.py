#!/usr/bin/env python3
"""Chunked credential-pattern scan — deploy gate (Alex proceed 2026-12-06).

REA audit-release-exposure-এর 256KB/file cap-এর ফাঁক বন্ধ করতে তৈরি
chunked scanner-এর স্থায়ী সংস্করণ। Findings শুধু class+file+line —
কোনো credential/token/key-এর মান কখনো print/log হয় না।

ব্যবহার:
  bundle_chunked_scan.py <file...>     # exit 0 clean, 1 finding, 2 error
  bundle_chunked_scan.py --self-test   # synthetic positive control

Gate নিয়ম: pattern finding অথবা placeholder-নয় generic credential
assignment থাকলেই exit 1 (deploy block)। Binary file skip নয় —
text হিসেবে decode-replace করে পুরো coverage scan হয়।
"""
import hashlib, json, math, os, re, sys, tempfile
from collections import Counter

CHUNK = 65536
OVERLAP = 4096

PATTERNS = [
    ("private_key_block", re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----")),
    ("aws_access_key_id", re.compile(r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b")),
    ("github_token", re.compile(r"\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b")),
    ("slack_token", re.compile(r"\bxox[baprs]-[A-Za-z0-9-]{10,}\b")),
    ("google_api_key", re.compile(r"\bAIza[0-9A-Za-z_-]{35}\b")),
    ("jwt_token", re.compile(r"\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b")),
    ("url_with_password", re.compile(r"https?://[^/\s:'\"]+:[^@\s/'\"]{4,}@")),
    ("bearer_literal", re.compile(r"Authorization['\"]?\s*[:=]\s*['\"]Bearer\s+[A-Za-z0-9._-]{16,}")),
    ("source_map_url", re.compile(r"sourceMappingURL\s*=")),
]
GENERIC = re.compile(
    r"(?i)\b(api[_-]?key|apikey|client[_-]?secret|secret|password|passwd|access[_-]?token|auth[_-]?token)\b"
    r"\s*[:=]\s*(['\"])((?:(?!\2).){8,200})\2")
PLACEHOLDER = re.compile(r"(?i)example|placeholder|your[_-]|xxx+|changeme|dummy|sample|test|demo|redacted|\$\{|process\.env|import\.meta|window\.|localStorage|sessionStorage|getItem|undefined|null|true|false")


def entropy(s):
    if not s:
        return 0.0
    c = Counter(s)
    n = len(s)
    return -sum((v / n) * math.log2(v / n) for v in c.values())


def scan_file(path):
    data = open(path, "rb").read()
    text = data.decode("utf-8", "replace")
    name = os.path.basename(path)
    findings, generic = [], []
    seen = set()
    scanned = 0
    chunks = 0
    pos = 0
    # line হিসাব: prefix newline count cache (বড় file-এ O(n^2) এড়াতে)
    newline_at = [m.start() for m in re.finditer("\n", text)]

    def line_of(char_pos):
        import bisect
        return bisect.bisect_left(newline_at, char_pos) + 1

    while pos < len(text):
        end = min(len(text), pos + CHUNK)
        chunk = text[pos:end]
        scanned = max(scanned, end)
        chunks += 1
        for cls, rx in PATTERNS:
            for m in rx.finditer(chunk):
                abspos = pos + m.start()
                key = (cls, abspos)
                if key in seen:
                    continue
                seen.add(key)
                findings.append({"file": name, "class": cls, "line": line_of(abspos)})
        for m in GENERIC.finditer(chunk):
            abspos = pos + m.start()
            key = ("generic", abspos)
            if key in seen:
                continue
            seen.add(key)
            val = m.group(3)
            generic.append({
                "file": name, "class": "generic_credential_assignment",
                "keyword_class": re.sub(r"[^a-z]", "", m.group(1).lower()),
                "line": line_of(abspos),
                "value_len": len(val),
                "entropy_bucket": "high" if entropy(val) >= 4.0 else ("mid" if entropy(val) >= 3.0 else "low"),
                "placeholder_like": bool(PLACEHOLDER.search(val)),
            })
        if end == len(text):
            break
        pos = end - OVERLAP
    if not text:
        chunks = 0
    info = {"file": name, "bytes": len(data), "chars": len(text),
            "sha256_prefix": hashlib.sha256(data).hexdigest()[:12],
            "chunks": chunks, "coverage_chars": scanned,
            "coverage_pct": round(100.0 * scanned / max(1, len(text)), 2),
            "skipped_bytes": 0}
    return info, findings, generic


def run(paths):
    out = {"files": [], "findings": [], "generic_candidates": []}
    for p in paths:
        info, findings, generic = scan_file(p)
        out["files"].append(info)
        out["findings"].extend(findings)
        out["generic_candidates"].extend(generic)
    blocking_generic = [g for g in out["generic_candidates"] if not g["placeholder_like"]]
    out["blocking"] = len(out["findings"]) + len(blocking_generic)
    out["verdict"] = "BLOCK" if out["blocking"] else "CLEAN"
    return out


def self_test():
    fake = "\n".join([
        "x" * 300000,  # REA 256KB cap-এর পরে pattern
        "const a = 'AKIA" + "A" * 16 + "';",
        "const b = 'ghp_" + "B" * 36 + "';",
        "api_key = 'synthetic-value-1234567890'",
        "password = 'example-placeholder-value'",
        "//# sourceMappingURL=app.js.map",
    ])
    with tempfile.TemporaryDirectory() as td:
        p = os.path.join(td, "synthetic.js")
        open(p, "w").write(fake)
        out = run([p])
        clean = os.path.join(td, "clean.js")
        open(clean, "w").write("const x = 1;\n" * 1000)
        out_clean = run([clean])
    classes = sorted({f["class"] for f in out["findings"]})
    print("synthetic pattern classes:", classes)
    print("synthetic generic:", len(out["generic_candidates"]),
          "placeholder:", [g["placeholder_like"] for g in out["generic_candidates"]])
    print("synthetic verdict:", out["verdict"], "| clean verdict:", out_clean["verdict"])
    assert "aws_access_key_id" in classes and "github_token" in classes and "source_map_url" in classes
    assert out["verdict"] == "BLOCK" and out_clean["verdict"] == "CLEAN"
    print("SELFTEST PASS")
    return 0


def main(argv):
    if argv == ["--self-test"]:
        return self_test()
    if not argv:
        print("usage: bundle_chunked_scan.py <file...> | --self-test", file=sys.stderr)
        return 2
    for p in argv:
        if not os.path.isfile(p):
            print(f"ERROR: file নেই {p}", file=sys.stderr)
            return 2
    out = run(argv)
    print(json.dumps(out, indent=1))
    if out["verdict"] == "BLOCK":
        print(f"SCAN BLOCK: {out['blocking']} blocking finding (class+file+line উপরে, মান নেই)",
              file=sys.stderr)
        return 1
    print("SCAN CLEAN: credential-pattern finding ০, coverage 100%", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
