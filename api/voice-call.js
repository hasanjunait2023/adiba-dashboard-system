/* PWA voice call screen + self/test call বোতাম
   (Alex অনুমোদন 2026-12-05 23:40; planning ধাপ ৩; board
   pwa-voice-call-core-20261205)।
   Standalone overlay: #/call/<id> এলে dashboard-এর ওপরে call
   screen; dashboard.js ছোঁয়া হয়নি (parallel কাজের সঙ্গে সংঘর্ষ
   এড়াতে)। এই ধাপে text-mode: briefing + decision card + tap
   confirm submit। Live voice (2026-12-06): ElevenLabs সরাসরি
   WebSocket protocol (CSP script-src 'self' — CDN নয়); backend
   signed-url দেয়, key browser-এ কখনো আসে না। Voice ব্যর্থ হলে
   text mode fallback একই screen-এ থাকে। Tier C decision এখানে
   শুধু জানানো, submit নয়।
   Live voice fix (2026-12-06, Alex feedback: agent শোনে না,
   latency বেশি, শুধু loudspeaker; board
   live-voice-mic-latency-wakeup-20261206): mic+AudioContext user
   gesture-এর ভিতরে সবার আগে (signed-url fetch parallel),
   ctx.resume() বাধ্যতামূলক, chunk 4096→1024 (~21ms @48kHz),
   playback jitter cap, mic level meter + সৎ শুনছি/শুনতে-পাচ্ছি-না
   অবস্থা, output picker (setSinkId যেখানে supported), per-call
   purpose initiation-এ (dynamic_variables + সম্ভব হলে
   first_message override; override বন্ধ থাকলে override ছাড়া
   একবার retry)। CSP script-src 'self' — blob AudioWorklet
   চলবে না, তাই ছোট ScriptProcessor-ই পথ।
   Android call page (Alex 2026-12-06 00:27; board
   android-call-page-details-20261206): normal Android calling
   page-এর মতো focused call view (live avatar, timer, গোল
   control), Details button-এ call-এর মধ্যেই total summary view।
   View বদলালে voice/mic বন্ধ হয় না।
   Answer auto-start (Alex 2026-12-06 00:39): Answer মানেই live
   voice শুরু — আলাদা "Live voice শুরু করুন" step নয়। Answer
   click-এর gesture-এই mic/AudioContext prime হয়, answer সফল
   হলেই signed-url নিয়ে voice connect হয়। Retry শুধু ব্যর্থতা/
   refresh-এর পর recovery হিসেবে থাকে।
   Call Adiba (Alex 2026-12-06 21:43; board
   dashboard-call-adiba-20261206): dashboard থেকে সরাসরি Adiba-কে
   call — আগের "Test call" FAB-ই এখন "Call Adiba", বাম দিকে
   (presence animation ডানদিকে, ঢাকা পড়বে না)। Click-এর
   gesture-এই mic prime, source=self call তৈরি (push নয়, Alex
   dashboard-এই আছেন), auto-answer, live voice — ringing/Answer
   ধাপ নয়, persona/voice setup আগেরটাই (ElevenLabs agent
   অপরিবর্তিত)। × চাপলে session-এর জন্য লুকায় (toggle/remove
   পথ); পুরনো vc-fab-hidden key বাদ, তাই আগে লুকানো থাকলেও
   বোতাম ফিরবে।
   No-fullscreen panel (Alex live test 2026-12-06 21:56; board
   call-no-fullscreen-20261206): Call click-এ fullscreen/আলাদা
   screen নয় — compact docked panel বামদিকে নিচে (Call বোতামের
   জায়গায়), glowing avatar + control, dashboard page যেমন আছে
   তেমনই থাকে ও ব্যবহার করা যায়, presence avatar ডানদিকে
   on-call glow দেখায়। Outbound click hash বদলায় না (page
   অটুট); call চলাকালে অন্য page-এ গেলেও voice বন্ধ হয় না।
   #vc-overlay id + vc-call-mode/vc-details-mode class অপরিবর্তিত
   (presence lane-এর syncDashboardCall contract)। */
