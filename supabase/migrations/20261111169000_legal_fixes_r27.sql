-- Legal, the owner-approved final fix round (R27, 2026-11-11; docs/legal.md).
--
-- * R26-B-1 / R26-U-4: when a sender sends a newer version that joins Legal's open request, the
--   request text takes the newer send's question or note (the terms in words), so Legal no longer
--   reads the old terms. A send with neither keeps the text it had.
--
-- CREATE OR REPLACE of app_legal_intake with the same signature; nothing else. Replayable on a blank
-- database after 20261111140500.

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

CREATE OR REPLACE FUNCTION public.app_legal_intake(p_handoff uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_require('legal.triage'); h public.app_handoffs; t public.app_handoff_types; r public.app_legal_requests;
  a public.app_legal_agreements; pl jsonb; v_kind text; v_exec boolean; v_title text; v_party uuid; v_file uuid; joined boolean := false;
BEGIN
  PERFORM app_private.legal_require_on();
  SELECT * INTO h FROM public.app_handoffs WHERE id = p_handoff FOR UPDATE;
  -- D-6: taking on a new handoff needs the receiving key at 'all'.
  IF h.id IS NULL OR NOT app_private.handoff_visible(h.type) OR NOT app_private.handoff_side_reaches(h, 'to') THEN
    RAISE EXCEPTION 'not_found: handoff' USING ERRCODE = 'WS404';
  END IF;
  SELECT * INTO t FROM public.app_handoff_types WHERE key = h.type;
  IF t.to_kind <> 'legal' THEN RAISE EXCEPTION 'handoff_not_for_legal: %', h.type USING ERRCODE = 'WS422'; END IF;
  SELECT * INTO r FROM public.app_legal_requests WHERE handoff_id = h.id;
  IF r.id IS NOT NULL THEN RETURN app_private.legal_request_json(r, true) || jsonb_build_object('repeated', true); END IF;
  IF h.status <> 'open' THEN RAISE EXCEPTION 'handoff_closed: %', h.status USING ERRCODE = 'WS409'; END IF;
  pl := h.payload;
  v_kind := CASE h.type WHEN 'pm_agreement_review' THEN 'management_agreement' WHEN 'hr_terms_review' THEN 'employment_terms'
    WHEN 'proc_legal' THEN CASE WHEN pl ? 'agreement_id' THEN 'supplier_agreement' ELSE 'order_terms' END ELSE 'other' END;
  v_exec := v_kind IN ('management_agreement', 'supplier_agreement', 'other');
  v_title := coalesce(app_private.legal_text(pl->>'title', 200), app_private.legal_text(pl->>'number', 200),
    app_private.legal_text(pl->>'order_number', 200), app_private.legal_text(pl->>'agreement_number', 200),
    upper(left(h.source_id::text, 8)));
  IF char_length(v_title) < 3 THEN v_title := v_title || ' · ' || upper(left(h.source_id::text, 8)); END IF;
  v_party := app_private.legal_uuid(coalesce(pl->>'supplier_party_id', pl->>'party_id'));
  IF v_party IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.app_parties p WHERE p.id = v_party) THEN v_party := NULL; END IF;

  -- A newer version joins the open work on the same source, unless that agreement is signed:
  -- then it opens an amendment (R12-B-1).
  SELECT * INTO r FROM public.app_legal_requests x
   WHERE x.origin_table = h.source_table AND x.origin_id = h.source_id AND x.status NOT IN ('closed', 'withdrawn')
     AND NOT (x.agreement_id IS NOT NULL AND app_private.legal_is_signed(x.agreement_id))
   ORDER BY x.created_at DESC LIMIT 1 FOR UPDATE;
  IF r.id IS NULL THEN
    INSERT INTO public.app_legal_requests(number, kind, subject, question, origin_kind, origin_table, origin_id, origin_version, handoff_id,
      party_id, requester_id, status, due_on, updated_by)
    VALUES ('LR-' || lpad(nextval('public.app_legal_request_seq')::text, 4, '0'), 'agreement_review', v_title,
      coalesce(app_private.legal_text(pl->>'question', 4000), app_private.legal_text(pl->>'note', 4000), t.label_ar || ' / ' || t.label_en),
      t.from_kind, h.source_table, h.source_id, h.source_version, h.id, v_party, coalesce(h.opened_by, me), 'new',
      CASE WHEN coalesce((app_private.legal_settings()->>'request_due_days')::integer, 0) > 0
           THEN app_private.gw_today() + (app_private.legal_settings()->>'request_due_days')::integer END, me)
    RETURNING * INTO r;
    INSERT INTO public.app_legal_agreements(number, title, kind, party_id, request_id, origin_kind, origin_table, origin_id, origin_version,
      handoff_id, owner_id, execution_required, status, amends_id, created_by, updated_by)
    VALUES ('LA-' || lpad(nextval('public.app_legal_agreement_seq')::text, 4, '0'), v_title, v_kind, v_party, r.id, t.from_kind,
      h.source_table, h.source_id, h.source_version, h.id, h.opened_by, v_exec, 'draft',
      (SELECT o.id FROM public.app_legal_agreements o WHERE o.origin_table = h.source_table AND o.origin_id = h.source_id
          AND app_private.legal_is_signed(o.id) ORDER BY o.created_at DESC LIMIT 1), me, me)
    RETURNING * INTO a;
    UPDATE public.app_legal_requests SET agreement_id = a.id WHERE id = r.id RETURNING * INTO r;
    PERFORM app_private.legal_log('request', r.id, 'handoff_taken_on', jsonb_build_object('handoff', h.id, 'type', h.type,
      'source_version', h.source_version), NULL, r.id, a.id);
  ELSE
    joined := true;
    -- The newer send's own words replace the request text, so Legal reads the current terms (R26-B-1).
    UPDATE public.app_legal_requests SET handoff_id = h.id, origin_version = h.source_version,
      question = coalesce(app_private.legal_text(pl->>'question', 4000), app_private.legal_text(pl->>'note', 4000), question),
      status = CASE WHEN assigned_to IS NULL THEN 'new' ELSE 'in_review' END, version = version + 1, updated_by = me, updated_at = now()
     WHERE id = r.id RETURNING * INTO r;
    IF r.agreement_id IS NOT NULL THEN
      UPDATE public.app_legal_agreements SET handoff_id = h.id, origin_version = h.source_version,
        party_id = coalesce(v_party, party_id), status = CASE WHEN status = 'cancelled' THEN 'draft' ELSE status END
       WHERE id = r.agreement_id;
      PERFORM app_private.legal_void_stale(r.agreement_id, 'newer_source_version');
      PERFORM app_private.legal_agreement_touch(r.agreement_id);
    END IF;
    PERFORM app_private.legal_log('request', r.id, 'handoff_newer_version', jsonb_build_object('handoff', h.id, 'type', h.type,
      'source_version', h.source_version), NULL, r.id, r.agreement_id);
  END IF;
  v_file := app_private.legal_uuid(coalesce(pl->>'terms_file_id', pl->>'file_id'));
  IF v_file IS NOT NULL AND EXISTS (SELECT 1 FROM public.files x WHERE x.id = v_file) THEN
    PERFORM set_config('app.legal_origin_file', v_file::text, true);
    PERFORM app_private.legal_attach('request', r.id, v_file, 'origin');
    PERFORM set_config('app.legal_origin_file', '', true);
  END IF;
  PERFORM app_private.handoff_accept(h.id, 'app_legal_requests', r.id);
  RETURN app_private.legal_request_json(r, true) || jsonb_build_object('repeated', false, 'joined', joined);
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;
