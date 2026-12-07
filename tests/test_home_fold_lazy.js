/* Perf (review loop): heavy Home folds (running, chain) do not put a
   closed body in the DOM; opening re-renders it from state. Small
   folds keep their body always (other tests rely on that). */
"use strict";
const assert = require("assert");
const fs = require("fs"), path = require("path");
const D = require("../api/dashboard.js");
const js = fs.readFileSync(path.join(__dirname, "../api/dashboard.js"), "utf8");
D.homeFoldStateForTest({});
const closed = D.homeFold("Running now", "84 tasks", "<table>BIG</table>", "running");
assert(closed.includes("data-fold-lazy") && !closed.includes("BIG"), "closed heavy fold lazy");
assert(closed.includes("(84 tasks)"), "summary count still shown");
assert.strictEqual(D.homeFold("Running now", "0", "", "running"), "", "empty body hides fold");
const small = D.homeFold("Automation", "3", "<p>STRIP</p>", "automation");
assert(small.includes("STRIP") && !small.includes("data-fold-lazy"), "small folds eager");
D.homeFoldStateForTest({ running: true });
const open = D.homeFold("Running now", "84 tasks", "<table>BIG</table>", "running");
assert(open.includes(" open>") && open.includes("BIG"), "open fold renders body");
D.homeFoldStateForTest({});
assert(/el\.open&&el\.querySelector\(":scope>\.home-fold-body\[data-fold-lazy\]"\)\)\s*render\(\)/.test(js),
  "toggle re-renders a lazy body");
console.log("PASS home fold lazy");
