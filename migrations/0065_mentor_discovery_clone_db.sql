-- 0065_mentor_discovery_clone_db.sql — Mentor Discovery candidate DB,
-- এক-click clone transaction ও weekly refresh schedule/activate
-- (Alex 2026-12-06 02:32; board
-- backend-clone-endpoint-candidate-db-weekly-cron-20261206)।
-- Planning: backend/MENTOR-DISCOVERY-CLONE-DB-WEEKLY-PLANNING-2026-12-06.md
-- Guideline: teams/research/MENTOR-DISCOVERY-CLONE-CRITERIA-GUIDELINE-FINAL-2026-12-06.md
-- * Candidate সত্য এখন DB-তে: score+কারণ, photo kind, red flag,
--   resources, status/rank; score বদল history-তে থাকে।
-- * Clone শুধু Alex owner actor: candidate row lock, duplicate
--   idempotent receipt; mentor/project/list/team/coordinator/chat
--   thread/board task+subtask+chain এক transaction-এ।
-- * Folder scaffold ও Muse side chat DB-র বাইরে — clone task-এর
--   প্রথম subtask-এ dispatch, receipt-এ pending স্পষ্ট।
-- * Weekly cron research বানায় না: Research Team task schedule/
--   activate করে; candidate update সরু function দিয়ে।
-- * Tier C auto নয়; Demo Gate LOCKED। Idempotent।
-- Down: 0065_mentor_discovery_clone_db_down.sql (ops মাত্র)।
BEGIN;

CREATE TABLE IF NOT EXISTS mentor_discovery_candidates (
    tenant_id TEXT NOT NULL REFERENCES tenants(slug)
        ON DELETE RESTRICT ON UPDATE CASCADE,
    candidate_key TEXT NOT NULL
        CHECK (candidate_key ~ '^[a-z0-9][a-z0-9-]{1,60}$'),
    name TEXT NOT NULL CHECK (length(btrim(name)) >= 2),
    channel TEXT NOT NULL DEFAULT 'UNKNOWN',
    channel_url TEXT NOT NULL DEFAULT 'UNKNOWN',
    website TEXT NOT NULL DEFAULT 'UNKNOWN',
    style TEXT NOT NULL,
    instruments TEXT NOT NULL,
    timeframes TEXT NOT NULL,
    background TEXT,
    core_strategy TEXT NOT NULL,
    automation_fit TEXT NOT NULL,
    reputation_evidence TEXT NOT NULL,
    resources JSONB NOT NULL CHECK (jsonb_typeof(resources)='array'
        AND jsonb_array_length(resources) >= 2),
    red_flags JSONB NOT NULL CHECK (jsonb_typeof(red_flags)='array'
        AND jsonb_array_length(red_flags) >= 1),
    scores JSONB NOT NULL CHECK (jsonb_typeof(scores)='object'),
    score_reasons JSONB NOT NULL
        CHECK (jsonb_typeof(score_reasons)='object'),
    total_score INTEGER NOT NULL CHECK (total_score BETWEEN 0 AND 100),
    chance TEXT NOT NULL,
    photo_src TEXT NOT NULL CHECK (
        photo_src ~ '^/[a-z0-9][a-z0-9-]*\.(webp|png|jpg)$'
        OR photo_src ~ '^https://[^[:space:]]+$'),
    photo_kind TEXT NOT NULL CHECK (length(btrim(photo_kind)) >= 3),
    status TEXT NOT NULL DEFAULT 'shortlisted'
        CHECK (status IN ('shortlisted','cloning','cloned','rejected')),
    rank_position INTEGER CHECK (rank_position IS NULL OR rank_position > 0),
    source_ref TEXT NOT NULL,
    last_researched_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    cloned_mentor_id TEXT,
    cloned_project_key TEXT,
    cloned_board_task_key TEXT,
    cloned_chat_thread_key TEXT,
    cloned_at TIMESTAMPTZ,
    cloned_by TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, candidate_key),
    CHECK (total_score =
        coalesce((scores->>'clarity')::int, -1000)
        + coalesce((scores->>'reputation')::int, -1000)
        + coalesce((scores->>'fit')::int, -1000)
        + coalesce((scores->>'resources')::int, -1000)
        + coalesce((scores->>'alignment')::int, -1000)),
    CHECK ((scores->>'clarity')::int BETWEEN 0 AND 20
        AND (scores->>'reputation')::int BETWEEN 0 AND 20
        AND (scores->>'fit')::int BETWEEN 0 AND 20
        AND (scores->>'resources')::int BETWEEN 0 AND 20
        AND (scores->>'alignment')::int BETWEEN 0 AND 20),
    CHECK (length(coalesce(score_reasons->>'clarity','')) >= 8
        AND length(coalesce(score_reasons->>'reputation','')) >= 8
        AND length(coalesce(score_reasons->>'fit','')) >= 8
        AND length(coalesce(score_reasons->>'resources','')) >= 8
        AND length(coalesce(score_reasons->>'alignment','')) >= 8),
    CHECK ((status IN ('cloning','cloned'))
        = (cloned_at IS NOT NULL)),
    FOREIGN KEY (tenant_id, cloned_mentor_id)
        REFERENCES mentors(tenant_id, mentor_id) ON DELETE SET NULL,
    FOREIGN KEY (tenant_id, cloned_project_key)
        REFERENCES spaces(tenant_id, space_key) ON DELETE SET NULL,
    FOREIGN KEY (tenant_id, cloned_board_task_key)
        REFERENCES tasks(tenant_id, task_key) ON DELETE SET NULL,
    FOREIGN KEY (tenant_id, cloned_chat_thread_key)
        REFERENCES chat_threads(tenant_id, thread_key)
        ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_mentor_discovery_rank
    ON mentor_discovery_candidates
    (tenant_id, status, total_score DESC, candidate_key);

