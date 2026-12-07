-- 0093_mentor_discovery_cloned_exclude.sql — Mentor Discovery
-- cloned exclusion refill guard (Alex 2026-12-06 14:28 +06; board
-- mentor-discovery-cloned-exclude-20261206)।
-- * Clone দেওয়া mentor main discovery list-এ আর নয় (frontend
--   আলাদা cloned section); refill-এ ওরা বাদে অন্য mentor ঢুকবে।
-- * এই migration শুধু upsert guard: যার mentor project আছে
--   (MENTOR-<KEY>) তাকে নতুন shortlisted candidate হিসেবে
--   ঢোকানো যাবে না। বিদ্যমান cloning/cloned row-এর status
--   preserve আগের মতোই (0065)। Clone freeze অটুট — নতুন clone
--   intake নয়, শুধু discovery refill সুরক্ষা। Demo LOCKED।
-- Down: 0093_mentor_discovery_cloned_exclude_down.sql (0065 রূপ)।
BEGIN;

DO $$
BEGIN
    IF to_regclass('public.mentor_discovery_candidates') IS NULL THEN
        RAISE EXCEPTION '0093 পূর্বশর্ত ব্যর্থ: candidates নেই (0065)';
    END IF;
END $$;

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
    -- Cloned exclusion (Alex 2026-12-06 14:28): যার mentor project
    -- ইতিমধ্যে আছে (clone দেওয়া হয়েছে) সে refill-এ main
    -- discovery-তে ফিরবে না — নতুন key দিয়েও নয়। বিদ্যমান
    -- cloning/cloned candidate-এর score update চলবে (status
    -- নিচে preserve হয়), কিন্তু নতুন shortlisted entry নয়।
    IF NOT FOUND AND EXISTS (
        SELECT 1 FROM mentors
        WHERE tenant_id=v_tenant
          AND mentor_id='MENTOR-'||upper(replace(v_key,'-','_'))
    ) THEN
        RAISE EXCEPTION 'candidate_already_cloned';
    END IF;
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

COMMIT;
