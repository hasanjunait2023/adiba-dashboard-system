-- 0029_next_step_resume_fix.sql — advance_project_next_step resume bug
-- fix (live test 2026-12-05): blocked/parked item hold_from_stage=
-- 'queued' হলে resume অসম্ভব ছিল (invalid_stage: queued), কারণ
-- p_to_stage allowlist-এ 'queued' ছিল না। এখন 'queued' শুধু resume
-- পথে বৈধ; সাধারণ backward move stage-order check-এই refuse হয়
-- (v_to <> v_from + 1)। 0028 ফাইল checksum অটুট রাখতে আলাদা fix।
BEGIN;

CREATE OR REPLACE FUNCTION advance_project_next_step(
    p_item_key TEXT, p_to_stage TEXT, p_evidence TEXT DEFAULT ''
) RETURNS JSONB AS $$
DECLARE
    r project_next_steps%ROWTYPE;
    v_order TEXT[] := ARRAY['queued','research','analysis','planning',
                            'ready'];
    v_from INT;
    v_to INT;
    v_count INT;
BEGIN
    IF p_item_key IS NULL
       OR p_item_key !~ '^[a-z0-9][a-z0-9-]{1,80}$' THEN
        RAISE EXCEPTION 'invalid_item_key';
    END IF;
    IF p_to_stage IS NULL OR p_to_stage NOT IN
       ('queued','research','analysis','planning','ready',
        'blocked','parked') THEN
        RAISE EXCEPTION 'invalid_stage: %', p_to_stage;
    END IF;
    IF btrim(coalesce(p_evidence, '')) = '' THEN
        RAISE EXCEPTION 'evidence_required';
    END IF;

    SELECT * INTO r FROM project_next_steps
     WHERE tenant_id = 'adiba' AND item_key = p_item_key
     FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'next_step_not_found: %', p_item_key;
    END IF;
    IF r.stage IN ('dispatched','running','done') THEN
        RAISE EXCEPTION 'next_step_already_dispatched: % is %',
            p_item_key, r.stage;
    END IF;

    IF p_to_stage IN ('blocked','parked') THEN
        IF r.stage IN ('blocked','parked') THEN
            RAISE EXCEPTION 'next_step_already_held: % is %',
                p_item_key, r.stage;
        END IF;
        UPDATE project_next_steps
           SET stage=p_to_stage, hold_from_stage=r.stage,
               stage_evidence=left(p_evidence, 1000), updated_at=now()
         WHERE tenant_id='adiba' AND item_key=p_item_key;
        RETURN jsonb_build_object('item_key', p_item_key,
            'from_stage', r.stage, 'stage', p_to_stage);
    END IF;

    -- held item শুধু hold-এর আগের stage-এ ফিরতে পারে, তারপর ক্রমে।
    IF r.stage IN ('blocked','parked') THEN
        IF p_to_stage <> r.hold_from_stage THEN
            RAISE EXCEPTION 'next_step_resume_stage: % must return to %',
                p_item_key, r.hold_from_stage;
        END IF;
        IF p_to_stage IN ('research','analysis','planning') THEN
            SELECT count(*) INTO v_count FROM project_next_steps
             WHERE tenant_id='adiba' AND space_key=r.space_key
               AND item_key <> p_item_key
               AND stage IN ('research','analysis','planning');
            IF v_count >= 1 THEN
                RAISE EXCEPTION 'next_step_wip_limit: % pipeline busy',
                    r.space_key;
            END IF;
        END IF;
        IF p_to_stage = 'ready' THEN
            SELECT count(*) INTO v_count FROM project_next_steps
             WHERE tenant_id='adiba' AND space_key=r.space_key
               AND item_key <> p_item_key AND stage='ready';
            IF v_count >= 3 THEN
                RAISE EXCEPTION 'next_step_ready_limit: % ready queue full',
                    r.space_key;
            END IF;
        END IF;
        UPDATE project_next_steps
           SET stage=p_to_stage, hold_from_stage=NULL,
               stage_evidence=left(p_evidence, 1000), updated_at=now()
         WHERE tenant_id='adiba' AND item_key=p_item_key;
        RETURN jsonb_build_object('item_key', p_item_key,
            'from_stage', r.stage, 'stage', p_to_stage);
    END IF;

    v_from := array_position(v_order, r.stage);
    v_to := array_position(v_order, p_to_stage);
    IF v_to IS NULL OR v_from IS NULL OR v_to <> v_from + 1 THEN
        RAISE EXCEPTION 'next_step_stage_skip: % % -> % not allowed',
            p_item_key, r.stage, p_to_stage;
    END IF;

    -- WIP: pipeline-এ (research/analysis/planning) per project ১টা।
    IF p_to_stage IN ('research','analysis','planning') THEN
        SELECT count(*) INTO v_count FROM project_next_steps
         WHERE tenant_id='adiba' AND space_key=r.space_key
           AND item_key <> p_item_key
           AND stage IN ('research','analysis','planning');
        IF v_count >= 1 THEN
            RAISE EXCEPTION 'next_step_wip_limit: % pipeline busy',
                r.space_key;
        END IF;
    END IF;
    -- WIP: Ready queue per project সর্বোচ্চ ৩টা; Ready মানে curated —
    -- why/detail/evidence_ref ছাড়া Ready নয়।
    IF p_to_stage = 'ready' THEN
        IF btrim(r.why) = '' OR btrim(r.detail) = ''
           OR btrim(r.evidence_ref) = '' THEN
            RAISE EXCEPTION 'next_step_not_curated: % needs why/detail/'
                'evidence_ref before ready', p_item_key;
        END IF;
        SELECT count(*) INTO v_count FROM project_next_steps
         WHERE tenant_id='adiba' AND space_key=r.space_key
           AND item_key <> p_item_key AND stage='ready';
        IF v_count >= 3 THEN
            RAISE EXCEPTION 'next_step_ready_limit: % ready queue full',
                r.space_key;
        END IF;
    END IF;

    UPDATE project_next_steps
       SET stage=p_to_stage, stage_evidence=left(p_evidence, 1000),
           updated_at=now()
     WHERE tenant_id='adiba' AND item_key=p_item_key;
    RETURN jsonb_build_object('item_key', p_item_key,
        'from_stage', r.stage, 'stage', p_to_stage);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION advance_project_next_step(TEXT,TEXT,TEXT)
    FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        REVOKE EXECUTE ON FUNCTION
            advance_project_next_step(TEXT,TEXT,TEXT) FROM adiba_api;
    END IF;
END $$;

COMMIT;
