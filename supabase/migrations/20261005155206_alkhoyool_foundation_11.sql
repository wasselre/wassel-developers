-- ============================================================================
-- branch-bootstrap-11.sql — row level security + policies
-- Generated offline from the reviewed schema/configuration capture.
-- Apply reviewed migration files in order to the bound Alkhoyool project only.
-- ============================================================================
SET check_function_bodies = off;
SET client_min_messages = warning;
ALTER TABLE public."_backup_conflict_storm_kills" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."_backup_sv_pruned_reviews" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."_geo_boundary_stage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."_geo_review_queue" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."_geo_uae_stage_boundaries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."activity_log" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ai_actions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ai_alert_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ai_automation_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ai_balance_alert_state" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ai_balance_probe_runs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ai_chat_reviews" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ai_credit_entries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ai_notifications" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ai_price_book" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ai_provider_accounts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ai_provider_balance_probes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ai_usage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ai_vendor_cost" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."aqar_listing_evidence" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."aqar_listing_extractions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."assistant_recommendation_runs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."audit_log" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."auto_id_counters" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."broker_portal_sends" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."broker_portals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."call_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."call_pref_audit" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."call_result_suggestions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."careers_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."chat_message_projects" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."chat_messages" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."chat_outcome_suggestions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."chat_read_state" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."chat_status_log" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."cities" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."city_metro_groups" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."claude_jobs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."claude_runner_lease" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."client_ai_changes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."client_attributions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."client_portal_registration_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."client_portal_registrations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."client_pref_geometry" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."client_pref_proposals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."client_project_interest" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."client_project_message_signals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."client_sales_process_assignments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."competitors" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."conflict_rate_samples" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."conflict_sweep_state" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."conflict_telemetry_buckets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."creative_backfill_runs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."data_migration_jobs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."deck_jobs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."district_aliases" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."district_boundaries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."districts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."document_comments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."document_jobs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."document_links" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."document_templates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."document_versions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."feature_flags" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."field_templates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."file_access_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."file_document_types" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."file_enrichment_jobs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."file_enrichment_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."file_link_dirty_targets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."file_link_sources" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."file_links" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."file_metadata_provenance" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."file_permissions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."file_preview_jobs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."file_subjects" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."file_transcripts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."file_views" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."file_vocabularies" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."files" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."fin_audit_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."fin_benchmark_observations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."fin_benchmarks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."fin_calculation_results" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."fin_calculation_runs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."fin_cash_flows" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."fin_data_refresh_runs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."fin_data_validation_issues" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."fin_income_sources" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."fin_manual_review_queue" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."fin_obligations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."fin_preferences" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."fin_product_document_requirements" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."fin_product_eligibility_rules" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."fin_product_fee_rules" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."fin_product_match_results" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."fin_product_property_rules" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."fin_product_rate_versions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."fin_product_versions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."fin_products" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."fin_project_provider_approvals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."fin_property_scenarios" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."fin_providers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."fin_regulatory_rule_versions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."fin_regulatory_rules" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."fin_scenario_applicants" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."fin_scenario_notes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."fin_scenario_support" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."fin_scenarios" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."fin_source_records" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."fin_source_snapshots" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."fin_sources" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."fin_support_program_versions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."fin_support_programs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."fin_tax_rule_versions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."fin_tax_rules" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."financing_banks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."financing_products" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."financing_rates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."financing_rules" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."financing_scenarios" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."folder_permissions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."folders" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."generation_jobs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."geo_boundaries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."geo_element_aliases" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."geo_elements" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."geo_pref_backfill_jobs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."geo_pref_calibration_batch" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."geo_pref_challenge_tags" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."geo_pref_checkpoints" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."geo_pref_evidence" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."geo_pref_gate_config" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."geo_pref_geometry" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."geo_pref_gold_split" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."geo_pref_labels" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."geo_pref_phenomenon_policy" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."geo_pref_proposals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."geo_pref_relations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."geo_pref_review_audit" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."geo_zone_overrides" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."geography_import_runs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."haberchat_webhook_dlq" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."inbound_media_jobs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ingestion_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ingestion_runs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."job_application_rate" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."job_applications" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."listing_change_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."listing_change_review" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."listing_field_provenance" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."listing_mirror_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."listing_points" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."listing_sources" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."market_benchmarks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."market_demand_supply_benchmarks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."market_listing_publish_ledger" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."market_listing_staging" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."market_listings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."market_listings__basic_info_missing_keys" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."market_listings__features" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."marketing_notifications" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."marketing_operations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."marketing_operations__facts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."marketing_operations__sources" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."media_assets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."metric_definitions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."migration_prompts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mirror_outbox" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_account_metrics" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_activity_goals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_actor_configs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_ad_attributions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_ad_campaigns" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_ad_groups" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_ad_history" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_ads" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_advertiser_audit" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_approvals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_artifact_types" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_asset_links" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_assets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_campaign_corrections" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_campaign_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_campaign_members" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_campaign_status_history" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_campaign_summaries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_campaigns" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_capacity_allocations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_carousel_slides" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_channel_plans" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_collection_jobs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_content_attributions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_content_deliverables" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_content_embeddings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_content_enrichment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_content_item_pillars" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_content_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_content_media" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_content_pillars" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_content_platforms" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_content_posts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_content_results" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_content_roles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_content_saved_views" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_content_status_history" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_content_tasks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_content_usage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_content_versions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_cv_cost_ledger" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_cv_dup_groups" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_cv_frames" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_cv_jobs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_cv_shots" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_cv_videos" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_diagnostics" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_discovery_evidence" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_discovery_queries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_discovery_runs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_goal_measurements" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_goal_target_periods" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_goals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_identity_candidates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_ingestion_runs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_initiative_projects" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_initiatives" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_insights" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_intelligence_actions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_internal_campaign_members" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_internal_campaign_projects" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_internal_campaigns" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_landing_pages" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_lead_attributions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_metric_daily" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_metric_snapshots" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_mgmt_alerts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_mgmt_comments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_notifications" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_observed_facts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_ops_alerts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_ops_heartbeats" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_org_platform_research" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_organizations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_paid_ads" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_performance_snapshots" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_plan_projects" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_plan_strategy_links" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_plans" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_platform_campaigns" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_post_details" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_programs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_project_coverage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_project_marketing_state" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_project_organizations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_providers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_publications" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_raw_assets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_raw_ingestions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_review_decisions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_reviews" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_role_grants" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_share_of_voice" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_social_accounts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_storage_cleanup_runs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_strategy_versions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_transcripts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_video_details" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_video_frames" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_video_scenes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_visual_text" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_workflow_steps" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mkt_workflow_templates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."model_groups" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."model_view_sync_failures" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."model_views" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."models" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_account_metric_snapshots" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_ad_metrics_daily" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_ad_sets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_asset_links" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_asset_record_links" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_assets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_audiences" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_auto_assign_opt_out" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_campaign_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_campaign_executions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_campaign_goals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_campaign_plans" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_campaigns" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_caption_examples" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_comments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_completion_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_content" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_content_approvals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_content_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_content_plan" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_content_rows" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_content_types" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_content_versions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_creative_derivatives" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_creative_jobs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_creative_packages" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_creative_ratings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_creative_refs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_creative_slots" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_cutover_pause_manifest" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_design_examples" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_discipline_actions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_execution_ads" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_execution_daily" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_goals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_holidays" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_late_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_leaves" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_load_buckets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_manual_tasks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_measure_types" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_meta_sync_state" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_metric_snapshots" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_month_notes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_month_template" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_perf_kpi_goals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_perf_kpi_recipients" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_perf_kpi_results" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_perf_paid_monthly" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_perf_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_platform_accounts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_posting_targets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_publications" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_publish_batches" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_ref_counters" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_refresh_cycles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_reward_claims" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_rewards" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_role_load" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_role_sla" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_scene_references" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_scenes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_script_drafts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_script_feedback" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_script_jobs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_script_recipes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_shoot_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_shoot_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_step_effort" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_step_rules" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_task_reservations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_task_series" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_user_capacity" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."mos_xp_ledger" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."next_action_backstop_state" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."notification_deliveries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."notification_prefs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."notification_rules" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."notifications" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."office_do_not_contact" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."office_outreach" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."office_outreach_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."page_capture_manifest" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."pdf_compress_jobs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."portal_email_otp_claims" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."portal_registration_jobs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."posts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."preference_presets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."profiles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."project_points" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."project_public_content" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."project_update_changes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."project_update_code_hwm" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."project_update_groups" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."project_update_incomplete_notices" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."project_update_runs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."project_update_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."public_dashboard_rate_limit" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."push_builtin_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."push_outbox" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."push_subscriptions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."query_perf_snapshot" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."raw_blobs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."raw_snapshot_artifacts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."raw_snapshots" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."record_conflict_counters" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."record_save_blocks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."records" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."reels" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."rega_lookup_jobs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."regions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."research_questions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."role_capabilities" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."roles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."sales_call_campaign_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."sales_campaign_leads" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."sales_experiments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."sales_process_overrides" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."sales_process_versions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."sales_processes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."scheduled_whatsapp_jobs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."schema_gap_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."search_documents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."session_conflict_counters" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."session_save_blocks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."shared_links" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."social_file_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."source_field_catalog" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."source_field_mappings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."surface_access" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."system_alerts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."tracked_link_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."tracked_links" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."translation_field_policies" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."translation_glossary" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."translation_history" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."translation_jobs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."translation_memory" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."translation_resources" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."translation_revisions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."translation_segments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."translation_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."translation_units" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."translation_variants" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."unit_pdf_jobs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."unit_plan_checks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."users" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."value_translations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."visual_design_reads" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."wa_agent_conversations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."wa_agent_questions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."wa_agent_runs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."wa_agent_turn_jobs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."waha_session_remediation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."wassel_documents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."wassell_sales_config" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."webhook_payloads" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."webhook_slugs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."website_publish_fields" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."whatsapp_ai_replies" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."whatsapp_ai_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."whatsapp_ai_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."whatsapp_numbers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."whatsapp_send_budget" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."workflow_action_emissions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."workflow_capture_models" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."workflow_groups" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."workflow_jobs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."workflow_role_tasks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."workflow_runs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."workflow_versions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."workflows" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "activity_log_delete" ON public."activity_log";
CREATE POLICY "activity_log_delete" ON public."activity_log" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "activity_log_insert" ON public."activity_log";
CREATE POLICY "activity_log_insert" ON public."activity_log" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK ((wassell_is_admin(( SELECT auth.uid() AS uid)) OR ((actor_user_id IS NOT NULL) AND (actor_user_id = wassell_app_user_id(( SELECT auth.uid() AS uid))))));
DROP POLICY IF EXISTS "activity_log_select" ON public."activity_log";
CREATE POLICY "activity_log_select" ON public."activity_log" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING ((wassell_is_admin(( SELECT auth.uid() AS uid)) OR (actor_user_id = wassell_app_user_id(( SELECT auth.uid() AS uid)))));
DROP POLICY IF EXISTS "activity_log_update" ON public."activity_log";
CREATE POLICY "activity_log_update" ON public."activity_log" AS PERMISSIVE FOR UPDATE TO public
  USING ((wassell_is_admin(( SELECT auth.uid() AS uid)) OR ((actor_user_id IS NOT NULL) AND (actor_user_id = wassell_app_user_id(( SELECT auth.uid() AS uid))))))
  WITH CHECK ((wassell_is_admin(( SELECT auth.uid() AS uid)) OR ((actor_user_id IS NOT NULL) AND (actor_user_id = wassell_app_user_id(( SELECT auth.uid() AS uid))))));
DROP POLICY IF EXISTS "ai_actions_admin_select" ON public."ai_actions";
CREATE POLICY "ai_actions_admin_select" ON public."ai_actions" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "ai_actions_campaign_agent_select" ON public."ai_actions";
CREATE POLICY "ai_actions_campaign_agent_select" ON public."ai_actions" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING ((wassell_app_user_id(( SELECT auth.uid() AS uid)) = ( SELECT s.agent_user_id
   FROM sales_call_campaign_settings s
  WHERE (s.id = 1))));
DROP POLICY IF EXISTS "ai_alert_settings_admin_read" ON public."ai_alert_settings";
CREATE POLICY "ai_alert_settings_admin_read" ON public."ai_alert_settings" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "ai_automation_settings_admin_select" ON public."ai_automation_settings";
CREATE POLICY "ai_automation_settings_admin_select" ON public."ai_automation_settings" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "ai_balance_alert_state_admin_read" ON public."ai_balance_alert_state";
CREATE POLICY "ai_balance_alert_state_admin_read" ON public."ai_balance_alert_state" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "ai_balance_probe_runs_admin_read" ON public."ai_balance_probe_runs";
CREATE POLICY "ai_balance_probe_runs_admin_read" ON public."ai_balance_probe_runs" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "ai_chat_reviews_read" ON public."ai_chat_reviews";
CREATE POLICY "ai_chat_reviews_read" ON public."ai_chat_reviews" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING ((wassell_is_admin(( SELECT auth.uid() AS uid)) OR (reviewer_user_id = wassell_app_user_id(( SELECT auth.uid() AS uid)))));
DROP POLICY IF EXISTS "ai_credit_entries_admin_read" ON public."ai_credit_entries";
CREATE POLICY "ai_credit_entries_admin_read" ON public."ai_credit_entries" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "ai_notifications_select" ON public."ai_notifications";
CREATE POLICY "ai_notifications_select" ON public."ai_notifications" AS PERMISSIVE FOR SELECT TO public
  USING ((auth.role() = 'authenticated'::text));
DROP POLICY IF EXISTS "ai_notifications_update" ON public."ai_notifications";
CREATE POLICY "ai_notifications_update" ON public."ai_notifications" AS PERMISSIVE FOR UPDATE TO public
  USING ((auth.role() = 'authenticated'::text))
  WITH CHECK ((auth.role() = 'authenticated'::text));
DROP POLICY IF EXISTS "ai_price_book_admin_read" ON public."ai_price_book";
CREATE POLICY "ai_price_book_admin_read" ON public."ai_price_book" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "ai_provider_accounts_admin_read" ON public."ai_provider_accounts";
CREATE POLICY "ai_provider_accounts_admin_read" ON public."ai_provider_accounts" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "ai_balance_probes_admin_read" ON public."ai_provider_balance_probes";
CREATE POLICY "ai_balance_probes_admin_read" ON public."ai_provider_balance_probes" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "ai_usage_admin_read" ON public."ai_usage";
CREATE POLICY "ai_usage_admin_read" ON public."ai_usage" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "ai_vendor_cost_admin_read" ON public."ai_vendor_cost";
CREATE POLICY "ai_vendor_cost_admin_read" ON public."ai_vendor_cost" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "assistant_rec_runs_owner_insert" ON public."assistant_recommendation_runs";
CREATE POLICY "assistant_rec_runs_owner_insert" ON public."assistant_recommendation_runs" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK ((created_by = auth.uid()));
DROP POLICY IF EXISTS "assistant_rec_runs_owner_select" ON public."assistant_recommendation_runs";
CREATE POLICY "assistant_rec_runs_owner_select" ON public."assistant_recommendation_runs" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING ((created_by = auth.uid()));
DROP POLICY IF EXISTS "audit_log_admin_insert" ON public."audit_log";
CREATE POLICY "audit_log_admin_insert" ON public."audit_log" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK ((wassell_is_admin(( SELECT auth.uid() AS uid)) OR (actor_auth_uid = ( SELECT auth.uid() AS uid))));
DROP POLICY IF EXISTS "audit_log_admin_read" ON public."audit_log";
CREATE POLICY "audit_log_admin_read" ON public."audit_log" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "auto_id_counters_admin_read" ON public."auto_id_counters";
CREATE POLICY "auto_id_counters_admin_read" ON public."auto_id_counters" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "broker_portal_sends_admin_read" ON public."broker_portal_sends";
CREATE POLICY "broker_portal_sends_admin_read" ON public."broker_portal_sends" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "broker_portals_admin_all" ON public."broker_portals";
CREATE POLICY "broker_portals_admin_all" ON public."broker_portals" AS PERMISSIVE FOR ALL TO "authenticated"
  USING (wassell_is_admin(auth.uid()))
  WITH CHECK (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "call_logs_select" ON public."call_logs";
CREATE POLICY "call_logs_select" ON public."call_logs" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "call_pref_audit_select" ON public."call_pref_audit";
CREATE POLICY "call_pref_audit_select" ON public."call_pref_audit" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "crs_own_select" ON public."call_result_suggestions";
CREATE POLICY "crs_own_select" ON public."call_result_suggestions" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING ((rep_user_id = wassell_app_user_id(( SELECT auth.uid() AS uid))));
DROP POLICY IF EXISTS "careers_settings_admin_select" ON public."careers_settings";
CREATE POLICY "careers_settings_admin_select" ON public."careers_settings" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "careers_settings_admin_update" ON public."careers_settings";
CREATE POLICY "careers_settings_admin_update" ON public."careers_settings" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_is_admin(auth.uid()))
  WITH CHECK (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "chat_message_projects_select" ON public."chat_message_projects";
CREATE POLICY "chat_message_projects_select" ON public."chat_message_projects" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "chat_messages_select" ON public."chat_messages";
CREATE POLICY "chat_messages_select" ON public."chat_messages" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (
CASE wassell_chat_scope_class()
    WHEN 'all'::text THEN true
    WHEN 'none'::text THEN false
    ELSE (EXISTS ( SELECT 1
       FROM records r
      WHERE (r.id = chat_messages.conversation_record_id)))
END);
DROP POLICY IF EXISTS "cos_resolve" ON public."chat_outcome_suggestions";
CREATE POLICY "cos_resolve" ON public."chat_outcome_suggestions" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (((status = 'ready'::text) AND (EXISTS ( SELECT 1
   FROM records r
  WHERE (r.id = chat_outcome_suggestions.client_id)))))
  WITH CHECK ((status = ANY (ARRAY['confirmed'::text, 'dismissed'::text])));
DROP POLICY IF EXISTS "cos_select" ON public."chat_outcome_suggestions";
CREATE POLICY "cos_select" ON public."chat_outcome_suggestions" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING ((EXISTS ( SELECT 1
   FROM records r
  WHERE (r.id = chat_outcome_suggestions.client_id))));
DROP POLICY IF EXISTS "chat_read_state_select" ON public."chat_read_state";
CREATE POLICY "chat_read_state_select" ON public."chat_read_state" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "frozen_delete" ON public."cities";
CREATE POLICY "frozen_delete" ON public."cities" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING ((wassell_can_edit_jsonb(( SELECT auth.uid() AS uid), 'd15a0001-0000-4000-8000-000000000002'::uuid, id, created_by_user_id, (jsonb_build_object('name_ar', name_ar, 'name_en', name_en, 'display_name', display_name, 'spl_city_id', spl_city_id, 'region_lookup', region_lookup, 'region_name_ar', region_name_ar, 'region_name_en', region_name_en, 'source', source, 'source_updated_at', (source_updated_at)::text, 'has_districts', (has_districts)::text, 'is_active', (is_active)::text, 'country_code', country_code) || COALESCE(custom_data, '{}'::jsonb))) AND wassell_user_has_action(( SELECT auth.uid() AS uid), 'd15a0001-0000-4000-8000-000000000002'::uuid, 'delete'::text)));
DROP POLICY IF EXISTS "frozen_insert" ON public."cities";
CREATE POLICY "frozen_insert" ON public."cities" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_user_has_action(( SELECT auth.uid() AS uid), 'd15a0001-0000-4000-8000-000000000002'::uuid, 'create'::text));
DROP POLICY IF EXISTS "frozen_update" ON public."cities";
CREATE POLICY "frozen_update" ON public."cities" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_can_edit_jsonb(( SELECT auth.uid() AS uid), 'd15a0001-0000-4000-8000-000000000002'::uuid, id, created_by_user_id, (jsonb_build_object('name_ar', name_ar, 'name_en', name_en, 'display_name', display_name, 'spl_city_id', spl_city_id, 'region_lookup', region_lookup, 'region_name_ar', region_name_ar, 'region_name_en', region_name_en, 'source', source, 'source_updated_at', (source_updated_at)::text, 'has_districts', (has_districts)::text, 'is_active', (is_active)::text, 'country_code', country_code) || COALESCE(custom_data, '{}'::jsonb))))
  WITH CHECK (wassell_can_edit_jsonb(( SELECT auth.uid() AS uid), 'd15a0001-0000-4000-8000-000000000002'::uuid, id, created_by_user_id, (jsonb_build_object('name_ar', name_ar, 'name_en', name_en, 'display_name', display_name, 'spl_city_id', spl_city_id, 'region_lookup', region_lookup, 'region_name_ar', region_name_ar, 'region_name_en', region_name_en, 'source', source, 'source_updated_at', (source_updated_at)::text, 'has_districts', (has_districts)::text, 'is_active', (is_active)::text, 'country_code', country_code) || COALESCE(custom_data, '{}'::jsonb))));
DROP POLICY IF EXISTS "frozen_view" ON public."cities";
CREATE POLICY "frozen_view" ON public."cities" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_can_view_jsonb(( SELECT auth.uid() AS uid), 'd15a0001-0000-4000-8000-000000000002'::uuid, id, created_by_user_id, (jsonb_build_object('name_ar', name_ar, 'name_en', name_en, 'display_name', display_name, 'spl_city_id', spl_city_id, 'region_lookup', region_lookup, 'region_name_ar', region_name_ar, 'region_name_en', region_name_en, 'source', source, 'source_updated_at', (source_updated_at)::text, 'has_districts', (has_districts)::text, 'is_active', (is_active)::text, 'country_code', country_code) || COALESCE(custom_data, '{}'::jsonb))));
DROP POLICY IF EXISTS "claude_jobs_insert" ON public."claude_jobs";
CREATE POLICY "claude_jobs_insert" ON public."claude_jobs" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK ((kind = 'client_study'::text));
DROP POLICY IF EXISTS "claude_jobs_select" ON public."claude_jobs";
CREATE POLICY "claude_jobs_select" ON public."claude_jobs" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "claude_runner_lease_read" ON public."claude_runner_lease";
CREATE POLICY "claude_runner_lease_read" ON public."claude_runner_lease" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "client_attributions_ins" ON public."client_attributions";
CREATE POLICY "client_attributions_ins" ON public."client_attributions" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK ((wassell_mos_can('enter_metrics'::text) OR wassell_mos_can('approve_budget'::text)));
DROP POLICY IF EXISTS "client_attributions_read" ON public."client_attributions";
CREATE POLICY "client_attributions_read" ON public."client_attributions" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "client_pref_proposals_select" ON public."client_pref_proposals";
CREATE POLICY "client_pref_proposals_select" ON public."client_pref_proposals" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "client_project_interest_admin_select" ON public."client_project_interest";
CREATE POLICY "client_project_interest_admin_select" ON public."client_project_interest" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "cpms_select" ON public."client_project_message_signals";
CREATE POLICY "cpms_select" ON public."client_project_message_signals" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING ((EXISTS ( SELECT 1
   FROM records r
  WHERE (r.id = client_project_message_signals.client_id))));
DROP POLICY IF EXISTS "client_sales_process_assignments_select" ON public."client_sales_process_assignments";
CREATE POLICY "client_sales_process_assignments_select" ON public."client_sales_process_assignments" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "client_sales_process_assignments_write" ON public."client_sales_process_assignments";
CREATE POLICY "client_sales_process_assignments_write" ON public."client_sales_process_assignments" AS PERMISSIVE FOR ALL TO "authenticated"
  USING (wassell_is_admin(auth.uid()))
  WITH CHECK (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "competitors_delete" ON public."competitors";
CREATE POLICY "competitors_delete" ON public."competitors" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "competitors_insert" ON public."competitors";
CREATE POLICY "competitors_insert" ON public."competitors" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "competitors_select" ON public."competitors";
CREATE POLICY "competitors_select" ON public."competitors" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "competitors_update" ON public."competitors";
CREATE POLICY "competitors_update" ON public."competitors" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)))
  WITH CHECK (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "data_migration_jobs_owner_select" ON public."data_migration_jobs";
CREATE POLICY "data_migration_jobs_owner_select" ON public."data_migration_jobs" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING ((user_id = auth.uid()));
DROP POLICY IF EXISTS "deck_jobs_owner_select" ON public."deck_jobs";
CREATE POLICY "deck_jobs_owner_select" ON public."deck_jobs" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING ((user_id = auth.uid()));
DROP POLICY IF EXISTS "district_aliases_read" ON public."district_aliases";
CREATE POLICY "district_aliases_read" ON public."district_aliases" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "district_boundaries_read" ON public."district_boundaries";
CREATE POLICY "district_boundaries_read" ON public."district_boundaries" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "frozen_delete" ON public."districts";
CREATE POLICY "frozen_delete" ON public."districts" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING ((wassell_can_edit_jsonb(( SELECT auth.uid() AS uid), 'd9a9db7e-b602-470c-b81b-5d6ff17048e9'::uuid, id, created_by_user_id, (jsonb_build_object('district_id', district_id, 'name_ar', name_ar, 'name_en', name_en, 'municipality', municipality, 'center_lat', (center_lat)::text, 'center_lng', (center_lng)::text, 'boundary_geojson', boundary_geojson, 'region', region, 'precise_location', precise_location, 'city', city, 'spl_district_id', spl_district_id, 'display_name', display_name, 'city_lookup', city_lookup, 'city_id', city_id, 'city_name_ar', city_name_ar, 'city_name_en', city_name_en, 'region_lookup', region_lookup, 'region_id', region_id, 'region_name_ar', region_name_ar, 'region_name_en', region_name_en, 'centroid_lat', (centroid_lat)::text, 'centroid_lng', (centroid_lng)::text, 'source', source, 'source_updated_at', (source_updated_at)::text, 'is_active', (is_active)::text, 'legacy_status', legacy_status, 'migration_notes', migration_notes, 'country_code', country_code) || COALESCE(custom_data, '{}'::jsonb))) AND wassell_user_has_action(( SELECT auth.uid() AS uid), 'd9a9db7e-b602-470c-b81b-5d6ff17048e9'::uuid, 'delete'::text)));
DROP POLICY IF EXISTS "frozen_insert" ON public."districts";
CREATE POLICY "frozen_insert" ON public."districts" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_user_has_action(( SELECT auth.uid() AS uid), 'd9a9db7e-b602-470c-b81b-5d6ff17048e9'::uuid, 'create'::text));
DROP POLICY IF EXISTS "frozen_update" ON public."districts";
CREATE POLICY "frozen_update" ON public."districts" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_can_edit_jsonb(( SELECT auth.uid() AS uid), 'd9a9db7e-b602-470c-b81b-5d6ff17048e9'::uuid, id, created_by_user_id, (jsonb_build_object('district_id', district_id, 'name_ar', name_ar, 'name_en', name_en, 'municipality', municipality, 'center_lat', (center_lat)::text, 'center_lng', (center_lng)::text, 'boundary_geojson', boundary_geojson, 'region', region, 'precise_location', precise_location, 'city', city, 'spl_district_id', spl_district_id, 'display_name', display_name, 'city_lookup', city_lookup, 'city_id', city_id, 'city_name_ar', city_name_ar, 'city_name_en', city_name_en, 'region_lookup', region_lookup, 'region_id', region_id, 'region_name_ar', region_name_ar, 'region_name_en', region_name_en, 'centroid_lat', (centroid_lat)::text, 'centroid_lng', (centroid_lng)::text, 'source', source, 'source_updated_at', (source_updated_at)::text, 'is_active', (is_active)::text, 'legacy_status', legacy_status, 'migration_notes', migration_notes, 'country_code', country_code) || COALESCE(custom_data, '{}'::jsonb))))
  WITH CHECK (wassell_can_edit_jsonb(( SELECT auth.uid() AS uid), 'd9a9db7e-b602-470c-b81b-5d6ff17048e9'::uuid, id, created_by_user_id, (jsonb_build_object('district_id', district_id, 'name_ar', name_ar, 'name_en', name_en, 'municipality', municipality, 'center_lat', (center_lat)::text, 'center_lng', (center_lng)::text, 'boundary_geojson', boundary_geojson, 'region', region, 'precise_location', precise_location, 'city', city, 'spl_district_id', spl_district_id, 'display_name', display_name, 'city_lookup', city_lookup, 'city_id', city_id, 'city_name_ar', city_name_ar, 'city_name_en', city_name_en, 'region_lookup', region_lookup, 'region_id', region_id, 'region_name_ar', region_name_ar, 'region_name_en', region_name_en, 'centroid_lat', (centroid_lat)::text, 'centroid_lng', (centroid_lng)::text, 'source', source, 'source_updated_at', (source_updated_at)::text, 'is_active', (is_active)::text, 'legacy_status', legacy_status, 'migration_notes', migration_notes, 'country_code', country_code) || COALESCE(custom_data, '{}'::jsonb))));