CREATE TABLE IF NOT EXISTS mentor_discovery_score_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id TEXT NOT NULL,
    candidate_key TEXT NOT NULL,
    scores JSONB NOT NULL,
    score_reasons JSONB NOT NULL,
    total_score INTEGER NOT NULL CHECK (total_score BETWEEN 0 AND 100),
    source_ref TEXT NOT NULL,
    change_reason TEXT NOT NULL,
    recorded_by TEXT NOT NULL,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    FOREIGN KEY (tenant_id, candidate_key)
        REFERENCES mentor_discovery_candidates(tenant_id, candidate_key)
        ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_mentor_discovery_history
    ON mentor_discovery_score_history
    (tenant_id, candidate_key, recorded_at DESC);

CREATE TABLE IF NOT EXISTS mentor_discovery_refresh_runs (
    tenant_id TEXT NOT NULL REFERENCES tenants(slug)
        ON DELETE RESTRICT ON UPDATE CASCADE,
    run_key TEXT NOT NULL
        CHECK (run_key ~ '^mentor-discovery-refresh-[0-9]{4}-W[0-9]{2}$'),
    scheduled_for TIMESTAMPTZ NOT NULL,
    status TEXT NOT NULL DEFAULT 'scheduled'
        CHECK (status IN ('scheduled','running','completed','failed')),
    board_task_key TEXT,
    candidate_count_before INTEGER,
    candidate_count_after INTEGER,
    summary TEXT,
    evidence_ref TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, run_key),
    FOREIGN KEY (tenant_id, board_task_key)
        REFERENCES tasks(tenant_id, task_key) ON DELETE SET NULL
);