(function () {
  "use strict";
  var overlay = null, currentId = null, pollTimer = null;
  var timerTimer = null;
  var state = { call: null, confirmKey: null, confirmVerdict: null,
                confirmNote: "", busy: false, error: "", notice: "",
                detailsOpen: false, loadSeq: 0,
                voice: { status: "idle", muted: false, lines: [] } };
  var vc = { ws: null, stream: null, ctx: null, node: null,
             src: null, analyser: null, gain0: null, playAt: 0,
             outRate: 16000, sources: [], levelTimer: null,
             level: 0, peak: 0, liveSince: 0, micState: "",
             outputs: [], sinkId: "", stats: null,
             agentSpeakingUntil: 0, voiceGen: 0, listening: false };
  /* Latency ধ্রুবক (মাপা, বানানো নয়): mic chunk 1024 sample —
     48kHz-এ 21.3ms, 44.1kHz-এ 23.2ms (আগে 4096 = 85.3/92.9ms)।
     Playback scheduling buffer 40ms; queue backlog 700ms ছাড়ালে
     না-বাজা পুরনো audio drop করে live-এ ফেরা (jitter cap)। */
  /* MAX_BACKLOG_S শুধু extreme-lag safety cap: ElevenLabs TTS
     realtime-এর চেয়ে দ্রুত stream করে, তাই স্বাভাবিক উত্তরেও
     backlog কয়েক সেকেন্ড জমে। আগের 0.7s cap-এ dropBacklog()
     বাক্যের মাঝখানের chunk ফেলে দিত — Alex live test
     2026-12-06 21:56-এ "ভেঙে ভেঙে কথা/অল্প শুনছি"-র root
     cause। Barge-in-এ interruption event playback reset করে,
     তাই বড় backlog নিরাপদ। */
  var MIC_CHUNK = 1024, PLAY_LEAD_S = 0.04, MAX_BACKLOG_S = 12;

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function api(path, opts) {
    opts = opts || {};
    opts.credentials = "include";
    opts.headers = { "Content-Type": "application/json" };
    return fetch(path, opts).then(function (r) {
      return r.json().catch(function () { return {}; })
        .then(function (j) { return { ok: r.ok, status: r.status, j: j }; });
    });
  }
  function routeCallId() {
    var m = /^#\/call\/([0-9a-fA-F-]{36})$/.exec(location.hash || "");
    return m ? m[1] : null;
  }

  /* --- Call Adiba বোতাম (Alex 2026-12-06 21:43): click মানেই
     সরাসরি Adiba-র সঙ্গে live voice; ringing/Answer ধাপ নয়।
     Mic/AudioContext click gesture-এই prime (Answer পথের মতোই),
     call তৈরি + auto-answer-এর পর signed-url নিয়ে connect। --- */
  function fab() {
    var existing = document.getElementById("vc-fab");
    if (existing) {
      existing.hidden = !!routeCallId() || !!overlay; return;
    }
    try {
      if (sessionStorage.getItem("vc-call-adiba-hidden")) return;
    } catch (e) {}
    var wrap = document.createElement("div");
    wrap.id = "vc-fab"; wrap.className = "vc-fab-wrap";
    wrap.hidden = !!routeCallId() || !!overlay;
    var b = document.createElement("button");
    b.className = "vc-fab";
    b.setAttribute("aria-label", "Call Adiba");
    b.innerHTML =
      '<img class="vc-fab-avatar" src="/adiba-avatar.webp" alt="">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07' +
      ' 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3' +
      'a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91' +
      'a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7' +
      'A2 2 0 0 1 22 16.92z"/></svg>' +
      "<span>Call Adiba</span>";
    var hide = document.createElement("button");
    hide.className = "vc-fab-x";
    hide.setAttribute("aria-label", "Hide Call Adiba button");
    hide.title = "Hide";
    hide.textContent = "\u00d7";
    hide.addEventListener("click", function () {
      try {
        sessionStorage.setItem("vc-call-adiba-hidden", "1");
      } catch (err) {}
      wrap.remove();
    });
    function resetBtn(msg) {
      b.disabled = false; hide.disabled = false;
      var span = b.querySelector("span");
      if (msg) {
        span.textContent = msg;
        setTimeout(function () { span.textContent = "Call Adiba"; },
                   3500);
      } else span.textContent = "Call Adiba";
    }
    b.addEventListener("click", function () {
      if (b.disabled || overlay) return;
      /* Gesture-এর ভিতরেই mic prime — async create-এর পরে
         বানালে browser mic/AudioContext আটকাতে পারে। */
      var primed = primeVoice();
      if (!primed) return;
      b.disabled = true; hide.disabled = true;
      b.querySelector("span").textContent = "Calling Adiba\u2026";
      function fail(msg) {
        /* Prime করা mic ছেড়ে দিই — stream leak নয়। */
        if (primed.micP) primed.micP.then(function (stream) {
          stream.getTracks().forEach(function (t) { t.stop(); });
        }, function () {});
        stopVoice();
        resetBtn(msg);
      }
      api("/api/v1/voice-calls", {
        method: "POST",
        body: JSON.stringify({ source: "self", push: false })
      }).then(function (r) {
        if (r.ok && r.j.call_id) {
          primed.id = r.j.call_id;
          /* No-fullscreen: hash বদল নয় — Alex যে page-এ আছেন
             সেখানেই docked panel খোলে, page অটুট থাকে। */
          open(r.j.call_id);
          /* open() currentId বসিয়েছে; auto-answer + live voice।
             Answer ব্যর্থ হলে startVoice mic cleanup করে error
             দেখায়, call screen-এ Retry থাকে। */
          var answerP = act("answer");
          startVoice(primed, answerP);
          resetBtn();
        } else if (r.status === 401) {
          fail();
          location.hash = "#/home";
        } else {
          fail((r.j && r.j.error) || "Call could not start");
        }
      }).catch(function () { fail("Call could not start"); });
    });
    wrap.appendChild(b); wrap.appendChild(hide);
    document.body.appendChild(wrap);
  }

  /* --- Call screen --- */
  function close() {
    state.loadSeq++;
    stopVoice();
    state.voice = { status: "idle", muted: false, lines: [] };
    state.detailsOpen = false;
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    if (timerTimer) { clearInterval(timerTimer); timerTimer = null; }
    if (overlay) { overlay.remove(); overlay = null; }
    currentId = null; state.call = null;
    state.confirmKey = null; state.confirmVerdict = null;
    state.confirmNote = ""; state.busy = false;
    state.error = ""; state.notice = "";
    fab(); /* panel বন্ধ — Call Adiba বোতাম ফিরে আসে */
  }
  function open(id) {
    if (currentId && currentId !== id) {
      /* সরাসরি অন্য call: আগের call-এর UI/voice নতুনটায় যাবে না। */
      state.loadSeq++; stopVoice();
      state.voice = { status: "idle", muted: false, lines: [] };
      state.call = null; state.confirmKey = null;
      state.confirmVerdict = null; state.confirmNote = "";
      state.busy = false; state.error = ""; state.notice = "";
    }
    currentId = id;
    state.detailsOpen = false;
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.id = "vc-overlay";
      overlay.setAttribute("role", "dialog");
      /* Non-modal docked panel: focus trap নয়, Alex dashboard
         page keyboard/mouse/touch দিয়ে ব্যবহার চালিয়ে যাবেন। */
      overlay.setAttribute("aria-modal", "false");
      overlay.setAttribute("aria-label", "Adiba call");
      overlay.tabIndex = -1;
      document.body.appendChild(overlay);
    }
    renderLoading();
    load();
    if (pollTimer) clearInterval(pollTimer);
    var pollTick = 0;
    pollTimer = setInterval(function () {
      if (!state.call || state.busy) return;
      pollTick++;
      if (["ringing", "snoozed"].indexOf(state.call.status) >= 0)
        load(true);
      else if (state.call.status === "answered" && state.detailsOpen &&
               !state.confirmKey && pollTick % 3 === 0)
        load(true); /* Details summary stale নয় (১৫ সেকেন্ড) */
    }, 5000);
    if (timerTimer) clearInterval(timerTimer);
    timerTimer = setInterval(updateCallTimer, 1000);
    fab(); /* panel খোলা থাকলে Call বোতাম লুকানো (একই জায়গা) */
  }
  function load(quiet, preserveError) {
    var id = currentId, seq = ++state.loadSeq;
    return api("/api/v1/voice-calls/" + id).then(function (r) {
      if (id !== currentId || seq !== state.loadSeq) return;
      if (r.ok) {
        var wasAnswered = state.call &&
          state.call.status === "answered";
        state.call = r.j;
        if (!preserveError && state.voice.status !== "error" &&
            state.voice.status !== "unconfigured") state.error = "";
        if (wasAnswered && r.j.status !== "answered" &&
            (state.voice.status === "live" ||
             state.voice.status === "connecting")) stopVoice();
        render();
      } else if (r.status === 401) {
        state.error = "login"; render();
      } else {
        state.error = (r.j && r.j.error) || "Call পাওয়া যায়নি";
        render();
      }
    }).catch(function () {
      if (id !== currentId || seq !== state.loadSeq) return;
      state.error = "Server-এ পৌঁছানো যাচ্ছে না";
      render();
    });
  }
  function act(action, extra) {
    if (state.busy || !currentId) return Promise.resolve(false);
    var id = currentId;
    if (action !== "answer") stopVoice();
    state.busy = true; render();
    var body = { action: action };
    if (extra) for (var k in extra) body[k] = extra[k];
    return api("/api/v1/voice-calls/" + id + "/action", {
      method: "POST", body: JSON.stringify(body)
    }).then(function (r) {
      if (id !== currentId) return false;
      state.busy = false;
      if (!r.ok) {
        state.error = (r.j && r.j.error) || "Action হয়নি";
        load(true, true); /* error মুছে যাবে না */
        return false;
      }
      if (state.voice.status !== "error" &&
          state.voice.status !== "unconfigured") state.error = "";
      load();
      return true;
    }).catch(function () {
      if (id !== currentId) return false;
      state.busy = false; state.error = "Server-এ পৌঁছানো যাচ্ছে না";
      render();
      return false;
    });
  }
  /* Answer = live voice শুরু। Mic/AudioContext Answer click-এর
     gesture-এর ভিতরেই prime করতে হয় (async answer-এর পরে
     বানালে browser suspended/block করতে পারে); signed-url শুধু
     answer সফল হওয়ার পর, কারণ server answered ছাড়া দেয় না। */
  function answerAndStartVoice() {
    if (state.busy || !currentId) return;
    state.detailsOpen = false; /* Answer -> call view */
    var primed = primeVoice();
    var answerP = act("answer");
    startVoice(primed, answerP);
  }
  function submitDecision(key, verdict, note) {
    if (state.busy || !currentId) return;
    var id = currentId;
    state.busy = true; render();
    api("/api/v1/voice-calls/" + id + "/decision", {
      method: "POST",
      body: JSON.stringify({ request_key: key, verdict: verdict,
                             note: note || null, confirm: true })
    }).then(function (r) {
      if (id !== currentId) return;
      state.busy = false;
      if (r.ok) {
        state.confirmKey = null; state.confirmVerdict = null;
        state.confirmNote = ""; state.error = "";
        state.notice = "সিদ্ধান্ত জমা হয়েছে — Adiba পেয়ে যাবেন।";
        load();
      } else {
        state.error = (r.j && r.j.error) || "Submit হয়নি";
        load(true, true); /* confirm/note/error সব থাকবে */
      }
    }).catch(function () {
      if (id !== currentId) return;
      state.busy = false; state.error = "Server-এ পৌঁছানো যাচ্ছে না";
      render();
    });
  }


  /* --- ElevenLabs live voice (সরাসরি WebSocket, minimal) --- */
  function voiceLine(who, text) {
    if (!text) return;
    state.voice.lines.push({ who: who, text: String(text).slice(0, 500) });
    if (state.voice.lines.length > 8) state.voice.lines.shift();
    var box = document.getElementById("vc-transcript");
    if (box) box.innerHTML = transcriptHtml();
  }
  function transcriptHtml() {
    return state.voice.lines.map(function (l) {
      return '<p class="vc-line"><b>' +
        (l.who === "agent" ? "Adiba" : "বস") + ":</b> " +
        esc(l.text) + "</p>";
    }).join("");
  }
  function stopVoice() {
    vc.voiceGen++; /* চলমান async start পুরনো হয়ে গেল */
    vc.sources.forEach(function (s) { try { s.stop(); } catch (e) {} });
    vc.sources = [];
    if (vc.levelTimer) { clearInterval(vc.levelTimer); vc.levelTimer = null; }
    if (vc.ws) { try { vc.ws.close(); } catch (e) {} vc.ws = null; }
    if (vc.node) { try { vc.node.disconnect(); } catch (e) {} vc.node = null; }
    if (vc.analyser) {
      try { vc.analyser.disconnect(); } catch (e) {} vc.analyser = null;
    }
    if (vc.gain0) { try { vc.gain0.disconnect(); } catch (e) {} vc.gain0 = null; }
    if (vc.src) { try { vc.src.disconnect(); } catch (e) {} vc.src = null; }
    if (vc.stream) {
      vc.stream.getTracks().forEach(function (t) { t.stop(); });
      vc.stream = null;
    }
    if (vc.ctx) { try { vc.ctx.close(); } catch (e) {} vc.ctx = null; }
    vc.level = 0; vc.peak = 0; vc.micState = ""; vc.playAt = 0;
    vc.agentSpeakingUntil = 0; vc.listening = false;
    if (state.voice.status === "live" ||
        state.voice.status === "connecting")
      state.voice.status = "idle";
  }
  /* Playback jitter cap: backlog বেশি জমলে এখনো না-বাজা পুরনো
     chunk ফেলে live প্রান্তে ফিরি — কথা পিছিয়ে যাওয়া নয়। */
  function dropBacklog() {
    if (!vc.ctx) return;
    var now = vc.ctx.currentTime;
    if (vc.playAt - now <= MAX_BACKLOG_S) return;
    var kept = [];
    vc.sources.forEach(function (s) {
      if (s._vcStart > now + PLAY_LEAD_S) {
        try { s.stop(); } catch (e) {}
        if (vc.stats) vc.stats.dropped++;
      } else kept.push(s);
    });
    vc.sources = kept;
    vc.playAt = kept.length
      ? Math.max.apply(null, kept.map(function (s) { return s._vcEnd; }))
      : now;
    vc.agentSpeakingUntil = kept.length
      ? Date.now() + Math.max(0, vc.playAt - now) * 1000 : 0;
  }
  function playPcm(base64) {
    if (!vc.ctx) return;
    dropBacklog();
    var bin = atob(base64), n = bin.length >> 1;
    var buf = vc.ctx.createBuffer(1, n, vc.outRate);
    var ch = buf.getChannelData(0);
    for (var i = 0; i < n; i++) {
      var v = bin.charCodeAt(i * 2) | (bin.charCodeAt(i * 2 + 1) << 8);
      ch[i] = (v > 32767 ? v - 65536 : v) / 32768;
    }
    var src = vc.ctx.createBufferSource();
    src.buffer = buf; src.connect(vc.ctx.destination);
    var at = Math.max(vc.ctx.currentTime + PLAY_LEAD_S, vc.playAt);
    src._vcStart = at; src._vcEnd = at + buf.duration;
    if (vc.ctx.state === "running")
      vc.agentSpeakingUntil = Math.max(vc.agentSpeakingUntil,
        Date.now() +
        Math.max(0, at - vc.ctx.currentTime + buf.duration) * 1000);
    updateAvatarState();
    src.start(at); vc.playAt = at + buf.duration;
    vc.sources.push(src);
    src.onended = function () {
      vc.sources = vc.sources.filter(function (x) { return x !== src; });
    };
  }
  function resetPlayback() {
    vc.sources.forEach(function (x) { try { x.stop(); } catch (e) {} });
    vc.sources = []; vc.playAt = 0; vc.agentSpeakingUntil = 0;
    updateAvatarState();
  }
  function sendMicChunk(input, inRate) {
    if (!vc.ws || vc.ws.readyState !== 1 || state.voice.muted) return;
    var ratio = inRate / 16000, outLen = Math.floor(input.length / ratio);
    var bytes = new Uint8Array(outLen * 2);
    for (var i = 0; i < outLen; i++) {
      var v = Math.max(-1, Math.min(1, input[Math.floor(i * ratio)]));
      var s16 = v < 0 ? v * 32768 : v * 32767;
      bytes[i * 2] = s16 & 0xff; bytes[i * 2 + 1] = (s16 >> 8) & 0xff;
    }
    var bin = "";
    for (var j = 0; j < bytes.length; j += 8192)
      bin += String.fromCharCode.apply(null, bytes.subarray(j, j + 8192));
    vc.ws.send(JSON.stringify({ user_audio_chunk: btoa(bin) }));
    if (vc.stats) {
      vc.stats.chunks++;
      vc.stats.chunkMs = Math.round(input.length / inRate * 1000 * 10) / 10;
      vc.stats.inRate = inRate;
    }
  }
  /* Live avatar state: আসল mic level / agent audio থেকেই ring;
     বানানো "কথা বলছে" animation নয়। */
  function avatarStateClass() {
    var c = state.call, ringing = c &&
      (c.status === "ringing" || c.status === "snoozed");
    if (ringing) return " ringing";
    if (state.voice.status !== "live") return "";
    if (Date.now() < vc.agentSpeakingUntil) return " live speaking";
    if (!state.voice.muted && vc.listening) return " live listening";
    return " live";
  }
  function updateAvatarState() {
    if (!overlay) return;
    overlay.querySelectorAll(".vc-avatar").forEach(function (el) {
      el.className = "vc-avatar" +
        (el.getAttribute("data-vc-avatar-small") ? " small" : "") +
        avatarStateClass();
    });
  }
  function formatDuration(sec) {
    sec = Math.max(0, Math.floor(sec || 0));
    var h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60),
        s = sec % 60;
    function pad(x) { return (x < 10 ? "0" : "") + x; }
    return (h ? h + ":" + pad(m) : pad(m)) + ":" + pad(s);
  }
  function callTimerText(c) {
    if (!c) return "";
    if (c.status === "answered" && c.answered_at) {
      var started = new Date(c.answered_at).getTime();
      if (isFinite(started))
        return formatDuration((Date.now() - started) / 1000);
    }
    if (["completed", "declined", "missed", "failed"]
          .indexOf(c.status) >= 0 &&
        typeof c.duration_sec === "number" && c.duration_sec > 0)
      return formatDuration(c.duration_sec);
    return "";
  }
  function updateCallTimer() {
    if (!overlay || !state.call) return;
    var text = callTimerText(state.call);
    overlay.querySelectorAll(".vc-call-timer").forEach(function (el) {
      if (el.textContent !== text) el.textContent = text;
    });
    updateAvatarState();
  }

  /* Mic level meter + সৎ অবস্থা: level সত্যিই মাপা হয়; live-এর
     ৩ সেকেন্ড পরও peak শূন্যের কাছাকাছি থাকলে "শুনতে পাচ্ছি না"
     hint — মিথ্যা "শুনছি" নয়। */
  function micStatusText() {
    if (state.voice.status !== "live") return "";
    if (state.voice.muted) return "Mic mute করা — Unmute চাপুন বস।";
    if (vc.micState === "ended")
      return "Mic বন্ধ হয়ে গেছে — Voice বন্ধ করে আবার শুরু করুন।";
    if (vc.micState === "muted")
      return "Mic muted (device/OS) — mic unmute করুন বস।";
    if (vc.peak > 0.02) return "শুনছি বস — mic চলছে।";
    if (vc.liveSince && Date.now() - vc.liveSince > 3000)
      return "শুনতে পাচ্ছি না — mic permission/device ঠিক আছে তো? " +
        "কাছে এসে বলুন, নইলে Voice বন্ধ করে আবার শুরু করুন।";
    return "Mic যাচাই হচ্ছে — কিছু বলুন বস…";
  }
  function updateMicUi() {
    if (vc.level > 0.03) vc.listening = true;
    else if (vc.level < 0.012) vc.listening = false;
    var bar = document.getElementById("vc-mic-bar");
    if (bar) {
      bar.style.width =
        Math.min(100, Math.round(vc.level * 220)) + "%";
      var track = bar.parentElement;
      if (track) track.setAttribute("aria-valuenow",
        String(Math.min(100, Math.round(vc.level * 220))));
    }
    var note = overlay && overlay.querySelector(".vc-voice-note");
    if (note && state.voice.status === "live") {
      var nt = micStatusText();
      if (note.textContent !== nt) note.textContent = nt;
    }
    var st = document.getElementById("vc-mic-state");
    if (st) {
      var t = micStatusText();
      if (st.textContent !== t) st.textContent = t;
      st.className = "vc-mic-state" +
        (vc.peak > 0.02 && !state.voice.muted && !vc.micState
          ? " ok" : " warn");
    }
    updateAvatarState();
  }
  function startLevelMeter() {
    if (vc.levelTimer) clearInterval(vc.levelTimer);
    var buf = new Float32Array(512);
    vc.levelTimer = setInterval(function () {
      if (!vc.analyser) return;
      vc.analyser.getFloatTimeDomainData(buf);
      var sum = 0;
      for (var i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
      vc.level = Math.sqrt(sum / buf.length);
      if (!state.voice.muted && vc.level > vc.peak) vc.peak = vc.level;
      if (vc.stats) vc.stats.peak = Math.round(vc.peak * 1000) / 1000;
      updateMicUi();
    }, 100);
  }
  /* Output picker: enumerateDevices + setSinkId যেখানে supported
     (Bluetooth/wired)। সৎ সীমা: Android PWA browser থেকে earpiece
     বেছে নেওয়া যায় না — সেটা native Android app routing-এর কাজ। */
  function refreshOutputs() {
    if (!navigator.mediaDevices ||
        !navigator.mediaDevices.enumerateDevices) return;
    navigator.mediaDevices.enumerateDevices().then(function (devs) {
      vc.outputs = devs.filter(function (d) {
        return d.kind === "audiooutput";
      });
      var sel = document.getElementById("vc-output");
      if (sel) sel.outerHTML = outputPickerHtml();
      bindOutputPicker();
    }).catch(function () {});
  }
  function sinkSupported() {
    return !!(window.AudioContext &&
      typeof AudioContext.prototype.setSinkId === "function");
  }
  function outputPickerHtml() {
    if (!sinkSupported())
      return '<div id="vc-output" class="vc-output-note">শব্দ: ' +
        "device-এর default output। এই browser-এ output বেছে নেওয়া " +
        "যায় না; Android-এ earpiece বেছে নেওয়া browser/PWA থেকে " +
        "সম্ভব নয় — native Android app-এ earpiece/Bluetooth routing " +
        "হবে। Bluetooth headset connect থাকলে সাধারণত সেটাতেই " +
        "শব্দ যায়।</div>";
    var opts = '<option value="">Default output (speaker/headset)</option>';
    vc.outputs.forEach(function (d, i) {
      if (!d.deviceId || d.deviceId === "default") return;
      opts += '<option value="' + esc(d.deviceId) + '"' +
        (vc.sinkId === d.deviceId ? " selected" : "") + ">" +
        esc(d.label || ("Output " + (i + 1))) + "</option>";
    });
    return '<div id="vc-output" class="vc-output">' +
      '<label for="vc-output-sel">শব্দ কোথায় যাবে</label>' +
      '<select id="vc-output-sel" class="vc-select">' + opts +
      "</select>" +
      '<p class="vc-output-note">Bluetooth/wired output এখানে ' +
      "বেছে নেওয়া যায়। Android PWA browser থেকে earpiece বেছে " +
      "নেওয়া যায় না — সেটা native Android app routing-এর কাজ।</p></div>";
  }
  function bindOutputPicker() {
    var sel = document.getElementById("vc-output-sel");
    if (!sel || sel._vcBound) return;
    sel._vcBound = true;
    sel.addEventListener("change", function () {
      var prev = vc.sinkId;
      vc.sinkId = sel.value;
      if (vc.ctx && vc.ctx.setSinkId)
        vc.ctx.setSinkId(vc.sinkId || "").catch(function () {
          vc.sinkId = prev; sel.value = prev;
          state.error = "এই output-এ শব্দ পাঠানো গেল না — আগের output-এই চলুক।";
          render();
        });
    });
  }
  /* Per-call purpose (backend contract): initiation-এ
     dynamic_variables সবসময়; first_message override সম্ভব হলে।
     Provider override বন্ধ থাকলে সংযোগ ভাঙতে পারে — তাই metadata
     আসার আগেই বন্ধ হলে override ছাড়া একবার retry (mic/ctx একই
     থাকে, Alex-কে আবার permission নয়)। purpose না থাকলে আগের
     আচরণ (খালি initiation)। */
  function initiationPayload(withOverride) {
    var p = (state.call && state.call.purpose) || null;
    var msg = { type: "conversation_initiation_client_data" };
    if (!p) return msg;
    var dv = {};
    var src = p.dynamic_variables || {};
    /* Whitelist cap per key: call_briefing (DB briefing, backend
       ≤1800) সাধারণ 500 cap-এ কাটলে agent অর্ধেক জ্ঞান পেত —
       তাই key অনুযায়ী cap, call_briefing সবার আগে। */
    var caps = { call_briefing: 1800, call_context: 1000,
                 call_subject: 300 };
    var keys = Object.keys(src).sort(function (a, b) {
      return (a === "call_briefing" ? -1 : 0) -
             (b === "call_briefing" ? -1 : 0);
    }).slice(0, 20);
    keys.forEach(function (k) {
      var v = src[k];
      if (typeof v === "string") dv[k] = v.slice(0, caps[k] || 500);
      else if (typeof v === "number" || typeof v === "boolean") dv[k] = v;
    });
    if (p.kind) dv.call_kind = String(p.kind).slice(0, 80);
    if (p.subject) dv.call_subject = String(p.subject).slice(0, 300);
    if (p.context_summary)
      dv.call_context = String(p.context_summary).slice(0, 1000);
    if (Object.keys(dv).length) msg.dynamic_variables = dv;
    if (withOverride && p.first_message_bn)
      msg.conversation_config_override = { agent: {
        first_message: String(p.first_message_bn).slice(0, 500) } };
    return msg;
  }
  function connectWs(signedUrl, withOverride, retried, gen) {
    if (gen == null) gen = vc.voiceGen;
    if (gen !== vc.voiceGen) return;
    var ws = new WebSocket(signedUrl);
    vc.ws = ws;
    var gotMeta = false;
    ws.onopen = function () {
      if (gen !== vc.voiceGen || vc.ws !== ws) {
        try { ws.close(); } catch (e) {} return;
      }
      ws.send(JSON.stringify(initiationPayload(withOverride)));
      if (vc.stats) {
        vc.stats.initiation = initiationPayload(withOverride);
        vc.stats.overrideRetry = !!retried;
      }
      state.voice.status = "live"; vc.liveSince = Date.now();
      render(); updateMicUi();
    };
    ws.onmessage = function (ev) {
      if (gen !== vc.voiceGen || vc.ws !== ws) return;
      var m; try { m = JSON.parse(ev.data); } catch (e) { return; }
      if (m.type === "ping" && m.ping_event)
        ws.send(JSON.stringify({ type: "pong",
          event_id: m.ping_event.event_id }));
      else if (m.type === "conversation_initiation_metadata") {
        gotMeta = true;
        var fmt = (m.conversation_initiation_metadata_event || {})
          .agent_output_audio_format || "";
        var rate = parseInt(String(fmt).replace(/\D/g, ""), 10);
        if (rate >= 8000 && rate <= 48000) vc.outRate = rate;
      } else if (m.type === "audio" && m.audio_event)
        playPcm(m.audio_event.audio_base_64);
      else if (m.type === "agent_response" &&
               m.agent_response_event)
        voiceLine("agent", m.agent_response_event.agent_response);
      else if (m.type === "user_transcript" &&
               m.user_transcription_event)
        voiceLine("user",
          m.user_transcription_event.user_transcript);
      else if (m.type === "interruption") resetPlayback();
    };
    ws.onclose = function () {
      if (vc.ws !== ws) return; /* পুরনো socket-এর close নয় */
      if (!gotMeta && withOverride && !retried &&
          state.voice.status === "live") {
        /* Override provider-এ বন্ধ থাকতে পারে — dynamic variable
           দিয়েই আবার, call ভাঙা নয়। */
        connectWs(signedUrl, false, true, gen);
        return;
      }
      if (state.voice.status === "live") {
        state.voice.status = "error";
        state.error = "Voice সংযোগ বন্ধ হয়েছে — আবার শুরু করুন " +
          "বা text mode-এ কথা বলুন।";
      }
      stopVoice(); render();
    };
    ws.onerror = function () { try { ws.close(); } catch (e) {} };
  }
  /* User gesture-এর ভিতরে সবার আগে: AudioContext তৈরি + resume
     + getUserMedia। Async chain-এর পরে ctx বানালে suspended
     থেকে mic চলেই না (Alex feedback-এর root cause)। Answer আর
     Retry দুটো পথই এই prime ব্যবহার করে। */
  function primeVoice() {
    if (state.voice.status === "connecting" ||
        state.voice.status === "live") return null;
    var gen = ++vc.voiceGen, id = currentId;
    state.voice.status = "connecting"; state.error = "";
    vc.stats = { chunks: 0, dropped: 0, peak: 0, chunkMs: 0,
                 inRate: 0, playLeadMs: PLAY_LEAD_S * 1000,
                 maxBacklogMs: MAX_BACKLOG_S * 1000 };
    window.__voiceCallStats = vc.stats;
    var AC = window.AudioContext || window.webkitAudioContext;
    try {
      try {
        vc.ctx = new AC({ latencyHint: "interactive" });
      } catch (e) { vc.ctx = new AC(); }
    } catch (e2) {
      return { gen: gen, id: id, ctxError: true,
               micP: Promise.reject(e2) };
    }
    if (vc.ctx.resume) vc.ctx.resume().catch(function () {});
    if (vc.sinkId && vc.ctx.setSinkId)
      vc.ctx.setSinkId(vc.sinkId).catch(function () {});
    vc.playAt = 0; vc.outRate = 16000; vc.peak = 0; vc.micState = "";
    var micP;
    try {
      micP = navigator.mediaDevices.getUserMedia({ audio: {
        echoCancellation: true, noiseSuppression: true,
        autoGainControl: true, channelCount: 1 } });
    } catch (e3) { micP = Promise.reject(e3); }
    return { gen: gen, id: id, micP: micP };
  }
  function startVoice(primed, answerP) {
    primed = primed || primeVoice();
    if (!primed) return;
    var gen = primed.gen, id = primed.id, micP = primed.micP;
    var micStream = null;
    micP.then(function (s) { micStream = s; },
              function () {});
    render();
    if (primed.ctxError) {
      stopVoice();
      state.voice.status = "error";
      state.error = "এই browser-এ live voice চলবে না — text mode চলুক।";
      render(); return;
    }
    /* Signed-url: Retry পথে mic-এর parallel; Answer পথে answer
       সফল হওয়ার পরেই (server answered ছাড়া signed-url দেয়
       না), mic ততক্ষণ gesture-এ prime হয়ে থাকে। */
    var urlP = (answerP || Promise.resolve(true)).then(function (ok) {
      if (gen !== vc.voiceGen || id !== currentId) {
        var stale = new Error("stale_voice_start");
        stale.name = "AnswerFailedError";
        throw stale;
      }
      if (!ok) {
        var err = new Error("answer_failed");
        err.name = "AnswerFailedError";
        throw err;
      }
      return api("/api/v1/voice-calls/" + id + "/signed-url",
                 { method: "POST", body: "{}" });
    });
    Promise.all([micP, urlP]).then(function (res) {
      var stream = res[0], r = res[1];
      if (gen !== vc.voiceGen || id !== currentId) {
        stream.getTracks().forEach(function (t) { t.stop(); });
        return; /* End/close/switch-এর পর পুরনো start নয় */
      }
      if (!r.ok || !r.j.signed_url) {
        stream.getTracks().forEach(function (t) { t.stop(); });
        stopVoice();
        state.voice.status = (r.j && r.j.code === "voice_not_configured")
          ? "unconfigured" : "error";
        state.error = (r.j && r.j.error) ||
          "Live voice শুরু হয়নি — text mode-এ কথা চলুক।";
        render(); return;
      }
      /* Signed-url-এর purpose live-refresh করা (call_briefing
         answer-এর মুহূর্তের DB সত্য) — initiation-এ snapshot-এর
         বদলে এটাই যাবে। */
      if (r.j.purpose && state.call) state.call.purpose = r.j.purpose;
      vc.stream = stream;
      if (vc.ctx.resume) vc.ctx.resume().catch(function () {});
      var track = stream.getAudioTracks()[0];
      if (track) {
        track.onmute = function () { vc.micState = "muted"; updateMicUi(); };
        track.onunmute = function () { vc.micState = ""; updateMicUi(); };
        track.onended = function () { vc.micState = "ended"; updateMicUi(); };
      }
      vc.src = vc.ctx.createMediaStreamSource(stream);
      vc.analyser = vc.ctx.createAnalyser();
      vc.analyser.fftSize = 1024;
      vc.src.connect(vc.analyser);
      vc.node = vc.ctx.createScriptProcessor(MIC_CHUNK, 1, 1);
      var ctxRef = vc.ctx;
      vc.node.onaudioprocess = function (e) {
        if (gen !== vc.voiceGen) return;
        sendMicChunk(e.inputBuffer.getChannelData(0),
                     ctxRef.sampleRate);
      };
      /* ScriptProcessor destination-এ না লাগালে কিছু browser-এ
         callback চলে না; gain 0 দিয়ে feedback ছাড়াই লাগাই। */
      vc.gain0 = vc.ctx.createGain(); vc.gain0.gain.value = 0;
      vc.src.connect(vc.node);
      vc.node.connect(vc.gain0);
      vc.gain0.connect(vc.ctx.destination);
      startLevelMeter();
      refreshOutputs();
      connectWs(r.j.signed_url, true, false, gen);
    }).catch(function (err) {
      /* Answer ব্যর্থ/mic ব্যর্থ হলে prime করা mic ছেড়ে দিই —
         stream leak নয়। */
      if (micStream)
        micStream.getTracks().forEach(function (t) { t.stop(); });
      if (gen !== vc.voiceGen || id !== currentId) return;
      var answerError = err && err.name === "AnswerFailedError"
        ? state.error : "";
      stopVoice();
      state.voice.status = "error";
      state.error = answerError || ((err &&
          err.name === "NotAllowedError")
        ? "Microphone permission পাওয়া যায়নি — browser settings-এ " +
          "mic allow করুন, নইলে text mode চলবে।"
        : "Live voice শুরু হয়নি — Retry voice চাপুন বা text mode চলুক।");
      render();
    });
  }
  function voicePanelHtml() {
    var v = state.voice, html = '<div class="vc-section" id="vc-voice-section">' +
      "<h2>Live voice — Adiba (বাংলা)</h2>" +
      '<div class="vc-card">';
    if (v.status === "live")
      html += '<p class="vc-done">কথা চলছে — বলুন বস, Adiba শুনছেন।</p>';
    else if (v.status === "connecting")
      html += "<p>Voice সংযোগ হচ্ছে…</p>";
    else if (v.status === "unconfigured")
      html += "<p>Live voice এখনো configure হয়নি। Settings-এ " +
        "ElevenLabs key একবার বসালেই চালু হবে। ততক্ষণ নিচে text " +
        "mode-এ সিদ্ধান্ত দেওয়া যাবে।</p>";
    else
      html += "<p>Voice সংযোগ হয়নি — Retry voice চাপলে আবার " +
        "সংযোগ হবে। Microphone permission লাগবে।</p>";
    if (v.status === "live" || v.status === "connecting")
      html += '<div class="vc-mic"><div class="vc-mic-track" role="meter" ' +
        'aria-label="Microphone level" aria-valuemin="0" ' +
        'aria-valuemax="100" aria-valuenow="0">' +
        '<div id="vc-mic-bar" class="vc-mic-bar"></div></div>' +
        '<p id="vc-mic-state" class="vc-mic-state warn">' +
        esc(micStatusText() || "Mic যাচাই হচ্ছে — কিছু বলুন বস…") +
        "</p></div>";
    html += outputPickerHtml();
    html += '<div id="vc-transcript">' + transcriptHtml() + "</div>" +
      '<div class="vc-verdicts">';
    if (v.status === "live") {
      html += '<button class="vc-btn small" data-vc-mute="1">' +
        (v.muted ? "Unmute" : "Mute") + "</button>" +
        '<button class="vc-btn small decline" data-vc-voice-end="1">' +
        "Voice বন্ধ</button>";
    } else if (v.status === "unconfigured") {
      html += '<button class="vc-btn small answer" ' +
        'data-vc-settings="1">Settings-এ key বসান</button>' +
        '<button class="vc-btn small" data-vc-voice-start="1">' +
        "আবার চেষ্টা</button>";
    } else if (v.status !== "connecting") {
      /* Answer-এর পর voice নিজে শুরু হয়; এই বোতাম শুধু
         ব্যর্থতা/refresh-এর পর recovery। */
      html += '<button class="vc-btn small answer" ' +
        'data-vc-voice-start="1">Retry voice</button>';
    }
    return html + "</div></div></div>";
  }

  /* Purpose UI: call কেন — subject/context screen-এই দেখা যাবে,
     agent-ও initiation-এ একই purpose পায়। */
  function purposeHtml(c) {
    var p = c && c.purpose;
    if (!p || (!p.subject && !p.context_summary)) return "";
    var kind = { decision: "সিদ্ধান্তের জন্য call",
                 blocker: "Blocker নিয়ে call",
                 schedule: "নির্ধারিত call",
                 test: "Test call",
                 wakeup: "জরুরি wake-up call" }[p.kind] ||
               "এই call-এর উদ্দেশ্য";
    var html = '<div class="vc-section"><h2>' + esc(kind) + "</h2>" +
      '<div class="vc-card vc-purpose">';
    if (p.subject) html += "<h3>" + esc(p.subject) + "</h3>";
    if (p.context_summary) html += "<p>" + esc(p.context_summary) + "</p>";
    return html + "</div></div>";
  }
  function verdictLabel(v) {
    return { approve: "Approve", reject: "Reject",
             defer: "পরে সিদ্ধান্ত", note: "শুধু note" }[v] || v;
  }
  function decisionCard(d) {
    var tier = d.tier === "tier_c"
      ? '<span class="vc-tier tier_c">TIER C — call-এ শুধু জানানো</span>'
      : '<span class="vc-tier">' + esc(d.tier || "owner") + "</span>";
    var html = '<div class="vc-card">' + tier +
      "<h3>" + esc(d.title) + "</h3>";
    if (d.context) html += "<p>" + esc(d.context) + "</p>";
    if (d.recommendation)
      html += '<p class="vc-rec">সুপারিশ: ' + esc(d.recommendation) + "</p>";
    if (d.risk_note)
      html += '<p class="vc-risk">ঝুঁকি: ' + esc(d.risk_note) + "</p>";
    if (!state.call || state.call.status !== "answered") {
      html += "<p>" + (state.call &&
        (state.call.status === "ringing" ||
         state.call.status === "snoozed")
        ? "Call answer করার পর সিদ্ধান্ত দেওয়া যাবে; Details-এ এখন শুধু summary দেখা যাচ্ছে।"
        : "এই call-এ সিদ্ধান্ত নেওয়া যাবে না; Details-এ শুধু summary দেখা যাচ্ছে।") +
        "</p>";
    } else if (d.tier === "tier_c" || !d.voice_submit_allowed) {
      html += "<p>এই সিদ্ধান্তের approval call-এ নেওয়া হবে না — " +
        "Decision Inbox-এ লিখিত confirm দিতে হবে।</p>";
    } else if (state.confirmKey === d.request_key) {
      html += '<div class="vc-confirm"><p>নিশ্চিত তো বস? “' +
        esc(d.title) + "” — <b>" +
        esc(verdictLabel(state.confirmVerdict)) + "</b></p>" +
        '<input class="vc-note" id="vc-note" aria-label="সিদ্ধান্তের note" ' +
        'placeholder="Note (ঐচ্ছিক)" value="' +
        esc(state.confirmNote) + '">' +
        '<div class="vc-verdicts">' +
        '<button class="vc-btn small answer" data-vc-confirm="1"' +
        (state.busy ? " disabled" : "") + ">হ্যাঁ, confirm</button>" +
        '<button class="vc-btn small" data-vc-cancel="1">বাতিল</button>' +
        "</div></div>";
    } else {
      html += '<div class="vc-verdicts">' +
        ["approve", "reject", "defer"].map(function (v) {
          return '<button class="vc-btn small" data-vc-verdict="' + v +
            '" data-vc-key="' + esc(d.request_key) + '"' +
            (state.busy ? " disabled" : "") + ">" +
            verdictLabel(v) + "</button>";
        }).join("") + "</div>";
    }
    return html + "</div>";
  }

  function briefingHtml(c) {
    var b = c.briefing || {};
    var decisions = c.live_pending_decisions || b.pending_decisions || [];
    var sys = c.live_system || b.system || {};
    var html = "";
    if (state.notice)
      html += '<div class="vc-section"><p class="vc-done">' +
        esc(state.notice) + "</p></div>";
    html += '<div class="vc-section"><h2>Total summary</h2>' +
      '<div class="vc-grid vc-summary-grid">' +
      '<div class="vc-stat"><b>' + decisions.length +
      "</b><span>সিদ্ধান্ত বাকি</span></div>" +
      '<div class="vc-stat"><b>' + (b.open_blockers || []).length +
      "</b><span>Blocker</span></div>" +
      '<div class="vc-stat"><b>' + (sys.running_tasks ?? "—") +
      "</b><span>কাজ চলছে</span></div>" +
      '<div class="vc-stat"><b>' + esc(sys.demo_gate || "LOCKED") +
      "</b><span>Demo Gate</span></div></div></div>";
    html += '<div class="vc-section"><h2>সিদ্ধান্ত বাকি (' +
      decisions.length + ")</h2>";
    html += decisions.length
      ? decisions.map(decisionCard).join("")
      : '<div class="vc-card"><p>কোনো pending decision নেই বস।</p></div>';
    html += "</div>";
    var blockers = b.open_blockers || [];
    html += '<div class="vc-section"><h2>Blocker (' +
      blockers.length + ")</h2>";
    if (blockers.length) {
      html += blockers.map(function (x) {
          return '<div class="vc-card"><h3>' + esc(x.title) + "</h3>" +
            (x.next_action ? "<p>পরের কাজ: " + esc(x.next_action) +
              "</p>" : "") +
            "<p>মালিক: " + esc(x.owner || "—") + "</p></div>";
        }).join("");
    } else {
      html += '<div class="vc-card"><p>কোনো খোলা blocker নেই।</p></div>';
    }
    html += "</div>";
    var projects = b.projects || [];
    html += '<div class="vc-section"><h2>Project অবস্থা</h2>';
    if (projects.length) {
      html += '<div class="vc-card">' + projects.map(function (p) {
          return '<div class="vc-row"><b>' + esc(p.name || p.space_key) +
            "</b><span>চলছে " + p.running + " · সম্পন্ন " +
            p.completed + " / " + p.total + "</span></div>";
        }).join("") + "</div>";
    } else {
      html += '<div class="vc-card"><p>Project তথ্য এখন নেই।</p></div>';
    }
    html += "</div>";
    html += '<div class="vc-section"><h2>System</h2><div class="vc-grid">' +
      '<div class="vc-stat"><b>' + (sys.running_tasks ?? "—") +
      "</b><span>কাজ চলছে</span></div>" +
      '<div class="vc-stat"><b>' + (sys.open_blockers ?? "—") +
      "</b><span>খোলা blocker</span></div>" +
      '<div class="vc-stat"><b>' + (sys.mama_gate_open ?? "—") +
      "</b><span>Mama gate-এ</span></div>" +
      '<div class="vc-stat"><b>' + esc(sys.demo_gate || "LOCKED") +
      "</b><span>Demo Gate</span></div></div></div>";
    return html;
  }

  function iconSvg(name) {
    var paths = {
      phone: '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.79 19.79 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/>',
      mic: '<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><path d="M12 19v3"/>',
      micOff: '<path d="m2 2 20 20"/><path d="M18.89 13.23A7.12 7.12 0 0 0 19 12v-2"/><path d="M5 10v2a7 7 0 0 0 12 5"/><path d="M15 9.34V5a3 3 0 0 0-5.68-1.33"/><path d="M9 9v3a3 3 0 0 0 5.12 2.12"/><path d="M12 19v3"/>',
      info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
      clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
      speaker: '<path d="M11 5 6 9H2v6h4l5 4V5Z"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>',
      back: '<path d="m15 18-6-6 6-6"/>',
      settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9 17 7M7 17l-2.1 2.1"/>'
    };
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" ' +
      'aria-hidden="true">' + (paths[name] || paths.info) + "</svg>";
  }
  function avatarHtml(small) {
    return '<div class="vc-avatar' + (small ? " small" : "") +
      avatarStateClass() + '"' +
      (small ? ' data-vc-avatar-small="1"' : "") +
      '><img src="/adiba-avatar.webp" alt="Adiba live avatar"></div>';
  }
  function controlHtml(opts) {
    return '<button type="button" class="vc-control ' +
      (opts.kind || "") + '" ' + (opts.attrs || "") +
      (opts.disabled ? " disabled" : "") +
      ' aria-label="' + esc(opts.label) + '">' +
      '<span class="vc-control-icon">' + iconSvg(opts.icon) + "</span>" +
      '<span class="vc-control-label">' + esc(opts.label) +
      "</span></button>";
  }
  function callStatusText(c) {
    var snooze = c.snooze_until ? " — " +
      new Date(c.snooze_until).toLocaleTimeString("bn-BD",
        { hour: "numeric", minute: "2-digit" }) : "";
    return {
      ringing: "Adiba call করছেন…",
      snoozed: "পরে আবার ডাকা হবে" + snooze,
      answered: state.voice.status === "live"
        ? "Live voice চলছে" :
        state.voice.status === "connecting"
          ? "Voice সংযোগ হচ্ছে…" : "Call ধরা হয়েছে",
      declined: "Call প্রত্যাখ্যান করা হয়েছে",
      missed: "Call মিস হয়েছে — বিষয়টা Needs Action-এ থাকবে",
      completed: "Call শেষ",
      failed: "Call ব্যর্থ"
    }[c.status] || c.status;
  }
  function callControlsHtml(c) {
    var ringing = c.status === "ringing" || c.status === "snoozed";
    var answered = c.status === "answered";
    var html = '<div class="vc-controls">';
    if (ringing) {
      html += controlHtml({ label: "Decline", icon: "phone",
        kind: "decline", attrs: 'data-vc-act="decline"',
        disabled: state.busy });
      html += controlHtml({ label: "Later", icon: "clock",
        attrs: 'data-vc-act="later"', disabled: state.busy });
      html += controlHtml({ label: "Details", icon: "info",
        attrs: 'data-vc-details-open="1"' });
      html += controlHtml({ label: "Answer", icon: "phone",
        kind: "answer", attrs: 'data-vc-act="answer"',
        disabled: state.busy });
      html += '</div><div class="vc-snooze">' +
        '<button class="vc-btn small" data-vc-snooze="30">৩০ মিনিট পরে</button>' +
        '<button class="vc-btn small" data-vc-snooze="120">২ ঘণ্টা পরে</button>' +
        "</div>";
      return html;
    }
    if (answered) {
      if (state.voice.status === "live") {
        html += controlHtml({
          label: state.voice.muted ? "Unmute" : "Mute",
          icon: state.voice.muted ? "micOff" : "mic",
          kind: state.voice.muted ? "active" : "",
          attrs: 'data-vc-mute="1"' });
        html += controlHtml({ label: "Audio", icon: "speaker",
          attrs: 'data-vc-audio-open="1"' });
      } else if (state.voice.status === "unconfigured") {
        html += controlHtml({ label: "Settings", icon: "settings",
          attrs: 'data-vc-settings="1"' });
        html += controlHtml({ label: "Retry voice", icon: "mic",
          kind: "answer", attrs: 'data-vc-voice-start="1"' });
      } else {
        html += controlHtml({
          label: state.voice.status === "connecting"
            ? "Connecting" : "Retry voice",
          icon: "mic", kind: "answer",
          attrs: 'data-vc-voice-start="1"',
          disabled: state.voice.status === "connecting" });
        html += controlHtml({ label: "Audio", icon: "speaker",
          attrs: 'data-vc-audio-open="1"' });
      }
      html += controlHtml({ label: "Details", icon: "info",
        attrs: 'data-vc-details-open="1"' });
      html += controlHtml({ label: "End", icon: "phone",
        kind: "decline", attrs: 'data-vc-act="end"',
        disabled: state.busy });
      html += '</div><div class="vc-secondary-actions">' +
        '<button class="vc-btn small" data-vc-act="later"' +
        (state.busy ? " disabled" : "") + ">Later</button></div>";
      return html;
    }
    html += controlHtml({ label: "Details", icon: "info",
      attrs: 'data-vc-details-open="1"' });
    html += controlHtml({ label: "Dashboard", icon: "back",
      attrs: 'data-vc-close="1"' });
    return html + "</div>";
  }
  function detailsHtml(c) {
    var answered = c.status === "answered";
    var html = '<div class="vc-wrap vc-details-wrap">' +
      '<div class="vc-details-head">' +
      '<button type="button" class="vc-back" ' +
      'data-vc-details-close="1" aria-label="Back to call">' +
      iconSvg("back") + "<span>Call</span></button>" +
      '<div class="vc-details-person">' + avatarHtml(true) +
      '<div><div class="vc-details-name">Adiba</div>' +
      '<div class="vc-details-status">' + esc(callStatusText(c)) +
      ' <span class="vc-call-timer">' + esc(callTimerText(c)) +
      "</span></div></div></div>" +
      (answered
        ? '<button type="button" class="vc-end-small" ' +
          'data-vc-act="end"' + (state.busy ? " disabled" : "") +
          ">End</button>" : "") +
      "</div>" +
      '<div class="vc-details-title"><h1>Call details</h1>' +
      "<p>" + (answered
        ? "Call চলতে থাকবে — Details দেখলেও voice বন্ধ হবে না।"
        : "Call-এর total summary এক জায়গায়।") + "</p></div>" +
      ((c.status === "ringing" || c.status === "snoozed")
        ? '<div class="vc-details-actions">' +
          '<button class="vc-btn small answer" data-vc-act="answer"' +
          (state.busy ? " disabled" : "") + ">Answer</button>" +
          '<button class="vc-btn small decline" data-vc-act="decline"' +
          (state.busy ? " disabled" : "") + ">Decline</button>" +
          '<button class="vc-btn small" data-vc-act="later"' +
          (state.busy ? " disabled" : "") + ">Later</button></div>"
        : "");
    if (state.error)
      html += '<p class="vc-err vc-details-error" role="alert">' +
        esc(state.error) + "</p>";
    html += purposeHtml(c);
    if (answered) html += voicePanelHtml();
    html += briefingHtml(c);
    html += '<p class="vc-foot">Live voice ElevenLabs (বাংলা); ' +
      "ব্যর্থ হলে text mode fallback। Tier C সিদ্ধান্ত call-এ " +
      "approval নয়, শুধু জানানো — Decision Inbox-এ লিখিত confirm।</p></div>";
    return html;
  }
  function renderLoading() {
    if (!overlay) return;
    overlay.className = "vc-call-mode";
    overlay.innerHTML = '<div class="vc-wrap vc-call-wrap">' +
      '<div class="vc-hero">' + avatarHtml(false) +
      '<h1 class="vc-name">Adiba</h1>' +
      '<p class="vc-state">Call আসছে…</p></div></div>';
  }
  function focusKey(el) {
    if (!el || !overlay || !overlay.contains(el)) return null;
    if (el.id) return "#" + el.id;
    var attrs = ["data-vc-act", "data-vc-details-open",
      "data-vc-details-close", "data-vc-audio-open", "data-vc-mute",
      "data-vc-voice-start", "data-vc-voice-end", "data-vc-confirm",
      "data-vc-cancel", "data-vc-verdict", "data-vc-snooze",
      "data-vc-close", "data-vc-login", "data-vc-settings",
      "data-vc-retry"];
    for (var i = 0; i < attrs.length; i++) {
      var v = el.getAttribute && el.getAttribute(attrs[i]);
      if (v) return "[" + attrs[i] + '="' + v + '"]' +
        (attrs[i] === "data-vc-verdict"
          ? '[data-vc-key="' + el.getAttribute("data-vc-key") + '"]'
          : "");
    }
    return null;
  }
  function render() {
    if (!overlay) return;
    var prevFocus = focusKey(document.activeElement);
    var prevScroll = overlay.scrollTop;
    var prevSel = null;
    if (document.activeElement &&
        document.activeElement.id === "vc-note")
      prevSel = document.activeElement.selectionStart;
    function restoreFocus() {
      if (prevFocus) {
        var el = overlay.querySelector(prevFocus);
        if (el) {
          el.focus({ preventScroll: true });
          if (prevSel != null && el.setSelectionRange)
            try { el.setSelectionRange(prevSel, prevSel); } catch (e) {}
        }
      }
      if (state.detailsOpen) overlay.scrollTop = prevScroll;
    }
    if (state.error === "login") {
      overlay.className = "vc-call-mode";
      overlay.innerHTML = '<div class="vc-wrap vc-call-wrap">' +
        '<div class="vc-hero">' + avatarHtml(false) +
        '<h1 class="vc-name">Adiba</h1>' +
        '<p class="vc-subject">বস, call ধরতে আগে login করুন — ' +
        "login হলেই এই call screen-এ ফিরে আসবেন।</p></div>" +
        '<div class="vc-controls">' +
        controlHtml({ label: "Login", icon: "phone", kind: "answer",
          attrs: 'data-vc-login="1"' }) +
        "</div></div>";
      bind(); restoreFocus(); return;
    }
    var c = state.call;
    if (!c) {
      if (state.error) {
        overlay.className = "vc-call-mode";
        overlay.innerHTML = '<div class="vc-wrap vc-call-wrap">' +
          '<div class="vc-hero">' + avatarHtml(false) +
          '<h1 class="vc-name">Adiba</h1>' +
          '<p class="vc-err" role="alert">' + esc(state.error) +
          "</p></div>" + '<div class="vc-controls">' +
          controlHtml({ label: "Retry", icon: "phone", kind: "answer",
            attrs: 'data-vc-retry="1"' }) +
          controlHtml({ label: "Dashboard", icon: "back",
            attrs: 'data-vc-close="1"' }) +
          "</div></div>";
        bind(); restoreFocus(); return;
      }
      renderLoading(); return;
    }
    if (state.detailsOpen) {
      overlay.className = "vc-details-mode";
      overlay.innerHTML = detailsHtml(c);
      bind(); bindOutputPicker(); updateMicUi(); updateCallTimer();
      restoreFocus();
      return;
    }
    overlay.className = "vc-call-mode";
    var timer = callTimerText(c);
    var voiceNote = "";
    if (c.status === "answered") {
      if (state.voice.status === "live")
        voiceNote = micStatusText();
      else if (state.voice.status === "connecting")
        voiceNote = "Microphone ও voice সংযোগ হচ্ছে…";
      else if (state.voice.status === "unconfigured")
        voiceNote = "Live voice configure হয়নি — Settings থেকে key বসান।";
      else
        voiceNote = "Voice সংযোগ হয়নি — Retry voice চাপুন।";
    }
    var html = '<div class="vc-wrap vc-call-wrap">' +
      '<div class="vc-top"><span class="vc-badge' +
      (c.source === "test" ? " test" : "") + '">' +
      (c.source === "test" ? "TEST CALL" : "ADIBA CALL") +
      "</span></div>" +
      '<div class="vc-hero">' + avatarHtml(false) +
      '<h1 class="vc-name">Adiba</h1>' +
      '<p class="vc-subject">' + esc(c.subject) + "</p>" +
      '<p class="vc-state" aria-live="polite">' +
      esc(callStatusText(c)) +
      (timer ? ' · <span class="vc-call-timer">' + esc(timer) +
        "</span>" : '<span class="vc-call-timer"></span>') + "</p>" +
      (voiceNote ? '<p class="vc-voice-note" aria-live="polite">' +
        esc(voiceNote) + "</p>" : "") +
      (state.error ? '<p class="vc-err" role="alert">' +
        esc(state.error) + "</p>" : "") +
      "</div>" + callControlsHtml(c) +
      '<p class="vc-foot vc-call-foot">Details-এ total summary, ' +
      "decision, blocker, project ও system অবস্থা পাবেন।</p></div>";
    overlay.innerHTML = html;
    bind();
    updateMicUi();
    updateCallTimer();
    restoreFocus();
  }
  function bind() {
    if (!overlay) return;
    overlay.querySelectorAll("[data-vc-act]").forEach(function (b) {
      b.addEventListener("click", function () {
        var a = b.getAttribute("data-vc-act");
        if (a === "answer") answerAndStartVoice();
        else if (a === "later")
          act(a, { snooze_minutes: 30 }).then(function (ok) {
            if (ok) close(); /* snoozed — panel বন্ধ, পরে আবার ডাক */
          });
        else act(a);
      });
    });
    overlay.querySelectorAll("[data-vc-snooze]").forEach(function (b) {
      b.addEventListener("click", function () {
        act("later", { snooze_minutes:
          parseInt(b.getAttribute("data-vc-snooze"), 10) })
          .then(function (ok) { if (ok) close(); });
      });
    });
    overlay.querySelectorAll("[data-vc-details-open]").forEach(
      function (b) {
        b.addEventListener("click", function () {
          state.detailsOpen = true; render();
          if (overlay) overlay.scrollTop = 0;
        });
      });
    overlay.querySelectorAll("[data-vc-audio-open]").forEach(
      function (b) {
        b.addEventListener("click", function () {
          state.detailsOpen = true; render();
          var sec = document.getElementById("vc-voice-section");
          if (sec) sec.scrollIntoView({ block: "start" });
        });
      });
    overlay.querySelectorAll("[data-vc-details-close]").forEach(
      function (b) {
        b.addEventListener("click", function () {
          state.detailsOpen = false; render();
          if (overlay) overlay.scrollTop = 0;
        });
      });
    overlay.querySelectorAll("[data-vc-verdict]").forEach(function (b) {
      b.addEventListener("click", function () {
        state.confirmKey = b.getAttribute("data-vc-key");
        state.confirmVerdict = b.getAttribute("data-vc-verdict");
        state.confirmNote = "";
        state.error = ""; render();
        var noteEl = document.getElementById("vc-note");
        if (noteEl) noteEl.focus({ preventScroll: true });
      });
    });
    var vsBtn = overlay.querySelector("[data-vc-voice-start]");
    if (vsBtn) vsBtn.addEventListener("click", function () {
      startVoice();
    });
    var veBtn = overlay.querySelector("[data-vc-voice-end]");
    if (veBtn) veBtn.addEventListener("click", function () {
      stopVoice(); state.voice.status = "idle"; render();
    });
    var muteBtn = overlay.querySelector("[data-vc-mute]");
    if (muteBtn) muteBtn.addEventListener("click", function () {
      state.voice.muted = !state.voice.muted; render();
    });
    var setBtn = overlay.querySelector("[data-vc-settings]");
    if (setBtn) setBtn.addEventListener("click", function () {
      close(); location.hash = "#/settings";
    });
    var noteInput = overlay.querySelector("#vc-note");
    if (noteInput) noteInput.addEventListener("input", function () {
      state.confirmNote = noteInput.value;
    });
    var confirmBtn = overlay.querySelector("[data-vc-confirm]");
    if (confirmBtn) confirmBtn.addEventListener("click", function () {
      submitDecision(state.confirmKey, state.confirmVerdict,
                     state.confirmNote.trim());
    });
    var cancelBtn = overlay.querySelector("[data-vc-cancel]");
    if (cancelBtn) cancelBtn.addEventListener("click", function () {
      state.confirmKey = null; state.confirmVerdict = null;
      state.confirmNote = ""; render();
    });
    var retryBtn = overlay.querySelector("[data-vc-retry]");
    if (retryBtn) retryBtn.addEventListener("click", function () {
      state.error = ""; renderLoading(); load();
    });
    var closeBtn = overlay.querySelector("[data-vc-close]");
    if (closeBtn) closeBtn.addEventListener("click", function () {
      var wasRoute = !!routeCallId();
      close();
      if (wasRoute) location.hash = "#/home";
    });
    var loginBtn = overlay.querySelector("[data-vc-login]");
    if (loginBtn) loginBtn.addEventListener("click", function () {
      /* Login শেষ হলেই এই call-এ ফেরত: pending id রেখে home-এ
         যাই, session valid হলেই নিজে call screen খুলবে। */
      try { sessionStorage.setItem("vc-pending-call", currentId); }
      catch (e) {}
      close();
      location.hash = "#/home";
      watchPendingCall();
    });
  }

  var pendingTimer = null;
  function watchPendingCall() {
    if (pendingTimer) return;
    var tries = 0;
    pendingTimer = setInterval(function () {
      var id = null;
      try { id = sessionStorage.getItem("vc-pending-call"); } catch (e) {}
      if (!id || ++tries > 100) {
        clearInterval(pendingTimer); pendingTimer = null; return;
      }
      api("/api/v1/voice-calls/" + id).then(function (r) {
        if (r.ok) {
          try { sessionStorage.removeItem("vc-pending-call"); }
          catch (e) {}
          clearInterval(pendingTimer); pendingTimer = null;
          location.hash = "#/call/" + id;
        }
      }).catch(function () {});
    }, 3000);
  }

  var lastPageHash = null;
  function onRoute() {
    var id = routeCallId();
    if (id) {
      if (id !== currentId) open(id);
      /* Incoming call link (#/call/<id>): Alex যে page-এ ছিলেন
         সেটাই পেছনে ফিরিয়ে আনি — panel docked, page অটুট।
         Fresh load-এ lastPageHash নেই, তখন home-ই পেছনে থাকে। */
      if (lastPageHash && lastPageHash !== location.hash)
        location.hash = lastPageHash;
    } else {
      lastPageHash = location.hash || "#/home";
      /* Call চলাকালে অন্য page-এ গেলে voice/panel বন্ধ নয়।
         শুধু শেষ হওয়া call-এর panel navigation-এ নিজে বন্ধ হয়। */
      if (overlay && state.call &&
          ["completed", "declined", "missed", "failed"]
            .indexOf(state.call.status) >= 0)
        close();
    }
    fab(); /* panel খোলা থাকলে hidden, নইলে দৃশ্যমান */
  }
  window.addEventListener("hashchange", onRoute);
  /* Device বদল (Bluetooth connect/disconnect): output তালিকা
     refresh; mic track শেষ হলে track.onended সৎ অবস্থা দেখায়। */
  if (navigator.mediaDevices &&
      navigator.mediaDevices.addEventListener)
    navigator.mediaDevices.addEventListener("devicechange",
      function () { if (overlay) refreshOutputs(); });
  if (document.readyState === "loading")
    document.addEventListener("DOMContentLoaded", onRoute);
  else onRoute();
})();