DROP POLICY IF EXISTS "frozen_view" ON public."districts";
CREATE POLICY "frozen_view" ON public."districts" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_can_view_jsonb(( SELECT auth.uid() AS uid), 'd9a9db7e-b602-470c-b81b-5d6ff17048e9'::uuid, id, created_by_user_id, (jsonb_build_object('district_id', district_id, 'name_ar', name_ar, 'name_en', name_en, 'municipality', municipality, 'center_lat', (center_lat)::text, 'center_lng', (center_lng)::text, 'boundary_geojson', boundary_geojson, 'region', region, 'precise_location', precise_location, 'city', city, 'spl_district_id', spl_district_id, 'display_name', display_name, 'city_lookup', city_lookup, 'city_id', city_id, 'city_name_ar', city_name_ar, 'city_name_en', city_name_en, 'region_lookup', region_lookup, 'region_id', region_id, 'region_name_ar', region_name_ar, 'region_name_en', region_name_en, 'centroid_lat', (centroid_lat)::text, 'centroid_lng', (centroid_lng)::text, 'source', source, 'source_updated_at', (source_updated_at)::text, 'is_active', (is_active)::text, 'legacy_status', legacy_status, 'migration_notes', migration_notes, 'country_code', country_code) || COALESCE(custom_data, '{}'::jsonb))));
DROP POLICY IF EXISTS "document_comments_delete" ON public."document_comments";
CREATE POLICY "document_comments_delete" ON public."document_comments" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (((author_id = wassell_app_user_id(( SELECT auth.uid() AS uid))) OR wassell_can_access_file(file_id, 'delete'::text)));
DROP POLICY IF EXISTS "document_comments_insert" ON public."document_comments";
CREATE POLICY "document_comments_insert" ON public."document_comments" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK ((wassell_can_access_file(file_id, 'view'::text) AND (author_id = wassell_app_user_id(( SELECT auth.uid() AS uid)))));
DROP POLICY IF EXISTS "document_comments_select" ON public."document_comments";
CREATE POLICY "document_comments_select" ON public."document_comments" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_can_access_file(file_id, 'view'::text));
DROP POLICY IF EXISTS "document_comments_update" ON public."document_comments";
CREATE POLICY "document_comments_update" ON public."document_comments" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_can_access_file(file_id, 'view'::text))
  WITH CHECK (wassell_can_access_file(file_id, 'view'::text));
DROP POLICY IF EXISTS "document_links_delete" ON public."document_links";
CREATE POLICY "document_links_delete" ON public."document_links" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_can_access_file(file_id, 'edit'::text));
DROP POLICY IF EXISTS "document_links_insert" ON public."document_links";
CREATE POLICY "document_links_insert" ON public."document_links" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK ((wassell_can_access_file(file_id, 'edit'::text) AND (created_by_user_id = wassell_app_user_id(( SELECT auth.uid() AS uid)))));
DROP POLICY IF EXISTS "document_links_select" ON public."document_links";
CREATE POLICY "document_links_select" ON public."document_links" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_can_access_file(file_id, 'view'::text));
DROP POLICY IF EXISTS "document_links_update" ON public."document_links";
CREATE POLICY "document_links_update" ON public."document_links" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_can_access_file(file_id, 'edit'::text))
  WITH CHECK (wassell_can_access_file(file_id, 'edit'::text));
DROP POLICY IF EXISTS "document_templates_delete" ON public."document_templates";
CREATE POLICY "document_templates_delete" ON public."document_templates" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "document_templates_insert" ON public."document_templates";
CREATE POLICY "document_templates_insert" ON public."document_templates" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK ((wassell_is_admin(( SELECT auth.uid() AS uid)) AND (created_by_user_id = wassell_app_user_id(( SELECT auth.uid() AS uid)))));
DROP POLICY IF EXISTS "document_templates_select" ON public."document_templates";
CREATE POLICY "document_templates_select" ON public."document_templates" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (((is_active = true) OR wassell_is_admin(( SELECT auth.uid() AS uid))));
DROP POLICY IF EXISTS "document_templates_update" ON public."document_templates";
CREATE POLICY "document_templates_update" ON public."document_templates" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)))
  WITH CHECK (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "document_versions_delete" ON public."document_versions";
CREATE POLICY "document_versions_delete" ON public."document_versions" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING ((((kind = 'auto'::text) AND wassell_can_access_file(file_id, 'edit'::text)) OR wassell_can_access_file(file_id, 'delete'::text)));
DROP POLICY IF EXISTS "document_versions_insert" ON public."document_versions";
CREATE POLICY "document_versions_insert" ON public."document_versions" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK ((wassell_can_access_file(file_id, 'edit'::text) AND ((created_by_user_id IS NULL) OR (created_by_user_id = wassell_app_user_id(( SELECT auth.uid() AS uid))))));
DROP POLICY IF EXISTS "document_versions_select" ON public."document_versions";
CREATE POLICY "document_versions_select" ON public."document_versions" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_can_access_file(file_id, 'view'::text));
DROP POLICY IF EXISTS "feature_flags_read" ON public."feature_flags";
CREATE POLICY "feature_flags_read" ON public."feature_flags" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "field_templates_delete" ON public."field_templates";
CREATE POLICY "field_templates_delete" ON public."field_templates" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "field_templates_insert" ON public."field_templates";
CREATE POLICY "field_templates_insert" ON public."field_templates" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "field_templates_read" ON public."field_templates";
CREATE POLICY "field_templates_read" ON public."field_templates" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "field_templates_update" ON public."field_templates";
CREATE POLICY "field_templates_update" ON public."field_templates" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)))
  WITH CHECK (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "file_document_types_select" ON public."file_document_types";
CREATE POLICY "file_document_types_select" ON public."file_document_types" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (active);
DROP POLICY IF EXISTS "file_enrichment_settings_read" ON public."file_enrichment_settings";
CREATE POLICY "file_enrichment_settings_read" ON public."file_enrichment_settings" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "file_link_sources_select" ON public."file_link_sources";
CREATE POLICY "file_link_sources_select" ON public."file_link_sources" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING ((EXISTS ( SELECT 1
   FROM file_links l
  WHERE (l.id = file_link_sources.link_id))));
DROP POLICY IF EXISTS "file_links_select" ON public."file_links";
CREATE POLICY "file_links_select" ON public."file_links" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (((( SELECT wassell_app_user_id(( SELECT auth.uid() AS uid)) AS wassell_app_user_id) IS NOT NULL) AND (( SELECT wassell_is_admin(( SELECT auth.uid() AS uid)) AS wassell_is_admin) OR (uploaded_by_user_id = ( SELECT wassell_app_user_id(( SELECT auth.uid() AS uid)) AS wassell_app_user_id)) OR (file_id IN ( SELECT g.file_id
   FROM wassell_my_granted_file_ids('view'::text) g(file_id))) OR (( SELECT wassell_mos_can('read'::text) AS wassell_mos_can) AND (file_id IN ( SELECT m.file_id
   FROM wassell_my_marketing_file_ids() m(file_id)))) OR ((folder_id IS NOT NULL) AND (folder_id IN ( SELECT c.folder_id
   FROM wassell_my_cascade_folder_ids('view'::text) c(folder_id)))) OR (( SELECT wassell_file_derived_access_enabled() AS wassell_file_derived_access_enabled) AND (confidentiality IS DISTINCT FROM 'restricted'::text) AND (file_id IN ( SELECT d.file_id
   FROM wassell_my_record_derived_file_ids() d(file_id))))) AND (EXISTS ( SELECT 1
   FROM unified_records ur
  WHERE ((ur.id = file_links.record_id) AND (ur.model_id = file_links.model_id))))));
DROP POLICY IF EXISTS "file_metadata_provenance_view" ON public."file_metadata_provenance";
CREATE POLICY "file_metadata_provenance_view" ON public."file_metadata_provenance" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING ((EXISTS ( SELECT 1
   FROM files f
  WHERE ((f.id = file_metadata_provenance.file_id) AND wassell_can_access_file(f.id, 'view'::text)))));
DROP POLICY IF EXISTS "file_metadata_provenance_write" ON public."file_metadata_provenance";
CREATE POLICY "file_metadata_provenance_write" ON public."file_metadata_provenance" AS PERMISSIVE FOR ALL TO "authenticated"
  USING ((EXISTS ( SELECT 1
   FROM files f
  WHERE ((f.id = file_metadata_provenance.file_id) AND wassell_can_access_file(f.id, 'edit'::text)))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM files f
  WHERE ((f.id = file_metadata_provenance.file_id) AND wassell_can_access_file(f.id, 'edit'::text)))));
DROP POLICY IF EXISTS "file_permissions_select" ON public."file_permissions";
CREATE POLICY "file_permissions_select" ON public."file_permissions" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING ((wassell_is_admin(( SELECT auth.uid() AS uid)) OR (user_id = wassell_app_user_id(( SELECT auth.uid() AS uid))) OR wassell_can_access_file(file_id, 'edit'::text)));
DROP POLICY IF EXISTS "file_permissions_write" ON public."file_permissions";
CREATE POLICY "file_permissions_write" ON public."file_permissions" AS PERMISSIVE FOR ALL TO "authenticated"
  USING (wassell_can_access_file(file_id, 'edit'::text))
  WITH CHECK (wassell_can_access_file(file_id, 'edit'::text));
DROP POLICY IF EXISTS "file_subjects_view" ON public."file_subjects";
CREATE POLICY "file_subjects_view" ON public."file_subjects" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING ((EXISTS ( SELECT 1
   FROM files f
  WHERE ((f.id = file_subjects.file_id) AND wassell_can_access_file(f.id, 'view'::text)))));
DROP POLICY IF EXISTS "file_subjects_write" ON public."file_subjects";
CREATE POLICY "file_subjects_write" ON public."file_subjects" AS PERMISSIVE FOR ALL TO "authenticated"
  USING ((EXISTS ( SELECT 1
   FROM files f
  WHERE ((f.id = file_subjects.file_id) AND wassell_can_access_file(f.id, 'edit'::text)))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM files f
  WHERE ((f.id = file_subjects.file_id) AND wassell_can_access_file(f.id, 'edit'::text)))));
DROP POLICY IF EXISTS "file_transcripts_select" ON public."file_transcripts";
CREATE POLICY "file_transcripts_select" ON public."file_transcripts" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_can_access_file(file_id, 'view'::text));
DROP POLICY IF EXISTS "file_views_delete" ON public."file_views";
CREATE POLICY "file_views_delete" ON public."file_views" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING ((owner_user_id = ( SELECT wassell_app_user_id(( SELECT auth.uid() AS uid)) AS wassell_app_user_id)));
DROP POLICY IF EXISTS "file_views_insert" ON public."file_views";
CREATE POLICY "file_views_insert" ON public."file_views" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK ((owner_user_id = ( SELECT wassell_app_user_id(( SELECT auth.uid() AS uid)) AS wassell_app_user_id)));
DROP POLICY IF EXISTS "file_views_select" ON public."file_views";
CREATE POLICY "file_views_select" ON public."file_views" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (((visibility = 'shared'::text) OR (owner_user_id = ( SELECT wassell_app_user_id(( SELECT auth.uid() AS uid)) AS wassell_app_user_id))));
DROP POLICY IF EXISTS "file_views_update" ON public."file_views";
CREATE POLICY "file_views_update" ON public."file_views" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING ((owner_user_id = ( SELECT wassell_app_user_id(( SELECT auth.uid() AS uid)) AS wassell_app_user_id)))
  WITH CHECK ((owner_user_id = ( SELECT wassell_app_user_id(( SELECT auth.uid() AS uid)) AS wassell_app_user_id)));
DROP POLICY IF EXISTS "file_vocabularies_admin_write" ON public."file_vocabularies";
CREATE POLICY "file_vocabularies_admin_write" ON public."file_vocabularies" AS PERMISSIVE FOR ALL TO "authenticated"
  USING (wassell_is_admin(auth.uid()))
  WITH CHECK (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "file_vocabularies_read" ON public."file_vocabularies";
CREATE POLICY "file_vocabularies_read" ON public."file_vocabularies" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "files_delete" ON public."files";
CREATE POLICY "files_delete" ON public."files" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_can_access_file(id, 'delete'::text));
DROP POLICY IF EXISTS "files_insert" ON public."files";
CREATE POLICY "files_insert" ON public."files" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (((uploaded_by_user_id = wassell_app_user_id(( SELECT auth.uid() AS uid))) AND ((folder_id IS NULL) OR wassell_can_access_folder(folder_id, 'edit'::text))));
DROP POLICY IF EXISTS "files_select" ON public."files";
CREATE POLICY "files_select" ON public."files" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (((( SELECT wassell_app_user_id(( SELECT auth.uid() AS uid)) AS wassell_app_user_id) IS NOT NULL) AND (( SELECT wassell_is_admin(( SELECT auth.uid() AS uid)) AS wassell_is_admin) OR (uploaded_by_user_id = ( SELECT wassell_app_user_id(( SELECT auth.uid() AS uid)) AS wassell_app_user_id)) OR (id IN ( SELECT g.file_id
   FROM wassell_my_granted_file_ids('view'::text) g(file_id))) OR (( SELECT wassell_mos_can('read'::text) AS wassell_mos_can) AND (id IN ( SELECT m.file_id
   FROM wassell_my_marketing_file_ids() m(file_id)))) OR ((folder_id IS NOT NULL) AND (folder_id IN ( SELECT c.folder_id
   FROM wassell_my_cascade_folder_ids('view'::text) c(folder_id)))) OR (( SELECT wassell_file_derived_access_enabled() AS wassell_file_derived_access_enabled) AND (confidentiality IS DISTINCT FROM 'restricted'::text) AND (id IN ( SELECT d.file_id
   FROM wassell_my_record_derived_file_ids() d(file_id)))))));
DROP POLICY IF EXISTS "files_update" ON public."files";
CREATE POLICY "files_update" ON public."files" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_can_access_file(id, 'edit'::text))
  WITH CHECK (wassell_can_access_file(id, 'edit'::text));