DO $$
DECLARE t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY[
        'mentor_discovery_candidates',
        'mentor_discovery_score_history',
        'mentor_discovery_refresh_runs'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('DROP POLICY IF EXISTS tenant_select_own ON %I', t);
        EXECUTE format('DROP POLICY IF EXISTS tenant_insert ON %I', t);
        EXECUTE format('DROP POLICY IF EXISTS tenant_update ON %I', t);
        EXECUTE format('DROP POLICY IF EXISTS tenant_delete ON %I', t);
        EXECUTE format(
            'CREATE POLICY tenant_select_own ON %I FOR SELECT USING ('
            '(SELECT app_is_ops()) OR ((SELECT app_owner_view()) AND '
            '((SELECT app_current_tenant()) IN (''all'','''') OR '
            'tenant_id=(SELECT app_current_tenant()))) OR '
            '(tenant_id=(SELECT app_current_tenant()) AND '
            '(SELECT app_tenant_member((SELECT app_current_tenant())))))', t);
        EXECUTE format(
            'CREATE POLICY tenant_insert ON %I FOR INSERT WITH CHECK ('
            '(SELECT app_is_ops()) OR '
            '(current_setting(''app.owner_view'',true) IS DISTINCT FROM ''on'' '
            'AND tenant_id=(SELECT app_current_tenant()) AND '
            '(SELECT app_tenant_member((SELECT app_current_tenant())))))', t);
        EXECUTE format(
            'CREATE POLICY tenant_update ON %I FOR UPDATE USING ('
            '(SELECT app_is_ops()) OR '
            '(current_setting(''app.owner_view'',true) IS DISTINCT FROM ''on'' '
            'AND tenant_id=(SELECT app_current_tenant()) AND '
            '(SELECT app_tenant_member((SELECT app_current_tenant()))))) '
            'WITH CHECK ((SELECT app_is_ops()) OR '
            '(current_setting(''app.owner_view'',true) IS DISTINCT FROM ''on'' '
            'AND tenant_id=(SELECT app_current_tenant()) AND '
            '(SELECT app_tenant_member((SELECT app_current_tenant())))))', t);
        EXECUTE format(
            'CREATE POLICY tenant_delete ON %I FOR DELETE USING ('
            '(SELECT app_is_ops()) OR '
            '(current_setting(''app.owner_view'',true) IS DISTINCT FROM ''on'' '
            'AND tenant_id=(SELECT app_current_tenant()) AND '
            '(SELECT app_tenant_member((SELECT app_current_tenant())))))', t);
        EXECUTE format('DROP TRIGGER IF EXISTS trg_board_notify ON %I', t);
        EXECUTE format(
            'CREATE TRIGGER trg_board_notify AFTER INSERT OR UPDATE OR DELETE '
            'ON %I FOR EACH ROW EXECUTE FUNCTION board_notify()', t);
        EXECUTE format('REVOKE ALL ON %I FROM PUBLIC', t);
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='adiba_api') THEN
            EXECUTE format('GRANT SELECT ON %I TO adiba_api', t);
            EXECUTE format(
                'REVOKE INSERT, UPDATE, DELETE ON %I FROM adiba_api', t);
        END IF;
    END LOOP;
END $$;

-- Seed: 2026-12-06 curated shortlist হুবহু; conflict-এ research
-- update overwrite নয়।
WITH seed AS (
    SELECT * FROM jsonb_to_recordset($seed$[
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
  "total": 84,
  "photo": {
   "src": "/mentor-trader-dale.webp",
   "kind": "Photo · trader-dale.com"
  }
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
  "total": 81,
  "photo": {
   "src": "/mentor-daviddtech.webp",
   "kind": "Channel banner · Davidd"
  }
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
  "total": 80,
  "photo": {
   "src": "/mentor-kevin-davey.webp",
   "kind": "Photo · kjtradingsystems.com"
  }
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
  "total": 80,
  "photo": {
   "src": "/mentor-secret-mindset.webp",
   "kind": "Channel banner · face not public"
  }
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
  "total": 78,
  "photo": {
   "src": "/mentor-bob-volman.webp",
   "kind": "Book cover · no public face photo"
  }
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
  "total": 77,
  "photo": {
   "src": "/mentor-lance-beggs.webp",
   "kind": "Photo · Lance Beggs"
  }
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
  "total": 77,
  "photo": {
   "src": "/mentor-smb-capital.webp",
   "kind": "Photo · Mike Bellafiore, SMB"
  }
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
  "total": 77,
  "photo": {
   "src": "/mentor-brad-goh.webp",
   "kind": "Photo · Brad Goh"
  }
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
  "total": 74,
  "photo": {
   "src": "/mentor-smart-risk.webp",
   "kind": "Channel banner · anonymous"
  }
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
  "total": 71,
  "photo": {
   "src": "/mentor-tom-hougaard.webp",
   "kind": "Photo · Tom Hougaard"
  }
 }
]
$seed$::jsonb) AS x(
        key TEXT, name TEXT, channel TEXT, "channelUrl" TEXT,
        website TEXT, style TEXT, instruments TEXT, timeframes TEXT,
        "coreStrategy" TEXT, reputation TEXT, "automationFit" TEXT,
        resources JSONB, "redFlags" JSONB, scores JSONB,
        "scoreReasons" JSONB, chance TEXT, total INTEGER, photo JSONB)
), ranked AS (
    SELECT *, row_number() OVER (ORDER BY total DESC, key)::int AS rn
    FROM seed
)
INSERT INTO mentor_discovery_candidates (
    tenant_id, candidate_key, name, channel, channel_url, website,
    style, instruments, timeframes, core_strategy, automation_fit,
    reputation_evidence, resources, red_flags, scores, score_reasons,
    total_score, chance, photo_src, photo_kind, status, rank_position,
    source_ref, last_researched_at)
SELECT 'adiba', key, name, channel, "channelUrl", website, style,
    instruments, timeframes, "coreStrategy", "automationFit",
    reputation, resources, "redFlags", scores, "scoreReasons", total,
    chance, photo->>'src', photo->>'kind', 'shortlisted', rn,
    'teams/research/MENTOR-DISCOVERY-SHORTLIST-2026-12-06.md',
    '2026-12-06 01:56:00+06'::timestamptz
FROM ranked
ON CONFLICT (tenant_id, candidate_key) DO NOTHING;

INSERT INTO mentor_discovery_score_history (
    tenant_id, candidate_key, scores, score_reasons, total_score,
    source_ref, change_reason, recorded_by, recorded_at)
SELECT c.tenant_id, c.candidate_key, c.scores, c.score_reasons,
    c.total_score, c.source_ref, 'initial curated shortlist seed',
    'Research Team', c.last_researched_at
FROM mentor_discovery_candidates c
WHERE c.tenant_id='adiba'
  AND NOT EXISTS (
      SELECT 1 FROM mentor_discovery_score_history h
      WHERE h.tenant_id=c.tenant_id
        AND h.candidate_key=c.candidate_key
        AND h.change_reason='initial curated shortlist seed');

CREATE OR REPLACE FUNCTION mentor_discovery_recompute_ranks(
    p_tenant TEXT
) RETURNS VOID AS $$
BEGIN
    WITH ranked AS (
        SELECT candidate_key,
               row_number() OVER (
                   ORDER BY total_score DESC, candidate_key)::int AS rn
        FROM mentor_discovery_candidates
        WHERE tenant_id=p_tenant AND status='shortlisted'
    )
    UPDATE mentor_discovery_candidates c
    SET rank_position=r.rn, updated_at=now()
    FROM ranked r
    WHERE c.tenant_id=p_tenant AND c.candidate_key=r.candidate_key;
    UPDATE mentor_discovery_candidates
    SET rank_position=NULL, updated_at=now()
    WHERE tenant_id=p_tenant AND status<>'shortlisted'
      AND rank_position IS NOT NULL;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;
REVOKE ALL ON FUNCTION mentor_discovery_recompute_ranks(TEXT) FROM PUBLIC;

CREATE OR REPLACE FUNCTION upsert_mentor_discovery_candidate(
    p_candidate JSONB, p_change_reason TEXT
) RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := app_current_tenant();
    v_actor TEXT := nullif(current_setting('app.actor', true), '');
    v_key TEXT := p_candidate->>'key';
    v_old mentor_discovery_candidates%ROWTYPE;
    v_total INTEGER;
    v_status TEXT := coalesce(p_candidate->>'status', 'shortlisted');
BEGIN
    IF v_tenant IS NULL OR NOT app_tenant_member(v_tenant) THEN
        RAISE EXCEPTION 'tenant_required';
    END IF;
    IF current_setting('app.owner_view', true)='on' THEN
        RAISE EXCEPTION 'owner_view_read_only';
    END IF;
    IF v_actor NOT IN ('Research Team','Jamal','Adiba') THEN
        RAISE EXCEPTION 'research_only';
    END IF;
    IF v_key IS NULL OR v_key !~ '^[a-z0-9][a-z0-9-]{1,60}$'
       OR length(btrim(coalesce(p_change_reason,''))) < 8
       OR v_status NOT IN ('shortlisted','rejected') THEN
        RAISE EXCEPTION 'invalid_candidate';
    END IF;
    v_total := coalesce((p_candidate#>>'{scores,clarity}')::int,-1000)
        + coalesce((p_candidate#>>'{scores,reputation}')::int,-1000)
        + coalesce((p_candidate#>>'{scores,fit}')::int,-1000)
        + coalesce((p_candidate#>>'{scores,resources}')::int,-1000)
        + coalesce((p_candidate#>>'{scores,alignment}')::int,-1000);
    SELECT * INTO v_old FROM mentor_discovery_candidates
    WHERE tenant_id=v_tenant AND candidate_key=v_key FOR UPDATE;
    IF FOUND AND v_old.status IN ('cloning','cloned') THEN
        v_status := v_old.status;
    END IF;
    INSERT INTO mentor_discovery_candidates (
        tenant_id,candidate_key,name,channel,channel_url,website,style,
        instruments,timeframes,background,core_strategy,automation_fit,
        reputation_evidence,resources,red_flags,scores,score_reasons,
        total_score,chance,photo_src,photo_kind,status,source_ref,
        last_researched_at,updated_at)
    VALUES (
        v_tenant,v_key,p_candidate->>'name',
        coalesce(p_candidate->>'channel','UNKNOWN'),
        coalesce(p_candidate->>'channelUrl','UNKNOWN'),
        coalesce(p_candidate->>'website','UNKNOWN'),
        p_candidate->>'style',p_candidate->>'instruments',
        p_candidate->>'timeframes',p_candidate->>'background',
        p_candidate->>'coreStrategy',p_candidate->>'automationFit',
        p_candidate->>'reputation',p_candidate->'resources',
        p_candidate->'redFlags',p_candidate->'scores',
        p_candidate->'scoreReasons',v_total,p_candidate->>'chance',
        p_candidate#>>'{photo,src}',p_candidate#>>'{photo,kind}',
        v_status,
        coalesce(p_candidate->>'sourceRef',
            'teams/research/MENTOR-DISCOVERY-SHORTLIST-2026-12-06.md'),
        now(),now())
    ON CONFLICT (tenant_id,candidate_key) DO UPDATE SET
        name=EXCLUDED.name,channel=EXCLUDED.channel,
        channel_url=EXCLUDED.channel_url,website=EXCLUDED.website,
        style=EXCLUDED.style,instruments=EXCLUDED.instruments,
        timeframes=EXCLUDED.timeframes,background=EXCLUDED.background,
        core_strategy=EXCLUDED.core_strategy,
        automation_fit=EXCLUDED.automation_fit,
        reputation_evidence=EXCLUDED.reputation_evidence,
        resources=EXCLUDED.resources,red_flags=EXCLUDED.red_flags,
        scores=EXCLUDED.scores,score_reasons=EXCLUDED.score_reasons,
        total_score=EXCLUDED.total_score,chance=EXCLUDED.chance,
        photo_src=EXCLUDED.photo_src,photo_kind=EXCLUDED.photo_kind,
        status=EXCLUDED.status,source_ref=EXCLUDED.source_ref,
        last_researched_at=now(),updated_at=now();
    IF NOT FOUND OR v_old.scores IS DISTINCT FROM p_candidate->'scores'
       OR v_old.score_reasons IS DISTINCT FROM p_candidate->'scoreReasons' THEN
        INSERT INTO mentor_discovery_score_history (
            tenant_id,candidate_key,scores,score_reasons,total_score,
            source_ref,change_reason,recorded_by)
        VALUES (v_tenant,v_key,p_candidate->'scores',
            p_candidate->'scoreReasons',v_total,
            coalesce(p_candidate->>'sourceRef',
                'teams/research/MENTOR-DISCOVERY-SHORTLIST-2026-12-06.md'),
            btrim(p_change_reason),v_actor);
    END IF;
    PERFORM mentor_discovery_recompute_ranks(v_tenant);
    RETURN jsonb_build_object('candidate_key',v_key,'total_score',v_total,
        'status',v_status,'recorded_by',v_actor);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;
REVOKE ALL ON FUNCTION
    upsert_mentor_discovery_candidate(JSONB,TEXT) FROM PUBLIC;

CREATE OR REPLACE FUNCTION clone_mentor_candidate(
    p_candidate_key TEXT
) RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := app_current_tenant();
    v_actor TEXT := nullif(current_setting('app.actor', true), '');
    c mentor_discovery_candidates%ROWTYPE;
    v_project TEXT; v_list TEXT; v_team TEXT; v_mentor TEXT;
    v_task_key TEXT; v_task_id UUID; v_space_id UUID; v_list_id UUID;
    v_sort INTEGER;
BEGIN
    IF v_tenant IS NULL OR NOT app_tenant_member(v_tenant) THEN
        RAISE EXCEPTION 'tenant_required';
    END IF;
    IF current_setting('app.owner_view', true)='on' THEN
        RAISE EXCEPTION 'owner_view_read_only';
    END IF;
    IF v_actor IS DISTINCT FROM 'Alex' THEN
        RAISE EXCEPTION 'owner_only';
    END IF;
    IF p_candidate_key IS NULL
       OR p_candidate_key !~ '^[a-z0-9][a-z0-9-]{1,60}$' THEN
        RAISE EXCEPTION 'invalid_candidate_key';
    END IF;
    SELECT * INTO c FROM mentor_discovery_candidates
    WHERE tenant_id=v_tenant AND candidate_key=p_candidate_key
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'candidate_not_found';
    END IF;
    IF c.status='rejected' THEN
        RAISE EXCEPTION 'candidate_rejected';
    END IF;
    IF c.status IN ('cloning','cloned') THEN
        RETURN jsonb_build_object(
            'receipt','Clone already started for '||c.name,
            'candidate_key',c.candidate_key,'status',c.status,
            'mentor_id',c.cloned_mentor_id,
            'project_key',c.cloned_project_key,
            'board_task_key',c.cloned_board_task_key,
            'chat_thread_key',c.cloned_chat_thread_key,
            'folder_path','mentors/'||c.cloned_project_key,
            'folder_chat_pending',true,'idempotent',true,
            'demo_gate','LOCKED');
    END IF;

    v_project := 'mentor-'||c.candidate_key;
    v_list := v_project||'-main';
    v_team := v_project||'-team';
    v_mentor := 'MENTOR-'||upper(replace(c.candidate_key,'-','_'));
    v_task_key := 'clone-'||c.candidate_key||'-intake-'
        ||to_char(now() AT TIME ZONE 'Asia/Dhaka','YYYYMMDD');

    SELECT coalesce(max(sort_order),80)+10 INTO v_sort
    FROM teams WHERE tenant_id=v_tenant AND kind='mentor';
    INSERT INTO teams(tenant_id,team_key,name,kind,parent_team_key,
        is_standing,sort_order)
    VALUES(v_tenant,v_team,c.name||' team','mentor',
        'strategy-builder',true,v_sort)
    ON CONFLICT (tenant_id,team_key) DO NOTHING;
    INSERT INTO agents(tenant_id,agent_key,name,team_key,kind,status)
    VALUES(v_tenant,v_project||'-coordinator',
        c.name||' coordinator',v_team,'coordinator','active')
    ON CONFLICT (tenant_id,agent_key) DO NOTHING;
    INSERT INTO mentors(tenant_id,mentor_id,name,channel_url,status,
        notes,created_by)
    VALUES(v_tenant,v_mentor,c.name,
        CASE WHEN c.channel_url LIKE 'https://%' THEN c.channel_url END,
        'ACTIVE',
        'Mentor Discovery clone; score '||c.total_score||'/100; '
        ||'audited track record NOT_VERIFIED; Demo Gate LOCKED.',
        'Alex')
    ON CONFLICT (tenant_id,mentor_id) DO NOTHING;
    INSERT INTO spaces(tenant_id,space_key,name,description,sort_order,
        created_by)
    VALUES(v_tenant,v_project,c.name||' · Mentor clone',
        'Mentor Discovery থেকে Alex clone করেছেন; intake চলছে।',
        v_sort,'Alex')
    ON CONFLICT (tenant_id,space_key) DO NOTHING
    RETURNING id INTO v_space_id;
    IF v_space_id IS NULL THEN
        SELECT id INTO v_space_id FROM spaces
        WHERE tenant_id=v_tenant AND space_key=v_project;
    END IF;
    INSERT INTO lists(tenant_id,list_key,space_id,name,description,
        sort_order,created_by)
    VALUES(v_tenant,v_list,v_space_id,c.name||' main path',
        'Intake → resource map → transcript → rules → spec → Mama gate '
        ||'→ pre-registration → backtest → shadow; Demo Alex Tier C।',
        10,'Alex')
    ON CONFLICT (tenant_id,list_key) DO NOTHING
    RETURNING id INTO v_list_id;
    IF v_list_id IS NULL THEN
        SELECT id INTO v_list_id FROM lists
        WHERE tenant_id=v_tenant AND list_key=v_list;
    END IF;
    INSERT INTO chat_threads(tenant_id,thread_key,name,agent_name,
        agent_key,kind,sort_order,active)
    VALUES(v_tenant,v_project,c.name||' — Branch',
        c.name||' coordinator',v_project||'-coordinator','branch',
        v_sort,true)
    ON CONFLICT (tenant_id,thread_key) DO NOTHING;
    INSERT INTO mentor_gate_status(tenant_id,mentor_id,project_key,
        stage,gate,verdict,conditions,ready_for_test,next_action,
        owner_team_key,evidence_ref,updated_by)
    VALUES(v_tenant,v_mentor,v_project,'intake','clone_intake',
        'UNKNOWN','Folder scaffold + Muse side chat + intake বাকি',
        0,'Folder/chat খুলে intake ও resource map শুরু',
        'strategy-builder',c.source_ref,'Alex')
    ON CONFLICT (tenant_id,mentor_id,gate) DO NOTHING;

    INSERT INTO tasks(tenant_id,list_id,task_key,title,description,
        status,assignee_team,assignee_agent,team_id,device,gate,
        priority,progress_pct,source_ref,started_at,created_by,origin,
        difficulty,expected_minutes)
    VALUES(v_tenant,v_list_id,v_task_key,
        'Clone the Mentor: '||c.name||' — intake ও resource map',
        'Alex Mentor Discovery থেকে clone করেছেন। Score '
        ||c.total_score||'/100। Channel: '||c.channel||' '
        ||c.channel_url||'; Website: '||c.website
        ||'. Core: '||c.core_strategy
        ||' Resources: '||(SELECT string_agg(value,'; ')
            FROM jsonb_array_elements_text(c.resources))
        ||'. ধাপ: folder scaffold mentors/'||v_project
        ||' + Muse side chat (Adiba খুলবেন), intake/resource map, '
        ||'transcript Batch A + double-extraction pilot (Mama gate), '
        ||'rules/spec/Red Team, freeze/holdout, pre-registration, '
        ||'backtest, shadow। Tier C auto নয়; Demo Gate LOCKED। '
        ||'We never give up; blocker protocol company/BLOCKER-LOG.md।',
        'চলছে','Strategy Builder','Jamal','strategy-builder',
        'multiple','none','high',10,
        'mentor-discovery:'||c.candidate_key,now(),'Alex',
        'alex_dispatch','medium',120)
    ON CONFLICT (tenant_id,task_key) DO NOTHING
    RETURNING id INTO v_task_id;
    IF v_task_id IS NULL THEN
        SELECT id INTO v_task_id FROM tasks
        WHERE tenant_id=v_tenant AND task_key=v_task_key;
    END IF;

    INSERT INTO subtasks(tenant_id,subtask_key,task_id,title,status,
        assignee_team,assignee_agent,team_id,device,progress_pct,
        sort_order,created_by) VALUES
      (v_tenant,v_task_key||'-folder-chat',v_task_id,
       'Folder scaffold mentors/'||v_project
       ||' + Muse side chat খোলা','পাওয়া','CEO Office','Adiba',
       'ceo-office','multiple',0,10,'Alex'),
      (v_tenant,v_task_key||'-intake',v_task_id,
       'Intake + resource map (primary source, NOT_VERIFIED label)',
       'পাওয়া','Research Team','Jamal','research','multiple',0,20,'Alex'),
      (v_tenant,v_task_key||'-pilot',v_task_id,
       'Transcript Batch A + double-extraction pilot (Mama gate)',
       'planning','Strategy Builder','Jamal','strategy-builder',
       'new_vps',0,30,'Alex'),
      (v_tenant,v_task_key||'-spec',v_task_id,
       'Rule extraction → candidate register → canonical spec + QA/Red Team',
       'planning','Strategy Builder','Jamal','strategy-builder',
       'multiple',0,40,'Alex')
    ON CONFLICT (tenant_id,subtask_key) DO NOTHING;

    INSERT INTO chain_events(tenant_id,event_key,task_id,from_actor,
        to_actor,event_type,note,created_by) VALUES
      (v_tenant,v_task_key||':decision:alex',v_task_id,'Alex','Adiba',
       'decision','Mentor Discovery Clone click','Alex'),
      (v_tenant,v_task_key||':dispatch:adiba',v_task_id,'Adiba','Jamal',
       'dispatch','Clone transaction সম্পন্ন; folder/chat dispatch',
       'Alex'),
      (v_tenant,v_task_key||':handoff:jamal',v_task_id,'Jamal',
       'Strategy Builder','handoff',
       'Intake/resource map থেকে mentor cloning শুরু','Alex')
    ON CONFLICT (tenant_id,event_key) DO NOTHING;

    UPDATE mentor_discovery_candidates SET
        status='cloning',rank_position=NULL,
        cloned_mentor_id=v_mentor,cloned_project_key=v_project,
        cloned_board_task_key=v_task_key,
        cloned_chat_thread_key=v_project,
        cloned_at=now(),cloned_by='Alex',updated_at=now()
    WHERE tenant_id=v_tenant AND candidate_key=c.candidate_key;
    PERFORM mentor_discovery_recompute_ranks(v_tenant);
    INSERT INTO audit_log(tenant_id,actor,action,table_name,record_id,
        new_value,acted_at,created_by)
    VALUES(v_tenant,'Alex','MENTOR_CLONE_STARTED',
        'mentor_discovery_candidates',c.candidate_key,
        jsonb_build_object('mentor_id',v_mentor,'project_key',v_project,
            'board_task_key',v_task_key,'chat_thread_key',v_project,
            'demo_gate','LOCKED'),now(),'dashboard');
    RETURN jsonb_build_object(
        'receipt','Clone started for '||c.name
            ||' — project, board and chat thread created',
        'candidate_key',c.candidate_key,'status','cloning',
        'mentor_id',v_mentor,'project_key',v_project,
        'list_key',v_list,'team_key',v_team,
        'board_task_key',v_task_key,'chat_thread_key',v_project,
        'folder_path','mentors/'||v_project,
        'folder_chat_pending',true,'idempotent',false,
        'demo_gate','LOCKED');
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;
REVOKE ALL ON FUNCTION clone_mentor_candidate(TEXT) FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='adiba_api') THEN
        GRANT EXECUTE ON FUNCTION clone_mentor_candidate(TEXT)
            TO adiba_api;
    END IF;
END $$;

CREATE OR REPLACE FUNCTION schedule_mentor_discovery_refresh(
    p_scheduled_for TIMESTAMPTZ
) RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := app_current_tenant();
    v_actor TEXT := nullif(current_setting('app.actor', true), '');
    v_local TIMESTAMP := p_scheduled_for AT TIME ZONE 'Asia/Dhaka';
    v_run_key TEXT; v_task_key TEXT; v_list_id UUID; v_task_id UUID;
    r mentor_discovery_refresh_runs%ROWTYPE;
    v_activate BOOLEAN := p_scheduled_for <= now() + interval '5 minutes';
    v_count INTEGER;
BEGIN
    IF v_tenant IS NULL OR NOT app_tenant_member(v_tenant) THEN
        RAISE EXCEPTION 'tenant_required';
    END IF;
    IF v_actor NOT IN ('mentor-discovery-cron','Adiba','Jamal','Alex') THEN
        RAISE EXCEPTION 'cron_only';
    END IF;
    IF p_scheduled_for IS NULL
       OR extract(dow FROM v_local) <> 6
       OR v_local::time <> time '09:00:00' THEN
        RAISE EXCEPTION 'invalid_refresh_schedule';
    END IF;
    v_run_key := 'mentor-discovery-refresh-'
        ||to_char(v_local,'IYYY"-W"IW');
    v_task_key := 'mentor-discovery-refresh-'
        ||to_char(v_local,'YYYYMMDD');
    SELECT * INTO r FROM mentor_discovery_refresh_runs
    WHERE tenant_id=v_tenant AND run_key=v_run_key FOR UPDATE;
    IF FOUND THEN
        IF v_activate AND r.status='scheduled' THEN
            UPDATE mentor_discovery_refresh_runs SET status='running',
                started_at=now(),updated_at=now()
            WHERE tenant_id=v_tenant AND run_key=v_run_key
            RETURNING * INTO r;
            UPDATE tasks SET status='চলছে',progress_pct=10,
                started_at=coalesce(started_at,now()),
                waiting_on=NULL,escalation_at=NULL,updated_at=now()
            WHERE tenant_id=v_tenant AND task_key=r.board_task_key
              AND status IN ('parked','পাওয়া','planning');
            RETURN jsonb_build_object('run_key',r.run_key,
                'status',r.status,'board_task_key',r.board_task_key,
                'scheduled_for',r.scheduled_for,'activated',true,
                'idempotent',false);
        END IF;
        RETURN jsonb_build_object('run_key',r.run_key,'status',r.status,
            'board_task_key',r.board_task_key,
            'scheduled_for',r.scheduled_for,'activated',false,
            'idempotent',true);
    END IF;

    SELECT id INTO v_list_id FROM lists
    WHERE tenant_id=v_tenant AND list_key='strategy-main';
    IF v_list_id IS NULL THEN
        RAISE EXCEPTION 'list_not_found';
    END IF;
    SELECT count(*) INTO v_count FROM mentor_discovery_candidates
    WHERE tenant_id=v_tenant AND status='shortlisted';
    INSERT INTO tasks(tenant_id,list_id,task_key,title,description,
        status,assignee_team,assignee_agent,team_id,device,gate,
        priority,progress_pct,source_ref,due_at,started_at,created_by,
        origin,difficulty,expected_minutes,waiting_on,escalation_at)
    VALUES(v_tenant,v_list_id,v_task_key,
        'Mentor Discovery weekly refresh — '
        ||to_char(v_local,'YYYY-MM-DD'),
        'Research Team weekly refresh: নতুন scalping/intraday candidate '
        ||'খোঁজা, পুরনো ৮–১০ re-score, red-flag scan, overlap check। '
        ||'Criteria ৫×২০=১০০, প্রতিটা score-এর কারণ, primary source, '
        ||'NOT_VERIFIED label, আসল ছবি বা সৎ banner/book label। '
        ||'Strategy Builder automation fit-check, QA evidence audit '
        ||'(maker≠checker)। DB update '
        ||'upsert_mentor_discovery_candidate() দিয়ে, score historyসহ; '
        ||'শেষে complete_mentor_discovery_refresh() + board evidence। '
        ||'Guideline teams/research/'
        ||'MENTOR-DISCOVERY-CLONE-CRITERIA-GUIDELINE-FINAL-2026-12-06.md। '
        ||'Tier C auto নয়; Demo Gate LOCKED। We never give up; '
        ||'blocker protocol company/BLOCKER-LOG.md।',
        CASE WHEN v_activate THEN 'চলছে' ELSE 'parked' END,
        'Research Team','Jamal','research','multiple','none','high',
        CASE WHEN v_activate THEN 10 ELSE 0 END,
        'mentor-discovery-weekly-cron',p_scheduled_for,
        CASE WHEN v_activate THEN now() END,
        'mentor-discovery-cron','auto','medium',120,
        CASE WHEN v_activate THEN NULL
             ELSE 'weekly cron '||to_char(v_local,'YYYY-MM-DD HH24:MI')
                  ||' Asia/Dhaka' END,
        CASE WHEN v_activate THEN NULL ELSE p_scheduled_for END)
    ON CONFLICT (tenant_id,task_key) DO NOTHING
    RETURNING id INTO v_task_id;
    IF v_task_id IS NULL THEN
        SELECT id INTO v_task_id FROM tasks
        WHERE tenant_id=v_tenant AND task_key=v_task_key;
    END IF;
    INSERT INTO chain_events(tenant_id,event_key,task_id,from_actor,
        to_actor,event_type,note,created_by) VALUES
      (v_tenant,v_task_key||':dispatch:cron',v_task_id,
       'mentor-discovery-cron','Jamal','dispatch',
       'Weekly Mentor Discovery refresh schedule/activate',
       'mentor-discovery-cron'),
      (v_tenant,v_task_key||':handoff:jamal',v_task_id,'Jamal',
       'Research Team','handoff','Evidence-based weekly refresh',
       'mentor-discovery-cron')
    ON CONFLICT (tenant_id,event_key) DO NOTHING;
    INSERT INTO mentor_discovery_refresh_runs(tenant_id,run_key,
        scheduled_for,status,board_task_key,candidate_count_before,
        started_at)
    VALUES(v_tenant,v_run_key,p_scheduled_for,
        CASE WHEN v_activate THEN 'running' ELSE 'scheduled' END,
        v_task_key,v_count,CASE WHEN v_activate THEN now() END)
    RETURNING * INTO r;
    RETURN jsonb_build_object('run_key',r.run_key,'status',r.status,
        'board_task_key',r.board_task_key,
        'scheduled_for',r.scheduled_for,'activated',v_activate,
        'idempotent',false,'candidate_count_before',v_count);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;
REVOKE ALL ON FUNCTION
    schedule_mentor_discovery_refresh(TIMESTAMPTZ) FROM PUBLIC;

CREATE OR REPLACE FUNCTION complete_mentor_discovery_refresh(
    p_run_key TEXT, p_summary TEXT, p_evidence_ref TEXT
) RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := app_current_tenant();
    v_actor TEXT := nullif(current_setting('app.actor', true), '');
    r mentor_discovery_refresh_runs%ROWTYPE;
    v_count INTEGER;
BEGIN
    IF v_tenant IS NULL OR NOT app_tenant_member(v_tenant) THEN
        RAISE EXCEPTION 'tenant_required';
    END IF;
    IF v_actor NOT IN ('Research Team','Jamal','Adiba') THEN
        RAISE EXCEPTION 'research_only';
    END IF;
    IF length(btrim(coalesce(p_summary,''))) < 12
       OR length(btrim(coalesce(p_evidence_ref,''))) < 4 THEN
        RAISE EXCEPTION 'invalid_refresh_completion';
    END IF;
    SELECT * INTO r FROM mentor_discovery_refresh_runs
    WHERE tenant_id=v_tenant AND run_key=p_run_key FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'refresh_not_found';
    END IF;
    IF r.status='completed' THEN
        RETURN jsonb_build_object('run_key',r.run_key,'status',r.status,
            'board_task_key',r.board_task_key,'idempotent',true);
    END IF;
    SELECT count(*) INTO v_count FROM mentor_discovery_candidates
    WHERE tenant_id=v_tenant AND status='shortlisted';
    UPDATE mentor_discovery_refresh_runs SET status='completed',
        candidate_count_after=v_count,summary=btrim(p_summary),
        evidence_ref=btrim(p_evidence_ref),completed_at=now(),
        updated_at=now()
    WHERE tenant_id=v_tenant AND run_key=p_run_key
    RETURNING * INTO r;
    UPDATE tasks SET status='verification',progress_pct=90,
        evidence_link=btrim(p_evidence_ref),updated_at=now()
    WHERE tenant_id=v_tenant AND task_key=r.board_task_key
      AND status<>'সম্পন্ন';
    RETURN jsonb_build_object('run_key',r.run_key,'status',r.status,
        'board_task_key',r.board_task_key,
        'candidate_count_after',v_count,'idempotent',false);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;
REVOKE ALL ON FUNCTION
    complete_mentor_discovery_refresh(TEXT,TEXT,TEXT) FROM PUBLIC;

COMMIT;
