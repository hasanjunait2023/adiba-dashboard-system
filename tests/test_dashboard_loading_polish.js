/* Loading polish contract (2026-12-06, board loading-polish-20261206) */
const fs = require("fs"), assert = require("assert");
const api = __dirname + "/../api/";
const html = fs.readFileSync(api + "dashboard.html", "utf8");
const js = fs.readFileSync(api + "loading-polish.js", "utf8");
const app = fs.readFileSync(api + "app.py", "utf8");
const sw = fs.readFileSync(api + "sw.js", "utf8");
const deploy = fs.readFileSync(__dirname + "/../deploy/deploy_dashboard.sh", "utf8");

// Inline critical CSS: skeleton paint dashboard.css-এর আগেই
assert(html.indexOf("<style>") < html.indexOf("/dashboard.css"), "critical before css");
assert(html.includes("#app .boot{display:grid"), "shell-shaped skeleton");
assert(html.includes("clamp(180px,var(--side-w,232px),360px)"), "sidebar width matches shell");
assert(html.includes("scrollbar-gutter:stable"), "CLS scrollbar guard");
assert(html.includes("@keyframes lp-shimmer"), "shimmer");
assert(html.includes("prefers-reduced-motion"), "reduced motion");
assert(html.includes("boot-side") && html.includes("boot-main"), "skeleton structure");
// Entrance: transform/opacity only, stagger cap
assert(html.includes("@keyframes lp-rise"), "rise keyframes");
assert(!/lp-rise\{[^}]*width|lp-rise\{[^}]*height/.test(html), "no layout animation");
assert(html.indexOf('src="/loading-polish.js"') < html.indexOf('src="/dashboard.js"'), "polish before dashboard");
// JS: first paint only, CLS measure, bfcache, safety disconnect
assert(js.includes("MutationObserver"), "observer");
assert(js.includes("layout-shift"), "CLS observer");
assert(js.includes("pageshow"), "bfcache guard");
assert(js.includes("15000"), "observer safety timeout");
assert(js.includes("Math.min(items.length, 12)"), "stagger cap");
assert(!js.includes("fetch("), "no network in polish");
// Wiring: route + versioned + deploy + SW precache
assert(app.includes('"/loading-polish.js"'), "app route");
assert(app.includes('"loading-polish.js")'), "versioned asset");
assert(deploy.includes("loading-polish.js"), "deploy list");
assert(sw.includes("/loading-polish.js"), "sw precache");
assert(sw.includes("adiba-shell-v9"), "sw cache bump");
// Boot watchdog regression guard (checker condition 3, 2026-12-07):
// 8s-এও .boot থাকলে সৎ বার্তা + Reload; content এলে entered guard-এ no-op
assert(/Boot watchdog[\s\S]*?\},\s*8000\);/.test(js), "watchdog 8s timeout");
assert(js.includes('if (!boot || window.__lp.entered) return;'), "watchdog entered guard");
assert(js.includes('boot.querySelector(".boot-note")'), "watchdog boot-note selector");
assert(js.includes('boot.querySelector(".boot-retry")'), "watchdog duplicate retry guard");
assert(js.includes('btn.className = "boot-retry"'), "boot-retry button class");
assert(js.includes('"Reload dashboard"'), "boot-retry label");
assert(js.includes("location.reload()"), "boot-retry reload action");
assert(js.includes("Still loading"), "watchdog honest slow message");
// Loading patch item 1+2 regression guard (2026-12-06 proposal,
// checker condition 2): 12s AbortController timeout r.json()
// body-read পর্যন্ত (headers নয়), double stringify বাদ।
const dash = fs.readFileSync(api + "dashboard.js", "utf8");
const ldStart = dash.indexOf("async function loadDataInner(") /* FEBE1505: signature-এ force arg যোগ হয়েছে */;
const ldEnd = dash.indexOf("function refreshPageLoader()");
assert(ldStart > 0 && ldEnd > ldStart, "loadDataInner block নেই");
const ld = dash.slice(ldStart, ldEnd);
assert(ld.includes("new AbortController()"), "AbortController নেই");
assert(ld.includes("setTimeout(()=>ctl.abort(),12000)"),
  "12s abort timeout নেই");
assert(ld.includes("fetchOpts.signal=ctl.signal"),
  "fetch-এ signal বাঁধা নেই");
assert(ld.indexOf("next=await r.json();") > 0 &&
  ld.indexOf("next=await r.json();") <
    ld.indexOf("}finally{ if(kill) clearTimeout(kill); }"),
  "clearTimeout r.json() body-read-এর পরে নয়");
assert(ld.indexOf("const sigNext=payloadSignature") > 0 &&
  ld.indexOf("const sigNext=payloadSignature") <
    ld.indexOf("let rawNext=null;"),
  "rawNext signature/unchanged-এর আগে বানানো হচ্ছে");
assert.strictEqual((ld.match(/JSON\.stringify\(next\)/g) || []).length,
  1, "loadDataInner-এ JSON.stringify(next) একবার নয়");
console.log("LOADING_POLISH_TEST_OK");