DROP POLICY IF EXISTS "fin_audit_events_deprecated_read" ON public."fin_audit_events";
CREATE POLICY "fin_audit_events_deprecated_read" ON public."fin_audit_events" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "fin_benchmark_observations_deprecated_read" ON public."fin_benchmark_observations";
CREATE POLICY "fin_benchmark_observations_deprecated_read" ON public."fin_benchmark_observations" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "fin_benchmarks_deprecated_read" ON public."fin_benchmarks";
CREATE POLICY "fin_benchmarks_deprecated_read" ON public."fin_benchmarks" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "fin_calculation_results_deprecated_read" ON public."fin_calculation_results";
CREATE POLICY "fin_calculation_results_deprecated_read" ON public."fin_calculation_results" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "fin_calculation_runs_deprecated_read" ON public."fin_calculation_runs";
CREATE POLICY "fin_calculation_runs_deprecated_read" ON public."fin_calculation_runs" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "fin_cash_flows_deprecated_read" ON public."fin_cash_flows";
CREATE POLICY "fin_cash_flows_deprecated_read" ON public."fin_cash_flows" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "fin_data_refresh_runs_deprecated_read" ON public."fin_data_refresh_runs";
CREATE POLICY "fin_data_refresh_runs_deprecated_read" ON public."fin_data_refresh_runs" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "fin_data_validation_issues_deprecated_read" ON public."fin_data_validation_issues";
CREATE POLICY "fin_data_validation_issues_deprecated_read" ON public."fin_data_validation_issues" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "fin_income_sources_deprecated_read" ON public."fin_income_sources";
CREATE POLICY "fin_income_sources_deprecated_read" ON public."fin_income_sources" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "fin_manual_review_queue_deprecated_read" ON public."fin_manual_review_queue";
CREATE POLICY "fin_manual_review_queue_deprecated_read" ON public."fin_manual_review_queue" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "fin_obligations_deprecated_read" ON public."fin_obligations";
CREATE POLICY "fin_obligations_deprecated_read" ON public."fin_obligations" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "fin_preferences_deprecated_read" ON public."fin_preferences";
CREATE POLICY "fin_preferences_deprecated_read" ON public."fin_preferences" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "fin_product_document_requirements_deprecated_read" ON public."fin_product_document_requirements";
CREATE POLICY "fin_product_document_requirements_deprecated_read" ON public."fin_product_document_requirements" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "fin_product_eligibility_rules_deprecated_read" ON public."fin_product_eligibility_rules";
CREATE POLICY "fin_product_eligibility_rules_deprecated_read" ON public."fin_product_eligibility_rules" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "fin_product_fee_rules_deprecated_read" ON public."fin_product_fee_rules";
CREATE POLICY "fin_product_fee_rules_deprecated_read" ON public."fin_product_fee_rules" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "fin_product_match_results_deprecated_read" ON public."fin_product_match_results";
CREATE POLICY "fin_product_match_results_deprecated_read" ON public."fin_product_match_results" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "fin_product_property_rules_deprecated_read" ON public."fin_product_property_rules";
CREATE POLICY "fin_product_property_rules_deprecated_read" ON public."fin_product_property_rules" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "fin_product_rate_versions_deprecated_read" ON public."fin_product_rate_versions";
CREATE POLICY "fin_product_rate_versions_deprecated_read" ON public."fin_product_rate_versions" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "fin_product_versions_deprecated_read" ON public."fin_product_versions";
CREATE POLICY "fin_product_versions_deprecated_read" ON public."fin_product_versions" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "fin_products_deprecated_read" ON public."fin_products";
CREATE POLICY "fin_products_deprecated_read" ON public."fin_products" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "fin_project_provider_approvals_deprecated_read" ON public."fin_project_provider_approvals";
CREATE POLICY "fin_project_provider_approvals_deprecated_read" ON public."fin_project_provider_approvals" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "fin_property_scenarios_deprecated_read" ON public."fin_property_scenarios";
CREATE POLICY "fin_property_scenarios_deprecated_read" ON public."fin_property_scenarios" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "fin_providers_deprecated_read" ON public."fin_providers";
CREATE POLICY "fin_providers_deprecated_read" ON public."fin_providers" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "fin_regulatory_rule_versions_deprecated_read" ON public."fin_regulatory_rule_versions";
CREATE POLICY "fin_regulatory_rule_versions_deprecated_read" ON public."fin_regulatory_rule_versions" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "fin_regulatory_rules_deprecated_read" ON public."fin_regulatory_rules";
CREATE POLICY "fin_regulatory_rules_deprecated_read" ON public."fin_regulatory_rules" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "fin_scenario_applicants_deprecated_read" ON public."fin_scenario_applicants";
CREATE POLICY "fin_scenario_applicants_deprecated_read" ON public."fin_scenario_applicants" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "fin_scenario_notes_deprecated_read" ON public."fin_scenario_notes";
CREATE POLICY "fin_scenario_notes_deprecated_read" ON public."fin_scenario_notes" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "fin_scenario_support_deprecated_read" ON public."fin_scenario_support";
CREATE POLICY "fin_scenario_support_deprecated_read" ON public."fin_scenario_support" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "fin_scenarios_deprecated_read" ON public."fin_scenarios";
CREATE POLICY "fin_scenarios_deprecated_read" ON public."fin_scenarios" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "fin_source_records_deprecated_read" ON public."fin_source_records";
CREATE POLICY "fin_source_records_deprecated_read" ON public."fin_source_records" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "fin_source_snapshots_deprecated_read" ON public."fin_source_snapshots";
CREATE POLICY "fin_source_snapshots_deprecated_read" ON public."fin_source_snapshots" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "fin_sources_deprecated_read" ON public."fin_sources";
CREATE POLICY "fin_sources_deprecated_read" ON public."fin_sources" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "fin_support_program_versions_deprecated_read" ON public."fin_support_program_versions";
CREATE POLICY "fin_support_program_versions_deprecated_read" ON public."fin_support_program_versions" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "fin_support_programs_deprecated_read" ON public."fin_support_programs";
CREATE POLICY "fin_support_programs_deprecated_read" ON public."fin_support_programs" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "fin_tax_rule_versions_deprecated_read" ON public."fin_tax_rule_versions";
CREATE POLICY "fin_tax_rule_versions_deprecated_read" ON public."fin_tax_rule_versions" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "fin_tax_rules_deprecated_read" ON public."fin_tax_rules";
CREATE POLICY "fin_tax_rules_deprecated_read" ON public."fin_tax_rules" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "financing_banks_read" ON public."financing_banks";
CREATE POLICY "financing_banks_read" ON public."financing_banks" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "financing_products_read" ON public."financing_products";
CREATE POLICY "financing_products_read" ON public."financing_products" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "financing_products_write" ON public."financing_products";
CREATE POLICY "financing_products_write" ON public."financing_products" AS PERMISSIVE FOR ALL TO "authenticated"
  USING (wassell_is_admin(auth.uid()))
  WITH CHECK (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "financing_rates_read" ON public."financing_rates";
CREATE POLICY "financing_rates_read" ON public."financing_rates" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "financing_rates_write" ON public."financing_rates";
CREATE POLICY "financing_rates_write" ON public."financing_rates" AS PERMISSIVE FOR ALL TO "authenticated"
  USING (wassell_is_admin(auth.uid()))
  WITH CHECK (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "financing_rules_read" ON public."financing_rules";
CREATE POLICY "financing_rules_read" ON public."financing_rules" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "financing_rules_write" ON public."financing_rules";
CREATE POLICY "financing_rules_write" ON public."financing_rules" AS PERMISSIVE FOR ALL TO "authenticated"
  USING (wassell_is_admin(auth.uid()))
  WITH CHECK (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "financing_scenarios_delete" ON public."financing_scenarios";
CREATE POLICY "financing_scenarios_delete" ON public."financing_scenarios" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "financing_scenarios_insert" ON public."financing_scenarios";
CREATE POLICY "financing_scenarios_insert" ON public."financing_scenarios" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK ((wassell_is_admin(auth.uid()) OR (created_by_user_id = wassell_app_user_id(auth.uid()))));
DROP POLICY IF EXISTS "financing_scenarios_update" ON public."financing_scenarios";
CREATE POLICY "financing_scenarios_update" ON public."financing_scenarios" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING ((wassell_is_admin(auth.uid()) OR (owner_user_id = wassell_app_user_id(auth.uid())) OR (assigned_user_id = wassell_app_user_id(auth.uid())) OR (created_by_user_id = wassell_app_user_id(auth.uid()))))
  WITH CHECK ((wassell_is_admin(auth.uid()) OR (owner_user_id = wassell_app_user_id(auth.uid())) OR (assigned_user_id = wassell_app_user_id(auth.uid())) OR (created_by_user_id = wassell_app_user_id(auth.uid()))));
DROP POLICY IF EXISTS "financing_scenarios_view" ON public."financing_scenarios";
CREATE POLICY "financing_scenarios_view" ON public."financing_scenarios" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (((deleted_at IS NULL) AND (wassell_is_admin(auth.uid()) OR (owner_user_id = wassell_app_user_id(auth.uid())) OR (assigned_user_id = wassell_app_user_id(auth.uid())) OR (created_by_user_id = wassell_app_user_id(auth.uid())))));
DROP POLICY IF EXISTS "folder_permissions_select" ON public."folder_permissions";
CREATE POLICY "folder_permissions_select" ON public."folder_permissions" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING ((wassell_is_admin(( SELECT auth.uid() AS uid)) OR (user_id = wassell_app_user_id(( SELECT auth.uid() AS uid))) OR wassell_can_access_folder(folder_id, 'edit'::text)));
DROP POLICY IF EXISTS "folder_permissions_write" ON public."folder_permissions";
CREATE POLICY "folder_permissions_write" ON public."folder_permissions" AS PERMISSIVE FOR ALL TO "authenticated"
  USING (wassell_can_access_folder(folder_id, 'edit'::text))
  WITH CHECK (wassell_can_access_folder(folder_id, 'edit'::text));
DROP POLICY IF EXISTS "folders_delete" ON public."folders";
CREATE POLICY "folders_delete" ON public."folders" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_can_access_folder(id, 'delete'::text));
DROP POLICY IF EXISTS "folders_insert" ON public."folders";
CREATE POLICY "folders_insert" ON public."folders" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (((created_by_user_id = wassell_app_user_id(( SELECT auth.uid() AS uid))) AND ((parent_folder_id IS NULL) OR wassell_can_access_folder(parent_folder_id, 'edit'::text))));
DROP POLICY IF EXISTS "folders_select" ON public."folders";
CREATE POLICY "folders_select" ON public."folders" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (((created_by_user_id = wassell_app_user_id(( SELECT auth.uid() AS uid))) OR wassell_can_access_folder(id, 'view'::text)));
DROP POLICY IF EXISTS "folders_update" ON public."folders";
CREATE POLICY "folders_update" ON public."folders" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_can_access_folder(id, 'edit'::text))
  WITH CHECK (wassell_can_access_folder(id, 'edit'::text));
DROP POLICY IF EXISTS "generation_jobs_owner_select" ON public."generation_jobs";
CREATE POLICY "generation_jobs_owner_select" ON public."generation_jobs" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING ((user_id = auth.uid()));
DROP POLICY IF EXISTS "geo_boundaries_read" ON public."geo_boundaries";
CREATE POLICY "geo_boundaries_read" ON public."geo_boundaries" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "geo_element_aliases_read" ON public."geo_element_aliases";
CREATE POLICY "geo_element_aliases_read" ON public."geo_element_aliases" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "geo_elements_read" ON public."geo_elements";
CREATE POLICY "geo_elements_read" ON public."geo_elements" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "geo_pref_backfill_jobs_select" ON public."geo_pref_backfill_jobs";
CREATE POLICY "geo_pref_backfill_jobs_select" ON public."geo_pref_backfill_jobs" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "geo_pref_calibration_batch_select" ON public."geo_pref_calibration_batch";
CREATE POLICY "geo_pref_calibration_batch_select" ON public."geo_pref_calibration_batch" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "geo_pref_challenge_tags_select" ON public."geo_pref_challenge_tags";
CREATE POLICY "geo_pref_challenge_tags_select" ON public."geo_pref_challenge_tags" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "geo_pref_checkpoints_select" ON public."geo_pref_checkpoints";
CREATE POLICY "geo_pref_checkpoints_select" ON public."geo_pref_checkpoints" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "geo_pref_evidence_select" ON public."geo_pref_evidence";
CREATE POLICY "geo_pref_evidence_select" ON public."geo_pref_evidence" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "geo_pref_gate_config_select" ON public."geo_pref_gate_config";
CREATE POLICY "geo_pref_gate_config_select" ON public."geo_pref_gate_config" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "geo_pref_geometry_select" ON public."geo_pref_geometry";
CREATE POLICY "geo_pref_geometry_select" ON public."geo_pref_geometry" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "geo_pref_gold_split_select" ON public."geo_pref_gold_split";
CREATE POLICY "geo_pref_gold_split_select" ON public."geo_pref_gold_split" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "geo_pref_labels_select" ON public."geo_pref_labels";
CREATE POLICY "geo_pref_labels_select" ON public."geo_pref_labels" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "geo_pref_phenomenon_policy_select" ON public."geo_pref_phenomenon_policy";
CREATE POLICY "geo_pref_phenomenon_policy_select" ON public."geo_pref_phenomenon_policy" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "geo_pref_proposals_select" ON public."geo_pref_proposals";
CREATE POLICY "geo_pref_proposals_select" ON public."geo_pref_proposals" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "geo_pref_relations_select" ON public."geo_pref_relations";
CREATE POLICY "geo_pref_relations_select" ON public."geo_pref_relations" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "geo_pref_review_audit_select" ON public."geo_pref_review_audit";
CREATE POLICY "geo_pref_review_audit_select" ON public."geo_pref_review_audit" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "geo_zone_overrides_read" ON public."geo_zone_overrides";
CREATE POLICY "geo_zone_overrides_read" ON public."geo_zone_overrides" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "geography_import_runs_admin" ON public."geography_import_runs";
CREATE POLICY "geography_import_runs_admin" ON public."geography_import_runs" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "haberchat_dlq_admin_all" ON public."haberchat_webhook_dlq";
CREATE POLICY "haberchat_dlq_admin_all" ON public."haberchat_webhook_dlq" AS PERMISSIVE FOR ALL TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)))
  WITH CHECK (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "ingestion_items_read" ON public."ingestion_items";
CREATE POLICY "ingestion_items_read" ON public."ingestion_items" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "ingestion_runs_read" ON public."ingestion_runs";
CREATE POLICY "ingestion_runs_read" ON public."ingestion_runs" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "job_applications_admin_delete" ON public."job_applications";
CREATE POLICY "job_applications_admin_delete" ON public."job_applications" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "job_applications_admin_select" ON public."job_applications";
CREATE POLICY "job_applications_admin_select" ON public."job_applications" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "job_applications_admin_update" ON public."job_applications";
CREATE POLICY "job_applications_admin_update" ON public."job_applications" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_is_admin(auth.uid()))
  WITH CHECK (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "listing_change_events_read" ON public."listing_change_events";
CREATE POLICY "listing_change_events_read" ON public."listing_change_events" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "listing_change_review_read" ON public."listing_change_review";
CREATE POLICY "listing_change_review_read" ON public."listing_change_review" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "listing_field_provenance_read" ON public."listing_field_provenance";
CREATE POLICY "listing_field_provenance_read" ON public."listing_field_provenance" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "listing_mirror_settings_read" ON public."listing_mirror_settings";
CREATE POLICY "listing_mirror_settings_read" ON public."listing_mirror_settings" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "listing_sources_read" ON public."listing_sources";
CREATE POLICY "listing_sources_read" ON public."listing_sources" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "market_benchmarks_read" ON public."market_benchmarks";
CREATE POLICY "market_benchmarks_read" ON public."market_benchmarks" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "demand_supply_read" ON public."market_demand_supply_benchmarks";
CREATE POLICY "demand_supply_read" ON public."market_demand_supply_benchmarks" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "publish_ledger_read" ON public."market_listing_publish_ledger";
CREATE POLICY "publish_ledger_read" ON public."market_listing_publish_ledger" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "frozen_delete" ON public."market_listings";
CREATE POLICY "frozen_delete" ON public."market_listings" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING ((wassell_can_edit_jsonb(( SELECT auth.uid() AS uid), '8f06bc39-4bee-42e9-9fab-77023fb89ede'::uuid, id, created_by_user_id, (((jsonb_build_object('external_id', external_id, 'source', source, 'source_url', source_url, 'title', title, 'listing_type', listing_type, 'category', category, 'property_type', property_type, 'price', (price)::text, 'description', description, 'location', location, 'title_ar', title_ar, 'description_ar', description_ar, 'plot_area', (plot_area)::text, 'furnished', furnished, 'completion_status', completion_status, 'emirate', emirate, 'community', community, 'building', building, 'permit_number', permit_number, 'permit_key', permit_key, 'reference_number', reference_number, 'agency_name', agency_name, 'agent_whatsapp', agent_whatsapp, 'is_verified', (is_verified)::text, 'listed_at', (listed_at)::text, 'dupe_group_id', dupe_group_id, 'dupe_role', dupe_role, 'source_payload', (source_payload)::text, 'area_sqft', (area_sqft)::text, 'plot_area_sqft', (plot_area_sqft)::text, 'purpose', purpose, 'property_age', property_age, 'handover', handover, 'zone_name', zone_name, 'tour_url', tour_url, 'listed_by', listed_by, 'whatsapp_number', whatsapp_number, 'ded_license_number', ded_license_number, 'brn', brn, 'developer', developer) || jsonb_build_object('project_name', project_name, 'offer_type', offer_type, 'title_en', title_en, 'description_en', description_en, 'area', (area)::text, 'price_per_m2', (price_per_m2)::text, 'bedrooms', (bedrooms)::text, 'bathrooms', (bathrooms)::text, 'living_rooms', (living_rooms)::text, 'floors_count', (floors_count)::text, 'age', age, 'frontage', frontage, 'street_name', street_name, 'location_url', location_url, 'latitude', (latitude)::text, 'longitude', (longitude)::text, 'main_image_url', main_image_url, 'image_urls', (image_urls)::text, 'image_count', (image_count)::text, 'video_urls', (video_urls)::text, 'video_count', (video_count)::text, 'advertiser_name', advertiser_name, 'advertiser_phone', advertiser_phone, 'advertiser', advertiser, 'advertiser_rating', (advertiser_rating)::text, 'ad_license_number', ad_license_number, 'ad_license_url', ad_license_url, 'is_active', (is_active)::text, 'first_seen', (first_seen)::text, 'last_seen', (last_seen)::text, 'sold_at', (sold_at)::text, 'scraped_at', (scraped_at)::text, 'source_last_updated_at', (source_last_updated_at)::text, 'description_char_count', (description_char_count)::text, 'description_word_count', (description_word_count)::text, 'feature_count', (feature_count)::text, 'basic_info_completed_count', (basic_info_completed_count)::text, 'views_count', (views_count)::text, 'deed_number', deed_number, 'street_width', (street_width)::text)) || jsonb_build_object('quality_score', (quality_score)::text, 'quality_grade', quality_grade, 'quality_breakdown', (quality_breakdown)::text, 'scraped_extras', (scraped_extras)::text)) || COALESCE(custom_data, '{}'::jsonb))) AND wassell_user_has_action(( SELECT auth.uid() AS uid), '8f06bc39-4bee-42e9-9fab-77023fb89ede'::uuid, 'delete'::text)));
DROP POLICY IF EXISTS "frozen_insert" ON public."market_listings";
CREATE POLICY "frozen_insert" ON public."market_listings" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_user_has_action(( SELECT auth.uid() AS uid), '8f06bc39-4bee-42e9-9fab-77023fb89ede'::uuid, 'create'::text));
DROP POLICY IF EXISTS "frozen_update" ON public."market_listings";
CREATE POLICY "frozen_update" ON public."market_listings" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_can_edit_jsonb(( SELECT auth.uid() AS uid), '8f06bc39-4bee-42e9-9fab-77023fb89ede'::uuid, id, created_by_user_id, (((jsonb_build_object('external_id', external_id, 'source', source, 'source_url', source_url, 'title', title, 'listing_type', listing_type, 'category', category, 'property_type', property_type, 'price', (price)::text, 'description', description, 'location', location, 'title_ar', title_ar, 'description_ar', description_ar, 'plot_area', (plot_area)::text, 'furnished', furnished, 'completion_status', completion_status, 'emirate', emirate, 'community', community, 'building', building, 'permit_number', permit_number, 'permit_key', permit_key, 'reference_number', reference_number, 'agency_name', agency_name, 'agent_whatsapp', agent_whatsapp, 'is_verified', (is_verified)::text, 'listed_at', (listed_at)::text, 'dupe_group_id', dupe_group_id, 'dupe_role', dupe_role, 'source_payload', (source_payload)::text, 'area_sqft', (area_sqft)::text, 'plot_area_sqft', (plot_area_sqft)::text, 'purpose', purpose, 'property_age', property_age, 'handover', handover, 'zone_name', zone_name, 'tour_url', tour_url, 'listed_by', listed_by, 'whatsapp_number', whatsapp_number, 'ded_license_number', ded_license_number, 'brn', brn, 'developer', developer) || jsonb_build_object('project_name', project_name, 'offer_type', offer_type, 'title_en', title_en, 'description_en', description_en, 'area', (area)::text, 'price_per_m2', (price_per_m2)::text, 'bedrooms', (bedrooms)::text, 'bathrooms', (bathrooms)::text, 'living_rooms', (living_rooms)::text, 'floors_count', (floors_count)::text, 'age', age, 'frontage', frontage, 'street_name', street_name, 'location_url', location_url, 'latitude', (latitude)::text, 'longitude', (longitude)::text, 'main_image_url', main_image_url, 'image_urls', (image_urls)::text, 'image_count', (image_count)::text, 'video_urls', (video_urls)::text, 'video_count', (video_count)::text, 'advertiser_name', advertiser_name, 'advertiser_phone', advertiser_phone, 'advertiser', advertiser, 'advertiser_rating', (advertiser_rating)::text, 'ad_license_number', ad_license_number, 'ad_license_url', ad_license_url, 'is_active', (is_active)::text, 'first_seen', (first_seen)::text, 'last_seen', (last_seen)::text, 'sold_at', (sold_at)::text, 'scraped_at', (scraped_at)::text, 'source_last_updated_at', (source_last_updated_at)::text, 'description_char_count', (description_char_count)::text, 'description_word_count', (description_word_count)::text, 'feature_count', (feature_count)::text, 'basic_info_completed_count', (basic_info_completed_count)::text, 'views_count', (views_count)::text, 'deed_number', deed_number, 'street_width', (street_width)::text)) || jsonb_build_object('quality_score', (quality_score)::text, 'quality_grade', quality_grade, 'quality_breakdown', (quality_breakdown)::text, 'scraped_extras', (scraped_extras)::text)) || COALESCE(custom_data, '{}'::jsonb))))
  WITH CHECK (wassell_can_edit_jsonb(( SELECT auth.uid() AS uid), '8f06bc39-4bee-42e9-9fab-77023fb89ede'::uuid, id, created_by_user_id, (((jsonb_build_object('external_id', external_id, 'source', source, 'source_url', source_url, 'title', title, 'listing_type', listing_type, 'category', category, 'property_type', property_type, 'price', (price)::text, 'description', description, 'location', location, 'title_ar', title_ar, 'description_ar', description_ar, 'plot_area', (plot_area)::text, 'furnished', furnished, 'completion_status', completion_status, 'emirate', emirate, 'community', community, 'building', building, 'permit_number', permit_number, 'permit_key', permit_key, 'reference_number', reference_number, 'agency_name', agency_name, 'agent_whatsapp', agent_whatsapp, 'is_verified', (is_verified)::text, 'listed_at', (listed_at)::text, 'dupe_group_id', dupe_group_id, 'dupe_role', dupe_role, 'source_payload', (source_payload)::text, 'area_sqft', (area_sqft)::text, 'plot_area_sqft', (plot_area_sqft)::text, 'purpose', purpose, 'property_age', property_age, 'handover', handover, 'zone_name', zone_name, 'tour_url', tour_url, 'listed_by', listed_by, 'whatsapp_number', whatsapp_number, 'ded_license_number', ded_license_number, 'brn', brn, 'developer', developer) || jsonb_build_object('project_name', project_name, 'offer_type', offer_type, 'title_en', title_en, 'description_en', description_en, 'area', (area)::text, 'price_per_m2', (price_per_m2)::text, 'bedrooms', (bedrooms)::text, 'bathrooms', (bathrooms)::text, 'living_rooms', (living_rooms)::text, 'floors_count', (floors_count)::text, 'age', age, 'frontage', frontage, 'street_name', street_name, 'location_url', location_url, 'latitude', (latitude)::text, 'longitude', (longitude)::text, 'main_image_url', main_image_url, 'image_urls', (image_urls)::text, 'image_count', (image_count)::text, 'video_urls', (video_urls)::text, 'video_count', (video_count)::text, 'advertiser_name', advertiser_name, 'advertiser_phone', advertiser_phone, 'advertiser', advertiser, 'advertiser_rating', (advertiser_rating)::text, 'ad_license_number', ad_license_number, 'ad_license_url', ad_license_url, 'is_active', (is_active)::text, 'first_seen', (first_seen)::text, 'last_seen', (last_seen)::text, 'sold_at', (sold_at)::text, 'scraped_at', (scraped_at)::text, 'source_last_updated_at', (source_last_updated_at)::text, 'description_char_count', (description_char_count)::text, 'description_word_count', (description_word_count)::text, 'feature_count', (feature_count)::text, 'basic_info_completed_count', (basic_info_completed_count)::text, 'views_count', (views_count)::text, 'deed_number', deed_number, 'street_width', (street_width)::text)) || jsonb_build_object('quality_score', (quality_score)::text, 'quality_grade', quality_grade, 'quality_breakdown', (quality_breakdown)::text, 'scraped_extras', (scraped_extras)::text)) || COALESCE(custom_data, '{}'::jsonb))));
DROP POLICY IF EXISTS "frozen_view" ON public."market_listings";
CREATE POLICY "frozen_view" ON public."market_listings" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_can_view_jsonb(( SELECT auth.uid() AS uid), '8f06bc39-4bee-42e9-9fab-77023fb89ede'::uuid, id, created_by_user_id, (((jsonb_build_object('external_id', external_id, 'source', source, 'source_url', source_url, 'title', title, 'listing_type', listing_type, 'category', category, 'property_type', property_type, 'price', (price)::text, 'description', description, 'location', location, 'title_ar', title_ar, 'description_ar', description_ar, 'plot_area', (plot_area)::text, 'furnished', furnished, 'completion_status', completion_status, 'emirate', emirate, 'community', community, 'building', building, 'permit_number', permit_number, 'permit_key', permit_key, 'reference_number', reference_number, 'agency_name', agency_name, 'agent_whatsapp', agent_whatsapp, 'is_verified', (is_verified)::text, 'listed_at', (listed_at)::text, 'dupe_group_id', dupe_group_id, 'dupe_role', dupe_role, 'source_payload', (source_payload)::text, 'area_sqft', (area_sqft)::text, 'plot_area_sqft', (plot_area_sqft)::text, 'purpose', purpose, 'property_age', property_age, 'handover', handover, 'zone_name', zone_name, 'tour_url', tour_url, 'listed_by', listed_by, 'whatsapp_number', whatsapp_number, 'ded_license_number', ded_license_number, 'brn', brn, 'developer', developer) || jsonb_build_object('project_name', project_name, 'offer_type', offer_type, 'title_en', title_en, 'description_en', description_en, 'area', (area)::text, 'price_per_m2', (price_per_m2)::text, 'bedrooms', (bedrooms)::text, 'bathrooms', (bathrooms)::text, 'living_rooms', (living_rooms)::text, 'floors_count', (floors_count)::text, 'age', age, 'frontage', frontage, 'street_name', street_name, 'location_url', location_url, 'latitude', (latitude)::text, 'longitude', (longitude)::text, 'main_image_url', main_image_url, 'image_urls', (image_urls)::text, 'image_count', (image_count)::text, 'video_urls', (video_urls)::text, 'video_count', (video_count)::text, 'advertiser_name', advertiser_name, 'advertiser_phone', advertiser_phone, 'advertiser', advertiser, 'advertiser_rating', (advertiser_rating)::text, 'ad_license_number', ad_license_number, 'ad_license_url', ad_license_url, 'is_active', (is_active)::text, 'first_seen', (first_seen)::text, 'last_seen', (last_seen)::text, 'sold_at', (sold_at)::text, 'scraped_at', (scraped_at)::text, 'source_last_updated_at', (source_last_updated_at)::text, 'description_char_count', (description_char_count)::text, 'description_word_count', (description_word_count)::text, 'feature_count', (feature_count)::text, 'basic_info_completed_count', (basic_info_completed_count)::text, 'views_count', (views_count)::text, 'deed_number', deed_number, 'street_width', (street_width)::text)) || jsonb_build_object('quality_score', (quality_score)::text, 'quality_grade', quality_grade, 'quality_breakdown', (quality_breakdown)::text, 'scraped_extras', (scraped_extras)::text)) || COALESCE(custom_data, '{}'::jsonb))));
DROP POLICY IF EXISTS "market_listings_view_deny_none" ON public."market_listings";
CREATE POLICY "market_listings_view_deny_none" ON public."market_listings" AS RESTRICTIVE FOR SELECT TO "authenticated"
  USING ((( SELECT wassell_view_scope_class(( SELECT auth.uid() AS uid), '8f06bc39-4bee-42e9-9fab-77023fb89ede'::uuid) AS wassell_view_scope_class) <> 'none'::text));
DROP POLICY IF EXISTS "market_listings_view_fast" ON public."market_listings";
CREATE POLICY "market_listings_view_fast" ON public."market_listings" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING ((( SELECT wassell_view_scope_class(( SELECT auth.uid() AS uid), '8f06bc39-4bee-42e9-9fab-77023fb89ede'::uuid) AS wassell_view_scope_class) = 'all'::text));
DROP POLICY IF EXISTS "frozen_junction_view" ON public."market_listings__basic_info_missing_keys";
CREATE POLICY "frozen_junction_view" ON public."market_listings__basic_info_missing_keys" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING ((EXISTS ( SELECT 1
   FROM market_listings p
  WHERE (p.id = market_listings__basic_info_missing_keys.record_id))));
DROP POLICY IF EXISTS "frozen_junction_write" ON public."market_listings__basic_info_missing_keys";
CREATE POLICY "frozen_junction_write" ON public."market_listings__basic_info_missing_keys" AS PERMISSIVE FOR ALL TO "authenticated"
  USING ((EXISTS ( SELECT 1
   FROM market_listings p
  WHERE (p.id = market_listings__basic_info_missing_keys.record_id))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM market_listings p
  WHERE (p.id = market_listings__basic_info_missing_keys.record_id))));
DROP POLICY IF EXISTS "frozen_junction_view" ON public."market_listings__features";
CREATE POLICY "frozen_junction_view" ON public."market_listings__features" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING ((EXISTS ( SELECT 1
   FROM market_listings p
  WHERE (p.id = market_listings__features.record_id))));
DROP POLICY IF EXISTS "frozen_junction_write" ON public."market_listings__features";
CREATE POLICY "frozen_junction_write" ON public."market_listings__features" AS PERMISSIVE FOR ALL TO "authenticated"
  USING ((EXISTS ( SELECT 1
   FROM market_listings p
  WHERE (p.id = market_listings__features.record_id))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM market_listings p
  WHERE (p.id = market_listings__features.record_id))));
DROP POLICY IF EXISTS "marketing_notifications_delete" ON public."marketing_notifications";
CREATE POLICY "marketing_notifications_delete" ON public."marketing_notifications" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (((user_id = wassell_app_user_id(( SELECT auth.uid() AS uid))) OR wassell_is_admin(( SELECT auth.uid() AS uid))));
DROP POLICY IF EXISTS "marketing_notifications_insert" ON public."marketing_notifications";
CREATE POLICY "marketing_notifications_insert" ON public."marketing_notifications" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "marketing_notifications_select" ON public."marketing_notifications";
CREATE POLICY "marketing_notifications_select" ON public."marketing_notifications" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (((user_id = wassell_app_user_id(( SELECT auth.uid() AS uid))) OR wassell_is_admin(( SELECT auth.uid() AS uid))));
DROP POLICY IF EXISTS "marketing_notifications_update" ON public."marketing_notifications";
CREATE POLICY "marketing_notifications_update" ON public."marketing_notifications" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (((user_id = wassell_app_user_id(( SELECT auth.uid() AS uid))) OR wassell_is_admin(( SELECT auth.uid() AS uid))))
  WITH CHECK (((user_id = wassell_app_user_id(( SELECT auth.uid() AS uid))) OR wassell_is_admin(( SELECT auth.uid() AS uid))));
DROP POLICY IF EXISTS "frozen_delete" ON public."marketing_operations";
CREATE POLICY "frozen_delete" ON public."marketing_operations" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING ((wassell_can_edit_jsonb(( SELECT auth.uid() AS uid), '1fa8c801-8886-4403-96b0-0ea1fb143612'::uuid, id, created_by_user_id, jsonb_build_object('status', status, 'reels_count', (reels_count)::text, 'reels_type', reels_type, 'reels_platform', reels_platform, 'posts_count', (posts_count)::text, 'posts_type', posts_type, 'research_error', research_error, 'project', project, 'not_found', not_found, 'confidence', confidence, 'research_notes', research_notes)) AND wassell_user_has_action(( SELECT auth.uid() AS uid), '1fa8c801-8886-4403-96b0-0ea1fb143612'::uuid, 'delete'::text)));
DROP POLICY IF EXISTS "frozen_insert" ON public."marketing_operations";
CREATE POLICY "frozen_insert" ON public."marketing_operations" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_user_has_action(( SELECT auth.uid() AS uid), '1fa8c801-8886-4403-96b0-0ea1fb143612'::uuid, 'create'::text));
DROP POLICY IF EXISTS "frozen_update" ON public."marketing_operations";
CREATE POLICY "frozen_update" ON public."marketing_operations" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_can_edit_jsonb(( SELECT auth.uid() AS uid), '1fa8c801-8886-4403-96b0-0ea1fb143612'::uuid, id, created_by_user_id, jsonb_build_object('status', status, 'reels_count', (reels_count)::text, 'reels_type', reels_type, 'reels_platform', reels_platform, 'posts_count', (posts_count)::text, 'posts_type', posts_type, 'research_error', research_error, 'project', project, 'not_found', not_found, 'confidence', confidence, 'research_notes', research_notes)))
  WITH CHECK (wassell_can_edit_jsonb(( SELECT auth.uid() AS uid), '1fa8c801-8886-4403-96b0-0ea1fb143612'::uuid, id, created_by_user_id, jsonb_build_object('status', status, 'reels_count', (reels_count)::text, 'reels_type', reels_type, 'reels_platform', reels_platform, 'posts_count', (posts_count)::text, 'posts_type', posts_type, 'research_error', research_error, 'project', project, 'not_found', not_found, 'confidence', confidence, 'research_notes', research_notes)));
DROP POLICY IF EXISTS "frozen_view" ON public."marketing_operations";
CREATE POLICY "frozen_view" ON public."marketing_operations" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_can_view_jsonb(( SELECT auth.uid() AS uid), '1fa8c801-8886-4403-96b0-0ea1fb143612'::uuid, id, created_by_user_id, jsonb_build_object('status', status, 'reels_count', (reels_count)::text, 'reels_type', reels_type, 'reels_platform', reels_platform, 'posts_count', (posts_count)::text, 'posts_type', posts_type, 'research_error', research_error, 'project', project, 'not_found', not_found, 'confidence', confidence, 'research_notes', research_notes)));
DROP POLICY IF EXISTS "frozen_junction_delete" ON public."marketing_operations__facts";
CREATE POLICY "frozen_junction_delete" ON public."marketing_operations__facts" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING ((EXISTS ( SELECT 1
   FROM marketing_operations p
  WHERE (p.id = marketing_operations__facts.record_id))));
DROP POLICY IF EXISTS "frozen_junction_insert" ON public."marketing_operations__facts";
CREATE POLICY "frozen_junction_insert" ON public."marketing_operations__facts" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK ((EXISTS ( SELECT 1
   FROM marketing_operations p
  WHERE (p.id = marketing_operations__facts.record_id))));
DROP POLICY IF EXISTS "frozen_junction_update" ON public."marketing_operations__facts";
CREATE POLICY "frozen_junction_update" ON public."marketing_operations__facts" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING ((EXISTS ( SELECT 1
   FROM marketing_operations p
  WHERE (p.id = marketing_operations__facts.record_id))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM marketing_operations p
  WHERE (p.id = marketing_operations__facts.record_id))));
DROP POLICY IF EXISTS "frozen_junction_view" ON public."marketing_operations__facts";
CREATE POLICY "frozen_junction_view" ON public."marketing_operations__facts" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING ((EXISTS ( SELECT 1
   FROM marketing_operations p
  WHERE (p.id = marketing_operations__facts.record_id))));
DROP POLICY IF EXISTS "frozen_junction_delete" ON public."marketing_operations__sources";
CREATE POLICY "frozen_junction_delete" ON public."marketing_operations__sources" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING ((EXISTS ( SELECT 1
   FROM marketing_operations p
  WHERE (p.id = marketing_operations__sources.record_id))));
DROP POLICY IF EXISTS "frozen_junction_insert" ON public."marketing_operations__sources";
CREATE POLICY "frozen_junction_insert" ON public."marketing_operations__sources" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK ((EXISTS ( SELECT 1
   FROM marketing_operations p
  WHERE (p.id = marketing_operations__sources.record_id))));
DROP POLICY IF EXISTS "frozen_junction_update" ON public."marketing_operations__sources";
CREATE POLICY "frozen_junction_update" ON public."marketing_operations__sources" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING ((EXISTS ( SELECT 1
   FROM marketing_operations p
  WHERE (p.id = marketing_operations__sources.record_id))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM marketing_operations p
  WHERE (p.id = marketing_operations__sources.record_id))));
DROP POLICY IF EXISTS "frozen_junction_view" ON public."marketing_operations__sources";
CREATE POLICY "frozen_junction_view" ON public."marketing_operations__sources" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING ((EXISTS ( SELECT 1
   FROM marketing_operations p
  WHERE (p.id = marketing_operations__sources.record_id))));
