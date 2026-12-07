/* Perf (review loop): cached Intl formatters must produce exactly
   what the per-call toLocale*String(locale, opts) produced. */
"use strict";
const assert = require("assert");
const D = require("../api/dashboard.js");
const cases = [
  ["en-US", { timeZone: "Asia/Dhaka", hour: "numeric", minute: "2-digit" }, "time", "dhaka-hm"],
  ["en-US", { timeZone: "Asia/Dhaka", hour: "numeric" }, "time", "dhaka-h"],
  ["en-GB", { timeZone: "Asia/Dhaka", day: "numeric", month: "short" }, "date", "dhaka-dm"],
  ["en-GB", { day: "numeric", month: "short", timeZone: "UTC" }, "date", "utc-dm"]];
const getters = {};
for (const [loc, opts, , key] of cases)
  getters[key] = () => D.intlFmt(key, () => new Intl.DateTimeFormat(loc, opts));
const base = Date.UTC(2026, 0, 1);
for (let i = 0; i < 2000; i++) {
  const ms = base + i * 4.37e6;
  for (const [loc, opts, kind, key] of cases) {
    const d = new Date(ms);
    const old = kind === "time" ? d.toLocaleTimeString(loc, opts) : d.toLocaleDateString(loc, opts);
    assert.strictEqual(D.fmtWith(getters[key], ms), old, key + " " + ms);
  }
}
assert.strictEqual(D.fmtWith(getters["dhaka-hm"], NaN), new Date(NaN).toLocaleTimeString("en-US", cases[0][1]));
assert.strictEqual(getters["dhaka-hm"](), getters["dhaka-hm"](), "cached instance");
for (const v of [0, 1, -1234.5, 1e7 + 0.005, "12.3", null, "x"]) {
  const n = parseFloat(v), m = isNaN(n) ? 0 : n;
  const old = (m < 0 ? "-" : "") + "$" + Math.abs(m).toLocaleString("en-US",
    { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  assert.strictEqual(D.fmtMoney(v), old, "fmtMoney " + v);
}
console.log("PASS intl formatter cache equivalence");
