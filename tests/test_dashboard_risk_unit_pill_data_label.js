/* Risk unit/pill + table data-label (anti-slop batch2 finding 7+8,
   2026-12-06): UNAPPROVED কখনো সবুজ নয়, unit rawসহ সৎ, সব table
   cell-এ header থেকে data-label। */
"use strict";
const assert=require("assert");
const fs=require("fs"),path=require("path");
const js=fs.readFileSync(path.join(__dirname,"../api/dashboard.js"),"utf8");
const css=fs.readFileSync(path.join(__dirname,"../api/dashboard.css"),"utf8");

/* helpers আচরণ: source থেকে function তুলে চালানো */
function grab(name){
  const m=js.match(new RegExp("function "+name+"\\([\\s\\S]*?\\n\\}"));
  assert(m,name+" exists");
  return m[0];
}
global.esc=s=>String(s==null?"":s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
global.num=v=>{const n=Number(v);return isNaN(n)?0:n;};
(0,eval)(grab("fmtPctFraction")+grab("fmtRiskLimit")+grab("riskStatusPill"));

assert.strictEqual(fmtPctFraction(0.02),"2%","2% exact");
assert.strictEqual(fmtPctFraction(0.015),"1.5%","no rounding up to 2%");
assert.strictEqual(fmtPctFraction(0.005),"0.5%","half percent");
assert(fmtRiskLimit(0.5).includes("50%"),"fraction 0.5 -> 50%");
assert(fmtRiskLimit(0.5).includes("0.5"),"raw fraction shown");
assert(fmtRiskLimit(50).includes("50%"),"percent-points 50 -> 50%");
assert(fmtRiskLimit(50).includes("50"),"raw percent-points shown");
assert.strictEqual(fmtRiskLimit(null),"—","null honest dash");

assert(riskStatusPill("APPROVED").includes("pill done"),"APPROVED green");
assert(riskStatusPill("DRAFT").includes("pill wait"),"DRAFT yellow");
assert(riskStatusPill("UNAPPROVED").includes("pill blocked"),"UNAPPROVED red, never green");
assert(!riskStatusPill("UNAPPROVED").includes("done"),"UNAPPROVED not done");
assert(riskStatusPill("DECLINED").includes("pill blocked"),"DECLINED red");
assert(riskStatusPill("PENDING").includes("pill wait"),"PENDING yellow");
assert(riskStatusPill("WHATEVER").includes("pill verify"),"unknown neutral");

/* pageRisk আর সবুজ-সব নয়, unit helper ব্যবহার করে */
assert(!js.includes('<td><span class="pill done">${esc(r.status)}</span></td>'),
  "risk config status not always green");
assert(js.includes("riskStatusPill(r.status)"),"risk config uses status map");
assert(js.includes("riskStatusPill(a.status)"),"approvals use status map");
assert(js.includes("fmtRiskLimit(risk.kill_switch_threshold)"),"kill KPI unit");
assert(js.includes("fmtRiskLimit(r.kill_switch_threshold)"),"kill cell unit");
assert(js.includes("fmtRiskLimit(r.max_drawdown_pct)"),"max DD cell unit");
assert(js.includes("fmtPctFraction(risk.risk_pct)"),"risk KPI no round");
assert(js.includes("fmtPctFraction(r.risk_pct)"),"risk cell no round");

/* data-label: auto-labeller + render-এ call + resolved thead + CSS */
assert(js.includes("function labelTableCells("),"auto labeller exists");
assert(js.includes("labelTableCells(document)"),"called after render");
assert(js.includes("<th>Blocker</th><th>Owner</th><th>Next action</th><th>Status</th></tr></thead>\n    <tbody>${resolved.map(row)"),
  "resolved blockers thead");
assert(css.includes("td[data-label]::before"),"mobile label CSS kept");

/* labeller আচরণ mini-DOM stub দিয়ে */
const cells=[{dataset:{}},{dataset:{label:"Keep"}},{dataset:{}}];
const table={
  querySelectorAll:sel=>sel==="thead th"
    ?[{textContent:"Risk%"},{textContent:""},{textContent:"Status"}]
    :[{querySelectorAll:()=>cells}],
};
(0,eval)(grab("labelTableCells"));
labelTableCells({querySelectorAll:()=>[table]});
assert.strictEqual(cells[0].dataset.label,"Risk%","header -> label");
assert.strictEqual(cells[1].dataset.label,"Keep","existing label kept");
assert.strictEqual(cells[2].dataset.label,"Status","third header -> label");

console.log("RISK_UNIT_PILL_DATA_LABEL_TEST_OK");