DROP POLICY IF EXISTS "media_assets_owner_select" ON public."media_assets";
CREATE POLICY "media_assets_owner_select" ON public."media_assets" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING ((created_by_user_id = auth.uid()));
DROP POLICY IF EXISTS "metric_definitions_read" ON public."metric_definitions";
CREATE POLICY "metric_definitions_read" ON public."metric_definitions" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "metric_definitions_write" ON public."metric_definitions";
CREATE POLICY "metric_definitions_write" ON public."metric_definitions" AS PERMISSIVE FOR ALL TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)))
  WITH CHECK (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "migration_prompts_delete" ON public."migration_prompts";
CREATE POLICY "migration_prompts_delete" ON public."migration_prompts" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING ((created_by_user_id = auth.uid()));
DROP POLICY IF EXISTS "migration_prompts_insert" ON public."migration_prompts";
CREATE POLICY "migration_prompts_insert" ON public."migration_prompts" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK ((created_by_user_id = auth.uid()));
DROP POLICY IF EXISTS "migration_prompts_select" ON public."migration_prompts";
CREATE POLICY "migration_prompts_select" ON public."migration_prompts" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "migration_prompts_update" ON public."migration_prompts";
CREATE POLICY "migration_prompts_update" ON public."migration_prompts" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING ((created_by_user_id = auth.uid()))
  WITH CHECK ((created_by_user_id = auth.uid()));
DROP POLICY IF EXISTS "mirror_outbox_read" ON public."mirror_outbox";
CREATE POLICY "mirror_outbox_read" ON public."mirror_outbox" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "mkt_account_metrics_read" ON public."mkt_account_metrics";
CREATE POLICY "mkt_account_metrics_read" ON public."mkt_account_metrics" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mkt_activity_goals_delete" ON public."mkt_activity_goals";
CREATE POLICY "mkt_activity_goals_delete" ON public."mkt_activity_goals" AS PERMISSIVE FOR DELETE TO public
  USING (wassell_mkt_can('manage_goals'::text));
DROP POLICY IF EXISTS "mkt_activity_goals_insert" ON public."mkt_activity_goals";
CREATE POLICY "mkt_activity_goals_insert" ON public."mkt_activity_goals" AS PERMISSIVE FOR INSERT TO public
  WITH CHECK (wassell_mkt_can('manage_goals'::text));
DROP POLICY IF EXISTS "mkt_activity_goals_select" ON public."mkt_activity_goals";
CREATE POLICY "mkt_activity_goals_select" ON public."mkt_activity_goals" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mkt_can('read_plan'::text));
DROP POLICY IF EXISTS "mkt_activity_goals_update" ON public."mkt_activity_goals";
CREATE POLICY "mkt_activity_goals_update" ON public."mkt_activity_goals" AS PERMISSIVE FOR UPDATE TO public
  USING (wassell_mkt_can('manage_goals'::text));
DROP POLICY IF EXISTS "mkt_actor_configs_read" ON public."mkt_actor_configs";
CREATE POLICY "mkt_actor_configs_read" ON public."mkt_actor_configs" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mkt_ad_attributions_read" ON public."mkt_ad_attributions";
CREATE POLICY "mkt_ad_attributions_read" ON public."mkt_ad_attributions" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mkt_ad_campaigns_read" ON public."mkt_ad_campaigns";
CREATE POLICY "mkt_ad_campaigns_read" ON public."mkt_ad_campaigns" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mkt_ad_groups_select" ON public."mkt_ad_groups";
CREATE POLICY "mkt_ad_groups_select" ON public."mkt_ad_groups" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mkt_can('read_plan'::text));
DROP POLICY IF EXISTS "mkt_ad_groups_write" ON public."mkt_ad_groups";
CREATE POLICY "mkt_ad_groups_write" ON public."mkt_ad_groups" AS PERMISSIVE FOR ALL TO public
  USING (wassell_mkt_can('manage_paid_structure'::text))
  WITH CHECK (wassell_mkt_can('manage_paid_structure'::text));
DROP POLICY IF EXISTS "mkt_ad_history_read" ON public."mkt_ad_history";
CREATE POLICY "mkt_ad_history_read" ON public."mkt_ad_history" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mkt_ads_select" ON public."mkt_ads";
CREATE POLICY "mkt_ads_select" ON public."mkt_ads" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mkt_can('read_plan'::text));
DROP POLICY IF EXISTS "mkt_ads_write" ON public."mkt_ads";
CREATE POLICY "mkt_ads_write" ON public."mkt_ads" AS PERMISSIVE FOR ALL TO public
  USING (wassell_mkt_can('manage_paid_structure'::text))
  WITH CHECK (wassell_mkt_can('manage_paid_structure'::text));
DROP POLICY IF EXISTS "mkt_advertiser_audit_read" ON public."mkt_advertiser_audit";
CREATE POLICY "mkt_advertiser_audit_read" ON public."mkt_advertiser_audit" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mkt_approvals_del" ON public."mkt_approvals";
CREATE POLICY "mkt_approvals_del" ON public."mkt_approvals" AS PERMISSIVE FOR DELETE TO public
  USING (wassell_mkt_can('comment'::text));
DROP POLICY IF EXISTS "mkt_approvals_ins" ON public."mkt_approvals";
CREATE POLICY "mkt_approvals_ins" ON public."mkt_approvals" AS PERMISSIVE FOR INSERT TO public
  WITH CHECK (wassell_mkt_can('comment'::text));
DROP POLICY IF EXISTS "mkt_approvals_read" ON public."mkt_approvals";
CREATE POLICY "mkt_approvals_read" ON public."mkt_approvals" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mkt_can('read'::text));
DROP POLICY IF EXISTS "mkt_approvals_upd" ON public."mkt_approvals";
CREATE POLICY "mkt_approvals_upd" ON public."mkt_approvals" AS PERMISSIVE FOR UPDATE TO public
  USING (wassell_mkt_can('comment'::text))
  WITH CHECK (wassell_mkt_can('comment'::text));
