/* Rest toggle test — node backend/tests/test_dashboard_rest_toggle.js */
"use strict";
const assert = require("assert");
const D = require("../api/dashboard.js");

D.state.restMode = false;
let html = D.restToggleHtml();
assert(html.includes('data-rest-toggle="1"'), "toggle button");
assert(html.includes('aria-pressed="false"'), "off pressed");
assert(html.includes(">Rest<"), "Rest label");

D.state.restMode = true;
html = D.restToggleHtml();
assert(html.includes('aria-pressed="true"'), "on pressed");
assert(html.includes("Resting"), "Resting label");
assert(html.includes("rest-toggle on"), "on class");
D.state.restMode = false;

console.log("dashboard rest toggle: all assertions passed");
