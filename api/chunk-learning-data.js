/* chunk-learning-data.js — lazy route chunk (code-split 2026-12-06).
   Planning: teams/frontend/DASHBOARD-CODE-SPLIT-PLANNING-2026-12-06.md
   Shudhu #/learning route-e load hoy (core loader loadRouteChunk);
   core dashboard.js-e ei data+page logic nei, cold load halka.
   Slice A (2026-12-06): page logic-o ekhane, core-e gate/stub.
   Nicher marker-er majher block dashboard.js theke verbatim
   sorano — data bodlale ei file-ei bodlao, core-e noy.
   Classic script, CSP script-src 'self' ottut. */
(function(){
"use strict";
/*__CHUNK_DATA_START__*/
const LEARNING_UPDATED="2026-12-06";
const LEARNING_TOPICS=[
 {key:"learn-orchestration",cat:"mastery",icon:"network",
  level:"Level 1 · Core",team:"research",effort:"1 week · 3 sessions",
  title:"Multi-agent orchestration — who does what, in parallel",
  why:"Your system already runs 30+ teams. The skill is splitting work into independent pieces, running them in parallel, and verifying each output — that is where speed comes from.",
  learn:"Supervisor vs swarm patterns, task packets, handoff contracts, when NOT to delegate.",
  takeaways:["Split work into independent pieces first","Every handoff needs a contract + evidence","Parallel only where files do not collide"],
  action:"Research: audit our orchestration vs best practice, propose 3 upgrades with evidence"},
 {key:"learn-mcp",cat:"mastery",icon:"link",
  level:"Level 1 · Core",team:"backend",effort:"3–4 days · hands-on",
  title:"MCP — giving agents tools and data safely",
  why:"MCP is how agents reach your DB, Brain and devices with scoped permissions instead of raw access. You already use it; knowing it deeply means safer, wider automation.",
  learn:"Servers, tools, resources, scoped tokens, read vs write doors.",
  takeaways:["Tools = actions, resources = data, prompts = templates","Scope every door: read vs write","Least privilege, always logged"],
  action:"Backend: MCP surface audit — every door scoped, logged, least-privilege"},
 {key:"learn-evals",cat:"mastery",icon:"flask",
  level:"Level 2 · Advanced",team:"qa-scientific-validation",
  effort:"1 week · build + measure",
  title:"Evals — proving an agent actually got better",
  why:"Without evals, every prompt or model change is a guess. With evals, mentor fidelity, extraction quality and dashboard work become measurable.",
  learn:"Golden sets, blind double-labeling, kappa, regression suites for agents.",
  takeaways:["Golden set before any prompt change","Blind double-labeling beats opinion","Regression suite runs on every change"],
  action:"QA: build an eval set for mentor extraction + dashboard changes"},
 {key:"learn-memory",cat:"mastery",icon:"brain",
  level:"Level 2 · Advanced",team:"knowledge-documentation",
  effort:"4–5 days · test-driven",
  title:"Memory & RAG — agents that remember correctly",
  why:"Your Second Brain is the memory. Retrieval quality decides whether Adiba answers from evidence or from vibes.",
  learn:"Chunking, embeddings, hybrid search, memory decay, source citation.",
  takeaways:["Retrieval quality = answer quality","Cite the source, every time","Old memory must decay, not pile up"],
  action:"Knowledge: Brain retrieval quality test with 30 real questions"},
 {key:"learn-guardrails",cat:"mastery",icon:"shield",
  level:"Level 2 · Advanced",team:"security",effort:"3 days · red-team",
  title:"Guardrails & human-in-the-loop — autonomy with brakes",
  why:"Tier C, kill-switch and approval gates are your brakes. Advanced systems make brakes automatic: policy checks before action, not after.",
  learn:"Policy-as-code, approval tiers, audit trails, prompt-injection defence.",
  takeaways:["Check policy before action, not after","Approval tiers by risk, not habit","Every action leaves an audit trail"],
  action:"Security: prompt-injection test pack for mentor transcripts and web sources"},
 {key:"learn-cost",cat:"mastery",icon:"chart",
  level:"Level 3 · Operator",team:"devops-infrastructure",
  effort:"2–3 days · numbers first",
  title:"Cost, latency & routing — the right model/device per job",
  why:"Heavy work on VPS, coordination on VM, small models for small jobs — routing is money and speed at the same time.",
  learn:"Model tiers, caching, batching, queue design, load-based routing.",
  takeaways:["Right model size per job saves real money","Cache and batch before scaling up","Route by load, not by habit"],
  action:"DevOps: weekly cost/latency report per team with routing recommendations"}
];
/* Watch & learn: prottekta video ID 2026-12-05 web search-e ekadhik
   source-e verified (report-e source list). Duration jana thaklei
   lekha, na janle faka — banano somoy noy. */
const LEARNING_VIDEOS=[
 {key:"vid-build-skills",cat:"video",icon:"play",team:"research",
  videoId:"CEvIs9y1uog",duration:"",level:"Watch · New 2026-12-06",
  effort:"One sitting · with notes",
  title:"Don't Build Agents, Build Skills Instead — Barry Zhang & Mahesh Murag, Anthropic",
  url:"https://www.youtube.com/watch?v=CEvIs9y1uog",
  why:"The primary-source case behind our own skill system: one general agent plus packaged domain expertise, instead of rebuilding an agent per domain. The viral 'Anthropic killed agents' claim is clickbait — the real argument is skills plus verification.",
  learn:"Skills as composable procedural-knowledge folders, metadata-first progressive disclosure, and how loop, runtime, MCP and skills divide the work.",
  takeaways:["Skills = composable procedural knowledge folders","Metadata-first progressive disclosure saves context","Loop reasons, runtime executes, MCP connects, skills guide"],
  action:"Research: audit our top 5 custom skills against the progressive-disclosure rule — report only"},
 {key:"vid-software-changing",cat:"video",icon:"play",team:"research",
  videoId:"LCEmiRjPEtQ",duration:"39:31",level:"Watch · Start here",
  effort:"40 min · one sitting",
  title:"Software Is Changing (Again) — Andrej Karpathy, YC",
  url:"https://www.youtube.com/watch?v=LCEmiRjPEtQ",
  why:"Software 3.0: prompts are programs, LLMs are the new computer. The clearest map of where your whole system sits — and why partial autonomy beats flashy full autonomy.",
  learn:"Software 1.0 → 2.0 → 3.0, autonomy sliders, building for agents as users.",
  takeaways:["English is now a programming language","Build Iron Man suits, not robots","This is the decade of agents, not the year"],
  action:"Research: Software 3.0 talk — 5 ideas to apply to our dashboard and teams"},
 {key:"vid-intro-llms",cat:"video",icon:"play",team:"research",
  videoId:"zjkBMFhNj_g",duration:"59:48",level:"Watch · Foundations",
  effort:"1 hour · one sitting",
  title:"Intro to Large Language Models — Andrej Karpathy",
  url:"https://www.youtube.com/watch?v=zjkBMFhNj_g",
  why:"The one-hour foundation: what an LLM really is, how it is trained, where it hallucinates, and the security challenges — jailbreaks and prompt injection included.",
  learn:"Pretraining vs fine-tuning, scaling laws, tool use, LLM security.",
  takeaways:["An LLM is weights + a small runtime","Hallucination is built into the design","Prompt injection is a real attack surface"],
  action:"Research: Intro to LLMs — summary mapped to our guardrails and evals"},
 {key:"vid-mcp-anthropic",cat:"video",icon:"play",team:"backend",
  videoId:"CQywdSdi5iA",duration:"",level:"Watch · MCP",
  effort:"One sitting · with notes",
  title:"The Model Context Protocol (MCP) — Anthropic deep dive",
  url:"https://www.youtube.com/watch?v=CQywdSdi5iA",
  why:"MCP explained by its creators at Anthropic: what it is, why it exists, and what is next. Directly relevant to every door between your agents, DB and Brain.",
  learn:"Tools, resources, prompts; host/client/server; where MCP is heading.",
  takeaways:["MCP standardises model ↔ tool connection","Three primitives: tools, resources, prompts","One protocol replaces N×M custom glue"],
  action:"Backend: MCP deep dive — what we should adopt next in our doors"},
 {key:"vid-mcp-origins",cat:"video",icon:"play",team:"research",
  videoId:"x-8pBqWiTzk",duration:"",level:"Watch · MCP",
  effort:"One sitting",
  title:"MCP: Origins and Requests for Startups — Theodora Chu, Anthropic",
  url:"https://www.youtube.com/watch?v=x-8pBqWiTzk",
  why:"The origin story from Anthropic's MCP product manager: the copy-paste problem MCP was built to kill, and where the ecosystem opportunities are.",
  learn:"Why MCP was created, ecosystem direction, startup-grade use cases.",
  takeaways:["Born from copy-pasting context by hand","Ecosystem is the product","Early movers set the patterns"],
  action:"Research: MCP origins talk — ecosystem moves worth copying early"},
 {key:"vid-how-i-use-llms",cat:"video",icon:"play",team:"research",
  videoId:"EWvNQjAaOHw",duration:"2:11:00",level:"Watch · Practical",
  effort:"2 hours · or chapter by chapter",
  title:"How I Use LLMs — Andrej Karpathy",
  url:"https://www.youtube.com/watch?v=EWvNQjAaOHw",
  why:"Karpathy's own daily workflow: model choice, thinking models, tool use, voice, documents, vibe coding. Practical habits you can copy into how you run Adiba.",
  learn:"When to use thinking models, search + interpreter tools, context habits.",
  takeaways:["Match the model to the task","Verify numbers with tools, not vibes","Voice + documents beat typing prompts"],
  action:"Research: How I Use LLMs — habits to build into Alex + Adiba workflow"},
 {key:"vid-deep-dive-llms",cat:"video",icon:"play",team:"research",
  videoId:"7xTGNNLPyMI",duration:"3:31:24",level:"Watch · Deep dive",
  effort:"3.5 hours · chapter by chapter",
  title:"Deep Dive into LLMs like ChatGPT — Andrej Karpathy",
  url:"https://www.youtube.com/watch?v=7xTGNNLPyMI",
  why:"The full stack, honestly explained: pretraining data, tokenization, inference, fine-tuning, RLHF. After this, no AI claim will fool you.",
  learn:"Training pipeline end to end, model psychology, practical usage tips.",
  takeaways:["Tokenization explains model blind spots","Post-training makes the assistant","Read model behaviour like a psychology"],
  action:"Research: Deep Dive into LLMs — chapter notes for the knowledge base"}
];
const LEARNING_DISCOVERIES=[
 {key:"disc-orca",kind:"GitHub",cat:"github",icon:"network",team:"research",
  effort:"45 min explore",
  title:"Orca (stablyai/orca) — agent fleet workspace",
  url:"https://github.com/stablyai/orca",
  why:"The biggest open-source reference for our parallel-agent problem: CLI agents side by side, each in an isolated git worktree, on your own subscriptions, with remote/VPS runtime and Bots with Markdown memory. MIT, TypeScript; breakout growth reported early December 2026. Caution: bots default to Full access — its own security docs warn to switch externally reachable bots to Ask-for-approval. Study only; install or account connection is a separate decision.",
  takeaways:["Parallel CLI agents, isolated git worktrees","Fleet visibility in one workspace","Bots default Full access — approval mode first"],
  action:"Research: compare Orca fleet/worktree model vs our board and Jamal routing — gap note only, no install"},
 {key:"disc-node9",kind:"GitHub",cat:"github",icon:"shield",team:"security",
  effort:"45 min explore",
  title:"Node9 — access control for coding agents",
  url:"https://github.com/node9-ai/node9-proxy",
  why:"'Sudo for AI agents': every tool call is allowed, reviewed or blocked before execution — credential jail, destructive git/SQL/shell held for review, MCP tool pinning, audit log. See / Guard / Prove modes with an OWASP Agentic Top 10 report. It is the tool-call-level version of our Tier C gates and board evidence.",
  takeaways:["Allow / review / block before execution","Credential jail + MCP tool pinning","Audit log across every agent"],
  action:"Security: map Node9 allow/review/block onto our Tier C and destructive-command guard — design note only, no install"},
 {key:"disc-mcp",kind:"GitHub",cat:"github",icon:"link",team:"research",
  effort:"45 min explore",
  title:"Model Context Protocol (official)",
  url:"https://github.com/modelcontextprotocol",
  why:"The standard your Brain/DB doors already follow — new servers and patterns land here first.",
  takeaways:["Official servers and SDKs","New patterns land here first","Check before building custom glue"],
  action:"Research: review new MCP servers that fit our system, shortlist with risk notes"},
 {key:"disc-langgraph",kind:"GitHub",cat:"github",icon:"network",
  team:"research",effort:"1 hour explore",
  title:"LangGraph — agent workflows as graphs",
  url:"https://github.com/langchain-ai/langgraph",
  why:"Stateful multi-step agent flows with checkpoints — relevant to mentor pipeline and Mama gates.",
  takeaways:["State + checkpoints for long flows","Human-in-the-loop as a graph node","Compare before adopting anything"],
  action:"Research: LangGraph vs our current workflow — adopt, adapt or reject with reasons"},
 {key:"disc-autogen",kind:"GitHub · Archived",cat:"github",icon:"users",
  team:"research",effort:"15 min read",
  title:"AutoGen (Microsoft) — ARCHIVED 2026-11-20, successor: Microsoft Agent Framework",
  url:"https://github.com/microsoft/autogen",
  why:"Correction, 2026-12-06: microsoft/autogen was archived on 2026-11-20 — no bug or security fixes, production use advised against. Microsoft Agent Framework 1.0 is the successor and a migration guide exists. Kept here as history, not as a current recommendation.",
  takeaways:["Archived — no fixes, not for production","Successor: Microsoft Agent Framework","Framework lifecycle is a skill too"],
  action:"Backend: check for any AutoGen dependency in our stack — grep and report, no migration without planning"},
 {key:"disc-browser-use",kind:"GitHub",cat:"github",icon:"monitor",
  team:"research",effort:"45 min explore",
  title:"browser-use — agents that operate browsers",
  url:"https://github.com/browser-use/browser-use",
  why:"Browser automation for research and monitoring tasks your teams do by hand today.",
  takeaways:["Agents driving real browsers","Safe tasks only, no account actions","Pilot small, measure honestly"],
  action:"Research: browser-use pilot scope — safe tasks only, no account actions"},
 {key:"disc-mem0",kind:"GitHub",cat:"github",icon:"brain",
  team:"knowledge-documentation",effort:"45 min compare",
  title:"Mem0 — memory layer for agents",
  url:"https://github.com/mem0ai/mem0",
  why:"Compare against our Second Brain approach for long-term agent memory.",
  takeaways:["Memory as a product layer","Benchmark against our Brain","Trial small before any switch"],
  action:"Knowledge: Mem0 vs Second Brain comparison with a small trial plan"},
 {key:"disc-cookbook",kind:"GitHub",cat:"github",icon:"book",
  team:"research",effort:"30 min browse",
  title:"Anthropic Cookbook — practical agent recipes",
  url:"https://github.com/anthropics/anthropic-cookbook",
  why:"Worked examples for tool use, evals and agent patterns from the model maker.",
  takeaways:["Worked examples, not theory","Tool use + eval recipes","Steal patterns, not code blindly"],
  action:"Research: pick 3 cookbook recipes that upgrade our teams, with trial plan"},
 {key:"disc-karpathy",kind:"YouTube channel",cat:"video",icon:"teacher",
  team:"research",effort:"Browse · pick one video",
  title:"Andrej Karpathy — deep, clear AI explanations",
  url:"https://www.youtube.com/@AndrejKarpathy",
  why:"Best first-principles teaching on LLMs and agents; your Karpathy guidelines skill comes from his thinking. His key videos are embedded above in Watch & learn.",
  takeaways:["First principles, no hype","Embedded picks are in Watch & learn","New video = learning candidate"],
  action:"Research: Karpathy latest relevant video — summary + what we should adopt"},
 {key:"disc-anthropic-multi",kind:"Article",cat:"article",icon:"scroll",
  team:"research",effort:"25 min read",
  title:"Anthropic — how we built our multi-agent research system",
  url:"https://www.anthropic.com/research/multi-agent-research-system",
  why:"Production orchestrator-worker design from the model maker — directly maps to Adiba → Jamal → teams.",
  takeaways:["Orchestrator-worker in production","Parallel subagents, real numbers","Maps straight onto Adiba → teams"],
  action:"Research: Orchestration Playbook v1 from this article, mapped to our workflows"},
 {key:"disc-tradingagents",kind:"GitHub",cat:"github",icon:"chart",
  team:"research",effort:"1 hour study",
  title:"TradingAgents — multi-agent trading architecture study",
  url:"https://github.com/TauricResearch/TradingAgents",
  why:"Debate/risk-team architecture for trading agents. Study only — no signal, no trade, Demo Gate stays LOCKED.",
  takeaways:["Debate + risk-team architecture","Study only — Demo Gate LOCKED","Steal structure, never signals"],
  action:"Research: TradingAgents architecture study — what fits mentor cloning, what does not"},
 {key:"disc-promptfoo",kind:"GitHub",cat:"github",icon:"shield",
  team:"security",effort:"45 min explore",
  title:"promptfoo — evals & red-teaming for agents",
  url:"https://github.com/promptfoo/promptfoo",
  why:"Systematic eval and prompt-injection testing for the pipelines that read transcripts and web pages.",
  takeaways:["Evals + red-teaming in one tool","Prompt-injection test packs","Shadow mode first, always"],
  action:"Security: promptfoo red-team pack v1 in shadow mode, pass/fail report"},
 {key:"disc-yannic",kind:"YouTube channel",cat:"video",icon:"teacher",
  team:"research",effort:"Browse · pick one video",
  title:"Yannic Kilcher — paper reviews that matter",
  url:"https://www.youtube.com/@YannicKilcher",
  why:"Filters new AI research down to what is real and usable.",
  takeaways:["Papers filtered to what is real","Saves hours of reading","Trading-agent relevance check"],
  action:"Research: this week's paper reviews — anything for trading agents?"}
];
/* Trending (Alex add 2026-12-05 23:05): AI/tech industry viral +
   informative ja Boss-er jana dorkar. Research team weekly refresh,
   link web-verified (teams/research/ALEX-LEARNING-TRENDING-2026-12-05.md). */
const LEARNING_TRENDING=[
 {key:"trend-autogen-archived",kind:"Trending · Frameworks",cat:"trending",
  icon:"alert",team:"research",effort:"10 min read",
  title:"AutoGen archived — Microsoft Agent Framework is the successor",
  url:"https://www.firecrawl.dev/blog/best-open-source-agent-frameworks",
  why:"microsoft/autogen was archived on 2026-11-20 with no bug or security fixes; production use is advised against and Microsoft Agent Framework 1.0 is the successor, with a migration guide. A stale recommendation teaches the wrong thing — framework lifecycle and migration are advanced skills. Pin versions: unauthorized agent-framework PyPI uploads were reported and removed in November (single-source, provisional).",
  takeaways:["Archived frameworks get no security fixes","Successor + migration guide exist","Pin versions, verify package source"],
  action:"Backend: any AutoGen dependency in our stack? Grep and report — no migration without planning"},
 {key:"trend-mcp-bad-arguments",kind:"Trending · MCP",cat:"trending",
  icon:"link",team:"backend",effort:"12 min read",
  title:"Why agents fail MCP tools: 94.1% bad arguments (PostHog)",
  url:"https://posthog.com/mcp/leaderboard",
  why:"PostHog MCP leaderboard data (fetched 2026-12-05): bad arguments cause 94.1% of agent tool failures. Loosening one tool's parameter shape cut its error rate from 10% to 1.7%. Most agent failure is interface design, not the model — a direct lesson for our MCP and tool schemas.",
  takeaways:["Bad arguments = 94.1% of failures","Looser parameter shape: 10% → 1.7% errors","Alias common misspellings, log failed calls"],
  action:"Backend: audit our MCP/tool schemas for strict-shape and missing-alias risks — report only"},
 {key:"trend-agent-control",kind:"Trending · Industry",cat:"trending",
  icon:"shield",team:"research",effort:"10 min read",
  title:"99% of organisations had an AI-agent issue — only 6% have full control (EY)",
  url:"https://www.prnewswire.com/news-releases/ey-survey-organizations-with-connected-ai-agent-controls-more-likely-to-report-greater-savings-and-to-reinvest-in-growth-302957206.html",
  why:"Agent control is now the industry bottleneck — exactly what our board, gates and evidence rules solve. Know it before scaling autonomy.",
  takeaways:["Control is the industry bottleneck","Our gates are ahead of the curve","Scale autonomy only with control"],
  action:"Research: EY agent-control findings vs our gates — gap list with fixes"},
 {key:"trend-consensus-trap",kind:"Trending · Trading",cat:"trending",
  icon:"alert",team:"research",effort:"15 min read",
  title:"The Consensus Trap — LLM trading can synchronise order flow, flash-crash risk",
  url:"https://arxiv.org/abs/2612.05866v1",
  why:"If many AI traders think alike, markets move together violently. Directly relevant to engine independence and kill-switch design.",
  takeaways:["Same models = same trades = flash risk","Engine independence matters","Kill-switch is not optional"],
  action:"Research: Consensus Trap paper summary — implications for our engines and risk gates"},
 {key:"trend-model-race",kind:"Trending · Models",cat:"trending",
  icon:"chart",team:"research",effort:"10 min read",
  title:"Frontier model race snapshot — Claude, GPT, Gemini close; cheap open models surge",
  url:"https://renovateqr.com/blog/ai-model-releases-2026",
  why:"Model choice is cost and quality at once. Routing small jobs to cheap models is where margin hides.",
  takeaways:["Frontier models are close together","Cheap models win small jobs","Routing is where margin hides"],
  action:"Research: model routing update — which jobs move to cheaper models safely"},
 {key:"trend-agent-identity",kind:"Trending · Agents",cat:"trending",
  icon:"lock",team:"security",effort:"10 min read",
  title:"Agent identity & approval gates become shipping product",
  url:"https://aitechconnect.in/news/mcp-roadmap-agent-identity-delegated-authority-2026",
  why:"Salesforce, CrewAI and MCP are shipping identity + approval pauses — the same pattern as our tenant walls and Tier C.",
  takeaways:["Identity + approval is now product","Same pattern as our tenant walls","Tier C thinking is mainstream"],
  action:"Security: agent identity roadmap vs our token/scope system — upgrade shortlist"},
 {key:"trend-devops-agents",kind:"Trending · DevOps",cat:"trending",
  icon:"settings",team:"devops-infrastructure",effort:"10 min read",
  title:"Governed autonomy in DevOps — AWS Ops Agent, Datadog Bits AI, Devin",
  url:"https://www.thecodew.com/2026/12/devops-watch-december-3.html",
  why:"Ops agents with approval gates are going mainstream — candidate pattern for our monitoring and VPS operations.",
  takeaways:["Ops agents with approval gates","Candidate for our monitoring","Governed, not free-running"],
  action:"DevOps: governed ops-agent pattern review for our monitoring stack"},
 {key:"trend-pqc",kind:"Trending · Security",cat:"trending",
  icon:"lock",team:"security",effort:"8 min read",
  title:"Post-quantum encryption push — NSA + tech giants urge faster migration",
  url:"https://www.digitaltrends.com/computing/your-passwords-and-private-chats-are-why-the-us-wants-post-quantum-encryption-sooner/",
  why:"Secrets and private chats need future-proof encryption. Know the timeline before it becomes urgent.",
  takeaways:["Quantum threatens today's encryption","Migration takes years — start early","Keys, tunnels, backups all count"],
  action:"Security: post-quantum readiness note for our keys, tunnels and backups"},
 {key:"trend-muse-charm",kind:"Trending · Muse",cat:"trending",
  icon:"compass",team:"research",effort:"6 min read",
  title:"Meta Muse Charm — pocket device for your Muse personal agent",
  url:"https://www.macrumors.com/2026/12/01/meta-launches-muse-charm/",
  why:"Your agent is getting hardware. Voice-first control of Adiba could get faster and more natural.",
  takeaways:["Your agent is getting hardware","Voice-first gets faster","Watch what it changes for calls"],
  action:"Research: Muse Charm — what it would change for Alex voice workflow"},
 {key:"trend-retail-agentic",kind:"Trending · Trading",cat:"trending",
  icon:"alert",team:"research",effort:"10 min read",
  title:"Retail agentic trading reality check — frontier models lost money live",
  url:"https://zyvop.com/the-rise-of-ai-trading-among-retail-investors-g1c2z",
  why:"Hype vs proof: live benchmarks show raw LLM trading loses. Our mentor-fidelity + backtest path is the right answer.",
  takeaways:["Raw LLM trading loses live","Hype is not proof","Fidelity + backtest is the path"],
  action:"Research: retail agentic trading failures — lessons locked into our validation gates"}
];
const LEARNING_ALL=()=>LEARNING_TOPICS.concat(LEARNING_VIDEOS,
  LEARNING_DISCOVERIES,LEARNING_TRENDING);
/*__CHUNK_DATA_END__*/
/*__CHUNK_LOGIC_START__*/
function createLearningPage(deps){
const {esc,icon,isReadOnlyView,quickDispatchHtml,routeChunkGateHtml,readOnlyGuard,render,toast,loadData}=deps;
/*__LEARNING_LOGIC_START__*/
const learningState={busy:"",receipt:null,error:"",
  sync:"idle",syncing:false,lastSyncAt:0};
function learningStateForTest(patch){
  Object.assign(learningState,patch||{}); return learningState; }
/* Mark-as-learned DB-sync (0033): server-i sotyo (mobile/desktop/
   Android eki), localStorage cache offline fallback, pending queue
   offline mark hariye jete dey na — online holei POST hoye jay.
   Server sompurno khali + cache-e mark = purono localStorage
   progress, ekbar migration hishebe DB-te othe. Unmark tombstone
   row (learned=false) hishebe sync hoy. */
function learningDoneSet(){
  try{ return JSON.parse(
    localStorage.getItem("adiba-learning-done")||"{}")||{}; }
  catch(e){ return {}; } }
function learningSaveDone(set){
  try{ localStorage.setItem("adiba-learning-done",
    JSON.stringify(set)); }catch(e){} }
function learningPending(){
  try{ const raw=JSON.parse(
      localStorage.getItem("adiba-learning-pending")||"{}")||{};
    const clean={};
    for(const k of Object.keys(raw))
      if(/^[a-z0-9][a-z0-9-]{1,80}$/.test(k)) clean[k]=!!raw[k];
    return clean; }
  catch(e){ return {}; } }
function learningSavePending(p){
  try{ localStorage.setItem("adiba-learning-pending",
    JSON.stringify(p)); }catch(e){} }
function learningSyncLabel(){
  if(learningState.sync==="synced")
    return "Synced to your account — same on mobile, desktop and Android.";
  if(learningState.sync==="offline")
    return "Offline — saved on this device, will sync when back online.";
  return "Syncing progress to your account…"; }
function learningMergeProgress(items,cache,pending){
  const server={};
  for(const it of items||[])
    if(it&&it.card_key) server[it.card_key]=!!it.learned;
  const done={},toPush={};
  if(!items||!items.length){
    for(const k of Object.keys(cache||{}))
      if(cache[k]){ done[k]=true; toPush[k]=true; }
  }else{
    for(const k of Object.keys(server))
      if(server[k]) done[k]=true;
  }
  for(const k of Object.keys(pending||{})){
    if(pending[k]) done[k]=true; else delete done[k];
    if(server[k]!==!!pending[k]) toPush[k]=!!pending[k];
  }
  return {done,toPush}; }
function learningApplyDoneToDom(set){
  if(typeof document==="undefined") return;
  document.querySelectorAll(".learn-card").forEach(card=>{
    const isDone=!!set[card.dataset.learnKey];
    card.classList.toggle("is-done",isDone);
    const chip=card.querySelector(".done-chip");
    if(chip) chip.hidden=!isDone;
    const btn=card.querySelector("[data-learn-done]");
    if(btn){ btn.setAttribute("aria-pressed",isDone?"true":"false");
      btn.innerHTML=icon("check")+" "+
        (isDone?"Learned":"Mark learned"); } });
  const all=LEARNING_ALL();
  const n=all.filter(i=>set[i.key]).length;
  const num=document.querySelector("[data-learn-progress-num]");
  if(num) num.textContent=n+"/"+all.length;
  const bar=document.querySelector("[data-learn-progress-bar]");
  if(bar) bar.style.width=
    (all.length?Math.round(n/all.length*100):0)+"%";
  learningPaintSyncLabel(); }
function learningPaintSyncLabel(){
  if(typeof document==="undefined") return;
  const el=document.querySelector("[data-learn-sync-label]");
  if(el) el.textContent=learningSyncLabel(); }
async function learningPushOne(key,learned){
  const r=await fetch("/api/v1/learning/progress",
    {method:"POST",headers:{"Content-Type":"application/json"},
     body:JSON.stringify({card_key:key,learned:!!learned})});
  if(!r.ok) throw new Error("learning sync "+r.status);
  const pending=learningPending();
  if(pending[key]===!!learned){ delete pending[key];
    learningSavePending(pending); } }
async function learningSyncFromServer(force){
  if(typeof window!=="undefined"&&window.__adibaLivePaused
     &&window.__adibaLivePaused()) return; /* Live OFF: pulling 0 */
  if(typeof document==="undefined"||typeof fetch==="undefined")
    return;
  if(learningState.syncing) return;
  if(!force&&Date.now()-learningState.lastSyncAt<
     (learningState.sync==="synced"?20000:10000)) return;
  learningState.syncing=true;
  if(learningState.sync!=="synced") learningState.sync="syncing";
  learningPaintSyncLabel();
  try{
    const r=await fetch("/api/v1/learning/progress");
    if(!r.ok) throw new Error("learning fetch "+r.status);
    const j=await r.json();
    const merged=learningMergeProgress(j.items||[],
      learningDoneSet(),learningPending());
    learningSaveDone(merged.done);
    learningApplyDoneToDom(merged.done);
    /* Push-er age pending-e lekho: majhpothe fail holeo baki mark
       queue-te theke jay, porer sync-e abar chesta hobe. */
    learningSavePending(Object.assign(learningPending(),
      merged.toPush));
    for(const k of Object.keys(merged.toPush))
      await learningPushOne(k,merged.toPush[k]);
    learningState.sync="synced";
    learningState.lastSyncAt=Date.now();
  }catch(e){
    learningState.sync="offline";
    learningState.lastSyncAt=Date.now();
  }finally{
    learningState.syncing=false;
    learningPaintSyncLabel(); } }
function learningCardHtml(item,locked,done){
  const busy=learningState.busy===item.key;
  const isDone=!!(done&&done[item.key]);
  const cat=item.cat||"mastery";
  const media=item.videoId
    ?`<div class="learn-media">
        <button type="button" class="learn-play"
          data-learn-play="${esc(item.videoId)}"
          data-learn-title="${esc(item.title)}"
          aria-label="Play video in this page: ${esc(item.title)}">
          <img src="https://i.ytimg.com/vi/${esc(item.videoId)}/mqdefault.jpg"
            alt="" loading="lazy" width="480" height="360">
          <span class="learn-play-btn">${icon("play")}</span>
          ${item.duration?`<span class="learn-duration">${esc(item.duration)}</span>`:""}
          <span class="learn-media-tag">YouTube · plays here</span>
        </button></div>`
    :`<div class="learn-band" aria-hidden="true">
        <span class="learn-band-icon">${icon(item.icon||"book")}</span>
        <span class="learn-band-cat">${esc(item.level||item.kind||"")}</span>
      </div>`;
  return `<article class="learn-card cat-${esc(cat)}${isDone?" is-done":""}"
      data-learn-cat="${esc(cat)}" data-learn-key="${esc(item.key)}">
    ${media}
    <div class="learn-body">
      <div class="learn-chips">
        <span class="learn-chip strong">${esc(item.level||item.kind||"")}</span>
        ${item.effort?`<span class="learn-chip">${icon("clock")} ${esc(item.effort)}</span>`:""}
        <span class="learn-chip done-chip" ${isDone?"":"hidden"}>${icon("check")} Learned</span>
      </div>
      <h3>${esc(item.title)}</h3>
      <p class="learn-why"><b>Why it matters:</b> ${esc(item.why)}</p>
      ${(item.takeaways&&item.takeaways.length)?`<div class="learn-take">
        <b>Key takeaways</b><ul>${item.takeaways.map(t=>
          `<li>${icon("check")}<span>${esc(t)}</span></li>`).join("")}</ul></div>`:""}
      <div class="learn-detail" hidden>
        ${item.learn?`<p><b>What to learn:</b> ${esc(item.learn)}</p>`:""}
        <p><b>Suggested work:</b> ${esc(item.action)}</p>
        ${item.url?`<p class="learn-source">Source:
          <a href="${esc(item.url)}" target="_blank"
            rel="noopener noreferrer">${esc(item.url)}</a></p>`:""}
      </div>
      <div class="learn-foot">
        <button type="button" class="btn learn-done-btn"
          data-learn-done="${esc(item.key)}" aria-pressed="${isDone}"
          ${locked?"disabled":""}
          title="${locked?"Owner session only":"Mark this card learned"}">
          ${icon("check")} ${isDone?"Learned":"Mark learned"}</button>
        <button type="button" class="btn learn-expand-btn"
          data-learn-expand="${esc(item.key)}" aria-expanded="false">
          Details ${icon("chevronDown")}</button>
        <button type="button" class="btn primary learn-dispatch-btn"
          data-learn-dispatch="${esc(item.key)}"
          ${locked||busy?"disabled":""}
          title="${locked?"Owner session only":"Send this work to Adiba"}">
          ${icon("send")} ${busy?"Dispatching…":"Dispatch this work"}</button>
      </div>
    </div></article>`;
}
function learningSectionHtml(id,iconName,title,note,items,locked,done,wide){
  return `<section class="learn-section" data-learn-section="${esc(id)}">
    <div class="learn-section-head"><h2>${icon(iconName)} ${esc(title)}</h2>
    <p>${esc(note)}</p></div>
    <div class="learn-grid${wide?" wide":""}">
    ${items.map(t=>learningCardHtml(t,locked,done)).join("")}</div>
  </section>`;
}
/*__LEARNING_LOGIC_END__*/
/*__LEARNING_PAGE_START__*/
function pageLearning(D){
  const chunkGate=routeChunkGateHtml("learning",
    "Learning — Alex's development");
  if(chunkGate) return chunkGate;
  const locked=isReadOnlyView()||
    (D&&D.principal_kind&&D.principal_kind!=="owner");
  const receipt=learningState.receipt;
  /* Cache theke songe songe render; server sync pechhone, fol ele
     DOM in-place update (cholti video bhangbe na). Locked view-te
     sync noy — progress Alex owner-er-i. */
  if(!locked) learningSyncFromServer();
  const done=learningDoneSet();
  const all=LEARNING_ALL();
  const doneCount=all.filter(i=>done[i.key]).length;
  const pct=all.length?Math.round(doneCount/all.length*100):0;
  const filters=[["all","All"],["mastery","Mastery path"],
    ["video","Watch"],["github","GitHub"],["article","Articles"],
    ["trending","Trending"]];
  return `<h1>${icon("book")} Learning — Alex's development</h1>
  <p class="sub">Continuous development for the Boss: use Muse and
  agentic AI at the highest level, watch and learn right here, see
  what is new on YouTube/GitHub that fits our system, and dispatch
  work from any card. Curated ${LEARNING_UPDATED} · Research team
  refreshes weekly.</p>
  ${receipt?`<p class="qd-receipt" role="status">${icon("check")} <b>Receipt:</b>
    ${esc(receipt.receipt||"Received by Adiba")} · board task
    <code>${esc(receipt.board_task_key||"")}</code></p>`:""}
  ${learningState.error?`<p class="qd-error" role="alert">${icon("alert")}
    ${esc(learningState.error)}</p>`:""}
  <div class="learn-hero">
    <div class="learn-hero-main">
      <span class="learn-hero-kicker">This week · learn, then ship</span>
      <h2>Orchestration, MCP and evals —<br>then dispatch the upgrade.</h2>
      <p>Start with the 40-minute Karpathy talk below, work the
      mastery path one topic a week with Adiba on call, and turn
      every lesson into dispatched, verified work.</p>
      <div class="learn-hero-stats">
        <span><b>${LEARNING_VIDEOS.length}</b> videos play in-page</span>
        <span><b>${all.length}</b> learning cards</span>
        <span><b>${LEARNING_TRENDING.length}</b> trending briefs</span>
      </div>
    </div>
    <div class="learn-progress" role="status">
      <span class="learn-progress-num" data-learn-progress-num>${doneCount}/${all.length}</span>
      <span class="learn-progress-lbl">cards learned</span>
      <div class="bar"><i data-learn-progress-bar style="width:${pct}%"></i></div>
      <small data-learn-sync-label>${esc(learningSyncLabel())}</small>
    </div>
  </div>
  <div class="learn-filters" role="group" aria-label="Filter learning cards">
    ${filters.map(([k,label],i)=>`<button type="button"
      class="learn-filter${i===0?" active":""}" data-learn-filter="${k}"
      aria-pressed="${i===0}">${label}</button>`).join("")}
    <span class="learn-filter-count" data-learn-count>${all.length} cards</span>
  </div>
  ${learningSectionHtml("focus","target","This week's focus",
    "Start here. One topic a week, discussed with Adiba on call, then dispatched as real work — learning that ships.",
    LEARNING_TOPICS.slice(0,3),locked,done)}
  ${learningSectionHtml("watch","play","Watch & learn — plays in this page",
    "Verified videos only. Click a thumbnail and the YouTube player opens right inside the card — no new tab, no hunting.",
    LEARNING_VIDEOS,locked,done,true)}
  ${learningSectionHtml("mastery","brain","Agentic AI mastery path",
    "Level 1 core → Level 2 advanced → Level 3 operator. Every level ends in a dispatched improvement to our own system, not theory alone.",
    LEARNING_TOPICS.slice(3),locked,done)}
  ${learningSectionHtml("discoveries","search",
    "Discoveries — GitHub & YouTube worth your time",
    "Only sources that fit our system. Open, learn, then dispatch the suggested work — Adiba routes it to the right team with a board receipt. Tier C never auto-executes.",
    LEARNING_DISCOVERIES,locked,done)}
  ${learningSectionHtml("trending","chart",
    "Trending now — AI & tech industry",
    "Viral and informative industry movement the Boss should know — verified links, refreshed weekly by the Research team. Read, discuss on call, dispatch the follow-up work.",
    LEARNING_TRENDING,locked,done)}
  ${quickDispatchHtml(D,"learning")}`;
}
/*__LEARNING_PAGE_END__*/
/*__LEARNING_HANDLER_FN_START__*/
async function learningHandleClick(e){
/*__LEARNING_HANDLER_START__*/
    const learnPlay=e.target.closest("[data-learn-play]");
    if(learnPlay){
      const vid=learnPlay.dataset.learnPlay||"";
      if(/^[A-Za-z0-9_-]{11}$/.test(vid)){
        const media=learnPlay.closest(".learn-media");
        if(media) media.innerHTML=
          '<iframe class="learn-iframe" title="'+
          esc(learnPlay.dataset.learnTitle||"YouTube video")+
          '" src="https://www.youtube-nocookie.com/embed/'+vid+
          '?autoplay=1&rel=0" loading="lazy" '+
          'allow="accelerometer; autoplay; encrypted-media; '+
          'picture-in-picture" allowfullscreen '+
          'referrerpolicy="strict-origin-when-cross-origin"></iframe>';
      }
      return;
    }
    const learnFilter=e.target.closest("[data-learn-filter]");
    if(learnFilter){
      const f=learnFilter.dataset.learnFilter;
      document.querySelectorAll("[data-learn-filter]").forEach(b=>{
        const on=b===learnFilter; b.classList.toggle("active",on);
        b.setAttribute("aria-pressed",on?"true":"false"); });
      let visible=0;
      document.querySelectorAll(".learn-card").forEach(card=>{
        const show=f==="all"||card.dataset.learnCat===f;
        card.hidden=!show; if(show) visible++; });
      document.querySelectorAll("[data-learn-section]").forEach(sec=>{
        sec.hidden=![...sec.querySelectorAll(".learn-card")]
          .some(c=>!c.hidden); });
      const cnt=document.querySelector("[data-learn-count]");
      if(cnt) cnt.textContent=visible+" cards";
      return;
    }
    const learnExpand=e.target.closest("[data-learn-expand]");
    if(learnExpand){
      const card=learnExpand.closest(".learn-card");
      const detail=card&&card.querySelector(".learn-detail");
      if(detail){ detail.hidden=!detail.hidden;
        card.classList.toggle("open",!detail.hidden);
        learnExpand.setAttribute("aria-expanded",
          detail.hidden?"false":"true");
        learnExpand.innerHTML=(detail.hidden?"Details ":"Hide ")+
          icon(detail.hidden?"chevronDown":"chevronUp"); }
      return;
    }
    const learnDone=e.target.closest("[data-learn-done]");
    if(learnDone){
      if(readOnlyGuard()) return;
      const key=learnDone.dataset.learnDone;
      const set=learningDoneSet();
      if(set[key]) delete set[key]; else set[key]=true;
      learningSaveDone(set);
      const isDone=!!set[key];
      /* Pending queue-te age lekho, tarpor POST: offline/fail hole
         mark hariye jabe na, porer sync-e server-e pouchhabe. */
      const pending=learningPending();
      pending[key]=isDone; learningSavePending(pending);
      learningApplyDoneToDom(set);
      learningPushOne(key,isDone).then(()=>{
        if(Object.keys(learningPending()).length){
          learningSyncFromServer(true); return; }
        learningState.sync="synced";
        learningState.lastSyncAt=Date.now();
        learningPaintSyncLabel();
      }).catch(()=>{
        learningState.sync="offline";
        learningPaintSyncLabel(); });
      return;
    }
    const learnBtn=e.target.closest("[data-learn-dispatch]");
    if(learnBtn){
      if(readOnlyGuard()) return;
      const item=LEARNING_ALL()
        .find(x=>x.key===learnBtn.dataset.learnDispatch);
      if(!item) return;
      learningState.busy=item.key; learningState.error=""; render();
      try{
        const r=await fetch("/api/v1/automation/quick-dispatch",
          {method:"POST",headers:{"Content-Type":"application/json"},
           body:JSON.stringify({title:item.action.slice(0,200),
             detail:("From Alex Learning page ("+item.title+"). "
               +(item.url?("Source: "+item.url+" "):"")
               +"Why: "+item.why).slice(0,2000),
             team_key:item.team||null,priority:"normal"})});
        const j=await r.json().catch(()=>({}));
        if(r.ok&&j.ok!==false){
          learningState.receipt=(j&&j.result)||{};
          toast("Adiba received — learning work dispatched, receipt on the board",
            "success","Receipt");
          loadData();
        }else{
          learningState.error=j.error||"Could not dispatch this work";
          toast(learningState.error,"error","Dispatch failed");
        }
      }catch(err){
        learningState.error="Cannot reach the server";
        toast(learningState.error,"error","Dispatch failed");
      }
      learningState.busy=""; render();
      return;
    }
/*__LEARNING_HANDLER_END__*/
}
/*__LEARNING_HANDLER_FN_END__*/
return {pageLearning,learningHandleClick,learningState,learningStateForTest,learningDoneSet,learningSaveDone,learningPending,learningSavePending,learningSyncLabel,learningMergeProgress,learningApplyDoneToDom,learningPaintSyncLabel,learningPushOne,learningSyncFromServer,learningCardHtml,learningSectionHtml};
}
/*__CHUNK_LOGIC_END__*/
const data={LEARNING_UPDATED,LEARNING_TOPICS,LEARNING_VIDEOS,
  LEARNING_DISCOVERIES,LEARNING_TRENDING,LEARNING_ALL,createLearningPage};
if(typeof window!=="undefined") window.__chunk_learning_data=data;
if(typeof module!=="undefined"&&module.exports) module.exports=data;
})();