DROP POLICY IF EXISTS "mkt_artifact_types_read" ON public."mkt_artifact_types";
CREATE POLICY "mkt_artifact_types_read" ON public."mkt_artifact_types" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_mkt_can('read'::text));
DROP POLICY IF EXISTS "mkt_artifact_types_write" ON public."mkt_artifact_types";
CREATE POLICY "mkt_artifact_types_write" ON public."mkt_artifact_types" AS PERMISSIVE FOR ALL TO "authenticated"
  USING (wassell_mkt_can('write_content'::text))
  WITH CHECK (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_asset_links_del" ON public."mkt_asset_links";
CREATE POLICY "mkt_asset_links_del" ON public."mkt_asset_links" AS PERMISSIVE FOR DELETE TO public
  USING (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_asset_links_ins" ON public."mkt_asset_links";
CREATE POLICY "mkt_asset_links_ins" ON public."mkt_asset_links" AS PERMISSIVE FOR INSERT TO public
  WITH CHECK (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_asset_links_read" ON public."mkt_asset_links";
CREATE POLICY "mkt_asset_links_read" ON public."mkt_asset_links" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mkt_can('read'::text));
DROP POLICY IF EXISTS "mkt_asset_links_upd" ON public."mkt_asset_links";
CREATE POLICY "mkt_asset_links_upd" ON public."mkt_asset_links" AS PERMISSIVE FOR UPDATE TO public
  USING (wassell_mkt_can('write_content'::text))
  WITH CHECK (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_assets_owner_select" ON public."mkt_assets";
CREATE POLICY "mkt_assets_owner_select" ON public."mkt_assets" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (((created_by_user_id = ( SELECT auth.uid() AS uid)) OR wassell_is_admin(( SELECT auth.uid() AS uid))));
DROP POLICY IF EXISTS "mkt_campaign_corr_read" ON public."mkt_campaign_corrections";
CREATE POLICY "mkt_campaign_corr_read" ON public."mkt_campaign_corrections" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mkt_campaign_events_read" ON public."mkt_campaign_events";
CREATE POLICY "mkt_campaign_events_read" ON public."mkt_campaign_events" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mkt_campaign_members_read" ON public."mkt_campaign_members";
CREATE POLICY "mkt_campaign_members_read" ON public."mkt_campaign_members" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mkt_csh_ins" ON public."mkt_campaign_status_history";
CREATE POLICY "mkt_csh_ins" ON public."mkt_campaign_status_history" AS PERMISSIVE FOR INSERT TO public
  WITH CHECK (wassell_mkt_can('write_campaign'::text));
DROP POLICY IF EXISTS "mkt_csh_read" ON public."mkt_campaign_status_history";
CREATE POLICY "mkt_csh_read" ON public."mkt_campaign_status_history" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mkt_can('read'::text));
DROP POLICY IF EXISTS "mkt_campaign_summaries_read" ON public."mkt_campaign_summaries";
CREATE POLICY "mkt_campaign_summaries_read" ON public."mkt_campaign_summaries" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mkt_campaigns_read" ON public."mkt_campaigns";
CREATE POLICY "mkt_campaigns_read" ON public."mkt_campaigns" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mkt_capacity_allocations_select" ON public."mkt_capacity_allocations";
CREATE POLICY "mkt_capacity_allocations_select" ON public."mkt_capacity_allocations" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mkt_can('read_plan'::text));
DROP POLICY IF EXISTS "mkt_capacity_allocations_write" ON public."mkt_capacity_allocations";
CREATE POLICY "mkt_capacity_allocations_write" ON public."mkt_capacity_allocations" AS PERMISSIVE FOR ALL TO public
  USING (wassell_mkt_can('manage_capacity'::text))
  WITH CHECK (wassell_mkt_can('manage_capacity'::text));
DROP POLICY IF EXISTS "mkt_carousel_slides_del" ON public."mkt_carousel_slides";
CREATE POLICY "mkt_carousel_slides_del" ON public."mkt_carousel_slides" AS PERMISSIVE FOR DELETE TO public
  USING (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_carousel_slides_ins" ON public."mkt_carousel_slides";
CREATE POLICY "mkt_carousel_slides_ins" ON public."mkt_carousel_slides" AS PERMISSIVE FOR INSERT TO public
  WITH CHECK (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_carousel_slides_read" ON public."mkt_carousel_slides";
CREATE POLICY "mkt_carousel_slides_read" ON public."mkt_carousel_slides" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mkt_can('read'::text));
DROP POLICY IF EXISTS "mkt_carousel_slides_upd" ON public."mkt_carousel_slides";
CREATE POLICY "mkt_carousel_slides_upd" ON public."mkt_carousel_slides" AS PERMISSIVE FOR UPDATE TO public
  USING (wassell_mkt_can('write_content'::text))
  WITH CHECK (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_channel_plans_select" ON public."mkt_channel_plans";
CREATE POLICY "mkt_channel_plans_select" ON public."mkt_channel_plans" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mkt_can('read_plan'::text));
DROP POLICY IF EXISTS "mkt_channel_plans_write" ON public."mkt_channel_plans";
CREATE POLICY "mkt_channel_plans_write" ON public."mkt_channel_plans" AS PERMISSIVE FOR ALL TO public
  USING (wassell_mkt_can('manage_capacity'::text))
  WITH CHECK (wassell_mkt_can('manage_capacity'::text));
DROP POLICY IF EXISTS "mkt_collection_jobs_read" ON public."mkt_collection_jobs";
CREATE POLICY "mkt_collection_jobs_read" ON public."mkt_collection_jobs" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mkt_content_attributions_read" ON public."mkt_content_attributions";
CREATE POLICY "mkt_content_attributions_read" ON public."mkt_content_attributions" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mkt_content_deliverables_del" ON public."mkt_content_deliverables";
CREATE POLICY "mkt_content_deliverables_del" ON public."mkt_content_deliverables" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_content_deliverables_ins" ON public."mkt_content_deliverables";
CREATE POLICY "mkt_content_deliverables_ins" ON public."mkt_content_deliverables" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_content_deliverables_read" ON public."mkt_content_deliverables";
CREATE POLICY "mkt_content_deliverables_read" ON public."mkt_content_deliverables" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_mkt_can('read'::text));
DROP POLICY IF EXISTS "mkt_content_deliverables_upd" ON public."mkt_content_deliverables";
CREATE POLICY "mkt_content_deliverables_upd" ON public."mkt_content_deliverables" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_content_enrichment_read" ON public."mkt_content_enrichment";
CREATE POLICY "mkt_content_enrichment_read" ON public."mkt_content_enrichment" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mkt_content_item_pillars_select" ON public."mkt_content_item_pillars";
CREATE POLICY "mkt_content_item_pillars_select" ON public."mkt_content_item_pillars" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mkt_can('read'::text));
DROP POLICY IF EXISTS "mkt_content_item_pillars_write" ON public."mkt_content_item_pillars";
CREATE POLICY "mkt_content_item_pillars_write" ON public."mkt_content_item_pillars" AS PERMISSIVE FOR ALL TO public
  USING (wassell_mkt_can('write_content'::text))
  WITH CHECK (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_content_items_del" ON public."mkt_content_items";
CREATE POLICY "mkt_content_items_del" ON public."mkt_content_items" AS PERMISSIVE FOR DELETE TO public
  USING (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_content_items_ins" ON public."mkt_content_items";
CREATE POLICY "mkt_content_items_ins" ON public."mkt_content_items" AS PERMISSIVE FOR INSERT TO public
  WITH CHECK (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_content_items_read" ON public."mkt_content_items";
CREATE POLICY "mkt_content_items_read" ON public."mkt_content_items" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mkt_can('read'::text));
DROP POLICY IF EXISTS "mkt_content_items_upd" ON public."mkt_content_items";
CREATE POLICY "mkt_content_items_upd" ON public."mkt_content_items" AS PERMISSIVE FOR UPDATE TO public
  USING (wassell_mkt_can('write_content'::text))
  WITH CHECK (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_content_media_read" ON public."mkt_content_media";
CREATE POLICY "mkt_content_media_read" ON public."mkt_content_media" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mkt_content_pillars_select" ON public."mkt_content_pillars";
CREATE POLICY "mkt_content_pillars_select" ON public."mkt_content_pillars" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mkt_can('read'::text));
DROP POLICY IF EXISTS "mkt_content_pillars_write" ON public."mkt_content_pillars";
CREATE POLICY "mkt_content_pillars_write" ON public."mkt_content_pillars" AS PERMISSIVE FOR ALL TO public
  USING (wassell_mkt_can('write_plan'::text))
  WITH CHECK (wassell_mkt_can('write_plan'::text));
DROP POLICY IF EXISTS "mkt_content_platforms_del" ON public."mkt_content_platforms";
CREATE POLICY "mkt_content_platforms_del" ON public."mkt_content_platforms" AS PERMISSIVE FOR DELETE TO public
  USING (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_content_platforms_ins" ON public."mkt_content_platforms";
CREATE POLICY "mkt_content_platforms_ins" ON public."mkt_content_platforms" AS PERMISSIVE FOR INSERT TO public
  WITH CHECK (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_content_platforms_read" ON public."mkt_content_platforms";
CREATE POLICY "mkt_content_platforms_read" ON public."mkt_content_platforms" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mkt_can('read'::text));
DROP POLICY IF EXISTS "mkt_content_platforms_upd" ON public."mkt_content_platforms";
CREATE POLICY "mkt_content_platforms_upd" ON public."mkt_content_platforms" AS PERMISSIVE FOR UPDATE TO public
  USING (wassell_mkt_can('write_content'::text))
  WITH CHECK (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_content_posts_read" ON public."mkt_content_posts";
CREATE POLICY "mkt_content_posts_read" ON public."mkt_content_posts" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mkt_content_results_del" ON public."mkt_content_results";
CREATE POLICY "mkt_content_results_del" ON public."mkt_content_results" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_content_results_ins" ON public."mkt_content_results";
CREATE POLICY "mkt_content_results_ins" ON public."mkt_content_results" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_content_results_read" ON public."mkt_content_results";
CREATE POLICY "mkt_content_results_read" ON public."mkt_content_results" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_mkt_can('read'::text));
DROP POLICY IF EXISTS "mkt_content_results_upd" ON public."mkt_content_results";
CREATE POLICY "mkt_content_results_upd" ON public."mkt_content_results" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_content_roles_del" ON public."mkt_content_roles";
CREATE POLICY "mkt_content_roles_del" ON public."mkt_content_roles" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_content_roles_ins" ON public."mkt_content_roles";
CREATE POLICY "mkt_content_roles_ins" ON public."mkt_content_roles" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_content_roles_read" ON public."mkt_content_roles";
CREATE POLICY "mkt_content_roles_read" ON public."mkt_content_roles" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_mkt_can('read'::text));
DROP POLICY IF EXISTS "mkt_content_roles_upd" ON public."mkt_content_roles";
CREATE POLICY "mkt_content_roles_upd" ON public."mkt_content_roles" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_csv_del" ON public."mkt_content_saved_views";
CREATE POLICY "mkt_csv_del" ON public."mkt_content_saved_views" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING ((owner_user_id = wassell_app_user_id(auth.uid())));
DROP POLICY IF EXISTS "mkt_csv_ins" ON public."mkt_content_saved_views";
CREATE POLICY "mkt_csv_ins" ON public."mkt_content_saved_views" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK ((wassell_mkt_can('read'::text, auth.uid()) AND (owner_user_id = wassell_app_user_id(auth.uid()))));
DROP POLICY IF EXISTS "mkt_csv_read" ON public."mkt_content_saved_views";
CREATE POLICY "mkt_csv_read" ON public."mkt_content_saved_views" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING ((wassell_mkt_can('read'::text, auth.uid()) AND (is_shared OR (owner_user_id = wassell_app_user_id(auth.uid())))));
DROP POLICY IF EXISTS "mkt_csv_upd" ON public."mkt_content_saved_views";
CREATE POLICY "mkt_csv_upd" ON public."mkt_content_saved_views" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING ((owner_user_id = wassell_app_user_id(auth.uid())))
  WITH CHECK ((owner_user_id = wassell_app_user_id(auth.uid())));
DROP POLICY IF EXISTS "mkt_content_status_history_del" ON public."mkt_content_status_history";
CREATE POLICY "mkt_content_status_history_del" ON public."mkt_content_status_history" AS PERMISSIVE FOR DELETE TO public
  USING (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_content_status_history_ins" ON public."mkt_content_status_history";
CREATE POLICY "mkt_content_status_history_ins" ON public."mkt_content_status_history" AS PERMISSIVE FOR INSERT TO public
  WITH CHECK (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_content_status_history_read" ON public."mkt_content_status_history";
CREATE POLICY "mkt_content_status_history_read" ON public."mkt_content_status_history" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mkt_can('read'::text));
DROP POLICY IF EXISTS "mkt_content_status_history_upd" ON public."mkt_content_status_history";
CREATE POLICY "mkt_content_status_history_upd" ON public."mkt_content_status_history" AS PERMISSIVE FOR UPDATE TO public
  USING (wassell_mkt_can('write_content'::text))
  WITH CHECK (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_content_tasks_del" ON public."mkt_content_tasks";
CREATE POLICY "mkt_content_tasks_del" ON public."mkt_content_tasks" AS PERMISSIVE FOR DELETE TO public
  USING (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_content_tasks_ins" ON public."mkt_content_tasks";
CREATE POLICY "mkt_content_tasks_ins" ON public."mkt_content_tasks" AS PERMISSIVE FOR INSERT TO public
  WITH CHECK (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_content_tasks_read" ON public."mkt_content_tasks";
CREATE POLICY "mkt_content_tasks_read" ON public."mkt_content_tasks" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mkt_can('read'::text));
DROP POLICY IF EXISTS "mkt_content_tasks_upd" ON public."mkt_content_tasks";
CREATE POLICY "mkt_content_tasks_upd" ON public."mkt_content_tasks" AS PERMISSIVE FOR UPDATE TO public
  USING (wassell_mkt_can('write_content'::text))
  WITH CHECK (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_content_usage_select" ON public."mkt_content_usage";
CREATE POLICY "mkt_content_usage_select" ON public."mkt_content_usage" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mkt_can('read'::text));
DROP POLICY IF EXISTS "mkt_content_usage_write" ON public."mkt_content_usage";
CREATE POLICY "mkt_content_usage_write" ON public."mkt_content_usage" AS PERMISSIVE FOR ALL TO public
  USING (wassell_mkt_can('write_content'::text))
  WITH CHECK (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_content_versions_del" ON public."mkt_content_versions";
CREATE POLICY "mkt_content_versions_del" ON public."mkt_content_versions" AS PERMISSIVE FOR DELETE TO public
  USING (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_content_versions_ins" ON public."mkt_content_versions";
CREATE POLICY "mkt_content_versions_ins" ON public."mkt_content_versions" AS PERMISSIVE FOR INSERT TO public
  WITH CHECK (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_content_versions_read" ON public."mkt_content_versions";
CREATE POLICY "mkt_content_versions_read" ON public."mkt_content_versions" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mkt_can('read'::text));
DROP POLICY IF EXISTS "mkt_content_versions_upd" ON public."mkt_content_versions";
CREATE POLICY "mkt_content_versions_upd" ON public."mkt_content_versions" AS PERMISSIVE FOR UPDATE TO public
  USING (wassell_mkt_can('write_content'::text))
  WITH CHECK (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_diagnostics_read" ON public."mkt_diagnostics";
CREATE POLICY "mkt_diagnostics_read" ON public."mkt_diagnostics" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mkt_discovery_evidence_read" ON public."mkt_discovery_evidence";
CREATE POLICY "mkt_discovery_evidence_read" ON public."mkt_discovery_evidence" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mkt_discovery_queries_read" ON public."mkt_discovery_queries";
CREATE POLICY "mkt_discovery_queries_read" ON public."mkt_discovery_queries" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mkt_discovery_runs_read" ON public."mkt_discovery_runs";
CREATE POLICY "mkt_discovery_runs_read" ON public."mkt_discovery_runs" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mkt_gm_insert" ON public."mkt_goal_measurements";
CREATE POLICY "mkt_gm_insert" ON public."mkt_goal_measurements" AS PERMISSIVE FOR INSERT TO public
  WITH CHECK (wassell_mkt_can('manage_goals'::text));
DROP POLICY IF EXISTS "mkt_gm_select" ON public."mkt_goal_measurements";
CREATE POLICY "mkt_gm_select" ON public."mkt_goal_measurements" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mkt_can('read_plan'::text));
DROP POLICY IF EXISTS "mkt_goal_target_periods_delete" ON public."mkt_goal_target_periods";
CREATE POLICY "mkt_goal_target_periods_delete" ON public."mkt_goal_target_periods" AS PERMISSIVE FOR DELETE TO public
  USING (wassell_mkt_can('manage_goals'::text));
DROP POLICY IF EXISTS "mkt_goal_target_periods_insert" ON public."mkt_goal_target_periods";
CREATE POLICY "mkt_goal_target_periods_insert" ON public."mkt_goal_target_periods" AS PERMISSIVE FOR INSERT TO public
  WITH CHECK (wassell_mkt_can('manage_goals'::text));
DROP POLICY IF EXISTS "mkt_goal_target_periods_select" ON public."mkt_goal_target_periods";
CREATE POLICY "mkt_goal_target_periods_select" ON public."mkt_goal_target_periods" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mkt_can('read_plan'::text));
DROP POLICY IF EXISTS "mkt_goal_target_periods_update" ON public."mkt_goal_target_periods";
CREATE POLICY "mkt_goal_target_periods_update" ON public."mkt_goal_target_periods" AS PERMISSIVE FOR UPDATE TO public
  USING (wassell_mkt_can('manage_goals'::text));
DROP POLICY IF EXISTS "mkt_goals_delete" ON public."mkt_goals";
CREATE POLICY "mkt_goals_delete" ON public."mkt_goals" AS PERMISSIVE FOR DELETE TO public
  USING (wassell_mkt_can('manage_goals'::text));
DROP POLICY IF EXISTS "mkt_goals_insert" ON public."mkt_goals";
CREATE POLICY "mkt_goals_insert" ON public."mkt_goals" AS PERMISSIVE FOR INSERT TO public
  WITH CHECK (wassell_mkt_can('manage_goals'::text));
DROP POLICY IF EXISTS "mkt_goals_select" ON public."mkt_goals";
CREATE POLICY "mkt_goals_select" ON public."mkt_goals" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mkt_can('read_plan'::text));
DROP POLICY IF EXISTS "mkt_goals_update" ON public."mkt_goals";
CREATE POLICY "mkt_goals_update" ON public."mkt_goals" AS PERMISSIVE FOR UPDATE TO public
  USING (wassell_mkt_can('manage_goals'::text));
DROP POLICY IF EXISTS "mkt_identity_candidates_read" ON public."mkt_identity_candidates";
CREATE POLICY "mkt_identity_candidates_read" ON public."mkt_identity_candidates" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mkt_ingestion_runs_read" ON public."mkt_ingestion_runs";
CREATE POLICY "mkt_ingestion_runs_read" ON public."mkt_ingestion_runs" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mkt_initiative_projects_delete" ON public."mkt_initiative_projects";
CREATE POLICY "mkt_initiative_projects_delete" ON public."mkt_initiative_projects" AS PERMISSIVE FOR DELETE TO public
  USING (wassell_mkt_can('manage_initiatives'::text));
DROP POLICY IF EXISTS "mkt_initiative_projects_insert" ON public."mkt_initiative_projects";
CREATE POLICY "mkt_initiative_projects_insert" ON public."mkt_initiative_projects" AS PERMISSIVE FOR INSERT TO public
  WITH CHECK (wassell_mkt_can('manage_initiatives'::text));
DROP POLICY IF EXISTS "mkt_initiative_projects_select" ON public."mkt_initiative_projects";
CREATE POLICY "mkt_initiative_projects_select" ON public."mkt_initiative_projects" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mkt_can('read_plan'::text));
DROP POLICY IF EXISTS "mkt_initiative_projects_update" ON public."mkt_initiative_projects";
CREATE POLICY "mkt_initiative_projects_update" ON public."mkt_initiative_projects" AS PERMISSIVE FOR UPDATE TO public
  USING (wassell_mkt_can('manage_initiatives'::text));
DROP POLICY IF EXISTS "mkt_initiatives_delete" ON public."mkt_initiatives";
CREATE POLICY "mkt_initiatives_delete" ON public."mkt_initiatives" AS PERMISSIVE FOR DELETE TO public
  USING (wassell_mkt_can('manage_initiatives'::text));
DROP POLICY IF EXISTS "mkt_initiatives_insert" ON public."mkt_initiatives";
CREATE POLICY "mkt_initiatives_insert" ON public."mkt_initiatives" AS PERMISSIVE FOR INSERT TO public
  WITH CHECK (wassell_mkt_can('manage_initiatives'::text));
DROP POLICY IF EXISTS "mkt_initiatives_select" ON public."mkt_initiatives";
CREATE POLICY "mkt_initiatives_select" ON public."mkt_initiatives" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mkt_can('read_plan'::text));
DROP POLICY IF EXISTS "mkt_initiatives_update" ON public."mkt_initiatives";
CREATE POLICY "mkt_initiatives_update" ON public."mkt_initiatives" AS PERMISSIVE FOR UPDATE TO public
  USING (wassell_mkt_can('manage_initiatives'::text));
DROP POLICY IF EXISTS "mkt_insights_read" ON public."mkt_insights";
CREATE POLICY "mkt_insights_read" ON public."mkt_insights" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mkt_intelligence_actions_del" ON public."mkt_intelligence_actions";
CREATE POLICY "mkt_intelligence_actions_del" ON public."mkt_intelligence_actions" AS PERMISSIVE FOR DELETE TO public
  USING (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_intelligence_actions_ins" ON public."mkt_intelligence_actions";
CREATE POLICY "mkt_intelligence_actions_ins" ON public."mkt_intelligence_actions" AS PERMISSIVE FOR INSERT TO public
  WITH CHECK (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_intelligence_actions_read" ON public."mkt_intelligence_actions";
CREATE POLICY "mkt_intelligence_actions_read" ON public."mkt_intelligence_actions" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mkt_can('read'::text));
DROP POLICY IF EXISTS "mkt_intelligence_actions_upd" ON public."mkt_intelligence_actions";
CREATE POLICY "mkt_intelligence_actions_upd" ON public."mkt_intelligence_actions" AS PERMISSIVE FOR UPDATE TO public
  USING (wassell_mkt_can('write_content'::text))
  WITH CHECK (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_internal_campaign_members_del" ON public."mkt_internal_campaign_members";
CREATE POLICY "mkt_internal_campaign_members_del" ON public."mkt_internal_campaign_members" AS PERMISSIVE FOR DELETE TO public
  USING (wassell_mkt_can('write_campaign'::text));
DROP POLICY IF EXISTS "mkt_internal_campaign_members_ins" ON public."mkt_internal_campaign_members";
CREATE POLICY "mkt_internal_campaign_members_ins" ON public."mkt_internal_campaign_members" AS PERMISSIVE FOR INSERT TO public
  WITH CHECK (wassell_mkt_can('write_campaign'::text));
DROP POLICY IF EXISTS "mkt_internal_campaign_members_read" ON public."mkt_internal_campaign_members";
CREATE POLICY "mkt_internal_campaign_members_read" ON public."mkt_internal_campaign_members" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mkt_can('read'::text));
DROP POLICY IF EXISTS "mkt_internal_campaign_members_upd" ON public."mkt_internal_campaign_members";
CREATE POLICY "mkt_internal_campaign_members_upd" ON public."mkt_internal_campaign_members" AS PERMISSIVE FOR UPDATE TO public
  USING (wassell_mkt_can('write_campaign'::text))
  WITH CHECK (wassell_mkt_can('write_campaign'::text));
DROP POLICY IF EXISTS "mkt_internal_campaign_projects_del" ON public."mkt_internal_campaign_projects";
CREATE POLICY "mkt_internal_campaign_projects_del" ON public."mkt_internal_campaign_projects" AS PERMISSIVE FOR DELETE TO public
  USING (wassell_mkt_can('write_campaign'::text));
DROP POLICY IF EXISTS "mkt_internal_campaign_projects_ins" ON public."mkt_internal_campaign_projects";
CREATE POLICY "mkt_internal_campaign_projects_ins" ON public."mkt_internal_campaign_projects" AS PERMISSIVE FOR INSERT TO public
  WITH CHECK (wassell_mkt_can('write_campaign'::text));
DROP POLICY IF EXISTS "mkt_internal_campaign_projects_read" ON public."mkt_internal_campaign_projects";
CREATE POLICY "mkt_internal_campaign_projects_read" ON public."mkt_internal_campaign_projects" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mkt_can('read'::text));
DROP POLICY IF EXISTS "mkt_internal_campaign_projects_upd" ON public."mkt_internal_campaign_projects";
CREATE POLICY "mkt_internal_campaign_projects_upd" ON public."mkt_internal_campaign_projects" AS PERMISSIVE FOR UPDATE TO public
  USING (wassell_mkt_can('write_campaign'::text))
  WITH CHECK (wassell_mkt_can('write_campaign'::text));
DROP POLICY IF EXISTS "mkt_internal_campaigns_del" ON public."mkt_internal_campaigns";
CREATE POLICY "mkt_internal_campaigns_del" ON public."mkt_internal_campaigns" AS PERMISSIVE FOR DELETE TO public
  USING (wassell_mkt_can('write_campaign'::text));
DROP POLICY IF EXISTS "mkt_internal_campaigns_ins" ON public."mkt_internal_campaigns";
CREATE POLICY "mkt_internal_campaigns_ins" ON public."mkt_internal_campaigns" AS PERMISSIVE FOR INSERT TO public
  WITH CHECK (wassell_mkt_can('write_campaign'::text));
DROP POLICY IF EXISTS "mkt_internal_campaigns_read" ON public."mkt_internal_campaigns";
CREATE POLICY "mkt_internal_campaigns_read" ON public."mkt_internal_campaigns" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mkt_can('read'::text));
DROP POLICY IF EXISTS "mkt_internal_campaigns_upd" ON public."mkt_internal_campaigns";
CREATE POLICY "mkt_internal_campaigns_upd" ON public."mkt_internal_campaigns" AS PERMISSIVE FOR UPDATE TO public
  USING (wassell_mkt_can('write_campaign'::text))
  WITH CHECK (wassell_mkt_can('write_campaign'::text));
DROP POLICY IF EXISTS "mkt_landing_pages_read" ON public."mkt_landing_pages";
CREATE POLICY "mkt_landing_pages_read" ON public."mkt_landing_pages" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mkt_lead_attributions_del" ON public."mkt_lead_attributions";
CREATE POLICY "mkt_lead_attributions_del" ON public."mkt_lead_attributions" AS PERMISSIVE FOR DELETE TO public
  USING (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_lead_attributions_ins" ON public."mkt_lead_attributions";
CREATE POLICY "mkt_lead_attributions_ins" ON public."mkt_lead_attributions" AS PERMISSIVE FOR INSERT TO public
  WITH CHECK (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_lead_attributions_read" ON public."mkt_lead_attributions";
CREATE POLICY "mkt_lead_attributions_read" ON public."mkt_lead_attributions" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mkt_can('read'::text));
DROP POLICY IF EXISTS "mkt_lead_attributions_upd" ON public."mkt_lead_attributions";
CREATE POLICY "mkt_lead_attributions_upd" ON public."mkt_lead_attributions" AS PERMISSIVE FOR UPDATE TO public
  USING (wassell_mkt_can('write_content'::text))
  WITH CHECK (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_metric_daily_read" ON public."mkt_metric_daily";
CREATE POLICY "mkt_metric_daily_read" ON public."mkt_metric_daily" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mkt_metric_snapshots_read" ON public."mkt_metric_snapshots";
CREATE POLICY "mkt_metric_snapshots_read" ON public."mkt_metric_snapshots" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mkt_mgmt_alerts_del" ON public."mkt_mgmt_alerts";
CREATE POLICY "mkt_mgmt_alerts_del" ON public."mkt_mgmt_alerts" AS PERMISSIVE FOR DELETE TO public
  USING (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_mgmt_alerts_ins" ON public."mkt_mgmt_alerts";
CREATE POLICY "mkt_mgmt_alerts_ins" ON public."mkt_mgmt_alerts" AS PERMISSIVE FOR INSERT TO public
  WITH CHECK (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_mgmt_alerts_read" ON public."mkt_mgmt_alerts";
CREATE POLICY "mkt_mgmt_alerts_read" ON public."mkt_mgmt_alerts" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mkt_can('read'::text));
DROP POLICY IF EXISTS "mkt_mgmt_alerts_upd" ON public."mkt_mgmt_alerts";
CREATE POLICY "mkt_mgmt_alerts_upd" ON public."mkt_mgmt_alerts" AS PERMISSIVE FOR UPDATE TO public
  USING (wassell_mkt_can('write_content'::text))
  WITH CHECK (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_mgmt_comments_del" ON public."mkt_mgmt_comments";
CREATE POLICY "mkt_mgmt_comments_del" ON public."mkt_mgmt_comments" AS PERMISSIVE FOR DELETE TO public
  USING (wassell_mkt_can('comment'::text));
DROP POLICY IF EXISTS "mkt_mgmt_comments_ins" ON public."mkt_mgmt_comments";
CREATE POLICY "mkt_mgmt_comments_ins" ON public."mkt_mgmt_comments" AS PERMISSIVE FOR INSERT TO public
  WITH CHECK (wassell_mkt_can('comment'::text));
DROP POLICY IF EXISTS "mkt_mgmt_comments_read" ON public."mkt_mgmt_comments";
CREATE POLICY "mkt_mgmt_comments_read" ON public."mkt_mgmt_comments" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mkt_can('read'::text));
DROP POLICY IF EXISTS "mkt_mgmt_comments_upd" ON public."mkt_mgmt_comments";
CREATE POLICY "mkt_mgmt_comments_upd" ON public."mkt_mgmt_comments" AS PERMISSIVE FOR UPDATE TO public
  USING (wassell_mkt_can('comment'::text))
  WITH CHECK (wassell_mkt_can('comment'::text));
DROP POLICY IF EXISTS "mkt_notifications_read" ON public."mkt_notifications";
CREATE POLICY "mkt_notifications_read" ON public."mkt_notifications" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mkt_observed_facts_read" ON public."mkt_observed_facts";
CREATE POLICY "mkt_observed_facts_read" ON public."mkt_observed_facts" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mkt_ops_alerts_read" ON public."mkt_ops_alerts";
CREATE POLICY "mkt_ops_alerts_read" ON public."mkt_ops_alerts" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mkt_ops_heartbeats_read" ON public."mkt_ops_heartbeats";
CREATE POLICY "mkt_ops_heartbeats_read" ON public."mkt_ops_heartbeats" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mkt_org_platform_research_read" ON public."mkt_org_platform_research";
CREATE POLICY "mkt_org_platform_research_read" ON public."mkt_org_platform_research" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mkt_organizations_read" ON public."mkt_organizations";
CREATE POLICY "mkt_organizations_read" ON public."mkt_organizations" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mkt_paid_ads_read" ON public."mkt_paid_ads";
CREATE POLICY "mkt_paid_ads_read" ON public."mkt_paid_ads" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mkt_performance_snapshots_del" ON public."mkt_performance_snapshots";
CREATE POLICY "mkt_performance_snapshots_del" ON public."mkt_performance_snapshots" AS PERMISSIVE FOR DELETE TO public
  USING (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_performance_snapshots_ins" ON public."mkt_performance_snapshots";
CREATE POLICY "mkt_performance_snapshots_ins" ON public."mkt_performance_snapshots" AS PERMISSIVE FOR INSERT TO public
  WITH CHECK (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_performance_snapshots_read" ON public."mkt_performance_snapshots";
CREATE POLICY "mkt_performance_snapshots_read" ON public."mkt_performance_snapshots" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mkt_can('read'::text));
DROP POLICY IF EXISTS "mkt_performance_snapshots_upd" ON public."mkt_performance_snapshots";
CREATE POLICY "mkt_performance_snapshots_upd" ON public."mkt_performance_snapshots" AS PERMISSIVE FOR UPDATE TO public
  USING (wassell_mkt_can('write_content'::text))
  WITH CHECK (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_plan_projects_delete" ON public."mkt_plan_projects";
CREATE POLICY "mkt_plan_projects_delete" ON public."mkt_plan_projects" AS PERMISSIVE FOR DELETE TO public
  USING (wassell_mkt_can('write_plan'::text));
DROP POLICY IF EXISTS "mkt_plan_projects_insert" ON public."mkt_plan_projects";
CREATE POLICY "mkt_plan_projects_insert" ON public."mkt_plan_projects" AS PERMISSIVE FOR INSERT TO public
  WITH CHECK (wassell_mkt_can('write_plan'::text));
DROP POLICY IF EXISTS "mkt_plan_projects_select" ON public."mkt_plan_projects";
CREATE POLICY "mkt_plan_projects_select" ON public."mkt_plan_projects" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mkt_can('read_plan'::text));
DROP POLICY IF EXISTS "mkt_plan_projects_update" ON public."mkt_plan_projects";
CREATE POLICY "mkt_plan_projects_update" ON public."mkt_plan_projects" AS PERMISSIVE FOR UPDATE TO public
  USING (wassell_mkt_can('write_plan'::text));
DROP POLICY IF EXISTS "mkt_psl_select" ON public."mkt_plan_strategy_links";
CREATE POLICY "mkt_psl_select" ON public."mkt_plan_strategy_links" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mkt_can('read_plan'::text));
DROP POLICY IF EXISTS "mkt_plans_delete" ON public."mkt_plans";
CREATE POLICY "mkt_plans_delete" ON public."mkt_plans" AS PERMISSIVE FOR DELETE TO public
  USING (wassell_mkt_can('write_plan'::text));
DROP POLICY IF EXISTS "mkt_plans_insert" ON public."mkt_plans";
CREATE POLICY "mkt_plans_insert" ON public."mkt_plans" AS PERMISSIVE FOR INSERT TO public
  WITH CHECK (wassell_mkt_can('write_plan'::text));
DROP POLICY IF EXISTS "mkt_plans_select" ON public."mkt_plans";
CREATE POLICY "mkt_plans_select" ON public."mkt_plans" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mkt_can('read_plan'::text));
DROP POLICY IF EXISTS "mkt_plans_update" ON public."mkt_plans";
CREATE POLICY "mkt_plans_update" ON public."mkt_plans" AS PERMISSIVE FOR UPDATE TO public
  USING (wassell_mkt_can('write_plan'::text));
DROP POLICY IF EXISTS "mkt_platform_campaigns_select" ON public."mkt_platform_campaigns";
CREATE POLICY "mkt_platform_campaigns_select" ON public."mkt_platform_campaigns" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mkt_can('read_plan'::text));
DROP POLICY IF EXISTS "mkt_platform_campaigns_write" ON public."mkt_platform_campaigns";
CREATE POLICY "mkt_platform_campaigns_write" ON public."mkt_platform_campaigns" AS PERMISSIVE FOR ALL TO public
  USING (wassell_mkt_can('manage_paid_structure'::text))
  WITH CHECK (wassell_mkt_can('manage_paid_structure'::text));
DROP POLICY IF EXISTS "mkt_post_details_del" ON public."mkt_post_details";
CREATE POLICY "mkt_post_details_del" ON public."mkt_post_details" AS PERMISSIVE FOR DELETE TO public
  USING (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_post_details_ins" ON public."mkt_post_details";
CREATE POLICY "mkt_post_details_ins" ON public."mkt_post_details" AS PERMISSIVE FOR INSERT TO public
  WITH CHECK (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_post_details_read" ON public."mkt_post_details";
CREATE POLICY "mkt_post_details_read" ON public."mkt_post_details" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mkt_can('read'::text));
DROP POLICY IF EXISTS "mkt_post_details_upd" ON public."mkt_post_details";
CREATE POLICY "mkt_post_details_upd" ON public."mkt_post_details" AS PERMISSIVE FOR UPDATE TO public
  USING (wassell_mkt_can('write_content'::text))
  WITH CHECK (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_programs_delete" ON public."mkt_programs";
CREATE POLICY "mkt_programs_delete" ON public."mkt_programs" AS PERMISSIVE FOR DELETE TO public
  USING (wassell_mkt_can('manage_programs'::text));
DROP POLICY IF EXISTS "mkt_programs_insert" ON public."mkt_programs";
CREATE POLICY "mkt_programs_insert" ON public."mkt_programs" AS PERMISSIVE FOR INSERT TO public
  WITH CHECK (wassell_mkt_can('manage_programs'::text));
DROP POLICY IF EXISTS "mkt_programs_select" ON public."mkt_programs";
CREATE POLICY "mkt_programs_select" ON public."mkt_programs" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mkt_can('read_plan'::text));
DROP POLICY IF EXISTS "mkt_programs_update" ON public."mkt_programs";
CREATE POLICY "mkt_programs_update" ON public."mkt_programs" AS PERMISSIVE FOR UPDATE TO public
  USING (wassell_mkt_can('manage_programs'::text));
DROP POLICY IF EXISTS "mkt_project_coverage_read" ON public."mkt_project_coverage";
CREATE POLICY "mkt_project_coverage_read" ON public."mkt_project_coverage" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mkt_project_marketing_state_read" ON public."mkt_project_marketing_state";
CREATE POLICY "mkt_project_marketing_state_read" ON public."mkt_project_marketing_state" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mkt_project_organizations_read" ON public."mkt_project_organizations";
CREATE POLICY "mkt_project_organizations_read" ON public."mkt_project_organizations" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mkt_providers_read" ON public."mkt_providers";
CREATE POLICY "mkt_providers_read" ON public."mkt_providers" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mkt_publications_del" ON public."mkt_publications";
CREATE POLICY "mkt_publications_del" ON public."mkt_publications" AS PERMISSIVE FOR DELETE TO public
  USING (wassell_mkt_can('schedule'::text));
DROP POLICY IF EXISTS "mkt_publications_ins" ON public."mkt_publications";
CREATE POLICY "mkt_publications_ins" ON public."mkt_publications" AS PERMISSIVE FOR INSERT TO public
  WITH CHECK (wassell_mkt_can('schedule'::text));
DROP POLICY IF EXISTS "mkt_publications_read" ON public."mkt_publications";
CREATE POLICY "mkt_publications_read" ON public."mkt_publications" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mkt_can('read'::text));
DROP POLICY IF EXISTS "mkt_publications_upd" ON public."mkt_publications";
CREATE POLICY "mkt_publications_upd" ON public."mkt_publications" AS PERMISSIVE FOR UPDATE TO public
  USING (wassell_mkt_can('schedule'::text))
  WITH CHECK (wassell_mkt_can('schedule'::text));
DROP POLICY IF EXISTS "mkt_raw_assets_del" ON public."mkt_raw_assets";
CREATE POLICY "mkt_raw_assets_del" ON public."mkt_raw_assets" AS PERMISSIVE FOR DELETE TO public
  USING (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_raw_assets_ins" ON public."mkt_raw_assets";
CREATE POLICY "mkt_raw_assets_ins" ON public."mkt_raw_assets" AS PERMISSIVE FOR INSERT TO public
  WITH CHECK (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_raw_assets_read" ON public."mkt_raw_assets";
CREATE POLICY "mkt_raw_assets_read" ON public."mkt_raw_assets" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mkt_can('read'::text));
DROP POLICY IF EXISTS "mkt_raw_assets_upd" ON public."mkt_raw_assets";
CREATE POLICY "mkt_raw_assets_upd" ON public."mkt_raw_assets" AS PERMISSIVE FOR UPDATE TO public
  USING (wassell_mkt_can('write_content'::text))
  WITH CHECK (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_raw_ingestions_admin" ON public."mkt_raw_ingestions";
CREATE POLICY "mkt_raw_ingestions_admin" ON public."mkt_raw_ingestions" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "mkt_review_decisions_select" ON public."mkt_review_decisions";
CREATE POLICY "mkt_review_decisions_select" ON public."mkt_review_decisions" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mkt_can('read_plan'::text));
DROP POLICY IF EXISTS "mkt_review_decisions_write" ON public."mkt_review_decisions";
CREATE POLICY "mkt_review_decisions_write" ON public."mkt_review_decisions" AS PERMISSIVE FOR ALL TO public
  USING (wassell_mkt_can('review_performance'::text))
  WITH CHECK (wassell_mkt_can('review_performance'::text));
DROP POLICY IF EXISTS "mkt_reviews_select" ON public."mkt_reviews";
CREATE POLICY "mkt_reviews_select" ON public."mkt_reviews" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mkt_can('read_plan'::text));
DROP POLICY IF EXISTS "mkt_reviews_write" ON public."mkt_reviews";
CREATE POLICY "mkt_reviews_write" ON public."mkt_reviews" AS PERMISSIVE FOR ALL TO public
  USING (wassell_mkt_can('review_performance'::text))
  WITH CHECK (wassell_mkt_can('review_performance'::text));
DROP POLICY IF EXISTS "mkt_role_grants_del" ON public."mkt_role_grants";
CREATE POLICY "mkt_role_grants_del" ON public."mkt_role_grants" AS PERMISSIVE FOR DELETE TO public
  USING (wassell_mkt_can('manage_roles'::text));
DROP POLICY IF EXISTS "mkt_role_grants_ins" ON public."mkt_role_grants";
CREATE POLICY "mkt_role_grants_ins" ON public."mkt_role_grants" AS PERMISSIVE FOR INSERT TO public
  WITH CHECK (wassell_mkt_can('manage_roles'::text));
DROP POLICY IF EXISTS "mkt_role_grants_read" ON public."mkt_role_grants";
CREATE POLICY "mkt_role_grants_read" ON public."mkt_role_grants" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mkt_can('read'::text));
DROP POLICY IF EXISTS "mkt_role_grants_upd" ON public."mkt_role_grants";
CREATE POLICY "mkt_role_grants_upd" ON public."mkt_role_grants" AS PERMISSIVE FOR UPDATE TO public
  USING (wassell_mkt_can('manage_roles'::text))
  WITH CHECK (wassell_mkt_can('manage_roles'::text));
DROP POLICY IF EXISTS "mkt_settings_read" ON public."mkt_settings";
CREATE POLICY "mkt_settings_read" ON public."mkt_settings" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mkt_share_of_voice_read" ON public."mkt_share_of_voice";
CREATE POLICY "mkt_share_of_voice_read" ON public."mkt_share_of_voice" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mkt_social_accounts_read" ON public."mkt_social_accounts";
CREATE POLICY "mkt_social_accounts_read" ON public."mkt_social_accounts" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mkt_storage_cleanup_runs_read" ON public."mkt_storage_cleanup_runs";
CREATE POLICY "mkt_storage_cleanup_runs_read" ON public."mkt_storage_cleanup_runs" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mkt_strategy_versions_delete" ON public."mkt_strategy_versions";
CREATE POLICY "mkt_strategy_versions_delete" ON public."mkt_strategy_versions" AS PERMISSIVE FOR DELETE TO public
  USING (wassell_mkt_can('write_strategy'::text));
DROP POLICY IF EXISTS "mkt_strategy_versions_insert" ON public."mkt_strategy_versions";
CREATE POLICY "mkt_strategy_versions_insert" ON public."mkt_strategy_versions" AS PERMISSIVE FOR INSERT TO public
  WITH CHECK (wassell_mkt_can('write_strategy'::text));
DROP POLICY IF EXISTS "mkt_strategy_versions_select" ON public."mkt_strategy_versions";
CREATE POLICY "mkt_strategy_versions_select" ON public."mkt_strategy_versions" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mkt_can('read_strategy'::text));
DROP POLICY IF EXISTS "mkt_strategy_versions_update" ON public."mkt_strategy_versions";
CREATE POLICY "mkt_strategy_versions_update" ON public."mkt_strategy_versions" AS PERMISSIVE FOR UPDATE TO public
  USING (wassell_mkt_can('write_strategy'::text));
DROP POLICY IF EXISTS "mkt_transcripts_read" ON public."mkt_transcripts";
CREATE POLICY "mkt_transcripts_read" ON public."mkt_transcripts" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mkt_video_details_del" ON public."mkt_video_details";
CREATE POLICY "mkt_video_details_del" ON public."mkt_video_details" AS PERMISSIVE FOR DELETE TO public
  USING (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_video_details_ins" ON public."mkt_video_details";
CREATE POLICY "mkt_video_details_ins" ON public."mkt_video_details" AS PERMISSIVE FOR INSERT TO public
  WITH CHECK (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_video_details_read" ON public."mkt_video_details";
CREATE POLICY "mkt_video_details_read" ON public."mkt_video_details" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mkt_can('read'::text));
DROP POLICY IF EXISTS "mkt_video_details_upd" ON public."mkt_video_details";
CREATE POLICY "mkt_video_details_upd" ON public."mkt_video_details" AS PERMISSIVE FOR UPDATE TO public
  USING (wassell_mkt_can('write_content'::text))
  WITH CHECK (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_video_scenes_del" ON public."mkt_video_scenes";
CREATE POLICY "mkt_video_scenes_del" ON public."mkt_video_scenes" AS PERMISSIVE FOR DELETE TO public
  USING (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_video_scenes_ins" ON public."mkt_video_scenes";
CREATE POLICY "mkt_video_scenes_ins" ON public."mkt_video_scenes" AS PERMISSIVE FOR INSERT TO public
  WITH CHECK (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_video_scenes_read" ON public."mkt_video_scenes";
CREATE POLICY "mkt_video_scenes_read" ON public."mkt_video_scenes" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mkt_can('read'::text));
DROP POLICY IF EXISTS "mkt_video_scenes_upd" ON public."mkt_video_scenes";
CREATE POLICY "mkt_video_scenes_upd" ON public."mkt_video_scenes" AS PERMISSIVE FOR UPDATE TO public
  USING (wassell_mkt_can('write_content'::text))
  WITH CHECK (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_visual_text_read" ON public."mkt_visual_text";
CREATE POLICY "mkt_visual_text_read" ON public."mkt_visual_text" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mkt_workflow_steps_read" ON public."mkt_workflow_steps";
CREATE POLICY "mkt_workflow_steps_read" ON public."mkt_workflow_steps" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_mkt_can('read'::text));
DROP POLICY IF EXISTS "mkt_workflow_steps_write" ON public."mkt_workflow_steps";
CREATE POLICY "mkt_workflow_steps_write" ON public."mkt_workflow_steps" AS PERMISSIVE FOR ALL TO "authenticated"
  USING (wassell_mkt_can('write_content'::text))
  WITH CHECK (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "mkt_workflow_templates_read" ON public."mkt_workflow_templates";
CREATE POLICY "mkt_workflow_templates_read" ON public."mkt_workflow_templates" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_mkt_can('read'::text));
DROP POLICY IF EXISTS "mkt_workflow_templates_write" ON public."mkt_workflow_templates";
CREATE POLICY "mkt_workflow_templates_write" ON public."mkt_workflow_templates" AS PERMISSIVE FOR ALL TO "authenticated"
  USING (wassell_mkt_can('write_content'::text))
  WITH CHECK (wassell_mkt_can('write_content'::text));
DROP POLICY IF EXISTS "model_groups_delete" ON public."model_groups";
CREATE POLICY "model_groups_delete" ON public."model_groups" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "model_groups_insert" ON public."model_groups";
CREATE POLICY "model_groups_insert" ON public."model_groups" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "model_groups_read" ON public."model_groups";
CREATE POLICY "model_groups_read" ON public."model_groups" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "model_groups_update" ON public."model_groups";
CREATE POLICY "model_groups_update" ON public."model_groups" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)))
  WITH CHECK (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "mvsf_admin_all" ON public."model_view_sync_failures";
CREATE POLICY "mvsf_admin_all" ON public."model_view_sync_failures" AS PERMISSIVE FOR ALL TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)))
  WITH CHECK (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "model_views_delete" ON public."model_views";
CREATE POLICY "model_views_delete" ON public."model_views" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (((user_id = (wassell_app_user_id(( SELECT auth.uid() AS uid)))::text) OR wassell_is_admin(( SELECT auth.uid() AS uid))));
DROP POLICY IF EXISTS "model_views_insert" ON public."model_views";
CREATE POLICY "model_views_insert" ON public."model_views" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (((user_id = (wassell_app_user_id(( SELECT auth.uid() AS uid)))::text) OR wassell_is_admin(( SELECT auth.uid() AS uid))));
DROP POLICY IF EXISTS "model_views_read" ON public."model_views";
CREATE POLICY "model_views_read" ON public."model_views" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (((is_shared = true) OR (user_id = (wassell_app_user_id(( SELECT auth.uid() AS uid)))::text) OR wassell_is_admin(( SELECT auth.uid() AS uid))));
DROP POLICY IF EXISTS "model_views_update" ON public."model_views";
CREATE POLICY "model_views_update" ON public."model_views" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (((user_id = (wassell_app_user_id(( SELECT auth.uid() AS uid)))::text) OR wassell_is_admin(( SELECT auth.uid() AS uid))))
  WITH CHECK (((user_id = (wassell_app_user_id(( SELECT auth.uid() AS uid)))::text) OR wassell_is_admin(( SELECT auth.uid() AS uid))));
DROP POLICY IF EXISTS "models_delete" ON public."models";
CREATE POLICY "models_delete" ON public."models" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "models_insert" ON public."models";
CREATE POLICY "models_insert" ON public."models" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "models_public_website_read" ON public."models";
CREATE POLICY "models_public_website_read" ON public."models" AS PERMISSIVE FOR SELECT TO "anon"
  USING ((name = ANY (ARRAY['all_projects'::text, 'site_settings'::text, 'project_details'::text])));
DROP POLICY IF EXISTS "models_read" ON public."models";
CREATE POLICY "models_read" ON public."models" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "models_update" ON public."models";
CREATE POLICY "models_update" ON public."models" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)))
  WITH CHECK (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "mos_account_metric_snapshots_del" ON public."mos_account_metric_snapshots";
CREATE POLICY "mos_account_metric_snapshots_del" ON public."mos_account_metric_snapshots" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_mos_can('enter_metrics'::text));
DROP POLICY IF EXISTS "mos_account_metric_snapshots_ins" ON public."mos_account_metric_snapshots";
CREATE POLICY "mos_account_metric_snapshots_ins" ON public."mos_account_metric_snapshots" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_mos_can('enter_metrics'::text));
DROP POLICY IF EXISTS "mos_account_metric_snapshots_read" ON public."mos_account_metric_snapshots";
CREATE POLICY "mos_account_metric_snapshots_read" ON public."mos_account_metric_snapshots" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_account_metric_snapshots_upd" ON public."mos_account_metric_snapshots";
CREATE POLICY "mos_account_metric_snapshots_upd" ON public."mos_account_metric_snapshots" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_mos_can('enter_metrics'::text))
  WITH CHECK (wassell_mos_can('enter_metrics'::text));
