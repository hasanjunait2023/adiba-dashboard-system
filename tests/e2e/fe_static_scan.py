# Frontend static mismatch scan (perf plan §12). চালানো: python3 -I tests/e2e/fe_static_scan.py api
# ফল heuristic — প্রতিটা hit হাতে যাচাই করতে হবে (false positive থাকে)।
import re, sys, collections, glob, os
api = sys.argv[1]
js = "".join(open(os.path.join(api,f),encoding="utf8").read() for f in ["dashboard.js","chunk-learning-data.js","chunk-mentor-discovery-data.js","chunk-task-flow.js","voice-call.js","presence-anim.js","office.js","loading-polish.js"])
css = "".join(open(os.path.join(api,f),encoding="utf8").read() for f in ["dashboard.css","voice-call.css","presence-anim.css"])
html = open(os.path.join(api,"dashboard.html"),encoding="utf8").read()
css_nc = re.sub(r"/\*.*?\*/","",css,flags=re.S)
# classes defined in css
defined = set(re.findall(r"\.(-?[_a-zA-Z][\w-]*)", re.sub(r"\{[^{}]*\}","{}",css_nc)))
defined |= set(re.findall(r"\.(-?[_a-zA-Z][\w-]*)", html))
# classes used in js class="..." static tokens
used = collections.Counter()
for m in re.finditer(r'class(?:Name)?\s*=\s*\\?"([^"]*)"', js):
    for tok in re.split(r"\s+", re.sub(r"\$\{[^}]*\}"," ",m.group(1))):
        if re.fullmatch(r"-?[_a-zA-Z][\w-]*", tok): used[tok]+=1
for m in re.finditer(r'classList\.(?:add|toggle|remove)\(\s*"([\w-]+)"', js): used[m.group(1)]+=1
undef = sorted(c for c in used if c not in defined)
print("CLASSES used-in-JS:",len(used),"defined-in-CSS:",len(defined),"used-but-undefined:",len(undef))
print("  sample:", " ".join(undef[:60]))
unused = sorted(c for c in defined if c not in used and c not in js)
print("CSS classes never referenced in JS/HTML:",len(unused)); print("  sample:"," ".join(unused[:50]))
# custom properties
vdef=set(re.findall(r"(--[\w-]+)\s*:",css_nc)) | set(re.findall(r'["\'`](--[\w-]+)["\'`]',js)) | set(re.findall(r"(--[\w-]+):",js))
vuse=collections.Counter(re.findall(r"var\((--[\w-]+)\s*[,)]",css_nc+js))
nof=[v for v in vuse if v not in vdef]
print("CSS vars used:",len(vuse),"undefined (no fallback check):",len(nof),nof[:40])
# hardcoded colors
hexes=re.findall(r"#[0-9a-fA-F]{3,8}\b",css_nc); rgba=re.findall(r"rgba?\([^)]*\)",css_nc)
print("hardcoded hex colors:",len(hexes),"distinct",len(set(h.lower() for h in hexes)),"| rgba():",len(rgba),"distinct",len(set(rgba)))
print("var() uses in CSS:",len(re.findall(r"var\(--",css_nc)))
# breakpoints
bps=collections.Counter(re.findall(r"@media[^{]*?(max|min)-width\s*:\s*(\d+)px",css_nc))
print("media breakpoints distinct:",len(bps)); print("  ",sorted(((int(b),k,n) for (k,b),n in bps.items())))
# z-index
z=collections.Counter(re.findall(r"z-index\s*:\s*(-?\d+)",css_nc)); print("z-index distinct:",len(z),sorted(z.items(),key=lambda x:int(x[0])))
fs=collections.Counter(re.findall(r"font-size\s*:\s*([^;}\n]+)",css_nc)); print("font-size distinct values:",len(fs))
print("!important:",css_nc.count("!important"))
# duplicate selectors
sels=collections.Counter(s.strip() for s in re.findall(r"([^{}@;]+)\{",css_nc) if not s.strip().startswith(("from","to")) and "%" not in s)
dups=[(s,n) for s,n in sels.items() if n>=4]
print("selectors defined >=4 times (override chains):",len(dups)); print("  ",sorted(dups,key=lambda x:-x[1])[:15])
# data attributes emitted vs handled
emitted=set(re.findall(r'\b(data-[a-z][\w-]*)=',js))
handled=set("data-"+re.sub(r"([A-Z])",lambda m:"-"+m.group(1).lower(),d) for d in re.findall(r"dataset\.([a-zA-Z]+)",js))
handled|=set(re.findall(r'\[(data-[a-z][\w-]*)',js+css_nc)) | set(re.findall(r'(?:closest|getAttribute|hasAttribute|querySelector(?:All)?)\(\s*["\'`][^"\'`]*?(data-[a-z][\w-]*)',js))
dead=sorted(emitted-handled)
print("data-* attrs emitted:",len(emitted),"never read/handled/styled:",len(dead)); print("  ",dead[:50])
# inline style in templates
print("inline style= in JS templates:",len(re.findall(r'style="',js)))
# images without alt / buttons without type
print("<img without alt:",len([m for m in re.findall(r"<img\b[^>]*>",js) if "alt=" not in m]))
print("<button without type:",len([m for m in re.findall(r"<button\b[^>]*>",js) if "type=" not in m]))
# duplicate static ids
ids=collections.Counter(re.findall(r'\bid="([\w-]+)"',js)); print("static ids emitted >1 places:",[(i,n) for i,n in ids.items() if n>1][:20])
