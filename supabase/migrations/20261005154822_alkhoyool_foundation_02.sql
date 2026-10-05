CREATE OR REPLACE FUNCTION public.wassell_search_norm(t text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
AS $function$
  SELECT lower(translate(regexp_replace(COALESCE(t,''),'[ـ]','','g'),
    'أإآةى٠١٢٣٤٥٦٧٨٩', 'اااهي0123456789'));
$function$
;
REVOKE ALL ON FUNCTION public.wassell_search_norm(t text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.wassell_tags_text(t text[])
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
AS $function$
  SELECT coalesce(array_to_string(t, ' '), '')
$function$
;
REVOKE ALL ON FUNCTION public.wassell_tags_text(t text[]) FROM PUBLIC, anon, authenticated;
-- ============================================================================
-- branch-bootstrap-02.sql — tables
-- Generated offline from the reviewed schema/configuration capture.
-- Apply reviewed migration files in order to the bound Alkhoyool project only.
-- ============================================================================
SET check_function_bodies = off;
SET client_min_messages = warning;
CREATE TABLE IF NOT EXISTS public."_backup_conflict_storm_kills" (
  "backed_up_at" timestamp with time zone NOT NULL DEFAULT now(),
  "reason" text,
  "id" uuid NOT NULL,
  "model_id" uuid NOT NULL,
  "data" jsonb NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL,
  "created_by_user_id" uuid,
  "version" integer NOT NULL
);
ALTER TABLE public."_backup_conflict_storm_kills" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."_backup_sv_pruned_reviews" (
  "id" uuid,
  "model_id" uuid,
  "data" jsonb,
  "created_by_user_id" uuid,
  "created_at" timestamp with time zone,
  "pruned_at" timestamp with time zone DEFAULT now(),
  "pruned_by" uuid
);
ALTER TABLE public."_backup_sv_pruned_reviews" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."_geo_boundary_stage" (
  "tier" text NOT NULL,
  "external_id" text NOT NULL,
  "parent_external_id" text,
  "country_code" text NOT NULL,
  "name_ar" text,
  "name_en" text,
  "source" text,
  "geojson" jsonb NOT NULL,
  CONSTRAINT "_geo_boundary_stage_pkey" PRIMARY KEY (tier, external_id)
);
ALTER TABLE public."_geo_boundary_stage" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."_geo_review_queue" (
  "project_id" uuid,
  "project_name" text,
  "legacy_district" text,
  "legacy_city" text,
  "match_status" text,
  "lat" double precision,
  "lng" double precision,
  "name_cand_id" uuid,
  "name_suggestion" text,
  "name_suggestion_city" text,
  "name_similarity" numeric,
  "coord_cand_id" uuid,
  "coord_suggestion" text,
  "coord_suggestion_city" text,
  "coord_km" numeric,
  "chosen_district_id" uuid,
  "reviewer_note" text
);
ALTER TABLE public."_geo_review_queue" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."_geo_uae_stage_boundaries" (
  "spl_district_id" text NOT NULL,
  "city_id" text,
  "region_id" text,
  "geojson" jsonb NOT NULL,
  "geometry_type" text,
  CONSTRAINT "_geo_uae_stage_boundaries_pkey" PRIMARY KEY (spl_district_id)
);
ALTER TABLE public."_geo_uae_stage_boundaries" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."activity_log" (
  "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "category" text NOT NULL,
  "event_type" text NOT NULL,
  "actor_user_id" uuid,
  "actor_email" text,
  "target_model_id" uuid,
  "target_record_id" uuid,
  "target_label" text,
  "summary_ar" text NOT NULL,
  "summary_en" text NOT NULL,
  "details" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "duration_ms" integer,
  "status" text,
  "error" text,
  "workflow_run_id" uuid,
  CONSTRAINT "activity_log_category_check" CHECK ((category = ANY (ARRAY['auth'::text, 'record'::text, 'workflow'::text, 'ai_agent'::text, 'api'::text, 'webhook'::text, 'system'::text, 'file'::text, 'whatsapp'::text]))),
  CONSTRAINT "activity_log_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."activity_log" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."ai_actions" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "kind" text NOT NULL,
  "status" text NOT NULL DEFAULT 'pending'::text,
  "client_id" uuid NOT NULL,
  "chat_wid" text,
  "followup_id" uuid,
  "round_key" text,
  "project_id" uuid,
  "officer_id" uuid,
  "interest_id" uuid,
  "phone" text,
  "device_id" text,
  "body" text NOT NULL,
  "original_body" text NOT NULL,
  "context" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "reference" text,
  "scheduled_job_id" uuid,
  "decided_by" uuid,
  "decided_at" timestamp with time zone,
  "sent_at" timestamp with time zone,
  "error" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "reject_note" text,
  CONSTRAINT "ai_actions_kind_check" CHECK ((kind = ANY (ARRAY['followup_message'::text, 'officer_notice'::text]))),
  CONSTRAINT "ai_actions_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'sending'::text, 'sent'::text, 'rejected'::text, 'failed'::text, 'expired'::text]))),
  CONSTRAINT "ai_actions_pkey" PRIMARY KEY (id),
  CONSTRAINT "ai_actions_reference_key" UNIQUE (reference)
);
ALTER TABLE public."ai_actions" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."ai_alert_settings" (
  "id" boolean NOT NULL DEFAULT true,
  "whatsapp_to" text,
  "whatsapp_device" text NOT NULL DEFAULT 'wassel_ops'::text,
  "enabled" boolean NOT NULL DEFAULT true,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "ai_alert_settings_id_check" CHECK (id),
  CONSTRAINT "ai_alert_settings_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."ai_alert_settings" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."ai_automation_settings" (
  "id" integer NOT NULL DEFAULT 1,
  "interest_score_threshold" integer NOT NULL DEFAULT 40,
  "portal_on_interest" boolean NOT NULL DEFAULT true,
  "officer_notice_drafts" boolean NOT NULL DEFAULT true,
  "followup_drafts" boolean NOT NULL DEFAULT true,
  "followup_drafts_per_day" integer NOT NULL DEFAULT 30,
  "officer_cooldown_days" integer NOT NULL DEFAULT 30,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "interest_weights" jsonb NOT NULL DEFAULT '{"asked": 15, "visit": 50, "wants": 25, "appointment": 40}'::jsonb,
  "portal_score_threshold" integer NOT NULL DEFAULT 15,
  "auto_save_profile" boolean NOT NULL DEFAULT true,
  "auto_apply_outcomes" boolean NOT NULL DEFAULT true,
  "outcome_auto_min_confidence" integer NOT NULL DEFAULT 80,
  "outcome_quiet_minutes" integer NOT NULL DEFAULT 15,
  "call_result_ai" boolean NOT NULL DEFAULT false,
  CONSTRAINT "ai_automation_settings_followup_drafts_per_day_check" CHECK ((followup_drafts_per_day >= 0)),
  CONSTRAINT "ai_automation_settings_id_check" CHECK ((id = 1)),
  CONSTRAINT "ai_automation_settings_interest_score_threshold_check" CHECK (((interest_score_threshold >= 1) AND (interest_score_threshold <= 100))),
  CONSTRAINT "ai_automation_settings_officer_cooldown_days_check" CHECK ((officer_cooldown_days >= 0)),
  CONSTRAINT "ai_automation_settings_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."ai_automation_settings" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."ai_balance_alert_state" (
  "provider" text NOT NULL,
  "in_alert" boolean NOT NULL DEFAULT false,
  "alert_kind" text,
  "alerted_at" timestamp with time zone,
  "alert_value" numeric,
  "resolved_at" timestamp with time zone,
  "job_id" uuid,
  CONSTRAINT "ai_balance_alert_state_pkey" PRIMARY KEY (provider)
);
ALTER TABLE public."ai_balance_alert_state" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."ai_balance_probe_runs" (
  "hour_bucket" timestamp with time zone NOT NULL,
  "claimed_by" text,
  "claimed_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "ai_balance_probe_runs_pkey" PRIMARY KEY (hour_bucket)
);
ALTER TABLE public."ai_balance_probe_runs" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."ai_chat_reviews" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "review_day" date NOT NULL,
  "chat_wid" text NOT NULL,
  "chat_record_id" uuid,
  "client_id" uuid,
  "reviewer_user_id" uuid,
  "window_start" timestamp with time zone NOT NULL,
  "window_end" timestamp with time zone NOT NULL,
  "ai_messages" integer NOT NULL DEFAULT 0,
  "last_ai_at" timestamp with time zone,
  "status" text NOT NULL DEFAULT 'pending'::text,
  "rating" integer,
  "note" text,
  "reviewed_by" uuid,
  "reviewed_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "ai_chat_reviews_rating_check" CHECK (((rating >= 1) AND (rating <= 5))),
  CONSTRAINT "ai_chat_reviews_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'done'::text]))),
  CONSTRAINT "ai_chat_reviews_pkey" PRIMARY KEY (id),
  CONSTRAINT "ai_chat_reviews_review_day_chat_wid_key" UNIQUE (review_day, chat_wid)
);
ALTER TABLE public."ai_chat_reviews" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."ai_credit_entries" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "account_id" uuid NOT NULL,
  "kind" text NOT NULL,
  "amount_usd" numeric(14,2) NOT NULL,
  "effective_at" timestamp with time zone NOT NULL DEFAULT now(),
  "note" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "created_by" uuid,
  CONSTRAINT "ai_credit_entries_amount_chk" CHECK (((kind = 'adjustment'::text) OR (amount_usd > (0)::numeric))),
  CONSTRAINT "ai_credit_entries_kind_chk" CHECK ((kind = ANY (ARRAY['opening'::text, 'topup'::text, 'adjustment'::text]))),
  CONSTRAINT "ai_credit_entries_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."ai_credit_entries" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."ai_notifications" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "source" text NOT NULL DEFAULT 'whatsapp'::text,
  "severity" text NOT NULL DEFAULT 'info'::text,
  "title" text,
  "body" text NOT NULL,
  "chat_wid" text,
  "chat_record_id" uuid,
  "client_record_id" uuid,
  "target_user_id" uuid,
  "read_at" timestamp with time zone,
  "read_by" uuid,
  "meta" jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT "ai_notifications_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."ai_notifications" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."ai_price_book" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "provider" text NOT NULL,
  "model" text NOT NULL,
  "input_per_m" numeric(12,6),
  "output_per_m" numeric(12,6),
  "cache_read_per_m" numeric(12,6),
  "cache_write_per_m" numeric(12,6),
  "unit_price" numeric(12,6),
  "unit_kind" text,
  "effective_from" timestamp with time zone NOT NULL DEFAULT '-infinity'::timestamp with time zone,
  "source" text,
  "notes" text,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_by" uuid,
  CONSTRAINT "ai_price_book_pkey" PRIMARY KEY (id),
  CONSTRAINT "ai_price_book_provider_model_from_key" UNIQUE (provider, model, effective_from)
);
ALTER TABLE public."ai_price_book" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."ai_provider_accounts" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "provider" text NOT NULL,
  "label" text NOT NULL,
  "currency" text NOT NULL DEFAULT 'USD'::text,
  "is_active" boolean NOT NULL DEFAULT true,
  "low_balance_threshold" numeric(14,2),
  "notes" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "created_by" uuid,
  "billing_mode" text NOT NULL DEFAULT 'prepaid'::text,
  "spend_alert_threshold" numeric,
  CONSTRAINT "ai_provider_accounts_billing_mode_check" CHECK ((billing_mode = ANY (ARRAY['prepaid'::text, 'postpaid'::text]))),
  CONSTRAINT "ai_provider_accounts_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."ai_provider_accounts" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."ai_provider_balance_probes" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "provider" text NOT NULL,
  "checked_at" timestamp with time zone NOT NULL DEFAULT now(),
  "source" text NOT NULL,
  "status" text NOT NULL,
  "balance_usd" numeric(14,6),
  "currency" text,
  "raw" jsonb,
  "error" text,
  CONSTRAINT "ai_provider_balance_probes_source_check" CHECK ((source = ANY (ARRAY['api'::text, 'browser'::text, 'manual'::text]))),
  CONSTRAINT "ai_provider_balance_probes_status_check" CHECK ((status = ANY (ARRAY['ok'::text, 'error'::text, 'unsupported'::text]))),
  CONSTRAINT "ai_provider_balance_probes_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."ai_provider_balance_probes" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."ai_usage" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "area" text NOT NULL,
  "call_site" text NOT NULL,
  "operation" text,
  "provider" text NOT NULL,
  "model" text NOT NULL,
  "status" text NOT NULL DEFAULT 'ok'::text,
  "error" text,
  "is_fallback" boolean NOT NULL DEFAULT false,
  "fallback_from" text,
  "input_tokens" integer NOT NULL DEFAULT 0,
  "output_tokens" integer NOT NULL DEFAULT 0,
  "cache_read_tokens" integer NOT NULL DEFAULT 0,
  "cache_write_tokens" integer NOT NULL DEFAULT 0,
  "units" numeric(14,4),
  "unit_kind" text,
  "cost_usd" numeric(14,6),
  "cost_known" boolean NOT NULL DEFAULT false,
  "latency_ms" integer,
  "user_id" uuid,
  "entity_kind" text,
  "entity_id" text,
  "request_id" text,
  "meta" jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT "ai_usage_status_chk" CHECK ((status = ANY (ARRAY['ok'::text, 'error'::text]))),
  CONSTRAINT "ai_usage_tokens_chk" CHECK (((input_tokens >= 0) AND (output_tokens >= 0) AND (cache_read_tokens >= 0) AND (cache_write_tokens >= 0))),
  CONSTRAINT "ai_usage_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."ai_usage" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."ai_vendor_cost" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "provider" text NOT NULL,
  "day" date NOT NULL,
  "model" text,
  "cost_type" text,
  "token_type" text,
  "service_tier" text,
  "workspace_id" text,
  "amount_usd" numeric(14,6) NOT NULL,
  "currency" text NOT NULL DEFAULT 'USD'::text,
  "source" text NOT NULL,
  "raw" jsonb,
  "fetched_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "ai_vendor_cost_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."ai_vendor_cost" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."aqar_listing_evidence" (
  "listing_id" text NOT NULL,
  "url" text NOT NULL,
  "bundle" text NOT NULL,
  "scraped_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "aqar_listing_evidence_pkey" PRIMARY KEY (listing_id)
);
ALTER TABLE public."aqar_listing_evidence" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."aqar_listing_extractions" (
  "listing_id" text NOT NULL,
  "data" jsonb NOT NULL,
  "job_id" uuid,
  "extracted_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "aqar_listing_extractions_pkey" PRIMARY KEY (listing_id)
);
ALTER TABLE public."aqar_listing_extractions" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."assistant_recommendation_runs" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "client_id" uuid,
  "followup_id" uuid,
  "input_preferences" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "result_summary" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "result_project_ids" text[] NOT NULL DEFAULT '{}'::text[],
  "used_draft_values" boolean NOT NULL DEFAULT false,
  "used_legacy_fallback" boolean NOT NULL DEFAULT false,
  "created_by" uuid NOT NULL DEFAULT auth.uid(),
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "assistant_recommendation_runs_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."assistant_recommendation_runs" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."audit_log" (
  "id" bigint NOT NULL DEFAULT nextval('audit_log_id_seq'::regclass),
  "actor_auth_uid" uuid,
  "actor_email" text,
  "entity_type" text NOT NULL,
  "entity_id" text NOT NULL,
  "entity_label" text,
  "action" text NOT NULL,
  "before" jsonb,
  "after" jsonb,
  "at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "audit_log_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."audit_log" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."auto_id_counters" (
  "model_id" uuid NOT NULL,
  "field_id" uuid NOT NULL,
  "scope_key" text NOT NULL,
  "current_value" bigint NOT NULL,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "auto_id_counters_pkey" PRIMARY KEY (model_id, field_id, scope_key)
);
ALTER TABLE public."auto_id_counters" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."broker_portal_sends" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "portal_id" uuid NOT NULL,
  "project_id" uuid NOT NULL,
  "client_phone" text NOT NULL,
  "client_name" text,
  "broker_name" text NOT NULL,
  "broker_phone" text,
  "lang" text NOT NULL DEFAULT 'ar'::text,
  "ip_hash" text,
  "status" text NOT NULL DEFAULT 'claimed'::text,
  "error" text,
  "media_queued" integer,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "broker_portal_sends_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."broker_portal_sends" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."broker_portals" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "token" text NOT NULL DEFAULT translate(encode(gen_random_bytes(18), 'base64'::text), '+/='::text, '-_'::text),
  "developer_id" uuid NOT NULL,
  "title_ar" text,
  "title_en" text,
  "is_active" boolean NOT NULL DEFAULT true,
  "expires_at" timestamp with time zone,
  "view_count" integer NOT NULL DEFAULT 0,
  "last_viewed_at" timestamp with time zone,
  "created_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "send_enabled" boolean NOT NULL DEFAULT true,
  "daily_send_cap" integer NOT NULL DEFAULT 20,
  CONSTRAINT "broker_portals_pkey" PRIMARY KEY (id),
  CONSTRAINT "broker_portals_token_key" UNIQUE (token)
);
ALTER TABLE public."broker_portals" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."call_logs" (
  "id" uuid NOT NULL,
  "workspace_id" uuid,
  "channel_id" uuid NOT NULL,
  "direction" text NOT NULL,
  "status" text NOT NULL,
  "caller_number" text,
  "callee_number" text,
  "contact_phone" text,
  "contact_id" uuid,
  "agent_user_id" uuid,
  "agent_name" text,
  "ai_agent_id" uuid,
  "pickup_time" timestamp with time zone,
  "hangup_time" timestamp with time zone,
  "duration_seconds" integer,
  "recording_url" text,
  "summary" text,
  "sentiment" text,
  "transcription" jsonb,
  "evaluation_criteria_result" jsonb,
  "raw_event" jsonb NOT NULL,
  "creation_time" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "dtmf_digit" text,
  "dtmf_label" text,
  "provider" text NOT NULL DEFAULT 'hatif'::text,
  CONSTRAINT "call_logs_direction_check" CHECK ((direction = ANY (ARRAY['inbound'::text, 'outbound'::text]))),
  CONSTRAINT "call_logs_sentiment_check" CHECK ((sentiment = ANY (ARRAY['positive'::text, 'neutral'::text, 'negative'::text, 'mixed'::text, 'unknown'::text]))),
  CONSTRAINT "call_logs_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."call_logs" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."call_pref_audit" (
  "call_id" uuid NOT NULL,
  "client_id" uuid NOT NULL,
  "status" text NOT NULL,
  "reason" text,
  "attempts" integer NOT NULL DEFAULT 0,
  "proposal_id" uuid,
  "missed_fields" text[],
  "lease_until" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "geo_status" text,
  "geo_reason" text,
  "geo_proposal_id" uuid,
  "geo_attempts" integer NOT NULL DEFAULT 0,
  CONSTRAINT "call_pref_audit_geo_status_check" CHECK ((geo_status = ANY (ARRAY['done'::text, 'skipped'::text, 'failed'::text]))),
  CONSTRAINT "call_pref_audit_status_check" CHECK ((status = ANY (ARRAY['running'::text, 'done'::text, 'skipped'::text, 'failed'::text]))),
  CONSTRAINT "call_pref_audit_pkey" PRIMARY KEY (call_id)
);
ALTER TABLE public."call_pref_audit" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."call_result_suggestions" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "call_record_id" uuid NOT NULL,
  "call_log_id" uuid,
  "client_id" uuid,
  "rep_user_id" uuid,
  "followup_id" uuid,
  "followup_type" text,
  "kind" text NOT NULL DEFAULT 'confirm_followup'::text,
  "status" text NOT NULL DEFAULT 'queued'::text,
  "suggested_outcome" text,
  "confidence" integer,
  "reasoning" text,
  "summary" text,
  "suggested_fields" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "quoted_phrase" text,
  "model" text,
  "source" text,
  "confirmed_outcome" text,
  "confirmed_fields" jsonb,
  "confirmed_by" uuid,
  "confirmed_at" timestamp with time zone,
  "attempts" integer NOT NULL DEFAULT 0,
  "error" text,
  "worker_id" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "started_at" timestamp with time zone,
  "finished_at" timestamp with time zone,
  CONSTRAINT "call_result_suggestions_kind_check" CHECK ((kind = ANY (ARRAY['confirm_followup'::text, 'log_interaction'::text]))),
  CONSTRAINT "call_result_suggestions_status_check" CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'ready'::text, 'confirmed'::text, 'failed'::text, 'cancelled'::text]))),
  CONSTRAINT "call_result_suggestions_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."call_result_suggestions" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."careers_settings" (
  "id" integer NOT NULL DEFAULT 1,
  "experience_message" text NOT NULL DEFAULT ''::text,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "experience_expires_at" timestamp with time zone,
  CONSTRAINT "careers_settings_id_check" CHECK ((id = 1)),
  CONSTRAINT "careers_settings_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."careers_settings" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."chat_message_projects" (
  "message_wid" text NOT NULL,
  "chat_wid" text NOT NULL,
  "project_id" uuid NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "chat_message_projects_pkey" PRIMARY KEY (message_wid)
);
ALTER TABLE public."chat_message_projects" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."chat_messages" (
  "id" text NOT NULL,
  "chat_wid" text NOT NULL,
  "conversation_record_id" uuid NOT NULL,
  "device_id" text NOT NULL,
  "flow" text NOT NULL,
  "kind" text NOT NULL,
  "body" text,
  "from_phone" text,
  "to_phone" text,
  "ack" text,
  "date" timestamp with time zone NOT NULL,
  "media_file_id" text,
  "media_mime" text,
  "media_size" integer,
  "media_caption" text,
  "reference" text,
  "quoted" jsonb,
  "meta" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "subtype" text,
  "message_hash" text GENERATED ALWAYS AS (
CASE
    WHEN (id ~ '^(true|false)_[^_]+@[a-z.]+_'::text) THEN split_part(id, '_'::text, 3)
    ELSE NULL::text
END) STORED,
  "send_source" text,
  "transcript" text,
  "transcript_lang" text,
  "transcript_status" text,
  "media_saved" boolean,
  CONSTRAINT "chat_messages_flow_check" CHECK ((flow = ANY (ARRAY['in'::text, 'out'::text]))),
  CONSTRAINT "chat_messages_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."chat_messages" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."chat_outcome_suggestions" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "client_id" uuid NOT NULL,
  "chat_record_id" uuid,
  "chat_wid" text,
  "rep_user_id" uuid,
  "followup_id" uuid,
  "followup_type" text,
  "status" text NOT NULL DEFAULT 'queued'::text,
  "not_before" timestamp with time zone NOT NULL DEFAULT now(),
  "last_message_at" timestamp with time zone,
  "suggested_outcome" text,
  "confidence" integer,
  "reasoning" text,
  "summary" text,
  "suggested_fields" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "quoted_phrase" text,
  "model" text,
  "confirmed_outcome" text,
  "confirmed_fields" jsonb,
  "confirmed_by" uuid,
  "confirmed_at" timestamp with time zone,
  "attempts" integer NOT NULL DEFAULT 0,
  "error" text,
  "worker_id" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "started_at" timestamp with time zone,
  "finished_at" timestamp with time zone,
  "suggested_main_project_id" uuid,
  "suggested_main_project_name" text,
  "main_project_decision" text,
  "auto_applied" boolean NOT NULL DEFAULT false,
  CONSTRAINT "chat_outcome_suggestions_main_project_decision_check" CHECK ((main_project_decision = ANY (ARRAY['approved'::text, 'rejected'::text]))),
  CONSTRAINT "chat_outcome_suggestions_status_check" CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'ready'::text, 'confirmed'::text, 'dismissed'::text, 'superseded'::text, 'no_signal'::text, 'skipped'::text, 'failed'::text]))),
  CONSTRAINT "chat_outcome_suggestions_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."chat_outcome_suggestions" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."chat_read_state" (
  "chat_wid" text NOT NULL,
  "client_id" uuid NOT NULL,
  "geo_read_through" timestamp with time zone,
  "pref_read_through" timestamp with time zone,
  "last_read_at" timestamp with time zone,
  "last_trigger" text,
  "last_outcome" text,
  "last_error" text,
  "consecutive_failures" integer NOT NULL DEFAULT 0,
  "lease_owner" text,
  "lease_until" timestamp with time zone,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "chat_read_state_last_outcome_check" CHECK ((last_outcome = ANY (ARRAY['read'::text, 'gate_skipped'::text, 'partial'::text, 'failed'::text]))),
  CONSTRAINT "chat_read_state_last_trigger_check" CHECK ((last_trigger = ANY (ARRAY['cron'::text, 'open'::text, 'manual'::text]))),
  CONSTRAINT "chat_read_state_pkey" PRIMARY KEY (chat_wid, client_id)
);
ALTER TABLE public."chat_read_state" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."chat_status_log" (
  "id" bigint NOT NULL DEFAULT nextval('chat_status_log_id_seq'::regclass),
  "chat_record_id" uuid NOT NULL,
  "chat_wid" text,
  "old_status" text,
  "new_status" text,
  "last_flow" text,
  "last_msg_at" text,
  "db_role" text,
  "jwt_email" text,
  "jwt_sub" text,
  "jwt_role" text,
  "txid" bigint,
  "changed_at" timestamp with time zone DEFAULT now(),
  CONSTRAINT "chat_status_log_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."chat_status_log" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."cities" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "name_ar" text,
  "name_en" text,
  "display_name" text,
  "spl_city_id" text,
  "region_lookup" text,
  "region_name_ar" text,
  "region_name_en" text,
  "source" text,
  "source_updated_at" timestamp with time zone,
  "has_districts" boolean,
  "is_active" boolean,
  "custom_data" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "created_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "version" integer NOT NULL DEFAULT 1,
  "country_code" text,
  CONSTRAINT "cities_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."cities" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."city_metro_groups" (
  "parent_city_id" uuid NOT NULL,
  "member_city_id" uuid NOT NULL,
  "note" text,
  CONSTRAINT "city_metro_groups_pkey" PRIMARY KEY (parent_city_id, member_city_id)
);
ALTER TABLE public."city_metro_groups" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."claude_jobs" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "kind" text NOT NULL,
  "payload" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "status" text NOT NULL DEFAULT 'pending'::text,
  "result" jsonb,
  "error" text,
  "requested_by_user_id" uuid,
  "claimed_by" text,
  "attempts" integer NOT NULL DEFAULT 0,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "started_at" timestamp with time zone,
  "finished_at" timestamp with time zone,
  CONSTRAINT "claude_jobs_kind_check" CHECK ((kind = ANY (ARRAY['ping'::text, 'client_study'::text, 'mkt_content_enrichment'::text, 'mkt_campaign_summary'::text, 'whatsapp_reply'::text, 'mkt_visual_ocr'::text, 'aqar_listing_extract'::text, 'mkt_visual_design_slide'::text, 'mkt_visual_design_post'::text]))),
  CONSTRAINT "claude_jobs_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'running'::text, 'ready'::text, 'failed'::text, 'cancelled'::text]))),
  CONSTRAINT "claude_jobs_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."claude_jobs" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."claude_runner_lease" (
  "lease_name" text NOT NULL,
  "owner_id" text NOT NULL,
  "host" text,
  "pid" integer,
  "acquired_at" timestamp with time zone NOT NULL DEFAULT now(),
  "heartbeat_at" timestamp with time zone NOT NULL DEFAULT now(),
  "expires_at" timestamp with time zone NOT NULL,
  "released_at" timestamp with time zone,
  CONSTRAINT "claude_runner_lease_pkey" PRIMARY KEY (lease_name)
);
ALTER TABLE public."claude_runner_lease" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."client_ai_changes" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "client_id" uuid NOT NULL,
  "kind" text NOT NULL,
  "field" text,
  "before_value" jsonb,
  "after_value" jsonb,
  "added" jsonb,
  "applied" boolean NOT NULL DEFAULT true,
  "note" text,
  "source" text NOT NULL,
  "source_ref" text,
  "proposal_id" uuid,
  "quote" text,
  "label" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "undone_at" timestamp with time zone,
  "undone_by" uuid,
  "profile_id" text,
  "profile_name" text,
  CONSTRAINT "client_ai_changes_kind_check" CHECK ((kind = ANY (ARRAY['pref'::text, 'place'::text, 'outcome'::text, 'profile'::text]))),
  CONSTRAINT "client_ai_changes_source_check" CHECK ((source = ANY (ARRAY['chat'::text, 'call'::text, 'agent'::text]))),
  CONSTRAINT "client_ai_changes_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."client_ai_changes" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."client_attributions" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "client_record_id" uuid NOT NULL,
  "campaign_id" uuid,
  "execution_id" uuid,
  "ad_id" uuid,
  "touch_type" text NOT NULL DEFAULT 'first'::text,
  "occurred_at" timestamp with time zone NOT NULL,
  "source" text NOT NULL,
  "note" text,
  "supersedes_id" uuid,
  "created_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "channel" text NOT NULL DEFAULT 'paid_ad'::text,
  CONSTRAINT "client_attributions_channel_check" CHECK ((channel = ANY (ARRAY['paid_ad'::text, 'organic'::text, 'referral'::text, 'direct'::text, 'other'::text]))),
  CONSTRAINT "client_attributions_channel_spend_check" CHECK (((channel <> 'paid_ad'::text) OR (campaign_id IS NOT NULL) OR (execution_id IS NOT NULL) OR (ad_id IS NOT NULL))),
  CONSTRAINT "client_attributions_source_check" CHECK ((source = ANY (ARRAY['lead_form'::text, 'manual'::text, 'import'::text, 'inferred'::text]))),
  CONSTRAINT "client_attributions_touch_check" CHECK ((touch_type = ANY (ARRAY['first'::text, 'last'::text]))),
  CONSTRAINT "client_attributions_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."client_attributions" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."client_portal_registration_events" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "registration_id" uuid NOT NULL,
  "kind" text NOT NULL,
  "our_status" text,
  "portal_status" text,
  "summary_ar" text NOT NULL,
  "summary_en" text NOT NULL,
  "job_id" uuid,
  "actor_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "client_portal_registration_events_kind_check" CHECK ((kind = ANY (ARRAY['run'::text, 'status_check'::text, 'status_change'::text, 'found_in_portal'::text, 'manual_edit'::text, 'created'::text]))),
  CONSTRAINT "client_portal_registration_events_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."client_portal_registration_events" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."client_portal_registrations" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "client_record_id" uuid NOT NULL,
  "portal_record_id" uuid NOT NULL,
  "our_status" text NOT NULL DEFAULT 'not_registered'::text,
  "portal_status" text,
  "portal_status_code" text,
  "portal_status_changed_at" timestamp with time zone,
  "portal_ref" text,
  "project_names" text[] NOT NULL DEFAULT '{}'::text[],
  "registered_as" text[] NOT NULL DEFAULT '{}'::text[],
  "registered_at" timestamp with time zone,
  "registered_via" text,
  "registered_by_user_id" uuid,
  "last_checked_at" timestamp with time zone,
  "last_job_id" uuid,
  "notes" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "client_portal_registrations_our_status_check" CHECK ((our_status = ANY (ARRAY['not_registered'::text, 'registering'::text, 'registered'::text, 'already_registered'::text, 'failed'::text]))),
  CONSTRAINT "client_portal_registrations_registered_via_check" CHECK ((registered_via = ANY (ARRAY['auto'::text, 'manual_run'::text, 'manual_entry'::text, 'portal_sync'::text]))),
  CONSTRAINT "client_portal_registrations_pkey" PRIMARY KEY (id),
  CONSTRAINT "client_portal_registrations_client_record_id_portal_record__key" UNIQUE (client_record_id, portal_record_id)
);
ALTER TABLE public."client_portal_registrations" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."client_pref_geometry" (
  "client_id" uuid NOT NULL,
  "item_id" text NOT NULL,
  "polarity" text NOT NULL,
  "kind" text NOT NULL,
  "geom" geometry(Geometry,4326),
  "district_ids" uuid[] NOT NULL DEFAULT '{}'::uuid[],
  "validation_status" text NOT NULL DEFAULT 'ok'::text,
  "compiled_at" timestamp with time zone NOT NULL DEFAULT now(),
  "ref_geom" geometry(Geometry,4326),
  "direction" text,
  CONSTRAINT "client_pref_geometry_pkey" PRIMARY KEY (client_id, item_id)
);
ALTER TABLE public."client_pref_geometry" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."client_pref_proposals" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "client_id" uuid NOT NULL,
  "chat_wid" text NOT NULL,
  "suggestions" jsonb NOT NULL,
  "current_values" jsonb NOT NULL,
  "status" text NOT NULL DEFAULT 'pending'::text,
  "source_watermark" timestamp with time zone NOT NULL,
  "source_message_count" integer NOT NULL,
  "extractor_version" text NOT NULL,
  "model" text NOT NULL,
  "is_fallback" boolean NOT NULL DEFAULT false,
  "trigger" text NOT NULL,
  "version" integer NOT NULL DEFAULT 1,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "decided_by" uuid,
  "decided_at" timestamp with time zone,
  "saved_fields" text[],
  "after_values" jsonb,
  "superseded_by" uuid,
  "source" text NOT NULL DEFAULT 'chat'::text,
  "call_id" uuid,
  "call_at" timestamp with time zone,
  CONSTRAINT "client_pref_proposals_source_check" CHECK ((source = ANY (ARRAY['chat'::text, 'call'::text]))),
  CONSTRAINT "client_pref_proposals_source_shape_check" CHECK ((((source = 'chat'::text) AND (call_id IS NULL) AND (trigger <> 'call_audit'::text)) OR ((source = 'call'::text) AND (call_id IS NOT NULL) AND (chat_wid = ('call:'::text || (call_id)::text)) AND (trigger = 'call_audit'::text)))),
  CONSTRAINT "client_pref_proposals_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'saved'::text, 'dismissed'::text, 'superseded'::text]))),
  CONSTRAINT "client_pref_proposals_trigger_check" CHECK ((trigger = ANY (ARRAY['cron'::text, 'open'::text, 'manual'::text, 'call_audit'::text]))),
  CONSTRAINT "client_pref_proposals_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."client_pref_proposals" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."client_project_interest" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "client_id" uuid NOT NULL,
  "project_id" uuid NOT NULL,
  "source" text NOT NULL,
  "score" integer,
  "chat_wid" text,
  "suggestion_id" uuid,
  "detected_at" timestamp with time zone NOT NULL DEFAULT now(),
  "portal_done_at" timestamp with time zone,
  "portal_result" jsonb,
  "officer_done_at" timestamp with time zone,
  "officer_result" jsonb,
  CONSTRAINT "client_project_interest_source_check" CHECK ((source = ANY (ARRAY['link_score'::text, 'ai_outcome'::text, 'interest_score'::text]))),
  CONSTRAINT "client_project_interest_pkey" PRIMARY KEY (id),
  CONSTRAINT "client_project_interest_client_id_project_id_source_key" UNIQUE (client_id, project_id, source)
);
ALTER TABLE public."client_project_interest" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."client_project_message_signals" (
  "client_id" uuid NOT NULL,
  "project_id" uuid NOT NULL,
  "level" text NOT NULL,
  "quote" text,
  "source" text,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "client_project_message_signals_level_check" CHECK ((level = ANY (ARRAY['asked'::text, 'wants'::text, 'rejected'::text]))),
  CONSTRAINT "client_project_message_signals_pkey" PRIMARY KEY (client_id, project_id)
);
ALTER TABLE public."client_project_message_signals" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."client_sales_process_assignments" (
  "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
  "client_id" uuid NOT NULL,
  "sales_process_id" uuid,
  "sales_process_version_id" uuid,
  "sales_experiment_id" uuid,
  "experiment_group" text,
  "assigned_at" timestamp with time zone NOT NULL DEFAULT now(),
  "assigned_by" uuid,
  "assignment_reason" text,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "client_sales_process_assignments_experiment_group_check" CHECK ((experiment_group = ANY (ARRAY['control'::text, 'variant'::text]))),
  CONSTRAINT "client_sales_process_assignments_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."client_sales_process_assignments" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."competitors" (
  "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
  "name" text NOT NULL,
  "type" text NOT NULL,
  "content" text NOT NULL,
  "tags" text[] NOT NULL DEFAULT ARRAY[]::text[],
  "notes" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "created_by" uuid,
  CONSTRAINT "competitors_type_check" CHECK ((type = ANY (ARRAY['reel_script'::text, 'post_example'::text]))),
  CONSTRAINT "competitors_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."competitors" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."conflict_rate_samples" (
  "sampled_at" timestamp with time zone NOT NULL DEFAULT now(),
  "rollback_rate" numeric NOT NULL,
  "aborted" integer,
  "active" integer,
  "storm" boolean NOT NULL DEFAULT false,
  CONSTRAINT "conflict_rate_samples_pkey" PRIMARY KEY (sampled_at)
);
ALTER TABLE public."conflict_rate_samples" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."conflict_sweep_state" (
  "id" boolean NOT NULL DEFAULT true,
  "last_rollbacks" bigint NOT NULL,
  "last_at" timestamp with time zone NOT NULL,
  CONSTRAINT "conflict_sweep_state_id_check" CHECK (id),
  CONSTRAINT "conflict_sweep_state_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."conflict_sweep_state" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."conflict_telemetry_buckets" (
  "bucket_start" timestamp with time zone NOT NULL,
  "service" text,
  "user_id" uuid,
  "session_id" text,
  "tab_id" text,
  "build_id" text,
  "instance" text,
  "record_id" uuid NOT NULL,
  "model_id" uuid,
  "reject_reason" text,
  "count" integer NOT NULL DEFAULT 0,
  "first_seen_at" timestamp with time zone NOT NULL DEFAULT now(),
  "last_seen_at" timestamp with time zone NOT NULL DEFAULT now()
);
ALTER TABLE public."conflict_telemetry_buckets" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."creative_backfill_runs" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "kind" text NOT NULL,
  "tier" integer,
  "status" text NOT NULL DEFAULT 'running'::text,
  "started_at" timestamp with time zone NOT NULL DEFAULT now(),
  "finished_at" timestamp with time zone,
  "processed" integer NOT NULL DEFAULT 0,
  "failed" integer NOT NULL DEFAULT 0,
  "cost_usd" numeric,
  "worker_id" text,
  "note" text,
  CONSTRAINT "creative_backfill_runs_status_check" CHECK ((status = ANY (ARRAY['running'::text, 'completed'::text, 'failed'::text, 'paused'::text]))),
  CONSTRAINT "creative_backfill_runs_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."creative_backfill_runs" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."data_migration_jobs" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "migration_record_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "kind" text NOT NULL,
  "status" text NOT NULL DEFAULT 'queued'::text,
  "attempts" integer NOT NULL DEFAULT 0,
  "payload" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "result" jsonb,
  "error_message" text,
  "worker_id" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "started_at" timestamp with time zone,
  "finished_at" timestamp with time zone,
  CONSTRAINT "data_migration_jobs_kind_check" CHECK ((kind = ANY (ARRAY['plan'::text, 'extract'::text, 'discuss'::text, 'import'::text]))),
  CONSTRAINT "data_migration_jobs_status_check" CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'done'::text, 'failed'::text, 'cancelled'::text]))),
  CONSTRAINT "data_migration_jobs_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."data_migration_jobs" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."deck_jobs" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "deck_record_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "status" text NOT NULL DEFAULT 'pending'::text,
  "attempts" integer NOT NULL DEFAULT 0,
  "payload" jsonb NOT NULL,
  "worker_id" text,
  "error" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "started_at" timestamp with time zone,
  "completed_at" timestamp with time zone,
  CONSTRAINT "deck_jobs_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'running'::text, 'done'::text, 'failed'::text]))),
  CONSTRAINT "deck_jobs_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."deck_jobs" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."district_aliases" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "district_record_id" uuid,
  "spl_district_id" text NOT NULL,
  "alias_ar" text,
  "alias_en" text,
  "alias_type" text NOT NULL,
  "source" text,
  "confidence_score" numeric,
  "is_active" boolean DEFAULT true,
  CONSTRAINT "district_aliases_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."district_aliases" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."district_boundaries" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "district_record_id" uuid,
  "spl_district_id" text NOT NULL,
  "city_id" text,
  "region_id" text,
  "geom" geometry(Geometry,4326) NOT NULL,
  "geometry_type" text,
  "boundary_source" text,
  "boundary_updated_at" timestamp with time zone DEFAULT now(),
  "is_active" boolean DEFAULT true,
  CONSTRAINT "district_boundaries_pkey" PRIMARY KEY (id),
  CONSTRAINT "district_boundaries_spl_district_id_key" UNIQUE (spl_district_id)
);
ALTER TABLE public."district_boundaries" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."districts" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "district_id" text,
  "name_ar" text,
  "name_en" text,
  "municipality" text,
  "center_lat" numeric,
  "center_lng" numeric,
  "boundary_geojson" text,
  "region" text,
  "precise_location" text,
  "city" text,
  "spl_district_id" text,
  "display_name" text,
  "city_lookup" text,
  "city_id" text,
  "city_name_ar" text,
  "city_name_en" text,
  "region_lookup" text,
  "region_id" text,
  "region_name_ar" text,
  "region_name_en" text,
  "centroid_lat" numeric,
  "centroid_lng" numeric,
  "source" text,
  "source_updated_at" timestamp with time zone,
  "is_active" boolean,
  "legacy_status" text,
  "migration_notes" text,
  "custom_data" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "created_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "version" integer NOT NULL DEFAULT 1,
  "country_code" text,
  CONSTRAINT "districts_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."districts" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."document_comments" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "file_id" uuid NOT NULL,
  "parent_id" uuid,
  "author_id" uuid NOT NULL,
  "body" text NOT NULL,
  "anchor_text" text,
  "resolved" boolean NOT NULL DEFAULT false,
  "resolved_by_user_id" uuid,
  "resolved_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "document_comments_body_check" CHECK (((char_length(body) >= 1) AND (char_length(body) <= 4000))),
  CONSTRAINT "document_comments_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."document_comments" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."document_jobs" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "source_record_id" uuid NOT NULL,
  "source_model_id" uuid NOT NULL,
  "template_id" uuid NOT NULL,
  "template_file_id" uuid NOT NULL,
  "target_folder_id" uuid,
  "owner_user_id" uuid NOT NULL,
  "owner_auth_uid" uuid NOT NULL,
  "client_record_id" uuid,
  "unit_record_id" uuid,
  "project_record_id" uuid,
  "status" text NOT NULL DEFAULT 'queued'::text,
  "attempts" integer NOT NULL DEFAULT 0,
  "worker_id" text,
  "error" text,
  "result_file_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "started_at" timestamp with time zone,
  "finished_at" timestamp with time zone,
  "language" text NOT NULL DEFAULT 'ar'::text,
  CONSTRAINT "document_jobs_language_check" CHECK ((language = ANY (ARRAY['ar'::text, 'en'::text]))),
  CONSTRAINT "document_jobs_status_check" CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'completed'::text, 'failed'::text]))),
  CONSTRAINT "document_jobs_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."document_jobs" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."document_links" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "file_id" uuid NOT NULL,
  "model_id" uuid NOT NULL,
  "record_id" uuid NOT NULL,
  "created_by_user_id" uuid NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "role" text,
  CONSTRAINT "document_links_pkey" PRIMARY KEY (id),
  CONSTRAINT "document_links_file_id_model_id_record_id_key" UNIQUE (file_id, model_id, record_id)
);
ALTER TABLE public."document_links" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."document_templates" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "file_id" uuid NOT NULL,
  "model_id" uuid NOT NULL,
  "template_key" text NOT NULL,
  "label_ar" text NOT NULL,
  "label_en" text NOT NULL,
  "is_default" boolean NOT NULL DEFAULT false,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_by_user_id" uuid NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "document_templates_pkey" PRIMARY KEY (id),
  CONSTRAINT "document_templates_model_id_template_key_key" UNIQUE (model_id, template_key)
);
ALTER TABLE public."document_templates" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."document_versions" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "file_id" uuid NOT NULL,
  "doc_version" integer NOT NULL DEFAULT 0,
  "kind" text NOT NULL DEFAULT 'auto'::text,
  "label" text,
  "content_json" jsonb NOT NULL,
  "content_html" text NOT NULL DEFAULT ''::text,
  "created_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "document_versions_kind_check" CHECK ((kind = ANY (ARRAY['auto'::text, 'manual'::text, 'approval'::text, 'restore'::text]))),
  CONSTRAINT "document_versions_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."document_versions" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."feature_flags" (
  "key" text NOT NULL,
  "enabled" boolean NOT NULL DEFAULT true,
  "description" text,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "feature_flags_pkey" PRIMARY KEY (key)
);
ALTER TABLE public."feature_flags" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."field_templates" (
  "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
  "label_ar" text NOT NULL,
  "label_en" text NOT NULL,
  "field" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "field_templates_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."field_templates" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."file_access_settings" (
  "id" boolean NOT NULL DEFAULT true,
  "derived_view_enabled" boolean NOT NULL DEFAULT false,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "file_access_settings_id_check" CHECK (id),
  CONSTRAINT "file_access_settings_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."file_access_settings" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."file_document_types" (
  "value" text NOT NULL,
  "label_ar" text NOT NULL,
  "label_en" text NOT NULL,
  "applies_to_kinds" text[] NOT NULL DEFAULT '{}'::text[],
  "default_confidentiality" text NOT NULL DEFAULT 'internal'::text,
  "sort" integer NOT NULL DEFAULT 0,
  "active" boolean NOT NULL DEFAULT true,
  CONSTRAINT "file_document_types_conf_chk" CHECK ((default_confidentiality = ANY (ARRAY['public'::text, 'internal'::text, 'restricted'::text]))),
  CONSTRAINT "file_document_types_pkey" PRIMARY KEY (value)
);
ALTER TABLE public."file_document_types" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."file_enrichment_jobs" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "file_id" uuid NOT NULL,
  "status" text NOT NULL DEFAULT 'queued'::text,
  "reason" text,
  "attempts" integer NOT NULL DEFAULT 0,
  "worker_id" text,
  "error" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "started_at" timestamp with time zone,
  "finished_at" timestamp with time zone,
  CONSTRAINT "file_enrichment_jobs_status_check" CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'completed'::text, 'failed'::text]))),
  CONSTRAINT "file_enrichment_jobs_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."file_enrichment_jobs" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."file_enrichment_settings" (
  "id" boolean NOT NULL DEFAULT true,
  "is_enabled" boolean NOT NULL DEFAULT false,
  "max_queue_depth" integer NOT NULL DEFAULT 500,
  "auto_link_enabled" boolean NOT NULL DEFAULT true,
  CONSTRAINT "file_enrichment_settings_id_check" CHECK (id),
  CONSTRAINT "file_enrichment_settings_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."file_enrichment_settings" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."file_link_dirty_targets" (
  "xid" xid8 NOT NULL,
  "model_id" uuid NOT NULL,
  "record_id" uuid NOT NULL,
  CONSTRAINT "file_link_dirty_targets_pkey" PRIMARY KEY (xid, model_id, record_id)
);
ALTER TABLE public."file_link_dirty_targets" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."file_link_sources" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "link_id" uuid NOT NULL,
  "origin" text NOT NULL,
  "source_key" text NOT NULL,
  "source_field" text,
  "source_position" integer,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "file_link_sources_key_nonempty" CHECK ((length(source_key) > 0)),
  CONSTRAINT "file_link_sources_origin_check" CHECK ((origin = ANY (ARRAY['field'::text, 'attachment'::text, 'manual'::text, 'marketing'::text, 'social'::text]))),
  CONSTRAINT "file_link_sources_pkey" PRIMARY KEY (id),
  CONSTRAINT "file_link_sources_identity" UNIQUE (source_key)
);
ALTER TABLE public."file_link_sources" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."file_links" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "file_id" uuid NOT NULL,
  "model_id" uuid NOT NULL,
  "record_id" uuid NOT NULL,
  "role" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "uploaded_by_user_id" uuid,
  "folder_id" uuid,
  "confidentiality" text,
  CONSTRAINT "file_links_pkey" PRIMARY KEY (id),
  CONSTRAINT "file_links_identity" UNIQUE (file_id, model_id, record_id, role)
);
ALTER TABLE public."file_links" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."file_metadata_provenance" (
  "file_id" uuid NOT NULL,
  "field_path" text NOT NULL,
  "state" text NOT NULL,
  "model" text,
  "confidence" numeric,
  "decided_by" uuid,
  "decided_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "file_metadata_provenance_state_chk" CHECK ((state = ANY (ARRAY['ai_suggested'::text, 'human_approved'::text, 'human_modified'::text]))),
  CONSTRAINT "file_metadata_provenance_pkey" PRIMARY KEY (file_id, field_path)
);
ALTER TABLE public."file_metadata_provenance" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."file_permissions" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "file_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "role" text NOT NULL,
  "granted_by_user_id" uuid NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "file_permissions_role_check" CHECK ((role = ANY (ARRAY['viewer'::text, 'editor'::text, 'owner'::text]))),
  CONSTRAINT "file_permissions_pkey" PRIMARY KEY (id),
  CONSTRAINT "file_permissions_file_id_user_id_key" UNIQUE (file_id, user_id)
);
ALTER TABLE public."file_permissions" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."file_preview_jobs" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "file_id" uuid NOT NULL,
  "status" text NOT NULL DEFAULT 'queued'::text,
  "attempts" integer NOT NULL DEFAULT 0,
  "worker_id" text,
  "error" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "started_at" timestamp with time zone,
  "finished_at" timestamp with time zone,
  CONSTRAINT "file_preview_jobs_status_check" CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'completed'::text, 'failed'::text]))),
  CONSTRAINT "file_preview_jobs_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."file_preview_jobs" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."file_subjects" (
  "file_id" uuid NOT NULL,
  "subject" text NOT NULL,
  CONSTRAINT "file_subjects_pkey" PRIMARY KEY (file_id, subject)
);
ALTER TABLE public."file_subjects" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."file_transcripts" (
  "file_id" uuid NOT NULL,
  "provider" text NOT NULL,
  "model" text NOT NULL,
  "language" text,
  "text" text NOT NULL DEFAULT ''::text,
  "segments" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "duration_ms" integer,
  "cost_usd" numeric,
  "status" text NOT NULL DEFAULT 'done'::text,
  "raw" jsonb,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "file_transcripts_pkey" PRIMARY KEY (file_id)
);
ALTER TABLE public."file_transcripts" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."file_views" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "name" text NOT NULL,
  "owner_user_id" uuid NOT NULL,
  "filters" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "q" text,
  "grouping" text NOT NULL DEFAULT 'none'::text,
  "sort" text NOT NULL DEFAULT 'created_desc'::text,
  "layout" text NOT NULL DEFAULT 'grid'::text,
  "visibility" text NOT NULL DEFAULT 'private'::text,
  "pinned" boolean NOT NULL DEFAULT false,
  "sort_order" integer NOT NULL DEFAULT 100,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "file_views_filters_object" CHECK ((jsonb_typeof(filters) = 'object'::text)),
  CONSTRAINT "file_views_grouping_chk" CHECK (("grouping" = ANY (ARRAY['none'::text, 'document_type'::text, 'linked_model'::text, 'owner'::text, 'month'::text]))),
  CONSTRAINT "file_views_layout_chk" CHECK ((layout = ANY (ARRAY['grid'::text, 'list'::text]))),
  CONSTRAINT "file_views_name_len" CHECK ((length(btrim(name)) <= 120)),
  CONSTRAINT "file_views_name_not_blank" CHECK ((btrim(name) <> ''::text)),
  CONSTRAINT "file_views_sort_chk" CHECK ((sort = ANY (ARRAY['created_desc'::text, 'created_asc'::text, 'updated_desc'::text, 'title_asc'::text, 'title_desc'::text, 'size_desc'::text, 'size_asc'::text]))),
  CONSTRAINT "file_views_visibility_chk" CHECK ((visibility = ANY (ARRAY['private'::text, 'shared'::text]))),
  CONSTRAINT "file_views_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."file_views" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."file_vocabularies" (
  "dimension" text NOT NULL,
  "value" text NOT NULL,
  "label_ar" text NOT NULL,
  "label_en" text NOT NULL,
  "applies_to_kinds" text[] NOT NULL DEFAULT '{}'::text[],
  "sort" integer NOT NULL DEFAULT 0,
  "active" boolean NOT NULL DEFAULT true,
  CONSTRAINT "file_vocabularies_dimension_chk" CHECK ((dimension = ANY (ARRAY['asset_nature'::text, 'acquisition_source'::text, 'usage_rights'::text, 'production_state'::text, 'primary_category'::text]))),
  CONSTRAINT "file_vocabularies_pkey" PRIMARY KEY (dimension, value)
);
ALTER TABLE public."file_vocabularies" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."files" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "folder_id" uuid,
  "model_id" uuid,
  "record_id" uuid,
  "uploaded_by_user_id" uuid NOT NULL,
  "original_name" text NOT NULL,
  "mime_type" text NOT NULL,
  "size_bytes" bigint NOT NULL,
  "storage_bucket" text NOT NULL DEFAULT 'wassel-files'::text,
  "storage_path" text NOT NULL,
  "kind" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "preview_status" text,
  "preview_storage_path" text,
  "preview_error" text,
  "preview_generated_at" timestamp with time zone,
  "title" text NOT NULL,
  "document_type" text NOT NULL,
  "description" text,
  "tags" text[] NOT NULL DEFAULT '{}'::text[],
  "status" text NOT NULL DEFAULT 'active'::text,
  "owner_user_id" uuid NOT NULL,
  "origin" text NOT NULL DEFAULT 'user_upload'::text,
  "file_class" text NOT NULL DEFAULT 'business'::text,
  "checksum_sha256" text,
  "valid_from" timestamp with time zone,
  "valid_until" timestamp with time zone,
  "confidentiality" text NOT NULL DEFAULT 'internal'::text,
  "archived_at" timestamp with time zone,
  "search_text" text GENERATED ALWAYS AS (wassell_search_norm(((((((((COALESCE(title, ''::text) || ' '::text) || COALESCE(description, ''::text)) || ' '::text) || COALESCE(original_name, ''::text)) || ' '::text) || wassell_tags_text(tags)) || ' '::text) || COALESCE(ai_description, ''::text)))) STORED,
  "content_etag" text,
  "asset_nature" text,
  "acquisition_source" text,
  "usage_rights" text,
  "production_state" text,
  "ai_description" text,
  "ai_suggestions" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "width_px" integer,
  "height_px" integer,
  "duration_seconds" numeric,
  "page_count" integer,
  "aspect_ratio" text,
  "linked_search_text" text,
  "primary_category" text,
  "dominant_colors" jsonb,
  "has_text" boolean,
  "headline_space" text,
  "ocr_text" text,
  "visual_meta_version" text,
  "thumb_path" text,
  CONSTRAINT "files_archived_pair_chk" CHECK (((status = 'archived'::text) = (archived_at IS NOT NULL))),
  CONSTRAINT "files_confidentiality_chk" CHECK ((confidentiality = ANY (ARRAY['public'::text, 'internal'::text, 'restricted'::text]))),
  CONSTRAINT "files_file_class_chk" CHECK ((file_class = ANY (ARRAY['business'::text, 'system'::text]))),
  CONSTRAINT "files_headline_space_chk" CHECK ((headline_space = ANY (ARRAY['none'::text, 'top'::text, 'bottom'::text, 'left'::text, 'right'::text, 'center'::text]))),
  CONSTRAINT "files_kind_check" CHECK ((kind = ANY (ARRAY['image'::text, 'pdf'::text, 'video'::text, 'audio'::text, 'document'::text, 'wassel_doc'::text, 'archive'::text, 'other'::text]))),
  CONSTRAINT "files_origin_chk" CHECK ((origin = ANY (ARRAY['user_upload'::text, 'marketing_intake'::text, 'integration_inbound'::text, 'generated_document'::text, 'derived_rendition'::text, 'system_artifact'::text, 'social_intake'::text]))),
  CONSTRAINT "files_original_name_check" CHECK (((length(original_name) >= 1) AND (length(original_name) <= 500))),
  CONSTRAINT "files_preview_status_check" CHECK ((preview_status = ANY (ARRAY['pending'::text, 'ready'::text, 'failed'::text]))),
  CONSTRAINT "files_size_bytes_check" CHECK ((size_bytes >= 0)),
  CONSTRAINT "files_status_chk" CHECK ((status = ANY (ARRAY['draft'::text, 'active'::text, 'superseded'::text, 'archived'::text]))),
  CONSTRAINT "files_title_len_chk" CHECK (((length(btrim(title)) >= 1) AND (length(btrim(title)) <= 500))),
  CONSTRAINT "files_validity_order_chk" CHECK (((valid_from IS NULL) OR (valid_until IS NULL) OR (valid_from <= valid_until))),
  CONSTRAINT "files_pkey" PRIMARY KEY (id),
  CONSTRAINT "files_storage_path_key" UNIQUE (storage_path)
);
ALTER TABLE public."files" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."fin_audit_events" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "scenario_id" uuid,
  "entity_type" text NOT NULL,
  "entity_id" uuid,
  "event_type" text NOT NULL,
  "actor_user_id" uuid,
  "actor_email" text,
  "changed_fields" text[],
  "summary_en" text NOT NULL,
  "summary_ar" text,
  "details" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "fin_audit_events_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."fin_audit_events" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."fin_benchmark_observations" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "benchmark_id" uuid NOT NULL,
  "observation_date" date NOT NULL,
  "rate_pct" numeric(7,4) NOT NULL,
  "source_id" uuid NOT NULL,
  "source_url" text NOT NULL,
  "collected_at" timestamp with time zone NOT NULL DEFAULT now(),
  "confidence" text NOT NULL DEFAULT 'medium'::text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "fin_benchmark_observations_confidence_check" CHECK ((confidence = ANY (ARRAY['high'::text, 'medium'::text, 'low'::text]))),
  CONSTRAINT "fin_benchmark_observations_rate_pct_check" CHECK (((rate_pct >= ('-10'::integer)::numeric) AND (rate_pct <= (100)::numeric))),
  CONSTRAINT "fin_benchmark_observations_pkey" PRIMARY KEY (id),
  CONSTRAINT "fin_benchmark_observations_benchmark_id_observation_date_key" UNIQUE (benchmark_id, observation_date)
);
ALTER TABLE public."fin_benchmark_observations" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."fin_benchmarks" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "benchmark_key" text NOT NULL,
  "name_ar" text NOT NULL,
  "name_en" text NOT NULL,
  "tenor" text,
  "administrator" text,
  "official_url" text,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "fin_benchmarks_tenor_check" CHECK ((tenor = ANY (ARRAY['overnight'::text, '1w'::text, '1m'::text, '3m'::text, '6m'::text, '12m'::text, '2y'::text, 'other'::text]))),
  CONSTRAINT "fin_benchmarks_pkey" PRIMARY KEY (id),
  CONSTRAINT "fin_benchmarks_benchmark_key_key" UNIQUE (benchmark_key)
);
ALTER TABLE public."fin_benchmarks" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."fin_calculation_results" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "run_id" uuid NOT NULL,
  "scenario_id" uuid NOT NULL,
  "declared_income" numeric(14,2),
  "verified_income" numeric(14,2),
  "qualifying_income" numeric(14,2),
  "existing_obligations_monthly" numeric(14,2),
  "current_dbr_pct" numeric(7,4),
  "max_installment" numeric(14,2),
  "binding_constraint" text,
  "max_financing_amount" numeric(16,2),
  "max_property_value" numeric(16,2),
  "required_down_payment" numeric(16,2),
  "upfront_cash_total" numeric(16,2),
  "projected_dbr_pct" numeric(7,4),
  "ltv_pct" numeric(7,4),
  "selected_monthly_payment" numeric(14,2),
  "selected_total_repayment" numeric(16,2),
  "selected_financing_cost" numeric(16,2),
  "selected_apr_pct" numeric(7,4),
  "apr_basis" text,
  "result_status" text NOT NULL,
  "confidence" text NOT NULL,
  "capacity_reducers" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "missing_information" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "assumptions" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "fin_calculation_results_apr_basis_check" CHECK ((apr_basis = ANY (ARRAY['calculated'::text, 'published'::text, 'unavailable'::text]))),
  CONSTRAINT "fin_calculation_results_confidence_check" CHECK ((confidence = ANY (ARRAY['high'::text, 'medium'::text, 'low'::text, 'unavailable'::text]))),
  CONSTRAINT "fin_calculation_results_result_status_check" CHECK ((result_status = ANY (ARRAY['indicative_match'::text, 'potentially_suitable'::text, 'requires_bank_review'::text, 'insufficient_information'::text, 'product_data_unavailable'::text, 'product_data_stale'::text, 'appears_outside_published_criteria'::text, 'final_approval_required'::text]))),
  CONSTRAINT "fin_calculation_results_pkey" PRIMARY KEY (id),
  CONSTRAINT "fin_calculation_results_run_id_key" UNIQUE (run_id)
);
ALTER TABLE public."fin_calculation_results" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."fin_calculation_runs" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "scenario_id" uuid NOT NULL,
  "run_number" integer NOT NULL,
  "calculation_mode" text NOT NULL,
  "engine_version" text NOT NULL,
  "as_of_date" date NOT NULL DEFAULT CURRENT_DATE,
  "input_snapshot" jsonb NOT NULL,
  "result_snapshot" jsonb NOT NULL,
  "regulatory_rule_version_ids" uuid[] NOT NULL DEFAULT '{}'::uuid[],
  "support_program_version_ids" uuid[] NOT NULL DEFAULT '{}'::uuid[],
  "tax_rule_version_ids" uuid[] NOT NULL DEFAULT '{}'::uuid[],
  "product_version_ids" uuid[] NOT NULL DEFAULT '{}'::uuid[],
  "rate_version_ids" uuid[] NOT NULL DEFAULT '{}'::uuid[],
  "benchmark_observation_ids" uuid[] NOT NULL DEFAULT '{}'::uuid[],
  "status" text NOT NULL DEFAULT 'completed'::text,
  "error" text,
  "duration_ms" integer,
  "created_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "fin_calculation_runs_calculation_mode_check" CHECK ((calculation_mode = ANY (ARRAY['affordability'::text, 'property_payment'::text, 'comparison'::text, 'full'::text]))),
  CONSTRAINT "fin_calculation_runs_status_check" CHECK ((status = ANY (ARRAY['completed'::text, 'failed'::text]))),
  CONSTRAINT "fin_calculation_runs_pkey" PRIMARY KEY (id),
  CONSTRAINT "fin_calculation_runs_scenario_id_run_number_key" UNIQUE (scenario_id, run_number)
);
ALTER TABLE public."fin_calculation_runs" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."fin_cash_flows" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "match_result_id" uuid,
  "run_id" uuid NOT NULL,
  "sequence" integer NOT NULL,
  "flow_date" date NOT NULL,
  "flow_type" text NOT NULL,
  "amount" numeric(16,2) NOT NULL,
  "direction" text NOT NULL,
  "principal_component" numeric(16,2),
  "profit_component" numeric(16,2),
  "outstanding_balance" numeric(16,2),
  "included_in_apr" boolean NOT NULL DEFAULT true,
  "label" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "fin_cash_flows_direction_check" CHECK ((direction = ANY (ARRAY['to_borrower'::text, 'from_borrower'::text]))),
  CONSTRAINT "fin_cash_flows_flow_type_check" CHECK ((flow_type = ANY (ARRAY['disbursement'::text, 'installment'::text, 'fee'::text, 'insurance'::text, 'balloon'::text, 'down_payment'::text, 'tax'::text]))),
  CONSTRAINT "fin_cash_flows_pkey" PRIMARY KEY (id),
  CONSTRAINT "fin_cash_flows_match_result_id_sequence_key" UNIQUE (match_result_id, sequence)
);
ALTER TABLE public."fin_cash_flows" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."fin_data_refresh_runs" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "started_at" timestamp with time zone NOT NULL DEFAULT now(),
  "finished_at" timestamp with time zone,
  "trigger" text NOT NULL,
  "triggered_by_user_id" uuid,
  "status" text NOT NULL DEFAULT 'running'::text,
  "sources_total" integer NOT NULL DEFAULT 0,
  "sources_ok" integer NOT NULL DEFAULT 0,
  "sources_blocked" integer NOT NULL DEFAULT 0,
  "sources_failed" integer NOT NULL DEFAULT 0,
  "versions_created" integer NOT NULL DEFAULT 0,
  "issues_opened" integer NOT NULL DEFAULT 0,
  "error" text,
  "summary" jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT "fin_data_refresh_runs_status_check" CHECK ((status = ANY (ARRAY['running'::text, 'completed'::text, 'failed'::text]))),
  CONSTRAINT "fin_data_refresh_runs_trigger_check" CHECK ((trigger = ANY (ARRAY['manual'::text, 'scheduled'::text, 'backfill'::text]))),
  CONSTRAINT "fin_data_refresh_runs_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."fin_data_refresh_runs" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."fin_data_validation_issues" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "refresh_run_id" uuid,
  "source_id" uuid,
  "entity_type" text NOT NULL,
  "entity_id" uuid,
  "severity" text NOT NULL,
  "issue_type" text NOT NULL,
  "message_en" text NOT NULL,
  "message_ar" text,
  "details" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "status" text NOT NULL DEFAULT 'open'::text,
  "resolved_by_user_id" uuid,
  "resolved_at" timestamp with time zone,
  "resolution_note" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "fin_data_validation_issues_entity_type_check" CHECK ((entity_type = ANY (ARRAY['provider'::text, 'product'::text, 'product_version'::text, 'rate_version'::text, 'regulatory_rule'::text, 'support_program'::text, 'tax_rule'::text, 'benchmark'::text, 'source'::text]))),
  CONSTRAINT "fin_data_validation_issues_severity_check" CHECK ((severity = ANY (ARRAY['info'::text, 'warning'::text, 'error'::text]))),
  CONSTRAINT "fin_data_validation_issues_status_check" CHECK ((status = ANY (ARRAY['open'::text, 'acknowledged'::text, 'resolved'::text, 'wont_fix'::text]))),
  CONSTRAINT "fin_data_validation_issues_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."fin_data_validation_issues" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."fin_income_sources" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "scenario_id" uuid NOT NULL,
  "applicant_id" uuid,
  "income_type" text NOT NULL,
  "label" text,
  "declared_monthly_amount" numeric(14,2),
  "verified_monthly_amount" numeric(14,2),
  "documentation_status" text NOT NULL DEFAULT 'undocumented'::text,
  "frequency" text NOT NULL DEFAULT 'monthly'::text,
  "averaging_period_months" integer,
  "is_fixed" boolean NOT NULL DEFAULT true,
  "eligible_pct" numeric(6,3),
  "qualifying_monthly_amount" numeric(14,2),
  "exclusion_reason" text,
  "notes" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "fin_income_sources_averaging_period_months_check" CHECK (((averaging_period_months IS NULL) OR (averaging_period_months > 0))),
  CONSTRAINT "fin_income_sources_declared_monthly_amount_check" CHECK (((declared_monthly_amount IS NULL) OR (declared_monthly_amount >= (0)::numeric))),
  CONSTRAINT "fin_income_sources_documentation_status_check" CHECK ((documentation_status = ANY (ARRAY['undocumented'::text, 'self_declared'::text, 'payslip'::text, 'bank_statement'::text, 'employer_letter'::text, 'gosi'::text, 'contract'::text, 'other'::text]))),
  CONSTRAINT "fin_income_sources_eligible_pct_check" CHECK (((eligible_pct IS NULL) OR ((eligible_pct >= (0)::numeric) AND (eligible_pct <= (100)::numeric)))),
  CONSTRAINT "fin_income_sources_frequency_check" CHECK ((frequency = ANY (ARRAY['monthly'::text, 'quarterly'::text, 'semi_annual'::text, 'annual'::text, 'irregular'::text]))),
  CONSTRAINT "fin_income_sources_income_type_check" CHECK ((income_type = ANY (ARRAY['basic_salary'::text, 'housing_allowance'::text, 'other_allowance'::text, 'pension'::text, 'commission'::text, 'bonus'::text, 'rental'::text, 'investment'::text, 'business'::text, 'other_recurring'::text, 'government_support'::text]))),
  CONSTRAINT "fin_income_sources_qualifying_monthly_amount_check" CHECK (((qualifying_monthly_amount IS NULL) OR (qualifying_monthly_amount >= (0)::numeric))),
  CONSTRAINT "fin_income_sources_verified_monthly_amount_check" CHECK (((verified_monthly_amount IS NULL) OR (verified_monthly_amount >= (0)::numeric))),
  CONSTRAINT "fin_income_sources_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."fin_income_sources" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."fin_manual_review_queue" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "refresh_run_id" uuid,
  "source_id" uuid,
  "entity_type" text NOT NULL,
  "entity_id" uuid,
  "change_kind" text NOT NULL,
  "proposed" jsonb NOT NULL,
  "previous" jsonb,
  "diff_summary" text,
  "status" text NOT NULL DEFAULT 'pending'::text,
  "decided_by_user_id" uuid,
  "decided_at" timestamp with time zone,
  "decision_note" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "fin_manual_review_queue_change_kind_check" CHECK ((change_kind = ANY (ARRAY['new'::text, 'changed'::text, 'removed'::text, 'expired'::text, 'conflict'::text]))),
  CONSTRAINT "fin_manual_review_queue_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'superseded'::text]))),
  CONSTRAINT "fin_manual_review_queue_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."fin_manual_review_queue" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."fin_obligations" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "scenario_id" uuid NOT NULL,
  "applicant_id" uuid,
  "obligation_type" text NOT NULL,
  "provider_name" text,
  "provider_id" uuid,
  "monthly_payment" numeric(14,2),
  "outstanding_balance" numeric(16,2),
  "original_amount" numeric(16,2),
  "remaining_months" integer,
  "end_date" date,
  "card_limit" numeric(14,2),
  "card_outstanding" numeric(14,2),
  "minimum_payment" numeric(14,2),
  "balloon_payment" numeric(16,2),
  "will_be_settled_before_financing" boolean NOT NULL DEFAULT false,
  "settlement_note" text,
  "verification_status" text NOT NULL DEFAULT 'self_declared'::text,
  "counted_monthly_amount" numeric(14,2),
  "counting_basis" text,
  "notes" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "fin_obl_card_needs_basis" CHECK (((obligation_type <> 'credit_card'::text) OR (card_limit IS NOT NULL) OR (monthly_payment IS NOT NULL) OR (minimum_payment IS NOT NULL))),
  CONSTRAINT "fin_obligations_card_limit_check" CHECK (((card_limit IS NULL) OR (card_limit >= (0)::numeric))),
  CONSTRAINT "fin_obligations_card_outstanding_check" CHECK (((card_outstanding IS NULL) OR (card_outstanding >= (0)::numeric))),
  CONSTRAINT "fin_obligations_monthly_payment_check" CHECK (((monthly_payment IS NULL) OR (monthly_payment >= (0)::numeric))),
  CONSTRAINT "fin_obligations_obligation_type_check" CHECK ((obligation_type = ANY (ARRAY['personal_finance'::text, 'mortgage'::text, 'auto_finance'::text, 'auto_lease'::text, 'credit_card'::text, 'bnpl'::text, 'employer_loan'::text, 'development_fund'::text, 'student_finance'::text, 'guarantee'::text, 'alimony'::text, 'other'::text]))),
  CONSTRAINT "fin_obligations_outstanding_balance_check" CHECK (((outstanding_balance IS NULL) OR (outstanding_balance >= (0)::numeric))),
  CONSTRAINT "fin_obligations_remaining_months_check" CHECK (((remaining_months IS NULL) OR (remaining_months >= 0))),
  CONSTRAINT "fin_obligations_verification_status_check" CHECK ((verification_status = ANY (ARRAY['self_declared'::text, 'statement'::text, 'simah_report'::text, 'creditor_letter'::text, 'other'::text]))),
  CONSTRAINT "fin_obligations_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."fin_obligations" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."fin_preferences" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "scenario_id" uuid NOT NULL,
  "preferred_term_months" integer,
  "min_term_months" integer,
  "max_term_months" integer,
  "rate_preference" text,
  "structure_preference" text,
  "payment_shape" text,
  "max_acceptable_installment" numeric(14,2),
  "priority" text,
  "salary_transfer_preference" text,
  "preferred_provider_ids" uuid[],
  "planned_start_date" date,
  "notes" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "fin_pref_term_order" CHECK (((min_term_months IS NULL) OR (max_term_months IS NULL) OR (max_term_months >= min_term_months))),
  CONSTRAINT "fin_preferences_max_acceptable_installment_check" CHECK (((max_acceptable_installment IS NULL) OR (max_acceptable_installment >= (0)::numeric))),
  CONSTRAINT "fin_preferences_payment_shape_check" CHECK ((payment_shape = ANY (ARRAY['equal'::text, 'step_up'::text, 'balloon'::text]))),
  CONSTRAINT "fin_preferences_preferred_term_months_check" CHECK (((preferred_term_months IS NULL) OR (preferred_term_months > 0))),
  CONSTRAINT "fin_preferences_priority_check" CHECK ((priority = ANY (ARRAY['lowest_monthly'::text, 'lowest_total_cost'::text, 'lowest_upfront'::text, 'shortest_term'::text]))),
  CONSTRAINT "fin_preferences_rate_preference_check" CHECK ((rate_preference = ANY (ARRAY['fixed'::text, 'variable'::text, 'no_preference'::text]))),
  CONSTRAINT "fin_preferences_salary_transfer_preference_check" CHECK ((salary_transfer_preference = ANY (ARRAY['willing'::text, 'unwilling'::text, 'already_transferred'::text, 'no_preference'::text]))),
  CONSTRAINT "fin_preferences_structure_preference_check" CHECK ((structure_preference = ANY (ARRAY['murabaha'::text, 'ijara'::text, 'unsure'::text]))),
  CONSTRAINT "fin_preferences_pkey" PRIMARY KEY (id),
  CONSTRAINT "fin_preferences_scenario_id_key" UNIQUE (scenario_id)
);
ALTER TABLE public."fin_preferences" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."fin_product_document_requirements" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "product_version_id" uuid NOT NULL,
  "document_key" text NOT NULL,
  "label_ar" text,
  "label_en" text NOT NULL,
  "applies_when" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "is_mandatory" boolean NOT NULL DEFAULT true,
  "source_id" uuid NOT NULL,
  "source_url" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "fin_product_document_requirements_pkey" PRIMARY KEY (id),
  CONSTRAINT "fin_product_document_requirem_product_version_id_document_k_key" UNIQUE (product_version_id, document_key)
);
ALTER TABLE public."fin_product_document_requirements" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."fin_product_eligibility_rules" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "product_version_id" uuid NOT NULL,
  "rule_key" text NOT NULL,
  "label_ar" text,
  "label_en" text NOT NULL,
  "operator" text NOT NULL,
  "field_path" text NOT NULL,
  "value_numeric" numeric(16,4),
  "value_numeric_2" numeric(16,4),
  "value_text" text,
  "value_list" text[],
  "value_boolean" boolean,
  "is_hard_requirement" boolean NOT NULL DEFAULT true,
  "failure_message_ar" text,
  "failure_message_en" text,
  "source_id" uuid NOT NULL,
  "source_url" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "fin_product_eligibility_rules_operator_check" CHECK ((operator = ANY (ARRAY['eq'::text, 'neq'::text, 'gte'::text, 'lte'::text, 'gt'::text, 'lt'::text, 'in'::text, 'not_in'::text, 'between'::text, 'exists'::text, 'boolean'::text]))),
  CONSTRAINT "fin_product_eligibility_rules_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."fin_product_eligibility_rules" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."fin_product_fee_rules" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "product_version_id" uuid NOT NULL,
  "fee_type" text NOT NULL,
  "label_ar" text,
  "label_en" text NOT NULL,
  "amount_fixed" numeric(14,2),
  "amount_pct" numeric(7,4),
  "pct_base" text,
  "cap_amount" numeric(14,2),
  "floor_amount" numeric(14,2),
  "is_mandatory" boolean NOT NULL DEFAULT true,
  "include_in_apr" boolean NOT NULL DEFAULT true,
  "payable_upfront" boolean NOT NULL DEFAULT true,
  "notes" text,
  "source_id" uuid NOT NULL,
  "source_url" text NOT NULL,
  "confidence" text NOT NULL DEFAULT 'medium'::text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "fin_fee_has_amount" CHECK (((amount_fixed IS NOT NULL) OR (amount_pct IS NOT NULL))),
  CONSTRAINT "fin_fee_pct_needs_base" CHECK (((amount_pct IS NULL) OR (pct_base IS NOT NULL))),
  CONSTRAINT "fin_product_fee_rules_amount_fixed_check" CHECK (((amount_fixed IS NULL) OR (amount_fixed >= (0)::numeric))),
  CONSTRAINT "fin_product_fee_rules_amount_pct_check" CHECK (((amount_pct IS NULL) OR (amount_pct >= (0)::numeric))),
  CONSTRAINT "fin_product_fee_rules_confidence_check" CHECK ((confidence = ANY (ARRAY['high'::text, 'medium'::text, 'low'::text]))),
  CONSTRAINT "fin_product_fee_rules_fee_type_check" CHECK ((fee_type = ANY (ARRAY['administrative'::text, 'valuation'::text, 'insurance_life'::text, 'insurance_property'::text, 'registration'::text, 'early_settlement'::text, 'other'::text]))),
  CONSTRAINT "fin_product_fee_rules_pct_base_check" CHECK ((pct_base = ANY (ARRAY['finance_amount'::text, 'property_price'::text, 'outstanding_balance'::text, 'annual_premium'::text]))),
  CONSTRAINT "fin_product_fee_rules_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."fin_product_fee_rules" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."fin_product_match_results" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "run_id" uuid NOT NULL,
  "scenario_id" uuid NOT NULL,
  "product_id" uuid NOT NULL,
  "provider_id" uuid NOT NULL,
  "product_version_id" uuid,
  "rate_version_id" uuid,
  "match_status" text NOT NULL,
  "match_reasons" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "exclusion_reasons" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "unknown_criteria" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "estimated_monthly_payment" numeric(14,2),
  "estimated_total_cost" numeric(16,2),
  "estimated_financing_amount" numeric(16,2),
  "required_down_payment" numeric(16,2),
  "required_upfront_cash" numeric(16,2),
  "applied_term_months" integer,
  "applied_rate_pct" numeric(7,4),
  "rate_basis" text,
  "published_apr_pct" numeric(7,4),
  "calculated_apr_pct" numeric(7,4),
  "max_ltv_pct" numeric(7,4),
  "confidence" text NOT NULL,
  "data_age_days" integer,
  "is_stale" boolean NOT NULL DEFAULT false,
  "sort_rank" integer,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "fin_match_payment_needs_basis" CHECK (((estimated_monthly_payment IS NULL) OR ((rate_basis IS NOT NULL) AND (rate_basis <> 'unavailable'::text)))),
  CONSTRAINT "fin_product_match_results_confidence_check" CHECK ((confidence = ANY (ARRAY['high'::text, 'medium'::text, 'low'::text, 'unavailable'::text]))),
  CONSTRAINT "fin_product_match_results_match_status_check" CHECK ((match_status = ANY (ARRAY['indicative_match'::text, 'potentially_suitable'::text, 'requires_bank_review'::text, 'insufficient_information'::text, 'product_data_unavailable'::text, 'product_data_stale'::text, 'appears_outside_published_criteria'::text]))),
  CONSTRAINT "fin_product_match_results_rate_basis_check" CHECK ((rate_basis = ANY (ARRAY['contractual'::text, 'range_midpoint'::text, 'starting_from'::text, 'example'::text, 'unavailable'::text]))),
  CONSTRAINT "fin_product_match_results_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."fin_product_match_results" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."fin_product_property_rules" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "product_version_id" uuid NOT NULL,
  "rule_key" text NOT NULL,
  "label_en" text NOT NULL,
  "label_ar" text,
  "property_types" text[],
  "property_status" text[],
  "min_property_value" numeric(16,2),
  "max_property_value" numeric(16,2),
  "max_property_age_years" integer,
  "requires_project_approval" boolean,
  "allowed_cities" text[],
  "notes" text,
  "source_id" uuid NOT NULL,
  "source_url" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "fin_product_property_rules_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."fin_product_property_rules" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."fin_product_rate_versions" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "product_id" uuid NOT NULL,
  "product_version_id" uuid,
  "version_number" integer NOT NULL,
  "effective_from" date NOT NULL,
  "effective_to" date,
  "is_active" boolean NOT NULL DEFAULT true,
  "rate_type" text NOT NULL,
  "rate_disclosure_type" text NOT NULL,
  "contractual_rate_pct" numeric(7,4),
  "contractual_rate_min_pct" numeric(7,4),
  "contractual_rate_max_pct" numeric(7,4),
  "published_apr_pct" numeric(7,4),
  "published_apr_min_pct" numeric(7,4),
  "published_apr_max_pct" numeric(7,4),
  "benchmark_id" uuid,
  "benchmark_name" text,
  "margin_pct" numeric(7,4),
  "benchmark_reset_months" integer,
  "example_amount" numeric(16,2),
  "example_term_months" integer,
  "example_property_price" numeric(16,2),
  "example_ltv_pct" numeric(6,3),
  "example_salary" numeric(14,2),
  "example_segment" text,
  "example_monthly_payment" numeric(16,2),
  "example_total_repayment" numeric(16,2),
  "example_down_payment" numeric(16,2),
  "included_fees" text[],
  "excluded_fees" text[],
  "rate_assumptions" text,
  "applicability_notes" text,
  "campaign_start_date" date,
  "campaign_end_date" date,
  "source_id" uuid NOT NULL,
  "source_url" text NOT NULL,
  "source_title" text,
  "source_date" date,
  "published_at" timestamp with time zone,
  "collected_at" timestamp with time zone NOT NULL DEFAULT now(),
  "verified_at" timestamp with time zone,
  "expires_at" timestamp with time zone,
  "extraction_method" text NOT NULL DEFAULT 'manual_review'::text,
  "confidence" text NOT NULL DEFAULT 'medium'::text,
  "content_hash" text,
  "reviewed_by_user_id" uuid,
  "reviewed_at" timestamp with time zone,
  "override_reason" text,
  "original_extracted" jsonb,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "created_by_user_id" uuid,
  CONSTRAINT "fin_product_rate_versions_benchmark_reset_months_check" CHECK (((benchmark_reset_months IS NULL) OR (benchmark_reset_months > 0))),
  CONSTRAINT "fin_product_rate_versions_confidence_check" CHECK ((confidence = ANY (ARRAY['high'::text, 'medium'::text, 'low'::text]))),
  CONSTRAINT "fin_product_rate_versions_contractual_rate_pct_check" CHECK (((contractual_rate_pct IS NULL) OR ((contractual_rate_pct >= (0)::numeric) AND (contractual_rate_pct <= (100)::numeric)))),
  CONSTRAINT "fin_product_rate_versions_extraction_method_check" CHECK ((extraction_method = ANY (ARRAY['automated_parse'::text, 'manual_review'::text, 'manual_entry'::text, 'provider_feed'::text]))),
  CONSTRAINT "fin_product_rate_versions_published_apr_pct_check" CHECK (((published_apr_pct IS NULL) OR ((published_apr_pct >= (0)::numeric) AND (published_apr_pct <= (100)::numeric)))),
  CONSTRAINT "fin_product_rate_versions_rate_disclosure_type_check" CHECK ((rate_disclosure_type = ANY (ARRAY['exact_rate'::text, 'starting_from'::text, 'published_range'::text, 'representative_example'::text, 'promotional'::text, 'quotation_required'::text]))),
  CONSTRAINT "fin_product_rate_versions_rate_type_check" CHECK ((rate_type = ANY (ARRAY['fixed'::text, 'variable'::text, 'mixed'::text, 'unknown'::text]))),
  CONSTRAINT "fin_rv_exact_needs_rate" CHECK (((rate_disclosure_type <> 'exact_rate'::text) OR (contractual_rate_pct IS NOT NULL))),
  CONSTRAINT "fin_rv_period_valid" CHECK (((effective_to IS NULL) OR (effective_to > effective_from))),
  CONSTRAINT "fin_rv_range_needs_bounds" CHECK (((rate_disclosure_type <> 'published_range'::text) OR ((contractual_rate_min_pct IS NOT NULL) AND (contractual_rate_max_pct IS NOT NULL)) OR ((published_apr_min_pct IS NOT NULL) AND (published_apr_max_pct IS NOT NULL)))),
  CONSTRAINT "fin_rv_range_order" CHECK ((((contractual_rate_min_pct IS NULL) OR (contractual_rate_max_pct IS NULL) OR (contractual_rate_max_pct >= contractual_rate_min_pct)) AND ((published_apr_min_pct IS NULL) OR (published_apr_max_pct IS NULL) OR (published_apr_max_pct >= published_apr_min_pct)))),
  CONSTRAINT "fin_rv_variable_needs_benchmark" CHECK (((rate_type <> 'variable'::text) OR (benchmark_name IS NOT NULL) OR (benchmark_id IS NOT NULL))),
  CONSTRAINT "fin_product_rate_versions_pkey" PRIMARY KEY (id),
  CONSTRAINT "fin_product_rate_versions_product_id_version_number_key" UNIQUE (product_id, version_number)
);
ALTER TABLE public."fin_product_rate_versions" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."fin_product_versions" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "product_id" uuid NOT NULL,
  "version_number" integer NOT NULL,
  "effective_from" date NOT NULL,
  "effective_to" date,
  "is_active" boolean NOT NULL DEFAULT true,
  "applies_to_saudi" boolean,
  "applies_to_resident" boolean,
  "applies_to_first_home" boolean,
  "applies_to_additional_home" boolean,
  "supported_financing" boolean,
  "unsupported_financing" boolean,
  "property_types" text[],
  "property_status" text[],
  "employment_types" text[],
  "employer_sectors" text[],
  "requires_approved_employer" boolean,
  "requires_salary_transfer" boolean,
  "min_salary" numeric(14,2),
  "min_salary_no_transfer" numeric(14,2),
  "min_employment_months" integer,
  "min_age_years" integer,
  "max_age_at_application" integer,
  "max_age_at_maturity" integer,
  "retiree_eligible" boolean,
  "min_amount" numeric(16,2),
  "max_amount" numeric(16,2),
  "min_term_months" integer,
  "max_term_months" integer,
  "min_down_payment_pct" numeric(6,3),
  "max_ltv_pct" numeric(6,3),
  "max_salary_multiple" numeric(8,2),
  "grace_period_months" integer,
  "calculation_method" text NOT NULL DEFAULT 'unknown'::text,
  "supports_balloon" boolean,
  "supports_step_up" boolean,
  "early_settlement_terms" text,
  "insurance_required" boolean,
  "insurance_notes" text,
  "required_documents" text[],
  "application_channels" text[],
  "conditions_notes" text,
  "source_id" uuid NOT NULL,
  "source_url" text NOT NULL,
  "source_title" text,
  "source_date" date,
  "published_at" timestamp with time zone,
  "collected_at" timestamp with time zone NOT NULL DEFAULT now(),
  "verified_at" timestamp with time zone,
  "expires_at" timestamp with time zone,
  "extraction_method" text NOT NULL DEFAULT 'manual_review'::text,
  "confidence" text NOT NULL DEFAULT 'medium'::text,
  "content_hash" text,
  "reviewed_by_user_id" uuid,
  "reviewed_at" timestamp with time zone,
  "override_reason" text,
  "overridden_from_version_id" uuid,
  "original_extracted" jsonb,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "created_by_user_id" uuid,
  CONSTRAINT "fin_product_versions_calculation_method_check" CHECK ((calculation_method = ANY (ARRAY['fixed_amortizing'::text, 'flat_profit'::text, 'ijara_rental'::text, 'variable_benchmark_margin'::text, 'step_up'::text, 'balloon'::text, 'staged_construction'::text, 'off_plan_staged'::text, 'manual_quotation'::text, 'unknown'::text]))),
  CONSTRAINT "fin_product_versions_confidence_check" CHECK ((confidence = ANY (ARRAY['high'::text, 'medium'::text, 'low'::text]))),
  CONSTRAINT "fin_product_versions_extraction_method_check" CHECK ((extraction_method = ANY (ARRAY['automated_parse'::text, 'manual_review'::text, 'manual_entry'::text, 'provider_feed'::text]))),
  CONSTRAINT "fin_product_versions_grace_period_months_check" CHECK (((grace_period_months IS NULL) OR (grace_period_months >= 0))),
  CONSTRAINT "fin_product_versions_max_age_at_application_check" CHECK (((max_age_at_application IS NULL) OR ((max_age_at_application >= 15) AND (max_age_at_application <= 120)))),
  CONSTRAINT "fin_product_versions_max_age_at_maturity_check" CHECK (((max_age_at_maturity IS NULL) OR ((max_age_at_maturity >= 15) AND (max_age_at_maturity <= 120)))),
  CONSTRAINT "fin_product_versions_max_amount_check" CHECK (((max_amount IS NULL) OR (max_amount >= (0)::numeric))),
  CONSTRAINT "fin_product_versions_max_ltv_pct_check" CHECK (((max_ltv_pct IS NULL) OR ((max_ltv_pct > (0)::numeric) AND (max_ltv_pct <= (100)::numeric)))),
  CONSTRAINT "fin_product_versions_max_salary_multiple_check" CHECK (((max_salary_multiple IS NULL) OR (max_salary_multiple > (0)::numeric))),
  CONSTRAINT "fin_product_versions_max_term_months_check" CHECK (((max_term_months IS NULL) OR (max_term_months > 0))),
  CONSTRAINT "fin_product_versions_min_age_years_check" CHECK (((min_age_years IS NULL) OR ((min_age_years >= 15) AND (min_age_years <= 100)))),
  CONSTRAINT "fin_product_versions_min_amount_check" CHECK (((min_amount IS NULL) OR (min_amount >= (0)::numeric))),
  CONSTRAINT "fin_product_versions_min_down_payment_pct_check" CHECK (((min_down_payment_pct IS NULL) OR ((min_down_payment_pct >= (0)::numeric) AND (min_down_payment_pct <= (100)::numeric)))),
  CONSTRAINT "fin_product_versions_min_employment_months_check" CHECK (((min_employment_months IS NULL) OR (min_employment_months >= 0))),
  CONSTRAINT "fin_product_versions_min_salary_check" CHECK (((min_salary IS NULL) OR (min_salary >= (0)::numeric))),
  CONSTRAINT "fin_product_versions_min_salary_no_transfer_check" CHECK (((min_salary_no_transfer IS NULL) OR (min_salary_no_transfer >= (0)::numeric))),
  CONSTRAINT "fin_product_versions_min_term_months_check" CHECK (((min_term_months IS NULL) OR (min_term_months > 0))),
  CONSTRAINT "fin_pv_age_order" CHECK (((min_age_years IS NULL) OR (max_age_at_application IS NULL) OR (max_age_at_application >= min_age_years))),
  CONSTRAINT "fin_pv_amount_order" CHECK (((min_amount IS NULL) OR (max_amount IS NULL) OR (max_amount >= min_amount))),
  CONSTRAINT "fin_pv_ltv_dp_agree" CHECK (((max_ltv_pct IS NULL) OR (min_down_payment_pct IS NULL) OR (abs((((100)::numeric - max_ltv_pct) - min_down_payment_pct)) <= 0.001))),
  CONSTRAINT "fin_pv_period_valid" CHECK (((effective_to IS NULL) OR (effective_to > effective_from))),
  CONSTRAINT "fin_pv_term_order" CHECK (((min_term_months IS NULL) OR (max_term_months IS NULL) OR (max_term_months >= min_term_months))),
  CONSTRAINT "fin_product_versions_pkey" PRIMARY KEY (id),
  CONSTRAINT "fin_product_versions_product_id_version_number_key" UNIQUE (product_id, version_number)
);
ALTER TABLE public."fin_product_versions" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."fin_products" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "provider_id" uuid NOT NULL,
  "product_key" text NOT NULL,
  "name_ar" text NOT NULL,
  "name_en" text NOT NULL,
  "category" text NOT NULL,
  "structure" text,
  "official_url" text,
  "application_url" text,
  "is_active" boolean NOT NULL DEFAULT true,
  "retired_at" timestamp with time zone,
  "retired_reason" text,
  "deleted_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "fin_products_category_check" CHECK ((category = ANY (ARRAY['residential_purchase'::text, 'off_plan'::text, 'self_build'::text, 'land_and_construction'::text, 'land_purchase'::text, 'refinance'::text, 'equity_release'::text, 'buy_to_let'::text, 'other'::text]))),
  CONSTRAINT "fin_products_structure_check" CHECK ((structure = ANY (ARRAY['murabaha'::text, 'ijara'::text, 'diminishing_musharaka'::text, 'tawarruq'::text, 'istisna'::text, 'other'::text]))),
  CONSTRAINT "fin_products_pkey" PRIMARY KEY (id),
  CONSTRAINT "fin_products_provider_id_product_key_key" UNIQUE (provider_id, product_key)
);
ALTER TABLE public."fin_products" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."fin_project_provider_approvals" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "provider_id" uuid NOT NULL,
  "project_record_id" uuid NOT NULL,
  "approval_status" text NOT NULL,
  "approved_at" date,
  "expires_at" date,
  "evidence_file_id" uuid,
  "evidence_note" text,
  "recorded_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "fin_project_provider_approvals_approval_status_check" CHECK ((approval_status = ANY (ARRAY['approved'::text, 'not_approved'::text, 'pending'::text, 'unknown'::text]))),
  CONSTRAINT "fin_project_provider_approvals_pkey" PRIMARY KEY (id),
  CONSTRAINT "fin_project_provider_approval_provider_id_project_record_id_key" UNIQUE (provider_id, project_record_id)
);
ALTER TABLE public."fin_project_provider_approvals" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."fin_property_scenarios" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "scenario_id" uuid NOT NULL,
  "source_kind" text NOT NULL DEFAULT 'manual'::text,
  "project_record_id" uuid,
  "unit_record_id" uuid,
  "property_price" numeric(16,2),
  "property_type" text,
  "property_status" text,
  "city" text,
  "district" text,
  "developer_name" text,
  "project_name" text,
  "property_age_years" numeric(6,2),
  "expected_handover_date" date,
  "construction_stage" text,
  "is_first_home" boolean,
  "available_cash" numeric(16,2),
  "desired_down_payment" numeric(16,2),
  "expected_valuation" numeric(16,2),
  "additional_expenses" numeric(16,2),
  "notes" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "fin_property_scenarios_available_cash_check" CHECK (((available_cash IS NULL) OR (available_cash >= (0)::numeric))),
  CONSTRAINT "fin_property_scenarios_desired_down_payment_check" CHECK (((desired_down_payment IS NULL) OR (desired_down_payment >= (0)::numeric))),
  CONSTRAINT "fin_property_scenarios_property_price_check" CHECK (((property_price IS NULL) OR (property_price >= (0)::numeric))),
  CONSTRAINT "fin_property_scenarios_property_status_check" CHECK ((property_status = ANY (ARRAY['completed'::text, 'off_plan'::text, 'self_build'::text, 'land_and_construction'::text, 'refinance'::text]))),
  CONSTRAINT "fin_property_scenarios_property_type_check" CHECK ((property_type = ANY (ARRAY['apartment'::text, 'villa'::text, 'townhouse'::text, 'duplex'::text, 'land'::text, 'floor'::text, 'studio'::text, 'annex'::text, 'other'::text]))),
  CONSTRAINT "fin_property_scenarios_source_kind_check" CHECK ((source_kind = ANY (ARRAY['manual'::text, 'project'::text, 'unit'::text, 'market_listing'::text]))),
  CONSTRAINT "fin_property_scenarios_pkey" PRIMARY KEY (id),
  CONSTRAINT "fin_property_scenarios_scenario_id_key" UNIQUE (scenario_id)
);
ALTER TABLE public."fin_property_scenarios" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."fin_providers" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "provider_key" text NOT NULL,
  "name_ar" text NOT NULL,
  "name_en" text NOT NULL,
  "short_name_en" text,
  "provider_type" text NOT NULL,
  "sama_license_number" text,
  "sama_license_date" date,
  "website_url" text,
  "logo_url" text,
  "is_active" boolean NOT NULL DEFAULT true,
  "license_verified" boolean NOT NULL DEFAULT false,
  "license_source_id" uuid,
  "notes" text,
  "deleted_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "fin_providers_provider_type_check" CHECK ((provider_type = ANY (ARRAY['bank'::text, 'foreign_bank'::text, 'real_estate_finance_company'::text, 'finance_company'::text, 'government_fund'::text]))),
  CONSTRAINT "fin_providers_pkey" PRIMARY KEY (id),
  CONSTRAINT "fin_providers_provider_key_key" UNIQUE (provider_key)
);
ALTER TABLE public."fin_providers" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."fin_regulatory_rule_versions" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "rule_id" uuid NOT NULL,
  "version_number" integer NOT NULL,
  "effective_from" date NOT NULL,
  "effective_to" date,
  "is_active" boolean NOT NULL DEFAULT true,
  "payload" jsonb NOT NULL,
  "citation_text" text,
  "citation_ref" text,
  "supersedes_version_id" uuid,
  "source_id" uuid NOT NULL,
  "source_url" text NOT NULL,
  "source_title" text,
  "source_date" date,
  "published_at" timestamp with time zone,
  "collected_at" timestamp with time zone NOT NULL DEFAULT now(),
  "verified_at" timestamp with time zone,
  "expires_at" timestamp with time zone,
  "extraction_method" text NOT NULL DEFAULT 'manual_review'::text,
  "confidence" text NOT NULL DEFAULT 'high'::text,
  "content_hash" text,
  "reviewed_by_user_id" uuid,
  "reviewed_at" timestamp with time zone,
  "override_reason" text,
  "original_extracted" jsonb,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "created_by_user_id" uuid,
  CONSTRAINT "fin_regulatory_rule_versions_confidence_check" CHECK ((confidence = ANY (ARRAY['high'::text, 'medium'::text, 'low'::text]))),
  CONSTRAINT "fin_regulatory_rule_versions_extraction_method_check" CHECK ((extraction_method = ANY (ARRAY['automated_parse'::text, 'manual_review'::text, 'manual_entry'::text, 'provider_feed'::text]))),
  CONSTRAINT "fin_rrv_period_valid" CHECK (((effective_to IS NULL) OR (effective_to > effective_from))),
  CONSTRAINT "fin_regulatory_rule_versions_pkey" PRIMARY KEY (id),
  CONSTRAINT "fin_regulatory_rule_versions_rule_id_version_number_key" UNIQUE (rule_id, version_number)
);
ALTER TABLE public."fin_regulatory_rule_versions" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."fin_regulatory_rules" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "rule_key" text NOT NULL,
  "authority" text NOT NULL,
  "category" text NOT NULL,
  "label_ar" text NOT NULL,
  "label_en" text NOT NULL,
  "description_ar" text,
  "description_en" text,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "fin_regulatory_rules_authority_check" CHECK ((authority = ANY (ARRAY['SAMA'::text, 'ZATCA'::text, 'MOMRAH'::text, 'REDF'::text, 'other'::text]))),
  CONSTRAINT "fin_regulatory_rules_category_check" CHECK ((category = ANY (ARRAY['responsible_lending'::text, 'qualifying_income'::text, 'debt_burden'::text, 'salary_deduction'::text, 'ltv'::text, 'down_payment'::text, 'apr_methodology'::text, 'fees'::text, 'early_settlement'::text, 'variable_rate_disclosure'::text, 'insurance'::text, 'tax'::text, 'support_program'::text, 'term_limits'::text]))),
  CONSTRAINT "fin_regulatory_rules_pkey" PRIMARY KEY (id),
  CONSTRAINT "fin_regulatory_rules_rule_key_key" UNIQUE (rule_key)
);
ALTER TABLE public."fin_regulatory_rules" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."fin_scenario_applicants" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "scenario_id" uuid NOT NULL,
  "applicant_role" text NOT NULL,
  "display_name" text,
  "nationality_type" text,
  "date_of_birth" date,
  "gender" text,
  "marital_status" text,
  "dependants_count" integer,
  "city_of_residence" text,
  "employment_type" text,
  "employer_sector" text,
  "employer_name" text,
  "employer_classification" text,
  "job_title" text,
  "employment_start_date" date,
  "service_months" integer,
  "military_rank" text,
  "retirement_date" date,
  "expected_retirement_age" integer,
  "salary_transfer_bank_provider_id" uuid,
  "salary_transfer_bank_name" text,
  "willing_to_transfer_salary" boolean,
  "preferred_provider_ids" uuid[],
  "has_declared_credit_issues" boolean,
  "credit_issues_note" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "fin_scenario_applicants_applicant_role_check" CHECK ((applicant_role = ANY (ARRAY['primary'::text, 'co_borrower'::text]))),
  CONSTRAINT "fin_scenario_applicants_dependants_count_check" CHECK (((dependants_count IS NULL) OR (dependants_count >= 0))),
  CONSTRAINT "fin_scenario_applicants_employer_sector_check" CHECK ((employer_sector = ANY (ARRAY['government'::text, 'semi_government'::text, 'military'::text, 'private'::text, 'other'::text]))),
  CONSTRAINT "fin_scenario_applicants_employment_type_check" CHECK ((employment_type = ANY (ARRAY['employee'::text, 'retiree'::text, 'military'::text, 'self_employed'::text, 'business_owner'::text, 'other'::text]))),
  CONSTRAINT "fin_scenario_applicants_expected_retirement_age_check" CHECK (((expected_retirement_age IS NULL) OR ((expected_retirement_age >= 40) AND (expected_retirement_age <= 100)))),
  CONSTRAINT "fin_scenario_applicants_gender_check" CHECK ((gender = ANY (ARRAY['male'::text, 'female'::text]))),
  CONSTRAINT "fin_scenario_applicants_marital_status_check" CHECK ((marital_status = ANY (ARRAY['single'::text, 'married'::text, 'divorced'::text, 'widowed'::text]))),
  CONSTRAINT "fin_scenario_applicants_nationality_type_check" CHECK ((nationality_type = ANY (ARRAY['saudi'::text, 'resident'::text]))),
  CONSTRAINT "fin_scenario_applicants_service_months_check" CHECK (((service_months IS NULL) OR (service_months >= 0))),
  CONSTRAINT "fin_scenario_applicants_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."fin_scenario_applicants" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."fin_scenario_notes" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "scenario_id" uuid NOT NULL,
  "body" text NOT NULL,
  "is_internal" boolean NOT NULL DEFAULT true,
  "author_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "fin_scenario_notes_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."fin_scenario_notes" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."fin_scenario_support" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "scenario_id" uuid NOT NULL,
  "is_first_home" boolean,
  "sakani_eligible" boolean,
  "redf_eligible" boolean,
  "support_program_id" uuid,
  "monthly_support_amount" numeric(14,2),
  "support_duration_months" integer,
  "support_cap_amount" numeric(16,2),
  "support_status" text NOT NULL DEFAULT 'self_declared'::text,
  "previously_used_first_home_benefit" boolean,
  "previously_used_first_home_tax_support" boolean,
  "financing_kind" text,
  "certificate_reference" text,
  "notes" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "fin_scenario_support_financing_kind_check" CHECK ((financing_kind = ANY (ARRAY['supported'::text, 'unsupported'::text, 'unknown'::text]))),
  CONSTRAINT "fin_scenario_support_support_status_check" CHECK ((support_status = ANY (ARRAY['self_declared'::text, 'confirmed'::text, 'not_eligible'::text, 'unknown'::text]))),
  CONSTRAINT "fin_scenario_support_pkey" PRIMARY KEY (id),
  CONSTRAINT "fin_scenario_support_scenario_id_key" UNIQUE (scenario_id)
);
ALTER TABLE public."fin_scenario_support" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."fin_scenarios" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "scenario_number" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  "title" text,
  "client_record_id" uuid,
  "client_model_id" uuid,
  "project_record_id" uuid,
  "unit_record_id" uuid,
  "offer_record_id" uuid,
  "reservation_record_id" uuid,
  "financing_case_record_id" uuid,
  "status" text NOT NULL DEFAULT 'draft'::text,
  "is_preferred" boolean NOT NULL DEFAULT false,
  "duplicated_from_scenario_id" uuid,
  "owner_user_id" uuid,
  "assigned_specialist_user_id" uuid,
  "created_by_user_id" uuid,
  "consent_to_share_with_provider" boolean NOT NULL DEFAULT false,
  "consent_recorded_at" timestamp with time zone,
  "consent_recorded_by_user_id" uuid,
  "consent_note" text,
  "wizard_step" text,
  "wizard_state" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "notes" text,
  "deleted_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "fin_scenarios_status_check" CHECK ((status = ANY (ARRAY['draft'::text, 'calculated'::text, 'shared'::text, 'converted'::text, 'archived'::text]))),
  CONSTRAINT "fin_scenarios_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."fin_scenarios" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."fin_source_records" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "source_id" uuid NOT NULL,
  "refresh_run_id" uuid,
  "fetched_at" timestamp with time zone NOT NULL DEFAULT now(),
  "status" text NOT NULL,
  "http_status" integer,
  "blocked_reason" text,
  "final_url" text,
  "content_hash" text,
  "content_chars" integer,
  "duration_ms" integer,
  "error" text,
  "excerpt" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "fin_source_records_status_check" CHECK ((status = ANY (ARRAY['ok'::text, 'fetch_blocked'::text, 'fetch_failed'::text, 'parse_failed'::text, 'skipped'::text]))),
  CONSTRAINT "fin_source_records_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."fin_source_records" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."fin_source_snapshots" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "source_id" uuid NOT NULL,
  "content_hash" text NOT NULL,
  "captured_at" timestamp with time zone NOT NULL DEFAULT now(),
  "content_text" text NOT NULL,
  "content_links" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "content_tables" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "fin_source_snapshots_pkey" PRIMARY KEY (id),
  CONSTRAINT "fin_source_snapshots_source_id_content_hash_key" UNIQUE (source_id, content_hash)
);
ALTER TABLE public."fin_source_snapshots" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."fin_sources" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "source_key" text NOT NULL,
  "kind" text NOT NULL,
  "authority_rank" smallint NOT NULL,
  "publisher" text NOT NULL,
  "title_ar" text,
  "title_en" text NOT NULL,
  "url" text NOT NULL,
  "is_official" boolean NOT NULL DEFAULT true,
  "freshness_days" integer NOT NULL DEFAULT 90,
  "is_active" boolean NOT NULL DEFAULT true,
  "notes" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "fin_sources_authority_rank_check" CHECK (((authority_rank >= 1) AND (authority_rank <= 9))),
  CONSTRAINT "fin_sources_freshness_days_check" CHECK ((freshness_days > 0)),
  CONSTRAINT "fin_sources_kind_check" CHECK ((kind = ANY (ARRAY['regulator'::text, 'tax_authority'::text, 'government_program'::text, 'benchmark'::text, 'provider'::text]))),
  CONSTRAINT "fin_sources_official_only" CHECK ((is_official = true)),
  CONSTRAINT "fin_sources_pkey" PRIMARY KEY (id),
  CONSTRAINT "fin_sources_source_key_key" UNIQUE (source_key)
);
ALTER TABLE public."fin_sources" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."fin_support_program_versions" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "program_id" uuid NOT NULL,
  "version_number" integer NOT NULL,
  "effective_from" date NOT NULL,
  "effective_to" date,
  "is_active" boolean NOT NULL DEFAULT true,
  "monthly_support_amount" numeric(14,2),
  "support_duration_months" integer,
  "support_cap_amount" numeric(16,2),
  "subsidised_principal_cap" numeric(16,2),
  "down_payment_grant_amount" numeric(16,2),
  "max_property_value" numeric(16,2),
  "eligibility_notes_ar" text,
  "eligibility_notes_en" text,
  "payload" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "figures_verified" boolean NOT NULL DEFAULT false,
  "source_id" uuid NOT NULL,
  "source_url" text NOT NULL,
  "source_title" text,
  "source_date" date,
  "collected_at" timestamp with time zone NOT NULL DEFAULT now(),
  "verified_at" timestamp with time zone,
  "expires_at" timestamp with time zone,
  "extraction_method" text NOT NULL DEFAULT 'manual_review'::text,
  "confidence" text NOT NULL DEFAULT 'medium'::text,
  "reviewed_by_user_id" uuid,
  "reviewed_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "content_hash" text,
  CONSTRAINT "fin_spv_period_valid" CHECK (((effective_to IS NULL) OR (effective_to > effective_from))),
  CONSTRAINT "fin_support_program_versions_confidence_check" CHECK ((confidence = ANY (ARRAY['high'::text, 'medium'::text, 'low'::text]))),
  CONSTRAINT "fin_support_program_versions_extraction_method_check" CHECK ((extraction_method = ANY (ARRAY['automated_parse'::text, 'manual_review'::text, 'manual_entry'::text, 'provider_feed'::text]))),
  CONSTRAINT "fin_support_program_versions_pkey" PRIMARY KEY (id),
  CONSTRAINT "fin_support_program_versions_program_id_version_number_key" UNIQUE (program_id, version_number)
);
ALTER TABLE public."fin_support_program_versions" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."fin_support_programs" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "program_key" text NOT NULL,
  "authority" text NOT NULL,
  "name_ar" text NOT NULL,
  "name_en" text NOT NULL,
  "program_type" text NOT NULL,
  "official_url" text,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "fin_support_programs_authority_check" CHECK ((authority = ANY (ARRAY['REDF'::text, 'MOMRAH'::text, 'Sakani'::text, 'other'::text]))),
  CONSTRAINT "fin_support_programs_program_type_check" CHECK ((program_type = ANY (ARRAY['subsidised_mortgage'::text, 'down_payment_grant'::text, 'profit_subsidy'::text, 'self_build_support'::text, 'rental_support'::text, 'other'::text]))),
  CONSTRAINT "fin_support_programs_pkey" PRIMARY KEY (id),
  CONSTRAINT "fin_support_programs_program_key_key" UNIQUE (program_key)
);
ALTER TABLE public."fin_support_programs" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."fin_tax_rule_versions" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "tax_rule_id" uuid NOT NULL,
  "version_number" integer NOT NULL,
  "effective_from" date NOT NULL,
  "effective_to" date,
  "is_active" boolean NOT NULL DEFAULT true,
  "rate_pct" numeric(7,4) NOT NULL,
  "base" text NOT NULL DEFAULT 'transaction_value'::text,
  "payer" text,
  "first_home_relief_cap" numeric(16,2),
  "first_home_relief_notes_ar" text,
  "first_home_relief_notes_en" text,
  "payload" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "citation_text" text,
  "citation_ref" text,
  "source_id" uuid NOT NULL,
  "source_url" text NOT NULL,
  "source_date" date,
  "collected_at" timestamp with time zone NOT NULL DEFAULT now(),
  "verified_at" timestamp with time zone,
  "confidence" text NOT NULL DEFAULT 'high'::text,
  "reviewed_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "content_hash" text,
  CONSTRAINT "fin_tax_rule_versions_base_check" CHECK ((base = ANY (ARRAY['transaction_value'::text, 'fair_market_value'::text, 'higher_of_both'::text]))),
  CONSTRAINT "fin_tax_rule_versions_confidence_check" CHECK ((confidence = ANY (ARRAY['high'::text, 'medium'::text, 'low'::text]))),
  CONSTRAINT "fin_tax_rule_versions_payer_check" CHECK ((payer = ANY (ARRAY['seller'::text, 'buyer'::text, 'either'::text]))),
  CONSTRAINT "fin_tax_rule_versions_rate_pct_check" CHECK (((rate_pct >= (0)::numeric) AND (rate_pct <= (100)::numeric))),
  CONSTRAINT "fin_tv_period_valid" CHECK (((effective_to IS NULL) OR (effective_to > effective_from))),
  CONSTRAINT "fin_tax_rule_versions_pkey" PRIMARY KEY (id),
  CONSTRAINT "fin_tax_rule_versions_tax_rule_id_version_number_key" UNIQUE (tax_rule_id, version_number)
);
ALTER TABLE public."fin_tax_rule_versions" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."fin_tax_rules" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "tax_key" text NOT NULL,
  "authority" text NOT NULL DEFAULT 'ZATCA'::text,
  "name_ar" text NOT NULL,
  "name_en" text NOT NULL,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "fin_tax_rules_pkey" PRIMARY KEY (id),
  CONSTRAINT "fin_tax_rules_tax_key_key" UNIQUE (tax_key)
);
ALTER TABLE public."fin_tax_rules" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."financing_banks" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "slug" text NOT NULL,
  "name_ar" text NOT NULL,
  "name_en" text NOT NULL,
  "rates" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "sort_order" integer NOT NULL DEFAULT 100,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "financing_banks_pkey" PRIMARY KEY (id),
  CONSTRAINT "financing_banks_slug_key" UNIQUE (slug)
);
ALTER TABLE public."financing_banks" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."financing_products" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "provider_key" text NOT NULL,
  "provider_name_ar" text NOT NULL,
  "provider_name_en" text NOT NULL,
  "provider_type" text NOT NULL DEFAULT 'bank'::text,
  "product_key" text NOT NULL,
  "name_ar" text NOT NULL,
  "name_en" text NOT NULL,
  "is_active" boolean NOT NULL DEFAULT true,
  "supported_financing" text,
  "property_types" text[],
  "nationality" text[],
  "employment_sectors" text[],
  "employment_types" text[],
  "min_salary" numeric(14,2),
  "min_salary_no_transfer" numeric(14,2),
  "min_age" integer,
  "max_age_at_maturity" integer,
  "requires_salary_transfer" boolean,
  "first_home_applicable" boolean,
  "additional_home_applicable" boolean,
  "min_down_payment_pct" numeric(6,3),
  "max_ltv_pct" numeric(6,3),
  "max_term_months" integer,
  "max_amount" numeric(16,2),
  "criteria" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "official_url" text,
  "last_verified_at" date,
  "notes" text,
  "confidence" text NOT NULL DEFAULT 'medium'::text,
  "retired_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "financing_products_confidence_check" CHECK ((confidence = ANY (ARRAY['high'::text, 'medium'::text, 'low'::text]))),
  CONSTRAINT "financing_products_max_ltv_pct_check" CHECK (((max_ltv_pct IS NULL) OR ((max_ltv_pct >= (0)::numeric) AND (max_ltv_pct <= (100)::numeric)))),
  CONSTRAINT "financing_products_max_term_months_check" CHECK (((max_term_months IS NULL) OR (max_term_months > 0))),
  CONSTRAINT "financing_products_min_down_payment_pct_check" CHECK (((min_down_payment_pct IS NULL) OR ((min_down_payment_pct >= (0)::numeric) AND (min_down_payment_pct <= (100)::numeric)))),
  CONSTRAINT "financing_products_min_salary_check" CHECK (((min_salary IS NULL) OR (min_salary >= (0)::numeric))),
  CONSTRAINT "financing_products_provider_type_check" CHECK ((provider_type = ANY (ARRAY['bank'::text, 'real_estate_finance_company'::text]))),
  CONSTRAINT "financing_products_supported_financing_check" CHECK ((supported_financing = ANY (ARRAY['supported'::text, 'unsupported'::text, 'both'::text]))),
  CONSTRAINT "financing_products_pkey" PRIMARY KEY (id),
  CONSTRAINT "financing_products_provider_key_product_key_key" UNIQUE (provider_key, product_key)
);
ALTER TABLE public."financing_products" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."financing_rates" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "product_id" uuid NOT NULL,
  "disclosure_type" text NOT NULL,
  "rate_type" text NOT NULL DEFAULT 'fixed'::text,
  "contractual_rate_pct" numeric(7,4),
  "published_apr_pct" numeric(7,4),
  "starting_apr_pct" numeric(7,4),
  "example" jsonb,
  "effective_from" date NOT NULL DEFAULT CURRENT_DATE,
  "expires_at" date,
  "source_url" text NOT NULL,
  "last_verified_at" date NOT NULL DEFAULT CURRENT_DATE,
  "confidence" text NOT NULL DEFAULT 'medium'::text,
  "notes" text,
  "is_active" boolean NOT NULL DEFAULT true,
  "marked_stale" boolean NOT NULL DEFAULT false,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "created_by_user_id" uuid,
  CONSTRAINT "financing_rates_confidence_check" CHECK ((confidence = ANY (ARRAY['high'::text, 'medium'::text, 'low'::text]))),
  CONSTRAINT "financing_rates_contractual_rate_pct_check" CHECK (((contractual_rate_pct IS NULL) OR ((contractual_rate_pct >= (0)::numeric) AND (contractual_rate_pct <= (100)::numeric)))),
  CONSTRAINT "financing_rates_disclosure_type_check" CHECK ((disclosure_type = ANY (ARRAY['exact_rate'::text, 'starting_from'::text, 'representative_example'::text, 'quotation_required'::text]))),
  CONSTRAINT "financing_rates_exact_needs_rate" CHECK (((disclosure_type <> 'exact_rate'::text) OR (contractual_rate_pct IS NOT NULL))),
  CONSTRAINT "financing_rates_published_apr_pct_check" CHECK (((published_apr_pct IS NULL) OR ((published_apr_pct >= (0)::numeric) AND (published_apr_pct <= (100)::numeric)))),
  CONSTRAINT "financing_rates_rate_type_check" CHECK ((rate_type = ANY (ARRAY['fixed'::text, 'variable'::text]))),
  CONSTRAINT "financing_rates_starting_apr_pct_check" CHECK (((starting_apr_pct IS NULL) OR ((starting_apr_pct >= (0)::numeric) AND (starting_apr_pct <= (100)::numeric)))),
  CONSTRAINT "financing_rates_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."financing_rates" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."financing_rules" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "rule_key" text NOT NULL,
  "label_ar" text NOT NULL,
  "label_en" text NOT NULL,
  "payload" jsonb NOT NULL,
  "source_url" text NOT NULL,
  "citation" text,
  "effective_from" date NOT NULL,
  "last_verified_at" date NOT NULL DEFAULT CURRENT_DATE,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "financing_rules_pkey" PRIMARY KEY (id),
  CONSTRAINT "financing_rules_rule_key_key" UNIQUE (rule_key)
);
ALTER TABLE public."financing_rules" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."financing_scenarios" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "scenario_number" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  "title" text,
  "client_record_id" uuid,
  "project_record_id" uuid,
  "unit_record_id" uuid,
  "financing_case_record_id" uuid,
  "status" text NOT NULL DEFAULT 'draft'::text,
  "owner_user_id" uuid,
  "assigned_user_id" uuid,
  "created_by_user_id" uuid,
  "input_snapshot" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "result_snapshot" jsonb,
  "selected_product_id" uuid,
  "calculation_version" text,
  "consent_to_share" boolean NOT NULL DEFAULT false,
  "consent_recorded_at" timestamp with time zone,
  "consent_recorded_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "completed_at" timestamp with time zone,
  "deleted_at" timestamp with time zone,
  CONSTRAINT "financing_scenarios_calculated_has_result" CHECK (((status = 'draft'::text) OR (status = 'archived'::text) OR (result_snapshot IS NOT NULL))),
  CONSTRAINT "financing_scenarios_status_check" CHECK ((status = ANY (ARRAY['draft'::text, 'calculated'::text, 'converted'::text, 'archived'::text]))),
  CONSTRAINT "financing_scenarios_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."financing_scenarios" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."folder_permissions" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "folder_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "role" text NOT NULL,
  "granted_by_user_id" uuid NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "folder_permissions_role_check" CHECK ((role = ANY (ARRAY['viewer'::text, 'editor'::text, 'owner'::text]))),
  CONSTRAINT "folder_permissions_pkey" PRIMARY KEY (id),
  CONSTRAINT "folder_permissions_folder_id_user_id_key" UNIQUE (folder_id, user_id)
);
ALTER TABLE public."folder_permissions" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."folders" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "parent_folder_id" uuid,
  "name" text NOT NULL,
  "created_by_user_id" uuid NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "folders_name_check" CHECK (((length(name) >= 1) AND (length(name) <= 200))),
  CONSTRAINT "folders_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."folders" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."generation_jobs" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "record_id" uuid NOT NULL,
  "message_id" text,
  "user_id" uuid,
  "kind" text NOT NULL DEFAULT 'image'::text,
  "status" text NOT NULL DEFAULT 'queued'::text,
  "attempts" integer NOT NULL DEFAULT 0,
  "prompt" text,
  "params" jsonb NOT NULL,
  "result" jsonb,
  "worker_id" text,
  "error" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "started_at" timestamp with time zone,
  "finished_at" timestamp with time zone,
  "generation_id" text,
  CONSTRAINT "generation_jobs_kind_check" CHECK ((kind = ANY (ARRAY['image'::text, 'video'::text, 'audio'::text, 'clean-text'::text, 'video-convert'::text, 'listing-mirror'::text, 'creative-image'::text, 'meta-ad'::text, 'social-file'::text]))),
  CONSTRAINT "generation_jobs_status_check" CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'completed'::text, 'failed'::text, 'cancelled'::text]))),
  CONSTRAINT "generation_jobs_user_required_check" CHECK (((user_id IS NOT NULL) OR (kind = ANY (ARRAY['listing-mirror'::text, 'social-file'::text])))),
  CONSTRAINT "generation_jobs_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."generation_jobs" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."geo_boundaries" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "tier" text NOT NULL,
  "external_id" text NOT NULL,
  "record_id" uuid,
  "parent_external_id" text,
  "country_code" text NOT NULL,
  "name_ar" text,
  "name_en" text,
  "geom" geometry(Geometry,4326) NOT NULL,
  "source" text,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "geo_boundaries_tier_check" CHECK ((tier = ANY (ARRAY['country'::text, 'region'::text, 'city'::text, 'district'::text]))),
  CONSTRAINT "geo_boundaries_pkey" PRIMARY KEY (id),
  CONSTRAINT "geo_boundaries_tier_external_id_key" UNIQUE (tier, external_id)
);
ALTER TABLE public."geo_boundaries" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."geo_element_aliases" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "element_id" uuid NOT NULL,
  "external_id" text,
  "alias" text NOT NULL,
  "alias_norm" text NOT NULL,
  "lang" text,
  "source" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "geo_element_aliases_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."geo_element_aliases" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."geo_elements" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "element_type" text NOT NULL,
  "geom_kind" text NOT NULL DEFAULT 'point'::text,
  "name_ar" text,
  "name_en" text,
  "display_name" text,
  "city_id" text,
  "region_id" text,
  "geom" geometry(Geometry,4326) NOT NULL,
  "validation_status" text NOT NULL DEFAULT 'ok'::text,
  "source" text,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "external_id" text,
  "category" text,
  "type" text,
  "city" text,
  "latitude" double precision,
  "longitude" double precision,
  "centroid_geog" geography(Point,4326),
  "raw" jsonb,
  "review_status" text NOT NULL DEFAULT 'approved'::text,
  "is_searchable" boolean NOT NULL DEFAULT true,
  "confidence_score" numeric,
  "is_verified" boolean NOT NULL DEFAULT false,
  "is_approximate" boolean NOT NULL DEFAULT false,
  "source_url" text,
  "source_type" text,
  "notes" text,
  "country_code" text,
  CONSTRAINT "geo_elements_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."geo_elements" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."geo_pref_backfill_jobs" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "run_id" text NOT NULL,
  "client_id" uuid NOT NULL,
  "status" text NOT NULL DEFAULT 'pending'::text,
  "attempts" integer NOT NULL DEFAULT 0,
  "last_error" text,
  "started_at" timestamp with time zone,
  "finished_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "worker_id" text,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "geo_pref_backfill_jobs_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'running'::text, 'done'::text, 'failed'::text, 'skipped'::text]))),
  CONSTRAINT "geo_pref_backfill_jobs_pkey" PRIMARY KEY (id),
  CONSTRAINT "geo_pref_backfill_jobs_run_id_client_id_key" UNIQUE (run_id, client_id)
);
ALTER TABLE public."geo_pref_backfill_jobs" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."geo_pref_calibration_batch" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "label" text NOT NULL,
  "split" text NOT NULL DEFAULT 'dev'::text,
  "status" text NOT NULL DEFAULT 'open'::text,
  "adjudication_open" boolean NOT NULL DEFAULT false,
  "frozen" boolean NOT NULL DEFAULT false,
  "subjects" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "assignments" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "created_by" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "geo_pref_calibration_batch_split_check" CHECK ((split = ANY (ARRAY['dev'::text, 'test'::text, 'drift_holdout'::text]))),
  CONSTRAINT "geo_pref_calibration_batch_status_check" CHECK ((status = ANY (ARRAY['open'::text, 'labeling'::text, 'adjudication'::text, 'closed'::text]))),
  CONSTRAINT "geo_pref_calibration_batch_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."geo_pref_calibration_batch" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."geo_pref_challenge_tags" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "conversation_id" text NOT NULL,
  "phenomenon" text NOT NULL,
  "evidence_ref" uuid,
  "detected_by" text NOT NULL DEFAULT 'mining'::text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "geo_pref_challenge_tags_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."geo_pref_challenge_tags" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."geo_pref_checkpoints" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "conversation_id" text NOT NULL,
  "client_id" uuid,
  "turn_id" text NOT NULL,
  "as_of_timestamp" timestamp with time zone NOT NULL,
  "member_message_ids" text[] NOT NULL DEFAULT '{}'::text[],
  "expected_processing" text NOT NULL,
  "evidence_visible_so_far" uuid[] NOT NULL DEFAULT '{}'::uuid[],
  "lifecycle_by_mention" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "actual_compiler_output" jsonb,
  "canonical_expected_expression" jsonb,
  "required_handling" text,
  "maximum_safe_action" text,
  "universe_source" text,
  "origin_tag" geo_pref_origin NOT NULL DEFAULT 'model'::geo_pref_origin,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "geo_pref_checkpoints_expected_processing_check" CHECK ((expected_processing = ANY (ARRAY['evaluate_now'::text, 'wait_for_continuation'::text]))),
  CONSTRAINT "geo_pref_checkpoints_maximum_safe_action_check" CHECK ((maximum_safe_action = ANY (ARRAY['ignore'::text, 'retain_as_candidate'::text, 'propose'::text, 'write_soft'::text, 'write_hard'::text, 'supersede'::text]))),
  CONSTRAINT "geo_pref_checkpoints_required_handling_check" CHECK ((required_handling = ANY (ARRAY['no_profile_effect'::text, 'resolvable_without_customer'::text, 'customer_confirmation_required'::text, 'human_geo_review_required'::text]))),
  CONSTRAINT "geo_pref_checkpoints_universe_source_check" CHECK ((universe_source = ANY (ARRAY['explicit'::text, 'established_context'::text, 'organizational_default'::text, 'unknown'::text]))),
  CONSTRAINT "geo_pref_checkpoints_pkey" PRIMARY KEY (id),
  CONSTRAINT "geo_pref_checkpoints_conversation_id_turn_id_origin_tag_key" UNIQUE (conversation_id, turn_id, origin_tag)
);
ALTER TABLE public."geo_pref_checkpoints" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."geo_pref_evidence" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "origin" geo_pref_origin NOT NULL,
  "conversation_id" text NOT NULL,
  "client_id" uuid,
  "mention_span" text NOT NULL,
  "anchors" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "speaker" text NOT NULL,
  "preference_holder" text NOT NULL,
  "holder_role" text NOT NULL,
  "quoted_speaker" text NOT NULL DEFAULT 'none'::text,
  "dialogue_act" text NOT NULL,
  "conditionality" text NOT NULL,
  "temporal_reference" text NOT NULL,
  "preference_applicability" text NOT NULL,
  "preference_role" text NOT NULL,
  "commitment" text NOT NULL,
  "hardness_evidence" text NOT NULL DEFAULT 'none'::text,
  "modality" text NOT NULL DEFAULT 'explicit'::text,
  "annotator_certainty" text,
  "interpretation_confidence" numeric,
  "source_channel" text NOT NULL,
  "source_ref" text NOT NULL,
  "source_timestamp" timestamp with time zone NOT NULL,
  "extraction_version" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "geo_pref_evidence_annotator_certainty_check" CHECK ((annotator_certainty = ANY (ARRAY['clear'::text, 'ambiguous'::text, 'insufficient_context'::text]))),
  CONSTRAINT "geo_pref_evidence_commitment_check" CHECK ((commitment = ANY (ARRAY['required'::text, 'preferred'::text, 'acceptable'::text, 'considered'::text, 'unknown'::text]))),
  CONSTRAINT "geo_pref_evidence_conditionality_check" CHECK ((conditionality = ANY (ARRAY['asserted'::text, 'hypothetical'::text, 'conditional'::text, 'unknown'::text]))),
  CONSTRAINT "geo_pref_evidence_dialogue_act_check" CHECK ((dialogue_act = ANY (ARRAY['statement'::text, 'question'::text, 'request'::text, 'answer'::text]))),
  CONSTRAINT "geo_pref_evidence_hardness_evidence_check" CHECK ((hardness_evidence = ANY (ARRAY['explicit_force'::text, 'implied'::text, 'none'::text]))),
  CONSTRAINT "geo_pref_evidence_holder_role_check" CHECK ((holder_role = ANY (ARRAY['buyer'::text, 'co_decision_maker'::text, 'beneficiary_occupant'::text, 'influencer'::text, 'unrelated_third_party'::text, 'unknown'::text]))),
  CONSTRAINT "geo_pref_evidence_modality_check" CHECK ((modality = ANY (ARRAY['explicit'::text, 'inferred'::text]))),
  CONSTRAINT "geo_pref_evidence_preference_applicability_check" CHECK ((preference_applicability = ANY (ARRAY['active'::text, 'exploratory'::text, 'counterfactual'::text, 'unclear'::text]))),
  CONSTRAINT "geo_pref_evidence_preference_holder_check" CHECK ((preference_holder = ANY (ARRAY['client'::text, 'other_person'::text, 'unknown'::text]))),
  CONSTRAINT "geo_pref_evidence_preference_role_check" CHECK ((preference_role = ANY (ARRAY['positive'::text, 'negative'::text, 'exploratory'::text, 'none'::text]))),
  CONSTRAINT "geo_pref_evidence_quoted_speaker_check" CHECK ((quoted_speaker = ANY (ARRAY['client'::text, 'agent'::text, 'third_party'::text, 'none'::text, 'unknown'::text]))),
  CONSTRAINT "geo_pref_evidence_source_channel_check" CHECK ((source_channel = ANY (ARRAY['chat'::text, 'call'::text]))),
  CONSTRAINT "geo_pref_evidence_speaker_check" CHECK ((speaker = ANY (ARRAY['client'::text, 'agent'::text, 'unknown'::text]))),
  CONSTRAINT "geo_pref_evidence_temporal_reference_check" CHECK ((temporal_reference = ANY (ARRAY['present'::text, 'past'::text, 'future'::text, 'none_explicit'::text]))),
  CONSTRAINT "gold_has_no_model_confidence" CHECK (((origin <> 'gold'::geo_pref_origin) OR (interpretation_confidence IS NULL))),
  CONSTRAINT "geo_pref_evidence_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."geo_pref_evidence" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."geo_pref_gate_config" (
  "id" boolean NOT NULL DEFAULT true,
  "auto_write_enabled" boolean NOT NULL DEFAULT false,
  "t_lexical_margin" numeric NOT NULL DEFAULT 0.9,
  "t_geo_margin" numeric NOT NULL DEFAULT 0.9,
  "t_source_quality" numeric NOT NULL DEFAULT 0.9,
  "min_action_assurance" jsonb NOT NULL DEFAULT '{"supersede": 0.99, "write_hard": 0.98, "write_soft": 0.9}'::jsonb,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "geo_pref_gate_config_id_check" CHECK (id),
  CONSTRAINT "geo_pref_gate_config_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."geo_pref_gate_config" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."geo_pref_geometry" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "geom" geometry(Geometry,4326),
  "operation" text NOT NULL,
  "source_anchors" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "resolved_element_ids" text[] NOT NULL DEFAULT '{}'::text[],
  "radius_or_band_m" numeric,
  "universe_source" text,
  "geo_data_version" text NOT NULL,
  "resolver_version" text NOT NULL,
  "validation_status" text NOT NULL DEFAULT 'ok'::text,
  "compiled_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "geo_pref_geometry_universe_source_check" CHECK ((universe_source = ANY (ARRAY['explicit'::text, 'established_context'::text, 'organizational_default'::text, 'unknown'::text]))),
  CONSTRAINT "geo_pref_geometry_validation_status_check" CHECK ((validation_status = ANY (ARRAY['ok'::text, 'needs_review'::text]))),
  CONSTRAINT "geo_pref_geometry_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."geo_pref_geometry" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."geo_pref_gold_split" (
  "client_id" uuid NOT NULL,
  "split" text NOT NULL,
  "frame" text NOT NULL,
  "assigned_at" timestamp with time zone NOT NULL DEFAULT now(),
  "stratum" text,
  "inclusion_probability" numeric,
  CONSTRAINT "geo_pref_gold_split_frame_check" CHECK ((frame = ANY (ARRAY['proxy_positive'::text, 'proxy_negative'::text]))),
  CONSTRAINT "geo_pref_gold_split_split_check" CHECK ((split = ANY (ARRAY['dev'::text, 'test'::text, 'drift_holdout'::text]))),
  CONSTRAINT "geo_pref_gold_split_pkey" PRIMARY KEY (client_id)
);
ALTER TABLE public."geo_pref_gold_split" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."geo_pref_labels" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "batch_id" uuid NOT NULL,
  "subject_kind" text NOT NULL,
  "subject_ref" text NOT NULL,
  "field" text NOT NULL,
  "value" text,
  "is_escape" boolean NOT NULL DEFAULT false,
  "annotator_id" uuid NOT NULL,
  "role" text NOT NULL,
  "round" text NOT NULL,
  "certainty" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "geo_pref_labels_certainty_check" CHECK ((certainty = ANY (ARRAY['clear'::text, 'ambiguous'::text, 'insufficient_context'::text]))),
  CONSTRAINT "geo_pref_labels_role_check" CHECK ((role = ANY (ARRAY['meaning'::text, 'geo_operator'::text, 'adjudicator'::text]))),
  CONSTRAINT "geo_pref_labels_round_check" CHECK ((round = ANY (ARRAY['blind'::text, 'adjudication'::text]))),
  CONSTRAINT "geo_pref_labels_subject_kind_check" CHECK ((subject_kind = ANY (ARRAY['evidence'::text, 'anchor'::text, 'relation'::text, 'checkpoint'::text]))),
  CONSTRAINT "geo_pref_labels_pkey" PRIMARY KEY (id),
  CONSTRAINT "geo_pref_labels_batch_id_subject_ref_field_annotator_id_rou_key" UNIQUE (batch_id, subject_ref, field, annotator_id, round)
);
ALTER TABLE public."geo_pref_labels" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."geo_pref_phenomenon_policy" (
  "phenomenon" text NOT NULL,
  "policy" text NOT NULL,
  "distinct_clients" integer,
  "definition" text,
  "query_logic" text,
  "manually_verified" boolean NOT NULL DEFAULT false,
  "notes" text,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "geo_pref_phenomenon_policy_policy_check" CHECK ((policy = ANY (ARRAY['always_confirm'::text, 'validatable'::text, 'thin'::text]))),
  CONSTRAINT "geo_pref_phenomenon_policy_pkey" PRIMARY KEY (phenomenon)
);
ALTER TABLE public."geo_pref_phenomenon_policy" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."geo_pref_proposals" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "client_id" uuid NOT NULL,
  "checkpoint_id" uuid,
  "proposed_action" text NOT NULL,
  "proposed_expression" jsonb NOT NULL,
  "gate_signals" jsonb,
  "status" text NOT NULL DEFAULT 'pending'::text,
  "reviewed_by" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "version" integer NOT NULL DEFAULT 1,
  "superseded_by" uuid,
  "source_evidence_ids" uuid[] NOT NULL DEFAULT '{}'::uuid[],
  "final_expression" jsonb,
  "reviewed_at" timestamp with time zone,
  "reviewer_note" text,
  "verifier" jsonb,
  "verifier_version" text,
  "verified_at" timestamp with time zone,
  CONSTRAINT "geo_pref_proposals_proposed_action_check" CHECK ((proposed_action = ANY (ARRAY['write_soft'::text, 'write_hard'::text, 'supersede'::text, 'confirm'::text, 'human_review'::text]))),
  CONSTRAINT "geo_pref_proposals_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'confirmed'::text, 'rejected'::text, 'applied'::text, 'must_confirm'::text, 'superseded'::text, 'edited'::text]))),
  CONSTRAINT "geo_pref_proposals_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."geo_pref_proposals" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."geo_pref_relations" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "origin" geo_pref_origin NOT NULL,
  "conversation_id" text NOT NULL,
  "relation" text NOT NULL,
  "members" jsonb NOT NULL,
  "ordering" jsonb,
  "target" jsonb,
  "source_span" text NOT NULL,
  "explicit_or_inferred" text NOT NULL,
  "interpretation_confidence" numeric,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "geo_pref_relations_explicit_or_inferred_check" CHECK ((explicit_or_inferred = ANY (ARRAY['explicit'::text, 'inferred'::text]))),
  CONSTRAINT "geo_pref_relations_relation_check" CHECK ((relation = ANY (ARRAY['any_of'::text, 'all_of'::text, 'ranked_alternative'::text, 'exception'::text, 'comparison'::text]))),
  CONSTRAINT "geo_pref_relations_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."geo_pref_relations" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."geo_pref_review_audit" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "proposal_id" uuid NOT NULL,
  "reviewer" uuid,
  "action" text NOT NULL,
  "before_state" jsonb,
  "after_state" jsonb,
  "at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "geo_pref_review_audit_action_check" CHECK ((action = ANY (ARRAY['confirm'::text, 'edit'::text, 'reject'::text, 'must_confirm'::text, 'apply'::text]))),
  CONSTRAINT "geo_pref_review_audit_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."geo_pref_review_audit" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."geo_zone_overrides" (
  "city_id" text NOT NULL,
  "zone" text NOT NULL,
  "district_id" text NOT NULL,
  "source" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "geo_zone_overrides_pkey" PRIMARY KEY (city_id, zone, district_id)
);
ALTER TABLE public."geo_zone_overrides" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."geography_import_runs" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "source" text,
  "source_path" text,
  "extraction_date" date,
  "import_started_at" timestamp with time zone,
  "import_completed_at" timestamp with time zone,
  "total_regions" integer,
  "total_cities" integer,
  "cities_with_districts" integer,
  "cities_without_districts" integer,
  "total_districts" integer,
  "imported_regions" integer,
  "imported_cities" integer,
  "imported_districts" integer,
  "imported_boundaries" integer,
  "missing_english_names_count" integer,
  "duplicate_rows_removed" integer,
  "failed_records_count" integer,
  "status" text,
  "notes" text,
  "validation_report_json" jsonb,
  CONSTRAINT "geography_import_runs_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."geography_import_runs" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."haberchat_webhook_dlq" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "received_at" timestamp with time zone NOT NULL DEFAULT now(),
  "event_type" text,
  "device_wid" text,
  "payload" jsonb NOT NULL,
  "error_class" text,
  "error_message" text,
  "retry_count" integer NOT NULL DEFAULT 0,
  "resolved_at" timestamp with time zone,
  CONSTRAINT "haberchat_webhook_dlq_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."haberchat_webhook_dlq" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."inbound_media_jobs" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "message_id" text NOT NULL,
  "chat_wid" text,
  "session" text NOT NULL,
  "fname" text NOT NULL,
  "mime" text,
  "kind" text,
  "status" text NOT NULL DEFAULT 'queued'::text,
  "attempts" integer NOT NULL DEFAULT 0,
  "error" text,
  "worker_id" text,
  "next_attempt_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "started_at" timestamp with time zone,
  "heartbeat_at" timestamp with time zone,
  "finished_at" timestamp with time zone,
  "trigger_bot" boolean NOT NULL DEFAULT false,
  CONSTRAINT "inbound_media_jobs_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."inbound_media_jobs" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."ingestion_items" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "run_id" uuid NOT NULL,
  "source" text NOT NULL,
  "external_id" text NOT NULL,
  "snapshot_id" uuid,
  "content_hash" text,
  "state" text NOT NULL DEFAULT 'discovered'::text,
  "error" text,
  "fetched_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "ingestion_items_external_id_check" CHECK ((btrim(external_id) <> ''::text)),
  CONSTRAINT "ingestion_items_state_check" CHECK ((state = ANY (ARRAY['discovered'::text, 'fetched'::text, 'raw_snapshot_saved'::text, 'parsed'::text, 'normalized'::text, 'validated'::text, 'enriched'::text, 'ready_to_publish'::text, 'published'::text, 'published_with_schema_gaps'::text, 'fetch_failed'::text, 'parse_failed'::text, 'validation_failed'::text, 'enrichment_failed'::text, 'quarantined'::text, 'noop'::text]))),
  CONSTRAINT "ingestion_items_pkey" PRIMARY KEY (id),
  CONSTRAINT "ingestion_items_run_id_source_external_id_key" UNIQUE (run_id, source, external_id)
);
ALTER TABLE public."ingestion_items" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."ingestion_runs" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "source" text NOT NULL,
  "adapter_version" text NOT NULL,
  "started_at" timestamp with time zone NOT NULL DEFAULT now(),
  "ended_at" timestamp with time zone,
  "summary" jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT "ingestion_runs_summary_check" CHECK ((jsonb_typeof(summary) = 'object'::text)),
  CONSTRAINT "ingestion_runs_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."ingestion_runs" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."job_application_rate" (
  "ip_hash" text NOT NULL,
  "kind" text NOT NULL,
  "window_start" timestamp with time zone NOT NULL,
  "hits" integer NOT NULL DEFAULT 0,
  CONSTRAINT "job_application_rate_pkey" PRIMARY KEY (ip_hash, kind, window_start)
);
ALTER TABLE public."job_application_rate" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."job_applications" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "submission_id" uuid NOT NULL,
  "status" text NOT NULL DEFAULT 'new'::text,
  "full_name" text NOT NULL,
  "phone" text NOT NULL,
  "phone_raw" text,
  "current_situation" text,
  "experience_level" text,
  "experience_results" text,
  "can_commit" text,
  "expected_salary" numeric,
  "expected_commission" text,
  "additional_notes" text,
  "cv_path" text,
  "cv_name" text,
  "cv_mime" text,
  "cv_size" bigint,
  "audio_path" text,
  "audio_mime" text,
  "audio_size" bigint,
  "audio_duration_sec" numeric,
  "source_url" text,
  "utm" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "click_ids" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "client_meta" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "offer_salary" numeric,
  "offer_commission" text,
  "offer_details" text,
  "offer_sent_at" timestamp with time zone,
  "review_notes" text,
  "offer_sales_per_month" numeric,
  "offer_avg_sale_price" numeric,
  "offer_company_commission_pct" numeric,
  "invite_token" text,
  "experience_confirmed_at" timestamp with time zone,
  "experience_decided_at" timestamp with time zone,
  "experience_decision" text,
  "experience_decline_reason" text,
  "experience_decline_category" text,
  "experience_video_at" timestamp with time zone,
  "experience_task_at" timestamp with time zone,
  "experience_offer_at" timestamp with time zone,
  CONSTRAINT "job_applications_experience_decision_chk" CHECK (((experience_decision IS NULL) OR (experience_decision = ANY (ARRAY['interested'::text, 'declined'::text])))),
  CONSTRAINT "job_applications_experience_decline_category_chk" CHECK (((experience_decline_category IS NULL) OR (experience_decline_category = ANY (ARRAY['salary'::text, 'commission'::text, 'other'::text])))),
  CONSTRAINT "job_applications_status_chk" CHECK ((status = ANY (ARRAY['new'::text, 'reviewing'::text, 'interview'::text, 'offer_pending'::text, 'offer_sent'::text, 'offer_accepted'::text, 'offer_rejected'::text, 'rejected'::text, 'hired'::text]))),
  CONSTRAINT "job_applications_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."job_applications" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."listing_change_events" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "record_id" uuid NOT NULL,
  "source" text NOT NULL,
  "external_id" text NOT NULL,
  "at" timestamp with time zone NOT NULL DEFAULT now(),
  "actor" text,
  "kind" text NOT NULL,
  "reason" text,
  "adapter_version" text,
  "raw_snapshot_id" uuid,
  "diff" jsonb NOT NULL,
  CONSTRAINT "listing_change_events_diff_check" CHECK ((jsonb_typeof(diff) = 'object'::text)),
  CONSTRAINT "listing_change_events_kind_check" CHECK ((kind = ANY (ARRAY['system_publish'::text, 'manual_edit'::text, 'set_split'::text, 'canary_rollback'::text]))),
  CONSTRAINT "listing_change_events_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."listing_change_events" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."listing_change_review" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "record_id" uuid,
  "source" text NOT NULL,
  "external_id" text NOT NULL,
  "field" text NOT NULL,
  "before_value" jsonb,
  "after_value" jsonb,
  "reason" text NOT NULL,
  "criticality" text NOT NULL DEFAULT 'non_critical'::text,
  "snapshot_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "resolved" boolean NOT NULL DEFAULT false,
  "resolved_by" text,
  "resolved_at" timestamp with time zone,
  CONSTRAINT "listing_change_review_criticality_check" CHECK ((criticality = ANY (ARRAY['critical'::text, 'non_critical'::text]))),
  CONSTRAINT "listing_change_review_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."listing_change_review" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."listing_field_provenance" (
  "record_id" uuid NOT NULL,
  "field_provenance" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "listing_field_provenance_field_provenance_check" CHECK ((jsonb_typeof(field_provenance) = 'object'::text)),
  CONSTRAINT "listing_field_provenance_pkey" PRIMARY KEY (record_id)
);
ALTER TABLE public."listing_field_provenance" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."listing_mirror_settings" (
  "id" boolean NOT NULL DEFAULT true,
  "is_enabled" boolean NOT NULL DEFAULT true,
  "max_photos_per_listing" integer,
  "max_queue_depth" integer NOT NULL DEFAULT 200,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "listing_mirror_settings_id_check" CHECK (id),
  CONSTRAINT "listing_mirror_settings_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."listing_mirror_settings" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."listing_points" (
  "record_id" uuid NOT NULL,
  "geom" geometry(Point,4326),
  "district_id" uuid,
  "is_active" boolean NOT NULL DEFAULT true,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "price" numeric,
  "bedrooms" numeric,
  "type_text" text,
  "unit_age" numeric,
  "area" numeric,
  CONSTRAINT "listing_points_pkey" PRIMARY KEY (record_id)
);
ALTER TABLE public."listing_points" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."listing_sources" (
  "source_key" text NOT NULL,
  "display_name" text NOT NULL,
  "is_active" boolean NOT NULL DEFAULT false,
  "publishing_enabled" boolean NOT NULL DEFAULT false,
  "adapter_id" text,
  "adapter_version" text,
  "allowed_evidence_stages" text[] NOT NULL DEFAULT ARRAY['feed_partial'::text, 'detail_complete'::text, 'authoritative_api'::text],
  "validation_contract_version" text NOT NULL DEFAULT 'v1'::text,
  "health_status" text NOT NULL DEFAULT 'unknown'::text,
  "canary_status" text NOT NULL DEFAULT 'none'::text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "listing_sources_canary_status_check" CHECK ((canary_status = ANY (ARRAY['none'::text, 'pending'::text, 'passed'::text, 'failed'::text]))),
  CONSTRAINT "listing_sources_health_status_check" CHECK ((health_status = ANY (ARRAY['unknown'::text, 'healthy'::text, 'degraded'::text, 'failing'::text]))),
  CONSTRAINT "listing_sources_source_key_check" CHECK ((source_key ~ '^[a-z][a-z0-9_]{1,31}$'::text)),
  CONSTRAINT "listing_sources_pkey" PRIMARY KEY (source_key)
);
ALTER TABLE public."listing_sources" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."market_benchmarks" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "snapshot_date" date NOT NULL DEFAULT CURRENT_DATE,
  "region_id" text,
  "city_id" text,
  "district_id" text,
  "district_name" text,
  "property_type" text NOT NULL,
  "bedrooms_bucket" text NOT NULL DEFAULT 'all'::text,
  "area_bucket" text NOT NULL DEFAULT 'all'::text,
  "source_type" text NOT NULL,
  "raw_count" integer NOT NULL DEFAULT 0,
  "deduped_count" integer NOT NULL DEFAULT 0,
  "duplicate_ratio" numeric NOT NULL DEFAULT 0,
  "median_price" numeric,
  "p10_price" numeric,
  "p25_price" numeric,
  "p75_price" numeric,
  "p90_price" numeric,
  "median_price_per_sqm" numeric,
  "p10_price_per_sqm" numeric,
  "p25_price_per_sqm" numeric,
  "p75_price_per_sqm" numeric,
  "p90_price_per_sqm" numeric,
  "min_price_per_sqm" numeric,
  "max_price_per_sqm" numeric,
  "median_area" numeric,
  "transaction_count" integer NOT NULL DEFAULT 0,
  "asking_transaction_gap_pct" numeric,
  "confidence_grade" text NOT NULL DEFAULT 'low'::text,
  "confidence_reason" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "district_name_en" text,
  "city_name" text,
  CONSTRAINT "market_benchmarks_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."market_benchmarks" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."market_demand_supply_benchmarks" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "snapshot_date" date NOT NULL DEFAULT CURRENT_DATE,
  "region_id" text,
  "city_id" text,
  "city_name" text,
  "district_id" text,
  "district_name" text,
  "district_name_en" text,
  "property_type" text NOT NULL,
  "budget_bucket" text NOT NULL DEFAULT 'all'::text,
  "bedrooms_bucket" text NOT NULL DEFAULT 'all'::text,
  "active_client_count" integer NOT NULL DEFAULT 0,
  "matching_market_listing_count" integer NOT NULL DEFAULT 0,
  "matching_our_project_count" integer NOT NULL DEFAULT 0,
  "matching_all_project_count" integer NOT NULL DEFAULT 0,
  "undersupply_score" numeric NOT NULL DEFAULT 0,
  "sales_priority_score" numeric NOT NULL DEFAULT 0,
  "acquisition_priority_score" numeric NOT NULL DEFAULT 0,
  "confidence_grade" text NOT NULL DEFAULT 'low'::text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "market_demand_supply_benchmarks_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."market_demand_supply_benchmarks" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."market_listing_publish_ledger" (
  "platform" text NOT NULL,
  "canonical_field" text NOT NULL,
  "status" text NOT NULL DEFAULT 'held'::text,
  "released_at" timestamp with time zone,
  "released_by" text,
  "reason" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "market_listing_publish_ledger_status_check" CHECK ((status = ANY (ARRAY['held'::text, 'released'::text]))),
  CONSTRAINT "market_listing_publish_ledger_pkey" PRIMARY KEY (platform, canonical_field)
);
ALTER TABLE public."market_listing_publish_ledger" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."market_listing_staging" (
  "record_id" uuid NOT NULL,
  "platform" text,
  "data" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "market_listing_staging_pkey" PRIMARY KEY (record_id)
);
ALTER TABLE public."market_listing_staging" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."market_listings" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "external_id" text,
  "source" text,
  "source_url" text,
  "title" text,
  "listing_type" text,
  "category" text,
  "property_type" text,
  "price" numeric,
  "description" text,
  "location" text,
  "title_ar" text,
  "description_ar" text,
  "plot_area" numeric,
  "furnished" text,
  "completion_status" text,
  "emirate" text,
  "community" text,
  "building" text,
  "permit_number" text,
  "permit_key" text,
  "reference_number" text,
  "agency_name" text,
  "agent_whatsapp" text,
  "is_verified" boolean,
  "listed_at" timestamp with time zone,
  "dupe_group_id" text,
  "dupe_role" text,
  "source_payload" jsonb,
  "area" numeric,
  "price_per_m2" numeric,
  "bedrooms" numeric,
  "bathrooms" numeric,
  "living_rooms" numeric,
  "floors_count" numeric,
  "age" text,
  "frontage" text,
  "street_name" text,
  "location_url" text,
  "latitude" numeric,
  "longitude" numeric,
  "main_image_url" text,
  "image_count" numeric,
  "video_count" numeric,
  "advertiser_name" text,
  "advertiser_phone" text,
  "advertiser" text,
  "advertiser_rating" numeric,
  "ad_license_number" text,
  "ad_license_url" text,
  "is_active" boolean,
  "first_seen" timestamp with time zone,
  "last_seen" timestamp with time zone,
  "sold_at" timestamp with time zone,
  "scraped_at" timestamp with time zone,
  "source_last_updated_at" timestamp with time zone,
  "description_char_count" numeric,
  "description_word_count" numeric,
  "feature_count" numeric,
  "basic_info_completed_count" numeric,
  "views_count" numeric,
  "deed_number" text,
  "street_width" numeric,
  "quality_score" numeric,
  "quality_grade" text,
  "quality_breakdown" jsonb,
  "scraped_extras" jsonb,
  "custom_data" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "created_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "version" integer NOT NULL DEFAULT 1,
  "area_sqft" numeric,
  "plot_area_sqft" numeric,
  "purpose" text,
  "property_age" text,
  "handover" text,
  "zone_name" text,
  "tour_url" text,
  "listed_by" text,
  "whatsapp_number" text,
  "ded_license_number" text,
  "brn" text,
  "detail_enriched_at" timestamp with time zone,
  "enrich_status" text,
  "enrich_attempts" integer NOT NULL DEFAULT 0,
  "developer" text,
  "project_name" text,
  "dupe_split" boolean,
  "image_urls" jsonb,
  "video_urls" jsonb,
  "offer_type" text,
  "title_en" text,
  "description_en" text,
  CONSTRAINT "market_listings_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."market_listings" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."market_listings__basic_info_missing_keys" (
  "record_id" uuid NOT NULL,
  "value" text NOT NULL,
  CONSTRAINT "market_listings__basic_info_missing_keys_pkey" PRIMARY KEY (record_id, value)
);
ALTER TABLE public."market_listings__basic_info_missing_keys" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."market_listings__features" (
  "record_id" uuid NOT NULL,
  "value" text NOT NULL,
  CONSTRAINT "market_listings__features_pkey" PRIMARY KEY (record_id, value)
);
ALTER TABLE public."market_listings__features" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."marketing_notifications" (
  "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
  "user_id" uuid NOT NULL,
  "type" text NOT NULL,
  "message_ar" text NOT NULL,
  "message_en" text NOT NULL,
  "operation_id" uuid,
  "read_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "marketing_notifications_type_check" CHECK ((type = ANY (ARRAY['research_waiting_answers'::text, 'research_complete'::text, 'content_ready_reels'::text, 'content_ready_posts'::text, 'operation_ready'::text, 'operation_failed'::text]))),
  CONSTRAINT "marketing_notifications_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."marketing_notifications" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."marketing_operations" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "status" text,
  "reels_count" numeric,
  "reels_type" text,
  "reels_platform" text,
  "posts_count" numeric,
  "posts_type" text,
  "research_error" text,
  "project" text,
  "not_found" text,
  "confidence" text,
  "research_notes" text,
  "created_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "version" integer NOT NULL DEFAULT 1,
  CONSTRAINT "marketing_operations_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."marketing_operations" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."marketing_operations__facts" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "record_id" uuid NOT NULL,
  "row_index" integer NOT NULL,
  "data_type" text,
  "value" text,
  "source" text,
  "source_url" text,
  "confidence" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "marketing_operations__facts_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."marketing_operations__facts" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."marketing_operations__sources" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "record_id" uuid NOT NULL,
  "row_index" integer NOT NULL,
  "url" text,
  "title" text,
  "type" text,
  "reliability" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "marketing_operations__sources_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."marketing_operations__sources" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."media_assets" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "kind" text NOT NULL DEFAULT 'image'::text,
  "storage_bucket" text NOT NULL DEFAULT 'marketing-assets'::text,
  "storage_path" text,
  "public_url" text NOT NULL,
  "mime_type" text,
  "width" integer,
  "height" integer,
  "duration_ms" integer,
  "prompt" text,
  "model_id" text,
  "settings" jsonb,
  "source_session_id" uuid,
  "source_generation_id" text,
  "promoted_file_id" uuid,
  "created_by_user_id" uuid NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "media_assets_kind_check" CHECK ((kind = ANY (ARRAY['image'::text, 'video'::text, 'audio'::text, 'document'::text]))),
  CONSTRAINT "media_assets_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."media_assets" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."metric_definitions" (
  "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
  "label_ar" text NOT NULL,
  "label_en" text NOT NULL,
  "description" text,
  "query" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "formula" text,
  "inputs" jsonb,
  "format" jsonb,
  "is_system" boolean NOT NULL DEFAULT false,
  "owner_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "metric_definitions_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."metric_definitions" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."migration_prompts" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "label" text NOT NULL,
  "body" text NOT NULL,
  "created_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "migration_prompts_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."migration_prompts" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mirror_outbox" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "record_id" uuid NOT NULL,
  "image_urls_hash" text NOT NULL,
  "status" text NOT NULL DEFAULT 'pending'::text,
  "attempts" integer NOT NULL DEFAULT 0,
  "last_error" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mirror_outbox_attempts_check" CHECK ((attempts >= 0)),
  CONSTRAINT "mirror_outbox_image_urls_hash_check" CHECK ((image_urls_hash ~ '^[a-f0-9]{64}$'::text)),
  CONSTRAINT "mirror_outbox_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'processing'::text, 'done'::text, 'failed'::text]))),
  CONSTRAINT "mirror_outbox_pkey" PRIMARY KEY (id),
  CONSTRAINT "mirror_outbox_record_id_image_urls_hash_key" UNIQUE (record_id, image_urls_hash)
);
ALTER TABLE public."mirror_outbox" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_account_metrics" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "social_account_id" uuid NOT NULL,
  "captured_at" timestamp with time zone NOT NULL DEFAULT now(),
  "followers" integer,
  "following" integer,
  "posts_count" integer,
  "provider" text,
  "raw" jsonb,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_account_metrics_pkey" PRIMARY KEY (id),
  CONSTRAINT "mkt_account_metrics_unique" UNIQUE (social_account_id, captured_at)
);
ALTER TABLE public."mkt_account_metrics" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_activity_goals" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "goal_id" uuid NOT NULL,
  "initiative_id" uuid,
  "program_id" uuid,
  "campaign_id" uuid,
  "relation" text NOT NULL DEFAULT 'secondary'::text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_ag_exactly_one_target" CHECK ((((((initiative_id IS NOT NULL))::integer + ((program_id IS NOT NULL))::integer) + ((campaign_id IS NOT NULL))::integer) = 1)),
  CONSTRAINT "mkt_ag_relation_check" CHECK ((relation = ANY (ARRAY['secondary'::text, 'contributing'::text]))),
  CONSTRAINT "mkt_activity_goals_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_activity_goals" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_actor_configs" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "source_type" text NOT NULL,
  "actor_id" text NOT NULL,
  "input_builder" text,
  "result_parser" text,
  "supported_fields" text[] NOT NULL DEFAULT '{}'::text[],
  "version" text,
  "is_enabled" boolean NOT NULL DEFAULT false,
  "cost_info" jsonb,
  "notes" text,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_actor_configs_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_actor_configs" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_ad_attributions" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "paid_ad_id" uuid NOT NULL,
  "project_id" uuid NOT NULL,
  "attribution_method" text NOT NULL,
  "confidence" numeric NOT NULL DEFAULT 0,
  "evidence" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "review_status" text NOT NULL DEFAULT 'candidate'::text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_ad_attributions_review_status_check" CHECK ((review_status = ANY (ARRAY['candidate'::text, 'auto_accepted'::text, 'confirmed'::text, 'rejected'::text]))),
  CONSTRAINT "mkt_ad_attributions_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_ad_attributions" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_ad_campaigns" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "platform" text NOT NULL DEFAULT 'meta'::text,
  "organization_id" uuid,
  "advertiser_name" text,
  "signature" text NOT NULL,
  "primary_cta" text,
  "primary_headline" text,
  "landing_page_id" uuid,
  "ad_count" integer NOT NULL DEFAULT 0,
  "active_ad_count" integer NOT NULL DEFAULT 0,
  "is_active" boolean NOT NULL DEFAULT true,
  "first_seen_at" timestamp with time zone NOT NULL DEFAULT now(),
  "last_seen_at" timestamp with time zone NOT NULL DEFAULT now(),
  "ended_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_ad_campaigns_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_ad_campaigns" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_ad_groups" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "platform_campaign_id" uuid NOT NULL,
  "name" text NOT NULL,
  "targeting" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "targeting_schema_version" integer NOT NULL DEFAULT 1,
  "budget" numeric,
  "bid_strategy" text,
  "start_date" date,
  "end_date" date,
  "status" text NOT NULL DEFAULT 'draft'::text,
  "external_id" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_adg_status_check" CHECK ((status = ANY (ARRAY['draft'::text, 'active'::text, 'paused'::text, 'completed'::text, 'cancelled'::text]))),
  CONSTRAINT "mkt_ad_groups_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_ad_groups" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_ad_history" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "paid_ad_id" uuid NOT NULL,
  "observed_at" timestamp with time zone NOT NULL DEFAULT now(),
  "change_type" text NOT NULL,
  "field" text,
  "old_value" jsonb,
  "new_value" jsonb,
  "run_id" uuid,
  "campaign_id" uuid,
  CONSTRAINT "mkt_ad_history_change_type_check" CHECK ((change_type = ANY (ARRAY['new'::text, 'removed'::text, 'creative_change'::text, 'cta_change'::text, 'landing_change'::text, 'status_change'::text, 'text_change'::text, 'campaign_launched'::text, 'campaign_paused'::text, 'campaign_resumed'::text, 'campaign_ended'::text]))),
  CONSTRAINT "mkt_ad_history_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_ad_history" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_ads" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "ad_group_id" uuid NOT NULL,
  "name" text NOT NULL,
  "content_item_id" uuid,
  "primary_text" text,
  "headline" text,
  "description" text,
  "cta_label" text,
  "destination_url" text,
  "status" text NOT NULL DEFAULT 'draft'::text,
  "external_id" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_ads_status_check" CHECK ((status = ANY (ARRAY['draft'::text, 'in_review'::text, 'active'::text, 'paused'::text, 'rejected'::text, 'completed'::text]))),
  CONSTRAINT "mkt_ads_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_ads" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_advertiser_audit" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" uuid NOT NULL,
  "event" text NOT NULL,
  "old_page_id" text,
  "new_page_id" text,
  "actor" text,
  "detail" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_advertiser_audit_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_advertiser_audit" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_approvals" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "target_type" text NOT NULL,
  "target_id" uuid NOT NULL,
  "version_id" uuid,
  "stage" text NOT NULL,
  "reviewer_user_id" uuid,
  "decision" text NOT NULL DEFAULT 'pending'::text,
  "comment" text,
  "requested_changes" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "decided_at" timestamp with time zone,
  CONSTRAINT "decision_has_timestamp" CHECK (((decision = 'pending'::text) OR (decided_at IS NOT NULL))),
  CONSTRAINT "mkt_approvals_decision_check" CHECK ((decision = ANY (ARRAY['pending'::text, 'approved'::text, 'changes_requested'::text, 'rejected'::text, 'cancelled'::text]))),
  CONSTRAINT "mkt_approvals_stage_check" CHECK ((stage = ANY (ARRAY['brief'::text, 'script'::text, 'copy'::text, 'design'::text, 'video'::text, 'compliance'::text, 'developer'::text, 'final'::text, 'publication'::text]))),
  CONSTRAINT "mkt_approvals_target_type_check" CHECK ((target_type = ANY (ARRAY['content_item'::text, 'version'::text, 'scene'::text, 'slide'::text, 'asset'::text, 'publication'::text, 'campaign'::text]))),
  CONSTRAINT "mkt_approvals_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_approvals" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_artifact_types" (
  "key" text NOT NULL,
  "label_ar" text NOT NULL,
  "label_en" text NOT NULL,
  "editor_kind" text NOT NULL,
  "hint_ar" text,
  "hint_en" text,
  "sort_order" integer NOT NULL DEFAULT 100,
  "is_active" boolean NOT NULL DEFAULT true,
  "is_legacy" boolean NOT NULL DEFAULT false,
  CONSTRAINT "mkt_atype_editor_check" CHECK ((editor_kind = ANY (ARRAY['text'::text, 'rich_text'::text, 'list'::text, 'file'::text, 'link'::text, 'media'::text]))),
  CONSTRAINT "mkt_artifact_types_pkey" PRIMARY KEY (key)
);
ALTER TABLE public."mkt_artifact_types" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_asset_links" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "asset_id" uuid NOT NULL,
  "target_type" text NOT NULL,
  "target_id" uuid NOT NULL,
  "created_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "role" text,
  "note" text,
  CONSTRAINT "mkt_asset_links_role_check" CHECK (((role IS NULL) OR (role = ANY (ARRAY['source'::text, 'working'::text, 'final'::text, 'reference'::text])))),
  CONSTRAINT "mkt_asset_links_target_type_check" CHECK ((target_type = ANY (ARRAY['project'::text, 'campaign'::text, 'content_item'::text, 'deliverable'::text, 'scene'::text, 'slide'::text, 'publication'::text]))),
  CONSTRAINT "mkt_asset_links_pkey" PRIMARY KEY (id),
  CONSTRAINT "mkt_asset_links_asset_id_target_type_target_id_key" UNIQUE (asset_id, target_type, target_id)
);
ALTER TABLE public."mkt_asset_links" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_assets" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "project_id" uuid,
  "title" text,
  "description" text,
  "status" text NOT NULL DEFAULT 'draft'::text,
  "version" integer NOT NULL DEFAULT 1,
  "file_id" uuid,
  "storage_bucket" text,
  "storage_path" text,
  "thumbnail_ref" text,
  "preview_ref" text,
  "duration_ms" integer,
  "width" integer,
  "height" integer,
  "content_type" text,
  "purpose" text,
  "platforms" text[] NOT NULL DEFAULT '{}'::text[],
  "lang" text,
  "tags" text[] NOT NULL DEFAULT '{}'::text[],
  "hook" text,
  "cta" text,
  "caption" text,
  "script" text,
  "production_stage" text NOT NULL DEFAULT 'raw'::text,
  "transcript" text,
  "ocr_text" text,
  "ai_tags" jsonb,
  "created_by_user_id" uuid NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_assets_content_type_check" CHECK ((content_type = ANY (ARRAY['reel'::text, 'story'::text, 'carousel'::text, 'image'::text, 'video'::text, 'drone'::text, 'animation'::text, 'floor_plan'::text, 'testimonial'::text, 'lifestyle'::text, 'construction_update'::text]))),
  CONSTRAINT "mkt_assets_production_stage_check" CHECK ((production_stage = ANY (ARRAY['raw'::text, 'editing'::text, 'review'::text, 'approved'::text, 'published'::text, 'archived'::text]))),
  CONSTRAINT "mkt_assets_purpose_check" CHECK ((purpose = ANY (ARRAY['awareness'::text, 'lead_gen'::text, 'retargeting'::text, 'branding'::text, 'education'::text]))),
  CONSTRAINT "mkt_assets_status_check" CHECK ((status = ANY (ARRAY['draft'::text, 'ready'::text, 'published'::text, 'archived'::text]))),
  CONSTRAINT "mkt_assets_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_assets" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_campaign_corrections" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "action" text NOT NULL,
  "campaign_id" uuid,
  "to_campaign_id" uuid,
  "member_id" uuid,
  "detail" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "actor_user_id" uuid,
  "at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_campaign_corrections_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_campaign_corrections" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_campaign_events" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "campaign_id" uuid NOT NULL,
  "kind" text NOT NULL,
  "dedup_key" text NOT NULL,
  "payload" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_campaign_events_pkey" PRIMARY KEY (id),
  CONSTRAINT "mkt_campaign_events_dedup_key_key" UNIQUE (dedup_key)
);
ALTER TABLE public."mkt_campaign_events" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_campaign_members" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "campaign_id" uuid NOT NULL,
  "member_type" text NOT NULL,
  "content_post_id" uuid,
  "paid_ad_id" uuid,
  "signals" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "status" text NOT NULL DEFAULT 'auto'::text,
  "added_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_campaign_members_status_check" CHECK ((status = ANY (ARRAY['auto'::text, 'confirmed'::text, 'rejected'::text, 'moved'::text]))),
  CONSTRAINT "mkt_campaign_members_type_check" CHECK ((member_type = ANY (ARRAY['content'::text, 'ad'::text]))),
  CONSTRAINT "mkt_campaign_members_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_campaign_members" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_campaign_status_history" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "campaign_id" uuid NOT NULL,
  "from_status" text,
  "to_status" text NOT NULL,
  "reason" text,
  "changed_by_user_id" uuid,
  "changed_at" timestamp with time zone NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT "mkt_campaign_status_history_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_campaign_status_history" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_campaign_summaries" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "campaign_id" uuid NOT NULL,
  "organization_id" uuid,
  "model" text,
  "skill_version" text,
  "result" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "evidence_refs" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "confidence" numeric NOT NULL DEFAULT 0,
  "cost_usd" numeric NOT NULL DEFAULT 0,
  "status" text NOT NULL DEFAULT 'done'::text,
  "failure_reason" text,
  "member_count_at_summary" integer NOT NULL DEFAULT 0,
  "last_seen_at_at_summary" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_campaign_summaries_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'done'::text, 'failed'::text]))),
  CONSTRAINT "mkt_campaign_summaries_pkey" PRIMARY KEY (id),
  CONSTRAINT "mkt_campaign_summaries_campaign_id_key" UNIQUE (campaign_id)
);
ALTER TABLE public."mkt_campaign_summaries" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_campaigns" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "signature" text NOT NULL,
  "organization_id" uuid NOT NULL,
  "project_id" uuid,
  "label" text,
  "manual_label" text,
  "objective" text,
  "platforms" text[] NOT NULL DEFAULT '{}'::text[],
  "is_active" boolean NOT NULL DEFAULT true,
  "first_seen_at" timestamp with time zone,
  "last_seen_at" timestamp with time zone,
  "member_count" integer NOT NULL DEFAULT 0,
  "organic_count" integer NOT NULL DEFAULT 0,
  "paid_count" integer NOT NULL DEFAULT 0,
  "offers" text[] NOT NULL DEFAULT '{}'::text[],
  "payment_plans" text[] NOT NULL DEFAULT '{}'::text[],
  "ctas" text[] NOT NULL DEFAULT '{}'::text[],
  "key_message" text,
  "reused_creatives" integer NOT NULL DEFAULT 0,
  "confidence" numeric NOT NULL DEFAULT 0,
  "evidence" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "grouping_version" text NOT NULL DEFAULT 'cg-v1'::text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_campaigns_pkey" PRIMARY KEY (id),
  CONSTRAINT "mkt_campaigns_signature_key" UNIQUE (signature)
);
ALTER TABLE public."mkt_campaigns" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_capacity_allocations" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "channel_plan_id" uuid NOT NULL,
  "week_start" date NOT NULL,
  "allocation_kind" text NOT NULL,
  "program_id" uuid,
  "campaign_id" uuid,
  "slots_requested" integer NOT NULL,
  "slots_granted" integer,
  "note" text,
  "created_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_ca_kind_check" CHECK ((allocation_kind = ANY (ARRAY['program_reservation'::text, 'campaign_allocation'::text, 'reactive_reserve'::text]))),
  CONSTRAINT "mkt_ca_slots_sane" CHECK (((slots_requested >= 0) AND ((slots_granted IS NULL) OR (slots_granted >= 0)))),
  CONSTRAINT "mkt_ca_target_matches_kind" CHECK ((((allocation_kind = 'program_reservation'::text) AND (program_id IS NOT NULL) AND (campaign_id IS NULL)) OR ((allocation_kind = 'campaign_allocation'::text) AND (campaign_id IS NOT NULL) AND (program_id IS NULL)) OR ((allocation_kind = 'reactive_reserve'::text) AND (program_id IS NULL) AND (campaign_id IS NULL)))),
  CONSTRAINT "mkt_capacity_allocations_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_capacity_allocations" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_carousel_slides" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "content_item_id" uuid NOT NULL,
  "slide_number" integer NOT NULL,
  "slide_type" text NOT NULL DEFAULT 'content'::text,
  "headline" text,
  "body_text" text,
  "supporting_text" text,
  "cta" text,
  "design_instructions" text,
  "raw_asset_id" uuid,
  "reference_url" text,
  "assigned_user_id" uuid,
  "status" text NOT NULL DEFAULT 'not_started'::text,
  "notes" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "deliverable_id" uuid,
  CONSTRAINT "mkt_carousel_slides_slide_number_check" CHECK ((slide_number > 0)),
  CONSTRAINT "mkt_carousel_slides_slide_type_check" CHECK ((slide_type = ANY (ARRAY['cover'::text, 'content'::text, 'comparison'::text, 'feature'::text, 'offer'::text, 'testimonial'::text, 'cta'::text, 'custom'::text]))),
  CONSTRAINT "mkt_carousel_slides_status_check" CHECK ((status = ANY (ARRAY['not_started'::text, 'in_progress'::text, 'blocked'::text, 'waiting_review'::text, 'completed'::text, 'cancelled'::text]))),
  CONSTRAINT "mkt_carousel_slides_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_carousel_slides" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_channel_plans" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "plan_id" uuid NOT NULL,
  "platform" text NOT NULL,
  "account_handle" text,
  "max_per_day" integer,
  "max_per_week" integer,
  "format_mix" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "pillar_mix" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "reactive_reserve" integer NOT NULL DEFAULT 0,
  "same_project_max_per_week" integer,
  "notes" text,
  "created_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_chp_nonneg" CHECK (((COALESCE(max_per_day, 0) >= 0) AND (COALESCE(max_per_week, 0) >= 0) AND (reactive_reserve >= 0))),
  CONSTRAINT "mkt_chp_platform_check" CHECK ((platform = ANY (ARRAY['instagram'::text, 'tiktok'::text, 'youtube'::text, 'snapchat'::text, 'x'::text, 'facebook'::text, 'linkedin'::text, 'whatsapp'::text, 'website'::text]))),
  CONSTRAINT "mkt_channel_plans_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_channel_plans" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_collection_jobs" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "kind" text NOT NULL,
  "provider" text NOT NULL,
  "social_account_id" uuid,
  "params" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "status" text NOT NULL DEFAULT 'queued'::text,
  "attempts" integer NOT NULL DEFAULT 0,
  "max_attempts" integer NOT NULL DEFAULT 5,
  "priority" integer NOT NULL DEFAULT 100,
  "next_run_at" timestamp with time zone NOT NULL DEFAULT now(),
  "worker_id" text,
  "started_at" timestamp with time zone,
  "lease_expires_at" timestamp with time zone,
  "ingestion_run_id" uuid,
  "result" jsonb,
  "error_message" text,
  "requested_by" uuid,
  "fallback_of" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "finished_at" timestamp with time zone,
  CONSTRAINT "mkt_collection_jobs_kind_check" CHECK ((kind = ANY (ARRAY['discover'::text, 'discover_advertiser'::text, 'organization_discovery'::text, 'account_verification'::text, 'backfill'::text, 'incremental'::text, 'post_metrics'::text, 'account_metrics'::text, 'paid_ads'::text, 'attribution'::text, 'reprocess'::text, 'content_process'::text, 'campaign_group'::text, 'asset_process'::text]))),
  CONSTRAINT "mkt_collection_jobs_provider_check" CHECK ((provider = ANY (ARRAY['apify'::text, 'youtube'::text, 'browserbase'::text, 'internal'::text]))),
  CONSTRAINT "mkt_collection_jobs_status_check" CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'succeeded'::text, 'failed'::text, 'cancelled'::text]))),
  CONSTRAINT "mkt_collection_jobs_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_collection_jobs" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_content_attributions" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "content_post_id" uuid NOT NULL,
  "project_id" uuid NOT NULL,
  "attribution_method" text NOT NULL,
  "confidence" numeric NOT NULL DEFAULT 0,
  "evidence" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "matched_aliases" text[] NOT NULL DEFAULT '{}'::text[],
  "review_status" text NOT NULL DEFAULT 'candidate'::text,
  "confirmed_by" uuid,
  "confirmed_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_content_attributions_attribution_method_check" CHECK ((attribution_method = ANY (ARRAY['name_ar'::text, 'name_en'::text, 'alias'::text, 'hashtag'::text, 'developer_account'::text, 'marketer_assignment'::text, 'landing_url'::text, 'caption'::text, 'transcript'::text, 'ocr'::text, 'manual'::text]))),
  CONSTRAINT "mkt_content_attributions_review_status_check" CHECK ((review_status = ANY (ARRAY['candidate'::text, 'auto_accepted'::text, 'confirmed'::text, 'rejected'::text]))),
  CONSTRAINT "mkt_content_attributions_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_content_attributions" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_content_deliverables" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "content_item_id" uuid NOT NULL,
  "deliverable_number" integer NOT NULL,
  "label" text,
  "platform" text,
  "social_account_id" uuid,
  "distribution" text NOT NULL DEFAULT 'organic'::text,
  "format" text NOT NULL,
  "language" text NOT NULL DEFAULT 'ar'::text,
  "aspect_ratio" text,
  "target_seconds" integer,
  "owner_user_id" uuid,
  "due_date" date,
  "planned_publish_at" timestamp with time zone,
  "status" text NOT NULL DEFAULT 'planned'::text,
  "primary_kpi" text,
  "kpi_unit" text,
  "kpi_target" numeric,
  "approved_copy_version_id" uuid,
  "approved_media_version_id" uuid,
  "workflow_template_key" text,
  "notes" text,
  "needs_classification" boolean NOT NULL DEFAULT false,
  "created_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "archived_at" timestamp with time zone,
  "caption" text,
  "hashtags" text[] NOT NULL DEFAULT '{}'::text[],
  "first_comment" text,
  "cta_destination" text,
  "destination_url" text,
  CONSTRAINT "mkt_del_aspect_check" CHECK (((aspect_ratio IS NULL) OR (aspect_ratio = ANY (ARRAY['9:16'::text, '1:1'::text, '4:5'::text, '16:9'::text, '2:3'::text, '3:2'::text, 'other'::text])))),
  CONSTRAINT "mkt_del_cta_destination_check" CHECK (((cta_destination IS NULL) OR (cta_destination = ANY (ARRAY['whatsapp'::text, 'landing_page'::text, 'website'::text, 'phone_call'::text, 'instagram_dm'::text, 'form'::text, 'profile'::text, 'none'::text])))),
  CONSTRAINT "mkt_del_distribution_check" CHECK ((distribution = ANY (ARRAY['organic'::text, 'paid'::text, 'both'::text]))),
  CONSTRAINT "mkt_del_format_check" CHECK ((format = ANY (ARRAY['reel'::text, 'short_video'::text, 'long_form_video'::text, 'story'::text, 'carousel'::text, 'static_image'::text, 'infographic'::text, 'text_post'::text, 'article'::text, 'newsletter'::text, 'landing_page'::text, 'paid_video_ad'::text, 'paid_image_ad'::text, 'raw_asset_only'::text, 'other'::text]))),
  CONSTRAINT "mkt_del_kpi_needs_unit" CHECK (((kpi_target IS NULL) OR (kpi_unit IS NOT NULL))),
  CONSTRAINT "mkt_del_language_check" CHECK ((language = ANY (ARRAY['ar'::text, 'en'::text, 'both'::text]))),
  CONSTRAINT "mkt_del_live_needs_platform" CHECK (((status = ANY (ARRAY['planned'::text, 'cancelled'::text, 'on_hold'::text])) OR (platform IS NOT NULL))),
  CONSTRAINT "mkt_del_number_positive" CHECK ((deliverable_number > 0)),
  CONSTRAINT "mkt_del_platform_check" CHECK (((platform IS NULL) OR (platform = ANY (ARRAY['instagram'::text, 'tiktok'::text, 'youtube'::text, 'snapchat'::text, 'x'::text, 'facebook'::text, 'linkedin'::text, 'whatsapp'::text, 'website'::text, 'email'::text, 'offline'::text, 'other'::text])))),
  CONSTRAINT "mkt_del_seconds_positive" CHECK (((target_seconds IS NULL) OR (target_seconds > 0))),
  CONSTRAINT "mkt_del_status_check" CHECK ((status = ANY (ARRAY['planned'::text, 'in_production'::text, 'internal_review'::text, 'changes_requested'::text, 'approved'::text, 'scheduled'::text, 'published'::text, 'cancelled'::text, 'on_hold'::text]))),
  CONSTRAINT "mkt_content_deliverables_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_content_deliverables" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_content_embeddings" (
  "content_post_id" uuid NOT NULL,
  "embedding" vector(1024) NOT NULL,
  "model" text NOT NULL,
  "version" integer NOT NULL DEFAULT 1,
  "text_hash" text NOT NULL,
  "source_text" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_content_embeddings_pkey" PRIMARY KEY (content_post_id)
);
ALTER TABLE public."mkt_content_embeddings" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_content_enrichment" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "content_post_id" uuid NOT NULL,
  "model" text,
  "rule_version" text,
  "organization_id" uuid,
  "developer_id" uuid,
  "marketer_id" uuid,
  "primary_project_id" uuid,
  "candidate_projects" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "result" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "cost_usd" numeric NOT NULL DEFAULT 0,
  "status" text NOT NULL DEFAULT 'done'::text,
  "failure_reason" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "attribution_locked_at" timestamp with time zone,
  "attribution_locked_by" uuid,
  "attribution_note" text,
  CONSTRAINT "mkt_content_enrichment_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'done'::text, 'failed'::text]))),
  CONSTRAINT "mkt_content_enrichment_pkey" PRIMARY KEY (id),
  CONSTRAINT "mkt_content_enrichment_content_post_id_key" UNIQUE (content_post_id)
);
ALTER TABLE public."mkt_content_enrichment" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_content_item_pillars" (
  "content_item_id" uuid NOT NULL,
  "pillar_id" uuid NOT NULL,
  CONSTRAINT "mkt_content_item_pillars_pkey" PRIMARY KEY (content_item_id, pillar_id)
);
ALTER TABLE public."mkt_content_item_pillars" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_content_items" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "content_number" text NOT NULL DEFAULT ('C-'::text || lpad((nextval('mkt_content_number_seq'::regclass))::text, 5, '0'::text)),
  "title" text NOT NULL,
  "content_type" text NOT NULL,
  "status" text NOT NULL DEFAULT 'idea'::text,
  "priority" text NOT NULL DEFAULT 'normal'::text,
  "purpose" text,
  "project_id" uuid,
  "campaign_id" uuid,
  "owner_user_id" uuid,
  "writer_user_id" uuid,
  "designer_user_id" uuid,
  "editor_user_id" uuid,
  "presenter_user_id" uuid,
  "photographer_user_id" uuid,
  "due_date" date,
  "planned_publish_at" timestamp with time zone,
  "language" text NOT NULL DEFAULT 'ar'::text,
  "target_audience" text,
  "content_pillar" text,
  "hook" text,
  "main_idea" text,
  "cta" text,
  "caption" text,
  "hashtags" text[] NOT NULL DEFAULT '{}'::text[],
  "reference_links" text[] NOT NULL DEFAULT '{}'::text[],
  "production_notes" text,
  "source_insight_id" uuid,
  "source_post_id" uuid,
  "source_ad_id" uuid,
  "source_org_id" uuid,
  "source_url" text,
  "created_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "archived_at" timestamp with time zone,
  "organic_or_paid" text,
  "funnel_stage" text,
  "content_angle" text,
  "offer_message" text,
  "cta_destination" text,
  "tracking_link" text,
  "next_action" text,
  "blocker" text,
  "final_asset_id" uuid,
  "plan_id" uuid,
  "primary_goal_id" uuid,
  "primary_pillar_id" uuid,
  "strategic_purpose" text,
  "origin_kind" text,
  "origin_program_id" uuid,
  "origin_campaign_id" uuid,
  "reactive_trigger" text,
  "needs_classification" boolean NOT NULL DEFAULT false,
  "strategy_version_id" uuid,
  "scope_kind" text,
  "scope_note" text,
  "audience_insight" text,
  "core_promise" text,
  "evidence" text,
  "desired_action" text,
  "mandatory_info" text,
  "prohibited_claims" text,
  "always_on_reason" text,
  "parent_content_item_id" uuid,
  "reuse_kind" text,
  "brief_due_date" date,
  "production_due_date" date,
  "review_due_date" date,
  "window_start" date,
  "window_end" date,
  "brief_approved_at" timestamp with time zone,
  "brief_approved_by_user_id" uuid,
  "legacy_shape" text,
  CONSTRAINT "mkt_ci_cta_destination_check" CHECK (((cta_destination IS NULL) OR (cta_destination = ANY (ARRAY['whatsapp'::text, 'landing_page'::text, 'website'::text, 'phone_call'::text, 'instagram_dm'::text, 'form'::text, 'profile'::text, 'none'::text])))),
  CONSTRAINT "mkt_ci_funnel_stage_check" CHECK (((funnel_stage IS NULL) OR (funnel_stage = ANY (ARRAY['awareness'::text, 'consideration'::text, 'decision'::text, 'retention'::text])))),
  CONSTRAINT "mkt_ci_no_self_parent" CHECK (((parent_content_item_id IS NULL) OR (parent_content_item_id <> id))),
  CONSTRAINT "mkt_ci_organic_or_paid_check" CHECK (((organic_or_paid IS NULL) OR (organic_or_paid = ANY (ARRAY['organic'::text, 'paid'::text, 'boosted'::text])))),
  CONSTRAINT "mkt_ci_origin_kind_check" CHECK (((origin_kind IS NULL) OR (origin_kind = ANY (ARRAY['program'::text, 'campaign'::text, 'reactive'::text, 'standalone'::text])))),
  CONSTRAINT "mkt_ci_origin_matches_kind" CHECK (((origin_kind IS NULL) OR ((origin_kind = 'program'::text) AND (origin_program_id IS NOT NULL) AND (origin_campaign_id IS NULL)) OR ((origin_kind = 'campaign'::text) AND (origin_campaign_id IS NOT NULL) AND (origin_program_id IS NULL)) OR ((origin_kind = ANY (ARRAY['reactive'::text, 'standalone'::text])) AND (origin_program_id IS NULL) AND (origin_campaign_id IS NULL)))),
  CONSTRAINT "mkt_ci_project_scope_has_project" CHECK (((scope_kind IS DISTINCT FROM 'project'::text) OR (project_id IS NOT NULL))),
  CONSTRAINT "mkt_ci_reuse_kind_check" CHECK (((reuse_kind IS NULL) OR (reuse_kind = ANY (ARRAY['recut'::text, 'translation'::text, 'platform_variant'::text, 'refresh'::text, 'series_episode'::text, 'other'::text])))),
  CONSTRAINT "mkt_ci_scope_kind_check" CHECK (((scope_kind IS NULL) OR (scope_kind = ANY (ARRAY['project'::text, 'brand'::text, 'market'::text, 'developer'::text, 'campaign_only'::text, 'other'::text])))),
  CONSTRAINT "mkt_ci_window_order" CHECK (((window_end IS NULL) OR (window_start IS NULL) OR (window_end >= window_start))),
  CONSTRAINT "mkt_content_items_content_type_check" CHECK ((content_type = ANY (ARRAY['reel'::text, 'tiktok_video'::text, 'snapchat_video'::text, 'snapchat_story'::text, 'instagram_story'::text, 'static_image'::text, 'carousel'::text, 'infographic'::text, 'long_form_video'::text, 'paid_video_ad'::text, 'paid_image_ad'::text, 'project_announcement'::text, 'testimonial'::text, 'construction_update'::text, 'educational'::text, 'floor_plan'::text, 'property_tour'::text, 'drone_video'::text, 'presenter_video'::text, 'ai_video'::text, 'motion_graphics'::text, 'custom'::text]))),
  CONSTRAINT "mkt_content_items_language_check" CHECK ((language = ANY (ARRAY['ar'::text, 'en'::text, 'both'::text]))),
  CONSTRAINT "mkt_content_items_priority_check" CHECK ((priority = ANY (ARRAY['low'::text, 'normal'::text, 'high'::text, 'urgent'::text]))),
  CONSTRAINT "mkt_content_items_purpose_check" CHECK (((purpose IS NULL) OR (purpose = ANY (ARRAY['awareness'::text, 'engagement'::text, 'lead_generation'::text, 'retargeting'::text, 'branding'::text, 'education'::text, 'conversion'::text, 'project_launch'::text, 'offer_promotion'::text, 'investor'::text])))),
  CONSTRAINT "mkt_content_items_status_check" CHECK ((status = ANY (ARRAY['idea'::text, 'brief'::text, 'writing'::text, 'awaiting_script_approval'::text, 'approved_for_production'::text, 'raw_assets_required'::text, 'recording'::text, 'designing'::text, 'editing'::text, 'internal_review'::text, 'revision_requested'::text, 'awaiting_final_approval'::text, 'approved'::text, 'ready_to_publish'::text, 'scheduled'::text, 'published'::text, 'cancelled'::text, 'archived'::text]))),
  CONSTRAINT "mkt_content_items_pkey" PRIMARY KEY (id),
  CONSTRAINT "mkt_content_items_content_number_key" UNIQUE (content_number)
);
ALTER TABLE public."mkt_content_items" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_content_media" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "content_post_id" uuid NOT NULL,
  "carousel_index" integer NOT NULL DEFAULT 0,
  "media_kind" text NOT NULL,
  "original_url" text,
  "stored_bucket" text,
  "stored_path" text,
  "stored_url" text,
  "mime_type" text,
  "bytes" bigint,
  "width" integer,
  "height" integer,
  "duration_ms" integer,
  "checksum_sha256" text,
  "phash" text,
  "download_status" text NOT NULL DEFAULT 'pending'::text,
  "failure_reason" text,
  "first_seen_at" timestamp with time zone NOT NULL DEFAULT now(),
  "last_verified_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "file_id" uuid,
  "file_registered_at" timestamp with time zone,
  "redownload_attempts" integer NOT NULL DEFAULT 0,
  CONSTRAINT "mkt_content_media_kind_check" CHECK ((media_kind = ANY (ARRAY['video'::text, 'image'::text, 'thumbnail'::text]))),
  CONSTRAINT "mkt_content_media_status_check" CHECK ((download_status = ANY (ARRAY['pending'::text, 'stored'::text, 'failed'::text, 'skipped'::text]))),
  CONSTRAINT "mkt_content_media_pkey" PRIMARY KEY (id),
  CONSTRAINT "mkt_content_media_content_post_id_carousel_index_media_kind_key" UNIQUE (content_post_id, carousel_index, media_kind)
);
ALTER TABLE public."mkt_content_media" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_content_pillars" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "slug" text NOT NULL,
  "name_ar" text NOT NULL,
  "name_en" text NOT NULL,
  "description" text,
  "sort_order" integer NOT NULL DEFAULT 0,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_content_pillars_pkey" PRIMARY KEY (id),
  CONSTRAINT "mkt_content_pillars_slug_key" UNIQUE (slug)
);
ALTER TABLE public."mkt_content_pillars" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_content_platforms" (
  "content_item_id" uuid NOT NULL,
  "platform" text NOT NULL,
  CONSTRAINT "mkt_content_platforms_platform_check" CHECK ((platform = ANY (ARRAY['instagram'::text, 'tiktok'::text, 'youtube'::text, 'snapchat'::text, 'x'::text, 'facebook'::text, 'linkedin'::text, 'whatsapp'::text, 'website'::text]))),
  CONSTRAINT "mkt_content_platforms_pkey" PRIMARY KEY (content_item_id, platform)
);
ALTER TABLE public."mkt_content_platforms" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_content_posts" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "platform" text NOT NULL,
  "external_id" text NOT NULL,
  "social_account_id" uuid,
  "organization_id" uuid,
  "post_url" text,
  "canonical_url" text,
  "post_type" text,
  "caption" text,
  "lang" text,
  "published_at" timestamp with time zone,
  "media_refs" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "thumbnail_ref" text,
  "duration_ms" integer,
  "hashtags" text[] NOT NULL DEFAULT '{}'::text[],
  "mentions" text[] NOT NULL DEFAULT '{}'::text[],
  "engagement" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "content_hash" text,
  "providers" text[] NOT NULL DEFAULT '{}'::text[],
  "first_provider" text,
  "availability" text NOT NULL DEFAULT 'available'::text,
  "first_seen_at" timestamp with time zone NOT NULL DEFAULT now(),
  "last_seen_at" timestamp with time zone NOT NULL DEFAULT now(),
  "sync_metadata" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "processing_status" text NOT NULL DEFAULT 'collected'::text,
  "media_count" integer NOT NULL DEFAULT 0,
  "processed_at" timestamp with time zone,
  "metrics_7d_at" timestamp with time zone,
  "metrics_30d_at" timestamp with time zone,
  "repost_of" uuid,
  CONSTRAINT "mkt_content_posts_availability_check" CHECK ((availability = ANY (ARRAY['available'::text, 'deleted'::text, 'unavailable'::text]))),
  CONSTRAINT "mkt_content_posts_platform_check" CHECK ((platform = ANY (ARRAY['instagram'::text, 'tiktok'::text, 'snapchat'::text, 'youtube'::text, 'x'::text, 'facebook'::text]))),
  CONSTRAINT "mkt_content_posts_post_type_check" CHECK ((post_type = ANY (ARRAY['image'::text, 'video'::text, 'carousel'::text, 'reel'::text, 'story'::text, 'short'::text, 'text'::text, 'unknown'::text]))),
  CONSTRAINT "mkt_content_posts_processing_status_check" CHECK ((processing_status = ANY (ARRAY['collected'::text, 'processing'::text, 'awaiting_intelligence'::text, 'processed'::text, 'partial'::text, 'failed'::text]))),
  CONSTRAINT "mkt_content_posts_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_content_posts" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_content_results" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "content_item_id" uuid NOT NULL,
  "deliverable_id" uuid,
  "goal_id" uuid,
  "kpi_actual" numeric,
  "measured_at" date,
  "metrics" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "leads" integer,
  "qualified_leads" integer,
  "clicks" integer,
  "conversions" integer,
  "spend" numeric,
  "cost_per_lead" numeric,
  "attribution_source" text,
  "learning" text,
  "recommendation" text,
  "recorded_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT clock_timestamp(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT "mkt_cres_counts_nonneg" CHECK (((COALESCE(leads, 0) >= 0) AND (COALESCE(qualified_leads, 0) >= 0) AND (COALESCE(clicks, 0) >= 0) AND (COALESCE(conversions, 0) >= 0))),
  CONSTRAINT "mkt_cres_recommendation_check" CHECK (((recommendation IS NULL) OR (recommendation = ANY (ARRAY['repeat'::text, 'improve'::text, 'stop'::text, 'reuse'::text])))),
  CONSTRAINT "mkt_cres_spend_nonneg" CHECK (((spend IS NULL) OR (spend >= (0)::numeric))),
  CONSTRAINT "mkt_content_results_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_content_results" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_content_roles" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "content_item_id" uuid NOT NULL,
  "deliverable_id" uuid,
  "user_id" uuid NOT NULL,
  "role_key" text NOT NULL,
  "is_reviewer" boolean NOT NULL DEFAULT false,
  "is_final_approver" boolean NOT NULL DEFAULT false,
  "note" text,
  "created_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_crole_key_check" CHECK ((role_key = ANY (ARRAY['owner'::text, 'writer'::text, 'scriptwriter'::text, 'designer'::text, 'editor'::text, 'videographer'::text, 'photographer'::text, 'presenter'::text, 'voice_over'::text, 'translator'::text, 'strategist'::text, 'reviewer'::text, 'approver'::text, 'publisher'::text, 'other'::text]))),
  CONSTRAINT "mkt_content_roles_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_content_roles" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_content_saved_views" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "name" text NOT NULL,
  "owner_user_id" uuid NOT NULL,
  "is_shared" boolean NOT NULL DEFAULT false,
  "is_default" boolean NOT NULL DEFAULT false,
  "filters" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "view_mode" text NOT NULL DEFAULT 'pipeline'::text,
  "sort_order" integer NOT NULL DEFAULT 100,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_csv_filters_is_object" CHECK ((jsonb_typeof(filters) = 'object'::text)),
  CONSTRAINT "mkt_csv_name_not_blank" CHECK ((btrim(name) <> ''::text)),
  CONSTRAINT "mkt_csv_view_mode_check" CHECK ((view_mode = ANY (ARRAY['pipeline'::text, 'table'::text, 'calendar'::text]))),
  CONSTRAINT "mkt_content_saved_views_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_content_saved_views" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_content_status_history" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "content_item_id" uuid NOT NULL,
  "from_status" text,
  "to_status" text NOT NULL,
  "changed_by_user_id" uuid,
  "changed_at" timestamp with time zone NOT NULL DEFAULT now(),
  "reason" text,
  "version_id" uuid,
  CONSTRAINT "mkt_content_status_history_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_content_status_history" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_content_tasks" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "title" text NOT NULL,
  "task_type" text NOT NULL DEFAULT 'custom'::text,
  "campaign_id" uuid,
  "content_item_id" uuid,
  "scene_id" uuid,
  "slide_id" uuid,
  "project_id" uuid,
  "assigned_user_id" uuid,
  "due_date" date,
  "status" text NOT NULL DEFAULT 'not_started'::text,
  "priority" text NOT NULL DEFAULT 'normal'::text,
  "depends_on_task_id" uuid,
  "blocked_reason" text,
  "sort_order" integer NOT NULL DEFAULT 0,
  "completed_at" timestamp with time zone,
  "created_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "deliverable_id" uuid,
  "reviewer_user_id" uuid,
  "notes" text,
  "attachment_file_id" uuid,
  "skipped_reason" text,
  "template_key" text,
  "step_key" text,
  "artifact_type" text,
  CONSTRAINT "mkt_content_tasks_priority_check" CHECK ((priority = ANY (ARRAY['low'::text, 'normal'::text, 'high'::text, 'urgent'::text]))),
  CONSTRAINT "mkt_content_tasks_status_check" CHECK ((status = ANY (ARRAY['not_started'::text, 'in_progress'::text, 'blocked'::text, 'waiting_review'::text, 'in_review'::text, 'changes_requested'::text, 'completed'::text, 'skipped'::text, 'cancelled'::text]))),
  CONSTRAINT "mkt_content_tasks_task_type_check" CHECK ((task_type = ANY (ARRAY['write_brief'::text, 'write_script'::text, 'approve_script'::text, 'prepare_assets'::text, 'record'::text, 'edit_video'::text, 'review_video'::text, 'revisions'::text, 'write_caption'::text, 'write_copy'::text, 'design_slides'::text, 'review_design'::text, 'approve_final'::text, 'schedule_publication'::text, 'record_performance'::text, 'custom'::text]))),
  CONSTRAINT "mkt_task_skip_needs_reason" CHECK (((status <> 'skipped'::text) OR ((skipped_reason IS NOT NULL) AND (btrim(skipped_reason) <> ''::text)))),
  CONSTRAINT "task_has_a_parent" CHECK (((campaign_id IS NOT NULL) OR (content_item_id IS NOT NULL))),
  CONSTRAINT "task_not_self_dependent" CHECK (((depends_on_task_id IS NULL) OR (depends_on_task_id <> id))),
  CONSTRAINT "mkt_content_tasks_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_content_tasks" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_content_usage" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "content_item_id" uuid NOT NULL,
  "usage_kind" text NOT NULL,
  "campaign_id" uuid,
  "program_id" uuid,
  "initiative_id" uuid,
  "publication_id" uuid,
  "note" text,
  "created_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_cu_exactly_one_target" CHECK (((((((campaign_id IS NOT NULL))::integer + ((program_id IS NOT NULL))::integer) + ((initiative_id IS NOT NULL))::integer) + ((publication_id IS NOT NULL))::integer) = 1)),
  CONSTRAINT "mkt_cu_kind_check" CHECK ((usage_kind = ANY (ARRAY['organic_publication'::text, 'paid_ad'::text, 'campaign'::text, 'program'::text, 'initiative'::text]))),
  CONSTRAINT "mkt_content_usage_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_content_usage" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_content_versions" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "content_item_id" uuid NOT NULL,
  "version_number" integer NOT NULL,
  "version_type" text NOT NULL,
  "payload" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "file_id" uuid,
  "change_summary" text,
  "approval_state" text NOT NULL DEFAULT 'draft'::text,
  "approved_by_user_id" uuid,
  "approved_at" timestamp with time zone,
  "superseded_by" uuid,
  "is_locked" boolean NOT NULL DEFAULT false,
  "created_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "deliverable_id" uuid,
  "owner_user_id" uuid,
  "parent_version_id" uuid,
  "is_stale" boolean NOT NULL DEFAULT false,
  "stale_reason" text,
  "stale_since" timestamp with time zone,
  "review_comment" text,
  CONSTRAINT "mkt_content_versions_approval_state_check" CHECK ((approval_state = ANY (ARRAY['draft'::text, 'pending'::text, 'approved'::text, 'changes_requested'::text, 'rejected'::text, 'superseded'::text]))),
  CONSTRAINT "mkt_content_versions_version_number_check" CHECK ((version_number > 0)),
  CONSTRAINT "mkt_cv_approved_has_approver" CHECK (((approval_state <> 'approved'::text) OR ((approved_by_user_id IS NOT NULL) AND (approved_at IS NOT NULL)))),
  CONSTRAINT "mkt_cv_no_self_parent" CHECK (((parent_version_id IS NULL) OR (parent_version_id <> id))),
  CONSTRAINT "mkt_content_versions_pkey" PRIMARY KEY (id),
  CONSTRAINT "mkt_content_versions_content_item_id_version_type_version_n_key" UNIQUE (content_item_id, version_type, version_number)
);
ALTER TABLE public."mkt_content_versions" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_cv_cost_ledger" (
  "id" bigint NOT NULL DEFAULT nextval('mkt_cv_cost_ledger_id_seq'::regclass),
  "kind" text NOT NULL,
  "video_id" uuid,
  "role" text,
  "provider" text,
  "model" text,
  "cost_usd" numeric NOT NULL DEFAULT 0,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_cv_cost_ledger_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_cv_cost_ledger" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_cv_dup_groups" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "video_id" uuid NOT NULL,
  "group_no" integer NOT NULL,
  "representative_frame_id" uuid,
  "size" integer NOT NULL DEFAULT 1,
  CONSTRAINT "mkt_cv_dup_groups_pkey" PRIMARY KEY (id),
  CONSTRAINT "mkt_cv_dup_groups_video_id_group_no_key" UNIQUE (video_id, group_no)
);
ALTER TABLE public."mkt_cv_dup_groups" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_cv_frames" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "video_id" uuid NOT NULL,
  "shot_id" uuid,
  "frame_no" integer,
  "ts_ms" integer NOT NULL,
  "is_boundary" boolean NOT NULL DEFAULT false,
  "is_keyframe" boolean NOT NULL DEFAULT false,
  "dup_group_id" uuid,
  "phash" text,
  "storage_path" text,
  "public_url" text,
  "width" integer,
  "height" integer,
  "bytes" integer,
  "quality" jsonb,
  "ocr" jsonb,
  "labels" text[] NOT NULL DEFAULT '{}'::text[],
  "embedding" vector(768),
  "analysis" jsonb,
  "described_at" timestamp with time zone,
  "describe_role" jsonb,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_cv_frames_pkey" PRIMARY KEY (id),
  CONSTRAINT "mkt_cv_frames_video_id_ts_ms_key" UNIQUE (video_id, ts_ms)
);
ALTER TABLE public."mkt_cv_frames" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_cv_jobs" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "kind" text NOT NULL,
  "video_id" uuid,
  "frame_id" uuid,
  "params" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "status" text NOT NULL DEFAULT 'queued'::text,
  "priority" integer NOT NULL DEFAULT 100,
  "attempts" integer NOT NULL DEFAULT 0,
  "max_attempts" integer NOT NULL DEFAULT 3,
  "next_run_at" timestamp with time zone NOT NULL DEFAULT now(),
  "worker_id" text,
  "lease_expires_at" timestamp with time zone,
  "error" text,
  "result" jsonb,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "started_at" timestamp with time zone,
  "finished_at" timestamp with time zone,
  CONSTRAINT "mkt_cv_jobs_kind_check" CHECK ((kind = ANY (ARRAY['cv_process'::text, 'cv_analyze'::text, 'cv_describe_frame'::text, 'cv_embed_wassel'::text]))),
  CONSTRAINT "mkt_cv_jobs_status_check" CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'completed'::text, 'failed'::text]))),
  CONSTRAINT "mkt_cv_jobs_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_cv_jobs" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_cv_shots" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "video_id" uuid NOT NULL,
  "shot_no" integer NOT NULL,
  "start_ms" integer NOT NULL,
  "end_ms" integer NOT NULL,
  "duration_ms" integer GENERATED ALWAYS AS ((end_ms - start_ms)) STORED,
  "transition_in" text,
  "transition_out" text,
  "is_static" boolean NOT NULL DEFAULT false,
  "is_micro" boolean NOT NULL DEFAULT false,
  "internal_change" boolean NOT NULL DEFAULT false,
  "edit_pace_local" numeric,
  "representative_frame_id" uuid,
  "keyframe_ids" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "transcript_text" text,
  "transcript_segments" jsonb,
  "ocr_text" text,
  "analysis" jsonb,
  "tags" text[] NOT NULL DEFAULT '{}'::text[],
  "summary" text,
  "embedding_visual" vector(768),
  "embedding_text" vector(1024),
  "search_tsv" tsvector GENERATED ALWAYS AS (to_tsvector('simple'::regconfig, ((((COALESCE(summary, ''::text) || ' '::text) || COALESCE(ocr_text, ''::text)) || ' '::text) || COALESCE(transcript_text, ''::text)))) STORED,
  "analysis_status" text NOT NULL DEFAULT 'pending'::text,
  "analysis_error" text,
  "analysis_cost_usd" numeric NOT NULL DEFAULT 0,
  "analysis_role" jsonb,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_cv_shots_analysis_status_check" CHECK ((analysis_status = ANY (ARRAY['pending'::text, 'done'::text, 'failed'::text]))),
  CONSTRAINT "mkt_cv_shots_transition_in_check" CHECK ((transition_in = ANY (ARRAY['cut'::text, 'fade'::text, 'dissolve'::text, 'graphic'::text, 'start'::text]))),
  CONSTRAINT "mkt_cv_shots_transition_out_check" CHECK ((transition_out = ANY (ARRAY['cut'::text, 'fade'::text, 'dissolve'::text, 'graphic'::text, 'end'::text]))),
  CONSTRAINT "mkt_cv_shots_pkey" PRIMARY KEY (id),
  CONSTRAINT "mkt_cv_shots_video_id_shot_no_key" UNIQUE (video_id, shot_no)
);
ALTER TABLE public."mkt_cv_shots" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_cv_videos" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "content_media_id" uuid,
  "content_post_id" uuid,
  "organization_id" uuid,
  "owner" text NOT NULL DEFAULT 'competitor'::text,
  "wassel_asset_id" uuid,
  "source_url" text,
  "duration_ms" integer,
  "fps" numeric,
  "width" integer,
  "height" integer,
  "status" text NOT NULL DEFAULT 'queued'::text,
  "shot_count" integer NOT NULL DEFAULT 0,
  "frame_count" integer NOT NULL DEFAULT 0,
  "keyframe_count" integer NOT NULL DEFAULT 0,
  "detector_version" text,
  "embedding_version" text,
  "analysis_version" text,
  "ocr_engine" text,
  "structure" jsonb,
  "cost_usd" numeric NOT NULL DEFAULT 0,
  "error" text,
  "processed_at" timestamp with time zone,
  "analyzed_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_cv_videos_owner_check" CHECK ((owner = ANY (ARRAY['competitor'::text, 'wassel'::text]))),
  CONSTRAINT "mkt_cv_videos_status_check" CHECK ((status = ANY (ARRAY['queued'::text, 'processing'::text, 'frames_done'::text, 'analyzing'::text, 'analyzed'::text, 'failed'::text, 'partial'::text]))),
  CONSTRAINT "mkt_cv_videos_pkey" PRIMARY KEY (id),
  CONSTRAINT "mkt_cv_videos_content_media_id_key" UNIQUE (content_media_id)
);
ALTER TABLE public."mkt_cv_videos" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_diagnostics" (
  "check_name" text NOT NULL,
  "status" text NOT NULL,
  "detail" text,
  "latency_ms" integer,
  "checked_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_diagnostics_pkey" PRIMARY KEY (check_name)
);
ALTER TABLE public."mkt_diagnostics" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_discovery_evidence" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "run_id" uuid NOT NULL,
  "organization_id" uuid NOT NULL,
  "source" text NOT NULL,
  "kind" text NOT NULL,
  "platform" text,
  "handle" text,
  "url" text,
  "title" text,
  "snippet" text,
  "extracted" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "screenshot_ref" text,
  "collected_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_discovery_evidence_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_discovery_evidence" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_discovery_queries" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "run_id" uuid NOT NULL,
  "organization_id" uuid NOT NULL,
  "source" text NOT NULL,
  "query" text NOT NULL,
  "result_count" integer NOT NULL DEFAULT 0,
  "executed_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_discovery_queries_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_discovery_queries" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_discovery_runs" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" uuid NOT NULL,
  "status" text NOT NULL DEFAULT 'running'::text,
  "trigger" text,
  "sources_used" text[] NOT NULL DEFAULT '{}'::text[],
  "queries_count" integer NOT NULL DEFAULT 0,
  "evidence_count" integer NOT NULL DEFAULT 0,
  "candidates_count" integer NOT NULL DEFAULT 0,
  "confirmed_count" integer NOT NULL DEFAULT 0,
  "cost_usd" numeric NOT NULL DEFAULT 0,
  "error" text,
  "summary" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "started_at" timestamp with time zone NOT NULL DEFAULT now(),
  "finished_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_discovery_runs_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_discovery_runs" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_goal_measurements" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "goal_id" uuid NOT NULL,
  "value" numeric NOT NULL,
  "measured_at" date NOT NULL DEFAULT CURRENT_DATE,
  "period_start" date,
  "period_end" date,
  "source_key" text,
  "evidence" text,
  "entered_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT "mkt_gm_period_order" CHECK (((period_end IS NULL) OR (period_start IS NULL) OR (period_end >= period_start))),
  CONSTRAINT "mkt_gm_source_key_check" CHECK (((source_key IS NULL) OR (source_key = ANY (ARRAY['crm_leads'::text, 'crm_appointments'::text, 'crm_sales'::text, 'meta_ads'::text, 'tiktok_ads'::text, 'snapchat_ads'::text, 'google_ads'::text, 'instagram_organic'::text, 'tiktok_organic'::text, 'publication_snapshots'::text, 'google_analytics'::text, 'manual_verified'::text, 'other'::text])))),
  CONSTRAINT "mkt_goal_measurements_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_goal_measurements" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_goal_target_periods" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "goal_id" uuid NOT NULL,
  "label" text,
  "period_start" date NOT NULL,
  "period_end" date NOT NULL,
  "target_value" numeric NOT NULL,
  "actual_value" numeric,
  "forecast_value" numeric,
  "notes" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_gtp_period_order" CHECK ((period_end >= period_start)),
  CONSTRAINT "mkt_goal_target_periods_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_goal_target_periods" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_goals" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "plan_id" uuid NOT NULL,
  "parent_goal_id" uuid,
  "goal_class" text NOT NULL,
  "name_ar" text NOT NULL,
  "name_en" text,
  "description" text,
  "metric" text,
  "unit" text,
  "baseline_value" numeric,
  "target_value" numeric,
  "start_date" date,
  "end_date" date,
  "owner_user_id" uuid,
  "measurement_frequency" text,
  "source_of_truth" text,
  "scope" text,
  "status" text NOT NULL DEFAULT 'draft'::text,
  "actual_value" numeric,
  "forecast_value" numeric,
  "result" text,
  "notes" text,
  "assumptions" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "created_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "archived_at" timestamp with time zone,
  "goal_category" text,
  "baseline_date" date,
  "baseline_state" text,
  "aggregation_method" text,
  "source_of_truth_note" text,
  "needs_classification" boolean NOT NULL DEFAULT false,
  "linked_initiative_id" uuid,
  "linked_program_id" uuid,
  "linked_campaign_id" uuid,
  CONSTRAINT "mkt_goal_aggregation_check" CHECK (((aggregation_method IS NULL) OR (aggregation_method = ANY (ARRAY['sum'::text, 'latest'::text, 'average'::text, 'rate'::text, 'min'::text, 'max'::text, 'custom'::text])))),
  CONSTRAINT "mkt_goal_baseline_known_has_value" CHECK (((baseline_state IS DISTINCT FROM 'known'::text) OR (baseline_value IS NOT NULL))),
  CONSTRAINT "mkt_goal_baseline_state_check" CHECK (((baseline_state IS NULL) OR (baseline_state = ANY (ARRAY['known'::text, 'unknown'::text, 'not_applicable'::text])))),
  CONSTRAINT "mkt_goal_category_theme_check" CHECK (((goal_category IS NULL) OR (goal_category = ANY (ARRAY['acquisition'::text, 'conversion'::text, 'brand'::text, 'reach'::text, 'engagement'::text, 'retention'::text, 'efficiency'::text, 'revenue'::text, 'other'::text])))),
  CONSTRAINT "mkt_goal_class_check" CHECK ((goal_class = ANY (ARRAY['outcome'::text, 'kpi'::text, 'output_commitment'::text]))),
  CONSTRAINT "mkt_goal_date_order" CHECK (((end_date IS NULL) OR (start_date IS NULL) OR (end_date >= start_date))),
  CONSTRAINT "mkt_goal_no_self_parent" CHECK (((parent_goal_id IS NULL) OR (parent_goal_id <> id))),
  CONSTRAINT "mkt_goal_one_execution_link" CHECK ((((((linked_initiative_id IS NOT NULL))::integer + ((linked_program_id IS NOT NULL))::integer) + ((linked_campaign_id IS NOT NULL))::integer) <= 1)),
  CONSTRAINT "mkt_goal_result_check" CHECK (((result IS NULL) OR (result = ANY (ARRAY['on_track'::text, 'at_risk'::text, 'off_track'::text])))),
  CONSTRAINT "mkt_goal_source_key_check" CHECK (((source_of_truth IS NULL) OR (source_of_truth = ANY (ARRAY['crm_leads'::text, 'crm_appointments'::text, 'crm_sales'::text, 'meta_ads'::text, 'tiktok_ads'::text, 'snapchat_ads'::text, 'google_ads'::text, 'instagram_organic'::text, 'tiktok_organic'::text, 'publication_snapshots'::text, 'google_analytics'::text, 'manual_verified'::text, 'other'::text])))),
  CONSTRAINT "mkt_goal_status_check" CHECK ((status = ANY (ARRAY['draft'::text, 'active'::text, 'achieved'::text, 'missed'::text, 'abandoned'::text, 'archived'::text]))),
  CONSTRAINT "mkt_goals_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_goals" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_identity_candidates" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" uuid NOT NULL,
  "platform" text NOT NULL,
  "handle" text NOT NULL,
  "account_id" text,
  "url" text,
  "account_class" text NOT NULL DEFAULT 'unknown'::text,
  "score" numeric NOT NULL DEFAULT 0,
  "confidence" text NOT NULL DEFAULT 'low'::text,
  "is_marketplace" boolean NOT NULL DEFAULT false,
  "reasons" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "evidence" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "status" text NOT NULL DEFAULT 'candidate'::text,
  "rejection_reason" text,
  "verification_method" text,
  "discovery_run_id" uuid,
  "first_seen_at" timestamp with time zone NOT NULL DEFAULT now(),
  "last_verified_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_identity_candidates_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_identity_candidates" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_ingestion_runs" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "provider" text NOT NULL,
  "source_account_id" uuid,
  "requested_scope" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "status" text NOT NULL DEFAULT 'running'::text,
  "started_at" timestamp with time zone NOT NULL DEFAULT now(),
  "finished_at" timestamp with time zone,
  "items_received" integer NOT NULL DEFAULT 0,
  "items_inserted" integer NOT NULL DEFAULT 0,
  "items_updated" integer NOT NULL DEFAULT 0,
  "items_skipped" integer NOT NULL DEFAULT 0,
  "errors" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "provider_cost" jsonb,
  "rate_limit_info" jsonb,
  "worker_job_ref" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_ingestion_runs_status_check" CHECK ((status = ANY (ARRAY['running'::text, 'succeeded'::text, 'failed'::text, 'partial'::text, 'cancelled'::text]))),
  CONSTRAINT "mkt_ingestion_runs_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_ingestion_runs" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_initiative_projects" (
  "initiative_id" uuid NOT NULL,
  "project_id" uuid NOT NULL,
  CONSTRAINT "mkt_initiative_projects_pkey" PRIMARY KEY (initiative_id, project_id)
);
ALTER TABLE public."mkt_initiative_projects" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_initiatives" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "plan_id" uuid,
  "primary_goal_id" uuid,
  "name_ar" text NOT NULL,
  "name_en" text,
  "problem_or_opportunity" text,
  "hypothesis" text,
  "target_audiences" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "scope" text,
  "locations" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "property_types" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "channels" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "start_date" date,
  "review_date" date,
  "end_date" date,
  "budget" numeric,
  "owner_user_id" uuid,
  "status" text NOT NULL DEFAULT 'proposed'::text,
  "expected_contribution" text,
  "actual_contribution" text,
  "results" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "lessons" text,
  "decision" text,
  "decision_note" text,
  "decided_at" timestamp with time zone,
  "needs_classification" boolean NOT NULL DEFAULT false,
  "created_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "archived_at" timestamp with time zone,
  CONSTRAINT "mkt_init_active_complete" CHECK (((status <> 'active'::text) OR ((plan_id IS NOT NULL) AND (primary_goal_id IS NOT NULL) AND (owner_user_id IS NOT NULL)))),
  CONSTRAINT "mkt_init_date_order" CHECK (((end_date IS NULL) OR (start_date IS NULL) OR (end_date >= start_date))),
  CONSTRAINT "mkt_init_decision_check" CHECK (((decision IS NULL) OR (decision = ANY (ARRAY['continue'::text, 'change'::text, 'scale'::text, 'pause'::text, 'stop'::text])))),
  CONSTRAINT "mkt_init_status_check" CHECK ((status = ANY (ARRAY['proposed'::text, 'active'::text, 'paused'::text, 'completed'::text, 'cancelled'::text, 'archived'::text]))),
  CONSTRAINT "mkt_initiatives_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_initiatives" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_insights" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "kind" text NOT NULL,
  "severity" text NOT NULL DEFAULT 'info'::text,
  "organization_id" uuid,
  "project_id" uuid,
  "campaign_id" uuid,
  "title" text NOT NULL,
  "body" text,
  "evidence" jsonb,
  "dedup_key" text NOT NULL,
  "generated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "dismissed" boolean NOT NULL DEFAULT false,
  "campaign_scope" text,
  CONSTRAINT "mkt_insights_campaign_scope_check" CHECK (((campaign_scope IS NULL) OR (campaign_scope = ANY (ARRAY['cross_platform'::text, 'paid'::text])))),
  CONSTRAINT "mkt_insights_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_insights" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_intelligence_actions" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "source_type" text NOT NULL,
  "source_id" uuid NOT NULL,
  "action_type" text NOT NULL,
  "content_item_id" uuid,
  "campaign_id" uuid,
  "note" text,
  "created_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_intelligence_actions_action_type_check" CHECK ((action_type = ANY (ARRAY['create_content'::text, 'create_campaign'::text, 'add_reference'::text, 'add_hook'::text, 'add_offer'::text, 'assign_review'::text, 'dismiss'::text]))),
  CONSTRAINT "mkt_intelligence_actions_source_type_check" CHECK ((source_type = ANY (ARRAY['insight'::text, 'content_post'::text, 'paid_ad'::text, 'observed_fact'::text, 'organization'::text, 'manual'::text]))),
  CONSTRAINT "mkt_intelligence_actions_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_intelligence_actions" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_internal_campaign_members" (
  "campaign_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "role_in_campaign" text NOT NULL DEFAULT 'member'::text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_internal_campaign_members_role_in_campaign_check" CHECK ((role_in_campaign = ANY (ARRAY['owner'::text, 'manager'::text, 'writer'::text, 'designer'::text, 'editor'::text, 'publisher'::text, 'reviewer'::text, 'member'::text]))),
  CONSTRAINT "mkt_internal_campaign_members_pkey" PRIMARY KEY (campaign_id, user_id)
);
ALTER TABLE public."mkt_internal_campaign_members" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_internal_campaign_projects" (
  "campaign_id" uuid NOT NULL,
  "project_id" uuid NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_internal_campaign_projects_pkey" PRIMARY KEY (campaign_id, project_id)
);
ALTER TABLE public."mkt_internal_campaign_projects" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_internal_campaigns" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "code" text NOT NULL,
  "name_ar" text NOT NULL,
  "name_en" text,
  "campaign_type" text,
  "status" text NOT NULL DEFAULT 'draft'::text,
  "channel_mix" text NOT NULL DEFAULT 'organic'::text,
  "priority" text NOT NULL DEFAULT 'normal'::text,
  "start_date" date,
  "end_date" date,
  "owner_user_id" uuid,
  "objective" text,
  "target_audience" text,
  "main_message" text,
  "positioning" text,
  "offer" text,
  "content_pillars" text[] NOT NULL DEFAULT '{}'::text[],
  "hooks" text[] NOT NULL DEFAULT '{}'::text[],
  "cta" text,
  "landing_url" text,
  "target_leads" integer,
  "target_appointments" integer,
  "target_sales" integer,
  "target_revenue" numeric,
  "budget" numeric,
  "target_cpl" numeric,
  "target_cpa" numeric,
  "target_roas" numeric,
  "created_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "archived_at" timestamp with time zone,
  "plan_id" uuid,
  "initiative_id" uuid,
  "program_id" uuid,
  "primary_goal_id" uuid,
  "campaign_class" text,
  "funnel_stage" text,
  "deliverables" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "actual_results" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "lessons" text,
  "decision" text,
  "decision_note" text,
  "decided_at" timestamp with time zone,
  "needs_classification" boolean NOT NULL DEFAULT false,
  "period_override_reason" text,
  "period_override_by_user_id" uuid,
  "period_override_at" timestamp with time zone,
  "budget_kind" text,
  "conversion_objective" text,
  "tracking_template" text,
  "locations" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "property_types" jsonb NOT NULL DEFAULT '[]'::jsonb,
  CONSTRAINT "campaign_dates_ordered" CHECK (((end_date IS NULL) OR (start_date IS NULL) OR (end_date >= start_date))),
  CONSTRAINT "mkt_camp_active_complete" CHECK (((status <> 'active'::text) OR ((plan_id IS NOT NULL) AND (primary_goal_id IS NOT NULL) AND (owner_user_id IS NOT NULL) AND (campaign_class IS NOT NULL) AND (start_date IS NOT NULL) AND (end_date IS NOT NULL)))),
  CONSTRAINT "mkt_camp_budget_kind_check" CHECK (((budget_kind IS NULL) OR (budget_kind = ANY (ARRAY['daily'::text, 'lifetime'::text])))),
  CONSTRAINT "mkt_camp_class_check" CHECK (((campaign_class IS NULL) OR (campaign_class = ANY (ARRAY['organic'::text, 'paid'::text])))),
  CONSTRAINT "mkt_camp_decision_check" CHECK (((decision IS NULL) OR (decision = ANY (ARRAY['continue'::text, 'change'::text, 'scale'::text, 'pause'::text, 'stop'::text])))),
  CONSTRAINT "mkt_camp_funnel_check" CHECK (((funnel_stage IS NULL) OR (funnel_stage = ANY (ARRAY['awareness'::text, 'consideration'::text, 'decision'::text, 'retention'::text])))),
  CONSTRAINT "mkt_internal_campaigns_budget_check" CHECK (((budget IS NULL) OR (budget >= (0)::numeric))),
  CONSTRAINT "mkt_internal_campaigns_campaign_type_check" CHECK (((campaign_type IS NULL) OR (campaign_type = ANY (ARRAY['project_launch'::text, 'promotional_offer'::text, 'awareness'::text, 'lead_generation'::text, 'retargeting'::text, 'construction_update'::text, 'investor'::text, 'seasonal'::text, 'custom'::text])))),
  CONSTRAINT "mkt_internal_campaigns_channel_mix_check" CHECK ((channel_mix = ANY (ARRAY['organic'::text, 'paid'::text, 'both'::text]))),
  CONSTRAINT "mkt_internal_campaigns_priority_check" CHECK ((priority = ANY (ARRAY['low'::text, 'normal'::text, 'high'::text, 'urgent'::text]))),
  CONSTRAINT "mkt_internal_campaigns_status_check" CHECK ((status = ANY (ARRAY['draft'::text, 'planned'::text, 'active'::text, 'paused'::text, 'completed'::text, 'cancelled'::text, 'archived'::text]))),
  CONSTRAINT "mkt_internal_campaigns_target_appointments_check" CHECK (((target_appointments IS NULL) OR (target_appointments >= 0))),
  CONSTRAINT "mkt_internal_campaigns_target_leads_check" CHECK (((target_leads IS NULL) OR (target_leads >= 0))),
  CONSTRAINT "mkt_internal_campaigns_target_revenue_check" CHECK (((target_revenue IS NULL) OR (target_revenue >= (0)::numeric))),
  CONSTRAINT "mkt_internal_campaigns_target_sales_check" CHECK (((target_sales IS NULL) OR (target_sales >= 0))),
  CONSTRAINT "mkt_internal_campaigns_pkey" PRIMARY KEY (id),
  CONSTRAINT "mkt_internal_campaigns_code_key" UNIQUE (code)
);
ALTER TABLE public."mkt_internal_campaigns" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_landing_pages" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "canonical_url" text NOT NULL,
  "destination_domain" text,
  "project_id" uuid,
  "organization_id" uuid,
  "ad_count" integer NOT NULL DEFAULT 0,
  "first_seen_at" timestamp with time zone NOT NULL DEFAULT now(),
  "last_seen_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_landing_pages_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_landing_pages" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_lead_attributions" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "client_id" uuid,
  "followup_id" uuid,
  "appointment_id" uuid,
  "reservation_id" uuid,
  "project_id" uuid,
  "campaign_id" uuid,
  "content_item_id" uuid,
  "publication_id" uuid,
  "paid_ad_id" uuid,
  "platform" text,
  "social_account_id" uuid,
  "utm_source" text,
  "utm_medium" text,
  "utm_campaign" text,
  "utm_content" text,
  "utm_term" text,
  "touch_type" text NOT NULL DEFAULT 'unknown'::text,
  "attribution_type" text NOT NULL DEFAULT 'unknown'::text,
  "confidence" numeric,
  "lead_at" timestamp with time zone,
  "revenue" numeric,
  "created_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "attribution_has_marketing_side" CHECK (((campaign_id IS NOT NULL) OR (content_item_id IS NOT NULL) OR (publication_id IS NOT NULL) OR (paid_ad_id IS NOT NULL))),
  CONSTRAINT "mkt_lead_attributions_attribution_type_check" CHECK ((attribution_type = ANY (ARRAY['utm'::text, 'platform_lead_form'::text, 'manual_confirmed'::text, 'inferred'::text, 'unknown'::text]))),
  CONSTRAINT "mkt_lead_attributions_confidence_check" CHECK (((confidence IS NULL) OR ((confidence >= (0)::numeric) AND (confidence <= (1)::numeric)))),
  CONSTRAINT "mkt_lead_attributions_revenue_check" CHECK (((revenue IS NULL) OR (revenue >= (0)::numeric))),
  CONSTRAINT "mkt_lead_attributions_touch_type_check" CHECK ((touch_type = ANY (ARRAY['first'::text, 'last'::text, 'multi'::text, 'unknown'::text]))),
  CONSTRAINT "mkt_lead_attributions_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_lead_attributions" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_metric_daily" (
  "day" date NOT NULL,
  "metric" text NOT NULL,
  "provider" text NOT NULL DEFAULT 'all'::text,
  "value" numeric NOT NULL DEFAULT 0,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_metric_daily_pkey" PRIMARY KEY (day, metric, provider)
);
ALTER TABLE public."mkt_metric_daily" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_metric_snapshots" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "subject_type" text NOT NULL,
  "subject_id" uuid NOT NULL,
  "captured_at" timestamp with time zone NOT NULL DEFAULT now(),
  "metrics" jsonb NOT NULL,
  "provider" text,
  "raw_ref" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_metric_snapshots_subject_type_check" CHECK ((subject_type = ANY (ARRAY['post'::text, 'ad'::text, 'account'::text]))),
  CONSTRAINT "mkt_metric_snapshots_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_metric_snapshots" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_mgmt_alerts" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "kind" text NOT NULL,
  "severity" text NOT NULL DEFAULT 'warning'::text,
  "title_ar" text NOT NULL,
  "title_en" text NOT NULL,
  "body_ar" text,
  "body_en" text,
  "target_type" text NOT NULL,
  "target_id" uuid NOT NULL,
  "evidence" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "dedup_key" text NOT NULL,
  "generated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "resolved_at" timestamp with time zone,
  "dismissed" boolean NOT NULL DEFAULT false,
  CONSTRAINT "mkt_mgmt_alerts_severity_check" CHECK ((severity = ANY (ARRAY['info'::text, 'warning'::text, 'critical'::text]))),
  CONSTRAINT "mkt_mgmt_alerts_target_type_check" CHECK ((target_type = ANY (ARRAY['content_item'::text, 'campaign'::text, 'publication'::text, 'project'::text, 'task'::text, 'asset'::text, 'user'::text, 'strategy'::text, 'plan'::text, 'goal'::text, 'initiative'::text, 'program'::text, 'channel_plan'::text, 'platform_campaign'::text, 'ad'::text]))),
  CONSTRAINT "mkt_mgmt_alerts_pkey" PRIMARY KEY (id),
  CONSTRAINT "mkt_mgmt_alerts_dedup_key_key" UNIQUE (dedup_key)
);
ALTER TABLE public."mkt_mgmt_alerts" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_mgmt_comments" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "target_type" text NOT NULL,
  "target_id" uuid NOT NULL,
  "body" text NOT NULL,
  "author_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "resolved_at" timestamp with time zone,
  "resolved_by_user_id" uuid,
  CONSTRAINT "mkt_mgmt_comments_body_check" CHECK ((length(btrim(body)) > 0)),
  CONSTRAINT "mkt_mgmt_comments_target_type_check" CHECK ((target_type = ANY (ARRAY['content_item'::text, 'version'::text, 'scene'::text, 'slide'::text, 'asset'::text, 'publication'::text, 'campaign'::text, 'task'::text]))),
  CONSTRAINT "mkt_mgmt_comments_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_mgmt_comments" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_notifications" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "insight_id" uuid,
  "kind" text NOT NULL,
  "organization_id" uuid,
  "project_id" uuid,
  "payload" jsonb,
  "dedup_key" text NOT NULL,
  "status" text NOT NULL DEFAULT 'pending'::text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_notifications_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'sent'::text, 'suppressed'::text]))),
  CONSTRAINT "mkt_notifications_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_notifications" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_observed_facts" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "fact_type" text NOT NULL,
  "value_text" text NOT NULL,
  "value_num" numeric,
  "value_unit" text,
  "value_date" date,
  "normalized_key" text,
  "organization_id" uuid,
  "project_id" uuid,
  "campaign_id" uuid,
  "source_type" text NOT NULL,
  "source_id" uuid NOT NULL,
  "content_post_id" uuid,
  "paid_ad_id" uuid,
  "extractor" text NOT NULL,
  "extractor_version" text,
  "confidence" numeric NOT NULL DEFAULT 0.5,
  "observed_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_observed_facts_confidence_check" CHECK (((confidence >= (0)::numeric) AND (confidence <= (1)::numeric))),
  CONSTRAINT "mkt_observed_facts_extractor_check" CHECK ((extractor = ANY (ARRAY['ocr'::text, 'caption'::text, 'transcript'::text, 'skill'::text, 'deterministic'::text, 'manual'::text]))),
  CONSTRAINT "mkt_observed_facts_source_check" CHECK ((source_type = ANY (ARRAY['content_post'::text, 'paid_ad'::text, 'visual_text'::text, 'transcript'::text, 'landing_page'::text, 'enrichment'::text]))),
  CONSTRAINT "mkt_observed_facts_type_check" CHECK ((fact_type = ANY (ARRAY['price'::text, 'price_per_m2'::text, 'payment_plan'::text, 'down_payment'::text, 'offer'::text, 'discount'::text, 'unit_type'::text, 'bedrooms'::text, 'bathrooms'::text, 'area'::text, 'district'::text, 'city'::text, 'location'::text, 'phone'::text, 'url'::text, 'cta'::text, 'delivery_date'::text, 'financing'::text, 'project_name'::text, 'developer_name'::text, 'amenity'::text, 'selling_point'::text, 'audience'::text, 'content_type'::text, 'objective'::text, 'campaign_message'::text, 'language'::text]))),
  CONSTRAINT "mkt_observed_facts_pkey" PRIMARY KEY (id),
  CONSTRAINT "mkt_observed_facts_unique" UNIQUE (source_type, source_id, fact_type, normalized_key, extractor)
);
ALTER TABLE public."mkt_observed_facts" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_ops_alerts" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "kind" text NOT NULL,
  "severity" text NOT NULL DEFAULT 'warning'::text,
  "subject_type" text,
  "subject_id" text,
  "title" text NOT NULL,
  "body" text,
  "evidence" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "dedup_key" text NOT NULL,
  "status" text NOT NULL DEFAULT 'open'::text,
  "occurrences" integer NOT NULL DEFAULT 1,
  "first_seen_at" timestamp with time zone NOT NULL DEFAULT now(),
  "last_seen_at" timestamp with time zone NOT NULL DEFAULT now(),
  "acknowledged_by" uuid,
  "acknowledged_at" timestamp with time zone,
  "resolved_at" timestamp with time zone,
  CONSTRAINT "mkt_ops_alerts_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_ops_alerts" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_ops_heartbeats" (
  "component" text NOT NULL,
  "last_beat_at" timestamp with time zone NOT NULL DEFAULT now(),
  "detail" jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT "mkt_ops_heartbeats_pkey" PRIMARY KEY (component)
);
ALTER TABLE public."mkt_ops_heartbeats" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_org_platform_research" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" uuid NOT NULL,
  "platform" text NOT NULL,
  "state" text NOT NULL,
  "account_id" uuid,
  "candidate_url" text,
  "evidence" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "confidence" numeric,
  "researched_at" timestamp with time zone,
  "researched_by" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_org_platform_research_state_check" CHECK ((state = ANY (ARRAY['found_configured'::text, 'found_not_relevant'::text, 'found_duplicate'::text, 'found_private'::text, 'found_inaccessible'::text, 'not_found'::text, 'search_failed'::text, 'manual_review'::text, 'platform_unsupported'::text, 'not_applicable'::text, 'not_researched'::text]))),
  CONSTRAINT "mkt_org_platform_research_pkey" PRIMARY KEY (id),
  CONSTRAINT "mkt_org_platform_research_organization_id_platform_key" UNIQUE (organization_id, platform)
);
ALTER TABLE public."mkt_org_platform_research" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_organizations" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "org_type" text NOT NULL DEFAULT 'marketer'::text,
  "name_ar" text,
  "name_en" text,
  "website" text,
  "developer_record_id" uuid,
  "hq_city" text,
  "followers_cached" integer,
  "status" text NOT NULL DEFAULT 'active'::text,
  "metadata" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "meta_page_id" text,
  "meta_advertiser_id" text,
  "meta_page_url" text,
  "meta_display_name" text,
  "meta_verification" jsonb,
  "meta_confirmed" boolean NOT NULL DEFAULT false,
  "meta_candidates" jsonb,
  "meta_confirmed_at" timestamp with time zone,
  "meta_discovery_confidence" text,
  "meta_confirmation_evidence" jsonb,
  CONSTRAINT "mkt_organizations_org_type_check" CHECK ((org_type = ANY (ARRAY['developer'::text, 'marketer'::text, 'agency'::text, 'influencer'::text, 'internal'::text, 'publisher'::text]))),
  CONSTRAINT "mkt_organizations_status_check" CHECK ((status = ANY (ARRAY['active'::text, 'inactive'::text, 'archived'::text]))),
  CONSTRAINT "mkt_organizations_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_organizations" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_paid_ads" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "platform" text NOT NULL,
  "external_ad_id" text NOT NULL,
  "organization_id" uuid,
  "advertiser_name" text,
  "creative_media_ref" text,
  "creative_type" text,
  "headline" text,
  "body" text,
  "cta" text,
  "landing_url" text,
  "platform_started_at" timestamp with time zone,
  "first_seen_at" timestamp with time zone NOT NULL DEFAULT now(),
  "last_seen_at" timestamp with time zone NOT NULL DEFAULT now(),
  "is_active" boolean NOT NULL DEFAULT true,
  "reach_info" jsonb,
  "providers" text[] NOT NULL DEFAULT '{}'::text[],
  "raw_ref" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "description" text,
  "languages" text[] NOT NULL DEFAULT '{}'::text[],
  "platform_ended_at" timestamp with time zone,
  "creative_file_id" uuid,
  "creative_stored_url" text,
  "creative_original_url" text,
  "creative_fingerprint" text,
  "creative_phash" text,
  "campaign_id" uuid,
  "landing_page_id" uuid,
  "reach_lower" bigint,
  "reach_upper" bigint,
  "impressions_lower" bigint,
  "impressions_upper" bigint,
  "spend_lower" numeric,
  "spend_upper" numeric,
  "spend_currency" text,
  "active_days" integer,
  CONSTRAINT "mkt_paid_ads_platform_check" CHECK ((platform = ANY (ARRAY['meta'::text, 'tiktok'::text, 'snapchat'::text]))),
  CONSTRAINT "mkt_paid_ads_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_paid_ads" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_performance_snapshots" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "publication_id" uuid,
  "campaign_id" uuid,
  "platform" text,
  "channel" text,
  "captured_at" timestamp with time zone NOT NULL DEFAULT now(),
  "source" text NOT NULL DEFAULT 'manual'::text,
  "metrics" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "collection_status" text NOT NULL DEFAULT 'collected'::text,
  "error" text,
  "confidence" numeric,
  "created_by_user_id" uuid,
  "deliverable_id" uuid,
  "content_item_id" uuid,
  CONSTRAINT "mkt_performance_snapshots_channel_check" CHECK (((channel IS NULL) OR (channel = ANY (ARRAY['organic'::text, 'paid'::text])))),
  CONSTRAINT "mkt_performance_snapshots_collection_status_check" CHECK ((collection_status = ANY (ARRAY['collected'::text, 'partial'::text, 'not_available'::text, 'not_measurable'::text, 'not_attempted'::text, 'failed'::text, 'awaiting_data'::text]))),
  CONSTRAINT "mkt_performance_snapshots_confidence_check" CHECK (((confidence IS NULL) OR ((confidence >= (0)::numeric) AND (confidence <= (1)::numeric)))),
  CONSTRAINT "mkt_performance_snapshots_source_check" CHECK ((source = ANY (ARRAY['manual'::text, 'platform_api'::text, 'import'::text, 'estimated'::text]))),
  CONSTRAINT "snapshot_has_subject" CHECK (((publication_id IS NOT NULL) OR (campaign_id IS NOT NULL))),
  CONSTRAINT "mkt_performance_snapshots_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_performance_snapshots" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_plan_projects" (
  "plan_id" uuid NOT NULL,
  "project_id" uuid NOT NULL,
  CONSTRAINT "mkt_plan_projects_pkey" PRIMARY KEY (plan_id, project_id)
);
ALTER TABLE public."mkt_plan_projects" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_plan_strategy_links" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "plan_id" uuid NOT NULL,
  "from_strategy_version_id" uuid,
  "to_strategy_version_id" uuid,
  "plan_status_at_change" text,
  "reason" text,
  "changed_by_user_id" uuid,
  "changed_at" timestamp with time zone NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT "mkt_plan_strategy_links_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_plan_strategy_links" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_plans" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "plan_type" text NOT NULL,
  "parent_plan_id" uuid,
  "strategy_version_id" uuid,
  "name_ar" text NOT NULL,
  "name_en" text,
  "summary_ar" text,
  "summary_en" text,
  "status" text NOT NULL DEFAULT 'draft'::text,
  "period_start" date NOT NULL,
  "period_end" date NOT NULL,
  "priorities" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "budget" numeric,
  "channel_budgets" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "team_capacity" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "production_capacity" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "priority_audiences" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "priority_locations" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "property_types" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "assumptions" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "risks" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "dependencies" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "review_frequency" text,
  "owner_user_id" uuid,
  "approver_user_id" uuid,
  "approved_at" timestamp with time zone,
  "needs_classification" boolean NOT NULL DEFAULT false,
  "is_migration_holder" boolean NOT NULL DEFAULT false,
  "created_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "archived_at" timestamp with time zone,
  CONSTRAINT "mkt_plan_active_needs_strategy" CHECK (((status <> ALL (ARRAY['approved'::text, 'active'::text])) OR (strategy_version_id IS NOT NULL))),
  CONSTRAINT "mkt_plan_no_self_parent" CHECK (((parent_plan_id IS NULL) OR (parent_plan_id <> id))),
  CONSTRAINT "mkt_plan_period_order" CHECK ((period_end >= period_start)),
  CONSTRAINT "mkt_plan_status_check" CHECK ((status = ANY (ARRAY['draft'::text, 'in_review'::text, 'approved'::text, 'active'::text, 'completed'::text, 'cancelled'::text, 'archived'::text]))),
  CONSTRAINT "mkt_plan_type_check" CHECK ((plan_type = ANY (ARRAY['annual'::text, 'quarterly'::text, 'monthly'::text, 'project'::text, 'custom'::text]))),
  CONSTRAINT "mkt_plans_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_plans" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_platform_campaigns" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "campaign_id" uuid NOT NULL,
  "platform" text NOT NULL,
  "name" text NOT NULL,
  "platform_config" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "config_schema_version" integer NOT NULL DEFAULT 1,
  "objective" text,
  "budget" numeric,
  "budget_kind" text,
  "start_date" date,
  "end_date" date,
  "destination_url" text,
  "conversion_event" text,
  "tracking_template" text,
  "status" text NOT NULL DEFAULT 'draft'::text,
  "external_id" text,
  "owner_user_id" uuid,
  "created_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_pc_budget_kind_check" CHECK (((budget_kind IS NULL) OR (budget_kind = ANY (ARRAY['daily'::text, 'lifetime'::text])))),
  CONSTRAINT "mkt_pc_date_order" CHECK (((end_date IS NULL) OR (start_date IS NULL) OR (end_date >= start_date))),
  CONSTRAINT "mkt_pc_platform_check" CHECK ((platform = ANY (ARRAY['meta'::text, 'instagram'::text, 'facebook'::text, 'tiktok'::text, 'snapchat'::text, 'google'::text, 'youtube'::text, 'x'::text, 'linkedin'::text]))),
  CONSTRAINT "mkt_pc_status_check" CHECK ((status = ANY (ARRAY['draft'::text, 'scheduled'::text, 'active'::text, 'paused'::text, 'completed'::text, 'cancelled'::text]))),
  CONSTRAINT "mkt_platform_campaigns_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_platform_campaigns" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_post_details" (
  "content_item_id" uuid NOT NULL,
  "post_type" text,
  "headline" text,
  "design_instructions" text,
  "visual_style" text,
  "dimensions" text,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_post_details_post_type_check" CHECK (((post_type IS NULL) OR (post_type = ANY (ARRAY['static_image'::text, 'carousel'::text, 'infographic'::text, 'quote'::text, 'comparison'::text, 'floor_plan'::text, 'project_features'::text, 'offer'::text, 'educational'::text, 'testimonial'::text, 'announcement'::text, 'custom'::text])))),
  CONSTRAINT "mkt_post_details_pkey" PRIMARY KEY (content_item_id)
);
ALTER TABLE public."mkt_post_details" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_programs" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "plan_id" uuid,
  "initiative_id" uuid,
  "primary_goal_id" uuid,
  "name_ar" text NOT NULL,
  "name_en" text,
  "purpose" text,
  "target_audience" text,
  "content_pillars" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "platforms" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "accounts" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "formats" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "cadence" text,
  "commitment_count" integer,
  "commitment_unit" text,
  "kpi_targets" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "owner_user_id" uuid,
  "review_frequency" text,
  "status" text NOT NULL DEFAULT 'draft'::text,
  "start_date" date,
  "performance" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "lessons" text,
  "decision" text,
  "decision_note" text,
  "decided_at" timestamp with time zone,
  "needs_classification" boolean NOT NULL DEFAULT false,
  "created_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "archived_at" timestamp with time zone,
  "output_type" text,
  "every_n_periods" integer,
  CONSTRAINT "mkt_prog_active_complete" CHECK (((status <> 'active'::text) OR ((plan_id IS NOT NULL) AND (primary_goal_id IS NOT NULL) AND (owner_user_id IS NOT NULL)))),
  CONSTRAINT "mkt_prog_commitment_pair" CHECK (((commitment_count IS NULL) = (commitment_unit IS NULL))),
  CONSTRAINT "mkt_prog_commitment_positive" CHECK (((commitment_count IS NULL) OR (commitment_count > 0))),
  CONSTRAINT "mkt_prog_commitment_unit_check" CHECK (((commitment_unit IS NULL) OR (commitment_unit = ANY (ARRAY['day'::text, 'week'::text, 'month'::text, 'quarter'::text])))),
  CONSTRAINT "mkt_prog_decision_check" CHECK (((decision IS NULL) OR (decision = ANY (ARRAY['continue'::text, 'change'::text, 'scale'::text, 'pause'::text, 'stop'::text])))),
  CONSTRAINT "mkt_prog_every_n_positive" CHECK (((every_n_periods IS NULL) OR (every_n_periods > 0))),
  CONSTRAINT "mkt_prog_status_check" CHECK ((status = ANY (ARRAY['draft'::text, 'active'::text, 'paused'::text, 'retired'::text, 'archived'::text]))),
  CONSTRAINT "mkt_programs_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_programs" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_project_coverage" (
  "project_id" uuid NOT NULL,
  "developer_org_id" uuid,
  "developer_resolved" boolean NOT NULL DEFAULT false,
  "developer_evidence" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "project_aliases" text[] NOT NULL DEFAULT '{}'::text[],
  "developer_aliases" text[] NOT NULL DEFAULT '{}'::text[],
  "platforms_researched" text[] NOT NULL DEFAULT '{}'::text[],
  "accounts_found" integer NOT NULL DEFAULT 0,
  "accounts_configured" integer NOT NULL DEFAULT 0,
  "marketers_found" integer NOT NULL DEFAULT 0,
  "coverage_state" text NOT NULL DEFAULT 'not_researched'::text,
  "coverage_limitations" text,
  "last_audited_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_project_coverage_coverage_state_check" CHECK ((coverage_state = ANY (ARRAY['not_researched'::text, 'research_in_progress'::text, 'accounts_not_found'::text, 'accounts_configured'::text, 'backfill_in_progress'::text, 'monitoring_active'::text, 'partial_coverage'::text, 'sufficient_coverage'::text, 'blocked'::text, 'manual_review'::text]))),
  CONSTRAINT "mkt_project_coverage_pkey" PRIMARY KEY (project_id)
);
ALTER TABLE public."mkt_project_coverage" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_project_marketing_state" (
  "project_id" uuid NOT NULL,
  "post_count" integer NOT NULL DEFAULT 0,
  "ad_count" integer NOT NULL DEFAULT 0,
  "platform_count" integer NOT NULL DEFAULT 0,
  "platforms" text[] NOT NULL DEFAULT '{}'::text[],
  "org_count" integer NOT NULL DEFAULT 0,
  "campaign_count" integer NOT NULL DEFAULT 0,
  "active_campaign_count" integer NOT NULL DEFAULT 0,
  "fact_count" integer NOT NULL DEFAULT 0,
  "min_advertised_price" numeric,
  "max_advertised_price" numeric,
  "first_activity_at" timestamp with time zone,
  "last_activity_at" timestamp with time zone,
  "computed_at" timestamp with time zone NOT NULL DEFAULT now(),
  "candidate_post_count" integer NOT NULL DEFAULT 0,
  CONSTRAINT "mkt_project_marketing_state_pkey" PRIMARY KEY (project_id)
);
ALTER TABLE public."mkt_project_marketing_state" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_project_organizations" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "project_id" uuid NOT NULL,
  "organization_id" uuid NOT NULL,
  "relationship_type" text NOT NULL DEFAULT 'observed_marketer'::text,
  "first_observed_at" timestamp with time zone NOT NULL DEFAULT now(),
  "last_observed_at" timestamp with time zone NOT NULL DEFAULT now(),
  "confidence" numeric,
  "evidence" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "human_confirmed" boolean NOT NULL DEFAULT false,
  "confirmed_by" uuid,
  "confirmed_at" timestamp with time zone,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_project_organizations_relationship_type_check" CHECK ((relationship_type = ANY (ARRAY['developer'::text, 'authorized_marketer'::text, 'observed_marketer'::text, 'internal_marketer'::text, 'former_marketer'::text]))),
  CONSTRAINT "mkt_project_organizations_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_project_organizations" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_providers" (
  "provider_key" text NOT NULL,
  "display_name" text NOT NULL,
  "is_enabled" boolean NOT NULL DEFAULT true,
  "health_status" text NOT NULL DEFAULT 'not_configured'::text,
  "health_detail" text,
  "last_checked_at" timestamp with time zone,
  "config" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "max_concurrency" integer NOT NULL DEFAULT 2,
  "max_backfill_posts" integer NOT NULL DEFAULT 200,
  "paused_until" timestamp with time zone,
  "pause_reason" text,
  CONSTRAINT "mkt_providers_health_status_check" CHECK ((health_status = ANY (ARRAY['not_configured'::text, 'connected'::text, 'auth_failed'::text, 'rate_limited'::text, 'unavailable'::text, 'config_invalid'::text, 'budget_exhausted'::text]))),
  CONSTRAINT "mkt_providers_pkey" PRIMARY KEY (provider_key)
);
ALTER TABLE public."mkt_providers" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_publications" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "content_item_id" uuid NOT NULL,
  "version_id" uuid,
  "platform" text NOT NULL,
  "social_account_id" uuid,
  "project_id" uuid,
  "campaign_id" uuid,
  "channel" text NOT NULL DEFAULT 'organic'::text,
  "scheduled_for" timestamp with time zone,
  "published_at" timestamp with time zone,
  "status" text NOT NULL DEFAULT 'draft'::text,
  "caption" text,
  "hashtags" text[] NOT NULL DEFAULT '{}'::text[],
  "asset_file_id" uuid,
  "published_url" text,
  "platform_post_id" text,
  "publish_method" text NOT NULL DEFAULT 'manual'::text,
  "error_message" text,
  "retry_count" integer NOT NULL DEFAULT 0,
  "created_by_user_id" uuid,
  "published_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "deliverable_id" uuid,
  "locked_copy_version_id" uuid,
  "locked_media_version_id" uuid,
  "first_comment" text,
  "destination_url" text,
  "utm" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "ad_id" uuid,
  "scheduled_timezone" text NOT NULL DEFAULT 'Asia/Riyadh'::text,
  CONSTRAINT "mkt_publications_channel_check" CHECK ((channel = ANY (ARRAY['organic'::text, 'paid'::text]))),
  CONSTRAINT "mkt_publications_platform_check" CHECK ((platform = ANY (ARRAY['instagram'::text, 'tiktok'::text, 'youtube'::text, 'snapchat'::text, 'x'::text, 'facebook'::text, 'linkedin'::text, 'whatsapp'::text, 'website'::text]))),
  CONSTRAINT "mkt_publications_publish_method_check" CHECK ((publish_method = ANY (ARRAY['manual'::text, 'api'::text, 'scheduled_api'::text]))),
  CONSTRAINT "mkt_publications_retry_count_check" CHECK ((retry_count >= 0)),
  CONSTRAINT "mkt_publications_status_check" CHECK ((status = ANY (ARRAY['draft'::text, 'ready'::text, 'scheduled'::text, 'publishing'::text, 'published'::text, 'failed'::text, 'cancelled'::text, 'removed'::text, 'unknown'::text]))),
  CONSTRAINT "published_needs_timestamp" CHECK (((status <> 'published'::text) OR (published_at IS NOT NULL))),
  CONSTRAINT "mkt_publications_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_publications" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_raw_assets" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "file_id" uuid,
  "asset_name" text NOT NULL,
  "asset_type" text NOT NULL DEFAULT 'custom'::text,
  "project_id" uuid,
  "unit_id" uuid,
  "developer_org_id" uuid,
  "campaign_id" uuid,
  "location" text,
  "subject" text,
  "recorded_at" date,
  "recorded_by_user_id" uuid,
  "uploaded_by_user_id" uuid,
  "orientation" text,
  "width" integer,
  "height" integer,
  "duration_ms" integer,
  "size_bytes" bigint,
  "mime_type" text,
  "usage_rights" text,
  "rights_expires_at" date,
  "quality_rating" smallint,
  "people" text[] NOT NULL DEFAULT '{}'::text[],
  "transcript" text,
  "ocr_text" text,
  "ai_description" text,
  "tags" text[] NOT NULL DEFAULT '{}'::text[],
  "checksum_sha256" text,
  "thumbnail_path" text,
  "approval_status" text NOT NULL DEFAULT 'unreviewed'::text,
  "usage_status" text NOT NULL DEFAULT 'available'::text,
  "processing_status" text NOT NULL DEFAULT 'not_attempted'::text,
  "processing_error" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "archived_at" timestamp with time zone,
  "asset_class" text NOT NULL DEFAULT 'raw'::text,
  "parent_asset_id" uuid,
  "source_kind" text,
  "owner_user_id" uuid,
  "version" integer NOT NULL DEFAULT 1,
  CONSTRAINT "mkt_raw_asset_class_check" CHECK ((asset_class = ANY (ARRAY['raw'::text, 'working'::text, 'final'::text]))),
  CONSTRAINT "mkt_raw_asset_no_self_parent" CHECK (((parent_asset_id IS NULL) OR (parent_asset_id <> id))),
  CONSTRAINT "mkt_raw_asset_source_kind_check" CHECK (((source_kind IS NULL) OR (source_kind = ANY (ARRAY['in_house'::text, 'developer'::text, 'stock'::text, 'client'::text, 'ugc'::text, 'ai_generated'::text, 'other'::text])))),
  CONSTRAINT "mkt_raw_assets_approval_status_check" CHECK ((approval_status = ANY (ARRAY['unreviewed'::text, 'approved'::text, 'rejected'::text]))),
  CONSTRAINT "mkt_raw_assets_asset_type_check" CHECK ((asset_type = ANY (ARRAY['property_photo'::text, 'property_video'::text, 'drone_footage'::text, 'presenter_footage'::text, 'developer_footage'::text, 'construction_footage'::text, 'floor_plan'::text, 'brochure'::text, 'logo'::text, 'audio'::text, 'voice_over'::text, 'testimonial'::text, 'render'::text, 'ai_generated'::text, 'screenshot'::text, 'document'::text, 'music'::text, 'brand_template'::text, 'custom'::text]))),
  CONSTRAINT "mkt_raw_assets_orientation_check" CHECK (((orientation IS NULL) OR (orientation = ANY (ARRAY['portrait'::text, 'landscape'::text, 'square'::text])))),
  CONSTRAINT "mkt_raw_assets_processing_status_check" CHECK ((processing_status = ANY (ARRAY['not_attempted'::text, 'pending'::text, 'processing'::text, 'completed'::text, 'degraded'::text, 'failed'::text, 'unsupported'::text]))),
  CONSTRAINT "mkt_raw_assets_quality_rating_check" CHECK (((quality_rating IS NULL) OR ((quality_rating >= 1) AND (quality_rating <= 5)))),
  CONSTRAINT "mkt_raw_assets_usage_rights_check" CHECK (((usage_rights IS NULL) OR (usage_rights = ANY (ARRAY['owned'::text, 'licensed'::text, 'developer_supplied'::text, 'restricted'::text, 'unknown'::text])))),
  CONSTRAINT "mkt_raw_assets_usage_status_check" CHECK ((usage_status = ANY (ARRAY['available'::text, 'in_use'::text, 'expired_rights'::text, 'low_quality'::text, 'missing_original'::text, 'archived'::text]))),
  CONSTRAINT "mkt_raw_assets_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_raw_assets" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_raw_ingestions" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "provider" text NOT NULL,
  "source_type" text NOT NULL,
  "external_identity" text,
  "collected_at" timestamp with time zone NOT NULL DEFAULT now(),
  "payload" jsonb NOT NULL,
  "processing_status" text NOT NULL DEFAULT 'pending'::text,
  "normalization_version" integer NOT NULL DEFAULT 1,
  "error_info" text,
  "dedup_key" text,
  "ingestion_run_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_raw_ingestions_processing_status_check" CHECK ((processing_status = ANY (ARRAY['pending'::text, 'processed'::text, 'failed'::text, 'skipped'::text]))),
  CONSTRAINT "mkt_raw_ingestions_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_raw_ingestions" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_review_decisions" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "review_id" uuid NOT NULL,
  "initiative_id" uuid,
  "program_id" uuid,
  "campaign_id" uuid,
  "goal_id" uuid,
  "decision" text NOT NULL,
  "rationale" text,
  "goal_forecast_before" numeric,
  "goal_forecast_after" numeric,
  "budget_change" numeric,
  "capacity_change" integer,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_rd_decision_check" CHECK ((decision = ANY (ARRAY['continue'::text, 'change'::text, 'scale'::text, 'pause'::text, 'stop'::text, 'revise_forecast'::text]))),
  CONSTRAINT "mkt_rd_exactly_one_subject" CHECK (((((((initiative_id IS NOT NULL))::integer + ((program_id IS NOT NULL))::integer) + ((campaign_id IS NOT NULL))::integer) + ((goal_id IS NOT NULL))::integer) = 1)),
  CONSTRAINT "mkt_review_decisions_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_review_decisions" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_reviews" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "plan_id" uuid NOT NULL,
  "review_type" text NOT NULL,
  "period_start" date NOT NULL,
  "period_end" date NOT NULL,
  "summary" text,
  "what_worked" text,
  "what_did_not" text,
  "lessons" text,
  "status" text NOT NULL DEFAULT 'draft'::text,
  "reviewer_user_id" uuid,
  "held_at" timestamp with time zone,
  "created_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_rev_period_order" CHECK ((period_end >= period_start)),
  CONSTRAINT "mkt_rev_status_check" CHECK ((status = ANY (ARRAY['draft'::text, 'held'::text, 'published'::text]))),
  CONSTRAINT "mkt_rev_type_check" CHECK ((review_type = ANY (ARRAY['weekly'::text, 'monthly'::text, 'quarterly'::text, 'annual'::text, 'ad_hoc'::text]))),
  CONSTRAINT "mkt_reviews_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_reviews" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_role_grants" (
  "user_id" uuid NOT NULL,
  "mkt_role" text NOT NULL,
  "granted_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_role_grants_mkt_role_check" CHECK ((mkt_role = ANY (ARRAY['administrator'::text, 'marketing_manager'::text, 'content_manager'::text, 'writer'::text, 'designer'::text, 'video_editor'::text, 'publisher'::text, 'reviewer'::text, 'sales'::text, 'viewer'::text]))),
  CONSTRAINT "mkt_role_grants_pkey" PRIMARY KEY (user_id)
);
ALTER TABLE public."mkt_role_grants" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_settings" (
  "key" text NOT NULL,
  "value" jsonb NOT NULL,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_settings_pkey" PRIMARY KEY (key)
);
ALTER TABLE public."mkt_settings" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_share_of_voice" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "period_start" date NOT NULL,
  "period_end" date NOT NULL,
  "scope_type" text NOT NULL,
  "scope_key" text NOT NULL,
  "organization_id" uuid NOT NULL,
  "post_count" integer NOT NULL DEFAULT 0,
  "ad_count" integer NOT NULL DEFAULT 0,
  "engagement_total" bigint NOT NULL DEFAULT 0,
  "share_pct" numeric NOT NULL DEFAULT 0,
  "computed_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_share_of_voice_scope_check" CHECK ((scope_type = ANY (ARRAY['market'::text, 'city'::text, 'district'::text]))),
  CONSTRAINT "mkt_share_of_voice_pkey" PRIMARY KEY (id),
  CONSTRAINT "mkt_share_of_voice_unique" UNIQUE (period_start, period_end, scope_type, scope_key, organization_id)
);
ALTER TABLE public."mkt_share_of_voice" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_social_accounts" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" uuid NOT NULL,
  "platform" text NOT NULL,
  "handle" text NOT NULL,
  "profile_url" text,
  "external_account_id" text,
  "display_name" text,
  "followers" integer,
  "verified" boolean,
  "is_active" boolean NOT NULL DEFAULT true,
  "provider" text,
  "provider_metadata" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "sync_cursor" text,
  "last_synced_at" timestamp with time zone,
  "scrape_status" text NOT NULL DEFAULT 'idle'::text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "collection_enabled" boolean NOT NULL DEFAULT false,
  "cadence" jsonb NOT NULL DEFAULT '{"metrics": "daily", "incremental": "daily"}'::jsonb,
  "last_incremental_at" timestamp with time zone,
  "last_metrics_at" timestamp with time zone,
  "history_done_at" timestamp with time zone,
  CONSTRAINT "mkt_social_accounts_platform_check" CHECK ((platform = ANY (ARRAY['instagram'::text, 'tiktok'::text, 'snapchat'::text, 'youtube'::text, 'x'::text, 'facebook'::text]))),
  CONSTRAINT "mkt_social_accounts_provider_check" CHECK ((provider = ANY (ARRAY['apify'::text, 'youtube'::text, 'browserbase'::text]))),
  CONSTRAINT "mkt_social_accounts_scrape_status_check" CHECK ((scrape_status = ANY (ARRAY['idle'::text, 'ok'::text, 'auth_failed'::text, 'rate_limited'::text, 'unavailable'::text, 'error'::text]))),
  CONSTRAINT "mkt_social_accounts_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_social_accounts" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_storage_cleanup_runs" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "kind" text NOT NULL,
  "dry_run" boolean NOT NULL DEFAULT true,
  "scanned" integer NOT NULL DEFAULT 0,
  "orphans" integer NOT NULL DEFAULT 0,
  "deleted" integer NOT NULL DEFAULT 0,
  "detail" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_storage_cleanup_runs_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_storage_cleanup_runs" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_strategy_versions" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "version_number" integer NOT NULL,
  "name_ar" text NOT NULL,
  "name_en" text,
  "summary_ar" text,
  "summary_en" text,
  "status" text NOT NULL DEFAULT 'draft'::text,
  "effective_date" date,
  "expires_at" date,
  "supersedes_version_id" uuid,
  "positioning" text,
  "organic_paid_strategy" text,
  "priority_audiences" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "customer_problems" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "value_propositions" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "priority_markets" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "property_categories" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "funnel" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "channel_roles" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "content_principles" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "measurement_principles" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "strategic_priorities" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "not_priorities" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "assumptions" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "risks" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "owner_user_id" uuid,
  "approver_user_id" uuid,
  "approved_at" timestamp with time zone,
  "is_migration_holder" boolean NOT NULL DEFAULT false,
  "created_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "archived_at" timestamp with time zone,
  CONSTRAINT "mkt_sv_approved_has_approver" CHECK (((status <> 'approved'::text) OR ((approver_user_id IS NOT NULL) AND (approved_at IS NOT NULL)))),
  CONSTRAINT "mkt_sv_no_self_supersede" CHECK (((supersedes_version_id IS NULL) OR (supersedes_version_id <> id))),
  CONSTRAINT "mkt_sv_status_check" CHECK ((status = ANY (ARRAY['draft'::text, 'in_review'::text, 'approved'::text, 'superseded'::text, 'archived'::text]))),
  CONSTRAINT "mkt_sv_version_positive" CHECK ((version_number >= 1)),
  CONSTRAINT "mkt_strategy_versions_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_strategy_versions" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_transcripts" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "content_media_id" uuid NOT NULL,
  "content_post_id" uuid NOT NULL,
  "provider" text NOT NULL,
  "model" text NOT NULL,
  "language" text,
  "text" text,
  "segments" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "duration_ms" integer,
  "confidence" numeric,
  "cost_usd" numeric NOT NULL DEFAULT 0,
  "status" text NOT NULL DEFAULT 'done'::text,
  "failure_reason" text,
  "source_checksum" text,
  "raw" jsonb,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_transcripts_status_check" CHECK ((status = ANY (ARRAY['done'::text, 'failed'::text]))),
  CONSTRAINT "mkt_transcripts_pkey" PRIMARY KEY (id),
  CONSTRAINT "mkt_transcripts_content_media_id_model_key" UNIQUE (content_media_id, model)
);
ALTER TABLE public."mkt_transcripts" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_video_details" (
  "content_item_id" uuid NOT NULL,
  "video_type" text,
  "planned_seconds" integer,
  "actual_seconds" integer,
  "aspect_ratio" text,
  "resolution" text,
  "objective" text,
  "recording_location" text,
  "recording_date" date,
  "production_requirements" text,
  "audio_requirements" text,
  "voiceover_user_id" uuid,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_video_details_actual_seconds_check" CHECK (((actual_seconds IS NULL) OR (actual_seconds > 0))),
  CONSTRAINT "mkt_video_details_planned_seconds_check" CHECK (((planned_seconds IS NULL) OR (planned_seconds > 0))),
  CONSTRAINT "mkt_video_details_video_type_check" CHECK (((video_type IS NULL) OR (video_type = ANY (ARRAY['recorded'::text, 'edited_raw'::text, 'ai_generated'::text, 'motion_graphics'::text, 'drone'::text, 'property_tour'::text, 'presenter'::text, 'voice_over'::text, 'screen_recording'::text, 'mixed'::text])))),
  CONSTRAINT "mkt_video_details_pkey" PRIMARY KEY (content_item_id)
);
ALTER TABLE public."mkt_video_details" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_video_frames" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "content_media_id" uuid NOT NULL,
  "content_post_id" uuid NOT NULL,
  "frame_ts_ms" integer NOT NULL,
  "bucket" text,
  "path" text,
  "stored_url" text,
  "ocr_status" text NOT NULL DEFAULT 'pending'::text,
  "attempts" integer NOT NULL DEFAULT 0,
  "failure" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_video_frames_ocr_status_check" CHECK ((ocr_status = ANY (ARRAY['pending'::text, 'done'::text, 'failed'::text]))),
  CONSTRAINT "mkt_video_frames_pkey" PRIMARY KEY (id),
  CONSTRAINT "mkt_video_frames_content_media_id_frame_ts_ms_key" UNIQUE (content_media_id, frame_ts_ms)
);
ALTER TABLE public."mkt_video_frames" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_video_scenes" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "content_item_id" uuid NOT NULL,
  "scene_number" integer NOT NULL,
  "scene_type" text NOT NULL DEFAULT 'b_roll'::text,
  "planned_seconds" integer,
  "actual_seconds" integer,
  "visual_description" text,
  "on_screen_text" text,
  "voice_over" text,
  "dialogue" text,
  "subtitle" text,
  "camera_angle" text,
  "camera_movement" text,
  "shot_instructions" text,
  "location" text,
  "raw_asset_id" uuid,
  "reference_url" text,
  "assigned_user_id" uuid,
  "status" text NOT NULL DEFAULT 'not_started'::text,
  "notes" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "deliverable_id" uuid,
  CONSTRAINT "mkt_video_scenes_actual_seconds_check" CHECK (((actual_seconds IS NULL) OR (actual_seconds > 0))),
  CONSTRAINT "mkt_video_scenes_planned_seconds_check" CHECK (((planned_seconds IS NULL) OR (planned_seconds > 0))),
  CONSTRAINT "mkt_video_scenes_scene_number_check" CHECK ((scene_number > 0)),
  CONSTRAINT "mkt_video_scenes_scene_type_check" CHECK ((scene_type = ANY (ARRAY['presenter'::text, 'b_roll'::text, 'drone'::text, 'ai_visual'::text, 'animation'::text, 'screen_recording'::text, 'property_shot'::text, 'floor_plan'::text, 'text_only'::text, 'testimonial'::text, 'custom'::text]))),
  CONSTRAINT "mkt_video_scenes_status_check" CHECK ((status = ANY (ARRAY['not_started'::text, 'in_progress'::text, 'blocked'::text, 'waiting_review'::text, 'completed'::text, 'cancelled'::text]))),
  CONSTRAINT "mkt_video_scenes_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_video_scenes" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_visual_text" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "content_media_id" uuid NOT NULL,
  "content_post_id" uuid NOT NULL,
  "source" text NOT NULL,
  "frame_ts_ms" integer,
  "model" text NOT NULL,
  "text" text,
  "structured" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "confidence" numeric,
  "cost_usd" numeric NOT NULL DEFAULT 0,
  "status" text NOT NULL DEFAULT 'done'::text,
  "failure_reason" text,
  "raw" jsonb,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mkt_visual_text_status_check" CHECK ((status = ANY (ARRAY['done'::text, 'failed'::text]))),
  CONSTRAINT "mkt_visual_text_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mkt_visual_text" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_workflow_steps" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "template_key" text NOT NULL,
  "step_key" text NOT NULL,
  "sort_order" integer NOT NULL,
  "label_ar" text NOT NULL,
  "label_en" text NOT NULL,
  "task_type" text NOT NULL,
  "artifact_type" text,
  "role_key" text,
  "depends_on_step_key" text,
  "is_optional" boolean NOT NULL DEFAULT false,
  "gates_publish" boolean NOT NULL DEFAULT false,
  CONSTRAINT "mkt_workflow_steps_pkey" PRIMARY KEY (id),
  CONSTRAINT "mkt_workflow_steps_template_key_step_key_key" UNIQUE (template_key, step_key)
);
ALTER TABLE public."mkt_workflow_steps" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mkt_workflow_templates" (
  "key" text NOT NULL,
  "label_ar" text NOT NULL,
  "label_en" text NOT NULL,
  "format" text,
  "description" text,
  "is_active" boolean NOT NULL DEFAULT true,
  CONSTRAINT "mkt_workflow_templates_pkey" PRIMARY KEY (key)
);
ALTER TABLE public."mkt_workflow_templates" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."model_groups" (
  "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
  "label_ar" text NOT NULL,
  "label_en" text NOT NULL,
  "order" integer NOT NULL DEFAULT 0,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "model_groups_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."model_groups" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."model_view_sync_failures" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "model_id" uuid,
  "model_name" text,
  "tg_op" text,
  "sqlstate" text,
  "message" text,
  "occurred_at" timestamp with time zone NOT NULL DEFAULT now(),
  "resolved_at" timestamp with time zone,
  CONSTRAINT "model_view_sync_failures_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."model_view_sync_failures" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."model_views" (
  "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
  "model_id" uuid NOT NULL,
  "user_id" text NOT NULL,
  "is_shared" boolean NOT NULL DEFAULT false,
  "is_default" boolean NOT NULL DEFAULT false,
  "label_ar" text NOT NULL,
  "label_en" text NOT NULL,
  "field_ids" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "sort_field_id" text,
  "sort_direction" text,
  "conditions" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "project_ids" jsonb,
  "research_container_field_id" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "model_views_sort_direction_check" CHECK ((sort_direction = ANY (ARRAY['asc'::text, 'desc'::text]))),
  CONSTRAINT "model_views_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."model_views" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."models" (
  "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
  "name" text NOT NULL,
  "label_ar" text NOT NULL,
  "label_en" text NOT NULL,
  "icon" text NOT NULL DEFAULT 'database'::text,
  "color" text NOT NULL DEFAULT '#B8734F'::text,
  "schema" jsonb NOT NULL DEFAULT '{"sections": []}'::jsonb,
  "card_config" jsonb NOT NULL DEFAULT '{"title_field_id": null, "shown_field_ids": []}'::jsonb,
  "group_id" uuid,
  "is_system" boolean NOT NULL DEFAULT false,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "maps_config" jsonb NOT NULL DEFAULT '{"click_action": "popup", "default_zoom": null, "map_style_json": null, "default_center_lat": null, "default_center_lng": null, "pin_color_field_id": null, "pin_label_field_id": null, "manual_lat_field_id": null, "manual_lng_field_id": null, "popup_badge_field_id": null, "popup_title_field_id": null, "location_url_field_id": null, "popup_shown_field_ids": [], "popup_subtitle_field_id": null}'::jsonb,
  "order" integer NOT NULL DEFAULT 0,
  "is_hardcoded" boolean NOT NULL DEFAULT false,
  "table_name" text,
  CONSTRAINT "models_pkey" PRIMARY KEY (id),
  CONSTRAINT "models_name_key" UNIQUE (name)
);
ALTER TABLE public."models" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_account_metric_snapshots" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "account_id" uuid NOT NULL,
  "captured_at" timestamp with time zone NOT NULL DEFAULT now(),
  "captured_on" date NOT NULL DEFAULT ((now() AT TIME ZONE 'utc'::text))::date,
  "source" text NOT NULL DEFAULT 'api'::text,
  "followers" integer,
  "following" integer,
  "post_count" integer,
  "impressions" integer,
  "reach" integer,
  "views" integer,
  "likes" integer,
  "comments" integer,
  "extra" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "entered_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mos_acct_snap_not_empty_check" CHECK (((followers IS NOT NULL) OR (following IS NOT NULL) OR (post_count IS NOT NULL) OR (impressions IS NOT NULL) OR (reach IS NOT NULL) OR (views IS NOT NULL) OR (extra <> '{}'::jsonb))),
  CONSTRAINT "mos_acct_snap_source_check" CHECK ((source = ANY (ARRAY['manual'::text, 'api'::text]))),
  CONSTRAINT "mos_account_metric_snapshots_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mos_account_metric_snapshots" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_ad_metrics_daily" (
  "ad_row_id" uuid NOT NULL,
  "day" date NOT NULL,
  "spend" numeric NOT NULL DEFAULT 0,
  "impressions" bigint NOT NULL DEFAULT 0,
  "clicks" bigint NOT NULL DEFAULT 0,
  "leads" bigint NOT NULL DEFAULT 0,
  "reach" bigint NOT NULL DEFAULT 0,
  "frequency" numeric NOT NULL DEFAULT 0,
  "synced_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mos_ad_metrics_daily_pkey" PRIMARY KEY (ad_row_id, day)
);
ALTER TABLE public."mos_ad_metrics_daily" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_ad_sets" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "execution_id" uuid NOT NULL,
  "name" text NOT NULL,
  "platform_adset_id" text,
  "status" text NOT NULL DEFAULT 'active'::text,
  "sort_order" integer NOT NULL DEFAULT 0,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "archived_at" timestamp with time zone,
  "placement_variant" text,
  "pair_id" uuid,
  CONSTRAINT "mos_ad_sets_placement_variant_check" CHECK (((placement_variant IS NULL) OR (placement_variant = ANY (ARRAY['feed'::text, 'story'::text])))),
  CONSTRAINT "mos_ad_sets_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mos_ad_sets" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_asset_links" (
  "asset_id" uuid NOT NULL,
  "content_id" uuid NOT NULL,
  "role" text NOT NULL DEFAULT 'source'::text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "version" integer NOT NULL DEFAULT 1,
  "superseded_at" timestamp with time zone,
  "uploaded_by_user_id" uuid,
  CONSTRAINT "mos_asset_links_role_check" CHECK ((role = ANY (ARRAY['source'::text, 'final'::text, 'reference'::text, 'final_square'::text, 'final_vertical'::text]))),
  CONSTRAINT "mos_asset_links_pkey" PRIMARY KEY (asset_id, content_id)
);
ALTER TABLE public."mos_asset_links" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_asset_record_links" (
  "asset_id" uuid NOT NULL,
  "model_id" uuid,
  "record_id" uuid NOT NULL,
  "role" text NOT NULL DEFAULT 'source'::text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mos_asset_record_links_role_check" CHECK ((role = ANY (ARRAY['source'::text, 'final'::text, 'reference'::text]))),
  CONSTRAINT "mos_asset_record_links_pkey" PRIMARY KEY (asset_id, record_id)
);
ALTER TABLE public."mos_asset_record_links" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_assets" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "ref" text,
  "title" text NOT NULL,
  "kind" text NOT NULL DEFAULT 'photo'::text,
  "source" text NOT NULL DEFAULT 'shoot'::text,
  "project_id" uuid,
  "file_id" uuid,
  "url" text,
  "thumb_url" text,
  "shot_on" date,
  "tags" text[] NOT NULL DEFAULT '{}'::text[],
  "note" text,
  "created_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "archived_at" timestamp with time zone,
  "file_path" text,
  "mime_type" text,
  "size_bytes" bigint,
  "original_name" text,
  "usage_rights" text,
  "shoot_request_id" uuid,
  "shot_by" text,
  "rights_expiry" date,
  "parent_asset_id" uuid,
  "duration_seconds" numeric,
  "width_px" integer,
  "height_px" integer,
  "aspect_ratio" text,
  CONSTRAINT "mos_assets_kind_check" CHECK ((kind = ANY (ARRAY['photo'::text, 'video'::text, 'design'::text, 'audio'::text, 'document'::text]))),
  CONSTRAINT "mos_assets_source_check" CHECK ((source = ANY (ARRAY['shoot'::text, 'design'::text, 'developer'::text, 'stock'::text, 'ugc'::text]))),
  CONSTRAINT "mos_assets_pkey" PRIMARY KEY (id),
  CONSTRAINT "mos_assets_ref_key" UNIQUE (ref)
);
ALTER TABLE public."mos_assets" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_audiences" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "name" text NOT NULL,
  "details" text,
  "sort_order" integer NOT NULL DEFAULT 0,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "archived_at" timestamp with time zone,
  "meta_saved_audience_id" text,
  "meta_targeting" jsonb,
  CONSTRAINT "mos_audiences_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mos_audiences" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_auto_assign_opt_out" (
  "user_id" uuid NOT NULL,
  "role_key" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mos_auto_assign_opt_out_pkey" PRIMARY KEY (user_id, role_key)
);
ALTER TABLE public."mos_auto_assign_opt_out" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_campaign_events" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "campaign_id" uuid NOT NULL,
  "kind" text NOT NULL,
  "summary_ar" text NOT NULL,
  "summary_en" text,
  "detail" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "actor_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mos_campaign_events_kind_check" CHECK ((kind = ANY (ARRAY['budget_shift'::text, 'execution_added'::text, 'execution_paused'::text, 'execution_resumed'::text, 'content_linked'::text, 'content_unlinked'::text, 'signed'::text, 'note'::text]))),
  CONSTRAINT "mos_campaign_events_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mos_campaign_events" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_campaign_executions" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "campaign_id" uuid NOT NULL,
  "content_id" uuid,
  "platform" text NOT NULL,
  "account_id" uuid,
  "label" text,
  "status" text NOT NULL DEFAULT 'draft'::text,
  "starts_on" date,
  "ends_on" date,
  "budget" numeric,
  "spend" numeric,
  "impressions" integer,
  "clicks" integer,
  "leads" integer,
  "qualified" integer,
  "source" text NOT NULL DEFAULT 'manual'::text,
  "note" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "targeting" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "lead_form_fields" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "platform_campaign_id" text,
  "purpose" text,
  "platform_settings" jsonb,
  "refresh_policy" jsonb,
  "publishing_rules" jsonb,
  "archived_at" timestamp with time zone,
  CONSTRAINT "mos_campaign_executions_platform_check" CHECK ((platform = ANY (ARRAY['meta'::text, 'google'::text, 'instagram'::text, 'tiktok'::text, 'snapchat'::text, 'x'::text, 'youtube'::text, 'website'::text]))),
  CONSTRAINT "mos_campaign_executions_purpose_check" CHECK (((purpose IS NULL) OR (purpose = ANY (ARRAY['conversion'::text, 'awareness'::text, 'retargeting'::text, 'traffic'::text])))),
  CONSTRAINT "mos_campaign_executions_source_check" CHECK ((source = ANY (ARRAY['manual'::text, 'api'::text]))),
  CONSTRAINT "mos_campaign_executions_status_check" CHECK ((status = ANY (ARRAY['draft'::text, 'running'::text, 'paused'::text, 'ended'::text]))),
  CONSTRAINT "mos_campaign_executions_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mos_campaign_executions" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_campaign_goals" (
  "campaign_id" uuid NOT NULL,
  "goal_id" uuid NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mos_campaign_goals_pkey" PRIMARY KEY (campaign_id, goal_id)
);
ALTER TABLE public."mos_campaign_goals" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_campaign_plans" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "campaign_id" uuid,
  "status" text NOT NULL DEFAULT 'proposed'::text,
  "input" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "plan" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "feasibility" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "snapshot_hash" text,
  "engine_version" text,
  "created_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "approved_at" timestamp with time zone,
  "approved_by_user_id" uuid,
  "superseded_by" uuid,
  CONSTRAINT "mos_campaign_plans_status_check" CHECK ((status = ANY (ARRAY['proposed'::text, 'approved'::text, 'superseded'::text, 'discarded'::text]))),
  CONSTRAINT "mos_campaign_plans_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mos_campaign_plans" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_campaigns" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "ref" text,
  "name" text NOT NULL,
  "project_id" uuid,
  "objective" text NOT NULL DEFAULT 'leads'::text,
  "status" text NOT NULL DEFAULT 'planning'::text,
  "starts_on" date,
  "ends_on" date,
  "budget_total" numeric,
  "note" text,
  "created_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "archived_at" timestamp with time zone,
  "kind" text NOT NULL DEFAULT 'paid'::text,
  "goal" text,
  "owner_role" text,
  "success_metric" text,
  "success_threshold" numeric,
  "audience" text,
  "offer" text,
  "destination_url" text,
  "measured_by" text,
  "requires_signature" boolean NOT NULL DEFAULT false,
  "signed_by_user_id" uuid,
  "signed_at" timestamp with time zone,
  "project_ids" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "success_measures" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "audience_id" uuid,
  "requirements" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "plan_id" uuid,
  CONSTRAINT "mos_campaigns_dates_check" CHECK (((ends_on IS NULL) OR (starts_on IS NULL) OR (ends_on >= starts_on))),
  CONSTRAINT "mos_campaigns_kind_check" CHECK ((kind = ANY (ARRAY['paid'::text, 'organic'::text]))),
  CONSTRAINT "mos_campaigns_objective_check" CHECK ((objective = ANY (ARRAY['awareness'::text, 'leads'::text, 'traffic'::text, 'sales'::text, 'other'::text]))),
  CONSTRAINT "mos_campaigns_status_check" CHECK ((status = ANY (ARRAY['planning'::text, 'active'::text, 'paused'::text, 'done'::text, 'cancelled'::text]))),
  CONSTRAINT "mos_campaigns_pkey" PRIMARY KEY (id),
  CONSTRAINT "mos_campaigns_ref_key" UNIQUE (ref)
);
ALTER TABLE public."mos_campaigns" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_caption_examples" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "position" integer NOT NULL,
  "caption" text NOT NULL,
  "source_handle" text,
  "source_post_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mos_caption_examples_caption_check" CHECK ((length(btrim(caption)) > 0)),
  CONSTRAINT "mos_caption_examples_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mos_caption_examples" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_comments" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "content_id" uuid,
  "campaign_id" uuid,
  "body" text NOT NULL,
  "author_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mos_comments_target_check" CHECK (((content_id IS NOT NULL) OR (campaign_id IS NOT NULL))),
  CONSTRAINT "mos_comments_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mos_comments" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_completion_events" (
  "event_id" uuid NOT NULL,
  "operation" text NOT NULL,
  "task_id" uuid,
  "subject_table" text NOT NULL,
  "subject_id" uuid NOT NULL,
  "actor_user_id" uuid,
  "request_hash" text NOT NULL,
  "request_snapshot" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "outcome" jsonb NOT NULL,
  "side_effects" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mos_completion_events_operation_check" CHECK ((operation = ANY (ARRAY['content.complete'::text, 'row.complete'::text, 'content.revise'::text, 'task.transfer'::text]))),
  CONSTRAINT "mos_completion_events_pkey" PRIMARY KEY (event_id)
);
ALTER TABLE public."mos_completion_events" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_content" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "ref" text,
  "content_type_id" uuid NOT NULL,
  "workflow_id" uuid,
  "title" text NOT NULL,
  "project_id" uuid,
  "campaign_id" uuid,
  "purpose" text NOT NULL DEFAULT 'organic'::text,
  "language" text NOT NULL DEFAULT 'ar'::text,
  "goal" text,
  "audience" text,
  "angle" text,
  "cta" text,
  "target_publish_at" timestamp with time zone,
  "due_at" timestamp with time zone,
  "data" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "created_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "archived_at" timestamp with time zone,
  "workflow_version_id" uuid,
  "project_ids" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "approval_asset_id" uuid,
  "organic_platforms" text[] NOT NULL DEFAULT '{}'::text[],
  "on_hold_at" timestamp with time zone,
  "rejected_at" timestamp with time zone,
  "row_id" uuid,
  "row_order" integer,
  CONSTRAINT "mos_content_purpose_check" CHECK ((purpose = ANY (ARRAY['organic'::text, 'paid'::text, 'both'::text]))),
  CONSTRAINT "mos_content_pkey" PRIMARY KEY (id),
  CONSTRAINT "mos_content_ref_key" UNIQUE (ref)
);
ALTER TABLE public."mos_content" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_content_approvals" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "content_id" uuid NOT NULL,
  "step_key" text NOT NULL,
  "round" integer NOT NULL DEFAULT 1,
  "approved_by_user_id" uuid,
  "approved_at" timestamp with time zone NOT NULL DEFAULT now(),
  "writing_hash" text,
  "design_hash" text,
  "caption_hash" text,
  "package_hash" text,
  CONSTRAINT "mos_content_approvals_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mos_content_approvals" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_content_events" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "content_id" uuid NOT NULL,
  "kind" text NOT NULL,
  "actor_user_id" uuid,
  "at" timestamp with time zone NOT NULL DEFAULT now(),
  "detail" jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT "mos_content_events_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mos_content_events" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_content_plan" (
  "content_id" uuid NOT NULL,
  "plan_id" uuid,
  "campaign_id" uuid,
  "need_at" timestamp with time zone,
  "required_ready_at" date,
  "production_start" date,
  "priority" integer NOT NULL DEFAULT 1000,
  "stage_deadlines" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "stage_assignees" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "status" text NOT NULL DEFAULT 'planned'::text,
  "content_key" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mos_content_plan_status_check" CHECK ((status = ANY (ARRAY['planned'::text, 'in_production'::text, 'ready'::text, 'published'::text, 'at_risk'::text, 'late'::text]))),
  CONSTRAINT "mos_content_plan_pkey" PRIMARY KEY (content_id)
);
ALTER TABLE public."mos_content_plan" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_content_rows" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "campaign_id" uuid,
  "project_id" uuid,
  "plan_id" uuid,
  "kind" text NOT NULL,
  "batch_day" date,
  "workflow_version_id" uuid,
  "row_key" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mos_content_rows_kind_check" CHECK ((kind = ANY (ARRAY['organic_row'::text, 'paid_batch'::text, 'general_row'::text]))),
  CONSTRAINT "mos_content_rows_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mos_content_rows" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_content_types" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "key" text NOT NULL,
  "label_ar" text NOT NULL,
  "label_en" text NOT NULL,
  "prefix" text NOT NULL,
  "workflow_id" uuid,
  "field_schema" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "next_number" integer NOT NULL DEFAULT 1,
  "sort_order" integer NOT NULL DEFAULT 0,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "archived_at" timestamp with time zone,
  "design_fields" text[] NOT NULL DEFAULT '{}'::text[],
  CONSTRAINT "mos_content_types_pkey" PRIMARY KEY (id),
  CONSTRAINT "mos_content_types_key_key" UNIQUE (key)
);
ALTER TABLE public."mos_content_types" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_content_versions" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "content_id" uuid NOT NULL,
  "round" integer NOT NULL,
  "data" jsonb NOT NULL,
  "scenes" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "submitted_by_user_id" uuid,
  "rejected_note" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mos_content_versions_pkey" PRIMARY KEY (id),
  CONSTRAINT "mos_content_versions_content_id_round_key" UNIQUE (content_id, round)
);
ALTER TABLE public."mos_content_versions" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_creative_derivatives" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "package_id" uuid NOT NULL,
  "target_kind" text NOT NULL,
  "platform" text NOT NULL,
  "placement_type" text NOT NULL,
  "target_ref" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "dimensions" jsonb NOT NULL,
  "adaptation" jsonb NOT NULL,
  "copy" jsonb NOT NULL,
  "limits" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "warnings" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "status" text NOT NULL DEFAULT 'draft'::text,
  "applied_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mos_creative_derivatives_status_check" CHECK ((status = ANY (ARRAY['draft'::text, 'applied'::text, 'superseded'::text]))),
  CONSTRAINT "mos_creative_derivatives_target_kind_check" CHECK ((target_kind = ANY (ARRAY['organic'::text, 'paid'::text]))),
  CONSTRAINT "mos_creative_derivatives_pkey" PRIMARY KEY (id),
  CONSTRAINT "mos_creative_derivatives_package_id_target_kind_platform_pl_key" UNIQUE (package_id, target_kind, platform, placement_type)
);
ALTER TABLE public."mos_creative_derivatives" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_creative_jobs" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "content_id" uuid NOT NULL,
  "kind" text NOT NULL,
  "params" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "requested_by" uuid,
  "status" text NOT NULL DEFAULT 'queued'::text,
  "stage" text,
  "worker_id" text,
  "attempts" integer NOT NULL DEFAULT 0,
  "max_attempts" integer NOT NULL DEFAULT 2,
  "result" jsonb,
  "error" text,
  "error_kind" text,
  "roles" jsonb,
  "cost_usd" numeric,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "started_at" timestamp with time zone,
  "finished_at" timestamp with time zone,
  "lease_expires_at" timestamp with time zone,
  CONSTRAINT "mos_creative_jobs_kind_check" CHECK ((kind = ANY (ARRAY['post_concepts'::text, 'post_package'::text, 'post_regenerate'::text, 'post_derivatives'::text]))),
  CONSTRAINT "mos_creative_jobs_status_check" CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'completed'::text, 'failed'::text, 'cancelled'::text]))),
  CONSTRAINT "mos_creative_jobs_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mos_creative_jobs" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_creative_packages" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "content_id" uuid NOT NULL,
  "round" integer NOT NULL DEFAULT 1,
  "version" integer NOT NULL,
  "stage" text NOT NULL,
  "status" text NOT NULL DEFAULT 'draft'::text,
  "intended_use" text NOT NULL DEFAULT 'organic'::text,
  "language" text NOT NULL,
  "recipe" text,
  "concept_id" text,
  "concepts" jsonb,
  "base" jsonb,
  "facts" jsonb,
  "facts_used" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "brand_kit_version" integer,
  "brand_kit_mode" text,
  "roles" jsonb,
  "cost_usd" numeric,
  "generated_by" text NOT NULL DEFAULT 'ai'::text,
  "job_id" uuid,
  "created_by_user_id" uuid,
  "applied_at" timestamp with time zone,
  "applied_by_user_id" uuid,
  "applied_snapshot" jsonb,
  "revision_note" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mos_creative_packages_brand_kit_mode_check" CHECK ((brand_kit_mode = ANY (ARRAY['advisory'::text, 'constraint'::text]))),
  CONSTRAINT "mos_creative_packages_generated_by_check" CHECK ((generated_by = ANY (ARRAY['ai'::text, 'human'::text]))),
  CONSTRAINT "mos_creative_packages_intended_use_check" CHECK ((intended_use = ANY (ARRAY['organic'::text, 'paid'::text, 'both'::text]))),
  CONSTRAINT "mos_creative_packages_stage_check" CHECK ((stage = ANY (ARRAY['concepts'::text, 'package'::text]))),
  CONSTRAINT "mos_creative_packages_status_check" CHECK ((status = ANY (ARRAY['draft'::text, 'applied'::text, 'superseded'::text, 'rejected'::text]))),
  CONSTRAINT "mos_creative_packages_pkey" PRIMARY KEY (id),
  CONSTRAINT "mos_creative_packages_content_id_version_key" UNIQUE (content_id, version)
);
ALTER TABLE public."mos_creative_packages" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_creative_ratings" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "content_id" uuid NOT NULL,
  "contributor_user_id" uuid NOT NULL,
  "contributor_role_key" text,
  "level" text NOT NULL,
  "is_override" boolean NOT NULL DEFAULT false,
  "points" integer NOT NULL,
  "rated_by" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mos_creative_ratings_level_check" CHECK ((level = ANY (ARRAY['normal'::text, 'good'::text, 'very_good'::text, 'excellent'::text, 'very_excellent'::text]))),
  CONSTRAINT "mos_creative_ratings_pkey" PRIMARY KEY (id),
  CONSTRAINT "mos_creative_ratings_content_id_contributor_user_id_key" UNIQUE (content_id, contributor_user_id)
);
ALTER TABLE public."mos_creative_ratings" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_creative_refs" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "package_id" uuid NOT NULL,
  "role" text NOT NULL,
  "ref_kind" text NOT NULL,
  "ref_id" uuid NOT NULL,
  "slide_index" integer,
  "level" text,
  "aspect" text,
  "usage" text,
  "rights_snapshot" jsonb,
  "rationale" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mos_creative_refs_level_check" CHECK ((level = ANY (ARRAY['slide'::text, 'post'::text]))),
  CONSTRAINT "mos_creative_refs_ref_kind_check" CHECK ((ref_kind = ANY (ARRAY['competitor_post'::text, 'competitor_media'::text, 'wassel_content'::text, 'wassel_file'::text, 'file'::text]))),
  CONSTRAINT "mos_creative_refs_role_check" CHECK ((role = ANY (ARRAY['reference'::text, 'selected_asset'::text]))),
  CONSTRAINT "mos_creative_refs_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mos_creative_refs" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_creative_slots" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "execution_id" uuid NOT NULL,
  "cycle_id" uuid,
  "plan_id" uuid,
  "slot_index" integer NOT NULL DEFAULT 0,
  "kind" text NOT NULL DEFAULT 'initial'::text,
  "status" text NOT NULL DEFAULT 'reserved'::text,
  "content_id" uuid,
  "content_key" text,
  "ad_row_id" uuid,
  "activate_on" date,
  "activated_at" timestamp with time zone,
  "retired_at" timestamp with time zone,
  "bank_reserved_for_cycle_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mos_creative_slots_bank_check" CHECK (((bank_reserved_for_cycle_id IS NULL) OR ((status = 'ready'::text) AND (kind = ANY (ARRAY['fifth'::text, 'spare'::text]))))),
  CONSTRAINT "mos_creative_slots_kind_check" CHECK ((kind = ANY (ARRAY['initial'::text, 'replacement'::text, 'fifth'::text, 'spare'::text]))),
  CONSTRAINT "mos_creative_slots_status_check" CHECK ((status = ANY (ARRAY['reserved'::text, 'producing'::text, 'ready'::text, 'active'::text, 'retired'::text, 'released'::text]))),
  CONSTRAINT "mos_creative_slots_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mos_creative_slots" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_cutover_pause_manifest" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "run_id" text NOT NULL,
  "subject_kind" text NOT NULL,
  "subject_id" uuid NOT NULL,
  "execution_id" uuid,
  "platform_ad_id" text,
  "prior_status" text,
  "prior_meta_status" text,
  "paused_at" timestamp with time zone,
  "restored_at" timestamp with time zone,
  "restore_run_id" text,
  "note" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mos_cutover_pause_manifest_subject_kind_check" CHECK ((subject_kind = ANY (ARRAY['ad'::text, 'slot'::text, 'cycle'::text]))),
  CONSTRAINT "mos_cutover_pause_manifest_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mos_cutover_pause_manifest" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_design_examples" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "subject_kind" text NOT NULL,
  "subject_id" uuid NOT NULL,
  "example_kind" text NOT NULL,
  "strengths" text[] NOT NULL DEFAULT '{}'::text[],
  "caveats" text[] NOT NULL DEFAULT '{}'::text[],
  "note" text,
  "approved_by_user_id" uuid NOT NULL,
  "approved_at" timestamp with time zone NOT NULL DEFAULT now(),
  "retired_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mos_design_examples_competitor_study_chk" CHECK (((subject_kind <> 'competitor_post'::text) OR (example_kind = 'study_only'::text))),
  CONSTRAINT "mos_design_examples_example_kind_check" CHECK ((example_kind = ANY (ARRAY['approved_wassel'::text, 'study_only'::text]))),
  CONSTRAINT "mos_design_examples_subject_kind_check" CHECK ((subject_kind = ANY (ARRAY['wassel_content'::text, 'wassel_file'::text, 'competitor_post'::text]))),
  CONSTRAINT "mos_design_examples_pkey" PRIMARY KEY (id),
  CONSTRAINT "mos_design_examples_subject_kind_subject_id_key" UNIQUE (subject_kind, subject_id)
);
ALTER TABLE public."mos_design_examples" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_discipline_actions" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL,
  "month_key" text NOT NULL,
  "ordinal" integer NOT NULL,
  "kind" text NOT NULL,
  "status" text NOT NULL DEFAULT 'pending'::text,
  "amount_days" numeric,
  "late_event_id" uuid,
  "dispute_note" text,
  "decided_by" uuid,
  "decided_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mos_discipline_actions_kind_check" CHECK ((kind = ANY (ARRAY['warning'::text, 'deduction'::text]))),
  CONSTRAINT "mos_discipline_actions_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'disputed'::text]))),
  CONSTRAINT "mos_discipline_actions_pkey" PRIMARY KEY (id),
  CONSTRAINT "mos_discipline_actions_late_event_id_key" UNIQUE (late_event_id)
);
ALTER TABLE public."mos_discipline_actions" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_execution_ads" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "execution_id" uuid NOT NULL,
  "content_id" uuid,
  "label" text,
  "status" text NOT NULL DEFAULT 'waiting'::text,
  "spend" numeric,
  "impressions" integer,
  "clicks" integer,
  "leads" integer,
  "qualified" integer,
  "note" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "creative" jsonb,
  "platform_ad_id" text,
  "ad_set_id" uuid,
  "archived_at" timestamp with time zone,
  "placement_variant" text,
  "pair_id" uuid,
  "slot_id" uuid,
  "activated_at" timestamp with time zone,
  "retired_at" timestamp with time zone,
  "replaced_by_ad_row_id" uuid,
  CONSTRAINT "mos_execution_ads_placement_variant_check" CHECK (((placement_variant IS NULL) OR (placement_variant = ANY (ARRAY['feed'::text, 'story'::text])))),
  CONSTRAINT "mos_execution_ads_status_check" CHECK ((status = ANY (ARRAY['running'::text, 'watch'::text, 'paused'::text, 'waiting'::text]))),
  CONSTRAINT "mos_execution_ads_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mos_execution_ads" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_execution_daily" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "execution_id" uuid NOT NULL,
  "day" date NOT NULL,
  "spend" numeric,
  "leads" integer,
  "qualified" integer,
  "note" text,
  "entered_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mos_exec_daily_not_empty" CHECK (((spend IS NOT NULL) OR (leads IS NOT NULL) OR (qualified IS NOT NULL))),
  CONSTRAINT "mos_execution_daily_pkey" PRIMARY KEY (id),
  CONSTRAINT "mos_execution_daily_execution_id_day_key" UNIQUE (execution_id, day)
);
ALTER TABLE public."mos_execution_daily" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_goals" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "name" text NOT NULL,
  "description" text,
  "sort_order" integer NOT NULL DEFAULT 0,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "archived_at" timestamp with time zone,
  "success_measures" jsonb NOT NULL DEFAULT '[]'::jsonb,
  CONSTRAINT "mos_goals_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mos_goals" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_holidays" (
  "day" date NOT NULL,
  "label_ar" text NOT NULL DEFAULT ''::text,
  "label_en" text NOT NULL DEFAULT ''::text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mos_holidays_pkey" PRIMARY KEY (day)
);
ALTER TABLE public."mos_holidays" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_late_events" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL,
  "task_source" text NOT NULL,
  "task_id" uuid NOT NULL,
  "content_id" uuid,
  "month_key" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mos_late_events_task_source_check" CHECK ((task_source = ANY (ARRAY['workflow'::text, 'manual'::text]))),
  CONSTRAINT "mos_late_events_pkey" PRIMARY KEY (id),
  CONSTRAINT "mos_late_events_task_id_key" UNIQUE (task_id)
);
ALTER TABLE public."mos_late_events" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_leaves" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL,
  "start_at" timestamp with time zone NOT NULL,
  "end_at" timestamp with time zone NOT NULL,
  "kind" text NOT NULL DEFAULT 'annual'::text,
  "status" text NOT NULL DEFAULT 'requested'::text,
  "note" text,
  "approved_by" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mos_leaves_check" CHECK ((end_at > start_at)),
  CONSTRAINT "mos_leaves_kind_check" CHECK ((kind = ANY (ARRAY['annual'::text, 'sick'::text, 'other'::text]))),
  CONSTRAINT "mos_leaves_status_check" CHECK ((status = ANY (ARRAY['requested'::text, 'approved'::text, 'rejected'::text]))),
  CONSTRAINT "mos_leaves_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mos_leaves" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_load_buckets" (
  "content_type_id" uuid NOT NULL,
  "bucket" text NOT NULL,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mos_load_buckets_bucket_check" CHECK ((bucket = ANY (ARRAY['post'::text, 'video'::text]))),
  CONSTRAINT "mos_load_buckets_pkey" PRIMARY KEY (content_type_id)
);
ALTER TABLE public."mos_load_buckets" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_manual_tasks" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "series_id" uuid,
  "occurrence_on" date,
  "title" text NOT NULL,
  "details" text,
  "assignee_user_id" uuid NOT NULL,
  "created_by_user_id" uuid NOT NULL,
  "campaign_id" uuid,
  "content_id" uuid,
  "goal_id" uuid,
  "project_id" uuid,
  "status" text NOT NULL DEFAULT 'open'::text,
  "due_at" timestamp with time zone,
  "done_note" text,
  "closed_at" timestamp with time zone,
  "closed_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "blocked" boolean NOT NULL DEFAULT false,
  "blocked_reason" text,
  "blocked_by" uuid,
  "blocked_at" timestamp with time zone,
  "late_flag" boolean NOT NULL DEFAULT false,
  "kind" text NOT NULL DEFAULT 'manual'::text,
  "ref_id" uuid,
  "entity_kind" text,
  "entity_id" uuid,
  "action" text,
  CONSTRAINT "mos_manual_tasks_kind_check" CHECK ((kind = ANY (ARRAY['manual'::text, 'caption_review'::text, 'refresh_decision'::text, 'plan_conflict'::text, 'ad_failed'::text, 'publish'::text]))),
  CONSTRAINT "mos_manual_tasks_occurrence_check" CHECK (((series_id IS NULL) = (occurrence_on IS NULL))),
  CONSTRAINT "mos_manual_tasks_status_check" CHECK ((status = ANY (ARRAY['open'::text, 'done'::text, 'cancelled'::text]))),
  CONSTRAINT "mos_manual_tasks_title_check" CHECK ((length(btrim(title)) > 0)),
  CONSTRAINT "mos_manual_tasks_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mos_manual_tasks" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_measure_types" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "key" text NOT NULL,
  "label_ar" text NOT NULL,
  "label_en" text NOT NULL,
  "direction" text NOT NULL DEFAULT 'higher'::text,
  "unit" text NOT NULL DEFAULT 'count'::text,
  "is_preset" boolean NOT NULL DEFAULT false,
  "sort_order" integer NOT NULL DEFAULT 0,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "archived_at" timestamp with time zone,
  "source" text NOT NULL DEFAULT 'none'::text,
  CONSTRAINT "mos_measure_types_direction_chk" CHECK ((direction = ANY (ARRAY['higher'::text, 'lower'::text]))),
  CONSTRAINT "mos_measure_types_source_check" CHECK ((source = ANY (ARRAY['impressions'::text, 'clicks'::text, 'leads'::text, 'qualified'::text, 'spend'::text, 'cpl'::text, 'cpl_qualified'::text, 'ctr'::text, 'none'::text]))),
  CONSTRAINT "mos_measure_types_unit_chk" CHECK ((unit = ANY (ARRAY['count'::text, 'currency'::text, 'percent'::text]))),
  CONSTRAINT "mos_measure_types_pkey" PRIMARY KEY (id),
  CONSTRAINT "mos_measure_types_key_key" UNIQUE (key)
);
ALTER TABLE public."mos_measure_types" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_meta_sync_state" (
  "ad_account_id" text NOT NULL,
  "is_enabled" boolean NOT NULL DEFAULT true,
  "holder_campaign_id" uuid,
  "currency" text,
  "last_synced_at" timestamp with time zone,
  "last_result" jsonb,
  "last_error" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mos_meta_sync_state_pkey" PRIMARY KEY (ad_account_id)
);
ALTER TABLE public."mos_meta_sync_state" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_metric_snapshots" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "publication_id" uuid NOT NULL,
  "captured_at" timestamp with time zone NOT NULL DEFAULT now(),
  "source" text NOT NULL DEFAULT 'manual'::text,
  "views" integer,
  "engagement" integer,
  "enquiries" integer,
  "extra" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "entered_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "likes" integer,
  "comments" integer,
  "saves" integer,
  CONSTRAINT "mos_snap_not_empty_check" CHECK (((views IS NOT NULL) OR (engagement IS NOT NULL) OR (enquiries IS NOT NULL) OR (likes IS NOT NULL) OR (comments IS NOT NULL) OR (saves IS NOT NULL) OR (extra <> '{}'::jsonb))),
  CONSTRAINT "mos_snap_source_check" CHECK ((source = ANY (ARRAY['manual'::text, 'api'::text]))),
  CONSTRAINT "mos_metric_snapshots_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mos_metric_snapshots" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_month_notes" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "month" date NOT NULL,
  "lane" text,
  "project_id" uuid,
  "batch_date" date,
  "kind" text NOT NULL,
  "body" text NOT NULL,
  "author_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mos_month_notes_kind_check" CHECK ((kind = ANY (ARRAY['month'::text, 'project'::text, 'row'::text, 'paid_batch'::text]))),
  CONSTRAINT "mos_month_notes_lane_check" CHECK ((lane = ANY (ARRAY['organic'::text, 'paid'::text]))),
  CONSTRAINT "mos_month_notes_shape" CHECK ((((kind = 'month'::text) AND (lane IS NULL) AND (project_id IS NULL) AND (batch_date IS NULL)) OR ((kind = 'project'::text) AND (lane IS NOT NULL) AND (project_id IS NOT NULL) AND (batch_date IS NULL)) OR ((kind = 'row'::text) AND (lane = 'organic'::text) AND (batch_date IS NOT NULL)) OR ((kind = 'paid_batch'::text) AND (lane = 'paid'::text) AND (batch_date IS NOT NULL) AND (project_id IS NOT NULL)))),
  CONSTRAINT "mos_month_notes_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mos_month_notes" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_month_template" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "enabled" boolean NOT NULL DEFAULT false,
  "posting_weekdays" integer[] NOT NULL DEFAULT ARRAY[0, 2, 4, 6],
  "posts_per_row" integer NOT NULL DEFAULT 3,
  "projects_per_month" integer NOT NULL DEFAULT 3,
  "creatives_per_project_week" integer NOT NULL DEFAULT 5,
  "campaign_length_days" integer NOT NULL DEFAULT 30,
  "budget_per_project" numeric NOT NULL DEFAULT 2000,
  "meta_template" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "lead_time_working_days" integer NOT NULL DEFAULT 10,
  "safety_margin_days" integer NOT NULL DEFAULT 2,
  "publish_time" time without time zone NOT NULL DEFAULT '18:00:00'::time without time zone,
  "intra_row_gap_minutes" integer NOT NULL DEFAULT 5,
  "min_spend_sar" numeric DEFAULT 150,
  "min_impressions" integer NOT NULL DEFAULT 2000,
  "min_leader_leads" integer NOT NULL DEFAULT 5,
  "leader_margin_pct" numeric NOT NULL DEFAULT 20,
  "general_topic_bank" text[] NOT NULL DEFAULT ARRAY[]::text[],
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "month_starts" jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT "mos_month_template_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mos_month_template" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_perf_kpi_goals" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "month_key" text NOT NULL,
  "metric" text NOT NULL,
  "comparator" text NOT NULL,
  "target" numeric NOT NULL,
  "bonus_pct" numeric NOT NULL,
  "label_ar" text,
  "label_en" text,
  "scope_campaign_ids" uuid[],
  "created_by" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mos_perf_kpi_goals_bonus_pct_check" CHECK ((bonus_pct > (0)::numeric)),
  CONSTRAINT "mos_perf_kpi_goals_comparator_check" CHECK ((comparator = ANY (ARRAY['lte'::text, 'gte'::text]))),
  CONSTRAINT "mos_perf_kpi_goals_metric_check" CHECK ((metric = ANY (ARRAY['cpl'::text, 'ctr'::text, 'cpc'::text, 'leads'::text, 'spend'::text]))),
  CONSTRAINT "mos_perf_kpi_goals_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mos_perf_kpi_goals" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_perf_kpi_recipients" (
  "goal_id" uuid NOT NULL,
  "subject_kind" text NOT NULL,
  "subject_id" uuid NOT NULL,
  CONSTRAINT "mos_perf_kpi_recipients_subject_kind_check" CHECK ((subject_kind = ANY (ARRAY['user'::text, 'role'::text]))),
  CONSTRAINT "mos_perf_kpi_recipients_pkey" PRIMARY KEY (goal_id, subject_kind, subject_id)
);
ALTER TABLE public."mos_perf_kpi_recipients" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_perf_kpi_results" (
  "goal_id" uuid NOT NULL,
  "actual" numeric,
  "hit" boolean NOT NULL DEFAULT false,
  "evaluated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mos_perf_kpi_results_pkey" PRIMARY KEY (goal_id)
);
ALTER TABLE public."mos_perf_kpi_results" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_perf_paid_monthly" (
  "month_key" text NOT NULL,
  "execution_id" uuid NOT NULL,
  "campaign_id" uuid,
  "spend" numeric,
  "impressions" bigint,
  "clicks" bigint,
  "leads" bigint,
  "synced_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mos_perf_paid_monthly_pkey" PRIMARY KEY (month_key, execution_id)
);
ALTER TABLE public."mos_perf_paid_monthly" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_perf_settings" (
  "id" boolean NOT NULL DEFAULT true,
  "ratings_enabled" boolean NOT NULL DEFAULT true,
  "xp_rewards_enabled" boolean NOT NULL DEFAULT true,
  "discipline_observe" boolean NOT NULL DEFAULT true,
  "deductions_enabled" boolean NOT NULL DEFAULT false,
  "kpi_bonus_enabled" boolean NOT NULL DEFAULT true,
  "cadence_enabled" boolean NOT NULL DEFAULT true,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "production_days_per_week" integer NOT NULL DEFAULT 6,
  CONSTRAINT "mos_perf_settings_id_check" CHECK (id),
  CONSTRAINT "mos_perf_settings_prod_days_chk" CHECK (((production_days_per_week >= 1) AND (production_days_per_week <= 7))),
  CONSTRAINT "mos_perf_settings_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mos_perf_settings" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_platform_accounts" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "platform" text NOT NULL,
  "handle" text,
  "label_ar" text NOT NULL,
  "label_en" text NOT NULL,
  "is_connected" boolean NOT NULL DEFAULT false,
  "can_publish" boolean NOT NULL DEFAULT false,
  "can_read_metrics" boolean NOT NULL DEFAULT false,
  "token_expires_at" timestamp with time zone,
  "sort_order" integer NOT NULL DEFAULT 0,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "archived_at" timestamp with time zone,
  "bundle_account_id" text,
  "bundle_account_type" text,
  "bundle_synced_at" timestamp with time zone,
  CONSTRAINT "mos_platform_accounts_pkey" PRIMARY KEY (id),
  CONSTRAINT "mos_platform_accounts_platform_handle_key" UNIQUE (platform, handle)
);
ALTER TABLE public."mos_platform_accounts" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_posting_targets" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "platform" text NOT NULL,
  "bucket" text NOT NULL,
  "per_day" integer NOT NULL,
  "weekday" smallint,
  "active" boolean NOT NULL DEFAULT true,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mos_posting_targets_bucket_check" CHECK ((bucket = ANY (ARRAY['post'::text, 'video'::text]))),
  CONSTRAINT "mos_posting_targets_per_day_check" CHECK ((per_day >= 0)),
  CONSTRAINT "mos_posting_targets_weekday_check" CHECK (((weekday >= 0) AND (weekday <= 6))),
  CONSTRAINT "mos_posting_targets_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mos_posting_targets" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_publications" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "content_id" uuid NOT NULL,
  "platform" text NOT NULL,
  "account_id" uuid,
  "status" text NOT NULL DEFAULT 'draft'::text,
  "scheduled_at" timestamp with time zone,
  "published_at" timestamp with time zone,
  "caption" text,
  "file_id" uuid,
  "external_url" text,
  "external_id" text,
  "published_by_user_id" uuid,
  "note" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "asset_id" uuid,
  "bundle_post_id" text,
  "bundle_status" text,
  "bundle_error" text,
  "bundle_synced_at" timestamp with time zone,
  "asset_ids" uuid[],
  "campaign_id" uuid,
  "execution_id" uuid,
  "batch_id" uuid,
  "planned_at" timestamp with time zone,
  "grid_row" integer,
  "grid_col" integer,
  "scheduled_timezone" text NOT NULL DEFAULT 'Asia/Riyadh'::text,
  "placement_variant" text,
  "pair_id" uuid,
  "hold_reason" text,
  "hold_detail" text,
  "hold_at" timestamp with time zone,
  "publish_attempts" integer NOT NULL DEFAULT 0,
  CONSTRAINT "mos_pub_published_at_check" CHECK (((status <> 'published'::text) OR (published_at IS NOT NULL))),
  CONSTRAINT "mos_pub_scheduled_at_check" CHECK (((status <> 'scheduled'::text) OR (scheduled_at IS NOT NULL))),
  CONSTRAINT "mos_pub_status_check" CHECK ((status = ANY (ARRAY['planned'::text, 'draft'::text, 'scheduled'::text, 'published'::text, 'cancelled'::text]))),
  CONSTRAINT "mos_publications_placement_variant_check" CHECK ((placement_variant = ANY (ARRAY['feed'::text, 'story'::text]))),
  CONSTRAINT "mos_publications_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mos_publications" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_publish_batches" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "plan_id" uuid,
  "campaign_id" uuid,
  "execution_id" uuid,
  "platform" text NOT NULL,
  "day" date NOT NULL,
  "sequence" integer NOT NULL DEFAULT 1,
  "batch_key" text,
  "status" text NOT NULL DEFAULT 'planned'::text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mos_publish_batches_status_check" CHECK ((status = ANY (ARRAY['planned'::text, 'on_track'::text, 'at_risk'::text, 'late'::text, 'done'::text]))),
  CONSTRAINT "mos_publish_batches_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mos_publish_batches" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_ref_counters" (
  "prefix" text NOT NULL,
  "next_number" integer NOT NULL DEFAULT 1,
  CONSTRAINT "mos_ref_counters_pkey" PRIMARY KEY (prefix)
);
ALTER TABLE public."mos_ref_counters" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_refresh_cycles" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "execution_id" uuid NOT NULL,
  "plan_id" uuid,
  "round" integer NOT NULL,
  "refresh_on" date,
  "ready_by" date,
  "production_start_on" date,
  "decision_due_on" date,
  "status" text NOT NULL DEFAULT 'scheduled'::text,
  "decision" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mos_refresh_cycles_status_check" CHECK ((status = ANY (ARRAY['scheduled'::text, 'producing'::text, 'ready'::text, 'deciding'::text, 'decided'::text, 'applying'::text, 'applied'::text, 'partial'::text, 'skipped'::text, 'cancelled'::text]))),
  CONSTRAINT "mos_refresh_cycles_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mos_refresh_cycles" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_reward_claims" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL,
  "reward_id" uuid NOT NULL,
  "cost_xp" integer NOT NULL,
  "status" text NOT NULL DEFAULT 'requested'::text,
  "decided_by" uuid,
  "requested_at" timestamp with time zone NOT NULL DEFAULT now(),
  "decided_at" timestamp with time zone,
  CONSTRAINT "mos_reward_claims_status_check" CHECK ((status = ANY (ARRAY['requested'::text, 'approved'::text, 'rejected'::text, 'consumed'::text]))),
  CONSTRAINT "mos_reward_claims_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mos_reward_claims" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_rewards" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "label_ar" text NOT NULL,
  "label_en" text NOT NULL,
  "cost_xp" integer NOT NULL,
  "kind" text NOT NULL DEFAULT 'day_off'::text,
  "active" boolean NOT NULL DEFAULT true,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mos_rewards_cost_xp_check" CHECK ((cost_xp > 0)),
  CONSTRAINT "mos_rewards_kind_check" CHECK ((kind = ANY (ARRAY['day_off'::text, 'other'::text]))),
  CONSTRAINT "mos_rewards_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mos_rewards" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_role_load" (
  "role_id" uuid NOT NULL,
  "bucket" text NOT NULL,
  "daily_new_tasks" integer NOT NULL DEFAULT 0,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mos_role_load_bucket_check" CHECK ((bucket = ANY (ARRAY['post'::text, 'video'::text]))),
  CONSTRAINT "mos_role_load_daily_new_tasks_check" CHECK ((daily_new_tasks >= 0)),
  CONSTRAINT "mos_role_load_pkey" PRIMARY KEY (role_id, bucket)
);
ALTER TABLE public."mos_role_load" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_role_sla" (
  "role_id" uuid NOT NULL,
  "bucket" text NOT NULL DEFAULT '*'::text,
  "step_key" text NOT NULL DEFAULT '*'::text,
  "sla_hours" numeric NOT NULL,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mos_role_sla_bucket_check" CHECK ((bucket = ANY (ARRAY['post'::text, 'video'::text, '*'::text]))),
  CONSTRAINT "mos_role_sla_sla_hours_check" CHECK ((sla_hours > (0)::numeric)),
  CONSTRAINT "mos_role_sla_pkey" PRIMARY KEY (role_id, bucket, step_key)
);
ALTER TABLE public."mos_role_sla" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_scene_references" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "scene_id" uuid,
  "draft_id" uuid,
  "draft_scene_index" integer,
  "content_id" uuid NOT NULL,
  "kind" text NOT NULL,
  "ref_id" uuid,
  "frame_url" text,
  "open_url" text,
  "start_ms" integer,
  "end_ms" integer,
  "reason" text,
  "learn_element" text,
  "adaptation_notes" text,
  "usage_class" text NOT NULL DEFAULT 'reference_only'::text,
  "gap" jsonb,
  "rank" integer,
  "similarity" numeric,
  "status" text NOT NULL DEFAULT 'suggested'::text,
  "created_by" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mos_scene_references_competitor_reference_only" CHECK (((kind <> 'competitor_shot'::text) OR (usage_class = 'reference_only'::text))),
  CONSTRAINT "mos_scene_references_kind_check" CHECK ((kind = ANY (ARRAY['competitor_shot'::text, 'wassel_asset'::text, 'gap'::text]))),
  CONSTRAINT "mos_scene_references_status_check" CHECK ((status = ANY (ARRAY['suggested'::text, 'accepted'::text, 'rejected'::text]))),
  CONSTRAINT "mos_scene_references_target" CHECK (((scene_id IS NOT NULL) OR ((draft_id IS NOT NULL) AND (draft_scene_index IS NOT NULL)))),
  CONSTRAINT "mos_scene_references_usage_class_check" CHECK ((usage_class = ANY (ARRAY['reference_only'::text, 'usable'::text]))),
  CONSTRAINT "mos_scene_references_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mos_scene_references" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_scenes" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "content_id" uuid NOT NULL,
  "position" integer NOT NULL,
  "start_sec" numeric(6,2),
  "end_sec" numeric(6,2),
  "visual" text,
  "voiceover" text,
  "on_screen_text" text,
  "footage_status" text NOT NULL DEFAULT 'missing'::text,
  "asset_id" uuid,
  "note" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "source" text NOT NULL DEFAULT 'manual'::text,
  "source_draft_id" uuid,
  "last_edited_by" uuid,
  "manually_edited_at" timestamp with time zone,
  "purpose" text,
  "visual_intent" jsonb,
  "fact_refs" jsonb,
  CONSTRAINT "mos_scenes_footage_check" CHECK ((footage_status = ANY (ARRAY['have'::text, 'to_make'::text, 'missing'::text, 'template'::text]))),
  CONSTRAINT "mos_scenes_source_check" CHECK ((source = ANY (ARRAY['manual'::text, 'ai'::text]))),
  CONSTRAINT "mos_scenes_pkey" PRIMARY KEY (id),
  CONSTRAINT "mos_scenes_content_id_position_key" UNIQUE (content_id, "position")
);
ALTER TABLE public."mos_scenes" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_script_drafts" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "job_id" uuid,
  "content_id" uuid NOT NULL,
  "recipe" text NOT NULL,
  "brief" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "facts" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "exemplars" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "plan" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "scenes" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "hooks" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "chosen_hook" integer,
  "review" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "status" text NOT NULL DEFAULT 'draft'::text,
  "applied_scene_ids" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "approved_by" uuid,
  "applied_at" timestamp with time zone,
  "roles" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "cost_usd" numeric NOT NULL DEFAULT 0,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mos_script_drafts_status_check" CHECK ((status = ANY (ARRAY['draft'::text, 'needs_attention'::text, 'applied'::text, 'discarded'::text]))),
  CONSTRAINT "mos_script_drafts_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mos_script_drafts" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_script_feedback" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "draft_id" uuid,
  "content_id" uuid NOT NULL,
  "rating" integer,
  "note" text,
  "diff" jsonb,
  "created_by" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mos_script_feedback_rating_check" CHECK (((rating >= 1) AND (rating <= 5))),
  CONSTRAINT "mos_script_feedback_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mos_script_feedback" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_script_jobs" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "content_id" uuid NOT NULL,
  "recipe" text NOT NULL,
  "requested_by" uuid,
  "status" text NOT NULL DEFAULT 'queued'::text,
  "worker_id" text,
  "attempts" integer NOT NULL DEFAULT 0,
  "scene_count" integer,
  "hooks" jsonb,
  "error" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "started_at" timestamp with time zone,
  "finished_at" timestamp with time zone,
  "draft_id" uuid,
  "brief" jsonb,
  "stage" text,
  "cost_usd" numeric NOT NULL DEFAULT 0,
  "roles" jsonb,
  "error_kind" text,
  CONSTRAINT "mos_script_jobs_status_check" CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'completed'::text, 'failed'::text]))),
  CONSTRAINT "mos_script_jobs_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mos_script_jobs" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_script_recipes" (
  "key" text NOT NULL,
  "label_ar" text NOT NULL,
  "label_en" text NOT NULL,
  "structure" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "guidance" text NOT NULL,
  "default_duration_sec" integer NOT NULL DEFAULT 45,
  "scene_count_hint" integer NOT NULL DEFAULT 7,
  "retrieval_content_types" text[] NOT NULL DEFAULT '{}'::text[],
  "requires_facts" text[] NOT NULL DEFAULT '{}'::text[],
  "version" integer NOT NULL DEFAULT 1,
  "is_active" boolean NOT NULL DEFAULT true,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mos_script_recipes_pkey" PRIMARY KEY (key)
);
ALTER TABLE public."mos_script_recipes" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_settings" (
  "key" text NOT NULL,
  "value" jsonb NOT NULL,
  "updated_by_user_id" uuid,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mos_settings_pkey" PRIMARY KEY (key)
);
ALTER TABLE public."mos_settings" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_shoot_items" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "request_id" uuid NOT NULL,
  "scene_id" uuid,
  "content_id" uuid,
  "description" text NOT NULL,
  "done" boolean NOT NULL DEFAULT false,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mos_shoot_items_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mos_shoot_items" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_shoot_requests" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "ref" text,
  "title" text NOT NULL,
  "project_id" uuid,
  "status" text NOT NULL DEFAULT 'requested'::text,
  "scheduled_at" timestamp with time zone,
  "location" text,
  "note" text,
  "requested_by_user_id" uuid,
  "assigned_role" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "delivered_at" timestamp with time zone,
  "crew" text,
  "duration_estimate" text,
  CONSTRAINT "mos_shoot_requests_status_check" CHECK ((status = ANY (ARRAY['requested'::text, 'scheduled'::text, 'shot'::text, 'delivered'::text, 'cancelled'::text]))),
  CONSTRAINT "mos_shoot_requests_pkey" PRIMARY KEY (id),
  CONSTRAINT "mos_shoot_requests_ref_key" UNIQUE (ref)
);
ALTER TABLE public."mos_shoot_requests" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_step_effort" (
  "workflow_key" text NOT NULL,
  "step_key" text NOT NULL,
  "bucket" text NOT NULL,
  "working_days" numeric NOT NULL DEFAULT 1,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mos_step_effort_working_days_check" CHECK ((working_days > (0)::numeric)),
  CONSTRAINT "mos_step_effort_pkey" PRIMARY KEY (workflow_key, step_key, bucket)
);
ALTER TABLE public."mos_step_effort" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_step_rules" (
  "step_key" text NOT NULL,
  "sort_order" integer NOT NULL,
  "allowance_hours" numeric NOT NULL,
  "capacity_key" text,
  "daily_limit" integer,
  "label_ar" text NOT NULL,
  "label_en" text NOT NULL,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "target_hours" numeric,
  CONSTRAINT "mos_step_rules_allowance_hours_check" CHECK ((allowance_hours > (0)::numeric)),
  CONSTRAINT "mos_step_rules_check" CHECK (((capacity_key IS NULL) = (daily_limit IS NULL))),
  CONSTRAINT "mos_step_rules_daily_limit_check" CHECK (((daily_limit IS NULL) OR (daily_limit > 0))),
  CONSTRAINT "mos_step_rules_target_check" CHECK (((target_hours IS NULL) OR ((target_hours > (0)::numeric) AND (target_hours <= allowance_hours)))),
  CONSTRAINT "mos_step_rules_pkey" PRIMARY KEY (step_key)
);
ALTER TABLE public."mos_step_rules" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_task_reservations" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "plan_id" uuid,
  "cycle_id" uuid,
  "content_id" uuid,
  "content_key" text,
  "step_key" text NOT NULL,
  "role_key" text NOT NULL,
  "assignee_user_id" uuid,
  "bucket" text NOT NULL DEFAULT 'post'::text,
  "planned_start" date NOT NULL,
  "planned_end" date NOT NULL,
  "weight" numeric NOT NULL DEFAULT 1,
  "status" text NOT NULL DEFAULT 'reserved'::text,
  "consumed_task_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "row_id" uuid,
  "superseded_by_plan_id" uuid,
  "superseded_at" timestamp with time zone,
  CONSTRAINT "mos_task_reservations_status_check" CHECK ((status = ANY (ARRAY['reserved'::text, 'bound'::text, 'stale'::text, 'consumed'::text, 'released'::text, 'superseded'::text]))),
  CONSTRAINT "mos_task_reservations_weight_check" CHECK ((weight > (0)::numeric)),
  CONSTRAINT "mos_task_reservations_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mos_task_reservations" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_task_series" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "title" text NOT NULL,
  "details" text,
  "assignee_user_id" uuid NOT NULL,
  "created_by_user_id" uuid NOT NULL,
  "campaign_id" uuid,
  "content_id" uuid,
  "goal_id" uuid,
  "project_id" uuid,
  "freq" text NOT NULL,
  "interval_n" integer NOT NULL DEFAULT 1,
  "byweekday" smallint[] NOT NULL DEFAULT '{}'::smallint[],
  "bymonthday" smallint,
  "due_time" time without time zone NOT NULL DEFAULT '12:00:00'::time without time zone,
  "starts_on" date NOT NULL DEFAULT CURRENT_DATE,
  "ends_on" date,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mos_task_series_freq_check" CHECK ((freq = ANY (ARRAY['daily'::text, 'weekly'::text, 'monthly'::text]))),
  CONSTRAINT "mos_task_series_interval_check" CHECK (((interval_n >= 1) AND (interval_n <= 52))),
  CONSTRAINT "mos_task_series_monthly_check" CHECK (((freq <> 'monthly'::text) OR ((bymonthday >= 1) AND (bymonthday <= 31)))),
  CONSTRAINT "mos_task_series_weekly_check" CHECK (((freq <> 'weekly'::text) OR (array_length(byweekday, 1) >= 1))),
  CONSTRAINT "mos_task_series_window_check" CHECK (((ends_on IS NULL) OR (ends_on >= starts_on))),
  CONSTRAINT "mos_task_series_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mos_task_series" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_user_capacity" (
  "user_id" uuid NOT NULL,
  "bucket" text NOT NULL,
  "daily_slots" numeric NOT NULL DEFAULT 0,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mos_user_capacity_daily_slots_check" CHECK ((daily_slots >= (0)::numeric)),
  CONSTRAINT "mos_user_capacity_pkey" PRIMARY KEY (user_id, bucket)
);
ALTER TABLE public."mos_user_capacity" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."mos_xp_ledger" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL,
  "source" text NOT NULL,
  "ref_id" uuid,
  "points" integer NOT NULL,
  "note" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mos_xp_ledger_source_check" CHECK ((source = ANY (ARRAY['rating'::text, 'on_time'::text, 'reward_spend'::text, 'adjustment'::text]))),
  CONSTRAINT "mos_xp_ledger_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."mos_xp_ledger" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."next_action_backstop_state" (
  "singleton" boolean NOT NULL DEFAULT true,
  "last_run_on" date,
  "last_run_at" timestamp with time zone,
  CONSTRAINT "next_action_backstop_state_singleton_check" CHECK (singleton),
  CONSTRAINT "next_action_backstop_state_pkey" PRIMARY KEY (singleton)
);
ALTER TABLE public."next_action_backstop_state" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."notification_deliveries" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "notification_id" uuid NOT NULL,
  "channel" text NOT NULL,
  "status" text NOT NULL DEFAULT 'pending'::text,
  "attempts" integer NOT NULL DEFAULT 0,
  "last_error" text,
  "claimed_at" timestamp with time zone,
  "sent_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now(),
  CONSTRAINT "notification_deliveries_channel_check" CHECK ((channel = 'whatsapp'::text)),
  CONSTRAINT "notification_deliveries_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'running'::text, 'sent'::text, 'failed'::text, 'skipped'::text]))),
  CONSTRAINT "notification_deliveries_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."notification_deliveries" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."notification_prefs" (
  "user_id" uuid NOT NULL,
  "whatsapp_enabled" boolean NOT NULL DEFAULT true,
  "digest_hour" integer NOT NULL DEFAULT 8,
  "quiet_from" integer,
  "quiet_to" integer,
  "updated_at" timestamp with time zone DEFAULT now(),
  CONSTRAINT "notification_prefs_digest_hour_check" CHECK (((digest_hour >= 0) AND (digest_hour <= 23))),
  CONSTRAINT "notification_prefs_quiet_from_check" CHECK (((quiet_from >= 0) AND (quiet_from <= 23))),
  CONSTRAINT "notification_prefs_quiet_to_check" CHECK (((quiet_to >= 0) AND (quiet_to <= 23))),
  CONSTRAINT "notification_prefs_pkey" PRIMARY KEY (user_id)
);
ALTER TABLE public."notification_prefs" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."notification_rules" (
  "role_id" uuid NOT NULL,
  "event" text NOT NULL,
  "channel" text NOT NULL,
  "timing" text NOT NULL DEFAULT 'immediate'::text,
  "enabled" boolean NOT NULL DEFAULT true,
  "updated_at" timestamp with time zone DEFAULT now(),
  CONSTRAINT "notification_rules_channel_check" CHECK ((channel = ANY (ARRAY['inapp'::text, 'push'::text, 'whatsapp'::text]))),
  CONSTRAINT "notification_rules_timing_check" CHECK ((timing = ANY (ARRAY['immediate'::text, 'digest'::text]))),
  CONSTRAINT "notification_rules_pkey" PRIMARY KEY (role_id, event, channel)
);
ALTER TABLE public."notification_rules" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."notifications" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL,
  "workspace" text NOT NULL DEFAULT 'marketing'::text,
  "kind" text NOT NULL,
  "title_ar" text NOT NULL,
  "title_en" text,
  "body_ar" text,
  "body_en" text,
  "url" text,
  "read_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "dedupe_key" text,
  CONSTRAINT "notifications_workspace_check" CHECK ((workspace = ANY (ARRAY['marketing'::text, 'sales'::text, 'system'::text]))),
  CONSTRAINT "notifications_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."notifications" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."office_do_not_contact" (
  "phone" text NOT NULL,
  "reason" text,
  "source" text NOT NULL DEFAULT 'reply'::text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "office_do_not_contact_pkey" PRIMARY KEY (phone)
);
ALTER TABLE public."office_do_not_contact" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."office_outreach" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "request_id" uuid NOT NULL,
  "client_id" uuid,
  "office_id" uuid NOT NULL,
  "office_phone" text NOT NULL,
  "office_name" text,
  "device_id" text NOT NULL,
  "body" text NOT NULL,
  "status" text NOT NULL DEFAULT 'queued'::text,
  "job_id" uuid,
  "deliver_at" timestamp with time zone NOT NULL,
  "sent_at" timestamp with time zone,
  "replied_at" timestamp with time zone,
  "reply_preview" text,
  "error" text,
  "created_by" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "office_outreach_status_check" CHECK ((status = ANY (ARRAY['queued'::text, 'sent'::text, 'failed'::text, 'cancelled'::text]))),
  CONSTRAINT "office_outreach_pkey" PRIMARY KEY (id),
  CONSTRAINT "office_outreach_request_id_office_id_key" UNIQUE (request_id, office_id)
);
ALTER TABLE public."office_outreach" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."office_outreach_settings" (
  "id" integer NOT NULL DEFAULT 1,
  "device_id" text,
  "line_started_on" date,
  "send_start_hour" integer NOT NULL DEFAULT 9,
  "send_end_hour" integer NOT NULL DEFAULT 21,
  "recontact_days" integer NOT NULL DEFAULT 14,
  "ramp" jsonb NOT NULL DEFAULT '[{"per_day": 0, "from_day": 0, "max_gap_s": 0, "min_gap_s": 0}, {"per_day": 10, "from_day": 4, "max_gap_s": 1200, "min_gap_s": 600}, {"per_day": 25, "from_day": 7, "max_gap_s": 720, "min_gap_s": 360}, {"per_day": 40, "from_day": 14, "max_gap_s": 480, "min_gap_s": 240}]'::jsonb,
  "low_reply_rate" numeric NOT NULL DEFAULT 0.20,
  "low_reply_min_sent" integer NOT NULL DEFAULT 20,
  "paused_until" timestamp with time zone,
  "pause_reason" text,
  "half_cap_until" date,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "office_outreach_settings_id_check" CHECK ((id = 1)),
  CONSTRAINT "office_outreach_settings_recontact_days_check" CHECK ((recontact_days >= 0)),
  CONSTRAINT "office_outreach_settings_send_end_hour_check" CHECK (((send_end_hour >= 1) AND (send_end_hour <= 24))),
  CONSTRAINT "office_outreach_settings_send_start_hour_check" CHECK (((send_start_hour >= 0) AND (send_start_hour <= 23))),
  CONSTRAINT "office_outreach_settings_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."office_outreach_settings" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."page_capture_manifest" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "snapshot_id" uuid NOT NULL,
  "section" text NOT NULL,
  "state" text NOT NULL,
  "why_expected" text NOT NULL,
  "artifact_id" uuid,
  "note" text,
  CONSTRAINT "page_capture_manifest_state_check" CHECK ((state = ANY (ARRAY['captured'::text, 'not_present'::text, 'not_applicable'::text, 'missing_expected'::text, 'blocked'::text, 'failed'::text, 'unknown'::text]))),
  CONSTRAINT "page_capture_manifest_pkey" PRIMARY KEY (id),
  CONSTRAINT "page_capture_manifest_snapshot_id_section_key" UNIQUE (snapshot_id, section)
);
ALTER TABLE public."page_capture_manifest" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."pdf_compress_jobs" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "file_id" uuid NOT NULL,
  "status" text NOT NULL DEFAULT 'queued'::text,
  "attempts" integer NOT NULL DEFAULT 0,
  "worker_id" text,
  "error" text,
  "result_file_id" uuid,
  "original_bytes" bigint,
  "compressed_bytes" bigint,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "started_at" timestamp with time zone,
  "finished_at" timestamp with time zone,
  CONSTRAINT "pdf_compress_jobs_status_check" CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'completed'::text, 'failed'::text]))),
  CONSTRAINT "pdf_compress_jobs_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."pdf_compress_jobs" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."portal_email_otp_claims" (
  "mailbox_fingerprint" text NOT NULL,
  "message_id" text NOT NULL,
  "job_id" uuid,
  "claimed_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "portal_email_otp_claims_pkey" PRIMARY KEY (mailbox_fingerprint, message_id)
);
ALTER TABLE public."portal_email_otp_claims" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."portal_registration_jobs" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "portal_record_id" uuid NOT NULL,
  "client_record_id" uuid,
  "project_record_id" uuid,
  "user_id" uuid,
  "status" text NOT NULL DEFAULT 'queued'::text,
  "phase" text,
  "phase_ar" text,
  "phase_en" text,
  "lead_data" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "login_phone" text,
  "input_request" jsonb,
  "input_value" text,
  "input_requested_at" timestamp with time zone,
  "input_submitted_at" timestamp with time zone,
  "browserbase_session_id" text,
  "live_view_url" text,
  "screenshots" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "result" jsonb,
  "error_message" text,
  "attempts" integer NOT NULL DEFAULT 0,
  "worker_id" text,
  "heartbeat_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "started_at" timestamp with time zone,
  "finished_at" timestamp with time zone,
  "origin" text NOT NULL DEFAULT 'manual'::text,
  "attribution_id" uuid,
  "parked_at" timestamp with time zone,
  "kind" text NOT NULL DEFAULT 'register'::text,
  "interest_id" uuid,
  CONSTRAINT "portal_registration_jobs_client_required" CHECK (((kind = 'status_check'::text) OR (client_record_id IS NOT NULL))),
  CONSTRAINT "portal_registration_jobs_kind_check" CHECK ((kind = ANY (ARRAY['register'::text, 'status_check'::text]))),
  CONSTRAINT "portal_registration_jobs_origin_check" CHECK ((origin = ANY (ARRAY['manual'::text, 'auto'::text]))),
  CONSTRAINT "portal_registration_jobs_status_check" CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'awaiting_input'::text, 'done'::text, 'failed'::text, 'cancelled'::text, 'already_registered'::text]))),
  CONSTRAINT "portal_registration_jobs_user_required" CHECK (((user_id IS NOT NULL) OR (kind = 'status_check'::text) OR ((status = 'failed'::text) AND ((result ->> 'skip_reason'::text) = 'no_owner'::text)))),
  CONSTRAINT "portal_registration_jobs_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."portal_registration_jobs" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."posts" (
  "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
  "operation_id" uuid NOT NULL,
  "project_record_id" uuid NOT NULL,
  "post_number" integer NOT NULL,
  "status" text NOT NULL DEFAULT 'pending'::text,
  "type" text,
  "components" text,
  "visual" text,
  "usage" text,
  "title" text,
  "design_text_1" text,
  "design_text_2" text,
  "design_text_3" text,
  "caption" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "posts_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'writing'::text, 'draft_ready'::text, 'approved'::text, 'published'::text, 'failed'::text]))),
  CONSTRAINT "posts_pkey" PRIMARY KEY (id),
  CONSTRAINT "posts_operation_id_post_number_key" UNIQUE (operation_id, post_number)
);
ALTER TABLE public."posts" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."preference_presets" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "name" text NOT NULL,
  "city_id" text,
  "country_code" text,
  "items" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "created_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "preference_presets_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."preference_presets" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."profiles" (
  "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
  "label_ar" text NOT NULL,
  "label_en" text NOT NULL,
  "model_permissions" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "is_system" boolean NOT NULL DEFAULT false,
  "is_admin" boolean NOT NULL DEFAULT false,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "hidden_view_ids" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "hidden_button_ids" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "page_access" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "can_view_workflows" boolean NOT NULL DEFAULT false,
  CONSTRAINT "profiles_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."profiles" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."project_points" (
  "record_id" uuid NOT NULL,
  "geom" geometry(Point,4326),
  "district_id" uuid,
  "is_active" boolean NOT NULL DEFAULT true,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "project_points_pkey" PRIMARY KEY (record_id)
);
ALTER TABLE public."project_points" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."project_public_content" (
  "project_id" uuid NOT NULL,
  "lang" text NOT NULL,
  "hero_description" text,
  "overview" text,
  "highlights" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "seo_description" text,
  "source_fact_hash" text,
  "provider" text,
  "model" text,
  "generated_at" timestamp with time zone,
  "validation_status" text NOT NULL DEFAULT 'pending'::text,
  "human_edited" boolean NOT NULL DEFAULT false,
  "locked" boolean NOT NULL DEFAULT false,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "project_public_content_lang_check" CHECK ((lang = ANY (ARRAY['ar'::text, 'en'::text]))),
  CONSTRAINT "project_public_content_validation_status_check" CHECK ((validation_status = ANY (ARRAY['pending'::text, 'valid'::text, 'invalid'::text]))),
  CONSTRAINT "project_public_content_pkey" PRIMARY KEY (project_id, lang)
);
ALTER TABLE public."project_public_content" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."project_update_changes" (
  "id" bigint NOT NULL DEFAULT nextval('project_update_changes_id_seq'::regclass),
  "run_id" uuid NOT NULL,
  "project_id" uuid,
  "record_id" uuid NOT NULL,
  "model" text NOT NULL,
  "action" text NOT NULL,
  "before" jsonb,
  "after" jsonb NOT NULL,
  "reason" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "reverted_at" timestamp with time zone,
  "revert_note" text,
  CONSTRAINT "project_update_changes_action_check" CHECK ((action = ANY (ARRAY['update'::text, 'create'::text, 'delete'::text]))),
  CONSTRAINT "project_update_changes_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."project_update_changes" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."project_update_code_hwm" (
  "kind" text NOT NULL,
  "last" integer NOT NULL,
  CONSTRAINT "project_update_code_hwm_pkey" PRIMARY KEY (kind)
);
ALTER TABLE public."project_update_code_hwm" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."project_update_groups" (
  "chat_wid" text NOT NULL,
  "label" text NOT NULL,
  "company_ids" uuid[] NOT NULL,
  "is_enabled" boolean NOT NULL DEFAULT true,
  "read_through" timestamp with time zone,
  "last_run_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "priority" integer NOT NULL DEFAULT 0,
  CONSTRAINT "project_update_groups_pkey" PRIMARY KEY (chat_wid)
);
ALTER TABLE public."project_update_groups" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."project_update_incomplete_notices" (
  "project_id" uuid NOT NULL,
  "signature" text NOT NULL,
  "notified_at" timestamp with time zone NOT NULL DEFAULT now(),
  "job_id" uuid,
  CONSTRAINT "project_update_incomplete_notices_pkey" PRIMARY KEY (project_id)
);
ALTER TABLE public."project_update_incomplete_notices" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."project_update_runs" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "run_key" text NOT NULL,
  "source_type" text NOT NULL,
  "trigger" text NOT NULL,
  "dry_run" boolean NOT NULL DEFAULT false,
  "params" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "status" text NOT NULL DEFAULT 'queued'::text,
  "outcome" text,
  "summary" jsonb,
  "error" text,
  "attempts" integer NOT NULL DEFAULT 0,
  "claimed_by" text,
  "started_at" timestamp with time zone,
  "heartbeat_at" timestamp with time zone,
  "finished_at" timestamp with time zone,
  "reverted_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "not_before" timestamp with time zone,
  CONSTRAINT "project_update_runs_outcome_check" CHECK ((outcome = ANY (ARRAY['applied'::text, 'no_change'::text, 'held'::text, 'partial'::text, 'dry_run'::text]))),
  CONSTRAINT "project_update_runs_status_check" CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'done'::text, 'failed'::text, 'cancelled'::text]))),
  CONSTRAINT "project_update_runs_trigger_check" CHECK ((trigger = ANY (ARRAY['schedule'::text, 'manual'::text, 'whatsapp'::text]))),
  CONSTRAINT "project_update_runs_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."project_update_runs" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."project_update_settings" (
  "id" integer NOT NULL DEFAULT 1,
  "is_enabled" boolean NOT NULL DEFAULT true,
  "scheduled_sources" text[] NOT NULL DEFAULT ARRAY['riva_broker'::text],
  "brake_share" numeric NOT NULL DEFAULT 0.5,
  "brake_min_units" integer NOT NULL DEFAULT 6,
  "max_failed_runs_per_day" integer NOT NULL DEFAULT 3,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "whatsapp_enabled" boolean NOT NULL DEFAULT false,
  "whatsapp_debounce_seconds" integer NOT NULL DEFAULT 180,
  "whatsapp_max_wait_seconds" integer NOT NULL DEFAULT 900,
  CONSTRAINT "project_update_settings_brake_min_units_check" CHECK ((brake_min_units >= 1)),
  CONSTRAINT "project_update_settings_brake_share_check" CHECK (((brake_share > (0)::numeric) AND (brake_share <= (1)::numeric))),
  CONSTRAINT "project_update_settings_id_check" CHECK ((id = 1)),
  CONSTRAINT "project_update_settings_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."project_update_settings" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."public_dashboard_rate_limit" (
  "token" text NOT NULL,
  "window_start" timestamp with time zone NOT NULL,
  "hit_count" integer NOT NULL DEFAULT 0,
  CONSTRAINT "public_dashboard_rate_limit_pkey" PRIMARY KEY (token, window_start)
);
ALTER TABLE public."public_dashboard_rate_limit" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."push_builtin_settings" (
  "id" integer NOT NULL DEFAULT 1,
  "hot_lead_enabled" boolean NOT NULL DEFAULT true,
  "customer_replied_enabled" boolean NOT NULL DEFAULT true,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_by" uuid,
  "whatsapp_inbound_enabled" boolean NOT NULL DEFAULT true,
  "whatsapp_inbox_user_id" uuid,
  CONSTRAINT "push_builtin_settings_id_check" CHECK ((id = 1)),
  CONSTRAINT "push_builtin_settings_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."push_builtin_settings" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."push_outbox" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL,
  "kind" text NOT NULL,
  "title" text NOT NULL,
  "body" text NOT NULL,
  "url" text,
  "tag" text,
  "dedupe_key" text,
  "status" text NOT NULL DEFAULT 'pending'::text,
  "attempts" integer NOT NULL DEFAULT 0,
  "error" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "claimed_at" timestamp with time zone,
  "sent_at" timestamp with time zone,
  "note" text,
  "delivered" integer NOT NULL DEFAULT 0,
  CONSTRAINT "push_outbox_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."push_outbox" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."push_subscriptions" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL,
  "auth_uid" uuid NOT NULL,
  "endpoint" text NOT NULL,
  "p256dh" text NOT NULL,
  "auth" text NOT NULL,
  "user_agent" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "last_success_at" timestamp with time zone,
  "failure_count" integer NOT NULL DEFAULT 0,
  CONSTRAINT "push_subscriptions_pkey" PRIMARY KEY (id),
  CONSTRAINT "push_subscriptions_endpoint_key" UNIQUE (endpoint)
);
ALTER TABLE public."push_subscriptions" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."query_perf_snapshot" (
  "id" bigint NOT NULL DEFAULT nextval('query_perf_snapshot_id_seq'::regclass),
  "taken_at" timestamp with time zone NOT NULL DEFAULT now(),
  "threshold_ms" numeric NOT NULL,
  "rows" jsonb NOT NULL,
  CONSTRAINT "query_perf_snapshot_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."query_perf_snapshot" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."raw_blobs" (
  "content_hash" text NOT NULL,
  "media_type" text NOT NULL,
  "size_bytes" bigint NOT NULL,
  "storage_bucket" text,
  "storage_object_path" text,
  "aqar_evidence_listing_id" text,
  "first_seen" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "raw_blobs_bucket_with_path" CHECK (((storage_object_path IS NULL) = (storage_bucket IS NULL))),
  CONSTRAINT "raw_blobs_content_hash_check" CHECK ((content_hash ~ '^[a-f0-9]{64}$'::text)),
  CONSTRAINT "raw_blobs_exactly_one_location" CHECK (((((storage_object_path IS NOT NULL))::integer + ((aqar_evidence_listing_id IS NOT NULL))::integer) = 1)),
  CONSTRAINT "raw_blobs_size_bytes_check" CHECK ((size_bytes >= 0)),
  CONSTRAINT "raw_blobs_pkey" PRIMARY KEY (content_hash)
);
ALTER TABLE public."raw_blobs" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."raw_snapshot_artifacts" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "snapshot_id" uuid NOT NULL,
  "artifact_type" text NOT NULL,
  "media_type" text,
  "source_url_or_endpoint" text,
  "content_hash" text,
  "retention_mode" text NOT NULL,
  "retention_state" text NOT NULL,
  "http_status" integer,
  "parser_hint" text,
  "completeness" text NOT NULL DEFAULT 'complete'::text,
  "order_index" integer,
  "caption" text,
  "width" integer,
  "height" integer,
  "duration_seconds" numeric,
  "media_metadata" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "captured_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "artifact_bytes_present_unless_url_only" CHECK (((retention_mode = 'source_url_metadata_only'::text) OR (content_hash IS NOT NULL))),
  CONSTRAINT "raw_snapshot_artifacts_completeness_check" CHECK ((completeness = ANY (ARRAY['complete'::text, 'partial'::text, 'unknown'::text]))),
  CONSTRAINT "raw_snapshot_artifacts_retention_mode_check" CHECK ((retention_mode = ANY (ARRAY['original_bytes'::text, 'immutable_mirror'::text, 'manifest_and_segments'::text, 'source_url_metadata_only'::text, 'existing_storage_ref'::text]))),
  CONSTRAINT "raw_snapshot_artifacts_retention_state_check" CHECK ((retention_state = ANY (ARRAY['durable_original'::text, 'durable_existing_asset'::text, 'external_reference_only'::text, 'retention_failed'::text, 'not_applicable'::text]))),
  CONSTRAINT "retention_mode_state_consistent" CHECK ((((retention_mode = 'existing_storage_ref'::text) AND (retention_state = ANY (ARRAY['durable_existing_asset'::text, 'retention_failed'::text]))) OR ((retention_mode = 'source_url_metadata_only'::text) AND (retention_state = ANY (ARRAY['external_reference_only'::text, 'not_applicable'::text]))) OR ((retention_mode = ANY (ARRAY['original_bytes'::text, 'immutable_mirror'::text, 'manifest_and_segments'::text])) AND (retention_state = ANY (ARRAY['durable_original'::text, 'retention_failed'::text]))))),
  CONSTRAINT "raw_snapshot_artifacts_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."raw_snapshot_artifacts" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."raw_snapshots" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "source" text NOT NULL,
  "external_id" text NOT NULL,
  "captured_at" timestamp with time zone NOT NULL DEFAULT now(),
  "capture_class" text NOT NULL,
  "adapter_id" text NOT NULL,
  "adapter_version" text NOT NULL,
  "manifest_hash" text NOT NULL,
  "media_summary" jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT "raw_snapshots_capture_class_check" CHECK ((capture_class = ANY (ARRAY['complete'::text, 'partial'::text, 'blocked'::text, 'failed'::text]))),
  CONSTRAINT "raw_snapshots_external_id_check" CHECK ((btrim(external_id) <> ''::text)),
  CONSTRAINT "raw_snapshots_manifest_hash_check" CHECK ((manifest_hash ~ '^[a-f0-9]{64}$'::text)),
  CONSTRAINT "raw_snapshots_media_summary_obj" CHECK ((jsonb_typeof(media_summary) = 'object'::text)),
  CONSTRAINT "raw_snapshots_pkey" PRIMARY KEY (id),
  CONSTRAINT "raw_snapshots_source_external_id_manifest_hash_key" UNIQUE (source, external_id, manifest_hash)
);
ALTER TABLE public."raw_snapshots" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."record_conflict_counters" (
  "record_id" uuid NOT NULL,
  "session_id" text NOT NULL,
  "window_start" timestamp with time zone NOT NULL,
  "count" integer NOT NULL,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "record_conflict_counters_pkey" PRIMARY KEY (record_id, session_id)
);
ALTER TABLE public."record_conflict_counters" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."record_save_blocks" (
  "record_id" uuid NOT NULL,
  "model_id" uuid,
  "blocked_until" timestamp with time zone NOT NULL,
  "reason" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "created_by" text,
  "mode" text NOT NULL DEFAULT 'reject'::text,
  CONSTRAINT "record_save_blocks_pkey" PRIMARY KEY (record_id)
);
ALTER TABLE public."record_save_blocks" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."records" (
  "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
  "model_id" uuid NOT NULL,
  "data" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "created_by_user_id" uuid,
  "version" integer NOT NULL DEFAULT 1,
  CONSTRAINT "records_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."records" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."reels" (
  "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
  "operation_id" uuid NOT NULL,
  "project_record_id" uuid NOT NULL,
  "reel_number" integer NOT NULL,
  "status" text NOT NULL DEFAULT 'pending'::text,
  "type" text,
  "duration" text,
  "platform" text,
  "voiceover" text,
  "goal" text,
  "scenes" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "reels_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'writing'::text, 'draft_ready'::text, 'approved'::text, 'published'::text, 'failed'::text]))),
  CONSTRAINT "reels_pkey" PRIMARY KEY (id),
  CONSTRAINT "reels_operation_id_reel_number_key" UNIQUE (operation_id, reel_number)
);
ALTER TABLE public."reels" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."rega_lookup_jobs" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "listing_record_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "status" text NOT NULL DEFAULT 'queued'::text,
  "attempts" integer NOT NULL DEFAULT 0,
  "result" jsonb,
  "error_message" text,
  "worker_id" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "started_at" timestamp with time zone,
  "finished_at" timestamp with time zone,
  CONSTRAINT "rega_lookup_jobs_status_check" CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'done'::text, 'failed'::text, 'cancelled'::text]))),
  CONSTRAINT "rega_lookup_jobs_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."rega_lookup_jobs" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."regions" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "name_ar" text,
  "name_en" text,
  "spl_region_id" text,
  "country_code" text,
  "source" text,
  "source_updated_at" timestamp with time zone,
  "is_active" boolean,
  "custom_data" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "created_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "version" integer NOT NULL DEFAULT 1,
  "country_lookup" text,
  CONSTRAINT "regions_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."regions" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."research_questions" (
  "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
  "operation_id" uuid NOT NULL,
  "question_number" integer NOT NULL,
  "question" text NOT NULL,
  "source_conflict" text,
  "answer" text,
  "status" text NOT NULL DEFAULT 'waiting'::text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "answered_at" timestamp with time zone,
  "answered_by" uuid,
  CONSTRAINT "research_questions_status_check" CHECK ((status = ANY (ARRAY['waiting'::text, 'answered'::text]))),
  CONSTRAINT "research_questions_pkey" PRIMARY KEY (id),
  CONSTRAINT "research_questions_operation_id_question_number_key" UNIQUE (operation_id, question_number)
);
ALTER TABLE public."research_questions" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."role_capabilities" (
  "role_id" uuid NOT NULL,
  "capability" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "role_capabilities_pkey" PRIMARY KEY (role_id, capability)
);
ALTER TABLE public."role_capabilities" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."roles" (
  "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
  "label_ar" text NOT NULL,
  "label_en" text NOT NULL,
  "schema" jsonb NOT NULL DEFAULT '{"sections": []}'::jsonb,
  "is_system" boolean NOT NULL DEFAULT false,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "key" text,
  "domain" text NOT NULL DEFAULT 'sales'::text,
  CONSTRAINT "roles_domain_chk" CHECK ((domain = ANY (ARRAY['sales'::text, 'marketing'::text, 'intel'::text]))),
  CONSTRAINT "roles_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."roles" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."sales_call_campaign_settings" (
  "id" integer NOT NULL DEFAULT 1,
  "enabled" boolean NOT NULL DEFAULT false,
  "agent_user_id" uuid,
  "daily_quota" integer NOT NULL DEFAULT 40,
  "start_date" date,
  "working_days" integer[] NOT NULL DEFAULT '{0,1,2,3,4}'::integer[],
  "call_time" time without time zone NOT NULL DEFAULT '09:00:00'::time without time zone,
  "morning_from" time without time zone NOT NULL DEFAULT '08:00:00'::time without time zone,
  "send_window_start" time without time zone NOT NULL DEFAULT '10:00:00'::time without time zone,
  "send_window_end" time without time zone NOT NULL DEFAULT '21:00:00'::time without time zone,
  "send_gap_min_s" integer NOT NULL DEFAULT 60,
  "send_gap_max_s" integer NOT NULL DEFAULT 180,
  "last_morning_run" date,
  "last_send_slot" timestamp with time zone,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "review_enabled" boolean NOT NULL DEFAULT true,
  "last_review_run" date,
  "last_review_window_end" timestamp with time zone,
  CONSTRAINT "sales_call_campaign_settings_check" CHECK ((send_gap_max_s >= send_gap_min_s)),
  CONSTRAINT "sales_call_campaign_settings_daily_quota_check" CHECK (((daily_quota >= 1) AND (daily_quota <= 500))),
  CONSTRAINT "sales_call_campaign_settings_id_check" CHECK ((id = 1)),
  CONSTRAINT "sales_call_campaign_settings_send_gap_min_s_check" CHECK ((send_gap_min_s >= 10)),
  CONSTRAINT "sales_call_campaign_settings_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."sales_call_campaign_settings" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."sales_campaign_leads" (
  "client_id" uuid NOT NULL,
  "campaign_day" date NOT NULL,
  "rank" integer NOT NULL,
  "warmth" text NOT NULL,
  "last_inbound_at" timestamp with time zone,
  "call_task_id" uuid,
  "message_task_id" uuid,
  "status" text NOT NULL DEFAULT 'planned'::text,
  "replied_at" timestamp with time zone,
  "called_at" timestamp with time zone,
  "call_result" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "sales_campaign_leads_status_check" CHECK ((status = ANY (ARRAY['planned'::text, 'active'::text, 'called'::text, 'no_answer'::text, 'done'::text, 'skipped'::text]))),
  CONSTRAINT "sales_campaign_leads_pkey" PRIMARY KEY (client_id)
);
ALTER TABLE public."sales_campaign_leads" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."sales_experiments" (
  "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
  "name_ar" text NOT NULL,
  "name_en" text NOT NULL,
  "hypothesis_ar" text,
  "hypothesis_en" text,
  "status" text NOT NULL DEFAULT 'draft'::text,
  "start_date" timestamp with time zone,
  "end_date" timestamp with time zone,
  "target_rules_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "control_process_version_id" uuid,
  "variant_process_version_id" uuid,
  "primary_metric" text,
  "guardrail_metrics_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "assignment_mode" text NOT NULL DEFAULT 'manual'::text,
  "split_percentage" numeric NOT NULL DEFAULT 50,
  "owner_id" uuid,
  "result_summary_json" jsonb,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "sales_experiments_assignment_mode_check" CHECK ((assignment_mode = ANY (ARRAY['manual'::text, 'rules'::text, 'random_split'::text]))),
  CONSTRAINT "sales_experiments_split_percentage_check" CHECK (((split_percentage >= (0)::numeric) AND (split_percentage <= (100)::numeric))),
  CONSTRAINT "sales_experiments_status_check" CHECK ((status = ANY (ARRAY['draft'::text, 'active'::text, 'paused'::text, 'completed'::text, 'archived'::text]))),
  CONSTRAINT "sales_experiments_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."sales_experiments" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."sales_process_overrides" (
  "id" text NOT NULL,
  "objective_ar" text,
  "objective_en" text,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "script_ar" text,
  "script_en" text,
  CONSTRAINT "sales_process_overrides_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."sales_process_overrides" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."sales_process_versions" (
  "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
  "sales_process_id" uuid NOT NULL,
  "version_number" integer NOT NULL DEFAULT 1,
  "status" text NOT NULL DEFAULT 'draft'::text,
  "config_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "published_at" timestamp with time zone,
  "published_by" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "sales_process_versions_status_check" CHECK ((status = ANY (ARRAY['draft'::text, 'active'::text, 'archived'::text]))),
  CONSTRAINT "sales_process_versions_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."sales_process_versions" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."sales_processes" (
  "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
  "name_ar" text NOT NULL,
  "name_en" text NOT NULL,
  "description_ar" text,
  "description_en" text,
  "status" text NOT NULL DEFAULT 'draft'::text,
  "is_default" boolean NOT NULL DEFAULT false,
  "active_version_id" uuid,
  "created_by" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "sales_processes_status_check" CHECK ((status = ANY (ARRAY['draft'::text, 'active'::text, 'archived'::text]))),
  CONSTRAINT "sales_processes_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."sales_processes" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."scheduled_whatsapp_jobs" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "device_id" text NOT NULL,
  "chat_wid" text NOT NULL,
  "phone" text,
  "body" text,
  "media" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "reference" text,
  "deliver_at" timestamp with time zone NOT NULL,
  "status" text NOT NULL DEFAULT 'queued'::text,
  "attempts" integer NOT NULL DEFAULT 0,
  "created_by_user_id" uuid,
  "result" jsonb,
  "error_message" text,
  "worker_id" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "started_at" timestamp with time zone,
  "finished_at" timestamp with time zone,
  "project_id" uuid,
  "after_prefix" text,
  CONSTRAINT "scheduled_whatsapp_jobs_status_check" CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'sent'::text, 'failed'::text, 'cancelled'::text, 'unknown'::text]))),
  CONSTRAINT "scheduled_whatsapp_jobs_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."scheduled_whatsapp_jobs" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."schema_gap_events" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "platform" text NOT NULL,
  "source_path" text NOT NULL,
  "contract_version" text NOT NULL,
  "first_seen" timestamp with time zone NOT NULL DEFAULT now(),
  "last_seen" timestamp with time zone NOT NULL DEFAULT now(),
  "occurrence_count" bigint NOT NULL DEFAULT 1,
  "affected_record_count" bigint NOT NULL DEFAULT 0,
  "affected_platforms" text[] NOT NULL DEFAULT '{}'::text[],
  "sample_listing_ids" uuid[] NOT NULL DEFAULT '{}'::uuid[],
  "suggested_type" text,
  "suggested_canonical_field" text,
  "suggested_relationship" text,
  "appears_equivalent_to" text,
  "replayable" boolean NOT NULL DEFAULT true,
  "criticality" text NOT NULL DEFAULT 'non_critical'::text,
  "status" text NOT NULL DEFAULT 'open'::text,
  "notified_at" timestamp with time zone,
  "resolved_at" timestamp with time zone,
  CONSTRAINT "schema_gap_events_affected_record_count_check" CHECK ((affected_record_count >= 0)),
  CONSTRAINT "schema_gap_events_criticality_check" CHECK ((criticality = ANY (ARRAY['critical'::text, 'non_critical'::text]))),
  CONSTRAINT "schema_gap_events_occurrence_count_check" CHECK ((occurrence_count >= 0)),
  CONSTRAINT "schema_gap_events_sample_listing_ids_check" CHECK (((array_length(sample_listing_ids, 1) IS NULL) OR (array_length(sample_listing_ids, 1) <= 20))),
  CONSTRAINT "schema_gap_events_status_check" CHECK ((status = ANY (ARRAY['open'::text, 'notified'::text, 'in_review'::text, 'resolved'::text, 'wont_map'::text]))),
  CONSTRAINT "schema_gap_events_pkey" PRIMARY KEY (id),
  CONSTRAINT "schema_gap_events_platform_source_path_contract_version_key" UNIQUE (platform, source_path, contract_version)
);
ALTER TABLE public."schema_gap_events" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."search_documents" (
  "resource_kind" text NOT NULL,
  "entity_id" uuid NOT NULL,
  "org_id" uuid NOT NULL DEFAULT '00000000-0000-0000-0000-000000000001'::uuid,
  "model_id" uuid,
  "text_src" text,
  "text_ar" text,
  "text_en" text,
  "dirty" boolean NOT NULL DEFAULT false,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "search_documents_pkey" PRIMARY KEY (resource_kind, entity_id)
);
ALTER TABLE public."search_documents" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."session_conflict_counters" (
  "session_id" text NOT NULL,
  "window_start" timestamp with time zone NOT NULL,
  "count" integer NOT NULL,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "session_conflict_counters_pkey" PRIMARY KEY (session_id)
);
ALTER TABLE public."session_conflict_counters" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."session_save_blocks" (
  "session_id" text NOT NULL,
  "blocked_until" timestamp with time zone NOT NULL,
  "reason" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "mode" text NOT NULL DEFAULT 'reject'::text,
  CONSTRAINT "session_save_blocks_pkey" PRIMARY KEY (session_id)
);
ALTER TABLE public."session_save_blocks" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."shared_links" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "file_id" uuid NOT NULL,
  "token" text NOT NULL DEFAULT replace(replace(replace(encode(gen_random_bytes(24), 'base64'::text), '+'::text, '-'::text), '/'::text, '_'::text), '='::text, ''::text),
  "created_by_user_id" uuid NOT NULL,
  "expires_at" timestamp with time zone,
  "password_hash" text,
  "allow_download" boolean NOT NULL DEFAULT true,
  "is_active" boolean NOT NULL DEFAULT true,
  "view_count" integer NOT NULL DEFAULT 0,
  "last_viewed_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "shared_links_pkey" PRIMARY KEY (id),
  CONSTRAINT "shared_links_token_key" UNIQUE (token)
);
ALTER TABLE public."shared_links" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."social_file_settings" (
  "id" boolean NOT NULL DEFAULT true,
  "is_enabled" boolean NOT NULL DEFAULT false,
  "max_queue_depth" integer NOT NULL DEFAULT 200,
  "owner_user_id" uuid,
  "owner_auth_uid" uuid,
  "root_folder_id" uuid,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "social_file_settings_id_check" CHECK (id),
  CONSTRAINT "social_file_settings_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."social_file_settings" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."source_field_catalog" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "platform" text NOT NULL,
  "adapter_id" text NOT NULL,
  "contract_version" text NOT NULL,
  "source_path" text NOT NULL,
  "page_section" text,
  "source_label" text,
  "raw_data_type" text,
  "unit" text,
  "language" text,
  "example_values" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "first_seen" timestamp with time zone NOT NULL DEFAULT now(),
  "last_seen" timestamp with time zone NOT NULL DEFAULT now(),
  "occurrence_count" bigint NOT NULL DEFAULT 0,
  "example_snapshot_id" uuid,
  "example_listing_id" uuid,
  CONSTRAINT "source_field_catalog_example_values_check" CHECK (((jsonb_typeof(example_values) = 'array'::text) AND (jsonb_array_length(example_values) <= 10))),
  CONSTRAINT "source_field_catalog_occurrence_count_check" CHECK ((occurrence_count >= 0)),
  CONSTRAINT "source_field_catalog_pkey" PRIMARY KEY (id),
  CONSTRAINT "source_field_catalog_platform_source_path_contract_version_key" UNIQUE (platform, source_path, contract_version)
);
ALTER TABLE public."source_field_catalog" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."source_field_mappings" (
  "platform" text NOT NULL,
  "source_path" text NOT NULL,
  "contract_version" text NOT NULL,
  "status" text NOT NULL,
  "canonical_field" text,
  "transformation" text,
  "is_equivalent_to_existing" boolean,
  "reviewer" text,
  "reason" text,
  "decided_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "mapping_field_iff_mapped" CHECK (((status = 'mapped_existing_field'::text) = (canonical_field IS NOT NULL))),
  CONSTRAINT "mapping_reason_required" CHECK (((status <> ALL (ARRAY['intentionally_ignored'::text, 'technical_excluded'::text, 'reviewed_source_specific'::text])) OR ((reviewer IS NOT NULL) AND (reason IS NOT NULL) AND (decided_at IS NOT NULL)))),
  CONSTRAINT "source_field_mappings_status_check" CHECK ((status = ANY (ARRAY['mapped_existing_field'::text, 'candidate_new_field'::text, 'review_required'::text, 'reviewed_source_specific'::text, 'intentionally_ignored'::text, 'technical_excluded'::text, 'unresolved'::text]))),
  CONSTRAINT "source_field_mappings_pkey" PRIMARY KEY (platform, source_path, contract_version)
);
ALTER TABLE public."source_field_mappings" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."surface_access" (
  "role_id" uuid NOT NULL,
  "surface_key" text NOT NULL,
  "level" text NOT NULL,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "surface_access_level_check" CHECK ((level = ANY (ARRAY['full'::text, 'read'::text, 'hidden'::text]))),
  CONSTRAINT "surface_access_pkey" PRIMARY KEY (role_id, surface_key)
);
ALTER TABLE public."surface_access" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."system_alerts" (
  "id" bigint NOT NULL DEFAULT nextval('system_alerts_id_seq'::regclass),
  "kind" text NOT NULL,
  "severity" text NOT NULL DEFAULT 'warning'::text,
  "detail" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "resolved_at" timestamp with time zone,
  CONSTRAINT "system_alerts_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."system_alerts" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."tracked_link_events" (
  "id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  "link_id" uuid NOT NULL,
  "session_id" text NOT NULL,
  "kind" text NOT NULL,
  "section" text,
  "item" text,
  "value" numeric,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "tracked_link_events_kind_check" CHECK ((kind = ANY (ARRAY['view'::text, 'photo_open'::text, 'video_play'::text, 'video_progress'::text, 'time'::text, 'brochure_page'::text, 'map_open'::text, 'unit_open'::text, 'units_filter'::text]))),
  CONSTRAINT "tracked_link_events_section_check" CHECK ((section = ANY (ARRAY['photos'::text, 'videos'::text, 'brochure'::text, 'location'::text, 'units'::text, 'unit'::text]))),
  CONSTRAINT "tracked_link_events_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."tracked_link_events" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."tracked_links" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "token" text NOT NULL,
  "project_id" uuid NOT NULL,
  "chat_wid" text,
  "conversation_record_id" uuid,
  "client_id" uuid,
  "device_id" text,
  "sent_via" text NOT NULL DEFAULT 'rep'::text,
  "sections" text[] NOT NULL DEFAULT '{}'::text[],
  "created_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "unit_id" uuid,
  "focus" text NOT NULL DEFAULT 'project'::text,
  "unit_ids" uuid[],
  CONSTRAINT "tracked_links_focus_check" CHECK ((focus = ANY (ARRAY['project'::text, 'units'::text, 'unit'::text]))),
  CONSTRAINT "tracked_links_sent_via_check" CHECK ((sent_via = ANY (ARRAY['agent'::text, 'bot'::text, 'rep'::text, 'bulk'::text, 'broker'::text, 'other'::text]))),
  CONSTRAINT "tracked_links_pkey" PRIMARY KEY (id),
  CONSTRAINT "tracked_links_token_key" UNIQUE (token)
);
ALTER TABLE public."tracked_links" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."translation_field_policies" (
  "resource_kind" text NOT NULL,
  "scope_id" uuid NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000'::uuid,
  "field_path" text NOT NULL,
  "ftype" text,
  "semantic_class" text NOT NULL,
  "treatment" text NOT NULL,
  "sensitivity" text NOT NULL,
  "external_provider_allowed" boolean NOT NULL,
  "redaction_required" boolean NOT NULL DEFAULT false,
  "provider_route" text NOT NULL,
  "tm_reuse" text NOT NULL,
  "require_approval" boolean NOT NULL DEFAULT false,
  "public_publishable" boolean NOT NULL DEFAULT false,
  "official_counterpart_path" text,
  "twin_counterpart_path" text,
  "classification_status" text NOT NULL DEFAULT 'proposed'::text,
  "confirmed_by" uuid,
  "confirmed_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "translation_field_policies_classification_status_check" CHECK ((classification_status = ANY (ARRAY['proposed'::text, 'confirmed'::text]))),
  CONSTRAINT "translation_field_policies_provider_route_check" CHECK ((provider_route = ANY (ARRAY['deepseek'::text, 'anthropic'::text, 'none'::text]))),
  CONSTRAINT "translation_field_policies_sensitivity_check" CHECK ((sensitivity = ANY (ARRAY['normal'::text, 'pii'::text, 'financial'::text, 'internal'::text, 'restricted'::text]))),
  CONSTRAINT "translation_field_policies_tm_reuse_check" CHECK ((tm_reuse = ANY (ARRAY['org'::text, 'global_terms'::text, 'never'::text, 'service_only'::text]))),
  CONSTRAINT "translation_field_policies_treatment_check" CHECK ((treatment = ANY (ARRAY['translate'::text, 'transliterate'::text, 'copy'::text, 'skip'::text]))),
  CONSTRAINT "translation_field_policies_pkey" PRIMARY KEY (resource_kind, scope_id, field_path)
);
ALTER TABLE public."translation_field_policies" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."translation_glossary" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "org_id" uuid NOT NULL DEFAULT '00000000-0000-0000-0000-000000000001'::uuid,
  "term_ar" text NOT NULL,
  "term_en" text NOT NULL,
  "kind" text NOT NULL DEFAULT 'name'::text,
  "resource_scope" text,
  "field_scope" text,
  "is_active" boolean NOT NULL DEFAULT true,
  "notes" text,
  "created_by" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "translation_glossary_kind_check" CHECK ((kind = ANY (ARRAY['name'::text, 'term'::text]))),
  CONSTRAINT "translation_glossary_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."translation_glossary" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."translation_history" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "resource_kind" text NOT NULL,
  "entity_id" uuid NOT NULL,
  "field_path" text NOT NULL,
  "lang" text,
  "reason" text NOT NULL,
  "old_status" text,
  "new_status" text,
  "revision_id" uuid,
  "actor_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "translation_history_reason_check" CHECK ((reason = ANY (ARRAY['ai_translate'::text, 'ai_retranslate'::text, 'cache_hit'::text, 'human_approve'::text, 'human_edit'::text, 'human_unapprove'::text, 'stale_mark'::text, 'backfill'::text, 'seed_import'::text, 'seed_accept'::text, 'seed_reject'::text, 'source_flip'::text, 'source_lang_set'::text, 'twin_fill'::text, 'gc_prune'::text, 'retranslate_requested'::text]))),
  CONSTRAINT "translation_history_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."translation_history" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."translation_jobs" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "resource_kind" text NOT NULL,
  "entity_id" uuid NOT NULL,
  "model_id" uuid,
  "changed_paths" text[] NOT NULL DEFAULT '{}'::text[],
  "status" text NOT NULL DEFAULT 'queued'::text,
  "run_after" timestamp with time zone NOT NULL DEFAULT now(),
  "first_enqueued_at" timestamp with time zone NOT NULL DEFAULT now(),
  "attempts" integer NOT NULL DEFAULT 0,
  "claimed_at" timestamp with time zone,
  "claimed_by" text,
  "error" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "translation_jobs_status_check" CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'done'::text, 'failed'::text, 'dead'::text]))),
  CONSTRAINT "translation_jobs_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."translation_jobs" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."translation_memory" (
  "org_id" uuid NOT NULL,
  "source_lang" text NOT NULL,
  "target_lang" text NOT NULL,
  "resource_kind" text NOT NULL,
  "context_scope" text NOT NULL,
  "semantic_class" text NOT NULL,
  "sensitivity" text NOT NULL,
  "treatment" text NOT NULL,
  "prompt_version" text NOT NULL,
  "glossary_version" integer NOT NULL,
  "source_hash" text NOT NULL,
  "source_text" text,
  "translated_text" text NOT NULL,
  "provider" text,
  "provider_model" text,
  "hit_count" integer NOT NULL DEFAULT 0,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "translation_memory_pkey" PRIMARY KEY (org_id, source_lang, target_lang, resource_kind, context_scope, semantic_class, treatment, prompt_version, glossary_version, source_hash)
);
ALTER TABLE public."translation_memory" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."translation_resources" (
  "resource_kind" text NOT NULL,
  "parent_table" text NOT NULL,
  "parent_pk" text NOT NULL DEFAULT 'id'::text,
  "enabled" boolean NOT NULL DEFAULT false,
  "read_live" boolean NOT NULL DEFAULT false,
  "notes" text,
  CONSTRAINT "translation_resources_pkey" PRIMARY KEY (resource_kind)
);
ALTER TABLE public."translation_resources" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."translation_revisions" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "resource_kind" text NOT NULL,
  "entity_id" uuid NOT NULL,
  "field_path" text NOT NULL,
  "lang" text NOT NULL,
  "generation" bigint NOT NULL,
  "source_rev" text NOT NULL,
  "source_lang" text NOT NULL,
  "source_text" text,
  "translated_text" text,
  "translated_json" jsonb,
  "origin" text NOT NULL,
  "status" text NOT NULL,
  "treatment" text,
  "provider" text,
  "provider_model" text,
  "prompt_version" text,
  "glossary_version" integer,
  "error" text,
  "actor_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "translation_revisions_lang_check" CHECK ((lang = ANY (ARRAY['ar'::text, 'en'::text]))),
  CONSTRAINT "translation_revisions_origin_check" CHECK ((origin = ANY (ARRAY['ai'::text, 'human'::text, 'official'::text, 'glossary'::text, 'seed'::text, 'source_snapshot'::text]))),
  CONSTRAINT "translation_revisions_status_check" CHECK ((status = ANY (ARRAY['candidate'::text, 'active'::text, 'approved'::text, 'superseded'::text, 'rejected'::text, 'failed'::text]))),
  CONSTRAINT "translation_revisions_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."translation_revisions" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."translation_segments" (
  "revision_id" uuid NOT NULL,
  "seg_ix" integer NOT NULL,
  "source_seg" text NOT NULL,
  "translated_seg" text,
  "state" text NOT NULL DEFAULT 'pending'::text,
  "attempts" integer NOT NULL DEFAULT 0,
  "error" text,
  CONSTRAINT "translation_segments_state_check" CHECK ((state = ANY (ARRAY['pending'::text, 'done'::text, 'failed'::text]))),
  CONSTRAINT "translation_segments_pkey" PRIMARY KEY (revision_id, seg_ix)
);
ALTER TABLE public."translation_segments" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."translation_settings" (
  "id" boolean NOT NULL DEFAULT true,
  "org_id" uuid NOT NULL DEFAULT '00000000-0000-0000-0000-000000000001'::uuid,
  "is_enabled" boolean NOT NULL DEFAULT false,
  "debounce_seconds" integer NOT NULL DEFAULT 20,
  "max_queue_depth" integer NOT NULL DEFAULT 500,
  "glossary_version" integer NOT NULL DEFAULT 1,
  "prompt_version" text NOT NULL DEFAULT 'v1'::text,
  "retention_days" integer NOT NULL DEFAULT 180,
  "max_unit_retries" integer NOT NULL DEFAULT 6,
  CONSTRAINT "translation_settings_id_check" CHECK (id),
  CONSTRAINT "translation_settings_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."translation_settings" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."translation_units" (
  "resource_kind" text NOT NULL,
  "entity_id" uuid NOT NULL,
  "field_path" text NOT NULL,
  "org_id" uuid NOT NULL DEFAULT '00000000-0000-0000-0000-000000000001'::uuid,
  "model_id" uuid,
  "source_lang" text NOT NULL,
  "detect_confidence" numeric,
  "detector_version" text,
  "source_lang_locked" boolean NOT NULL DEFAULT false,
  "source_rev" text NOT NULL,
  "source_excerpt" text,
  "generation" bigint NOT NULL DEFAULT 1,
  "basis" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "dirty" boolean NOT NULL DEFAULT true,
  "next_retry_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "retry_count" integer NOT NULL DEFAULT 0,
  "blocked_at" timestamp with time zone,
  "block_reason" text,
  CONSTRAINT "translation_units_source_lang_check" CHECK ((source_lang = ANY (ARRAY['ar'::text, 'en'::text, 'mixed'::text, 'und'::text]))),
  CONSTRAINT "translation_units_pkey" PRIMARY KEY (resource_kind, entity_id, field_path)
);
ALTER TABLE public."translation_units" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."translation_variants" (
  "resource_kind" text NOT NULL,
  "entity_id" uuid NOT NULL,
  "field_path" text NOT NULL,
  "lang" text NOT NULL,
  "role" text NOT NULL DEFAULT 'target'::text,
  "state" text NOT NULL DEFAULT 'pending'::text,
  "generation" bigint,
  "display_text" text,
  "display_json" jsonb,
  "active_revision_id" uuid,
  "last_approved_revision_id" uuid,
  "machine_owned" boolean NOT NULL DEFAULT true,
  "attempts" integer NOT NULL DEFAULT 0,
  "last_error" text,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "translation_variants_lang_check" CHECK ((lang = ANY (ARRAY['ar'::text, 'en'::text]))),
  CONSTRAINT "translation_variants_role_check" CHECK ((role = ANY (ARRAY['source'::text, 'target'::text]))),
  CONSTRAINT "translation_variants_state_check" CHECK ((state = ANY (ARRAY['pending'::text, 'translated'::text, 'approved'::text, 'failed'::text, 'skipped'::text, 'source'::text]))),
  CONSTRAINT "translation_variants_pkey" PRIMARY KEY (resource_kind, entity_id, field_path, lang)
);
ALTER TABLE public."translation_variants" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."unit_pdf_jobs" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "unit_id" uuid NOT NULL,
  "unit_code" text,
  "chat_wid" text NOT NULL,
  "phone" text,
  "device_id" text,
  "lang" text NOT NULL DEFAULT 'ar'::text,
  "status" text NOT NULL DEFAULT 'queued'::text,
  "attempts" integer NOT NULL DEFAULT 0,
  "result" jsonb,
  "error" text,
  "worker_id" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "started_at" timestamp with time zone,
  "finished_at" timestamp with time zone,
  CONSTRAINT "unit_pdf_jobs_lang_check" CHECK ((lang = ANY (ARRAY['ar'::text, 'en'::text]))),
  CONSTRAINT "unit_pdf_jobs_status_check" CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'completed'::text, 'failed'::text, 'cancelled'::text]))),
  CONSTRAINT "unit_pdf_jobs_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."unit_pdf_jobs" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."unit_plan_checks" (
  "file_id" uuid NOT NULL,
  "question_key" text NOT NULL,
  "answer" text NOT NULL,
  "evidence" text,
  "model" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "unit_plan_checks_answer_check" CHECK ((answer = ANY (ARRAY['yes'::text, 'no'::text, 'unclear'::text]))),
  CONSTRAINT "unit_plan_checks_pkey" PRIMARY KEY (file_id, question_key)
);
ALTER TABLE public."unit_plan_checks" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."users" (
  "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
  "name_ar" text NOT NULL,
  "name_en" text NOT NULL,
  "email" text NOT NULL,
  "profile_id" uuid,
  "role_assignments" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "auth_uid" uuid,
  "can_preview_profiles" boolean NOT NULL DEFAULT false,
  "hatif_user_id" text,
  "preferred_language" text,
  "phone" text,
  CONSTRAINT "users_preferred_language_check" CHECK ((preferred_language = ANY (ARRAY['ar'::text, 'en'::text]))),
  CONSTRAINT "users_pkey" PRIMARY KEY (id),
  CONSTRAINT "users_email_key" UNIQUE (email)
);
ALTER TABLE public."users" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."value_translations" (
  "source_hash" text NOT NULL,
  "target_lang" text NOT NULL,
  "source_text" text NOT NULL,
  "translated_text" text NOT NULL,
  "kind" text NOT NULL DEFAULT 'text'::text,
  "provider" text NOT NULL DEFAULT 'deepseek'::text,
  "model_hint" text,
  "field_hint" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "value_translations_kind_check" CHECK ((kind = ANY (ARRAY['name'::text, 'text'::text]))),
  CONSTRAINT "value_translations_source_text_check" CHECK (((char_length(source_text) >= 1) AND (char_length(source_text) <= 4000))),
  CONSTRAINT "value_translations_target_lang_check" CHECK ((target_lang = ANY (ARRAY['ar'::text, 'en'::text]))),
  CONSTRAINT "value_translations_pkey" PRIMARY KEY (target_lang, source_hash)
);
ALTER TABLE public."value_translations" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."visual_design_reads" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "subject_kind" text NOT NULL,
  "subject_id" uuid NOT NULL,
  "level" text NOT NULL,
  "post_id" uuid,
  "slide_index" integer,
  "organization_id" uuid,
  "model_task" text NOT NULL,
  "model_used" text NOT NULL,
  "rule_version" text NOT NULL,
  "read" jsonb NOT NULL,
  "confidence" numeric,
  "cost_usd" numeric,
  "raw" jsonb,
  "embedding" vector(768),
  "status" text NOT NULL DEFAULT 'done'::text,
  "failure_reason" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "layout_family" text GENERATED ALWAYS AS ((read ->> 'layout'::text)) STORED,
  "density" text GENERATED ALWAYS AS ((read ->> 'density'::text)) STORED,
  "branding_intensity" integer GENERATED ALWAYS AS (
CASE
    WHEN ((read ->> 'branding_intensity'::text) ~ '^[0-9]+$'::text) THEN ((read ->> 'branding_intensity'::text))::integer
    ELSE NULL::integer
END) STORED,
  "palette_family" text GENERATED ALWAYS AS ((read ->> 'palette_family'::text)) STORED,
  "format" text GENERATED ALWAYS AS ((read ->> 'format'::text)) STORED,
  "slide_role" text GENERATED ALWAYS AS ((read ->> 'slide_role'::text)) STORED,
  CONSTRAINT "visual_design_reads_level_check" CHECK ((level = ANY (ARRAY['slide'::text, 'post'::text]))),
  CONSTRAINT "visual_design_reads_status_check" CHECK ((status = ANY (ARRAY['done'::text, 'failed'::text]))),
  CONSTRAINT "visual_design_reads_subject_kind_check" CHECK ((subject_kind = ANY (ARRAY['competitor_media'::text, 'competitor_post'::text, 'wassel_file'::text, 'wassel_content'::text]))),
  CONSTRAINT "visual_design_reads_pkey" PRIMARY KEY (id),
  CONSTRAINT "visual_design_reads_subject_kind_subject_id_level_model_use_key" UNIQUE (subject_kind, subject_id, level, model_used, rule_version)
);
ALTER TABLE public."visual_design_reads" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."wa_agent_conversations" (
  "chat_wid" text NOT NULL,
  "status" text NOT NULL DEFAULT 'active'::text,
  "source" text NOT NULL,
  "ad_project_id" uuid,
  "slots" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "asked" text,
  "sent_project_ids" uuid[] NOT NULL DEFAULT '{}'::uuid[],
  "turns" integer NOT NULL DEFAULT 0,
  "last_turn_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "wa_agent_conversations_status_check" CHECK ((status = ANY (ARRAY['active'::text, 'done'::text, 'handed_off'::text]))),
  CONSTRAINT "wa_agent_conversations_pkey" PRIMARY KEY (chat_wid)
);
ALTER TABLE public."wa_agent_conversations" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."wa_agent_questions" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "chat_wid" text NOT NULL,
  "conversation_record_id" uuid,
  "client_id" uuid,
  "project_id" uuid,
  "rep_user_id" uuid,
  "question" text NOT NULL,
  "note" text,
  "status" text NOT NULL DEFAULT 'open'::text,
  "answer" text,
  "answered_by_user_id" uuid,
  "save_as_fact" boolean NOT NULL DEFAULT false,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "answered_at" timestamp with time zone,
  "relayed_at" timestamp with time zone,
  CONSTRAINT "wa_agent_questions_status_check" CHECK ((status = ANY (ARRAY['open'::text, 'answered'::text, 'answered_directly'::text, 'dismissed'::text]))),
  CONSTRAINT "wa_agent_questions_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."wa_agent_questions" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."wa_agent_runs" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "chat_wid" text NOT NULL,
  "client_id" uuid,
  "kind" text NOT NULL,
  "model" text,
  "ms" integer,
  "customer_text" text,
  "reading" jsonb,
  "searches" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "actions" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "reply" text,
  "reply_sent" boolean,
  "reply_failed" boolean NOT NULL DEFAULT false,
  "guard_problems" text[] NOT NULL DEFAULT '{}'::text[],
  "tool_trace" text[] NOT NULL DEFAULT '{}'::text[],
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "wa_agent_runs_kind_check" CHECK ((kind = ANY (ARRAY['brain'::text, 'rules'::text, 'holding'::text]))),
  CONSTRAINT "wa_agent_runs_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."wa_agent_runs" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."wa_agent_turn_jobs" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "chat_wid" text NOT NULL,
  "status" text NOT NULL DEFAULT 'queued'::text,
  "run_after" timestamp with time zone NOT NULL DEFAULT now(),
  "first_queued" timestamp with time zone NOT NULL DEFAULT now(),
  "attempts" integer NOT NULL DEFAULT 0,
  "error" text,
  "worker_id" text,
  "started_at" timestamp with time zone,
  "heartbeat_at" timestamp with time zone,
  "finished_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "wa_agent_turn_jobs_status_check" CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'done'::text, 'failed'::text]))),
  CONSTRAINT "wa_agent_turn_jobs_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."wa_agent_turn_jobs" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."waha_session_remediation" (
  "session" text NOT NULL,
  "last_attempt_at" timestamp with time zone NOT NULL DEFAULT now(),
  "attempts" integer NOT NULL DEFAULT 0,
  "last_outcome" text,
  "last_recovered_at" timestamp with time zone,
  "alerted_at" timestamp with time zone,
  CONSTRAINT "waha_session_remediation_pkey" PRIMARY KEY (session)
);
ALTER TABLE public."waha_session_remediation" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."wassel_documents" (
  "file_id" uuid NOT NULL,
  "content_json" jsonb NOT NULL DEFAULT '{"type": "doc", "content": [{"type": "paragraph"}]}'::jsonb,
  "content_html" text NOT NULL DEFAULT ''::text,
  "version" integer NOT NULL DEFAULT 1,
  "last_edited_by_user_id" uuid,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "settings" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "approval_status" text NOT NULL DEFAULT 'draft'::text,
  "approval_updated_by" uuid,
  "approval_updated_at" timestamp with time zone,
  "ydoc_state" text,
  CONSTRAINT "wassel_documents_approval_status_check" CHECK ((approval_status = ANY (ARRAY['draft'::text, 'review'::text, 'approved'::text, 'published'::text]))),
  CONSTRAINT "wassel_documents_pkey" PRIMARY KEY (file_id)
);
ALTER TABLE public."wassel_documents" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."wassell_sales_config" (
  "id" boolean NOT NULL DEFAULT true,
  "default_sales_rep" uuid,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "wassell_sales_config_id_check" CHECK (id),
  CONSTRAINT "wassell_sales_config_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."wassell_sales_config" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."webhook_payloads" (
  "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
  "slug" text NOT NULL,
  "slug_id" uuid,
  "payload" jsonb NOT NULL,
  "signature_valid" boolean,
  "source_ip" text,
  "received_at" timestamp with time zone NOT NULL DEFAULT now(),
  "consumed_at" timestamp with time zone,
  "consumed_by" uuid,
  "error" text,
  CONSTRAINT "webhook_payloads_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."webhook_payloads" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."webhook_slugs" (
  "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
  "slug" text NOT NULL,
  "name" text NOT NULL,
  "description" text,
  "secret" text,
  "payload_schema" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "created_by" uuid,
  CONSTRAINT "webhook_slugs_pkey" PRIMARY KEY (id),
  CONSTRAINT "webhook_slugs_slug_key" UNIQUE (slug)
);
ALTER TABLE public."webhook_slugs" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."website_publish_fields" (
  "resource_kind" text NOT NULL DEFAULT 'record'::text,
  "scope_id" uuid NOT NULL,
  "field_path" text NOT NULL,
  "langs" text[] NOT NULL DEFAULT '{ar,en}'::text[],
  "created_by" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "website_publish_fields_pkey" PRIMARY KEY (resource_kind, scope_id, field_path)
);
ALTER TABLE public."website_publish_fields" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."whatsapp_ai_replies" (
  "message_wid" text NOT NULL,
  "chat_wid" text NOT NULL,
  "job_id" uuid,
  "body" text,
  "sent_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "whatsapp_ai_replies_pkey" PRIMARY KEY (message_wid)
);
ALTER TABLE public."whatsapp_ai_replies" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."whatsapp_ai_sessions" (
  "chat_wid" text NOT NULL,
  "session_id" text NOT NULL,
  "started_at" timestamp with time zone NOT NULL DEFAULT now(),
  "last_used_at" timestamp with time zone NOT NULL DEFAULT now(),
  "turns" integer NOT NULL DEFAULT 0,
  "context_tokens" bigint NOT NULL DEFAULT 0,
  "rotations" integer NOT NULL DEFAULT 0,
  "last_error" text,
  CONSTRAINT "whatsapp_ai_sessions_pkey" PRIMARY KEY (chat_wid)
);
ALTER TABLE public."whatsapp_ai_sessions" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."whatsapp_ai_settings" (
  "id" boolean NOT NULL DEFAULT true,
  "is_enabled" boolean NOT NULL DEFAULT false,
  "work_start_hour" integer NOT NULL DEFAULT 9,
  "work_end_hour" integer NOT NULL DEFAULT 18,
  "work_days" integer[] NOT NULL DEFAULT ARRAY[7, 1, 2, 3, 4],
  "timezone" text NOT NULL DEFAULT 'Asia/Riyadh'::text,
  "max_replies_per_chat" integer NOT NULL DEFAULT 12,
  "human_quiet_hours" integer NOT NULL DEFAULT 6,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "schedule_mode" text NOT NULL DEFAULT 'outside_hours'::text,
  "stop_forever_after_human" boolean NOT NULL DEFAULT true,
  "responder_mode" text NOT NULL DEFAULT 'basic'::text,
  "agent_mode" text NOT NULL DEFAULT 'test'::text,
  "agent_test_phones" text[] NOT NULL DEFAULT '{}'::text[],
  "agent_max_turns" integer NOT NULL DEFAULT 20,
  "agent_brain" text NOT NULL DEFAULT 'llm'::text,
  "agent_model" text NOT NULL DEFAULT 'claude-opus-5-5'::text,
  "agent_effort" text NOT NULL DEFAULT 'low'::text,
  "agent_scope" text NOT NULL DEFAULT 'other_projects'::text,
  CONSTRAINT "whatsapp_ai_settings_agent_brain_chk" CHECK ((agent_brain = ANY (ARRAY['llm'::text, 'rules'::text]))),
  CONSTRAINT "whatsapp_ai_settings_agent_effort_chk" CHECK ((agent_effort = ANY (ARRAY['low'::text, 'medium'::text, 'high'::text]))),
  CONSTRAINT "whatsapp_ai_settings_agent_mode_chk" CHECK ((agent_mode = ANY (ARRAY['off'::text, 'test'::text, 'on'::text]))),
  CONSTRAINT "whatsapp_ai_settings_agent_scope_chk" CHECK ((agent_scope = ANY (ARRAY['other_projects'::text, 'all'::text]))),
  CONSTRAINT "whatsapp_ai_settings_id_check" CHECK (id),
  CONSTRAINT "whatsapp_ai_settings_responder_mode_chk" CHECK ((responder_mode = ANY (ARRAY['basic'::text, 'agent'::text]))),
  CONSTRAINT "whatsapp_ai_settings_schedule_mode_chk" CHECK ((schedule_mode = ANY (ARRAY['outside_hours'::text, 'inside_hours'::text, 'always'::text]))),
  CONSTRAINT "whatsapp_ai_settings_work_end_hour_check" CHECK (((work_end_hour >= 1) AND (work_end_hour <= 24))),
  CONSTRAINT "whatsapp_ai_settings_work_start_hour_check" CHECK (((work_start_hour >= 0) AND (work_start_hour <= 23))),
  CONSTRAINT "whatsapp_ai_settings_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."whatsapp_ai_settings" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."whatsapp_numbers" (
  "device_id" text NOT NULL,
  "phone" text NOT NULL,
  "friendly_name_ar" text,
  "friendly_name_en" text,
  "is_default" boolean NOT NULL DEFAULT false,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "provider" text NOT NULL DEFAULT 'haberchat'::text,
  "session_name" text,
  "is_operations" boolean NOT NULL DEFAULT false,
  CONSTRAINT "whatsapp_numbers_provider_check" CHECK ((provider = ANY (ARRAY['haberchat'::text, 'waha'::text]))),
  CONSTRAINT "whatsapp_numbers_pkey" PRIMARY KEY (device_id)
);
ALTER TABLE public."whatsapp_numbers" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."whatsapp_send_budget" (
  "device_id" text NOT NULL,
  "max_per_minute" integer NOT NULL DEFAULT 40,
  "max_per_hour" integer NOT NULL DEFAULT 600,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "whatsapp_send_budget_pkey" PRIMARY KEY (device_id)
);
ALTER TABLE public."whatsapp_send_budget" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."workflow_action_emissions" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "workflow_run_id" uuid NOT NULL,
  "workflow_id" uuid NOT NULL,
  "workflow_job_id" uuid,
  "action_id" text NOT NULL,
  "source_record_id" uuid,
  "target_model_id" uuid,
  "business_key" text,
  "created_record_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "workflow_action_emissions_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."workflow_action_emissions" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."workflow_capture_models" (
  "model_id" uuid NOT NULL,
  "enabled" boolean NOT NULL DEFAULT true,
  "note" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "workflow_capture_models_pkey" PRIMARY KEY (model_id)
);
ALTER TABLE public."workflow_capture_models" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."workflow_groups" (
  "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
  "label_ar" text NOT NULL,
  "label_en" text NOT NULL,
  "order" integer NOT NULL DEFAULT 0,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "workflow_groups_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."workflow_groups" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."workflow_jobs" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "model_id" uuid NOT NULL,
  "record_id" uuid NOT NULL,
  "trigger_event" text NOT NULL,
  "previous_data" jsonb,
  "new_data" jsonb,
  "changed_fields" text[] NOT NULL DEFAULT '{}'::text[],
  "actor_user_id" uuid,
  "source" text NOT NULL DEFAULT 'records_trigger'::text,
  "depth" integer NOT NULL DEFAULT 0,
  "parent_job_id" uuid,
  "origin_run_id" uuid,
  "idempotency_key" text,
  "status" text NOT NULL DEFAULT 'pending'::text,
  "skip_reason" text,
  "attempts" integer NOT NULL DEFAULT 0,
  "max_attempts" integer NOT NULL DEFAULT 5,
  "available_at" timestamp with time zone NOT NULL DEFAULT now(),
  "locked_at" timestamp with time zone,
  "locked_by" text,
  "error" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "completed_at" timestamp with time zone,
  CONSTRAINT "workflow_jobs_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'processing'::text, 'completed'::text, 'failed'::text, 'dead'::text, 'skipped'::text]))),
  CONSTRAINT "workflow_jobs_trigger_event_check" CHECK ((trigger_event = ANY (ARRAY['create'::text, 'update'::text, 'delete'::text]))),
  CONSTRAINT "workflow_jobs_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."workflow_jobs" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."workflow_role_tasks" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "subject_table" text NOT NULL DEFAULT 'mos_content'::text,
  "subject_id" uuid NOT NULL,
  "workflow_version_id" uuid,
  "step_key" text,
  "role_key" text NOT NULL,
  "assignee_user_id" uuid,
  "status" text NOT NULL DEFAULT 'open'::text,
  "result" text,
  "note" text,
  "revision_targets" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "round" integer NOT NULL DEFAULT 1,
  "opened_at" timestamp with time zone NOT NULL DEFAULT now(),
  "due_at" timestamp with time zone,
  "closed_at" timestamp with time zone,
  "closed_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "bucket" text,
  "blocked" boolean NOT NULL DEFAULT false,
  "blocked_reason" text,
  "blocked_by" uuid,
  "blocked_at" timestamp with time zone,
  "late_flag" boolean NOT NULL DEFAULT false,
  "scheduled_start" date,
  "scheduled_end" date,
  "effort_days" numeric,
  "progress_days" numeric NOT NULL DEFAULT 0,
  "reservation_id" uuid,
  "assigned_at" timestamp with time zone,
  "units" numeric,
  "waiting_since" timestamp with time zone,
  "waiting_reason" text,
  "plan_handoff_at" timestamp with time zone,
  "plan_due_at" timestamp with time zone,
  "handoff_slip" interval,
  "offered_to_user_id" uuid,
  "offered_at" timestamp with time zone,
  "risk" text,
  "risk_reason" text,
  "risk_at" timestamp with time zone,
  CONSTRAINT "workflow_role_tasks_progress_check" CHECK ((progress_days >= (0)::numeric)),
  CONSTRAINT "workflow_role_tasks_reject_note_check" CHECK (((result IS DISTINCT FROM 'changes_requested'::text) OR (note IS NOT NULL))),
  CONSTRAINT "workflow_role_tasks_result_check" CHECK (((result IS NULL) OR (result = ANY (ARRAY['submitted'::text, 'approved'::text, 'changes_requested'::text])))),
  CONSTRAINT "workflow_role_tasks_risk_check" CHECK (((risk IS NULL) OR (risk = ANY (ARRAY['blocked'::text, 'on_track'::text, 'at_risk'::text, 'late'::text, 'unscheduled'::text, 'published'::text, 'active'::text])))),
  CONSTRAINT "workflow_role_tasks_role_check" CHECK ((role_key = ANY (ARRAY['ceo'::text, 'marketing_manager'::text, 'ops_supervisor'::text, 'writer'::text, 'montage'::text]))),
  CONSTRAINT "workflow_role_tasks_status_check" CHECK ((status = ANY (ARRAY['open'::text, 'done'::text, 'skipped'::text]))),
  CONSTRAINT "workflow_role_tasks_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."workflow_role_tasks" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."workflow_runs" (
  "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
  "workflow_id" uuid NOT NULL,
  "workflow_label_ar" text NOT NULL,
  "workflow_label_en" text NOT NULL,
  "trigger_event" text NOT NULL,
  "trigger_model_id" uuid,
  "trigger_model_label_ar" text,
  "trigger_model_label_en" text,
  "trigger_record_id" text,
  "trigger_record_snapshot" jsonb,
  "status" text,
  "started_at" timestamp with time zone,
  "finished_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "previous_record_snapshot" jsonb,
  "triggered_by_user_id" uuid,
  "depth" integer NOT NULL DEFAULT 0,
  "duration_ms" integer NOT NULL DEFAULT 0,
  "conditions_trace" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "conditions_passed" boolean NOT NULL DEFAULT true,
  "actions_trace" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "branches_trace" jsonb,
  "selected_branch_id" text,
  "error" text,
  "idempotency_key" text,
  "workflow_config_hash" text,
  "workflow_job_id" uuid,
  CONSTRAINT "workflow_runs_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."workflow_runs" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."workflow_versions" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "workflow_id" uuid NOT NULL,
  "version_no" integer NOT NULL,
  "definition" jsonb NOT NULL,
  "created_by_user_id" uuid,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "workflow_versions_pkey" PRIMARY KEY (id),
  CONSTRAINT "workflow_versions_workflow_id_version_no_key" UNIQUE (workflow_id, version_no)
);
ALTER TABLE public."workflow_versions" ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public."workflows" (
  "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
  "label_ar" text NOT NULL,
  "label_en" text NOT NULL,
  "trigger_model_id" uuid,
  "trigger_event" text,
  "conditions" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "actions" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "branches" jsonb,
  "trigger_webhook_slug_id" uuid,
  "group_id" uuid,
  "metadata" jsonb,
  "kind" text NOT NULL DEFAULT 'automation'::text,
  CONSTRAINT "workflows_kind_check" CHECK ((kind = ANY (ARRAY['automation'::text, 'role_path'::text]))),
  CONSTRAINT "workflows_trigger_event_check" CHECK ((trigger_event = ANY (ARRAY['create'::text, 'update'::text, 'delete'::text, 'webhook'::text, 'button_click'::text, 'on_due'::text]))),
  CONSTRAINT "workflows_pkey" PRIMARY KEY (id)
);
ALTER TABLE public."workflows" ENABLE ROW LEVEL SECURITY;

-- ---- replica identity ----
ALTER TABLE public."call_logs" REPLICA IDENTITY FULL;
ALTER TABLE public."call_result_suggestions" REPLICA IDENTITY FULL;
ALTER TABLE public."chat_messages" REPLICA IDENTITY FULL;
ALTER TABLE public."chat_outcome_suggestions" REPLICA IDENTITY FULL;
ALTER TABLE public."model_groups" REPLICA IDENTITY FULL;
ALTER TABLE public."model_views" REPLICA IDENTITY FULL;
ALTER TABLE public."models" REPLICA IDENTITY FULL;
ALTER TABLE public."profiles" REPLICA IDENTITY FULL;
ALTER TABLE public."roles" REPLICA IDENTITY FULL;
ALTER TABLE public."users" REPLICA IDENTITY FULL;
ALTER TABLE public."webhook_payloads" REPLICA IDENTITY FULL;
ALTER TABLE public."workflow_capture_models" REPLICA IDENTITY FULL;
ALTER TABLE public."workflow_groups" REPLICA IDENTITY FULL;
ALTER TABLE public."workflows" REPLICA IDENTITY FULL;

-- ---- serial sequence ownership ----
ALTER SEQUENCE public."audit_log_id_seq" OWNED BY public.audit_log.id;
ALTER SEQUENCE public."chat_status_log_id_seq" OWNED BY public.chat_status_log.id;
ALTER SEQUENCE public."mkt_cv_cost_ledger_id_seq" OWNED BY public.mkt_cv_cost_ledger.id;
ALTER SEQUENCE public."project_update_changes_id_seq" OWNED BY public.project_update_changes.id;
ALTER SEQUENCE public."query_perf_snapshot_id_seq" OWNED BY public.query_perf_snapshot.id;
ALTER SEQUENCE public."system_alerts_id_seq" OWNED BY public.system_alerts.id;