DROP POLICY IF EXISTS "mos_ad_metrics_daily_read" ON public."mos_ad_metrics_daily";
CREATE POLICY "mos_ad_metrics_daily_read" ON public."mos_ad_metrics_daily" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_ad_sets_del" ON public."mos_ad_sets";
CREATE POLICY "mos_ad_sets_del" ON public."mos_ad_sets" AS PERMISSIVE FOR DELETE TO public
  USING (wassell_mos_can('delete_records'::text));
DROP POLICY IF EXISTS "mos_ad_sets_ins" ON public."mos_ad_sets";
CREATE POLICY "mos_ad_sets_ins" ON public."mos_ad_sets" AS PERMISSIVE FOR INSERT TO public
  WITH CHECK (wassell_mos_can('enter_metrics'::text));
DROP POLICY IF EXISTS "mos_ad_sets_read" ON public."mos_ad_sets";
CREATE POLICY "mos_ad_sets_read" ON public."mos_ad_sets" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_ad_sets_upd" ON public."mos_ad_sets";
CREATE POLICY "mos_ad_sets_upd" ON public."mos_ad_sets" AS PERMISSIVE FOR UPDATE TO public
  USING (wassell_mos_can('enter_metrics'::text))
  WITH CHECK (wassell_mos_can('enter_metrics'::text));
DROP POLICY IF EXISTS "mos_asset_links_read" ON public."mos_asset_links";
CREATE POLICY "mos_asset_links_read" ON public."mos_asset_links" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_asset_links_write" ON public."mos_asset_links";
CREATE POLICY "mos_asset_links_write" ON public."mos_asset_links" AS PERMISSIVE FOR ALL TO "authenticated"
  USING (wassell_mos_can('manage_assets'::text))
  WITH CHECK (wassell_mos_can('manage_assets'::text));
DROP POLICY IF EXISTS "mos_asset_record_links_select" ON public."mos_asset_record_links";
CREATE POLICY "mos_asset_record_links_select" ON public."mos_asset_record_links" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mos_assets_del" ON public."mos_assets";
CREATE POLICY "mos_assets_del" ON public."mos_assets" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_mos_can('delete_records'::text));
DROP POLICY IF EXISTS "mos_assets_ins" ON public."mos_assets";
CREATE POLICY "mos_assets_ins" ON public."mos_assets" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK ((wassell_mos_can('manage_assets'::text) AND ((file_id IS NULL) OR wassell_can_access_file(file_id, 'view'::text))));
DROP POLICY IF EXISTS "mos_assets_read" ON public."mos_assets";
CREATE POLICY "mos_assets_read" ON public."mos_assets" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_assets_upd" ON public."mos_assets";
CREATE POLICY "mos_assets_upd" ON public."mos_assets" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_mos_can('manage_assets'::text))
  WITH CHECK ((wassell_mos_can('manage_assets'::text) AND ((file_id IS NULL) OR wassell_can_access_file(file_id, 'view'::text))));
DROP POLICY IF EXISTS "mos_audiences_del" ON public."mos_audiences";
CREATE POLICY "mos_audiences_del" ON public."mos_audiences" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_mos_can('manage_settings'::text));
DROP POLICY IF EXISTS "mos_audiences_ins" ON public."mos_audiences";
CREATE POLICY "mos_audiences_ins" ON public."mos_audiences" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_mos_can('manage_settings'::text));
DROP POLICY IF EXISTS "mos_audiences_read" ON public."mos_audiences";
CREATE POLICY "mos_audiences_read" ON public."mos_audiences" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_audiences_upd" ON public."mos_audiences";
CREATE POLICY "mos_audiences_upd" ON public."mos_audiences" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_mos_can('manage_settings'::text))
  WITH CHECK (wassell_mos_can('manage_settings'::text));
DROP POLICY IF EXISTS "mos_auto_assign_opt_out_read" ON public."mos_auto_assign_opt_out";
CREATE POLICY "mos_auto_assign_opt_out_read" ON public."mos_auto_assign_opt_out" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mos_campaign_events_ins" ON public."mos_campaign_events";
CREATE POLICY "mos_campaign_events_ins" ON public."mos_campaign_events" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK ((wassell_mos_can('enter_metrics'::text) OR wassell_mos_can('approve_budget'::text)));
DROP POLICY IF EXISTS "mos_campaign_events_read" ON public."mos_campaign_events";
CREATE POLICY "mos_campaign_events_read" ON public."mos_campaign_events" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_campaign_executions_del" ON public."mos_campaign_executions";
CREATE POLICY "mos_campaign_executions_del" ON public."mos_campaign_executions" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_mos_can('delete_records'::text));
DROP POLICY IF EXISTS "mos_campaign_executions_ins" ON public."mos_campaign_executions";
CREATE POLICY "mos_campaign_executions_ins" ON public."mos_campaign_executions" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_mos_can('enter_metrics'::text));
DROP POLICY IF EXISTS "mos_campaign_executions_read" ON public."mos_campaign_executions";
CREATE POLICY "mos_campaign_executions_read" ON public."mos_campaign_executions" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_campaign_executions_upd" ON public."mos_campaign_executions";
CREATE POLICY "mos_campaign_executions_upd" ON public."mos_campaign_executions" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_mos_can('enter_metrics'::text))
  WITH CHECK (wassell_mos_can('enter_metrics'::text));
DROP POLICY IF EXISTS "mos_campaign_goals_del" ON public."mos_campaign_goals";
CREATE POLICY "mos_campaign_goals_del" ON public."mos_campaign_goals" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_mos_can('approve_budget'::text));
DROP POLICY IF EXISTS "mos_campaign_goals_ins" ON public."mos_campaign_goals";
CREATE POLICY "mos_campaign_goals_ins" ON public."mos_campaign_goals" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_mos_can('approve_budget'::text));
DROP POLICY IF EXISTS "mos_campaign_goals_read" ON public."mos_campaign_goals";
CREATE POLICY "mos_campaign_goals_read" ON public."mos_campaign_goals" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_campaign_plans_del" ON public."mos_campaign_plans";
CREATE POLICY "mos_campaign_plans_del" ON public."mos_campaign_plans" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_mos_can('plan_campaign'::text));
DROP POLICY IF EXISTS "mos_campaign_plans_ins" ON public."mos_campaign_plans";
CREATE POLICY "mos_campaign_plans_ins" ON public."mos_campaign_plans" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_mos_can('plan_campaign'::text));
DROP POLICY IF EXISTS "mos_campaign_plans_read" ON public."mos_campaign_plans";
CREATE POLICY "mos_campaign_plans_read" ON public."mos_campaign_plans" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_campaign_plans_upd" ON public."mos_campaign_plans";
CREATE POLICY "mos_campaign_plans_upd" ON public."mos_campaign_plans" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_mos_can('plan_campaign'::text))
  WITH CHECK (wassell_mos_can('plan_campaign'::text));
DROP POLICY IF EXISTS "mos_campaigns_del" ON public."mos_campaigns";
CREATE POLICY "mos_campaigns_del" ON public."mos_campaigns" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_mos_can('delete_records'::text));
DROP POLICY IF EXISTS "mos_campaigns_ins" ON public."mos_campaigns";
CREATE POLICY "mos_campaigns_ins" ON public."mos_campaigns" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_mos_can('approve_budget'::text));
DROP POLICY IF EXISTS "mos_campaigns_read" ON public."mos_campaigns";
CREATE POLICY "mos_campaigns_read" ON public."mos_campaigns" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_campaigns_upd" ON public."mos_campaigns";
CREATE POLICY "mos_campaigns_upd" ON public."mos_campaigns" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_mos_can('approve_budget'::text))
  WITH CHECK (wassell_mos_can('approve_budget'::text));
DROP POLICY IF EXISTS "mos_caption_examples_read" ON public."mos_caption_examples";
CREATE POLICY "mos_caption_examples_read" ON public."mos_caption_examples" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mos_comments_read" ON public."mos_comments";
CREATE POLICY "mos_comments_read" ON public."mos_comments" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_comments_write" ON public."mos_comments";
CREATE POLICY "mos_comments_write" ON public."mos_comments" AS PERMISSIVE FOR ALL TO "authenticated"
  USING (wassell_mos_can('comment'::text))
  WITH CHECK (wassell_mos_can('comment'::text));
DROP POLICY IF EXISTS "mos_content_del" ON public."mos_content";
CREATE POLICY "mos_content_del" ON public."mos_content" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_mos_can('delete_records'::text));
DROP POLICY IF EXISTS "mos_content_ins" ON public."mos_content";
CREATE POLICY "mos_content_ins" ON public."mos_content" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_mos_can('write_content'::text));
DROP POLICY IF EXISTS "mos_content_read" ON public."mos_content";
CREATE POLICY "mos_content_read" ON public."mos_content" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_content_upd" ON public."mos_content";
CREATE POLICY "mos_content_upd" ON public."mos_content" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_mos_can('write_content'::text))
  WITH CHECK (wassell_mos_can('write_content'::text));
DROP POLICY IF EXISTS "mos_content_approvals_read" ON public."mos_content_approvals";
CREATE POLICY "mos_content_approvals_read" ON public."mos_content_approvals" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_content_events_read" ON public."mos_content_events";
CREATE POLICY "mos_content_events_read" ON public."mos_content_events" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_content_plan_del" ON public."mos_content_plan";
CREATE POLICY "mos_content_plan_del" ON public."mos_content_plan" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_mos_can('plan_campaign'::text));
DROP POLICY IF EXISTS "mos_content_plan_ins" ON public."mos_content_plan";
CREATE POLICY "mos_content_plan_ins" ON public."mos_content_plan" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_mos_can('plan_campaign'::text));
DROP POLICY IF EXISTS "mos_content_plan_read" ON public."mos_content_plan";
CREATE POLICY "mos_content_plan_read" ON public."mos_content_plan" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_content_plan_upd" ON public."mos_content_plan";
CREATE POLICY "mos_content_plan_upd" ON public."mos_content_plan" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_mos_can('plan_campaign'::text))
  WITH CHECK (wassell_mos_can('plan_campaign'::text));
DROP POLICY IF EXISTS "mos_content_types_del" ON public."mos_content_types";
CREATE POLICY "mos_content_types_del" ON public."mos_content_types" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_mos_can('manage_settings'::text));
DROP POLICY IF EXISTS "mos_content_types_ins" ON public."mos_content_types";
CREATE POLICY "mos_content_types_ins" ON public."mos_content_types" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_mos_can('manage_settings'::text));
DROP POLICY IF EXISTS "mos_content_types_read" ON public."mos_content_types";
CREATE POLICY "mos_content_types_read" ON public."mos_content_types" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_content_types_upd" ON public."mos_content_types";
CREATE POLICY "mos_content_types_upd" ON public."mos_content_types" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_mos_can('manage_settings'::text))
  WITH CHECK (wassell_mos_can('manage_settings'::text));
DROP POLICY IF EXISTS "mos_content_versions_ins" ON public."mos_content_versions";
CREATE POLICY "mos_content_versions_ins" ON public."mos_content_versions" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK ((wassell_mos_can('write_content'::text) OR wassell_mos_can('assign'::text)));
DROP POLICY IF EXISTS "mos_content_versions_read" ON public."mos_content_versions";
CREATE POLICY "mos_content_versions_read" ON public."mos_content_versions" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_content_versions_upd" ON public."mos_content_versions";
CREATE POLICY "mos_content_versions_upd" ON public."mos_content_versions" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING ((wassell_mos_can('assign'::text) OR wassell_mos_can('write_content'::text)))
  WITH CHECK ((wassell_mos_can('assign'::text) OR wassell_mos_can('write_content'::text)));
DROP POLICY IF EXISTS "mos_ratings_read" ON public."mos_creative_ratings";
CREATE POLICY "mos_ratings_read" ON public."mos_creative_ratings" AS PERMISSIVE FOR SELECT TO public
  USING (((contributor_user_id = wassell_app_user_id(auth.uid())) OR wassell_mos_can('manage_performance'::text) OR wassell_mos_can('review_performance'::text)));
DROP POLICY IF EXISTS "mos_creative_slots_del" ON public."mos_creative_slots";
CREATE POLICY "mos_creative_slots_del" ON public."mos_creative_slots" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_mos_can('plan_campaign'::text));
DROP POLICY IF EXISTS "mos_creative_slots_ins" ON public."mos_creative_slots";
CREATE POLICY "mos_creative_slots_ins" ON public."mos_creative_slots" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_mos_can('plan_campaign'::text));
DROP POLICY IF EXISTS "mos_creative_slots_read" ON public."mos_creative_slots";
CREATE POLICY "mos_creative_slots_read" ON public."mos_creative_slots" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_creative_slots_upd" ON public."mos_creative_slots";
CREATE POLICY "mos_creative_slots_upd" ON public."mos_creative_slots" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_mos_can('plan_campaign'::text))
  WITH CHECK (wassell_mos_can('plan_campaign'::text));
DROP POLICY IF EXISTS "mos_discipline_read" ON public."mos_discipline_actions";
CREATE POLICY "mos_discipline_read" ON public."mos_discipline_actions" AS PERMISSIVE FOR SELECT TO public
  USING (((user_id = wassell_app_user_id(auth.uid())) OR wassell_mos_can('manage_performance'::text)));
DROP POLICY IF EXISTS "mos_execution_ads_del" ON public."mos_execution_ads";
CREATE POLICY "mos_execution_ads_del" ON public."mos_execution_ads" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_mos_can('delete_records'::text));
DROP POLICY IF EXISTS "mos_execution_ads_ins" ON public."mos_execution_ads";
CREATE POLICY "mos_execution_ads_ins" ON public."mos_execution_ads" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_mos_can('enter_metrics'::text));
DROP POLICY IF EXISTS "mos_execution_ads_read" ON public."mos_execution_ads";
CREATE POLICY "mos_execution_ads_read" ON public."mos_execution_ads" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_execution_ads_upd" ON public."mos_execution_ads";
CREATE POLICY "mos_execution_ads_upd" ON public."mos_execution_ads" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_mos_can('enter_metrics'::text))
  WITH CHECK (wassell_mos_can('enter_metrics'::text));
DROP POLICY IF EXISTS "mos_execution_daily_read" ON public."mos_execution_daily";
CREATE POLICY "mos_execution_daily_read" ON public."mos_execution_daily" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_execution_daily_write" ON public."mos_execution_daily";
CREATE POLICY "mos_execution_daily_write" ON public."mos_execution_daily" AS PERMISSIVE FOR ALL TO "authenticated"
  USING (wassell_mos_can('enter_metrics'::text))
  WITH CHECK (wassell_mos_can('enter_metrics'::text));
DROP POLICY IF EXISTS "mos_goals_del" ON public."mos_goals";
CREATE POLICY "mos_goals_del" ON public."mos_goals" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_mos_can('approve_budget'::text));
DROP POLICY IF EXISTS "mos_goals_ins" ON public."mos_goals";
CREATE POLICY "mos_goals_ins" ON public."mos_goals" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_mos_can('approve_budget'::text));
DROP POLICY IF EXISTS "mos_goals_read" ON public."mos_goals";
CREATE POLICY "mos_goals_read" ON public."mos_goals" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_goals_upd" ON public."mos_goals";
CREATE POLICY "mos_goals_upd" ON public."mos_goals" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_mos_can('approve_budget'::text))
  WITH CHECK (wassell_mos_can('approve_budget'::text));
DROP POLICY IF EXISTS "mos_holidays_del" ON public."mos_holidays";
CREATE POLICY "mos_holidays_del" ON public."mos_holidays" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_mos_can('manage_capacity'::text));
DROP POLICY IF EXISTS "mos_holidays_ins" ON public."mos_holidays";
CREATE POLICY "mos_holidays_ins" ON public."mos_holidays" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_mos_can('manage_capacity'::text));
DROP POLICY IF EXISTS "mos_holidays_read" ON public."mos_holidays";
CREATE POLICY "mos_holidays_read" ON public."mos_holidays" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_holidays_upd" ON public."mos_holidays";
CREATE POLICY "mos_holidays_upd" ON public."mos_holidays" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_mos_can('manage_capacity'::text))
  WITH CHECK (wassell_mos_can('manage_capacity'::text));
DROP POLICY IF EXISTS "mos_late_events_read" ON public."mos_late_events";
CREATE POLICY "mos_late_events_read" ON public."mos_late_events" AS PERMISSIVE FOR SELECT TO public
  USING (((user_id = wassell_app_user_id(auth.uid())) OR wassell_mos_can('manage_performance'::text)));
DROP POLICY IF EXISTS "mos_leaves_read" ON public."mos_leaves";
CREATE POLICY "mos_leaves_read" ON public."mos_leaves" AS PERMISSIVE FOR SELECT TO public
  USING (((user_id = wassell_app_user_id(auth.uid())) OR wassell_mos_can('manage_performance'::text)));
DROP POLICY IF EXISTS "mos_load_buckets_read" ON public."mos_load_buckets";
CREATE POLICY "mos_load_buckets_read" ON public."mos_load_buckets" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_load_buckets_write" ON public."mos_load_buckets";
CREATE POLICY "mos_load_buckets_write" ON public."mos_load_buckets" AS PERMISSIVE FOR ALL TO public
  USING (wassell_mos_can('manage_roles'::text))
  WITH CHECK (wassell_mos_can('manage_roles'::text));
DROP POLICY IF EXISTS "mos_manual_tasks_del" ON public."mos_manual_tasks";
CREATE POLICY "mos_manual_tasks_del" ON public."mos_manual_tasks" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING ((wassell_mos_can('delete_records'::text) OR (created_by_user_id = wassell_app_user_id(auth.uid()))));
DROP POLICY IF EXISTS "mos_manual_tasks_ins" ON public."mos_manual_tasks";
CREATE POLICY "mos_manual_tasks_ins" ON public."mos_manual_tasks" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (((created_by_user_id = wassell_app_user_id(auth.uid())) AND (wassell_mos_can('assign_task'::text) OR (assignee_user_id = wassell_app_user_id(auth.uid())))));
DROP POLICY IF EXISTS "mos_manual_tasks_read" ON public."mos_manual_tasks";
CREATE POLICY "mos_manual_tasks_read" ON public."mos_manual_tasks" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_manual_tasks_upd" ON public."mos_manual_tasks";
CREATE POLICY "mos_manual_tasks_upd" ON public."mos_manual_tasks" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING ((wassell_mos_can('assign_task'::text) OR (created_by_user_id = wassell_app_user_id(auth.uid())) OR (assignee_user_id = wassell_app_user_id(auth.uid()))))
  WITH CHECK ((wassell_mos_can('assign_task'::text) OR (created_by_user_id = wassell_app_user_id(auth.uid())) OR (assignee_user_id = wassell_app_user_id(auth.uid()))));
DROP POLICY IF EXISTS "mos_measure_types_del" ON public."mos_measure_types";
CREATE POLICY "mos_measure_types_del" ON public."mos_measure_types" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_mos_can('manage_settings'::text));
DROP POLICY IF EXISTS "mos_measure_types_ins" ON public."mos_measure_types";
CREATE POLICY "mos_measure_types_ins" ON public."mos_measure_types" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_mos_can('manage_settings'::text));
DROP POLICY IF EXISTS "mos_measure_types_read" ON public."mos_measure_types";
CREATE POLICY "mos_measure_types_read" ON public."mos_measure_types" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_measure_types_upd" ON public."mos_measure_types";
CREATE POLICY "mos_measure_types_upd" ON public."mos_measure_types" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_mos_can('manage_settings'::text))
  WITH CHECK (wassell_mos_can('manage_settings'::text));
DROP POLICY IF EXISTS "mos_meta_sync_state_read" ON public."mos_meta_sync_state";
CREATE POLICY "mos_meta_sync_state_read" ON public."mos_meta_sync_state" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_metric_snapshots_del" ON public."mos_metric_snapshots";
CREATE POLICY "mos_metric_snapshots_del" ON public."mos_metric_snapshots" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_mos_can('enter_metrics'::text));
DROP POLICY IF EXISTS "mos_metric_snapshots_ins" ON public."mos_metric_snapshots";
CREATE POLICY "mos_metric_snapshots_ins" ON public."mos_metric_snapshots" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_mos_can('enter_metrics'::text));
DROP POLICY IF EXISTS "mos_metric_snapshots_read" ON public."mos_metric_snapshots";
CREATE POLICY "mos_metric_snapshots_read" ON public."mos_metric_snapshots" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_metric_snapshots_upd" ON public."mos_metric_snapshots";
CREATE POLICY "mos_metric_snapshots_upd" ON public."mos_metric_snapshots" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_mos_can('enter_metrics'::text))
  WITH CHECK (wassell_mos_can('enter_metrics'::text));
DROP POLICY IF EXISTS "mos_perf_kpi_goals_read" ON public."mos_perf_kpi_goals";
CREATE POLICY "mos_perf_kpi_goals_read" ON public."mos_perf_kpi_goals" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_perf_kpi_goals_write" ON public."mos_perf_kpi_goals";
CREATE POLICY "mos_perf_kpi_goals_write" ON public."mos_perf_kpi_goals" AS PERMISSIVE FOR ALL TO public
  USING (wassell_mos_can('manage_performance'::text))
  WITH CHECK (wassell_mos_can('manage_performance'::text));
DROP POLICY IF EXISTS "mos_perf_kpi_recipients_read" ON public."mos_perf_kpi_recipients";
CREATE POLICY "mos_perf_kpi_recipients_read" ON public."mos_perf_kpi_recipients" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_perf_kpi_recipients_write" ON public."mos_perf_kpi_recipients";
CREATE POLICY "mos_perf_kpi_recipients_write" ON public."mos_perf_kpi_recipients" AS PERMISSIVE FOR ALL TO public
  USING (wassell_mos_can('manage_performance'::text))
  WITH CHECK (wassell_mos_can('manage_performance'::text));
DROP POLICY IF EXISTS "mos_perf_kpi_results_read" ON public."mos_perf_kpi_results";
CREATE POLICY "mos_perf_kpi_results_read" ON public."mos_perf_kpi_results" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_perf_paid_monthly_read" ON public."mos_perf_paid_monthly";
CREATE POLICY "mos_perf_paid_monthly_read" ON public."mos_perf_paid_monthly" AS PERMISSIVE FOR SELECT TO public
  USING ((wassell_mos_can('review_performance'::text) OR wassell_mos_can('manage_performance'::text)));
DROP POLICY IF EXISTS "mos_perf_settings_read" ON public."mos_perf_settings";
CREATE POLICY "mos_perf_settings_read" ON public."mos_perf_settings" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_perf_settings_write" ON public."mos_perf_settings";
CREATE POLICY "mos_perf_settings_write" ON public."mos_perf_settings" AS PERMISSIVE FOR UPDATE TO public
  USING (wassell_mos_can('manage_performance'::text))
  WITH CHECK (wassell_mos_can('manage_performance'::text));
DROP POLICY IF EXISTS "mos_platform_accounts_del" ON public."mos_platform_accounts";
CREATE POLICY "mos_platform_accounts_del" ON public."mos_platform_accounts" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_mos_can('manage_settings'::text));
DROP POLICY IF EXISTS "mos_platform_accounts_ins" ON public."mos_platform_accounts";
CREATE POLICY "mos_platform_accounts_ins" ON public."mos_platform_accounts" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_mos_can('manage_settings'::text));
DROP POLICY IF EXISTS "mos_platform_accounts_read" ON public."mos_platform_accounts";
CREATE POLICY "mos_platform_accounts_read" ON public."mos_platform_accounts" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_platform_accounts_upd" ON public."mos_platform_accounts";
CREATE POLICY "mos_platform_accounts_upd" ON public."mos_platform_accounts" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_mos_can('manage_settings'::text))
  WITH CHECK (wassell_mos_can('manage_settings'::text));
DROP POLICY IF EXISTS "mos_posting_targets_read" ON public."mos_posting_targets";
CREATE POLICY "mos_posting_targets_read" ON public."mos_posting_targets" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_posting_targets_write" ON public."mos_posting_targets";
CREATE POLICY "mos_posting_targets_write" ON public."mos_posting_targets" AS PERMISSIVE FOR ALL TO public
  USING (wassell_mos_can('manage_roles'::text))
  WITH CHECK (wassell_mos_can('manage_roles'::text));
DROP POLICY IF EXISTS "mos_publications_del" ON public."mos_publications";
CREATE POLICY "mos_publications_del" ON public."mos_publications" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_mos_can('schedule'::text));
DROP POLICY IF EXISTS "mos_publications_ins" ON public."mos_publications";
CREATE POLICY "mos_publications_ins" ON public."mos_publications" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_mos_can('schedule'::text));
DROP POLICY IF EXISTS "mos_publications_read" ON public."mos_publications";
CREATE POLICY "mos_publications_read" ON public."mos_publications" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_publications_upd" ON public."mos_publications";
CREATE POLICY "mos_publications_upd" ON public."mos_publications" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_mos_can('schedule'::text))
  WITH CHECK (wassell_mos_can('schedule'::text));
DROP POLICY IF EXISTS "mos_publish_batches_del" ON public."mos_publish_batches";
CREATE POLICY "mos_publish_batches_del" ON public."mos_publish_batches" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_mos_can('plan_campaign'::text));
DROP POLICY IF EXISTS "mos_publish_batches_ins" ON public."mos_publish_batches";
CREATE POLICY "mos_publish_batches_ins" ON public."mos_publish_batches" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_mos_can('plan_campaign'::text));
DROP POLICY IF EXISTS "mos_publish_batches_read" ON public."mos_publish_batches";
CREATE POLICY "mos_publish_batches_read" ON public."mos_publish_batches" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_publish_batches_upd" ON public."mos_publish_batches";
CREATE POLICY "mos_publish_batches_upd" ON public."mos_publish_batches" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_mos_can('plan_campaign'::text))
  WITH CHECK (wassell_mos_can('plan_campaign'::text));
