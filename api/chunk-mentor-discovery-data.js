/* chunk-mentor-discovery-data.js — lazy route chunk (code-split 2026-12-06).
   Planning: teams/frontend/DASHBOARD-CODE-SPLIT-PLANNING-2026-12-06.md
   Shudhu #/mentor-discovery route-e load hoy (core loader loadRouteChunk);
   core dashboard.js-e ei data+page logic nei, cold load halka.
   Slice A (2026-12-06): mentor/strategy/repo page logic-o
   ekhane, core-e gate/stub.
   Nicher marker-er majher block dashboard.js theke verbatim
   sorano — data bodlale ei file-ei bodlao, core-e noy.
   Classic script, CSP script-src 'self' ottut. */
(function(){
"use strict";
/*__CHUNK_DATA_START__*/
const MENTOR_DISCOVERY_UPDATED="2026-12-06";
const MENTOR_DISCOVERY_DIMS=[
  ["clarity","Rule clarity / automation"],
  ["reputation","Reputation / evidence"],
  ["fit","Scalping-intraday fit"],
  ["resources","Resource depth"],
  ["alignment","System alignment"]];
/* ছবি (Alex 2026-12-06 02:04): চেহারা দেখে চেনার জন্য আসল
   public photo/channel banner; যেখানে মুখ public নয় সেখানে
   book cover/banner + সৎ label — ভুয়া মুখ নয়। Source page
   report-এ: teams/frontend/MENTOR-DISCOVERY-PHOTOS-REPORT-2026-12-06.md */
const MENTOR_DISCOVERY_PHOTOS={
 "trader-dale":{src:"/mentor-trader-dale.webp",kind:"Photo · trader-dale.com"},
 "daviddtech":{src:"/mentor-daviddtech.webp",kind:"Channel banner · Davidd"},
 "kevin-davey":{src:"/mentor-kevin-davey.webp",kind:"Photo · kjtradingsystems.com"},
 "secret-mindset":{src:"/mentor-secret-mindset.webp",kind:"Channel banner · face not public"},
 "bob-volman":{src:"/mentor-bob-volman.webp",kind:"Book cover · no public face photo"},
 "lance-beggs":{src:"/mentor-lance-beggs.webp",kind:"Photo · Lance Beggs"},
 "smb-capital":{src:"/mentor-smb-capital.webp",kind:"Photo · Mike Bellafiore, SMB"},
 "brad-goh":{src:"/mentor-brad-goh.webp",kind:"Photo · Brad Goh"},
 "smart-risk":{src:"/mentor-smart-risk.webp",kind:"Channel banner · anonymous"},
 "tom-hougaard":{src:"/mentor-tom-hougaard.webp",kind:"Photo · Tom Hougaard"},
 "al-brooks":{src:"/mentor-al-brooks.webp",kind:"Photo · brookstradingcourse.com"},
 "linda-raschke":{src:"/mentor-linda-raschke.webp",kind:"Photo · lindaraschke.live"},
 "trading-rush":{src:"/mentor-trading-rush.webp",kind:"Channel avatar · face not verified public"},
 "andrew-aziz":{src:"/mentor-andrew-aziz-v2.webp",kind:"Photo · bearbulltraders.com"},
 "anna-coulling":{src:"/mentor-anna-coulling-v2.webp",kind:"Book cover · no verified face photo used"}};
const MENTOR_DISCOVERY=[
 {
  "key": "trader-dale",
  "name": "Trader Dale (Dale)",
  "channel": "@traderdale1",
  "channelUrl": "https://www.youtube.com/@traderdale1",
  "website": "https://www.trader-dale.com/",
  "style": "Intraday + scalping (level-based)",
  "instruments": "Forex, indices, futures, crypto (volume-based levels)",
  "timeframes": "Intraday charts (commonly 5m-30m execution; exact core TF varies by setup)",
  "coreStrategy": "Volume Profile (POC/HVN/LVN) + VWAP দিয়ে support/resistance level, তারপর order-flow/price-action confirmation-এ entry; level যান্ত্রিকভাবে হিসাবযোগ্য, confirmation অংশে discretion আছে।",
  "reputation": "~124K-167K subscribers (sources differ: channelslike 124K; thoughtleaders 167K, crawl 2026-11/12), channel since 2016, 1,300+ videos self-stated, books on Volume Profile/Order Flow/VWAP. Verified track record: NOT_VERIFIED (কোনো audited P&L পাওয়া যায়নি)।",
  "automationFit": "উচ্চ — POC/VWAP/HVN level, session VWAP, deviation band সব formula; entry trigger (rejection candle/close back) codify করা যায়। Order-flow footprint Exness CFD-তে সরাসরি নেই — tick-volume proxy লাগবে, এটাই প্রধান gap।",
  "resources": [
   "Book: Volume Profile — The Insider's Guide to Trading (free/paid via site)",
   "Book: Order Flow — Trading Setups",
   "Book: VWAP — The Trader's Guide",
   "YouTube: 'The ULTIMATE Volume Profile Guide (Setups...)' / 'Volume Profile: The Ultimate Day Trading Guide'",
   "Course packs: Volume Profile Pack / VWAP Pack (paid, পরে বিবেচনা)"
  ],
  "redFlags": [
   "Course + custom indicator (NinjaTrader) বিক্রি — Exness/MT5-এ সরাসরি চলবে না, নিজে re-implement করতে হবে",
   "'Institutions manipulate' narrative; verified P&L নেই",
   "Volume data CFD broker-এ আসল exchange volume নয়"
  ],
  "scores": {
   "clarity": 16,
   "reputation": 15,
   "fit": 18,
   "resources": 18,
   "alignment": 17
  },
  "scoreReasons": {
   "clarity": "Level formula স্পষ্ট, entry confirmation-এ সামান্য discretion",
   "reputation": "2008 থেকে অভিজ্ঞতার দাবি + বই + দীর্ঘ channel, কিন্তু audited record নেই",
   "fit": "Intraday/scalping level-trading-ই core",
   "resources": "বই+১৩০০ ভিডিও+course, গভীর ও সাজানো",
   "alignment": "Forex/gold/index-এ চলে, London/NY volume session মেলে; order-flow data gap"
  },
  "chance": "মাঝারি-ভালো, শর্তসাপেক্ষ: level-ভিত্তিক mean-reversion/breakout London/NY-তে cost (spread+slippage) বাদে backtest-এ টিকলে chance বাড়ে; Asian low-volume ও news spike-এ কমে। Guarantee নেই।",
  "total": 84
 },
 {
  "key": "daviddtech",
  "name": "Trading with DaviddTech (Davidd)",
  "channel": "@daviddtech",
  "channelUrl": "https://www.youtube.com/@daviddtech",
  "website": "https://daviddtech.com",
  "style": "Algo scalping + intraday (systematic)",
  "instruments": "Forex, crypto, indices, stocks",
  "timeframes": "1m/5m scalping সহ বিভিন্ন TF (strategy অনুযায়ী)",
  "coreStrategy": "TradingView/Pine indicator strategy backtest করে প্রকাশ — প্রতিটা strategy পুরোপুরি mechanical (code-যোগ্য entry/exit), '700+ verified strategies' দাবি।",
  "reputation": "1.45M subscribers (vidIQ, 2026-11-27), 369 videos, since 2015. Verified live track record: NOT_VERIFIED — backtest ফলাফল creator-এর নিজের, independent audit নেই।",
  "automationFit": "সর্বোচ্চ — strategy মানেই code; Pine থেকে Python/MQL-এ port সরাসরি। ঝুঁকি overfitting/curve-fit, তাই walk-forward + holdout বাধ্যতামূলক।",
  "resources": [
   "Website daviddtech.com — free strategy library",
   "YouTube: 'ChatGPT Trading Strategy 88% Win Rate 5 min Scalping' (দাবি যাচাই করে)",
   "YouTube: 'Top 10 Proven Strategies (Live Results)'",
   "Skool community (paid, পরে)"
  ],
  "redFlags": [
   "'88% win rate', '4723% profit' জাতীয় clickbait title — overfit সন্দেহ প্রবল",
   "Broker sponsorship (Bybit ইত্যাদি search-এ দেখা গেছে)",
   "Backtest-এ spread/slippage/commission ঠিকমতো ধরা কিনা UNKNOWN"
  ],
  "scores": {
   "clarity": 19,
   "reputation": 11,
   "fit": 16,
   "resources": 17,
   "alignment": 18
  },
  "scoreReasons": {
   "clarity": "Code-আকারে rule, discretion প্রায় শূন্য",
   "reputation": "বড় channel কিন্তু live verified record নেই, clickbait দাবি",
   "fit": "Scalping strategy প্রচুর, তবে সবগুলো intraday নয়",
   "resources": "Free library + শত শত ভিডিও",
   "alignment": "Forex/crypto/index, 1m/5m — Alex-এর TF-এর সঙ্গে সরাসরি মেলে"
  },
  "chance": "Strategy-ভেদে ব্যাপক ভিন্ন: বেশিরভাগ public backtest live-এ টেকে না; chance বাড়ে শুধু out-of-sample + cost-সহ retest পাস করলে, কমে title-এর win-rate বিশ্বাস করে সরাসরি চালালে।",
  "total": 81
 },
 {
  "key": "kevin-davey",
  "name": "Kevin Davey — KJ Trading Systems",
  "channel": "KJ Trading (handle UNKNOWN)",
  "channelUrl": "UNKNOWN",
  "website": "https://kjtradingsystems.com/",
  "style": "Systematic/algo intraday + swing (scalping নয়)",
  "instruments": "Futures প্রধান, forex/stock-ও",
  "timeframes": "Intraday থেকে daily (system অনুযায়ী)",
  "coreStrategy": "Strategy Factory 8-step process: idea → backtest → walk-forward → Monte Carlo → live; entry/exit পুরোপুরি rule-based, overfitting এড়ানোই মূল শিক্ষা।",
  "reputation": "বই: Building Winning Algorithmic Trading Systems (Wiley) সহ ৫-৬টি বই; championship ফলাফল বই/প্রকাশক সূত্রে উল্লেখিত (148%/107%/112% triple-digit দাবি MQL5 blog-এ উদ্ধৃত) — independent audit এই research-এ NOT_VERIFIED, তবে এই তালিকার মধ্যে সবচেয়ে শক্ত credential।",
  "automationFit": "সর্বোচ্চ process-দিক থেকে — Alex-এর pre-registration/holdout/trial-cap পদ্ধতির সঙ্গে সরাসরি মেলে; এটা strategy-র উৎস নয়, strategy যাচাইয়ের কারখানা।",
  "resources": [
   "Book: Building Winning Algorithmic Trading Systems",
   "Book: Entry and Exit Confessions of a Champion Trader",
   "Free: 'Algo Trade The Strategy Factory Way' + '9 Terrific Trading Entries, 7 Sensible Exits' (site)",
   "Course: Strategy Factory Workshop (paid)"
  ],
  "redFlags": [
   "Course বিক্রি (দাম UNKNOWN, সাধারণত বেশি)",
   "Futures-কেন্দ্রিক — Exness CFD-তে adaptation লাগবে",
   "Scalping setup সরাসরি দেয় না"
  ],
  "scores": {
   "clarity": 20,
   "reputation": 18,
   "fit": 12,
   "resources": 16,
   "alignment": 14
  },
  "scoreReasons": {
   "clarity": "পুরোপুরি mechanical system-building process",
   "reputation": "Championship + Wiley বই, তালিকার সেরা credential",
   "fit": "Intraday system আছে কিন্তু scalping mentor নয়",
   "resources": "বই+free resource গভীর, course paid",
   "alignment": "Process Alex-এর system-এ সরাসরি বসে, instrument futures-ঝোঁক"
  },
  "chance": "নিজে profit-এর chance দেয় না; অন্য mentor-এর strategy-র false-positive বাদ দিয়ে portfolio-র chance বাড়ায় — এটাই এর মূল্য।",
  "total": 80
 },
 {
  "key": "secret-mindset",
  "name": "The Secret Mindset (TSM)",
  "channel": "@thesecretmindset",
  "channelUrl": "https://www.youtube.com/@thesecretmindset",
  "website": "https://thesecretmindset.com",
  "style": "Scalping + intraday",
  "instruments": "Forex, crypto, indices, stocks",
  "timeframes": "1m/5m scalping, 15m/1h context",
  "coreStrategy": "EMA channel (200 EMA) + pullback + price-action trigger, mechanical stop ও 2R obstacle rule, checklist-আকারে শেখায়; SMC/VSA ধারণাও আছে।",
  "reputation": "998K subscribers (vidIQ, 2026-11-16), 284 videos, since 2018. Verified track record: NOT_VERIFIED।",
  "automationFit": "ভালো — EMA filter, pullback depth, engulfing trigger, fixed R target সব codify-যোগ্য; 'clean vs choppy structure' বিচারে discretion থাকে, সেটাকে ATR/ADX filter দিয়ে বদলাতে হবে।",
  "resources": [
   "YouTube: 'Copy This 2-EMA Scalping Strategy' (1m/5m, checklist সহ)",
   "YouTube: 'The Only Scalping Course You Need (My 1-Hour-A-Day Strategy)'",
   "YouTube: 'Smart Money Concepts Without The Confusion'",
   "TSM Academy (paid, Podia)"
  ],
  "redFlags": [
   "Academy + broker affiliate (BlackBull) promotion",
   "'Idiot-proof/prints money' জাতীয় title",
   "Verified P&L নেই"
  ],
  "scores": {
   "clarity": 16,
   "reputation": 12,
   "fit": 18,
   "resources": 17,
   "alignment": 17
  },
  "scoreReasons": {
   "clarity": "Checklist rule স্পষ্ট, structure বিচারে discretion",
   "reputation": "বড় ও পুরনো channel, audited record নেই",
   "fit": "1m/5m scalping-ই core",
   "resources": "শত শত course-ধাঁচের ভিডিও free",
   "alignment": "Forex/crypto, RR 2R ধারণা Alex-এর 1:2-1:3-এর সঙ্গে মেলে"
  },
  "chance": "মাঝারি: EMA-pullback trend দিনে কাজ করে, ranging Asian session-এ whipsaw-এ chance কমে; session+volatility filter ও cost-সহ backtest ছাড়া সিদ্ধান্ত নয়।",
  "total": 80
 },
 {
  "key": "bob-volman",
  "name": "Bob Volman",
  "channel": "UNKNOWN (YouTube channel পাওয়া যায়নি)",
  "channelUrl": "UNKNOWN",
  "website": "UNKNOWN",
  "style": "Forex scalping (pure)",
  "instruments": "EUR/USD প্রধান; নীতি অন্য forex/gold-এ প্রয়োগযোগ্য দাবি",
  "timeframes": "70-tick chart (বই ১), 5m chart (বই ২)",
  "coreStrategy": "25 EMA filter + buildup/double-pressure-এর পর pattern break/pullback reversal; fixed bracket 20 pip target / 10 pip stop = 1:2 (Understanding Price Action)।",
  "reputation": "বই: Forex Price Action Scalping (2011, 358p), Understanding Price Action (2014) — scalping সাহিত্যে সবচেয়ে সম্মানিত নামগুলোর একটি (search সূত্র)। বইয়ে track record/win-rate ছাপা নেই — NOT_VERIFIED।",
  "automationFit": "মাঝারি-ভালো — setup তালিকা বন্ধ (৫টি), bracket fixed, EMA filter mechanical; কিন্তু 'buildup quality/conditions' বিচার discretionary, সেটাকে compression (range/ATR) metric-এ রূপ দিতে হবে।",
  "resources": [
   "Book: Understanding Price Action (2014) — আগে এটা, 5m + 1:2 bracket",
   "Book: Forex Price Action Scalping (2011) — tick-chart গভীরতা"
  ],
  "redFlags": [
   "কোনো video/course/community নেই — শুধু বই, extraction ধীর",
   "EUR/USD-কেন্দ্রিক, gold/crypto-তে pip bracket সরাসরি চলবে না (ATR-normalize লাগবে)",
   "2011-14-এর বই, বর্তমান spread/volatility-তে retest জরুরি"
  ],
  "scores": {
   "clarity": 15,
   "reputation": 14,
   "fit": 19,
   "resources": 12,
   "alignment": 18
  },
  "scoreReasons": {
   "clarity": "বন্ধ setup তালিকা + fixed bracket, condition বিচারে discretion",
   "reputation": "দশকের বেশি সম্মানিত বই, কিন্তু P&L অপ্রকাশিত",
   "fit": "খাঁটি forex scalping",
   "resources": "মাত্র ২ বই, কিন্তু অত্যন্ত গভীর",
   "alignment": "5m, 1:2 RR, London/NY — Alex-এর system-এর প্রায় হুবহু"
  },
  "chance": "মাঝারি-ভালো শর্তসাপেক্ষে: 1:2 bracket-এ break-even win-rate ~33%+cost; compression-এর পর breakout London/NY-তে টিকলে chance বাড়ে, news/Asian range-এ কমে।",
  "total": 78
 },
 {
  "key": "lance-beggs",
  "name": "Lance Beggs — YTC / Your Trading Coach",
  "channel": "UNKNOWN",
  "channelUrl": "UNKNOWN",
  "website": "https://yourtradingcoach.org/",
  "style": "Intraday price-action (scalping-ঘেঁষা)",
  "instruments": "Forex, FX futures, e-mini futures; gold/index-এ নীতি প্রয়োগযোগ্য",
  "timeframes": "3m chart core (নিজের বর্ণনা), low intraday TF",
  "coreStrategy": "Market structure + trap (failed breakout/pullback) + bar-by-bar price action; নিজেই বলে discretionary trader-এর জন্য — rule আছে কিন্তু বিচার বেশি।",
  "reputation": "2009 থেকে blog, 700+ article (নিজের সাইট), YTC Price Action Trader ৬ volume/590p। Subscriber সংখ্যা UNKNOWN। Verified track record: NOT_VERIFIED; তবে hype-বিরোধী সুনাম search-এ উল্লেখিত।",
  "automationFit": "মাঝারি — trap/structure সংজ্ঞা codify করা যায় (swing point, failed break), কিন্তু bar-by-bar বিচার automation-এ সবচেয়ে কঠিন অংশ; feature হিসেবে ব্যবহার ভালো, পুরো clone কঠিন।",
  "resources": [
   "Blog archive yourtradingcoach.org (700+ article, free) — 'Rock, Paper, Scissors' analogy থেকে শুরু",
   "YTC Price Action Trader (6 volumes, paid; দাম/availability যাচাই বাকি)"
  ],
  "redFlags": [
   "Course বিক্রি, বর্তমান availability UNKNOWN",
   "Discretionary — automation-এ fidelity loss হবে",
   "Futures-ঝোঁক"
  ],
  "scores": {
   "clarity": 13,
   "reputation": 15,
   "fit": 17,
   "resources": 15,
   "alignment": 17
  },
  "scoreReasons": {
   "clarity": "Structure rule আছে, বিচার বেশি",
   "reputation": "১৫+ বছর ধারাবাহিক লেখা, hype কম, P&L অপ্রকাশিত",
   "fit": "3m intraday forex-ই core",
   "resources": "Free blog বিশাল, course paid",
   "alignment": "3m TF Alex-এর তালিকায় সরাসরি আছে"
  },
  "chance": "মাঝারি: trap-fade ধারণা liquidity sweep-এর সঙ্গে মিলে ICT কাজকে শক্ত করে; একক mechanical system হিসেবে chance কম, feature/filter হিসেবে বেশি।",
  "total": 77
 },
 {
  "key": "smb-capital",
  "name": "SMB Capital (Mike Bellafiore ও desk)",
  "channel": "@smbcapital",
  "channelUrl": "https://www.youtube.com/@smbcapital",
  "website": "https://smbtraining.com",
  "style": "Intraday/scalping (prop desk playbook)",
  "instruments": "US stocks প্রধান, options/futures; crypto মাঝে মাঝে",
  "timeframes": "1m/2m/5m intraday",
  "coreStrategy": "PlayBook পদ্ধতি: প্রতিটা setup লিখিত play (catalyst, level, trigger candle close, stop, trim/runner exit) — opening momentum, Bella Fade mean-reversion ইত্যাদি।",
  "reputation": "~767K-772K subscribers (2026-11 সূত্র), channel since 2008, আসল prop desk নিজের টাকায় trade করে (review সূত্র)। বই: One Good Trade, The PlayBook। Desk-এর audited P&L public নয় — NOT_VERIFIED।",
  "automationFit": "ভালো process-দিক থেকে — playbook = spec sheet, trigger candle-close mechanical; কিন্তু stock catalyst/RVOL forex/gold-এ সরাসরি নেই, ধারণা (level+trigger+trim) transfer করতে হবে।",
  "resources": [
   "Book: The PlayBook (আগে)",
   "Book: One Good Trade",
   "YouTube @smbcapital — opening momentum / Bella Fade ভিডিও",
   "SMB Training courses (paid, হাজার ডলার — এখন নয়)"
  ],
  "redFlags": [
   "Course দাম হাজার ডলার, refund নেই (review সূত্র)",
   "US stock-কেন্দ্রিক — Exness forex/gold-এ সরাসরি নয়",
   "একক trade উদাহরণ, win-rate/sample প্রকাশ করে না"
  ],
  "scores": {
   "clarity": 14,
   "reputation": 18,
   "fit": 16,
   "resources": 17,
   "alignment": 12
  },
  "scoreReasons": {
   "clarity": "Playbook লিখিত, trigger স্পষ্ট, catalyst বিচার discretionary",
   "reputation": "আসল prop desk + ২০ বছর + বই",
   "fit": "Intraday/scalping desk-ই core",
   "resources": "বই+২৫০০ ভিডিও",
   "alignment": "Instrument mismatch বড়, session NY মেলে"
  },
  "chance": "ধারণা হিসেবে মাঝারি-ভালো (playbook discipline + trim/runner), সরাসরি setup copy করলে কম — forex/gold-এ নতুন করে প্রমাণ লাগবে।",
  "total": 77
 },
 {
  "key": "brad-goh",
  "name": "Brad Goh — The Trading Geek",
  "channel": "@thetradinggeek",
  "channelUrl": "https://www.youtube.com/@thetradinggeek",
  "website": "UNKNOWN (1% Club mentorship উল্লেখ আছে, URL যাচাই হয়নি)",
  "style": "Intraday + gold scalping",
  "instruments": "Gold (XAUUSD), forex, indices, crypto",
  "timeframes": "1h/15m bias + lower TF entry (gold scalping ভিডিও সূত্রে)",
  "coreStrategy": "Supply/demand + market structure shift (MSS/BOS), liquidity zone-এ অপেক্ষা করে entry, দ্রুত profit নিয়ে বের হওয়া; SMC-ঘেঁষা।",
  "reputation": "1.88M-1.9M subscribers (vidIQ 2026-11-18 / tubeai 2026-12-02), 1,470 videos, since 2021। '$566k in one month gold' দাবি ভিডিওতে — NOT_VERIFIED, audited record নেই।",
  "automationFit": "মাঝারি — structure shift/BOS codify-যোগ্য, কিন্তু zone বাছাই ও 'cleanest part' বিচার discretionary; ICT/SMC কাজের সঙ্গে overlap বেশি, নতুনত্ব কম।",
  "resources": [
   "YouTube: 'BEST Gold Scalping Strategy (Beginner to PRO)'",
   "YouTube: 'Supply & Demand Trading Course (Complete)'",
   "YouTube: 'How to Start Day Trading (10-Hour Beginner Course)'",
   "Brad Trades (live trading channel, দাবি যাচাই করে)"
  ],
  "redFlags": [
   "বড় profit দাবি ($566k/month, $1m by 21) unverified",
   "Mentorship (1% Club) বিক্রি",
   "Title clickbait-ধাঁচের"
  ],
  "scores": {
   "clarity": 13,
   "reputation": 11,
   "fit": 18,
   "resources": 18,
   "alignment": 17
  },
  "scoreReasons": {
   "clarity": "SMC zone বিচারে discretion বেশি",
   "reputation": "বিশাল channel, দাবি unverified",
   "fit": "Gold scalping সরাসরি",
   "resources": "১৪৭০ ভিডিও, course-আকারের free content",
   "alignment": "Gold/forex, 15m/1h bias Alex-এর TF-এ মেলে"
  },
  "chance": "মাঝারি-কম এককভাবে: gold-এ structure model London/NY-তে চলতে পারে, কিন্তু ICT থেকে আলাদা edge প্রমাণ না হলে chance বাড়ে না; দাবির সংখ্যা বিশ্বাস করলে কমে।",
  "total": 77
 },
 {
  "key": "smart-risk",
  "name": "Smart Risk",
  "channel": "@smart_risk",
  "channelUrl": "https://www.youtube.com/@smart_risk",
  "website": "https://smartrisk.net",
  "style": "Intraday SMC / supply-demand",
  "instruments": "Forex, crypto, stocks",
  "timeframes": "Top-down: HTF bias → LTF entry (15m/5m/1m)",
  "coreStrategy": "Supply/demand zone + order block + liquidity sweep + CHoCH/BOS entry model (aggressive/conservative দুই model)।",
  "reputation": "1.09M subscribers (vidIQ, 2026-11-17), 252 videos, since 2022 — দ্রুত বেড়েছে। Verified track record: NOT_VERIFIED।",
  "automationFit": "মাঝারি — OB/FVG/CHoCH সংজ্ঞা codify-যোগ্য (ICT কাজে ইতিমধ্যে হচ্ছে), zone quality বিচার discretionary; ICT-র সঙ্গে overlap সবচেয়ে বেশি, তাই incremental value কম।",
  "resources": [
   "YouTube: 'Advanced Market Structure Course (Full Tutorial)'",
   "YouTube: 'Supply and Demand Trading (Beginner to Pro Guide)'",
   "YouTube: 'Best Top Down Analysis Strategy'",
   "Discord/members-only (paid)"
  ],
  "redFlags": [
   "Prop-firm affiliate promotion (search-এ দেখা গেছে)",
   "পরিচয়/অভিজ্ঞতা unverified, channel মাত্র ২০২২ থেকে",
   "ICT ধারণার পুনঃপ্যাকেজিং সন্দেহ"
  ],
  "scores": {
   "clarity": 13,
   "reputation": 11,
   "fit": 16,
   "resources": 17,
   "alignment": 17
  },
  "scoreReasons": {
   "clarity": "Entry model আছে, zone বিচার discretionary",
   "reputation": "বড় channel কিন্তু নতুন ও anonymous",
   "fit": "Intraday SMC, scalping কম",
   "resources": "Course-আকারের free ভিডিও প্রচুর",
   "alignment": "Forex/crypto + session ধারণা মেলে"
  },
  "chance": "মাঝারি-কম নতুন mentor হিসেবে: ICT pipeline-এর বাইরে আলাদা edge না দেখালে chance বাড়ে না; তুলনামূলক cross-check হিসেবে উপযোগী।",
  "total": 74
 },
 {
  "key": "tom-hougaard",
  "name": "Tom Hougaard — TraderTom",
  "channel": "@TraderTom",
  "channelUrl": "https://www.youtube.com/tradertom",
  "website": "https://tradertom.com",
  "style": "Aggressive intraday/scalping (index)",
  "instruments": "DAX/FTSE/Dow/Nasdaq indices, commodity/currency মাঝে মাঝে",
  "timeframes": "Intraday, open-কেন্দ্রিক",
  "coreStrategy": "খুব ছোট stop, loser দ্রুত কাটা, winner-এ add করা (pyramiding), fixed target নয়; মূল শিক্ষা psychology — Best Loser Wins।",
  "reputation": "269K subscribers, 633 videos (2026-11-05 review সূত্র); বই Best Loser Wins (Harriman House, 2022); course বিক্রি করে না, free Telegram-এ real-time trade post-এর দাবি। Website results page 2021-এ থেমে আছে, live/demo কোনটা বোঝা যায় না — track record NOT_VERIFIED (independent audit হয়নি)।",
  "automationFit": "কম — discretionary, size/মনোবিজ্ঞান-নির্ভর; 'add to winner + tight stop' অংশটুকু rule-এ রূপ দেওয়া যায়, পুরো clone নয়। Risk ধাঁচ Alex-এর 2% নিয়মের সঙ্গে সাংঘর্ষিক (বিশাল size-এর জন্য পরিচিত)।",
  "resources": [
   "Book: Best Loser Wins (2022)",
   "tradertom.com free resources/notes",
   "Free Telegram channels (real-time post দাবি)",
   "YouTube live trading sessions"
  ],
  "redFlags": [
   "বিশাল position size — 2% risk নিয়মে সরাসরি বসে না",
   "Results page পুরনো (2021), live/demo অস্পষ্ট",
   "Strategy manual নয়, psychology বই"
  ],
  "scores": {
   "clarity": 10,
   "reputation": 17,
   "fit": 17,
   "resources": 14,
   "alignment": 13
  },
  "scoreReasons": {
   "clarity": "Discretionary, fixed rule প্রায় নেই",
   "reputation": "প্রাতিষ্ঠানিক অতীত + প্রকাশিত বই + course বিক্রি করে না",
   "fit": "Open scalping/intraday core",
   "resources": "বই+free note, সাজানো course নেই",
   "alignment": "Index-কেন্দ্রিক, risk ধাঁচ 2%-এর বিপরীত"
  },
  "chance": "Automation-এ কম; মানুষের execution psychology ও winner-pyramiding ধারণা হিসেবে মাঝারি — Alex-এর system-এ শুধু trade-management feature হিসেবে পরীক্ষা করা যায়।",
  "total": 71
 }
];
/*__CHUNK_DATA_END__*/
/*__CHUNK_LOGIC_START__*/
function createDiscoveryPage(deps){
const {esc,icon,isReadOnlyView,quickDispatchHtml,routeChunkGateHtml,readOnlyGuard,render,toast,loadData}=deps;
/*__DISCOVERY_LOGIC_START__*/
const mentorDiscoveryState={busy:"",receipt:null,error:"",confirm:"",
  candidates:null,refresh:null,sync:"idle",syncing:false,lastSyncAt:0,
  mode:"mentor"};
function mentorDiscoveryStateForTest(patch){
  Object.assign(mentorDiscoveryState,patch||{});
  return mentorDiscoveryState; }
function mentorDiscoveryTotal(m){
  /* FEBE2305: dims সব না থাকলে আংশিক যোগফল মিথ্যা total নয় —
     null (unknown); caller "—" দেখাবে। */
  let sum=0;
  for(const [k] of MENTOR_DISCOVERY_DIMS){
    const v=m.scores?m.scores[k]:null;
    if(v==null||v===""||!Number.isFinite(Number(v))) return null;
    sum+=Number(v); }
  return sum; }
/* Cloned exclusion (Alex 2026-12-06 14:28): clone-এর জন্য দেওয়া
   mentor main discovery list-এ আর নয় — আলাদা cloned section-এ।
   DB status-ই সত্য (cloning/cloned); নিচের key তালিকা শুধু offline
   fallback-এর জন্য (live DB 2026-12-06: এই ৫ cloning; Mentor
   01 ICT / 02 Rayner / 03 Trading Channel curated list-এ কখনোই
   ছিল না)। Refill-এ এরা বাদে নতুন mentor ঢুকবে; ততদিন main
   count সৎভাবে কম (fake ১০ নয়)। */
const MENTOR_DISCOVERY_CLONED_KEYS=["trader-dale","daviddtech",
  "kevin-davey","bob-volman","brad-goh"];
function mentorDiscoveryIsCloned(m){
  return !!m&&(m.status==="cloning"||m.status==="cloned"); }
function mentorDiscoveryCandidates(){
  if(mentorDiscoveryState.candidates&&
     mentorDiscoveryState.candidates.length)
    return mentorDiscoveryState.candidates;
  return MENTOR_DISCOVERY.map(m=>Object.assign({},m,{
    status:MENTOR_DISCOVERY_CLONED_KEYS.includes(m.key)
      ?"cloning":"shortlisted",
    photo:MENTOR_DISCOVERY_PHOTOS[m.key]||{}})); }
function mentorDiscoveryRanked(){
  return mentorDiscoveryCandidates().slice().sort((a,b)=>{
    const sa=a.status==="shortlisted"?0:1;
    const sb=b.status==="shortlisted"?0:1;
    return sa-sb||mentorDiscoveryTotal(b)-mentorDiscoveryTotal(a); }); }
/* Main discovery = শুধু shortlisted (clone হয়নি); cloned আলাদা। */
function mentorDiscoveryMain(){
  return mentorDiscoveryRanked()
    .filter(m=>!mentorDiscoveryIsCloned(m)); }
function mentorDiscoveryCloned(){
  return mentorDiscoveryRanked()
    .filter(m=>mentorDiscoveryIsCloned(m)); }
/* Candidate DB sync (0065): DB-i sotyo; fetch fail hole curated
   fallback dekhabe kintu label-e offline bola thakbe — DB bole
   chalano noy. SSE board event-e loadData render hole abar sync. */
async function mentorDiscoverySyncFromServer(force){
  if(typeof window!=="undefined"&&window.__adibaLivePaused
     &&window.__adibaLivePaused()) return; /* Live OFF: pulling 0 */
  if(typeof document==="undefined"||typeof fetch==="undefined") return;
  if(mentorDiscoveryState.syncing) return;
  if(!force&&Date.now()-mentorDiscoveryState.lastSyncAt<
     (mentorDiscoveryState.sync==="synced"?20000:10000)) return;
  mentorDiscoveryState.syncing=true;
  if(mentorDiscoveryState.sync!=="synced")
    mentorDiscoveryState.sync="syncing";
  try{
    const r=await fetch("/api/v1/mentor-discovery/candidates");
    if(!r.ok) throw new Error("candidates fetch "+r.status);
    const j=await r.json();
    if(Array.isArray(j.candidates)&&j.candidates.length)
      mentorDiscoveryState.candidates=j.candidates;
    mentorDiscoveryState.refresh=j.refresh||null;
    mentorDiscoveryState.sync="synced";
    mentorDiscoveryState.lastSyncAt=Date.now();
  }catch(e){
    mentorDiscoveryState.sync="offline";
    mentorDiscoveryState.lastSyncAt=Date.now();
  }finally{
    mentorDiscoveryState.syncing=false;
    if((location.hash||"").indexOf("mentor-discovery")>=0) render();
  } }
/* Strategy Discovery (Alex 2026-12-06 02:45 +06): same page,
   Mentor/Strategy toggle. Strategy data comes only from the DB
   contract below — no curated fallback, no invented cards. Until
   the backend table/endpoint lands the page shows an honest
   empty state. Contract: id,name,author,source_url,logic_summary,
   result_evidence,evidence_status,resources[],why_us,score,
   score_breakdown,red_flags[],automation_fit,system_alignment,
   license,status,rank (optional: how_built). */
const strategyDiscoveryState={busy:"",receipt:null,error:"",confirm:"",
  candidates:null,sync:"idle",syncing:false,lastSyncAt:0};
function strategyDiscoveryStateForTest(patch){
  Object.assign(strategyDiscoveryState,patch||{});
  return strategyDiscoveryState; }
async function strategyDiscoverySyncFromServer(force){
  if(typeof window!=="undefined"&&window.__adibaLivePaused
     &&window.__adibaLivePaused()) return; /* Live OFF: pulling 0 */
  if(typeof document==="undefined"||typeof fetch==="undefined") return;
  if(strategyDiscoveryState.syncing) return;
  if(!force&&Date.now()-strategyDiscoveryState.lastSyncAt<
     (strategyDiscoveryState.sync==="synced"?20000:10000)) return;
  strategyDiscoveryState.syncing=true;
  if(strategyDiscoveryState.sync!=="synced")
    strategyDiscoveryState.sync="syncing";
  try{
    const r=await fetch("/api/v1/strategy-discovery/candidates");
    if(!r.ok) throw new Error("strategy candidates fetch "+r.status);
    const j=await r.json();
    if(Array.isArray(j.candidates))
      strategyDiscoveryState.candidates=j.candidates;
    strategyDiscoveryState.sync="synced";
    strategyDiscoveryState.lastSyncAt=Date.now();
  }catch(e){
    strategyDiscoveryState.sync="offline";
    strategyDiscoveryState.lastSyncAt=Date.now();
  }finally{
    strategyDiscoveryState.syncing=false;
    if((location.hash||"").indexOf("mentor-discovery")>=0) render();
  } }
function strategyDiscoveryRanked(){
  return (strategyDiscoveryState.candidates||[]).slice().sort((a,b)=>{
    const ra=Number(a.rank)||999, rb=Number(b.rank)||999;
    return ra-rb||(Number(b.score)||0)-(Number(a.score)||0); }); }
function strategyScoreRows(breakdown){
  if(Array.isArray(breakdown)) return breakdown.map(x=>({
    label:x.label||x.name||x.dim||"Score",
    value:Number(x.value!=null?x.value:x.score)||0,
    max:Number(x.max)||20, reason:x.reason||x.why||""}));
  if(breakdown&&typeof breakdown==="object")
    return Object.entries(breakdown).map(([k,v])=>(
      v&&typeof v==="object"
        ?{label:k,value:Number(v.value!=null?v.value:v.score)||0,
          max:Number(v.max)||20,reason:v.reason||v.why||""}
        :{label:k,value:Number(v)||0,max:20,reason:""}));
  return []; }
function strategyListItems(list){
  if(Array.isArray(list)) return list;
  return list?[list]:[]; }
function strategyDiscoveryCardHtml(s,rank,locked){
  /* FEBE2305: score null/missing = unknown, মিথ্যা 0 নয়। */
  const scoreKnown=s.score!=null&&s.score!==""&&
    Number.isFinite(Number(s.score));
  const score=scoreKnown
    ?Math.max(0,Math.min(100,Number(s.score))):0;
  const busy=strategyDiscoveryState.busy===String(s.id);
  const confirming=strategyDiscoveryState.confirm===String(s.id);
  const cloning=s.status==="cloning"||s.status==="cloned";
  const bars=strategyScoreRows(s.score_breakdown).map(r=>{
    const pct=r.max>0?Math.max(0,Math.min(100,r.value/r.max*100)):0;
    return `<div class="md-dim" title="${esc(r.label)}: ${r.value}/${r.max}`+
      `${r.reason?" — "+esc(r.reason):""}">
      <span class="md-dim-label">${esc(r.label)}</span>
      <span class="md-dim-bar"><i style="width:${pct}%"></i></span>
      <b>${r.value}/${r.max}</b></div>
      ${r.reason?`<p class="md-dim-why">${esc(r.reason)}</p>`:""}`;}).join("");
  const resources=strategyListItems(s.resources).map(r=>{
    const title=typeof r==="string"?r:(r.title||r.name||r.url||"");
    const url=typeof r==="object"&&/^https:\/\//.test(r.url||"")?r.url:"";
    return `<li>${icon("check")}<span>${url
      ?`<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(title)}</a>`
      :esc(title)}</span></li>`;}).join("");
  const redFlags=strategyListItems(s.red_flags);
  const howBuilt=s.how_built||s.howBuilt||s.origin||"";
  const chips=[s.license?"License: "+s.license:"",s.status||""]
    .filter(Boolean)
    .map(c=>`<span class="md-chip">${esc(c)}</span>`).join("");
  return `<article class="md-card sd-card${rank<=3?" md-top":""}"
    data-sd-id="${esc(s.id)}">
    <div class="sd-head">
      <span class="sd-rank">${cloning?esc(s.status):"#"+rank}</span>
      <div class="md-score" role="img" aria-label="${scoreKnown?`Score ${score} of 100`:"Score unknown"}"
        style="background:conic-gradient(var(--sky-light,#7cc4ff) 0 ${score}%,rgba(255,255,255,.25) ${score}% 100%)">
        <span><b>${scoreKnown?score:"—"}</b><small>/100</small></span></div>
      <div class="sd-title"><h3>${esc(s.name||"Unnamed strategy")}</h3>
        ${s.author?`<small>by ${esc(s.author)}</small>`:""}</div>
    </div>
    ${chips?`<div class="md-chips">${chips}</div>`:""}
    ${/^https:\/\//.test(s.source_url||"")?`<p class="md-links">
      <a href="${esc(s.source_url)}" target="_blank"
        rel="noopener noreferrer">${icon("link")} Source</a></p>`:""}
    ${howBuilt?`<p class="md-p"><b>How it was built:</b> ${esc(howBuilt)}</p>`:""}
    ${s.logic_summary?`<p class="md-p"><b>Logic:</b> ${esc(s.logic_summary)}</p>`:""}
    ${s.result_evidence||s.evidence_status?`<p class="md-p">
      <b>Result evidence:</b> ${esc(s.result_evidence||"None attached yet.")}
      ${s.evidence_status?`<span class="sd-evidence">${esc(s.evidence_status)}</span>`:""}</p>`:""}
    ${s.why_us?`<p class="md-p"><b>Why we would work on it:</b> ${esc(s.why_us)}</p>`:""}
    ${s.automation_fit?`<p class="md-p"><b>Automation fit:</b> ${esc(s.automation_fit)}</p>`:""}
    ${s.system_alignment?`<p class="md-p"><b>System alignment:</b> ${esc(s.system_alignment)}</p>`:""}
    ${bars?`<div class="md-box"><b class="md-box-title">Score breakdown — why this score</b><div class="md-dims">${bars}</div></div>`:""}
    ${resources?`<div class="md-res"><b>Resources</b><ul>${resources}</ul></div>`:""}
    ${redFlags.length?`<div class="md-p md-warn"><b>Red flags:</b>
      <ul class="sd-flags">${redFlags.map(f=>`<li>${esc(f)}</li>`).join("")}</ul></div>`:""}
    <div class="md-foot">
      ${confirming
        ?`<span class="md-confirm-q">Clone ${esc(s.name||"this strategy")} as a new strategy project?</span>
          <button type="button" class="btn primary" data-sd-clone-confirm="${esc(s.id)}"
            ${locked||busy?"disabled":""}>${busy?"Starting…":"Yes — Clone the Strategy"}</button>
          <button type="button" class="btn" data-sd-clone-cancel="1">Cancel</button>`
        :`<button type="button" class="btn primary md-clone-btn" data-sd-clone="${esc(s.id)}"
            ${locked||busy||cloning?"disabled":""}
            title="${locked?"Owner session only":cloning?"Clone already started":"Start a new strategy project from this candidate"}">
            ${icon("flask")} ${s.status==="cloned"?"Cloned":
              s.status==="cloning"?"Cloning…":"Clone the Strategy"}</button>`}
    </div>
  </article>`;
}
function discoveryToggleHtml(mode){
  const btn=(key,label)=>`<button type="button" class="md-toggle-btn${
    mode===key?" is-active":""}" data-md-mode="${key}"
    aria-pressed="${mode===key?"true":"false"}">${label}</button>`;
  return `<div class="md-toggle" role="group" aria-label="Discovery type">
    ${btn("mentor",icon("teacher")+" Mentor")}
    ${btn("strategy",icon("chart")+" Strategy")}
    ${btn("repositories",icon("folder")+" Repositories")}</div>`;
}
function pageStrategyDiscovery(D,locked){
  if(!locked) strategyDiscoverySyncFromServer(false);
  const ranked=strategyDiscoveryRanked();
  const top=ranked.length&&ranked[0].score!=null&&
    ranked[0].score!==""&&Number.isFinite(Number(ranked[0].score))
    ?Math.max(0,Math.min(100,Number(ranked[0].score))):null;
  const receipt=strategyDiscoveryState.receipt;
  const sourceLabel=strategyDiscoveryState.sync==="synced"
    ?"Live from strategy DB"
    :strategyDiscoveryState.sync==="offline"
      ?"Strategy DB not reachable yet"
      :"Syncing strategy DB…";
  return `<h1>${icon("chart")} Strategy Discovery — next strategy to clone</h1>
  <p class="sub">Research shortlist of published strategies whose rules are
  mechanical enough to automate and test honestly. Every score carries its
  reason; unverified result claims stay NOT_VERIFIED until our own
  pre-registered backtest and holdout say otherwise. ${esc(sourceLabel)}.</p>
  ${discoveryToggleHtml("strategy")}
  ${receipt?`<p class="qd-receipt" role="status">${icon("check")} <b>Receipt:</b>
    ${esc(receipt.receipt||"Received by Adiba")} · board task
    <code>${esc(receipt.board_task_key||"")}</code> · project
    <code>${esc(receipt.project_key||"")}</code></p>`:""}
  ${strategyDiscoveryState.error?`<p class="qd-error" role="alert">${icon("alert")}
    ${esc(strategyDiscoveryState.error)}</p>`:""}
  <div class="learn-hero">
    <div class="learn-hero-main">
      <span class="learn-hero-kicker">Mentor cloning · strategy building · trading</span>
      <h2>Pick the next strategy by evidence,<br>then clone with one click.</h2>
      <p>Each card shows who published it, how it was built, the exact logic,
      result evidence with its verification label, resources, red flags and
      automation fit against our system (Exness instruments, Dhaka sessions,
      2% risk, RR 1:2–1:3).</p>
      <div class="learn-hero-stats">
        <span><b>${ranked.length}</b> shortlisted strategies</span>
        <span><b>${top==null?"—":top}/100</b> top score</span>
        <span><b>Weekly</b> research refresh</span>
      </div>
    </div>
    <div class="learn-progress" role="status">
      <span class="learn-progress-num">${ranked.length}</span>
      <span class="learn-progress-lbl">strategies ranked</span>
      <small>Research Team + Strategy Builder fit-check + QA evidence check.
      Clone starts intake only — Demo Gate stays LOCKED, Tier C is Alex's.</small>
    </div>
  </div>
  ${ranked.length
    ?`<div class="md-grid">
      ${ranked.map((s,i)=>strategyDiscoveryCardHtml(s,
        Number(s.rank)||i+1,locked)).join("")}</div>`
    :`<div class="sd-empty" role="status">
      ${icon("flask")}
      <h2>No strategies in the database yet</h2>
      <p>The strategy shortlist pipeline is not live yet, so this page shows
      nothing rather than invented cards. When the Research Team publishes
      verified candidates to the strategy DB, they will appear here ranked,
      each with logic, evidence label, score reasons, red flags and a
      Clone the Strategy button.</p>
    </div>`}
  <section class="learn-section">
    <div class="learn-section-head"><h2>${icon("users")} How this list stays alive</h2>
    <p>Research Team shortlists published strategies with source links;
    Strategy Builder verifies the logic can be coded exactly; QA checks
    every result claim and keeps it NOT_VERIFIED until independently
    proven. Cloning starts intake → spec → Mama gate → pre-registration →
    backtest → holdout, the same gates as mentor cloning.</p></div>
  </section>
  ${quickDispatchHtml(D,"strategy-discovery")}`;
}
/* Repository Discovery (Alex 2026-12-06; board
   repo-discovery-toggle-20261206): third toggle mode. Data only
   from the DB contract — no curated fallback, no invented cards.
   Contract: id,name,owner,repo_url,category,description,stars,
   license,last_activity,score,score_breakdown,built_strategy,
   evidence_status,how_it_helps,red_flags,status,rank,
   dispatch_status. Dispatch creates a board task (Jamal routing)
   — never Demo/live/trade. */
const repoDiscoveryState={busy:"",receipt:null,error:"",confirm:"",
  candidates:null,sync:"idle",syncing:false,lastSyncAt:0};
function repoDiscoveryStateForTest(patch){
  Object.assign(repoDiscoveryState,patch||{});
  return repoDiscoveryState; }
async function repoDiscoverySyncFromServer(force){
  if(typeof window!=="undefined"&&window.__adibaLivePaused
     &&window.__adibaLivePaused()) return; /* Live OFF: pulling 0 */
  if(typeof document==="undefined"||typeof fetch==="undefined") return;
  if(repoDiscoveryState.syncing) return;
  if(!force&&Date.now()-repoDiscoveryState.lastSyncAt<
     (repoDiscoveryState.sync==="synced"?20000:10000)) return;
  repoDiscoveryState.syncing=true;
  if(repoDiscoveryState.sync!=="synced")
    repoDiscoveryState.sync="syncing";
  try{
    const r=await fetch("/api/v1/repo-discovery/candidates");
    if(!r.ok) throw new Error("repo candidates fetch "+r.status);
    const j=await r.json();
    if(Array.isArray(j.candidates))
      repoDiscoveryState.candidates=j.candidates;
    repoDiscoveryState.sync="synced";
    repoDiscoveryState.lastSyncAt=Date.now();
  }catch(e){
    repoDiscoveryState.sync="offline";
    repoDiscoveryState.lastSyncAt=Date.now();
  }finally{
    repoDiscoveryState.syncing=false;
    if((location.hash||"").indexOf("mentor-discovery")>=0) render();
  } }
function repoDiscoveryRanked(){
  return (repoDiscoveryState.candidates||[]).slice().sort((a,b)=>{
    const ra=Number(a.rank)||999, rb=Number(b.rank)||999;
    return ra-rb||(Number(b.score)||0)-(Number(a.score)||0); }); }
const REPO_DISCOVERY_DIMS=[["license","License / open source",15],
  ["maintenance","Maintenance / activity",15],
  ["security","Security",15],["fit","System fit",20],
  ["evidence","Strategy / result evidence",20],
  ["integration","Integration effort / risk",15]];
function repoEvidenceLabel(status){
  return String(status||"not_verified").toUpperCase(); }
function repoDiscoveryCardHtml(s,rank,locked){
  /* FEBE2305: score null/missing = unknown, মিথ্যা 0 নয়। */
  const scoreKnown=s.score!=null&&s.score!==""&&
    Number.isFinite(Number(s.score));
  const score=scoreKnown
    ?Math.max(0,Math.min(100,Number(s.score))):0;
  const busy=repoDiscoveryState.busy===String(s.id);
  const confirming=repoDiscoveryState.confirm===String(s.id);
  const dispatched=s.dispatch_status==="dispatched";
  const rejected=s.status==="rejected";
  const breakdown=s.score_breakdown||{};
  const bars=REPO_DISCOVERY_DIMS.map(([k,label,dimMax])=>{
    const v=breakdown[k]||{};
    const value=Number(v.value!=null?v.value:v.score)||0;
    const max=Number(v.max)||dimMax;
    const reason=v.reason||v.why||"";
    const pct=max>0?Math.max(0,Math.min(100,value/max*100)):0;
    return `<div class="md-dim" title="${esc(label)}: ${value}/${max}`+
      `${reason?" — "+esc(reason):""}">
      <span class="md-dim-label">${esc(label)}</span>
      <span class="md-dim-bar"><i style="width:${pct}%"></i></span>
      <b>${value}/${max}</b></div>
      ${reason?`<p class="md-dim-why">${esc(reason)}</p>`:""}`;}).join("");
  const built=(s.built_strategy&&typeof s.built_strategy==="object")
    ?s.built_strategy:null;
  const evidence=(built&&built.evidence_status)||s.evidence_status;
  const redFlags=strategyListItems(s.red_flags);
  const stars=Number(s.stars);
  const chips=[s.category||"",s.license?"License: "+s.license:"",
    Number.isFinite(stars)?"★ "+stars.toLocaleString("en-US"):"",
    s.last_activity?"Active "+String(s.last_activity).slice(0,10):"",
    s.status==="conditional"?"Conditional":"",
    rejected?"Rejected":""].filter(Boolean)
    .map(c=>`<span class="md-chip">${esc(c)}</span>`).join("");
  const dispatchDisabled=locked||busy||dispatched||rejected;
  return `<article class="md-card sd-card rd-card${rank<=3?" md-top":""}"
    data-rd-id="${esc(s.id)}">
    <div class="sd-head">
      <span class="sd-rank">${rejected?"Rejected":"#"+rank}</span>
      <div class="md-score" role="img" aria-label="${scoreKnown?`Score ${score} of 100`:"Score unknown"}"
        style="background:conic-gradient(var(--sky-light,#7cc4ff) 0 ${score}%,rgba(255,255,255,.25) ${score}% 100%)">
        <span><b>${scoreKnown?score:"—"}</b><small>/100</small></span></div>
      <div class="sd-title"><h3>${esc(s.name||"Unnamed repository")}</h3>
        ${s.owner?`<small>by ${esc(s.owner)}</small>`:""}</div>
    </div>
    ${chips?`<div class="md-chips">${chips}</div>`:""}
    ${/^https:\/\//.test(s.repo_url||"")?`<p class="md-links">
      <a href="${esc(s.repo_url)}" target="_blank"
        rel="noopener noreferrer">${icon("link")} Repository</a></p>`:""}
    ${s.description?`<p class="md-p">${esc(s.description)}</p>`:""}
    ${built?`<p class="md-p"><b>Built strategy:</b>
      ${esc(built.name||"Recorded in repo")}
      ${(built.summary||built.logic_summary||built.result_claim)
        ?"— "+esc(built.summary||built.logic_summary||built.result_claim):""}
      <span class="sd-evidence">${esc(repoEvidenceLabel(evidence))}</span></p>`
      :`<p class="md-p"><b>Result evidence:</b> No built strategy recorded.
      <span class="sd-evidence">${esc(repoEvidenceLabel(evidence))}</span></p>`}
    ${s.how_it_helps?`<p class="md-p"><b>How it helps us:</b> ${esc(s.how_it_helps)}</p>`:""}
    <div class="md-box"><b class="md-box-title">Score breakdown — why this score</b><div class="md-dims">${bars}</div></div>
    ${redFlags.length?`<div class="md-p md-warn"><b>Red flags:</b>
      <ul class="sd-flags">${redFlags.map(f=>`<li>${esc(f)}</li>`).join("")}</ul></div>`:""}
    <div class="md-foot">
      ${confirming
        ?`<span class="md-confirm-q">Dispatch ${esc(s.name||"this repository")} as a board task for deep analysis and integration planning? No Demo or live trading starts.</span>
          <button type="button" class="btn primary" data-rd-dispatch-confirm="${esc(s.id)}"
            ${dispatchDisabled?"disabled":""}>${busy?"Dispatching…":"Yes — Dispatch"}</button>
          <button type="button" class="btn" data-rd-dispatch-cancel="1">Cancel</button>`
        :`<button type="button" class="btn primary md-clone-btn" data-rd-dispatch="${esc(s.id)}"
            ${dispatchDisabled?"disabled":""}
            title="${locked?"Owner session only":dispatched?"Dispatch already started":rejected?"Rejected candidate":"Create a board task — Jamal routes it to the right team"}">
            ${icon("send")} ${dispatched?"Dispatched":rejected?"Rejected":"Dispatch"}</button>
          ${dispatched&&s.dispatched_board_task_key?`<small>Board task
            <code>${esc(s.dispatched_board_task_key)}</code></small>`:""}`}
    </div>
  </article>`;
}
function pageRepoDiscovery(D,locked){
  if(!locked) repoDiscoverySyncFromServer(false);
  const ranked=repoDiscoveryRanked();
  /* C3: hero count শুধু আসল ranked (shortlisted+conditional,
     rank NOT NULL) — rejected (rank NULL) গোনা নয়। */
  const rankedCount=ranked.filter(s=>s.status!=="rejected"&&
    Number(s.rank)>0).length;
  const top=ranked.length&&ranked[0].score!=null&&
    ranked[0].score!==""&&Number.isFinite(Number(ranked[0].score))
    ?Math.max(0,Math.min(100,Number(ranked[0].score))):null;
  const receipt=repoDiscoveryState.receipt;
  const sourceLabel=repoDiscoveryState.sync==="synced"
    ?"Live from repository DB"
    :repoDiscoveryState.sync==="offline"
      ?"Repository DB not reachable yet"
      :"Syncing repository DB…";
  return `<h1>${icon("folder")} Repository Discovery — already-built trading repositories, ranked</h1>
  <p class="sub">Deep analysis of top open-source trading repositories:
  what is already built, how it would help our system, and how strong the
  evidence really is. Profit claims stay NOT_VERIFIED until our own
  pre-registered tests prove them. ${esc(sourceLabel)}.</p>
  ${discoveryToggleHtml("repositories")}
  ${receipt?`<p class="qd-receipt" role="status">${icon("check")} <b>Receipt:</b>
    ${esc(receipt.receipt||"Received by Adiba")} · board task
    <code>${esc(receipt.board_task_key||"")}</code></p>`:""}
  ${repoDiscoveryState.error?`<p class="qd-error" role="alert">${icon("alert")}
    ${esc(repoDiscoveryState.error)}</p>`:""}
  <div class="learn-hero">
    <div class="learn-hero-main">
      <span class="learn-hero-kicker">Mentor cloning · strategy building · trading</span>
      <h2>Pick the next repository by evidence,<br>then dispatch with one click.</h2>
      <p>Scoring: license, maintenance, security, system fit (Exness
      FX/Gold/crypto, our stack), strategy/result evidence and integration
      effort — 100 total, every dimension with its reason. Dispatch creates
      a board task for analysis and integration planning; Jamal routes it
      to the right team. Nothing goes to Demo or live from here.</p>
      <div class="learn-hero-stats">
        <span><b>${rankedCount}</b> ranked repositories</span>
        <span><b>${top==null?"—":top}/100</b> top score</span>
        <span><b>Weekly</b> research refresh</span>
      </div>
    </div>
    <div class="learn-progress" role="status">
      <span class="learn-progress-num">${rankedCount}</span>
      <span class="learn-progress-lbl">repositories ranked</span>
      <small>Research deep analysis + QA evidence check. Dispatch starts
      board work only — Demo Gate stays LOCKED, Tier C is Alex's.</small>
    </div>
  </div>
  ${ranked.length
    ?`<div class="md-grid">
      ${ranked.map((s,i)=>repoDiscoveryCardHtml(s,
        Number(s.rank)||i+1,locked)).join("")}</div>`
    :`<div class="sd-empty" role="status">
      ${icon("folder")}
      <h2>No repositories in the database yet</h2>
      <p>The repository shortlist pipeline is not live yet, so this page
      shows nothing rather than invented cards. When the Research Team
      publishes deep-analyzed candidates to the repository DB, they will
      appear here ranked, each with license, activity, built-strategy
      evidence label, score reasons, red flags and a Dispatch button.</p>
    </div>`}
  <section class="learn-section">
    <div class="learn-section-head"><h2>${icon("users")} How this list stays alive</h2>
    <p>Research Team deep-analyzes each repository — metadata, code,
    license, maintenance, security, built strategies and their result
    claims with an honest evidence label. QA checks every claim;
    martingale/grid-based, no-license or secret-seeking repositories are
    hard-rejected with the reason recorded. Dispatch hands the work to
    Jamal for routing — analysis and integration planning first, the same
    Mama and Tier C gates as everything else.</p></div>
  </section>
  ${quickDispatchHtml(D,"repo-discovery")}`;
}
function mentorDiscoveryCardHtml(m,rank,locked){
  const total=mentorDiscoveryTotal(m);
  const busy=mentorDiscoveryState.busy===m.key;
  const confirming=mentorDiscoveryState.confirm===m.key;
  const bars=MENTOR_DISCOVERY_DIMS.map(([k,label])=>{
    /* FEBE2305: dim missing = unknown "—/20", মিথ্যা 0 নয়। */
    const raw=m.scores?m.scores[k]:null;
    const known=raw!=null&&raw!==""&&Number.isFinite(Number(raw));
    const v=known?Number(raw):0;
    const why=(m.scoreReasons&&m.scoreReasons[k])||"";
    return `<div class="md-dim" title="${esc(label)}: ${known?v+"/20":"unknown"} — ${esc(why)}">
      <span class="md-dim-label">${esc(label)}</span>
      <span class="md-dim-bar"><i style="width:${Math.max(0,Math.min(100,v*5))}%"></i></span>
      <b>${known?v:"—"}/20</b></div>
      ${why?`<p class="md-dim-why">${esc(why)}</p>`:""}`;}).join("");
  const resources=(m.resources||[]).map(r=>
    `<li>${icon("check")}<span>${esc(r)}</span></li>`).join("");
  const photo=m.photo||MENTOR_DISCOVERY_PHOTOS[m.key]||{};
  const cloning=m.status==="cloning"||m.status==="cloned";
  const chips=[m.style,m.instruments,m.timeframes].filter(Boolean)
    .map(c=>`<span class="md-chip">${esc(c)}</span>`).join("");
  return `<article class="md-card${rank<=3?" md-top":""}" data-md-key="${esc(m.key)}">
    <div class="md-hero">
      ${photo.src?`<img class="md-photo" src="${esc(photo.src)}" alt="${esc(m.name)}"
        loading="${rank<=3?"eager":"lazy"}" decoding="async" width="720" height="450">`:""}
      <span class="md-hero-shade" aria-hidden="true"></span>
      <span class="md-rank">${cloning?esc(m.status):"#"+rank}</span>
      <div class="md-score" role="img" aria-label="${total==null?"Score unknown":`Score ${total} of 100`}"
        style="background:conic-gradient(var(--sky-light,#7cc4ff) 0 ${total||0}%,rgba(255,255,255,.25) ${total||0}% 100%)">
        <span><b>${total==null?"—":total}</b><small>/100</small></span></div>
      <div class="md-hero-title"><h3>${esc(m.name)}</h3>
        ${photo.kind?`<small>${esc(photo.kind)}</small>`:""}</div>
    </div>
    <div class="md-chips">${chips}</div>
    <p class="md-links">
      ${/^https:\/\//.test(m.channelUrl||"")?`<a href="${esc(m.channelUrl)}" target="_blank" rel="noopener noreferrer">${icon("play")} ${esc(m.channel||"Channel")}</a>`:""}
      ${/^https:\/\//.test(m.website||"")?`<a href="${esc(m.website)}" target="_blank" rel="noopener noreferrer">${icon("link")} Website</a>`:""}
    </p>
    ${m.background?`<p class="md-p"><b>Who:</b> ${esc(m.background)}</p>`:""}
    ${m.coreStrategy?`<p class="md-p"><b>Core strategy:</b> ${esc(m.coreStrategy)}</p>`:""}
    ${m.automationFit?`<p class="md-p"><b>Why choose / automation fit:</b> ${esc(m.automationFit)}</p>`:""}
    ${m.reputation?`<p class="md-p"><b>Reputation evidence:</b> ${esc(m.reputation)}</p>`:""}
    ${m.redFlags?`<p class="md-p md-warn"><b>Red flags:</b> ${esc(m.redFlags)}</p>`:""}
    <div class="md-box"><b class="md-box-title">Score breakdown — কেন এই score</b><div class="md-dims">${bars}</div></div>
    ${resources?`<div class="md-res"><b>Resources shortlist — engine বানাতে আগে লাগবে</b><ul>${resources}</ul></div>`:""}
    ${m.chance?`<p class="md-p md-chance"><b>Profitable chance:</b> ${esc(m.chance)}</p>`:""}
    <div class="md-foot">
      ${confirming
        ?`<span class="md-confirm-q">Clone ${esc(m.name)} as a new mentor project?</span>
          <button type="button" class="btn primary" data-md-clone-confirm="${esc(m.key)}"
            ${locked||busy?"disabled":""}>${busy?"Starting…":"Yes — Clone the Mentor"}</button>
          <button type="button" class="btn" data-md-clone-cancel="1">Cancel</button>`
        :`<button type="button" class="btn primary md-clone-btn" data-md-clone="${esc(m.key)}"
            ${locked||busy||cloning?"disabled":""}
            title="${locked?"Owner session only":cloning?"Clone already started":"Start a new mentor project from this candidate"}">
            ${icon("teacher")} ${m.status==="cloned"?"Cloned":
              m.status==="cloning"?"Cloning…":"Clone the Mentor"}</button>
          ${cloning&&m.cloned_board_task_key?`<small>Board task
            <code>${esc(m.cloned_board_task_key)}</code></small>`:""}`}
    </div>
  </article>`;
}
function pageMentorDiscovery(D){
  const locked=isReadOnlyView()||
    (D&&D.principal_kind&&D.principal_kind!=="owner");
  if(mentorDiscoveryState.mode==="strategy")
    return pageStrategyDiscovery(D,locked);
  if(mentorDiscoveryState.mode==="repositories")
    return pageRepoDiscovery(D,locked);
  const chunkGate=routeChunkGateHtml("mentor-discovery",
    "Mentor Discovery — next mentor to clone");
  if(chunkGate) return chunkGate;
  if(!locked) mentorDiscoverySyncFromServer(false);
  const ranked=mentorDiscoveryMain();
  const cloned=mentorDiscoveryCloned();
  const shortlisted=ranked;
  const top=shortlisted.length?mentorDiscoveryTotal(shortlisted[0]):null;
  const receipt=mentorDiscoveryState.receipt;
  const refresh=mentorDiscoveryState.refresh;
  const sourceLabel=mentorDiscoveryState.sync==="synced"
    ?"Live from candidate DB"
    :mentorDiscoveryState.sync==="offline"
      ?"Offline fallback — curated "+MENTOR_DISCOVERY_UPDATED
      :"Syncing candidate DB…";
  return `<h1>${icon("search")} Mentor Discovery — next mentor to clone</h1>
  <p class="sub">Internet research shortlist of top scalping &amp; intraday
  mentors whose strategies are mechanical enough to automate. Research Team
  refreshes weekly; every score carries its reason, unverified claims stay
  NOT_VERIFIED. ${esc(sourceLabel)}${refresh&&refresh.scheduled_for?
    " · weekly refresh "+esc(String(refresh.scheduled_for).slice(0,10))+
    " ("+esc(refresh.status||"")+ ")" :""}.</p>
  ${discoveryToggleHtml("mentor")}
  ${receipt?`<p class="qd-receipt" role="status">${icon("check")} <b>Receipt:</b>
    ${esc(receipt.receipt||"Received by Adiba")} · board task
    <code>${esc(receipt.board_task_key||"")}</code> · project
    <code>${esc(receipt.project_key||"")}</code> · chat thread
    <code>${esc(receipt.chat_thread_key||"")}</code> — folder scaffold +
    Muse side chat are dispatched as the first clone subtask.</p>`:""}
  ${mentorDiscoveryState.error?`<p class="qd-error" role="alert">${icon("alert")}
    ${esc(mentorDiscoveryState.error)}</p>`:""}
  <div class="learn-hero">
    <div class="learn-hero-main">
      <span class="learn-hero-kicker">Mentor cloning · strategy building · trading</span>
      <h2>Pick the next mentor by evidence,<br>then clone with one click.</h2>
      <p>Scoring: rule clarity/automation, reputation/evidence,
      scalping-intraday fit, resource depth and alignment with our system
      (Exness instruments, Dhaka sessions, 2% risk, RR 1:2–1:3) — 20 each,
      100 total. Chance notes are honest conditions, never a guarantee.</p>
      <div class="learn-hero-stats">
        <span><b>${shortlisted.length}</b> shortlisted mentors</span>
        <span><b>${top==null?"—":top}/100</b> top score</span>
        <span><b>${cloned.length}</b> already cloned — excluded below</span>
        <span><b>Weekly</b> research refresh</span>
      </div>
    </div>
    <div class="learn-progress" role="status">
      <span class="learn-progress-num">${ranked.length}</span>
      <span class="learn-progress-lbl">candidates in discovery</span>
      <small>Research Team + Strategy Builder fit-check + QA evidence check.
      Clone starts intake only — Demo Gate stays LOCKED, Tier C is Alex's.</small>
    </div>
  </div>
  <div class="md-grid">
    ${ranked.map((m,i)=>mentorDiscoveryCardHtml(m,i+1,locked)).join("")}
  </div>
  ${cloned.length?`<section class="learn-section md-cloned-section">
    <div class="learn-section-head"><h2>${icon("teacher")} Already cloned — mentor projects (${cloned.length})</h2>
    <p>These mentors were already given for cloning, so they no longer
    appear in the main discovery list above and are not counted in it.
    They live in their own mentor projects; discovery refill brings in
    other mentors instead — never these again.</p></div>
    <div class="md-grid">
      ${cloned.map((m,i)=>mentorDiscoveryCardHtml(m,i+1,locked)).join("")}
    </div>
  </section>`:""}
  <section class="learn-section">
    <div class="learn-section-head"><h2>${icon("users")} How this list stays alive</h2>
    <p>Research Team shortlists 8–10 candidates and re-scores weekly;
    Strategy Builder verifies automation fit; QA checks reputation claims.
    New candidate enters only with source links — invented numbers: 0.
    A cloned mentor leaves the main list at once (count drops honestly
    until refill), and refill excludes every already-cloned mentor.
    When you clone one, Adiba opens the mentor project + a new chat, runs
    intake → resource map → transcript → rules → spec → Mama gate →
    pre-registration → backtest, exactly like Inner Circle Trader (ICT) · Mentor 01, Rayner Teo · Mentor 02 and The Trading Channel · Mentor 03.</p></div>
  </section>
  ${quickDispatchHtml(D,"mentor-discovery")}`;
}
/*__DISCOVERY_LOGIC_END__*/
/*__DISCOVERY_HANDLER_FN_START__*/
async function discoveryHandleClick(e){
/*__DISCOVERY_HANDLER_START__*/
    const mdMode=e.target.closest("[data-md-mode]");
    if(mdMode){
      mentorDiscoveryState.mode=
        ["strategy","repositories"].includes(mdMode.dataset.mdMode)
          ?mdMode.dataset.mdMode:"mentor";
      mentorDiscoveryState.error="";
      strategyDiscoveryState.error="";
      repoDiscoveryState.error="";
      render(); return;
    }
    const sdClone=e.target.closest("[data-sd-clone]");
    if(sdClone){
      if(readOnlyGuard()) return;
      strategyDiscoveryState.confirm=sdClone.dataset.sdClone;
      strategyDiscoveryState.error=""; render(); return;
    }
    const sdCancel=e.target.closest("[data-sd-clone-cancel]");
    if(sdCancel){ strategyDiscoveryState.confirm=""; render(); return; }
    const sdConfirm=e.target.closest("[data-sd-clone-confirm]");
    if(sdConfirm){
      if(readOnlyGuard()) return;
      const s=strategyDiscoveryRanked()
        .find(x=>String(x.id)===sdConfirm.dataset.sdCloneConfirm);
      if(!s) return;
      strategyDiscoveryState.busy=String(s.id);
      strategyDiscoveryState.error="";
      render();
      try{
        const r=await fetch("/api/v1/strategy-discovery/clone",
          {method:"POST",headers:{"Content-Type":"application/json"},
           body:JSON.stringify({strategy_id:s.id})});
        const j=await r.json().catch(()=>({}));
        if(r.ok&&j.ok!==false){
          strategyDiscoveryState.receipt=(j&&j.result)||{};
          strategyDiscoveryState.confirm="";
          toast("Clone started — strategy project and board task created",
            "success","Receipt");
          strategyDiscoveryState.lastSyncAt=0;
          await strategyDiscoverySyncFromServer(true);
          loadData();
        }else if(r.status===404||r.status===501){
          strategyDiscoveryState.confirm="";
          strategyDiscoveryState.error=
            "Clone endpoint pending — the backend strategy pipeline "+
            "is not live yet. Nothing was started.";
          toast(strategyDiscoveryState.error,"error","Clone pending");
        }else{
          strategyDiscoveryState.error=j.error||"Could not start the clone";
          toast(strategyDiscoveryState.error,"error","Clone failed");
        }
      }catch(err){
        strategyDiscoveryState.error="Cannot reach the server";
        toast(strategyDiscoveryState.error,"error","Clone failed");
      }
      strategyDiscoveryState.busy=""; render();
      return;
    }
    const rdDispatch=e.target.closest("[data-rd-dispatch]");
    if(rdDispatch){
      if(readOnlyGuard()) return;
      repoDiscoveryState.confirm=rdDispatch.dataset.rdDispatch;
      repoDiscoveryState.error=""; render(); return;
    }
    const rdCancel=e.target.closest("[data-rd-dispatch-cancel]");
    if(rdCancel){ repoDiscoveryState.confirm=""; render(); return; }
    const rdConfirm=e.target.closest("[data-rd-dispatch-confirm]");
    if(rdConfirm){
      if(readOnlyGuard()) return;
      const s=repoDiscoveryRanked()
        .find(x=>String(x.id)===rdConfirm.dataset.rdDispatchConfirm);
      if(!s) return;
      repoDiscoveryState.busy=String(s.id);
      repoDiscoveryState.error="";
      render();
      try{
        const r=await fetch("/api/v1/repo-discovery/dispatch",
          {method:"POST",headers:{"Content-Type":"application/json"},
           body:JSON.stringify({candidate_key:s.id})});
        const j=await r.json().catch(()=>({}));
        if(r.ok&&j.ok!==false){
          repoDiscoveryState.receipt=(j&&j.result)||{};
          repoDiscoveryState.confirm="";
          toast("Dispatch started — board task created, Jamal will route it",
            "success","Receipt");
          repoDiscoveryState.lastSyncAt=0;
          await repoDiscoverySyncFromServer(true);
          loadData();
        }else{
          repoDiscoveryState.error=j.error||"Could not dispatch this repository";
          toast(repoDiscoveryState.error,"error","Dispatch failed");
        }
      }catch(err){
        repoDiscoveryState.error="Cannot reach the server";
        toast(repoDiscoveryState.error,"error","Dispatch failed");
      }
      repoDiscoveryState.busy=""; render();
      return;
    }
    const mdClone=e.target.closest("[data-md-clone]");
    if(mdClone){
      if(readOnlyGuard()) return;
      mentorDiscoveryState.confirm=mdClone.dataset.mdClone;
      mentorDiscoveryState.error=""; render(); return;
    }
    const mdCancel=e.target.closest("[data-md-clone-cancel]");
    if(mdCancel){ mentorDiscoveryState.confirm=""; render(); return; }
    const mdConfirm=e.target.closest("[data-md-clone-confirm]");
    if(mdConfirm){
      if(readOnlyGuard()) return;
      const m=mentorDiscoveryCandidates()
        .find(x=>x.key===mdConfirm.dataset.mdCloneConfirm);
      if(!m) return;
      mentorDiscoveryState.busy=m.key; mentorDiscoveryState.error="";
      render();
      try{
        const r=await fetch("/api/v1/mentor-discovery/clone",
          {method:"POST",headers:{"Content-Type":"application/json"},
           body:JSON.stringify({candidate_key:m.key})});
        const j=await r.json().catch(()=>({}));
        if(r.ok&&j.ok!==false){
          mentorDiscoveryState.receipt=(j&&j.result)||{};
          mentorDiscoveryState.confirm="";
          toast("Clone started — project, board task and chat thread created",
            "success","Receipt");
          mentorDiscoveryState.lastSyncAt=0;
          await mentorDiscoverySyncFromServer(true);
          loadData();
        }else{
          mentorDiscoveryState.error=j.error||"Could not start the clone";
          toast(mentorDiscoveryState.error,"error","Clone failed");
        }
      }catch(err){
        mentorDiscoveryState.error="Cannot reach the server";
        toast(mentorDiscoveryState.error,"error","Clone failed");
      }
      mentorDiscoveryState.busy=""; render();
      return;
    }
/*__DISCOVERY_HANDLER_END__*/
}
/*__DISCOVERY_HANDLER_FN_END__*/
return {pageMentorDiscovery,discoveryHandleClick,mentorDiscoveryState,mentorDiscoveryStateForTest,mentorDiscoveryTotal,MENTOR_DISCOVERY_CLONED_KEYS,mentorDiscoveryIsCloned,mentorDiscoveryCandidates,mentorDiscoveryRanked,mentorDiscoveryMain,mentorDiscoveryCloned,mentorDiscoverySyncFromServer,strategyDiscoveryState,strategyDiscoveryStateForTest,strategyDiscoverySyncFromServer,strategyDiscoveryRanked,strategyDiscoveryCardHtml,discoveryToggleHtml,pageStrategyDiscovery,repoDiscoveryState,repoDiscoveryStateForTest,repoDiscoverySyncFromServer,repoDiscoveryRanked,repoDiscoveryCardHtml,pageRepoDiscovery};
}
/*__CHUNK_LOGIC_END__*/
const data={MENTOR_DISCOVERY_UPDATED,MENTOR_DISCOVERY_DIMS,
  MENTOR_DISCOVERY_PHOTOS,MENTOR_DISCOVERY,createDiscoveryPage};
if(typeof window!=="undefined") window.__chunk_mentor_discovery_data=data;
if(typeof module!=="undefined"&&module.exports) module.exports=data;
})();
