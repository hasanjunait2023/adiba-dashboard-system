/* Devices page test (2026-12-06, Frontend Team; Alex correction
   00:24 +06: no trend/sparkline/history — performance first)
   node backend/tests/test_dashboard_devices.js */
"use strict";
const assert = require("assert");
const D = require("../api/dashboard.js");

const now = Date.now();
const iso = (msAgo) => new Date(now - msAgo).toISOString();
const GB = 1024 ** 3;
const metrics = [
  {device_key:"VM", label:"VM — Adiba Brain", role:"Coordination / light only",
   hostname:"vm-host", online:true, cpu_count:2, load1:1.2, load5:0.8,
   load15:0.5, cpu_pct:null, mem_total:8*GB, mem_available:1*GB,
   mem_balloon:6*GB, disk_total:50*GB, disk_free:20*GB, uptime_s:90000,
   note:"", checked_at:iso(30000)},
  {device_key:"new_vps", label:"New VPS", role:"Heavy work",
   hostname:"vps2", online:true, cpu_count:4, load1:2, load5:1.6,
   load15:1.2, cpu_pct:null, mem_total:16*GB, mem_available:12*GB,
   mem_balloon:null, disk_total:200*GB, disk_free:150*GB, uptime_s:400000,
   note:"", checked_at:iso(20000)},
  {device_key:"old_vps", label:"Old VPS", role:"Tunnel / relay",
   hostname:"vps1", online:false, cpu_count:null, load1:null, load5:null,
   load15:null, cpu_pct:null, mem_total:null, mem_available:null,
   mem_balloon:null, disk_total:null, disk_free:null, uptime_s:null,
   note:"ssh timeout", checked_at:iso(600000)},
  {device_key:"pc", label:"Local PC <script>alert(1)</script>",
   role:"Backup / vault", hostname:"PC-1", online:true, cpu_count:8,
   load1:null, load5:null, load15:null, cpu_pct:35, mem_total:32*GB,
   mem_available:20*GB, mem_balloon:null, disk_total:500*GB,
   disk_free:100*GB, uptime_s:7200, note:"", checked_at:iso(40000)},
];
const tasks = [
  {task_key:"t1", title:"Heavy <b>backtest</b> running on new vps with a very long title that must ellipsis",
   status:"চলছে", device:"new_vps", progress_pct:42, updated_at:iso(60000)},
  {task_key:"t2", title:"VM coordination task", status:"চলছে",
   device:"VM", progress_pct:10, updated_at:iso(60000)},
  {task_key:"t3", title:"Open VM task", status:"planning",
   device:"VM", progress_pct:0, updated_at:iso(60000)},
];
const payload = {device_metrics:metrics, tasks};

/* balloon math: effective 2GB, available 1GB -> 50%, not false 87% */
const vm = D.devicePcts(metrics[0]);
assert.strictEqual(vm.memEff, 2*GB, "effective RAM = total - balloon");
assert.strictEqual(vm.memPct, 50, "balloon-aware RAM %");
assert.strictEqual(vm.cpuPct, 60, "cpu from load1/cores");
assert.strictEqual(D.devicePcts(metrics[3]).cpuPct, 35, "pc cpu_pct");
assert.strictEqual(D.devicePcts({}).memPct, null, "null-safe pcts");

/* trend removed (Alex correction): no sparkline renderer, no sample
   store, no localStorage history path exported or rendered */
assert.strictEqual(D.deviceSparkline, undefined, "sparkline renderer removed");
assert.strictEqual(D.recordDeviceSamples, undefined, "sample recorder removed");
assert.strictEqual(D.deviceSamplesForTest, undefined, "sample test hook removed");
const src = require("fs").readFileSync(
  require("path").join(__dirname, "..", "api", "dashboard.js"), "utf8");
for (const gone of ["dev-spark", "deviceSparkline", "recordDeviceSamples",
    "deviceSamples", "DEVICE_SAMPLE", "adiba-device-samples",
    "samples in this browser", "Pressure trend", "Load trend",
    "Trend samples", "Collecting real samples"])
  assert(!src.includes(gone), "trend path gone from JS: " + gone);
const css = require("fs").readFileSync(
  require("path").join(__dirname, "..", "api", "dashboard.css"), "utf8");
assert(!css.includes(".dev-spark"), "spark CSS removed");
assert(!css.includes("devDraw"), "spark draw animation removed");

/* page: summary, equal cards, ellipsis hooks, honest offline, escape */
D.state.deviceDetail = null;
let html = D.pageDevices(payload);
assert(html.includes("Devices — Live Compute"), "heading");
assert(html.includes("3 / 4"), "live count honest (old_vps offline)");
assert(html.includes("Busiest now"), "summary strip");
assert(html.includes("RAM available"), "summary RAM");
assert.strictEqual((html.match(/dev-card/g)||[]).length >= 4, true,
  "four device cards");
assert(html.includes('data-device-card="VM"'), "click detail hook");
assert(html.includes('aria-expanded="false"'), "collapsed aria");
assert(html.includes("dev-title"), "ellipsis title class");
assert(html.includes("OFFLINE"), "offline honest");
assert(html.includes("no invented numbers"), "offline no fake numbers");
assert(!html.includes("dev-spark"), "no sparkline markup");
assert(!/trend|sparkline|samples in this browser/i.test(html),
  "no trend/sample caption");
assert(html.includes("peak pressure"), "peak pressure kept");
assert(html.includes("RAM 50%"), "current snapshot RAM in peak row");
assert(html.includes("CPU 60%"), "current snapshot CPU in peak row");
assert(!html.includes("<script>alert(1)</script>"), "label escaped");
assert(!html.includes("<b>backtest</b>"), "task title escaped");
assert(html.includes("balloon"), "balloon explained");
assert(html.includes("Routing rule"), "routing card kept");

/* detail expand: only chosen card, full numbers + running list */
D.state.deviceDetail = "new_vps";
html = D.pageDevices(payload);
assert(html.includes('aria-expanded="true"'), "expanded aria");
assert.strictEqual((html.match(/dev-detail"/g)||[]).length, 1,
  "exactly one detail panel");
assert(html.includes("Running now (1)"), "detail running list");
assert(html.includes("Load average"), "detail load numbers (snapshot)");
assert(!/trend samples/i.test(html), "detail has no sample history");
/* SSE rerender: same expanded card stays expanded on fresh payload */
html = D.pageDevices(JSON.parse(JSON.stringify(payload)));
assert.strictEqual((html.match(/dev-detail"/g)||[]).length, 1,
  "detail survives rerender");
D.state.deviceDetail = null;

/* no metrics at all: honest UNKNOWN cards, no crash, no fake % */
html = D.pageDevices({device_metrics:[], tasks:[]});
assert(html.includes("UNKNOWN"), "unknown honest");
assert(html.includes("0 / 4"), "zero live honest");
assert(!html.includes("NaN"), "no NaN");

/* stale: checked >3min ago labelled STALE */
const stalePayload = {device_metrics:[Object.assign({}, metrics[1],
  {checked_at:iso(10*60000)})], tasks:[]};
html = D.pageDevices(stalePayload);
assert(html.includes("STALE"), "stale labelled");

console.log("test_dashboard_devices: ALL PASS");