DROP POLICY IF EXISTS "mos_ref_counters_read" ON public."mos_ref_counters";
CREATE POLICY "mos_ref_counters_read" ON public."mos_ref_counters" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_refresh_cycles_del" ON public."mos_refresh_cycles";
CREATE POLICY "mos_refresh_cycles_del" ON public."mos_refresh_cycles" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_mos_can('plan_campaign'::text));
DROP POLICY IF EXISTS "mos_refresh_cycles_ins" ON public."mos_refresh_cycles";
CREATE POLICY "mos_refresh_cycles_ins" ON public."mos_refresh_cycles" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_mos_can('plan_campaign'::text));
DROP POLICY IF EXISTS "mos_refresh_cycles_read" ON public."mos_refresh_cycles";
CREATE POLICY "mos_refresh_cycles_read" ON public."mos_refresh_cycles" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_refresh_cycles_upd" ON public."mos_refresh_cycles";
CREATE POLICY "mos_refresh_cycles_upd" ON public."mos_refresh_cycles" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_mos_can('plan_campaign'::text))
  WITH CHECK (wassell_mos_can('plan_campaign'::text));
DROP POLICY IF EXISTS "mos_reward_claims_read" ON public."mos_reward_claims";
CREATE POLICY "mos_reward_claims_read" ON public."mos_reward_claims" AS PERMISSIVE FOR SELECT TO public
  USING (((user_id = wassell_app_user_id(auth.uid())) OR wassell_mos_can('manage_performance'::text)));
DROP POLICY IF EXISTS "mos_rewards_read" ON public."mos_rewards";
CREATE POLICY "mos_rewards_read" ON public."mos_rewards" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_rewards_write" ON public."mos_rewards";
CREATE POLICY "mos_rewards_write" ON public."mos_rewards" AS PERMISSIVE FOR ALL TO public
  USING (wassell_mos_can('manage_performance'::text))
  WITH CHECK (wassell_mos_can('manage_performance'::text));
DROP POLICY IF EXISTS "mos_role_load_read" ON public."mos_role_load";
CREATE POLICY "mos_role_load_read" ON public."mos_role_load" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_role_load_write" ON public."mos_role_load";
CREATE POLICY "mos_role_load_write" ON public."mos_role_load" AS PERMISSIVE FOR ALL TO public
  USING (wassell_mos_can('manage_roles'::text))
  WITH CHECK (wassell_mos_can('manage_roles'::text));
DROP POLICY IF EXISTS "mos_role_sla_read" ON public."mos_role_sla";
CREATE POLICY "mos_role_sla_read" ON public."mos_role_sla" AS PERMISSIVE FOR SELECT TO public
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_role_sla_write" ON public."mos_role_sla";
CREATE POLICY "mos_role_sla_write" ON public."mos_role_sla" AS PERMISSIVE FOR ALL TO public
  USING (wassell_mos_can('manage_roles'::text))
  WITH CHECK (wassell_mos_can('manage_roles'::text));
DROP POLICY IF EXISTS "mos_scenes_del" ON public."mos_scenes";
CREATE POLICY "mos_scenes_del" ON public."mos_scenes" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_mos_can('delete_records'::text));
DROP POLICY IF EXISTS "mos_scenes_ins" ON public."mos_scenes";
CREATE POLICY "mos_scenes_ins" ON public."mos_scenes" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_mos_can('write_content'::text));
DROP POLICY IF EXISTS "mos_scenes_read" ON public."mos_scenes";
CREATE POLICY "mos_scenes_read" ON public."mos_scenes" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_scenes_upd" ON public."mos_scenes";
CREATE POLICY "mos_scenes_upd" ON public."mos_scenes" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING ((wassell_mos_can('write_content'::text) OR wassell_mos_can('manage_assets'::text)))
  WITH CHECK ((wassell_mos_can('write_content'::text) OR wassell_mos_can('manage_assets'::text)));
DROP POLICY IF EXISTS "mos_script_recipes_read" ON public."mos_script_recipes";
CREATE POLICY "mos_script_recipes_read" ON public."mos_script_recipes" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mos_settings_ins" ON public."mos_settings";
CREATE POLICY "mos_settings_ins" ON public."mos_settings" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_mos_can('manage_settings'::text));
DROP POLICY IF EXISTS "mos_settings_read" ON public."mos_settings";
CREATE POLICY "mos_settings_read" ON public."mos_settings" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_settings_upd" ON public."mos_settings";
CREATE POLICY "mos_settings_upd" ON public."mos_settings" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_mos_can('manage_settings'::text))
  WITH CHECK (wassell_mos_can('manage_settings'::text));
DROP POLICY IF EXISTS "mos_shoot_items_read" ON public."mos_shoot_items";
CREATE POLICY "mos_shoot_items_read" ON public."mos_shoot_items" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_shoot_items_write" ON public."mos_shoot_items";
CREATE POLICY "mos_shoot_items_write" ON public."mos_shoot_items" AS PERMISSIVE FOR ALL TO "authenticated"
  USING (wassell_mos_can('manage_assets'::text))
  WITH CHECK (wassell_mos_can('manage_assets'::text));
DROP POLICY IF EXISTS "mos_shoot_requests_read" ON public."mos_shoot_requests";
CREATE POLICY "mos_shoot_requests_read" ON public."mos_shoot_requests" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_shoot_requests_write" ON public."mos_shoot_requests";
CREATE POLICY "mos_shoot_requests_write" ON public."mos_shoot_requests" AS PERMISSIVE FOR ALL TO "authenticated"
  USING (wassell_mos_can('manage_assets'::text))
  WITH CHECK (wassell_mos_can('manage_assets'::text));
DROP POLICY IF EXISTS "mos_step_effort_del" ON public."mos_step_effort";
CREATE POLICY "mos_step_effort_del" ON public."mos_step_effort" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_mos_can('manage_capacity'::text));
DROP POLICY IF EXISTS "mos_step_effort_ins" ON public."mos_step_effort";
CREATE POLICY "mos_step_effort_ins" ON public."mos_step_effort" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_mos_can('manage_capacity'::text));
DROP POLICY IF EXISTS "mos_step_effort_read" ON public."mos_step_effort";
CREATE POLICY "mos_step_effort_read" ON public."mos_step_effort" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_step_effort_upd" ON public."mos_step_effort";
CREATE POLICY "mos_step_effort_upd" ON public."mos_step_effort" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_mos_can('manage_capacity'::text))
  WITH CHECK (wassell_mos_can('manage_capacity'::text));
DROP POLICY IF EXISTS "mos_step_rules_read" ON public."mos_step_rules";
CREATE POLICY "mos_step_rules_read" ON public."mos_step_rules" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "mos_task_reservations_del" ON public."mos_task_reservations";
CREATE POLICY "mos_task_reservations_del" ON public."mos_task_reservations" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_mos_can('plan_campaign'::text));
DROP POLICY IF EXISTS "mos_task_reservations_ins" ON public."mos_task_reservations";
CREATE POLICY "mos_task_reservations_ins" ON public."mos_task_reservations" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_mos_can('plan_campaign'::text));
DROP POLICY IF EXISTS "mos_task_reservations_read" ON public."mos_task_reservations";
CREATE POLICY "mos_task_reservations_read" ON public."mos_task_reservations" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_task_reservations_upd" ON public."mos_task_reservations";
CREATE POLICY "mos_task_reservations_upd" ON public."mos_task_reservations" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_mos_can('plan_campaign'::text))
  WITH CHECK (wassell_mos_can('plan_campaign'::text));
DROP POLICY IF EXISTS "mos_task_series_del" ON public."mos_task_series";
CREATE POLICY "mos_task_series_del" ON public."mos_task_series" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING ((wassell_mos_can('assign_task'::text) OR (created_by_user_id = wassell_app_user_id(auth.uid()))));
DROP POLICY IF EXISTS "mos_task_series_ins" ON public."mos_task_series";
CREATE POLICY "mos_task_series_ins" ON public."mos_task_series" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (((created_by_user_id = wassell_app_user_id(auth.uid())) AND (wassell_mos_can('assign_task'::text) OR (assignee_user_id = wassell_app_user_id(auth.uid())))));
DROP POLICY IF EXISTS "mos_task_series_read" ON public."mos_task_series";
CREATE POLICY "mos_task_series_read" ON public."mos_task_series" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_task_series_upd" ON public."mos_task_series";
CREATE POLICY "mos_task_series_upd" ON public."mos_task_series" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING ((wassell_mos_can('assign_task'::text) OR (created_by_user_id = wassell_app_user_id(auth.uid()))))
  WITH CHECK ((wassell_mos_can('assign_task'::text) OR (created_by_user_id = wassell_app_user_id(auth.uid()))));
DROP POLICY IF EXISTS "mos_user_capacity_del" ON public."mos_user_capacity";
CREATE POLICY "mos_user_capacity_del" ON public."mos_user_capacity" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_mos_can('manage_capacity'::text));
DROP POLICY IF EXISTS "mos_user_capacity_ins" ON public."mos_user_capacity";
CREATE POLICY "mos_user_capacity_ins" ON public."mos_user_capacity" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_mos_can('manage_capacity'::text));
DROP POLICY IF EXISTS "mos_user_capacity_read" ON public."mos_user_capacity";
CREATE POLICY "mos_user_capacity_read" ON public."mos_user_capacity" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_mos_can('read'::text));
DROP POLICY IF EXISTS "mos_user_capacity_upd" ON public."mos_user_capacity";
CREATE POLICY "mos_user_capacity_upd" ON public."mos_user_capacity" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_mos_can('manage_capacity'::text))
  WITH CHECK (wassell_mos_can('manage_capacity'::text));
DROP POLICY IF EXISTS "mos_xp_read" ON public."mos_xp_ledger";
CREATE POLICY "mos_xp_read" ON public."mos_xp_ledger" AS PERMISSIVE FOR SELECT TO public
  USING (((user_id = wassell_app_user_id(auth.uid())) OR wassell_mos_can('manage_performance'::text) OR wassell_mos_can('review_performance'::text)));
DROP POLICY IF EXISTS "notification_prefs_own_insert" ON public."notification_prefs";
CREATE POLICY "notification_prefs_own_insert" ON public."notification_prefs" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK ((user_id = wassell_app_user_id(auth.uid())));
DROP POLICY IF EXISTS "notification_prefs_own_select" ON public."notification_prefs";
CREATE POLICY "notification_prefs_own_select" ON public."notification_prefs" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING ((user_id = wassell_app_user_id(auth.uid())));
DROP POLICY IF EXISTS "notification_prefs_own_update" ON public."notification_prefs";
CREATE POLICY "notification_prefs_own_update" ON public."notification_prefs" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING ((user_id = wassell_app_user_id(auth.uid())))
  WITH CHECK ((user_id = wassell_app_user_id(auth.uid())));
DROP POLICY IF EXISTS "notification_rules_del" ON public."notification_rules";
CREATE POLICY "notification_rules_del" ON public."notification_rules" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_mos_can('manage_settings'::text));
DROP POLICY IF EXISTS "notification_rules_ins" ON public."notification_rules";
CREATE POLICY "notification_rules_ins" ON public."notification_rules" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_mos_can('manage_settings'::text));
DROP POLICY IF EXISTS "notification_rules_read" ON public."notification_rules";
CREATE POLICY "notification_rules_read" ON public."notification_rules" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "notification_rules_upd" ON public."notification_rules";
CREATE POLICY "notification_rules_upd" ON public."notification_rules" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_mos_can('manage_settings'::text))
  WITH CHECK (wassell_mos_can('manage_settings'::text));
DROP POLICY IF EXISTS "notifications_own_select" ON public."notifications";
CREATE POLICY "notifications_own_select" ON public."notifications" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING ((user_id = wassell_app_user_id(auth.uid())));
DROP POLICY IF EXISTS "notifications_own_update" ON public."notifications";
CREATE POLICY "notifications_own_update" ON public."notifications" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING ((user_id = wassell_app_user_id(auth.uid())))
  WITH CHECK ((user_id = wassell_app_user_id(auth.uid())));
DROP POLICY IF EXISTS "office_dnc_read" ON public."office_do_not_contact";
CREATE POLICY "office_dnc_read" ON public."office_do_not_contact" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "office_outreach_read" ON public."office_outreach";
CREATE POLICY "office_outreach_read" ON public."office_outreach" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (office_outreach_can_view_record(request_id));
DROP POLICY IF EXISTS "office_outreach_settings_read" ON public."office_outreach_settings";
CREATE POLICY "office_outreach_settings_read" ON public."office_outreach_settings" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "page_capture_manifest_read" ON public."page_capture_manifest";
CREATE POLICY "page_capture_manifest_read" ON public."page_capture_manifest" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "portal_registration_jobs_owner_select" ON public."portal_registration_jobs";
CREATE POLICY "portal_registration_jobs_owner_select" ON public."portal_registration_jobs" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING ((user_id = auth.uid()));
DROP POLICY IF EXISTS "posts_delete" ON public."posts";
CREATE POLICY "posts_delete" ON public."posts" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "posts_insert" ON public."posts";
CREATE POLICY "posts_insert" ON public."posts" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "posts_select" ON public."posts";
CREATE POLICY "posts_select" ON public."posts" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "posts_update" ON public."posts";
CREATE POLICY "posts_update" ON public."posts" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)))
  WITH CHECK (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "preference_presets_delete" ON public."preference_presets";
CREATE POLICY "preference_presets_delete" ON public."preference_presets" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (((created_by_user_id = ( SELECT auth.uid() AS uid)) OR wassell_is_admin(( SELECT auth.uid() AS uid))));
DROP POLICY IF EXISTS "preference_presets_insert" ON public."preference_presets";
CREATE POLICY "preference_presets_insert" ON public."preference_presets" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (((created_by_user_id = ( SELECT auth.uid() AS uid)) OR (created_by_user_id IS NULL)));
DROP POLICY IF EXISTS "preference_presets_select" ON public."preference_presets";
CREATE POLICY "preference_presets_select" ON public."preference_presets" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "preference_presets_update" ON public."preference_presets";
CREATE POLICY "preference_presets_update" ON public."preference_presets" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (((created_by_user_id = ( SELECT auth.uid() AS uid)) OR wassell_is_admin(( SELECT auth.uid() AS uid))))
  WITH CHECK (((created_by_user_id = ( SELECT auth.uid() AS uid)) OR wassell_is_admin(( SELECT auth.uid() AS uid))));
DROP POLICY IF EXISTS "profiles_delete" ON public."profiles";
CREATE POLICY "profiles_delete" ON public."profiles" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "profiles_insert" ON public."profiles";
CREATE POLICY "profiles_insert" ON public."profiles" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "profiles_read" ON public."profiles";
CREATE POLICY "profiles_read" ON public."profiles" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "profiles_update" ON public."profiles";
CREATE POLICY "profiles_update" ON public."profiles" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)))
  WITH CHECK (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "ppc_admin_write" ON public."project_public_content";
CREATE POLICY "ppc_admin_write" ON public."project_public_content" AS PERMISSIVE FOR ALL TO "authenticated"
  USING (wassell_is_admin(auth.uid()))
  WITH CHECK (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "ppc_authenticated_read" ON public."project_public_content";
CREATE POLICY "ppc_authenticated_read" ON public."project_public_content" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "project_update_changes_admin_read" ON public."project_update_changes";
CREATE POLICY "project_update_changes_admin_read" ON public."project_update_changes" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "project_update_groups_admin_read" ON public."project_update_groups";
CREATE POLICY "project_update_groups_admin_read" ON public."project_update_groups" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "project_update_incomplete_notices_admin_read" ON public."project_update_incomplete_notices";
CREATE POLICY "project_update_incomplete_notices_admin_read" ON public."project_update_incomplete_notices" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "project_update_runs_admin_read" ON public."project_update_runs";
CREATE POLICY "project_update_runs_admin_read" ON public."project_update_runs" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "project_update_settings_admin_read" ON public."project_update_settings";
CREATE POLICY "project_update_settings_admin_read" ON public."project_update_settings" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "pdrl_admin_only" ON public."public_dashboard_rate_limit";
CREATE POLICY "pdrl_admin_only" ON public."public_dashboard_rate_limit" AS PERMISSIVE FOR ALL TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)))
  WITH CHECK (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "push_builtin_admin_update" ON public."push_builtin_settings";
CREATE POLICY "push_builtin_admin_update" ON public."push_builtin_settings" AS PERMISSIVE FOR UPDATE TO public
  USING ((EXISTS ( SELECT 1
   FROM (users u
     JOIN profiles p ON ((p.id = u.profile_id)))
  WHERE ((u.auth_uid = auth.uid()) AND u.is_active AND p.is_admin))));
DROP POLICY IF EXISTS "push_builtin_read" ON public."push_builtin_settings";
CREATE POLICY "push_builtin_read" ON public."push_builtin_settings" AS PERMISSIVE FOR SELECT TO public
  USING ((auth.uid() IS NOT NULL));
DROP POLICY IF EXISTS "push_subs_own_delete" ON public."push_subscriptions";
CREATE POLICY "push_subs_own_delete" ON public."push_subscriptions" AS PERMISSIVE FOR DELETE TO public
  USING ((auth_uid = auth.uid()));
DROP POLICY IF EXISTS "push_subs_own_insert" ON public."push_subscriptions";
CREATE POLICY "push_subs_own_insert" ON public."push_subscriptions" AS PERMISSIVE FOR INSERT TO public
  WITH CHECK (((auth_uid = auth.uid()) AND (user_id = ( SELECT u.id
   FROM users u
  WHERE (u.auth_uid = auth.uid())))));
DROP POLICY IF EXISTS "push_subs_own_select" ON public."push_subscriptions";
CREATE POLICY "push_subs_own_select" ON public."push_subscriptions" AS PERMISSIVE FOR SELECT TO public
  USING ((auth_uid = auth.uid()));
DROP POLICY IF EXISTS "push_subs_own_update" ON public."push_subscriptions";
CREATE POLICY "push_subs_own_update" ON public."push_subscriptions" AS PERMISSIVE FOR UPDATE TO public
  USING ((auth_uid = auth.uid()))
  WITH CHECK (((auth_uid = auth.uid()) AND (user_id = ( SELECT u.id
   FROM users u
  WHERE (u.auth_uid = auth.uid())))));
DROP POLICY IF EXISTS "query_perf_snapshot_admin" ON public."query_perf_snapshot";
CREATE POLICY "query_perf_snapshot_admin" ON public."query_perf_snapshot" AS PERMISSIVE FOR ALL TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)))
  WITH CHECK (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "raw_blobs_read" ON public."raw_blobs";
CREATE POLICY "raw_blobs_read" ON public."raw_blobs" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "raw_snapshot_artifacts_read" ON public."raw_snapshot_artifacts";
CREATE POLICY "raw_snapshot_artifacts_read" ON public."raw_snapshot_artifacts" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "raw_snapshots_read" ON public."raw_snapshots";
CREATE POLICY "raw_snapshots_read" ON public."raw_snapshots" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "records_delete" ON public."records";
CREATE POLICY "records_delete" ON public."records" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_can_delete_record(( SELECT auth.uid() AS uid), records.*));
DROP POLICY IF EXISTS "records_insert" ON public."records";
CREATE POLICY "records_insert" ON public."records" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_can_create_record(( SELECT auth.uid() AS uid), records.*));
DROP POLICY IF EXISTS "records_public_website_read" ON public."records";
CREATE POLICY "records_public_website_read" ON public."records" AS PERMISSIVE FOR SELECT TO "anon"
  USING (((model_id IN ( SELECT models.id
   FROM models
  WHERE (models.name = 'site_settings'::text))) OR ((model_id IN ( SELECT models.id
   FROM models
  WHERE (models.name = 'all_projects'::text))) AND (COALESCE(((data ->> 'is_public'::text))::boolean, false) = true)) OR ((model_id IN ( SELECT models.id
   FROM models
  WHERE (models.name = 'project_details'::text))) AND wassell_project_is_public((data ->> 'project_id'::text))) OR ((model_id IN ( SELECT wassell_public_lookup_model_ids.wassell_public_lookup_model_ids
   FROM wassell_public_lookup_model_ids() wassell_public_lookup_model_ids(wassell_public_lookup_model_ids))) AND wassell_is_public_lookup_target(id, model_id))));
DROP POLICY IF EXISTS "records_update" ON public."records";
CREATE POLICY "records_update" ON public."records" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_can_edit_record(( SELECT auth.uid() AS uid), records.*))
  WITH CHECK (wassell_can_edit_record(( SELECT auth.uid() AS uid), records.*));
DROP POLICY IF EXISTS "records_view" ON public."records";
CREATE POLICY "records_view" ON public."records" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (((model_id IN ( SELECT s.model_id
   FROM wassell_my_view_scope_all_models() s(model_id))) OR wassell_can_view_record(( SELECT auth.uid() AS uid), records.*)));
DROP POLICY IF EXISTS "reels_delete" ON public."reels";
CREATE POLICY "reels_delete" ON public."reels" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "reels_insert" ON public."reels";
CREATE POLICY "reels_insert" ON public."reels" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "reels_select" ON public."reels";
CREATE POLICY "reels_select" ON public."reels" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "reels_update" ON public."reels";
CREATE POLICY "reels_update" ON public."reels" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)))
  WITH CHECK (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "rega_lookup_jobs_owner_select" ON public."rega_lookup_jobs";
CREATE POLICY "rega_lookup_jobs_owner_select" ON public."rega_lookup_jobs" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING ((user_id = auth.uid()));
DROP POLICY IF EXISTS "frozen_delete" ON public."regions";
CREATE POLICY "frozen_delete" ON public."regions" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING ((wassell_can_edit_jsonb(( SELECT auth.uid() AS uid), 'd15a0001-0000-4000-8000-000000000001'::uuid, id, created_by_user_id, (jsonb_build_object('name_ar', name_ar, 'name_en', name_en, 'spl_region_id', spl_region_id, 'country_code', country_code, 'source', source, 'source_updated_at', (source_updated_at)::text, 'is_active', (is_active)::text, 'country_lookup', country_lookup) || COALESCE(custom_data, '{}'::jsonb))) AND wassell_user_has_action(( SELECT auth.uid() AS uid), 'd15a0001-0000-4000-8000-000000000001'::uuid, 'delete'::text)));
DROP POLICY IF EXISTS "frozen_insert" ON public."regions";
CREATE POLICY "frozen_insert" ON public."regions" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_user_has_action(( SELECT auth.uid() AS uid), 'd15a0001-0000-4000-8000-000000000001'::uuid, 'create'::text));
DROP POLICY IF EXISTS "frozen_update" ON public."regions";
CREATE POLICY "frozen_update" ON public."regions" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_can_edit_jsonb(( SELECT auth.uid() AS uid), 'd15a0001-0000-4000-8000-000000000001'::uuid, id, created_by_user_id, (jsonb_build_object('name_ar', name_ar, 'name_en', name_en, 'spl_region_id', spl_region_id, 'country_code', country_code, 'source', source, 'source_updated_at', (source_updated_at)::text, 'is_active', (is_active)::text, 'country_lookup', country_lookup) || COALESCE(custom_data, '{}'::jsonb))))
  WITH CHECK (wassell_can_edit_jsonb(( SELECT auth.uid() AS uid), 'd15a0001-0000-4000-8000-000000000001'::uuid, id, created_by_user_id, (jsonb_build_object('name_ar', name_ar, 'name_en', name_en, 'spl_region_id', spl_region_id, 'country_code', country_code, 'source', source, 'source_updated_at', (source_updated_at)::text, 'is_active', (is_active)::text, 'country_lookup', country_lookup) || COALESCE(custom_data, '{}'::jsonb))));
DROP POLICY IF EXISTS "frozen_view" ON public."regions";
CREATE POLICY "frozen_view" ON public."regions" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_can_view_jsonb(( SELECT auth.uid() AS uid), 'd15a0001-0000-4000-8000-000000000001'::uuid, id, created_by_user_id, (jsonb_build_object('name_ar', name_ar, 'name_en', name_en, 'spl_region_id', spl_region_id, 'country_code', country_code, 'source', source, 'source_updated_at', (source_updated_at)::text, 'is_active', (is_active)::text, 'country_lookup', country_lookup) || COALESCE(custom_data, '{}'::jsonb))));
DROP POLICY IF EXISTS "research_questions_delete" ON public."research_questions";
CREATE POLICY "research_questions_delete" ON public."research_questions" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "research_questions_insert" ON public."research_questions";
CREATE POLICY "research_questions_insert" ON public."research_questions" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "research_questions_select" ON public."research_questions";
CREATE POLICY "research_questions_select" ON public."research_questions" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "research_questions_update" ON public."research_questions";
CREATE POLICY "research_questions_update" ON public."research_questions" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING ((wassell_is_admin(( SELECT auth.uid() AS uid)) OR (answered_by = wassell_app_user_id(( SELECT auth.uid() AS uid)))))
  WITH CHECK ((wassell_is_admin(( SELECT auth.uid() AS uid)) OR (answered_by = wassell_app_user_id(( SELECT auth.uid() AS uid)))));
DROP POLICY IF EXISTS "role_capabilities_del" ON public."role_capabilities";
CREATE POLICY "role_capabilities_del" ON public."role_capabilities" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_mos_can('manage_roles'::text));
DROP POLICY IF EXISTS "role_capabilities_ins" ON public."role_capabilities";
CREATE POLICY "role_capabilities_ins" ON public."role_capabilities" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_mos_can('manage_roles'::text));
DROP POLICY IF EXISTS "role_capabilities_read" ON public."role_capabilities";
CREATE POLICY "role_capabilities_read" ON public."role_capabilities" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "roles_delete" ON public."roles";
CREATE POLICY "roles_delete" ON public."roles" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "roles_insert" ON public."roles";
CREATE POLICY "roles_insert" ON public."roles" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "roles_read" ON public."roles";
CREATE POLICY "roles_read" ON public."roles" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "roles_update" ON public."roles";
CREATE POLICY "roles_update" ON public."roles" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)))
  WITH CHECK (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "sales_call_campaign_settings_read" ON public."sales_call_campaign_settings";
CREATE POLICY "sales_call_campaign_settings_read" ON public."sales_call_campaign_settings" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "sales_campaign_leads_read" ON public."sales_campaign_leads";
CREATE POLICY "sales_campaign_leads_read" ON public."sales_campaign_leads" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING ((wassell_is_admin(( SELECT auth.uid() AS uid)) OR (wassell_app_user_id(( SELECT auth.uid() AS uid)) = ( SELECT s.agent_user_id
   FROM sales_call_campaign_settings s
  WHERE (s.id = 1)))));
DROP POLICY IF EXISTS "sales_experiments_select" ON public."sales_experiments";
CREATE POLICY "sales_experiments_select" ON public."sales_experiments" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "sales_experiments_write" ON public."sales_experiments";
CREATE POLICY "sales_experiments_write" ON public."sales_experiments" AS PERMISSIVE FOR ALL TO "authenticated"
  USING (wassell_is_admin(auth.uid()))
  WITH CHECK (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "sales_process_overrides_select" ON public."sales_process_overrides";
CREATE POLICY "sales_process_overrides_select" ON public."sales_process_overrides" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "sales_process_overrides_write" ON public."sales_process_overrides";
CREATE POLICY "sales_process_overrides_write" ON public."sales_process_overrides" AS PERMISSIVE FOR ALL TO "authenticated"
  USING (wassell_is_admin(auth.uid()))
  WITH CHECK (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "sales_process_versions_select" ON public."sales_process_versions";
CREATE POLICY "sales_process_versions_select" ON public."sales_process_versions" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "sales_process_versions_write" ON public."sales_process_versions";
CREATE POLICY "sales_process_versions_write" ON public."sales_process_versions" AS PERMISSIVE FOR ALL TO "authenticated"
  USING (wassell_is_admin(auth.uid()))
  WITH CHECK (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "sales_processes_select" ON public."sales_processes";
CREATE POLICY "sales_processes_select" ON public."sales_processes" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "sales_processes_write" ON public."sales_processes";
CREATE POLICY "sales_processes_write" ON public."sales_processes" AS PERMISSIVE FOR ALL TO "authenticated"
  USING (wassell_is_admin(auth.uid()))
  WITH CHECK (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "scheduled_whatsapp_jobs_owner_select" ON public."scheduled_whatsapp_jobs";
CREATE POLICY "scheduled_whatsapp_jobs_owner_select" ON public."scheduled_whatsapp_jobs" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING ((created_by_user_id = auth.uid()));
DROP POLICY IF EXISTS "schema_gap_events_read" ON public."schema_gap_events";
CREATE POLICY "schema_gap_events_read" ON public."schema_gap_events" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "shared_links_select" ON public."shared_links";
CREATE POLICY "shared_links_select" ON public."shared_links" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_can_access_file(file_id, 'edit'::text));
DROP POLICY IF EXISTS "shared_links_write" ON public."shared_links";
CREATE POLICY "shared_links_write" ON public."shared_links" AS PERMISSIVE FOR ALL TO "authenticated"
  USING (wassell_can_access_file(file_id, 'edit'::text))
  WITH CHECK (wassell_can_access_file(file_id, 'edit'::text));
DROP POLICY IF EXISTS "source_field_catalog_read" ON public."source_field_catalog";
CREATE POLICY "source_field_catalog_read" ON public."source_field_catalog" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "source_field_mappings_read" ON public."source_field_mappings";
CREATE POLICY "source_field_mappings_read" ON public."source_field_mappings" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "surface_access_del" ON public."surface_access";
CREATE POLICY "surface_access_del" ON public."surface_access" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_mos_can('manage_roles'::text));
DROP POLICY IF EXISTS "surface_access_ins" ON public."surface_access";
CREATE POLICY "surface_access_ins" ON public."surface_access" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_mos_can('manage_roles'::text));
DROP POLICY IF EXISTS "surface_access_read" ON public."surface_access";
CREATE POLICY "surface_access_read" ON public."surface_access" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "surface_access_upd" ON public."surface_access";
CREATE POLICY "surface_access_upd" ON public."surface_access" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_mos_can('manage_roles'::text))
  WITH CHECK (wassell_mos_can('manage_roles'::text));
DROP POLICY IF EXISTS "system_alerts_select" ON public."system_alerts";
CREATE POLICY "system_alerts_select" ON public."system_alerts" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "tracked_link_events_select" ON public."tracked_link_events";
CREATE POLICY "tracked_link_events_select" ON public."tracked_link_events" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING ((EXISTS ( SELECT 1
   FROM tracked_links l
  WHERE (l.id = tracked_link_events.link_id))));
DROP POLICY IF EXISTS "tracked_links_select" ON public."tracked_links";
CREATE POLICY "tracked_links_select" ON public."tracked_links" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (
CASE wassell_chat_scope_class()
    WHEN 'all'::text THEN true
    WHEN 'none'::text THEN false
    ELSE (EXISTS ( SELECT 1
       FROM records r
      WHERE (r.id = tracked_links.conversation_record_id)))
END);
DROP POLICY IF EXISTS "tg_select" ON public."translation_glossary";
CREATE POLICY "tg_select" ON public."translation_glossary" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "trv_select" ON public."translation_revisions";
CREATE POLICY "trv_select" ON public."translation_revisions" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (translation_visible(resource_kind, entity_id));
DROP POLICY IF EXISTS "tu_select" ON public."translation_units";
CREATE POLICY "tu_select" ON public."translation_units" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (translation_visible(resource_kind, entity_id));
DROP POLICY IF EXISTS "tv_select" ON public."translation_variants";
CREATE POLICY "tv_select" ON public."translation_variants" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (translation_visible(resource_kind, entity_id));
DROP POLICY IF EXISTS "users_delete" ON public."users";
CREATE POLICY "users_delete" ON public."users" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING ((wassell_is_admin(( SELECT auth.uid() AS uid)) OR (auth_uid = ( SELECT auth.uid() AS uid))));
DROP POLICY IF EXISTS "users_insert" ON public."users";
CREATE POLICY "users_insert" ON public."users" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK ((wassell_is_admin(( SELECT auth.uid() AS uid)) OR (auth_uid = ( SELECT auth.uid() AS uid))));
DROP POLICY IF EXISTS "users_read" ON public."users";
CREATE POLICY "users_read" ON public."users" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "users_update" ON public."users";
CREATE POLICY "users_update" ON public."users" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING ((wassell_is_admin(( SELECT auth.uid() AS uid)) OR (auth_uid = ( SELECT auth.uid() AS uid))))
  WITH CHECK ((wassell_is_admin(( SELECT auth.uid() AS uid)) OR (auth_uid = ( SELECT auth.uid() AS uid))));
DROP POLICY IF EXISTS "value_translations_select" ON public."value_translations";
CREATE POLICY "value_translations_select" ON public."value_translations" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "wa_agent_questions_select" ON public."wa_agent_questions";
CREATE POLICY "wa_agent_questions_select" ON public."wa_agent_questions" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (
CASE wassell_chat_scope_class()
    WHEN 'all'::text THEN true
    WHEN 'none'::text THEN false
    ELSE (EXISTS ( SELECT 1
       FROM records r
      WHERE (r.id = wa_agent_questions.conversation_record_id)))
END);
DROP POLICY IF EXISTS "wassel_documents_delete" ON public."wassel_documents";
CREATE POLICY "wassel_documents_delete" ON public."wassel_documents" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_can_access_file(file_id, 'edit'::text));
DROP POLICY IF EXISTS "wassel_documents_insert" ON public."wassel_documents";
CREATE POLICY "wassel_documents_insert" ON public."wassel_documents" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_can_access_file(file_id, 'edit'::text));
DROP POLICY IF EXISTS "wassel_documents_select" ON public."wassel_documents";
CREATE POLICY "wassel_documents_select" ON public."wassel_documents" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_can_access_file(file_id, 'view'::text));
DROP POLICY IF EXISTS "wassel_documents_update" ON public."wassel_documents";
CREATE POLICY "wassel_documents_update" ON public."wassel_documents" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_can_access_file(file_id, 'edit'::text))
  WITH CHECK (wassell_can_access_file(file_id, 'edit'::text));
DROP POLICY IF EXISTS "wassell_sales_config_read" ON public."wassell_sales_config";
CREATE POLICY "wassell_sales_config_read" ON public."wassell_sales_config" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "webhook_payloads_consume_update" ON public."webhook_payloads";
CREATE POLICY "webhook_payloads_consume_update" ON public."webhook_payloads" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (true)
  WITH CHECK (true);
DROP POLICY IF EXISTS "webhook_payloads_select" ON public."webhook_payloads";
CREATE POLICY "webhook_payloads_select" ON public."webhook_payloads" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "webhook_slugs_delete" ON public."webhook_slugs";
CREATE POLICY "webhook_slugs_delete" ON public."webhook_slugs" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "webhook_slugs_insert" ON public."webhook_slugs";
CREATE POLICY "webhook_slugs_insert" ON public."webhook_slugs" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "webhook_slugs_select" ON public."webhook_slugs";
CREATE POLICY "webhook_slugs_select" ON public."webhook_slugs" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "webhook_slugs_update" ON public."webhook_slugs";
CREATE POLICY "webhook_slugs_update" ON public."webhook_slugs" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)))
  WITH CHECK (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "whatsapp_ai_replies_select" ON public."whatsapp_ai_replies";
CREATE POLICY "whatsapp_ai_replies_select" ON public."whatsapp_ai_replies" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (
CASE wassell_chat_scope_class()
    WHEN 'all'::text THEN true
    WHEN 'none'::text THEN false
    ELSE (EXISTS ( SELECT 1
       FROM (records r
         JOIN models m ON (((m.id = r.model_id) AND (m.name = 'chats'::text))))
      WHERE ((r.data ->> 'wid'::text) = whatsapp_ai_replies.chat_wid)))
END);
DROP POLICY IF EXISTS "whatsapp_ai_sessions_select" ON public."whatsapp_ai_sessions";
CREATE POLICY "whatsapp_ai_sessions_select" ON public."whatsapp_ai_sessions" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (
CASE wassell_chat_scope_class()
    WHEN 'all'::text THEN true
    WHEN 'none'::text THEN false
    ELSE (EXISTS ( SELECT 1
       FROM (records r
         JOIN models m ON (((m.id = r.model_id) AND (m.name = 'chats'::text))))
      WHERE ((r.data ->> 'wid'::text) = whatsapp_ai_sessions.chat_wid)))
END);
DROP POLICY IF EXISTS "whatsapp_ai_settings_admin_write" ON public."whatsapp_ai_settings";
CREATE POLICY "whatsapp_ai_settings_admin_write" ON public."whatsapp_ai_settings" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_is_admin(auth.uid()))
  WITH CHECK (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "whatsapp_ai_settings_select" ON public."whatsapp_ai_settings";
CREATE POLICY "whatsapp_ai_settings_select" ON public."whatsapp_ai_settings" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "whatsapp_numbers_delete" ON public."whatsapp_numbers";
CREATE POLICY "whatsapp_numbers_delete" ON public."whatsapp_numbers" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "whatsapp_numbers_insert" ON public."whatsapp_numbers";
CREATE POLICY "whatsapp_numbers_insert" ON public."whatsapp_numbers" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "whatsapp_numbers_select" ON public."whatsapp_numbers";
CREATE POLICY "whatsapp_numbers_select" ON public."whatsapp_numbers" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "whatsapp_numbers_update" ON public."whatsapp_numbers";
CREATE POLICY "whatsapp_numbers_update" ON public."whatsapp_numbers" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)))
  WITH CHECK (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "whatsapp_send_budget_read" ON public."whatsapp_send_budget";
CREATE POLICY "whatsapp_send_budget_read" ON public."whatsapp_send_budget" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "workflow_action_emissions_admin_select" ON public."workflow_action_emissions";
CREATE POLICY "workflow_action_emissions_admin_select" ON public."workflow_action_emissions" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "workflow_capture_models_read" ON public."workflow_capture_models";
CREATE POLICY "workflow_capture_models_read" ON public."workflow_capture_models" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "workflow_groups_delete" ON public."workflow_groups";
CREATE POLICY "workflow_groups_delete" ON public."workflow_groups" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "workflow_groups_insert" ON public."workflow_groups";
CREATE POLICY "workflow_groups_insert" ON public."workflow_groups" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "workflow_groups_select" ON public."workflow_groups";
CREATE POLICY "workflow_groups_select" ON public."workflow_groups" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_can_view_workflows(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "workflow_groups_update" ON public."workflow_groups";
CREATE POLICY "workflow_groups_update" ON public."workflow_groups" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)))
  WITH CHECK (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "workflow_jobs_admin_select" ON public."workflow_jobs";
CREATE POLICY "workflow_jobs_admin_select" ON public."workflow_jobs" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_is_admin(auth.uid()));
DROP POLICY IF EXISTS "workflow_role_tasks_del" ON public."workflow_role_tasks";
CREATE POLICY "workflow_role_tasks_del" ON public."workflow_role_tasks" AS PERMISSIVE FOR DELETE TO public
  USING ((wassell_mos_can('assign'::text) AND (subject_table = ANY (ARRAY['mos_content'::text, 'mos_content_rows'::text]))));
DROP POLICY IF EXISTS "workflow_role_tasks_ins" ON public."workflow_role_tasks";
CREATE POLICY "workflow_role_tasks_ins" ON public."workflow_role_tasks" AS PERMISSIVE FOR INSERT TO public
  WITH CHECK ((wassell_mos_can('assign'::text) AND (subject_table = ANY (ARRAY['mos_content'::text, 'mos_content_rows'::text]))));
DROP POLICY IF EXISTS "workflow_role_tasks_read" ON public."workflow_role_tasks";
CREATE POLICY "workflow_role_tasks_read" ON public."workflow_role_tasks" AS PERMISSIVE FOR SELECT TO public
  USING ((wassell_mos_can('read'::text) AND (subject_table = ANY (ARRAY['mos_content'::text, 'mos_content_rows'::text]))));
DROP POLICY IF EXISTS "workflow_role_tasks_upd" ON public."workflow_role_tasks";
CREATE POLICY "workflow_role_tasks_upd" ON public."workflow_role_tasks" AS PERMISSIVE FOR UPDATE TO public
  USING ((wassell_mos_can('assign'::text) AND (subject_table = ANY (ARRAY['mos_content'::text, 'mos_content_rows'::text]))))
  WITH CHECK ((wassell_mos_can('assign'::text) AND (subject_table = ANY (ARRAY['mos_content'::text, 'mos_content_rows'::text]))));
DROP POLICY IF EXISTS "workflow_role_tasks_upd_own" ON public."workflow_role_tasks";
CREATE POLICY "workflow_role_tasks_upd_own" ON public."workflow_role_tasks" AS PERMISSIVE FOR UPDATE TO public
  USING (((assignee_user_id = wassell_app_user_id(auth.uid())) AND (subject_table = ANY (ARRAY['mos_content'::text, 'mos_content_rows'::text]))))
  WITH CHECK (((assignee_user_id = wassell_app_user_id(auth.uid())) AND (subject_table = ANY (ARRAY['mos_content'::text, 'mos_content_rows'::text]))));
DROP POLICY IF EXISTS "workflow_runs_delete" ON public."workflow_runs";
CREATE POLICY "workflow_runs_delete" ON public."workflow_runs" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "workflow_runs_insert" ON public."workflow_runs";
CREATE POLICY "workflow_runs_insert" ON public."workflow_runs" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (true);
DROP POLICY IF EXISTS "workflow_runs_modify" ON public."workflow_runs";
CREATE POLICY "workflow_runs_modify" ON public."workflow_runs" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)))
  WITH CHECK (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "workflow_runs_read" ON public."workflow_runs";
CREATE POLICY "workflow_runs_read" ON public."workflow_runs" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_can_view_workflows(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "workflow_versions_read" ON public."workflow_versions";
CREATE POLICY "workflow_versions_read" ON public."workflow_versions" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);
DROP POLICY IF EXISTS "workflows_delete" ON public."workflows";
CREATE POLICY "workflows_delete" ON public."workflows" AS PERMISSIVE FOR DELETE TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "workflows_insert" ON public."workflows";
CREATE POLICY "workflows_insert" ON public."workflows" AS PERMISSIVE FOR INSERT TO "authenticated"
  WITH CHECK (wassell_is_admin(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "workflows_role_path_delete" ON public."workflows";
CREATE POLICY "workflows_role_path_delete" ON public."workflows" AS PERMISSIVE FOR DELETE TO public
  USING (((kind = 'role_path'::text) AND wassell_mos_can('manage_roles'::text)));
DROP POLICY IF EXISTS "workflows_role_path_insert" ON public."workflows";
CREATE POLICY "workflows_role_path_insert" ON public."workflows" AS PERMISSIVE FOR INSERT TO public
  WITH CHECK (((kind = 'role_path'::text) AND wassell_mos_can('manage_roles'::text)));
DROP POLICY IF EXISTS "workflows_role_path_read" ON public."workflows";
CREATE POLICY "workflows_role_path_read" ON public."workflows" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (((kind = 'role_path'::text) AND wassell_mos_can('read'::text)));
DROP POLICY IF EXISTS "workflows_role_path_update" ON public."workflows";
CREATE POLICY "workflows_role_path_update" ON public."workflows" AS PERMISSIVE FOR UPDATE TO public
  USING (((kind = 'role_path'::text) AND wassell_mos_can('manage_roles'::text)))
  WITH CHECK (((kind = 'role_path'::text) AND wassell_mos_can('manage_roles'::text)));
DROP POLICY IF EXISTS "workflows_select" ON public."workflows";
CREATE POLICY "workflows_select" ON public."workflows" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (wassell_can_view_workflows(( SELECT auth.uid() AS uid)));
DROP POLICY IF EXISTS "workflows_update" ON public."workflows";
CREATE POLICY "workflows_update" ON public."workflows" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING (wassell_is_admin(( SELECT auth.uid() AS uid)))
  WITH CHECK (wassell_is_admin(( SELECT auth.uid() AS uid)));
CREATE SCHEMA IF NOT EXISTS alkhoyool_private;
REVOKE ALL ON SCHEMA alkhoyool_private FROM PUBLIC;
GRANT USAGE ON SCHEMA alkhoyool_private TO anon, authenticated, service_role;
CREATE OR REPLACE FUNCTION alkhoyool_private.is_authorized_actor()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO pg_catalog, public, pg_temp AS $actor$
SELECT EXISTS(SELECT 1 FROM public.users WHERE auth_uid = auth.uid() AND is_active);
$actor$;
REVOKE ALL ON FUNCTION alkhoyool_private.is_authorized_actor() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION alkhoyool_private.is_authorized_actor() TO anon, authenticated, service_role;
CREATE POLICY alkhoyool_account_boundary ON public."_backup_conflict_storm_kills" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."_backup_sv_pruned_reviews" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."_geo_boundary_stage" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."_geo_review_queue" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."_geo_uae_stage_boundaries" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."activity_log" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."ai_actions" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."ai_alert_settings" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."ai_automation_settings" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."ai_balance_alert_state" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."ai_balance_probe_runs" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."ai_chat_reviews" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."ai_credit_entries" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."ai_notifications" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."ai_price_book" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."ai_provider_accounts" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."ai_provider_balance_probes" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."ai_usage" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."ai_vendor_cost" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."aqar_listing_evidence" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."aqar_listing_extractions" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."assistant_recommendation_runs" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."audit_log" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."auto_id_counters" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."broker_portal_sends" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."broker_portals" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."call_logs" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."call_pref_audit" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."call_result_suggestions" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."careers_settings" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."chat_message_projects" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."chat_messages" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."chat_outcome_suggestions" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."chat_read_state" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."chat_status_log" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."cities" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."city_metro_groups" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."claude_jobs" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."claude_runner_lease" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."client_ai_changes" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."client_attributions" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."client_portal_registration_events" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."client_portal_registrations" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."client_pref_geometry" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."client_pref_proposals" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."client_project_interest" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."client_project_message_signals" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."client_sales_process_assignments" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."competitors" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."conflict_rate_samples" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."conflict_sweep_state" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."conflict_telemetry_buckets" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."creative_backfill_runs" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."data_migration_jobs" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."deck_jobs" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."district_aliases" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."district_boundaries" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."districts" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."document_comments" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."document_jobs" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."document_links" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."document_templates" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."document_versions" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."feature_flags" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."field_templates" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."file_access_settings" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."file_document_types" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."file_enrichment_jobs" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."file_enrichment_settings" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."file_link_dirty_targets" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."file_link_sources" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."file_links" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."file_metadata_provenance" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."file_permissions" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."file_preview_jobs" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."file_subjects" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."file_transcripts" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."file_views" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."file_vocabularies" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."files" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."fin_audit_events" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."fin_benchmark_observations" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."fin_benchmarks" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."fin_calculation_results" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."fin_calculation_runs" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."fin_cash_flows" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."fin_data_refresh_runs" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."fin_data_validation_issues" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."fin_income_sources" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."fin_manual_review_queue" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."fin_obligations" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."fin_preferences" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."fin_product_document_requirements" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."fin_product_eligibility_rules" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."fin_product_fee_rules" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."fin_product_match_results" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."fin_product_property_rules" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."fin_product_rate_versions" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."fin_product_versions" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."fin_products" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."fin_project_provider_approvals" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."fin_property_scenarios" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."fin_providers" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."fin_regulatory_rule_versions" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."fin_regulatory_rules" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."fin_scenario_applicants" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."fin_scenario_notes" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."fin_scenario_support" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."fin_scenarios" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."fin_source_records" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."fin_source_snapshots" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."fin_sources" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."fin_support_program_versions" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."fin_support_programs" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."fin_tax_rule_versions" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."fin_tax_rules" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."financing_banks" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."financing_products" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."financing_rates" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."financing_rules" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."financing_scenarios" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."folder_permissions" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."folders" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."generation_jobs" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."geo_boundaries" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."geo_element_aliases" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."geo_elements" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."geo_pref_backfill_jobs" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."geo_pref_calibration_batch" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."geo_pref_challenge_tags" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."geo_pref_checkpoints" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."geo_pref_evidence" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."geo_pref_gate_config" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."geo_pref_geometry" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."geo_pref_gold_split" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."geo_pref_labels" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."geo_pref_phenomenon_policy" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."geo_pref_proposals" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."geo_pref_relations" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."geo_pref_review_audit" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."geo_zone_overrides" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."geography_import_runs" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."haberchat_webhook_dlq" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."inbound_media_jobs" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."ingestion_items" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."ingestion_runs" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."job_application_rate" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."job_applications" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."listing_change_events" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."listing_change_review" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."listing_field_provenance" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."listing_mirror_settings" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."listing_points" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."listing_sources" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."market_benchmarks" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."market_demand_supply_benchmarks" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."market_listing_publish_ledger" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."market_listing_staging" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."market_listings" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."market_listings__basic_info_missing_keys" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."market_listings__features" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."marketing_notifications" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."marketing_operations" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."marketing_operations__facts" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."marketing_operations__sources" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."media_assets" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."metric_definitions" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."migration_prompts" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mirror_outbox" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_account_metrics" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_activity_goals" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_actor_configs" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_ad_attributions" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_ad_campaigns" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_ad_groups" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_ad_history" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_ads" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_advertiser_audit" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_approvals" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_artifact_types" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_asset_links" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_assets" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_campaign_corrections" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_campaign_events" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_campaign_members" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_campaign_status_history" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_campaign_summaries" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_campaigns" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_capacity_allocations" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_carousel_slides" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_channel_plans" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_collection_jobs" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_content_attributions" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_content_deliverables" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_content_embeddings" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_content_enrichment" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_content_item_pillars" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_content_items" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_content_media" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_content_pillars" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_content_platforms" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_content_posts" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_content_results" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_content_roles" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_content_saved_views" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_content_status_history" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_content_tasks" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_content_usage" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_content_versions" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_cv_cost_ledger" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_cv_dup_groups" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_cv_frames" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_cv_jobs" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_cv_shots" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_cv_videos" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_diagnostics" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_discovery_evidence" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_discovery_queries" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_discovery_runs" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_goal_measurements" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_goal_target_periods" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_goals" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_identity_candidates" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_ingestion_runs" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_initiative_projects" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_initiatives" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_insights" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_intelligence_actions" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_internal_campaign_members" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_internal_campaign_projects" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_internal_campaigns" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_landing_pages" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_lead_attributions" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_metric_daily" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_metric_snapshots" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_mgmt_alerts" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_mgmt_comments" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_notifications" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_observed_facts" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_ops_alerts" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_ops_heartbeats" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_org_platform_research" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_organizations" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_paid_ads" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_performance_snapshots" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_plan_projects" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_plan_strategy_links" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_plans" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_platform_campaigns" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_post_details" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_programs" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_project_coverage" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_project_marketing_state" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_project_organizations" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_providers" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_publications" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_raw_assets" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_raw_ingestions" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_review_decisions" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_reviews" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_role_grants" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_settings" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_share_of_voice" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_social_accounts" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_storage_cleanup_runs" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_strategy_versions" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_transcripts" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_video_details" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_video_frames" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_video_scenes" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_visual_text" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_workflow_steps" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mkt_workflow_templates" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."model_groups" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."model_view_sync_failures" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."model_views" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."models" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_account_metric_snapshots" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_ad_metrics_daily" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_ad_sets" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_asset_links" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_asset_record_links" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_assets" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_audiences" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_auto_assign_opt_out" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_campaign_events" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_campaign_executions" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_campaign_goals" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_campaign_plans" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_campaigns" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_caption_examples" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_comments" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_completion_events" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_content" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_content_approvals" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_content_events" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_content_plan" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_content_rows" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_content_types" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_content_versions" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_creative_derivatives" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_creative_jobs" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_creative_packages" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_creative_ratings" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_creative_refs" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_creative_slots" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_cutover_pause_manifest" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_design_examples" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_discipline_actions" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_execution_ads" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_execution_daily" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_goals" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_holidays" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_late_events" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_leaves" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_load_buckets" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_manual_tasks" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_measure_types" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_meta_sync_state" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_metric_snapshots" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_month_notes" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_month_template" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_perf_kpi_goals" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_perf_kpi_recipients" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_perf_kpi_results" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_perf_paid_monthly" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_perf_settings" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_platform_accounts" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_posting_targets" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_publications" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_publish_batches" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_ref_counters" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_refresh_cycles" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_reward_claims" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_rewards" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_role_load" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_role_sla" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_scene_references" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_scenes" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_script_drafts" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_script_feedback" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_script_jobs" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_script_recipes" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_settings" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_shoot_items" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_shoot_requests" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_step_effort" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_step_rules" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_task_reservations" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_task_series" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_user_capacity" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."mos_xp_ledger" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."next_action_backstop_state" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."notification_deliveries" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."notification_prefs" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."notification_rules" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."notifications" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."office_do_not_contact" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."office_outreach" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."office_outreach_settings" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."page_capture_manifest" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."pdf_compress_jobs" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."portal_email_otp_claims" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."portal_registration_jobs" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."posts" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."preference_presets" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."profiles" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."project_points" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."project_public_content" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."project_update_changes" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."project_update_code_hwm" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."project_update_groups" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."project_update_incomplete_notices" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."project_update_runs" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."project_update_settings" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."public_dashboard_rate_limit" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."push_builtin_settings" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."push_outbox" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."push_subscriptions" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."query_perf_snapshot" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."raw_blobs" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."raw_snapshot_artifacts" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."raw_snapshots" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."record_conflict_counters" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."record_save_blocks" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."records" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."reels" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."rega_lookup_jobs" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."regions" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."research_questions" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."role_capabilities" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."roles" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."sales_call_campaign_settings" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."sales_campaign_leads" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."sales_experiments" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."sales_process_overrides" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."sales_process_versions" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."sales_processes" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."scheduled_whatsapp_jobs" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."schema_gap_events" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."search_documents" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."session_conflict_counters" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."session_save_blocks" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."shared_links" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."social_file_settings" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."source_field_catalog" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."source_field_mappings" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."surface_access" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."system_alerts" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."tracked_link_events" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."tracked_links" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."translation_field_policies" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."translation_glossary" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."translation_history" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."translation_jobs" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."translation_memory" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."translation_resources" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."translation_revisions" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."translation_segments" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."translation_settings" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."translation_units" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."translation_variants" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."unit_pdf_jobs" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."unit_plan_checks" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."users" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."value_translations" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."visual_design_reads" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."wa_agent_conversations" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."wa_agent_questions" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."wa_agent_runs" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."wa_agent_turn_jobs" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."waha_session_remediation" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."wassel_documents" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."wassell_sales_config" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."webhook_payloads" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."webhook_slugs" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."website_publish_fields" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."whatsapp_ai_replies" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."whatsapp_ai_sessions" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."whatsapp_ai_settings" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."whatsapp_numbers" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."whatsapp_send_budget" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."workflow_action_emissions" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."workflow_capture_models" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."workflow_groups" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."workflow_jobs" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."workflow_role_tasks" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."workflow_runs" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."workflow_versions" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON public."workflows" AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
CREATE POLICY alkhoyool_account_boundary ON storage.objects AS RESTRICTIVE FOR ALL TO anon, authenticated USING ((SELECT alkhoyool_private.is_authorized_actor())) WITH CHECK ((SELECT alkhoyool_private.is_authorized_actor()));
