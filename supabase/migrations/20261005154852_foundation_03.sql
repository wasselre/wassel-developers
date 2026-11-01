-- ============================================================================
-- branch-bootstrap-03.sql — foreign keys
-- Generated offline from the reviewed schema/configuration capture.
-- Apply reviewed migration files in order to the bound Alkhoyool project only.
-- ============================================================================
SET check_function_bodies = off;
SET client_min_messages = warning;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='ai_actions_interest_id_fkey' AND conrelid='public.ai_actions'::regclass) THEN
    ALTER TABLE public."ai_actions" ADD CONSTRAINT "ai_actions_interest_id_fkey" FOREIGN KEY (interest_id) REFERENCES client_project_interest(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='ai_credit_entries_account_id_fkey' AND conrelid='public.ai_credit_entries'::regclass) THEN
    ALTER TABLE public."ai_credit_entries" ADD CONSTRAINT "ai_credit_entries_account_id_fkey" FOREIGN KEY (account_id) REFERENCES ai_provider_accounts(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='broker_portal_sends_portal_id_fkey' AND conrelid='public.broker_portal_sends'::regclass) THEN
    ALTER TABLE public."broker_portal_sends" ADD CONSTRAINT "broker_portal_sends_portal_id_fkey" FOREIGN KEY (portal_id) REFERENCES broker_portals(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='call_result_suggestions_call_record_id_fkey' AND conrelid='public.call_result_suggestions'::regclass) THEN
    ALTER TABLE public."call_result_suggestions" ADD CONSTRAINT "call_result_suggestions_call_record_id_fkey" FOREIGN KEY (call_record_id) REFERENCES records(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='cities_created_by_user_id_fkey' AND conrelid='public.cities'::regclass) THEN
    ALTER TABLE public."cities" ADD CONSTRAINT "cities_created_by_user_id_fkey" FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='client_attributions_ad_id_fkey' AND conrelid='public.client_attributions'::regclass) THEN
    ALTER TABLE public."client_attributions" ADD CONSTRAINT "client_attributions_ad_id_fkey" FOREIGN KEY (ad_id) REFERENCES mos_execution_ads(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='client_attributions_campaign_id_fkey' AND conrelid='public.client_attributions'::regclass) THEN
    ALTER TABLE public."client_attributions" ADD CONSTRAINT "client_attributions_campaign_id_fkey" FOREIGN KEY (campaign_id) REFERENCES mos_campaigns(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='client_attributions_created_by_user_id_fkey' AND conrelid='public.client_attributions'::regclass) THEN
    ALTER TABLE public."client_attributions" ADD CONSTRAINT "client_attributions_created_by_user_id_fkey" FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='client_attributions_execution_id_fkey' AND conrelid='public.client_attributions'::regclass) THEN
    ALTER TABLE public."client_attributions" ADD CONSTRAINT "client_attributions_execution_id_fkey" FOREIGN KEY (execution_id) REFERENCES mos_campaign_executions(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='client_attributions_supersedes_id_fkey' AND conrelid='public.client_attributions'::regclass) THEN
    ALTER TABLE public."client_attributions" ADD CONSTRAINT "client_attributions_supersedes_id_fkey" FOREIGN KEY (supersedes_id) REFERENCES client_attributions(id);
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='client_portal_registration_events_registration_id_fkey' AND conrelid='public.client_portal_registration_events'::regclass) THEN
    ALTER TABLE public."client_portal_registration_events" ADD CONSTRAINT "client_portal_registration_events_registration_id_fkey" FOREIGN KEY (registration_id) REFERENCES client_portal_registrations(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='client_pref_proposals_superseded_by_fkey' AND conrelid='public.client_pref_proposals'::regclass) THEN
    ALTER TABLE public."client_pref_proposals" ADD CONSTRAINT "client_pref_proposals_superseded_by_fkey" FOREIGN KEY (superseded_by) REFERENCES client_pref_proposals(id);
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='client_sales_process_assignments_sales_experiment_id_fkey' AND conrelid='public.client_sales_process_assignments'::regclass) THEN
    ALTER TABLE public."client_sales_process_assignments" ADD CONSTRAINT "client_sales_process_assignments_sales_experiment_id_fkey" FOREIGN KEY (sales_experiment_id) REFERENCES sales_experiments(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='client_sales_process_assignments_sales_process_id_fkey' AND conrelid='public.client_sales_process_assignments'::regclass) THEN
    ALTER TABLE public."client_sales_process_assignments" ADD CONSTRAINT "client_sales_process_assignments_sales_process_id_fkey" FOREIGN KEY (sales_process_id) REFERENCES sales_processes(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='client_sales_process_assignments_sales_process_version_id_fkey' AND conrelid='public.client_sales_process_assignments'::regclass) THEN
    ALTER TABLE public."client_sales_process_assignments" ADD CONSTRAINT "client_sales_process_assignments_sales_process_version_id_fkey" FOREIGN KEY (sales_process_version_id) REFERENCES sales_process_versions(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='competitors_created_by_fkey' AND conrelid='public.competitors'::regclass) THEN
    ALTER TABLE public."competitors" ADD CONSTRAINT "competitors_created_by_fkey" FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='data_migration_jobs_migration_record_id_fkey' AND conrelid='public.data_migration_jobs'::regclass) THEN
    ALTER TABLE public."data_migration_jobs" ADD CONSTRAINT "data_migration_jobs_migration_record_id_fkey" FOREIGN KEY (migration_record_id) REFERENCES records(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='deck_jobs_deck_record_id_fkey' AND conrelid='public.deck_jobs'::regclass) THEN
    ALTER TABLE public."deck_jobs" ADD CONSTRAINT "deck_jobs_deck_record_id_fkey" FOREIGN KEY (deck_record_id) REFERENCES records(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='districts_created_by_user_id_fkey' AND conrelid='public.districts'::regclass) THEN
    ALTER TABLE public."districts" ADD CONSTRAINT "districts_created_by_user_id_fkey" FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='document_comments_author_id_fkey' AND conrelid='public.document_comments'::regclass) THEN
    ALTER TABLE public."document_comments" ADD CONSTRAINT "document_comments_author_id_fkey" FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='document_comments_file_id_fkey' AND conrelid='public.document_comments'::regclass) THEN
    ALTER TABLE public."document_comments" ADD CONSTRAINT "document_comments_file_id_fkey" FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='document_comments_parent_id_fkey' AND conrelid='public.document_comments'::regclass) THEN
    ALTER TABLE public."document_comments" ADD CONSTRAINT "document_comments_parent_id_fkey" FOREIGN KEY (parent_id) REFERENCES document_comments(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='document_comments_resolved_by_user_id_fkey' AND conrelid='public.document_comments'::regclass) THEN
    ALTER TABLE public."document_comments" ADD CONSTRAINT "document_comments_resolved_by_user_id_fkey" FOREIGN KEY (resolved_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='document_jobs_owner_user_id_fkey' AND conrelid='public.document_jobs'::regclass) THEN
    ALTER TABLE public."document_jobs" ADD CONSTRAINT "document_jobs_owner_user_id_fkey" FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='document_jobs_result_file_id_fkey' AND conrelid='public.document_jobs'::regclass) THEN
    ALTER TABLE public."document_jobs" ADD CONSTRAINT "document_jobs_result_file_id_fkey" FOREIGN KEY (result_file_id) REFERENCES files(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='document_jobs_source_model_id_fkey' AND conrelid='public.document_jobs'::regclass) THEN
    ALTER TABLE public."document_jobs" ADD CONSTRAINT "document_jobs_source_model_id_fkey" FOREIGN KEY (source_model_id) REFERENCES models(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='document_jobs_target_folder_id_fkey' AND conrelid='public.document_jobs'::regclass) THEN
    ALTER TABLE public."document_jobs" ADD CONSTRAINT "document_jobs_target_folder_id_fkey" FOREIGN KEY (target_folder_id) REFERENCES folders(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='document_jobs_template_file_id_fkey' AND conrelid='public.document_jobs'::regclass) THEN
    ALTER TABLE public."document_jobs" ADD CONSTRAINT "document_jobs_template_file_id_fkey" FOREIGN KEY (template_file_id) REFERENCES files(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='document_jobs_template_id_fkey' AND conrelid='public.document_jobs'::regclass) THEN
    ALTER TABLE public."document_jobs" ADD CONSTRAINT "document_jobs_template_id_fkey" FOREIGN KEY (template_id) REFERENCES document_templates(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='document_links_created_by_user_id_fkey' AND conrelid='public.document_links'::regclass) THEN
    ALTER TABLE public."document_links" ADD CONSTRAINT "document_links_created_by_user_id_fkey" FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='document_links_file_id_fkey' AND conrelid='public.document_links'::regclass) THEN
    ALTER TABLE public."document_links" ADD CONSTRAINT "document_links_file_id_fkey" FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='document_links_model_id_fkey' AND conrelid='public.document_links'::regclass) THEN
    ALTER TABLE public."document_links" ADD CONSTRAINT "document_links_model_id_fkey" FOREIGN KEY (model_id) REFERENCES models(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='document_links_role_fk' AND conrelid='public.document_links'::regclass) THEN
    ALTER TABLE public."document_links" ADD CONSTRAINT "document_links_role_fk" FOREIGN KEY (role) REFERENCES file_document_types(value) ON UPDATE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='document_templates_created_by_user_id_fkey' AND conrelid='public.document_templates'::regclass) THEN
    ALTER TABLE public."document_templates" ADD CONSTRAINT "document_templates_created_by_user_id_fkey" FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='document_templates_file_id_fkey' AND conrelid='public.document_templates'::regclass) THEN
    ALTER TABLE public."document_templates" ADD CONSTRAINT "document_templates_file_id_fkey" FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='document_templates_model_id_fkey' AND conrelid='public.document_templates'::regclass) THEN
    ALTER TABLE public."document_templates" ADD CONSTRAINT "document_templates_model_id_fkey" FOREIGN KEY (model_id) REFERENCES models(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='document_versions_created_by_user_id_fkey' AND conrelid='public.document_versions'::regclass) THEN
    ALTER TABLE public."document_versions" ADD CONSTRAINT "document_versions_created_by_user_id_fkey" FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='document_versions_file_id_fkey' AND conrelid='public.document_versions'::regclass) THEN
    ALTER TABLE public."document_versions" ADD CONSTRAINT "document_versions_file_id_fkey" FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='file_enrichment_jobs_file_id_fkey' AND conrelid='public.file_enrichment_jobs'::regclass) THEN
    ALTER TABLE public."file_enrichment_jobs" ADD CONSTRAINT "file_enrichment_jobs_file_id_fkey" FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='file_link_sources_link_id_fkey' AND conrelid='public.file_link_sources'::regclass) THEN
    ALTER TABLE public."file_link_sources" ADD CONSTRAINT "file_link_sources_link_id_fkey" FOREIGN KEY (link_id) REFERENCES file_links(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='file_links_file_id_fkey' AND conrelid='public.file_links'::regclass) THEN
    ALTER TABLE public."file_links" ADD CONSTRAINT "file_links_file_id_fkey" FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='file_metadata_provenance_file_id_fkey' AND conrelid='public.file_metadata_provenance'::regclass) THEN
    ALTER TABLE public."file_metadata_provenance" ADD CONSTRAINT "file_metadata_provenance_file_id_fkey" FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='file_permissions_file_id_fkey' AND conrelid='public.file_permissions'::regclass) THEN
    ALTER TABLE public."file_permissions" ADD CONSTRAINT "file_permissions_file_id_fkey" FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='file_permissions_granted_by_user_id_fkey' AND conrelid='public.file_permissions'::regclass) THEN
    ALTER TABLE public."file_permissions" ADD CONSTRAINT "file_permissions_granted_by_user_id_fkey" FOREIGN KEY (granted_by_user_id) REFERENCES users(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='file_permissions_user_id_fkey' AND conrelid='public.file_permissions'::regclass) THEN
    ALTER TABLE public."file_permissions" ADD CONSTRAINT "file_permissions_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='file_preview_jobs_file_id_fkey' AND conrelid='public.file_preview_jobs'::regclass) THEN
    ALTER TABLE public."file_preview_jobs" ADD CONSTRAINT "file_preview_jobs_file_id_fkey" FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='file_subjects_file_id_fkey' AND conrelid='public.file_subjects'::regclass) THEN
    ALTER TABLE public."file_subjects" ADD CONSTRAINT "file_subjects_file_id_fkey" FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='file_subjects_subject_fkey' AND conrelid='public.file_subjects'::regclass) THEN
    ALTER TABLE public."file_subjects" ADD CONSTRAINT "file_subjects_subject_fkey" FOREIGN KEY (subject) REFERENCES file_document_types(value) ON UPDATE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='file_transcripts_file_id_fkey' AND conrelid='public.file_transcripts'::regclass) THEN
    ALTER TABLE public."file_transcripts" ADD CONSTRAINT "file_transcripts_file_id_fkey" FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='file_views_owner_user_id_fkey' AND conrelid='public.file_views'::regclass) THEN
    ALTER TABLE public."file_views" ADD CONSTRAINT "file_views_owner_user_id_fkey" FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='files_document_type_fk' AND conrelid='public.files'::regclass) THEN
    ALTER TABLE public."files" ADD CONSTRAINT "files_document_type_fk" FOREIGN KEY (document_type) REFERENCES file_document_types(value) ON UPDATE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='files_folder_id_fkey' AND conrelid='public.files'::regclass) THEN
    ALTER TABLE public."files" ADD CONSTRAINT "files_folder_id_fkey" FOREIGN KEY (folder_id) REFERENCES folders(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='files_model_id_fkey' AND conrelid='public.files'::regclass) THEN
    ALTER TABLE public."files" ADD CONSTRAINT "files_model_id_fkey" FOREIGN KEY (model_id) REFERENCES models(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='files_owner_user_fk' AND conrelid='public.files'::regclass) THEN
    ALTER TABLE public."files" ADD CONSTRAINT "files_owner_user_fk" FOREIGN KEY (owner_user_id) REFERENCES users(id);
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='files_uploaded_by_user_id_fkey' AND conrelid='public.files'::regclass) THEN
    ALTER TABLE public."files" ADD CONSTRAINT "files_uploaded_by_user_id_fkey" FOREIGN KEY (uploaded_by_user_id) REFERENCES users(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_audit_events_actor_user_id_fkey' AND conrelid='public.fin_audit_events'::regclass) THEN
    ALTER TABLE public."fin_audit_events" ADD CONSTRAINT "fin_audit_events_actor_user_id_fkey" FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_audit_events_scenario_id_fkey' AND conrelid='public.fin_audit_events'::regclass) THEN
    ALTER TABLE public."fin_audit_events" ADD CONSTRAINT "fin_audit_events_scenario_id_fkey" FOREIGN KEY (scenario_id) REFERENCES fin_scenarios(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_benchmark_observations_benchmark_id_fkey' AND conrelid='public.fin_benchmark_observations'::regclass) THEN
    ALTER TABLE public."fin_benchmark_observations" ADD CONSTRAINT "fin_benchmark_observations_benchmark_id_fkey" FOREIGN KEY (benchmark_id) REFERENCES fin_benchmarks(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_benchmark_observations_source_id_fkey' AND conrelid='public.fin_benchmark_observations'::regclass) THEN
    ALTER TABLE public."fin_benchmark_observations" ADD CONSTRAINT "fin_benchmark_observations_source_id_fkey" FOREIGN KEY (source_id) REFERENCES fin_sources(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_calculation_results_run_id_fkey' AND conrelid='public.fin_calculation_results'::regclass) THEN
    ALTER TABLE public."fin_calculation_results" ADD CONSTRAINT "fin_calculation_results_run_id_fkey" FOREIGN KEY (run_id) REFERENCES fin_calculation_runs(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_calculation_results_scenario_id_fkey' AND conrelid='public.fin_calculation_results'::regclass) THEN
    ALTER TABLE public."fin_calculation_results" ADD CONSTRAINT "fin_calculation_results_scenario_id_fkey" FOREIGN KEY (scenario_id) REFERENCES fin_scenarios(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_calculation_runs_created_by_user_id_fkey' AND conrelid='public.fin_calculation_runs'::regclass) THEN
    ALTER TABLE public."fin_calculation_runs" ADD CONSTRAINT "fin_calculation_runs_created_by_user_id_fkey" FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_calculation_runs_scenario_id_fkey' AND conrelid='public.fin_calculation_runs'::regclass) THEN
    ALTER TABLE public."fin_calculation_runs" ADD CONSTRAINT "fin_calculation_runs_scenario_id_fkey" FOREIGN KEY (scenario_id) REFERENCES fin_scenarios(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_cash_flows_match_result_id_fkey' AND conrelid='public.fin_cash_flows'::regclass) THEN
    ALTER TABLE public."fin_cash_flows" ADD CONSTRAINT "fin_cash_flows_match_result_id_fkey" FOREIGN KEY (match_result_id) REFERENCES fin_product_match_results(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_cash_flows_run_id_fkey' AND conrelid='public.fin_cash_flows'::regclass) THEN
    ALTER TABLE public."fin_cash_flows" ADD CONSTRAINT "fin_cash_flows_run_id_fkey" FOREIGN KEY (run_id) REFERENCES fin_calculation_runs(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_data_refresh_runs_triggered_by_user_id_fkey' AND conrelid='public.fin_data_refresh_runs'::regclass) THEN
    ALTER TABLE public."fin_data_refresh_runs" ADD CONSTRAINT "fin_data_refresh_runs_triggered_by_user_id_fkey" FOREIGN KEY (triggered_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_data_validation_issues_refresh_run_id_fkey' AND conrelid='public.fin_data_validation_issues'::regclass) THEN
    ALTER TABLE public."fin_data_validation_issues" ADD CONSTRAINT "fin_data_validation_issues_refresh_run_id_fkey" FOREIGN KEY (refresh_run_id) REFERENCES fin_data_refresh_runs(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_data_validation_issues_resolved_by_user_id_fkey' AND conrelid='public.fin_data_validation_issues'::regclass) THEN
    ALTER TABLE public."fin_data_validation_issues" ADD CONSTRAINT "fin_data_validation_issues_resolved_by_user_id_fkey" FOREIGN KEY (resolved_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_data_validation_issues_source_id_fkey' AND conrelid='public.fin_data_validation_issues'::regclass) THEN
    ALTER TABLE public."fin_data_validation_issues" ADD CONSTRAINT "fin_data_validation_issues_source_id_fkey" FOREIGN KEY (source_id) REFERENCES fin_sources(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_income_sources_applicant_id_fkey' AND conrelid='public.fin_income_sources'::regclass) THEN
    ALTER TABLE public."fin_income_sources" ADD CONSTRAINT "fin_income_sources_applicant_id_fkey" FOREIGN KEY (applicant_id) REFERENCES fin_scenario_applicants(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_income_sources_scenario_id_fkey' AND conrelid='public.fin_income_sources'::regclass) THEN
    ALTER TABLE public."fin_income_sources" ADD CONSTRAINT "fin_income_sources_scenario_id_fkey" FOREIGN KEY (scenario_id) REFERENCES fin_scenarios(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_manual_review_queue_decided_by_user_id_fkey' AND conrelid='public.fin_manual_review_queue'::regclass) THEN
    ALTER TABLE public."fin_manual_review_queue" ADD CONSTRAINT "fin_manual_review_queue_decided_by_user_id_fkey" FOREIGN KEY (decided_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_manual_review_queue_refresh_run_id_fkey' AND conrelid='public.fin_manual_review_queue'::regclass) THEN
    ALTER TABLE public."fin_manual_review_queue" ADD CONSTRAINT "fin_manual_review_queue_refresh_run_id_fkey" FOREIGN KEY (refresh_run_id) REFERENCES fin_data_refresh_runs(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_manual_review_queue_source_id_fkey' AND conrelid='public.fin_manual_review_queue'::regclass) THEN
    ALTER TABLE public."fin_manual_review_queue" ADD CONSTRAINT "fin_manual_review_queue_source_id_fkey" FOREIGN KEY (source_id) REFERENCES fin_sources(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_obligations_applicant_id_fkey' AND conrelid='public.fin_obligations'::regclass) THEN
    ALTER TABLE public."fin_obligations" ADD CONSTRAINT "fin_obligations_applicant_id_fkey" FOREIGN KEY (applicant_id) REFERENCES fin_scenario_applicants(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_obligations_provider_id_fkey' AND conrelid='public.fin_obligations'::regclass) THEN
    ALTER TABLE public."fin_obligations" ADD CONSTRAINT "fin_obligations_provider_id_fkey" FOREIGN KEY (provider_id) REFERENCES fin_providers(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_obligations_scenario_id_fkey' AND conrelid='public.fin_obligations'::regclass) THEN
    ALTER TABLE public."fin_obligations" ADD CONSTRAINT "fin_obligations_scenario_id_fkey" FOREIGN KEY (scenario_id) REFERENCES fin_scenarios(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_preferences_scenario_id_fkey' AND conrelid='public.fin_preferences'::regclass) THEN
    ALTER TABLE public."fin_preferences" ADD CONSTRAINT "fin_preferences_scenario_id_fkey" FOREIGN KEY (scenario_id) REFERENCES fin_scenarios(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_product_document_requirements_product_version_id_fkey' AND conrelid='public.fin_product_document_requirements'::regclass) THEN
    ALTER TABLE public."fin_product_document_requirements" ADD CONSTRAINT "fin_product_document_requirements_product_version_id_fkey" FOREIGN KEY (product_version_id) REFERENCES fin_product_versions(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_product_document_requirements_source_id_fkey' AND conrelid='public.fin_product_document_requirements'::regclass) THEN
    ALTER TABLE public."fin_product_document_requirements" ADD CONSTRAINT "fin_product_document_requirements_source_id_fkey" FOREIGN KEY (source_id) REFERENCES fin_sources(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_product_eligibility_rules_product_version_id_fkey' AND conrelid='public.fin_product_eligibility_rules'::regclass) THEN
    ALTER TABLE public."fin_product_eligibility_rules" ADD CONSTRAINT "fin_product_eligibility_rules_product_version_id_fkey" FOREIGN KEY (product_version_id) REFERENCES fin_product_versions(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_product_eligibility_rules_source_id_fkey' AND conrelid='public.fin_product_eligibility_rules'::regclass) THEN
    ALTER TABLE public."fin_product_eligibility_rules" ADD CONSTRAINT "fin_product_eligibility_rules_source_id_fkey" FOREIGN KEY (source_id) REFERENCES fin_sources(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_product_fee_rules_product_version_id_fkey' AND conrelid='public.fin_product_fee_rules'::regclass) THEN
    ALTER TABLE public."fin_product_fee_rules" ADD CONSTRAINT "fin_product_fee_rules_product_version_id_fkey" FOREIGN KEY (product_version_id) REFERENCES fin_product_versions(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_product_fee_rules_source_id_fkey' AND conrelid='public.fin_product_fee_rules'::regclass) THEN
    ALTER TABLE public."fin_product_fee_rules" ADD CONSTRAINT "fin_product_fee_rules_source_id_fkey" FOREIGN KEY (source_id) REFERENCES fin_sources(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_product_match_results_product_id_fkey' AND conrelid='public.fin_product_match_results'::regclass) THEN
    ALTER TABLE public."fin_product_match_results" ADD CONSTRAINT "fin_product_match_results_product_id_fkey" FOREIGN KEY (product_id) REFERENCES fin_products(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_product_match_results_product_version_id_fkey' AND conrelid='public.fin_product_match_results'::regclass) THEN
    ALTER TABLE public."fin_product_match_results" ADD CONSTRAINT "fin_product_match_results_product_version_id_fkey" FOREIGN KEY (product_version_id) REFERENCES fin_product_versions(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_product_match_results_provider_id_fkey' AND conrelid='public.fin_product_match_results'::regclass) THEN
    ALTER TABLE public."fin_product_match_results" ADD CONSTRAINT "fin_product_match_results_provider_id_fkey" FOREIGN KEY (provider_id) REFERENCES fin_providers(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_product_match_results_rate_version_id_fkey' AND conrelid='public.fin_product_match_results'::regclass) THEN
    ALTER TABLE public."fin_product_match_results" ADD CONSTRAINT "fin_product_match_results_rate_version_id_fkey" FOREIGN KEY (rate_version_id) REFERENCES fin_product_rate_versions(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_product_match_results_run_id_fkey' AND conrelid='public.fin_product_match_results'::regclass) THEN
    ALTER TABLE public."fin_product_match_results" ADD CONSTRAINT "fin_product_match_results_run_id_fkey" FOREIGN KEY (run_id) REFERENCES fin_calculation_runs(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_product_match_results_scenario_id_fkey' AND conrelid='public.fin_product_match_results'::regclass) THEN
    ALTER TABLE public."fin_product_match_results" ADD CONSTRAINT "fin_product_match_results_scenario_id_fkey" FOREIGN KEY (scenario_id) REFERENCES fin_scenarios(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_product_property_rules_product_version_id_fkey' AND conrelid='public.fin_product_property_rules'::regclass) THEN
    ALTER TABLE public."fin_product_property_rules" ADD CONSTRAINT "fin_product_property_rules_product_version_id_fkey" FOREIGN KEY (product_version_id) REFERENCES fin_product_versions(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_product_property_rules_source_id_fkey' AND conrelid='public.fin_product_property_rules'::regclass) THEN
    ALTER TABLE public."fin_product_property_rules" ADD CONSTRAINT "fin_product_property_rules_source_id_fkey" FOREIGN KEY (source_id) REFERENCES fin_sources(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_product_rate_versions_created_by_user_id_fkey' AND conrelid='public.fin_product_rate_versions'::regclass) THEN
    ALTER TABLE public."fin_product_rate_versions" ADD CONSTRAINT "fin_product_rate_versions_created_by_user_id_fkey" FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_product_rate_versions_product_id_fkey' AND conrelid='public.fin_product_rate_versions'::regclass) THEN
    ALTER TABLE public."fin_product_rate_versions" ADD CONSTRAINT "fin_product_rate_versions_product_id_fkey" FOREIGN KEY (product_id) REFERENCES fin_products(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_product_rate_versions_product_version_id_fkey' AND conrelid='public.fin_product_rate_versions'::regclass) THEN
    ALTER TABLE public."fin_product_rate_versions" ADD CONSTRAINT "fin_product_rate_versions_product_version_id_fkey" FOREIGN KEY (product_version_id) REFERENCES fin_product_versions(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_product_rate_versions_reviewed_by_user_id_fkey' AND conrelid='public.fin_product_rate_versions'::regclass) THEN
    ALTER TABLE public."fin_product_rate_versions" ADD CONSTRAINT "fin_product_rate_versions_reviewed_by_user_id_fkey" FOREIGN KEY (reviewed_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_product_rate_versions_source_id_fkey' AND conrelid='public.fin_product_rate_versions'::regclass) THEN
    ALTER TABLE public."fin_product_rate_versions" ADD CONSTRAINT "fin_product_rate_versions_source_id_fkey" FOREIGN KEY (source_id) REFERENCES fin_sources(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_rv_benchmark_fk' AND conrelid='public.fin_product_rate_versions'::regclass) THEN
    ALTER TABLE public."fin_product_rate_versions" ADD CONSTRAINT "fin_rv_benchmark_fk" FOREIGN KEY (benchmark_id) REFERENCES fin_benchmarks(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_product_versions_created_by_user_id_fkey' AND conrelid='public.fin_product_versions'::regclass) THEN
    ALTER TABLE public."fin_product_versions" ADD CONSTRAINT "fin_product_versions_created_by_user_id_fkey" FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_product_versions_overridden_from_version_id_fkey' AND conrelid='public.fin_product_versions'::regclass) THEN
    ALTER TABLE public."fin_product_versions" ADD CONSTRAINT "fin_product_versions_overridden_from_version_id_fkey" FOREIGN KEY (overridden_from_version_id) REFERENCES fin_product_versions(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_product_versions_product_id_fkey' AND conrelid='public.fin_product_versions'::regclass) THEN
    ALTER TABLE public."fin_product_versions" ADD CONSTRAINT "fin_product_versions_product_id_fkey" FOREIGN KEY (product_id) REFERENCES fin_products(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_product_versions_reviewed_by_user_id_fkey' AND conrelid='public.fin_product_versions'::regclass) THEN
    ALTER TABLE public."fin_product_versions" ADD CONSTRAINT "fin_product_versions_reviewed_by_user_id_fkey" FOREIGN KEY (reviewed_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_product_versions_source_id_fkey' AND conrelid='public.fin_product_versions'::regclass) THEN
    ALTER TABLE public."fin_product_versions" ADD CONSTRAINT "fin_product_versions_source_id_fkey" FOREIGN KEY (source_id) REFERENCES fin_sources(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_products_provider_id_fkey' AND conrelid='public.fin_products'::regclass) THEN
    ALTER TABLE public."fin_products" ADD CONSTRAINT "fin_products_provider_id_fkey" FOREIGN KEY (provider_id) REFERENCES fin_providers(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_project_provider_approvals_evidence_file_id_fkey' AND conrelid='public.fin_project_provider_approvals'::regclass) THEN
    ALTER TABLE public."fin_project_provider_approvals" ADD CONSTRAINT "fin_project_provider_approvals_evidence_file_id_fkey" FOREIGN KEY (evidence_file_id) REFERENCES files(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_project_provider_approvals_provider_id_fkey' AND conrelid='public.fin_project_provider_approvals'::regclass) THEN
    ALTER TABLE public."fin_project_provider_approvals" ADD CONSTRAINT "fin_project_provider_approvals_provider_id_fkey" FOREIGN KEY (provider_id) REFERENCES fin_providers(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_project_provider_approvals_recorded_by_user_id_fkey' AND conrelid='public.fin_project_provider_approvals'::regclass) THEN
    ALTER TABLE public."fin_project_provider_approvals" ADD CONSTRAINT "fin_project_provider_approvals_recorded_by_user_id_fkey" FOREIGN KEY (recorded_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_property_scenarios_scenario_id_fkey' AND conrelid='public.fin_property_scenarios'::regclass) THEN
    ALTER TABLE public."fin_property_scenarios" ADD CONSTRAINT "fin_property_scenarios_scenario_id_fkey" FOREIGN KEY (scenario_id) REFERENCES fin_scenarios(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_providers_license_source_id_fkey' AND conrelid='public.fin_providers'::regclass) THEN
    ALTER TABLE public."fin_providers" ADD CONSTRAINT "fin_providers_license_source_id_fkey" FOREIGN KEY (license_source_id) REFERENCES fin_sources(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_regulatory_rule_versions_created_by_user_id_fkey' AND conrelid='public.fin_regulatory_rule_versions'::regclass) THEN
    ALTER TABLE public."fin_regulatory_rule_versions" ADD CONSTRAINT "fin_regulatory_rule_versions_created_by_user_id_fkey" FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_regulatory_rule_versions_reviewed_by_user_id_fkey' AND conrelid='public.fin_regulatory_rule_versions'::regclass) THEN
    ALTER TABLE public."fin_regulatory_rule_versions" ADD CONSTRAINT "fin_regulatory_rule_versions_reviewed_by_user_id_fkey" FOREIGN KEY (reviewed_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_regulatory_rule_versions_rule_id_fkey' AND conrelid='public.fin_regulatory_rule_versions'::regclass) THEN
    ALTER TABLE public."fin_regulatory_rule_versions" ADD CONSTRAINT "fin_regulatory_rule_versions_rule_id_fkey" FOREIGN KEY (rule_id) REFERENCES fin_regulatory_rules(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_regulatory_rule_versions_source_id_fkey' AND conrelid='public.fin_regulatory_rule_versions'::regclass) THEN
    ALTER TABLE public."fin_regulatory_rule_versions" ADD CONSTRAINT "fin_regulatory_rule_versions_source_id_fkey" FOREIGN KEY (source_id) REFERENCES fin_sources(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_regulatory_rule_versions_supersedes_version_id_fkey' AND conrelid='public.fin_regulatory_rule_versions'::regclass) THEN
    ALTER TABLE public."fin_regulatory_rule_versions" ADD CONSTRAINT "fin_regulatory_rule_versions_supersedes_version_id_fkey" FOREIGN KEY (supersedes_version_id) REFERENCES fin_regulatory_rule_versions(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_scenario_applicants_salary_transfer_bank_provider_id_fkey' AND conrelid='public.fin_scenario_applicants'::regclass) THEN
    ALTER TABLE public."fin_scenario_applicants" ADD CONSTRAINT "fin_scenario_applicants_salary_transfer_bank_provider_id_fkey" FOREIGN KEY (salary_transfer_bank_provider_id) REFERENCES fin_providers(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_scenario_applicants_scenario_id_fkey' AND conrelid='public.fin_scenario_applicants'::regclass) THEN
    ALTER TABLE public."fin_scenario_applicants" ADD CONSTRAINT "fin_scenario_applicants_scenario_id_fkey" FOREIGN KEY (scenario_id) REFERENCES fin_scenarios(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_scenario_notes_author_user_id_fkey' AND conrelid='public.fin_scenario_notes'::regclass) THEN
    ALTER TABLE public."fin_scenario_notes" ADD CONSTRAINT "fin_scenario_notes_author_user_id_fkey" FOREIGN KEY (author_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_scenario_notes_scenario_id_fkey' AND conrelid='public.fin_scenario_notes'::regclass) THEN
    ALTER TABLE public."fin_scenario_notes" ADD CONSTRAINT "fin_scenario_notes_scenario_id_fkey" FOREIGN KEY (scenario_id) REFERENCES fin_scenarios(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_scenario_support_scenario_id_fkey' AND conrelid='public.fin_scenario_support'::regclass) THEN
    ALTER TABLE public."fin_scenario_support" ADD CONSTRAINT "fin_scenario_support_scenario_id_fkey" FOREIGN KEY (scenario_id) REFERENCES fin_scenarios(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_scenario_support_support_program_id_fkey' AND conrelid='public.fin_scenario_support'::regclass) THEN
    ALTER TABLE public."fin_scenario_support" ADD CONSTRAINT "fin_scenario_support_support_program_id_fkey" FOREIGN KEY (support_program_id) REFERENCES fin_support_programs(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_scenarios_assigned_specialist_user_id_fkey' AND conrelid='public.fin_scenarios'::regclass) THEN
    ALTER TABLE public."fin_scenarios" ADD CONSTRAINT "fin_scenarios_assigned_specialist_user_id_fkey" FOREIGN KEY (assigned_specialist_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_scenarios_client_model_id_fkey' AND conrelid='public.fin_scenarios'::regclass) THEN
    ALTER TABLE public."fin_scenarios" ADD CONSTRAINT "fin_scenarios_client_model_id_fkey" FOREIGN KEY (client_model_id) REFERENCES models(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_scenarios_consent_recorded_by_user_id_fkey' AND conrelid='public.fin_scenarios'::regclass) THEN
    ALTER TABLE public."fin_scenarios" ADD CONSTRAINT "fin_scenarios_consent_recorded_by_user_id_fkey" FOREIGN KEY (consent_recorded_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_scenarios_created_by_user_id_fkey' AND conrelid='public.fin_scenarios'::regclass) THEN
    ALTER TABLE public."fin_scenarios" ADD CONSTRAINT "fin_scenarios_created_by_user_id_fkey" FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_scenarios_duplicated_from_scenario_id_fkey' AND conrelid='public.fin_scenarios'::regclass) THEN
    ALTER TABLE public."fin_scenarios" ADD CONSTRAINT "fin_scenarios_duplicated_from_scenario_id_fkey" FOREIGN KEY (duplicated_from_scenario_id) REFERENCES fin_scenarios(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_scenarios_owner_user_id_fkey' AND conrelid='public.fin_scenarios'::regclass) THEN
    ALTER TABLE public."fin_scenarios" ADD CONSTRAINT "fin_scenarios_owner_user_id_fkey" FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_source_records_source_id_fkey' AND conrelid='public.fin_source_records'::regclass) THEN
    ALTER TABLE public."fin_source_records" ADD CONSTRAINT "fin_source_records_source_id_fkey" FOREIGN KEY (source_id) REFERENCES fin_sources(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_source_snapshots_source_id_fkey' AND conrelid='public.fin_source_snapshots'::regclass) THEN
    ALTER TABLE public."fin_source_snapshots" ADD CONSTRAINT "fin_source_snapshots_source_id_fkey" FOREIGN KEY (source_id) REFERENCES fin_sources(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_support_program_versions_program_id_fkey' AND conrelid='public.fin_support_program_versions'::regclass) THEN
    ALTER TABLE public."fin_support_program_versions" ADD CONSTRAINT "fin_support_program_versions_program_id_fkey" FOREIGN KEY (program_id) REFERENCES fin_support_programs(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_support_program_versions_reviewed_by_user_id_fkey' AND conrelid='public.fin_support_program_versions'::regclass) THEN
    ALTER TABLE public."fin_support_program_versions" ADD CONSTRAINT "fin_support_program_versions_reviewed_by_user_id_fkey" FOREIGN KEY (reviewed_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_support_program_versions_source_id_fkey' AND conrelid='public.fin_support_program_versions'::regclass) THEN
    ALTER TABLE public."fin_support_program_versions" ADD CONSTRAINT "fin_support_program_versions_source_id_fkey" FOREIGN KEY (source_id) REFERENCES fin_sources(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_tax_rule_versions_reviewed_by_user_id_fkey' AND conrelid='public.fin_tax_rule_versions'::regclass) THEN
    ALTER TABLE public."fin_tax_rule_versions" ADD CONSTRAINT "fin_tax_rule_versions_reviewed_by_user_id_fkey" FOREIGN KEY (reviewed_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_tax_rule_versions_source_id_fkey' AND conrelid='public.fin_tax_rule_versions'::regclass) THEN
    ALTER TABLE public."fin_tax_rule_versions" ADD CONSTRAINT "fin_tax_rule_versions_source_id_fkey" FOREIGN KEY (source_id) REFERENCES fin_sources(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fin_tax_rule_versions_tax_rule_id_fkey' AND conrelid='public.fin_tax_rule_versions'::regclass) THEN
    ALTER TABLE public."fin_tax_rule_versions" ADD CONSTRAINT "fin_tax_rule_versions_tax_rule_id_fkey" FOREIGN KEY (tax_rule_id) REFERENCES fin_tax_rules(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='financing_rates_created_by_user_id_fkey' AND conrelid='public.financing_rates'::regclass) THEN
    ALTER TABLE public."financing_rates" ADD CONSTRAINT "financing_rates_created_by_user_id_fkey" FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='financing_rates_product_id_fkey' AND conrelid='public.financing_rates'::regclass) THEN
    ALTER TABLE public."financing_rates" ADD CONSTRAINT "financing_rates_product_id_fkey" FOREIGN KEY (product_id) REFERENCES financing_products(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='financing_scenarios_assigned_user_id_fkey' AND conrelid='public.financing_scenarios'::regclass) THEN
    ALTER TABLE public."financing_scenarios" ADD CONSTRAINT "financing_scenarios_assigned_user_id_fkey" FOREIGN KEY (assigned_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='financing_scenarios_consent_recorded_by_user_id_fkey' AND conrelid='public.financing_scenarios'::regclass) THEN
    ALTER TABLE public."financing_scenarios" ADD CONSTRAINT "financing_scenarios_consent_recorded_by_user_id_fkey" FOREIGN KEY (consent_recorded_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='financing_scenarios_created_by_user_id_fkey' AND conrelid='public.financing_scenarios'::regclass) THEN
    ALTER TABLE public."financing_scenarios" ADD CONSTRAINT "financing_scenarios_created_by_user_id_fkey" FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='financing_scenarios_owner_user_id_fkey' AND conrelid='public.financing_scenarios'::regclass) THEN
    ALTER TABLE public."financing_scenarios" ADD CONSTRAINT "financing_scenarios_owner_user_id_fkey" FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='financing_scenarios_selected_product_id_fkey' AND conrelid='public.financing_scenarios'::regclass) THEN
    ALTER TABLE public."financing_scenarios" ADD CONSTRAINT "financing_scenarios_selected_product_id_fkey" FOREIGN KEY (selected_product_id) REFERENCES financing_products(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='folder_permissions_folder_id_fkey' AND conrelid='public.folder_permissions'::regclass) THEN
    ALTER TABLE public."folder_permissions" ADD CONSTRAINT "folder_permissions_folder_id_fkey" FOREIGN KEY (folder_id) REFERENCES folders(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='folder_permissions_granted_by_user_id_fkey' AND conrelid='public.folder_permissions'::regclass) THEN
    ALTER TABLE public."folder_permissions" ADD CONSTRAINT "folder_permissions_granted_by_user_id_fkey" FOREIGN KEY (granted_by_user_id) REFERENCES users(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='folder_permissions_user_id_fkey' AND conrelid='public.folder_permissions'::regclass) THEN
    ALTER TABLE public."folder_permissions" ADD CONSTRAINT "folder_permissions_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='folders_created_by_user_id_fkey' AND conrelid='public.folders'::regclass) THEN
    ALTER TABLE public."folders" ADD CONSTRAINT "folders_created_by_user_id_fkey" FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='folders_parent_folder_id_fkey' AND conrelid='public.folders'::regclass) THEN
    ALTER TABLE public."folders" ADD CONSTRAINT "folders_parent_folder_id_fkey" FOREIGN KEY (parent_folder_id) REFERENCES folders(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='geo_element_aliases_element_id_fkey' AND conrelid='public.geo_element_aliases'::regclass) THEN
    ALTER TABLE public."geo_element_aliases" ADD CONSTRAINT "geo_element_aliases_element_id_fkey" FOREIGN KEY (element_id) REFERENCES geo_elements(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='geo_pref_labels_batch_id_fkey' AND conrelid='public.geo_pref_labels'::regclass) THEN
    ALTER TABLE public."geo_pref_labels" ADD CONSTRAINT "geo_pref_labels_batch_id_fkey" FOREIGN KEY (batch_id) REFERENCES geo_pref_calibration_batch(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='geo_pref_proposals_checkpoint_id_fkey' AND conrelid='public.geo_pref_proposals'::regclass) THEN
    ALTER TABLE public."geo_pref_proposals" ADD CONSTRAINT "geo_pref_proposals_checkpoint_id_fkey" FOREIGN KEY (checkpoint_id) REFERENCES geo_pref_checkpoints(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='geo_pref_review_audit_proposal_id_fkey' AND conrelid='public.geo_pref_review_audit'::regclass) THEN
    ALTER TABLE public."geo_pref_review_audit" ADD CONSTRAINT "geo_pref_review_audit_proposal_id_fkey" FOREIGN KEY (proposal_id) REFERENCES geo_pref_proposals(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='ingestion_items_content_hash_fkey' AND conrelid='public.ingestion_items'::regclass) THEN
    ALTER TABLE public."ingestion_items" ADD CONSTRAINT "ingestion_items_content_hash_fkey" FOREIGN KEY (content_hash) REFERENCES raw_blobs(content_hash) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='ingestion_items_run_id_fkey' AND conrelid='public.ingestion_items'::regclass) THEN
    ALTER TABLE public."ingestion_items" ADD CONSTRAINT "ingestion_items_run_id_fkey" FOREIGN KEY (run_id) REFERENCES ingestion_runs(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='ingestion_items_snapshot_id_fkey' AND conrelid='public.ingestion_items'::regclass) THEN
    ALTER TABLE public."ingestion_items" ADD CONSTRAINT "ingestion_items_snapshot_id_fkey" FOREIGN KEY (snapshot_id) REFERENCES raw_snapshots(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='ingestion_items_source_fkey' AND conrelid='public.ingestion_items'::regclass) THEN
    ALTER TABLE public."ingestion_items" ADD CONSTRAINT "ingestion_items_source_fkey" FOREIGN KEY (source) REFERENCES listing_sources(source_key) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='ingestion_runs_source_fkey' AND conrelid='public.ingestion_runs'::regclass) THEN
    ALTER TABLE public."ingestion_runs" ADD CONSTRAINT "ingestion_runs_source_fkey" FOREIGN KEY (source) REFERENCES listing_sources(source_key) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='listing_change_events_raw_snapshot_id_fkey' AND conrelid='public.listing_change_events'::regclass) THEN
    ALTER TABLE public."listing_change_events" ADD CONSTRAINT "listing_change_events_raw_snapshot_id_fkey" FOREIGN KEY (raw_snapshot_id) REFERENCES raw_snapshots(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='listing_change_review_snapshot_id_fkey' AND conrelid='public.listing_change_review'::regclass) THEN
    ALTER TABLE public."listing_change_review" ADD CONSTRAINT "listing_change_review_snapshot_id_fkey" FOREIGN KEY (snapshot_id) REFERENCES raw_snapshots(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='listing_field_provenance_record_id_fkey' AND conrelid='public.listing_field_provenance'::regclass) THEN
    ALTER TABLE public."listing_field_provenance" ADD CONSTRAINT "listing_field_provenance_record_id_fkey" FOREIGN KEY (record_id) REFERENCES market_listings(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='market_listings_created_by_user_id_fkey' AND conrelid='public.market_listings'::regclass) THEN
    ALTER TABLE public."market_listings" ADD CONSTRAINT "market_listings_created_by_user_id_fkey" FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='market_listings__basic_info_missing_keys_record_id_fkey' AND conrelid='public.market_listings__basic_info_missing_keys'::regclass) THEN
    ALTER TABLE public."market_listings__basic_info_missing_keys" ADD CONSTRAINT "market_listings__basic_info_missing_keys_record_id_fkey" FOREIGN KEY (record_id) REFERENCES market_listings(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='market_listings__features_record_id_fkey' AND conrelid='public.market_listings__features'::regclass) THEN
    ALTER TABLE public."market_listings__features" ADD CONSTRAINT "market_listings__features_record_id_fkey" FOREIGN KEY (record_id) REFERENCES market_listings(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='marketing_notifications_user_id_fkey' AND conrelid='public.marketing_notifications'::regclass) THEN
    ALTER TABLE public."marketing_notifications" ADD CONSTRAINT "marketing_notifications_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='marketing_operations_created_by_user_id_fkey' AND conrelid='public.marketing_operations'::regclass) THEN
    ALTER TABLE public."marketing_operations" ADD CONSTRAINT "marketing_operations_created_by_user_id_fkey" FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='marketing_operations__facts_record_id_fkey' AND conrelid='public.marketing_operations__facts'::regclass) THEN
    ALTER TABLE public."marketing_operations__facts" ADD CONSTRAINT "marketing_operations__facts_record_id_fkey" FOREIGN KEY (record_id) REFERENCES marketing_operations(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='marketing_operations__sources_record_id_fkey' AND conrelid='public.marketing_operations__sources'::regclass) THEN
    ALTER TABLE public."marketing_operations__sources" ADD CONSTRAINT "marketing_operations__sources_record_id_fkey" FOREIGN KEY (record_id) REFERENCES marketing_operations(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='media_assets_source_session_id_fkey' AND conrelid='public.media_assets'::regclass) THEN
    ALTER TABLE public."media_assets" ADD CONSTRAINT "media_assets_source_session_id_fkey" FOREIGN KEY (source_session_id) REFERENCES records(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mirror_outbox_record_id_fkey' AND conrelid='public.mirror_outbox'::regclass) THEN
    ALTER TABLE public."mirror_outbox" ADD CONSTRAINT "mirror_outbox_record_id_fkey" FOREIGN KEY (record_id) REFERENCES market_listings(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_account_metrics_social_account_id_fkey' AND conrelid='public.mkt_account_metrics'::regclass) THEN
    ALTER TABLE public."mkt_account_metrics" ADD CONSTRAINT "mkt_account_metrics_social_account_id_fkey" FOREIGN KEY (social_account_id) REFERENCES mkt_social_accounts(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_activity_goals_campaign_id_fkey' AND conrelid='public.mkt_activity_goals'::regclass) THEN
    ALTER TABLE public."mkt_activity_goals" ADD CONSTRAINT "mkt_activity_goals_campaign_id_fkey" FOREIGN KEY (campaign_id) REFERENCES mkt_internal_campaigns(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_activity_goals_goal_id_fkey' AND conrelid='public.mkt_activity_goals'::regclass) THEN
    ALTER TABLE public."mkt_activity_goals" ADD CONSTRAINT "mkt_activity_goals_goal_id_fkey" FOREIGN KEY (goal_id) REFERENCES mkt_goals(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_activity_goals_initiative_id_fkey' AND conrelid='public.mkt_activity_goals'::regclass) THEN
    ALTER TABLE public."mkt_activity_goals" ADD CONSTRAINT "mkt_activity_goals_initiative_id_fkey" FOREIGN KEY (initiative_id) REFERENCES mkt_initiatives(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_activity_goals_program_id_fkey' AND conrelid='public.mkt_activity_goals'::regclass) THEN
    ALTER TABLE public."mkt_activity_goals" ADD CONSTRAINT "mkt_activity_goals_program_id_fkey" FOREIGN KEY (program_id) REFERENCES mkt_programs(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_ad_attributions_paid_ad_id_fkey' AND conrelid='public.mkt_ad_attributions'::regclass) THEN
    ALTER TABLE public."mkt_ad_attributions" ADD CONSTRAINT "mkt_ad_attributions_paid_ad_id_fkey" FOREIGN KEY (paid_ad_id) REFERENCES mkt_paid_ads(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_ad_campaigns_org_fk' AND conrelid='public.mkt_ad_campaigns'::regclass) THEN
    ALTER TABLE public."mkt_ad_campaigns" ADD CONSTRAINT "mkt_ad_campaigns_org_fk" FOREIGN KEY (organization_id) REFERENCES mkt_organizations(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_ad_groups_platform_campaign_id_fkey' AND conrelid='public.mkt_ad_groups'::regclass) THEN
    ALTER TABLE public."mkt_ad_groups" ADD CONSTRAINT "mkt_ad_groups_platform_campaign_id_fkey" FOREIGN KEY (platform_campaign_id) REFERENCES mkt_platform_campaigns(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_ad_history_paid_ad_id_fkey' AND conrelid='public.mkt_ad_history'::regclass) THEN
    ALTER TABLE public."mkt_ad_history" ADD CONSTRAINT "mkt_ad_history_paid_ad_id_fkey" FOREIGN KEY (paid_ad_id) REFERENCES mkt_paid_ads(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_ads_ad_group_id_fkey' AND conrelid='public.mkt_ads'::regclass) THEN
    ALTER TABLE public."mkt_ads" ADD CONSTRAINT "mkt_ads_ad_group_id_fkey" FOREIGN KEY (ad_group_id) REFERENCES mkt_ad_groups(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_ads_content_item_id_fkey' AND conrelid='public.mkt_ads'::regclass) THEN
    ALTER TABLE public."mkt_ads" ADD CONSTRAINT "mkt_ads_content_item_id_fkey" FOREIGN KEY (content_item_id) REFERENCES mkt_content_items(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_approvals_reviewer_user_id_fkey' AND conrelid='public.mkt_approvals'::regclass) THEN
    ALTER TABLE public."mkt_approvals" ADD CONSTRAINT "mkt_approvals_reviewer_user_id_fkey" FOREIGN KEY (reviewer_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_approvals_version_id_fkey' AND conrelid='public.mkt_approvals'::regclass) THEN
    ALTER TABLE public."mkt_approvals" ADD CONSTRAINT "mkt_approvals_version_id_fkey" FOREIGN KEY (version_id) REFERENCES mkt_content_versions(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_asset_links_asset_id_fkey' AND conrelid='public.mkt_asset_links'::regclass) THEN
    ALTER TABLE public."mkt_asset_links" ADD CONSTRAINT "mkt_asset_links_asset_id_fkey" FOREIGN KEY (asset_id) REFERENCES mkt_raw_assets(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_asset_links_created_by_user_id_fkey' AND conrelid='public.mkt_asset_links'::regclass) THEN
    ALTER TABLE public."mkt_asset_links" ADD CONSTRAINT "mkt_asset_links_created_by_user_id_fkey" FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_campaign_events_campaign_id_fkey' AND conrelid='public.mkt_campaign_events'::regclass) THEN
    ALTER TABLE public."mkt_campaign_events" ADD CONSTRAINT "mkt_campaign_events_campaign_id_fkey" FOREIGN KEY (campaign_id) REFERENCES mkt_campaigns(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_campaign_members_campaign_id_fkey' AND conrelid='public.mkt_campaign_members'::regclass) THEN
    ALTER TABLE public."mkt_campaign_members" ADD CONSTRAINT "mkt_campaign_members_campaign_id_fkey" FOREIGN KEY (campaign_id) REFERENCES mkt_campaigns(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_campaign_members_content_post_id_fkey' AND conrelid='public.mkt_campaign_members'::regclass) THEN
    ALTER TABLE public."mkt_campaign_members" ADD CONSTRAINT "mkt_campaign_members_content_post_id_fkey" FOREIGN KEY (content_post_id) REFERENCES mkt_content_posts(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_campaign_members_paid_ad_id_fkey' AND conrelid='public.mkt_campaign_members'::regclass) THEN
    ALTER TABLE public."mkt_campaign_members" ADD CONSTRAINT "mkt_campaign_members_paid_ad_id_fkey" FOREIGN KEY (paid_ad_id) REFERENCES mkt_paid_ads(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_campaign_status_history_campaign_id_fkey' AND conrelid='public.mkt_campaign_status_history'::regclass) THEN
    ALTER TABLE public."mkt_campaign_status_history" ADD CONSTRAINT "mkt_campaign_status_history_campaign_id_fkey" FOREIGN KEY (campaign_id) REFERENCES mkt_internal_campaigns(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_campaign_status_history_changed_by_user_id_fkey' AND conrelid='public.mkt_campaign_status_history'::regclass) THEN
    ALTER TABLE public."mkt_campaign_status_history" ADD CONSTRAINT "mkt_campaign_status_history_changed_by_user_id_fkey" FOREIGN KEY (changed_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_campaign_summaries_campaign_id_fkey' AND conrelid='public.mkt_campaign_summaries'::regclass) THEN
    ALTER TABLE public."mkt_campaign_summaries" ADD CONSTRAINT "mkt_campaign_summaries_campaign_id_fkey" FOREIGN KEY (campaign_id) REFERENCES mkt_campaigns(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_campaign_summaries_org_fk' AND conrelid='public.mkt_campaign_summaries'::regclass) THEN
    ALTER TABLE public."mkt_campaign_summaries" ADD CONSTRAINT "mkt_campaign_summaries_org_fk" FOREIGN KEY (organization_id) REFERENCES mkt_organizations(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_campaigns_org_fk' AND conrelid='public.mkt_campaigns'::regclass) THEN
    ALTER TABLE public."mkt_campaigns" ADD CONSTRAINT "mkt_campaigns_org_fk" FOREIGN KEY (organization_id) REFERENCES mkt_organizations(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_capacity_allocations_campaign_id_fkey' AND conrelid='public.mkt_capacity_allocations'::regclass) THEN
    ALTER TABLE public."mkt_capacity_allocations" ADD CONSTRAINT "mkt_capacity_allocations_campaign_id_fkey" FOREIGN KEY (campaign_id) REFERENCES mkt_internal_campaigns(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_capacity_allocations_channel_plan_id_fkey' AND conrelid='public.mkt_capacity_allocations'::regclass) THEN
    ALTER TABLE public."mkt_capacity_allocations" ADD CONSTRAINT "mkt_capacity_allocations_channel_plan_id_fkey" FOREIGN KEY (channel_plan_id) REFERENCES mkt_channel_plans(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_capacity_allocations_created_by_user_id_fkey' AND conrelid='public.mkt_capacity_allocations'::regclass) THEN
    ALTER TABLE public."mkt_capacity_allocations" ADD CONSTRAINT "mkt_capacity_allocations_created_by_user_id_fkey" FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_capacity_allocations_program_id_fkey' AND conrelid='public.mkt_capacity_allocations'::regclass) THEN
    ALTER TABLE public."mkt_capacity_allocations" ADD CONSTRAINT "mkt_capacity_allocations_program_id_fkey" FOREIGN KEY (program_id) REFERENCES mkt_programs(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_carousel_slides_assigned_user_id_fkey' AND conrelid='public.mkt_carousel_slides'::regclass) THEN
    ALTER TABLE public."mkt_carousel_slides" ADD CONSTRAINT "mkt_carousel_slides_assigned_user_id_fkey" FOREIGN KEY (assigned_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_carousel_slides_content_item_id_fkey' AND conrelid='public.mkt_carousel_slides'::regclass) THEN
    ALTER TABLE public."mkt_carousel_slides" ADD CONSTRAINT "mkt_carousel_slides_content_item_id_fkey" FOREIGN KEY (content_item_id) REFERENCES mkt_content_items(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_carousel_slides_deliverable_id_fkey' AND conrelid='public.mkt_carousel_slides'::regclass) THEN
    ALTER TABLE public."mkt_carousel_slides" ADD CONSTRAINT "mkt_carousel_slides_deliverable_id_fkey" FOREIGN KEY (deliverable_id) REFERENCES mkt_content_deliverables(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_carousel_slides_raw_asset_fk' AND conrelid='public.mkt_carousel_slides'::regclass) THEN
    ALTER TABLE public."mkt_carousel_slides" ADD CONSTRAINT "mkt_carousel_slides_raw_asset_fk" FOREIGN KEY (raw_asset_id) REFERENCES mkt_raw_assets(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_channel_plans_created_by_user_id_fkey' AND conrelid='public.mkt_channel_plans'::regclass) THEN
    ALTER TABLE public."mkt_channel_plans" ADD CONSTRAINT "mkt_channel_plans_created_by_user_id_fkey" FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_channel_plans_plan_id_fkey' AND conrelid='public.mkt_channel_plans'::regclass) THEN
    ALTER TABLE public."mkt_channel_plans" ADD CONSTRAINT "mkt_channel_plans_plan_id_fkey" FOREIGN KEY (plan_id) REFERENCES mkt_plans(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_collection_jobs_fallback_of_fkey' AND conrelid='public.mkt_collection_jobs'::regclass) THEN
    ALTER TABLE public."mkt_collection_jobs" ADD CONSTRAINT "mkt_collection_jobs_fallback_of_fkey" FOREIGN KEY (fallback_of) REFERENCES mkt_collection_jobs(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_collection_jobs_social_account_id_fkey' AND conrelid='public.mkt_collection_jobs'::regclass) THEN
    ALTER TABLE public."mkt_collection_jobs" ADD CONSTRAINT "mkt_collection_jobs_social_account_id_fkey" FOREIGN KEY (social_account_id) REFERENCES mkt_social_accounts(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_attributions_content_post_id_fkey' AND conrelid='public.mkt_content_attributions'::regclass) THEN
    ALTER TABLE public."mkt_content_attributions" ADD CONSTRAINT "mkt_content_attributions_content_post_id_fkey" FOREIGN KEY (content_post_id) REFERENCES mkt_content_posts(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_deliverables_content_item_id_fkey' AND conrelid='public.mkt_content_deliverables'::regclass) THEN
    ALTER TABLE public."mkt_content_deliverables" ADD CONSTRAINT "mkt_content_deliverables_content_item_id_fkey" FOREIGN KEY (content_item_id) REFERENCES mkt_content_items(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_deliverables_created_by_user_id_fkey' AND conrelid='public.mkt_content_deliverables'::regclass) THEN
    ALTER TABLE public."mkt_content_deliverables" ADD CONSTRAINT "mkt_content_deliverables_created_by_user_id_fkey" FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_deliverables_owner_user_id_fkey' AND conrelid='public.mkt_content_deliverables'::regclass) THEN
    ALTER TABLE public."mkt_content_deliverables" ADD CONSTRAINT "mkt_content_deliverables_owner_user_id_fkey" FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_embeddings_content_post_id_fkey' AND conrelid='public.mkt_content_embeddings'::regclass) THEN
    ALTER TABLE public."mkt_content_embeddings" ADD CONSTRAINT "mkt_content_embeddings_content_post_id_fkey" FOREIGN KEY (content_post_id) REFERENCES mkt_content_posts(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_enrichment_content_post_id_fkey' AND conrelid='public.mkt_content_enrichment'::regclass) THEN
    ALTER TABLE public."mkt_content_enrichment" ADD CONSTRAINT "mkt_content_enrichment_content_post_id_fkey" FOREIGN KEY (content_post_id) REFERENCES mkt_content_posts(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_item_pillars_content_item_id_fkey' AND conrelid='public.mkt_content_item_pillars'::regclass) THEN
    ALTER TABLE public."mkt_content_item_pillars" ADD CONSTRAINT "mkt_content_item_pillars_content_item_id_fkey" FOREIGN KEY (content_item_id) REFERENCES mkt_content_items(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_item_pillars_pillar_id_fkey' AND conrelid='public.mkt_content_item_pillars'::regclass) THEN
    ALTER TABLE public."mkt_content_item_pillars" ADD CONSTRAINT "mkt_content_item_pillars_pillar_id_fkey" FOREIGN KEY (pillar_id) REFERENCES mkt_content_pillars(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_items_brief_approved_by_user_id_fkey' AND conrelid='public.mkt_content_items'::regclass) THEN
    ALTER TABLE public."mkt_content_items" ADD CONSTRAINT "mkt_content_items_brief_approved_by_user_id_fkey" FOREIGN KEY (brief_approved_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_items_campaign_id_fkey' AND conrelid='public.mkt_content_items'::regclass) THEN
    ALTER TABLE public."mkt_content_items" ADD CONSTRAINT "mkt_content_items_campaign_id_fkey" FOREIGN KEY (campaign_id) REFERENCES mkt_internal_campaigns(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_items_created_by_user_id_fkey' AND conrelid='public.mkt_content_items'::regclass) THEN
    ALTER TABLE public."mkt_content_items" ADD CONSTRAINT "mkt_content_items_created_by_user_id_fkey" FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_items_designer_user_id_fkey' AND conrelid='public.mkt_content_items'::regclass) THEN
    ALTER TABLE public."mkt_content_items" ADD CONSTRAINT "mkt_content_items_designer_user_id_fkey" FOREIGN KEY (designer_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_items_editor_user_id_fkey' AND conrelid='public.mkt_content_items'::regclass) THEN
    ALTER TABLE public."mkt_content_items" ADD CONSTRAINT "mkt_content_items_editor_user_id_fkey" FOREIGN KEY (editor_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_items_final_asset_id_fkey' AND conrelid='public.mkt_content_items'::regclass) THEN
    ALTER TABLE public."mkt_content_items" ADD CONSTRAINT "mkt_content_items_final_asset_id_fkey" FOREIGN KEY (final_asset_id) REFERENCES mkt_raw_assets(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_items_origin_campaign_id_fkey' AND conrelid='public.mkt_content_items'::regclass) THEN
    ALTER TABLE public."mkt_content_items" ADD CONSTRAINT "mkt_content_items_origin_campaign_id_fkey" FOREIGN KEY (origin_campaign_id) REFERENCES mkt_internal_campaigns(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_items_origin_program_id_fkey' AND conrelid='public.mkt_content_items'::regclass) THEN
    ALTER TABLE public."mkt_content_items" ADD CONSTRAINT "mkt_content_items_origin_program_id_fkey" FOREIGN KEY (origin_program_id) REFERENCES mkt_programs(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_items_owner_user_id_fkey' AND conrelid='public.mkt_content_items'::regclass) THEN
    ALTER TABLE public."mkt_content_items" ADD CONSTRAINT "mkt_content_items_owner_user_id_fkey" FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_items_parent_content_item_id_fkey' AND conrelid='public.mkt_content_items'::regclass) THEN
    ALTER TABLE public."mkt_content_items" ADD CONSTRAINT "mkt_content_items_parent_content_item_id_fkey" FOREIGN KEY (parent_content_item_id) REFERENCES mkt_content_items(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_items_photographer_user_id_fkey' AND conrelid='public.mkt_content_items'::regclass) THEN
    ALTER TABLE public."mkt_content_items" ADD CONSTRAINT "mkt_content_items_photographer_user_id_fkey" FOREIGN KEY (photographer_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_items_plan_id_fkey' AND conrelid='public.mkt_content_items'::regclass) THEN
    ALTER TABLE public."mkt_content_items" ADD CONSTRAINT "mkt_content_items_plan_id_fkey" FOREIGN KEY (plan_id) REFERENCES mkt_plans(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_items_presenter_user_id_fkey' AND conrelid='public.mkt_content_items'::regclass) THEN
    ALTER TABLE public."mkt_content_items" ADD CONSTRAINT "mkt_content_items_presenter_user_id_fkey" FOREIGN KEY (presenter_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_items_primary_goal_id_fkey' AND conrelid='public.mkt_content_items'::regclass) THEN
    ALTER TABLE public."mkt_content_items" ADD CONSTRAINT "mkt_content_items_primary_goal_id_fkey" FOREIGN KEY (primary_goal_id) REFERENCES mkt_goals(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_items_primary_pillar_id_fkey' AND conrelid='public.mkt_content_items'::regclass) THEN
    ALTER TABLE public."mkt_content_items" ADD CONSTRAINT "mkt_content_items_primary_pillar_id_fkey" FOREIGN KEY (primary_pillar_id) REFERENCES mkt_content_pillars(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_items_source_ad_id_fkey' AND conrelid='public.mkt_content_items'::regclass) THEN
    ALTER TABLE public."mkt_content_items" ADD CONSTRAINT "mkt_content_items_source_ad_id_fkey" FOREIGN KEY (source_ad_id) REFERENCES mkt_paid_ads(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_items_source_insight_id_fkey' AND conrelid='public.mkt_content_items'::regclass) THEN
    ALTER TABLE public."mkt_content_items" ADD CONSTRAINT "mkt_content_items_source_insight_id_fkey" FOREIGN KEY (source_insight_id) REFERENCES mkt_insights(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_items_source_org_id_fkey' AND conrelid='public.mkt_content_items'::regclass) THEN
    ALTER TABLE public."mkt_content_items" ADD CONSTRAINT "mkt_content_items_source_org_id_fkey" FOREIGN KEY (source_org_id) REFERENCES mkt_organizations(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_items_source_post_id_fkey' AND conrelid='public.mkt_content_items'::regclass) THEN
    ALTER TABLE public."mkt_content_items" ADD CONSTRAINT "mkt_content_items_source_post_id_fkey" FOREIGN KEY (source_post_id) REFERENCES mkt_content_posts(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_items_strategy_version_id_fkey' AND conrelid='public.mkt_content_items'::regclass) THEN
    ALTER TABLE public."mkt_content_items" ADD CONSTRAINT "mkt_content_items_strategy_version_id_fkey" FOREIGN KEY (strategy_version_id) REFERENCES mkt_strategy_versions(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_items_writer_user_id_fkey' AND conrelid='public.mkt_content_items'::regclass) THEN
    ALTER TABLE public."mkt_content_items" ADD CONSTRAINT "mkt_content_items_writer_user_id_fkey" FOREIGN KEY (writer_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_media_content_post_id_fkey' AND conrelid='public.mkt_content_media'::regclass) THEN
    ALTER TABLE public."mkt_content_media" ADD CONSTRAINT "mkt_content_media_content_post_id_fkey" FOREIGN KEY (content_post_id) REFERENCES mkt_content_posts(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_media_file_id_fkey' AND conrelid='public.mkt_content_media'::regclass) THEN
    ALTER TABLE public."mkt_content_media" ADD CONSTRAINT "mkt_content_media_file_id_fkey" FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_platforms_content_item_id_fkey' AND conrelid='public.mkt_content_platforms'::regclass) THEN
    ALTER TABLE public."mkt_content_platforms" ADD CONSTRAINT "mkt_content_platforms_content_item_id_fkey" FOREIGN KEY (content_item_id) REFERENCES mkt_content_items(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_posts_organization_id_fkey' AND conrelid='public.mkt_content_posts'::regclass) THEN
    ALTER TABLE public."mkt_content_posts" ADD CONSTRAINT "mkt_content_posts_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES mkt_organizations(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_posts_repost_of_fkey' AND conrelid='public.mkt_content_posts'::regclass) THEN
    ALTER TABLE public."mkt_content_posts" ADD CONSTRAINT "mkt_content_posts_repost_of_fkey" FOREIGN KEY (repost_of) REFERENCES mkt_content_posts(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_posts_social_account_id_fkey' AND conrelid='public.mkt_content_posts'::regclass) THEN
    ALTER TABLE public."mkt_content_posts" ADD CONSTRAINT "mkt_content_posts_social_account_id_fkey" FOREIGN KEY (social_account_id) REFERENCES mkt_social_accounts(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_results_content_item_id_fkey' AND conrelid='public.mkt_content_results'::regclass) THEN
    ALTER TABLE public."mkt_content_results" ADD CONSTRAINT "mkt_content_results_content_item_id_fkey" FOREIGN KEY (content_item_id) REFERENCES mkt_content_items(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_results_deliverable_id_fkey' AND conrelid='public.mkt_content_results'::regclass) THEN
    ALTER TABLE public."mkt_content_results" ADD CONSTRAINT "mkt_content_results_deliverable_id_fkey" FOREIGN KEY (deliverable_id) REFERENCES mkt_content_deliverables(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_results_goal_id_fkey' AND conrelid='public.mkt_content_results'::regclass) THEN
    ALTER TABLE public."mkt_content_results" ADD CONSTRAINT "mkt_content_results_goal_id_fkey" FOREIGN KEY (goal_id) REFERENCES mkt_goals(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_results_recorded_by_user_id_fkey' AND conrelid='public.mkt_content_results'::regclass) THEN
    ALTER TABLE public."mkt_content_results" ADD CONSTRAINT "mkt_content_results_recorded_by_user_id_fkey" FOREIGN KEY (recorded_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_roles_content_item_id_fkey' AND conrelid='public.mkt_content_roles'::regclass) THEN
    ALTER TABLE public."mkt_content_roles" ADD CONSTRAINT "mkt_content_roles_content_item_id_fkey" FOREIGN KEY (content_item_id) REFERENCES mkt_content_items(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_roles_created_by_user_id_fkey' AND conrelid='public.mkt_content_roles'::regclass) THEN
    ALTER TABLE public."mkt_content_roles" ADD CONSTRAINT "mkt_content_roles_created_by_user_id_fkey" FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_roles_deliverable_id_fkey' AND conrelid='public.mkt_content_roles'::regclass) THEN
    ALTER TABLE public."mkt_content_roles" ADD CONSTRAINT "mkt_content_roles_deliverable_id_fkey" FOREIGN KEY (deliverable_id) REFERENCES mkt_content_deliverables(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_roles_user_id_fkey' AND conrelid='public.mkt_content_roles'::regclass) THEN
    ALTER TABLE public."mkt_content_roles" ADD CONSTRAINT "mkt_content_roles_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_saved_views_owner_user_id_fkey' AND conrelid='public.mkt_content_saved_views'::regclass) THEN
    ALTER TABLE public."mkt_content_saved_views" ADD CONSTRAINT "mkt_content_saved_views_owner_user_id_fkey" FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_status_history_changed_by_user_id_fkey' AND conrelid='public.mkt_content_status_history'::regclass) THEN
    ALTER TABLE public."mkt_content_status_history" ADD CONSTRAINT "mkt_content_status_history_changed_by_user_id_fkey" FOREIGN KEY (changed_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_status_history_content_item_id_fkey' AND conrelid='public.mkt_content_status_history'::regclass) THEN
    ALTER TABLE public."mkt_content_status_history" ADD CONSTRAINT "mkt_content_status_history_content_item_id_fkey" FOREIGN KEY (content_item_id) REFERENCES mkt_content_items(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_tasks_artifact_type_fkey' AND conrelid='public.mkt_content_tasks'::regclass) THEN
    ALTER TABLE public."mkt_content_tasks" ADD CONSTRAINT "mkt_content_tasks_artifact_type_fkey" FOREIGN KEY (artifact_type) REFERENCES mkt_artifact_types(key) ON UPDATE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_tasks_assigned_user_id_fkey' AND conrelid='public.mkt_content_tasks'::regclass) THEN
    ALTER TABLE public."mkt_content_tasks" ADD CONSTRAINT "mkt_content_tasks_assigned_user_id_fkey" FOREIGN KEY (assigned_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_tasks_campaign_id_fkey' AND conrelid='public.mkt_content_tasks'::regclass) THEN
    ALTER TABLE public."mkt_content_tasks" ADD CONSTRAINT "mkt_content_tasks_campaign_id_fkey" FOREIGN KEY (campaign_id) REFERENCES mkt_internal_campaigns(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_tasks_content_item_id_fkey' AND conrelid='public.mkt_content_tasks'::regclass) THEN
    ALTER TABLE public."mkt_content_tasks" ADD CONSTRAINT "mkt_content_tasks_content_item_id_fkey" FOREIGN KEY (content_item_id) REFERENCES mkt_content_items(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_tasks_created_by_user_id_fkey' AND conrelid='public.mkt_content_tasks'::regclass) THEN
    ALTER TABLE public."mkt_content_tasks" ADD CONSTRAINT "mkt_content_tasks_created_by_user_id_fkey" FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_tasks_deliverable_id_fkey' AND conrelid='public.mkt_content_tasks'::regclass) THEN
    ALTER TABLE public."mkt_content_tasks" ADD CONSTRAINT "mkt_content_tasks_deliverable_id_fkey" FOREIGN KEY (deliverable_id) REFERENCES mkt_content_deliverables(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_tasks_depends_on_task_id_fkey' AND conrelid='public.mkt_content_tasks'::regclass) THEN
    ALTER TABLE public."mkt_content_tasks" ADD CONSTRAINT "mkt_content_tasks_depends_on_task_id_fkey" FOREIGN KEY (depends_on_task_id) REFERENCES mkt_content_tasks(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_tasks_reviewer_user_id_fkey' AND conrelid='public.mkt_content_tasks'::regclass) THEN
    ALTER TABLE public."mkt_content_tasks" ADD CONSTRAINT "mkt_content_tasks_reviewer_user_id_fkey" FOREIGN KEY (reviewer_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_tasks_scene_id_fkey' AND conrelid='public.mkt_content_tasks'::regclass) THEN
    ALTER TABLE public."mkt_content_tasks" ADD CONSTRAINT "mkt_content_tasks_scene_id_fkey" FOREIGN KEY (scene_id) REFERENCES mkt_video_scenes(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_tasks_slide_id_fkey' AND conrelid='public.mkt_content_tasks'::regclass) THEN
    ALTER TABLE public."mkt_content_tasks" ADD CONSTRAINT "mkt_content_tasks_slide_id_fkey" FOREIGN KEY (slide_id) REFERENCES mkt_carousel_slides(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_usage_campaign_id_fkey' AND conrelid='public.mkt_content_usage'::regclass) THEN
    ALTER TABLE public."mkt_content_usage" ADD CONSTRAINT "mkt_content_usage_campaign_id_fkey" FOREIGN KEY (campaign_id) REFERENCES mkt_internal_campaigns(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_usage_content_item_id_fkey' AND conrelid='public.mkt_content_usage'::regclass) THEN
    ALTER TABLE public."mkt_content_usage" ADD CONSTRAINT "mkt_content_usage_content_item_id_fkey" FOREIGN KEY (content_item_id) REFERENCES mkt_content_items(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_usage_created_by_user_id_fkey' AND conrelid='public.mkt_content_usage'::regclass) THEN
    ALTER TABLE public."mkt_content_usage" ADD CONSTRAINT "mkt_content_usage_created_by_user_id_fkey" FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_usage_initiative_id_fkey' AND conrelid='public.mkt_content_usage'::regclass) THEN
    ALTER TABLE public."mkt_content_usage" ADD CONSTRAINT "mkt_content_usage_initiative_id_fkey" FOREIGN KEY (initiative_id) REFERENCES mkt_initiatives(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_usage_program_id_fkey' AND conrelid='public.mkt_content_usage'::regclass) THEN
    ALTER TABLE public."mkt_content_usage" ADD CONSTRAINT "mkt_content_usage_program_id_fkey" FOREIGN KEY (program_id) REFERENCES mkt_programs(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_usage_publication_id_fkey' AND conrelid='public.mkt_content_usage'::regclass) THEN
    ALTER TABLE public."mkt_content_usage" ADD CONSTRAINT "mkt_content_usage_publication_id_fkey" FOREIGN KEY (publication_id) REFERENCES mkt_publications(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_versions_approved_by_user_id_fkey' AND conrelid='public.mkt_content_versions'::regclass) THEN
    ALTER TABLE public."mkt_content_versions" ADD CONSTRAINT "mkt_content_versions_approved_by_user_id_fkey" FOREIGN KEY (approved_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_versions_content_item_id_fkey' AND conrelid='public.mkt_content_versions'::regclass) THEN
    ALTER TABLE public."mkt_content_versions" ADD CONSTRAINT "mkt_content_versions_content_item_id_fkey" FOREIGN KEY (content_item_id) REFERENCES mkt_content_items(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_versions_created_by_user_id_fkey' AND conrelid='public.mkt_content_versions'::regclass) THEN
    ALTER TABLE public."mkt_content_versions" ADD CONSTRAINT "mkt_content_versions_created_by_user_id_fkey" FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_versions_deliverable_id_fkey' AND conrelid='public.mkt_content_versions'::regclass) THEN
    ALTER TABLE public."mkt_content_versions" ADD CONSTRAINT "mkt_content_versions_deliverable_id_fkey" FOREIGN KEY (deliverable_id) REFERENCES mkt_content_deliverables(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_versions_file_id_fkey' AND conrelid='public.mkt_content_versions'::regclass) THEN
    ALTER TABLE public."mkt_content_versions" ADD CONSTRAINT "mkt_content_versions_file_id_fkey" FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_versions_owner_user_id_fkey' AND conrelid='public.mkt_content_versions'::regclass) THEN
    ALTER TABLE public."mkt_content_versions" ADD CONSTRAINT "mkt_content_versions_owner_user_id_fkey" FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_versions_parent_version_id_fkey' AND conrelid='public.mkt_content_versions'::regclass) THEN
    ALTER TABLE public."mkt_content_versions" ADD CONSTRAINT "mkt_content_versions_parent_version_id_fkey" FOREIGN KEY (parent_version_id) REFERENCES mkt_content_versions(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_content_versions_superseded_by_fkey' AND conrelid='public.mkt_content_versions'::regclass) THEN
    ALTER TABLE public."mkt_content_versions" ADD CONSTRAINT "mkt_content_versions_superseded_by_fkey" FOREIGN KEY (superseded_by) REFERENCES mkt_content_versions(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_cv_version_type_fk' AND conrelid='public.mkt_content_versions'::regclass) THEN
    ALTER TABLE public."mkt_content_versions" ADD CONSTRAINT "mkt_cv_version_type_fk" FOREIGN KEY (version_type) REFERENCES mkt_artifact_types(key) ON UPDATE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_cv_dup_groups_video_id_fkey' AND conrelid='public.mkt_cv_dup_groups'::regclass) THEN
    ALTER TABLE public."mkt_cv_dup_groups" ADD CONSTRAINT "mkt_cv_dup_groups_video_id_fkey" FOREIGN KEY (video_id) REFERENCES mkt_cv_videos(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_cv_frames_shot_id_fkey' AND conrelid='public.mkt_cv_frames'::regclass) THEN
    ALTER TABLE public."mkt_cv_frames" ADD CONSTRAINT "mkt_cv_frames_shot_id_fkey" FOREIGN KEY (shot_id) REFERENCES mkt_cv_shots(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_cv_frames_video_id_fkey' AND conrelid='public.mkt_cv_frames'::regclass) THEN
    ALTER TABLE public."mkt_cv_frames" ADD CONSTRAINT "mkt_cv_frames_video_id_fkey" FOREIGN KEY (video_id) REFERENCES mkt_cv_videos(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_cv_jobs_frame_id_fkey' AND conrelid='public.mkt_cv_jobs'::regclass) THEN
    ALTER TABLE public."mkt_cv_jobs" ADD CONSTRAINT "mkt_cv_jobs_frame_id_fkey" FOREIGN KEY (frame_id) REFERENCES mkt_cv_frames(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_cv_jobs_video_id_fkey' AND conrelid='public.mkt_cv_jobs'::regclass) THEN
    ALTER TABLE public."mkt_cv_jobs" ADD CONSTRAINT "mkt_cv_jobs_video_id_fkey" FOREIGN KEY (video_id) REFERENCES mkt_cv_videos(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_cv_shots_video_id_fkey' AND conrelid='public.mkt_cv_shots'::regclass) THEN
    ALTER TABLE public."mkt_cv_shots" ADD CONSTRAINT "mkt_cv_shots_video_id_fkey" FOREIGN KEY (video_id) REFERENCES mkt_cv_videos(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_cv_videos_content_media_id_fkey' AND conrelid='public.mkt_cv_videos'::regclass) THEN
    ALTER TABLE public."mkt_cv_videos" ADD CONSTRAINT "mkt_cv_videos_content_media_id_fkey" FOREIGN KEY (content_media_id) REFERENCES mkt_content_media(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_cv_videos_content_post_id_fkey' AND conrelid='public.mkt_cv_videos'::regclass) THEN
    ALTER TABLE public."mkt_cv_videos" ADD CONSTRAINT "mkt_cv_videos_content_post_id_fkey" FOREIGN KEY (content_post_id) REFERENCES mkt_content_posts(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_goal_measurements_entered_by_user_id_fkey' AND conrelid='public.mkt_goal_measurements'::regclass) THEN
    ALTER TABLE public."mkt_goal_measurements" ADD CONSTRAINT "mkt_goal_measurements_entered_by_user_id_fkey" FOREIGN KEY (entered_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_goal_measurements_goal_id_fkey' AND conrelid='public.mkt_goal_measurements'::regclass) THEN
    ALTER TABLE public."mkt_goal_measurements" ADD CONSTRAINT "mkt_goal_measurements_goal_id_fkey" FOREIGN KEY (goal_id) REFERENCES mkt_goals(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_goal_target_periods_goal_id_fkey' AND conrelid='public.mkt_goal_target_periods'::regclass) THEN
    ALTER TABLE public."mkt_goal_target_periods" ADD CONSTRAINT "mkt_goal_target_periods_goal_id_fkey" FOREIGN KEY (goal_id) REFERENCES mkt_goals(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_goals_created_by_user_id_fkey' AND conrelid='public.mkt_goals'::regclass) THEN
    ALTER TABLE public."mkt_goals" ADD CONSTRAINT "mkt_goals_created_by_user_id_fkey" FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_goals_linked_campaign_id_fkey' AND conrelid='public.mkt_goals'::regclass) THEN
    ALTER TABLE public."mkt_goals" ADD CONSTRAINT "mkt_goals_linked_campaign_id_fkey" FOREIGN KEY (linked_campaign_id) REFERENCES mkt_internal_campaigns(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_goals_linked_initiative_id_fkey' AND conrelid='public.mkt_goals'::regclass) THEN
    ALTER TABLE public."mkt_goals" ADD CONSTRAINT "mkt_goals_linked_initiative_id_fkey" FOREIGN KEY (linked_initiative_id) REFERENCES mkt_initiatives(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_goals_linked_program_id_fkey' AND conrelid='public.mkt_goals'::regclass) THEN
    ALTER TABLE public."mkt_goals" ADD CONSTRAINT "mkt_goals_linked_program_id_fkey" FOREIGN KEY (linked_program_id) REFERENCES mkt_programs(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_goals_owner_user_id_fkey' AND conrelid='public.mkt_goals'::regclass) THEN
    ALTER TABLE public."mkt_goals" ADD CONSTRAINT "mkt_goals_owner_user_id_fkey" FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_goals_parent_goal_id_fkey' AND conrelid='public.mkt_goals'::regclass) THEN
    ALTER TABLE public."mkt_goals" ADD CONSTRAINT "mkt_goals_parent_goal_id_fkey" FOREIGN KEY (parent_goal_id) REFERENCES mkt_goals(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_goals_plan_id_fkey' AND conrelid='public.mkt_goals'::regclass) THEN
    ALTER TABLE public."mkt_goals" ADD CONSTRAINT "mkt_goals_plan_id_fkey" FOREIGN KEY (plan_id) REFERENCES mkt_plans(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_ingestion_runs_source_account_id_fkey' AND conrelid='public.mkt_ingestion_runs'::regclass) THEN
    ALTER TABLE public."mkt_ingestion_runs" ADD CONSTRAINT "mkt_ingestion_runs_source_account_id_fkey" FOREIGN KEY (source_account_id) REFERENCES mkt_social_accounts(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_initiative_projects_initiative_id_fkey' AND conrelid='public.mkt_initiative_projects'::regclass) THEN
    ALTER TABLE public."mkt_initiative_projects" ADD CONSTRAINT "mkt_initiative_projects_initiative_id_fkey" FOREIGN KEY (initiative_id) REFERENCES mkt_initiatives(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_initiatives_created_by_user_id_fkey' AND conrelid='public.mkt_initiatives'::regclass) THEN
    ALTER TABLE public."mkt_initiatives" ADD CONSTRAINT "mkt_initiatives_created_by_user_id_fkey" FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_initiatives_owner_user_id_fkey' AND conrelid='public.mkt_initiatives'::regclass) THEN
    ALTER TABLE public."mkt_initiatives" ADD CONSTRAINT "mkt_initiatives_owner_user_id_fkey" FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_initiatives_plan_id_fkey' AND conrelid='public.mkt_initiatives'::regclass) THEN
    ALTER TABLE public."mkt_initiatives" ADD CONSTRAINT "mkt_initiatives_plan_id_fkey" FOREIGN KEY (plan_id) REFERENCES mkt_plans(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_initiatives_primary_goal_id_fkey' AND conrelid='public.mkt_initiatives'::regclass) THEN
    ALTER TABLE public."mkt_initiatives" ADD CONSTRAINT "mkt_initiatives_primary_goal_id_fkey" FOREIGN KEY (primary_goal_id) REFERENCES mkt_goals(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_insights_org_fk' AND conrelid='public.mkt_insights'::regclass) THEN
    ALTER TABLE public."mkt_insights" ADD CONSTRAINT "mkt_insights_org_fk" FOREIGN KEY (organization_id) REFERENCES mkt_organizations(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_intelligence_actions_campaign_id_fkey' AND conrelid='public.mkt_intelligence_actions'::regclass) THEN
    ALTER TABLE public."mkt_intelligence_actions" ADD CONSTRAINT "mkt_intelligence_actions_campaign_id_fkey" FOREIGN KEY (campaign_id) REFERENCES mkt_internal_campaigns(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_intelligence_actions_content_item_id_fkey' AND conrelid='public.mkt_intelligence_actions'::regclass) THEN
    ALTER TABLE public."mkt_intelligence_actions" ADD CONSTRAINT "mkt_intelligence_actions_content_item_id_fkey" FOREIGN KEY (content_item_id) REFERENCES mkt_content_items(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_intelligence_actions_created_by_user_id_fkey' AND conrelid='public.mkt_intelligence_actions'::regclass) THEN
    ALTER TABLE public."mkt_intelligence_actions" ADD CONSTRAINT "mkt_intelligence_actions_created_by_user_id_fkey" FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_internal_campaign_members_campaign_id_fkey' AND conrelid='public.mkt_internal_campaign_members'::regclass) THEN
    ALTER TABLE public."mkt_internal_campaign_members" ADD CONSTRAINT "mkt_internal_campaign_members_campaign_id_fkey" FOREIGN KEY (campaign_id) REFERENCES mkt_internal_campaigns(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_internal_campaign_members_user_id_fkey' AND conrelid='public.mkt_internal_campaign_members'::regclass) THEN
    ALTER TABLE public."mkt_internal_campaign_members" ADD CONSTRAINT "mkt_internal_campaign_members_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_internal_campaign_projects_campaign_id_fkey' AND conrelid='public.mkt_internal_campaign_projects'::regclass) THEN
    ALTER TABLE public."mkt_internal_campaign_projects" ADD CONSTRAINT "mkt_internal_campaign_projects_campaign_id_fkey" FOREIGN KEY (campaign_id) REFERENCES mkt_internal_campaigns(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_internal_campaigns_created_by_user_id_fkey' AND conrelid='public.mkt_internal_campaigns'::regclass) THEN
    ALTER TABLE public."mkt_internal_campaigns" ADD CONSTRAINT "mkt_internal_campaigns_created_by_user_id_fkey" FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_internal_campaigns_initiative_id_fkey' AND conrelid='public.mkt_internal_campaigns'::regclass) THEN
    ALTER TABLE public."mkt_internal_campaigns" ADD CONSTRAINT "mkt_internal_campaigns_initiative_id_fkey" FOREIGN KEY (initiative_id) REFERENCES mkt_initiatives(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_internal_campaigns_owner_user_id_fkey' AND conrelid='public.mkt_internal_campaigns'::regclass) THEN
    ALTER TABLE public."mkt_internal_campaigns" ADD CONSTRAINT "mkt_internal_campaigns_owner_user_id_fkey" FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_internal_campaigns_period_override_by_user_id_fkey' AND conrelid='public.mkt_internal_campaigns'::regclass) THEN
    ALTER TABLE public."mkt_internal_campaigns" ADD CONSTRAINT "mkt_internal_campaigns_period_override_by_user_id_fkey" FOREIGN KEY (period_override_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_internal_campaigns_plan_id_fkey' AND conrelid='public.mkt_internal_campaigns'::regclass) THEN
    ALTER TABLE public."mkt_internal_campaigns" ADD CONSTRAINT "mkt_internal_campaigns_plan_id_fkey" FOREIGN KEY (plan_id) REFERENCES mkt_plans(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_internal_campaigns_primary_goal_id_fkey' AND conrelid='public.mkt_internal_campaigns'::regclass) THEN
    ALTER TABLE public."mkt_internal_campaigns" ADD CONSTRAINT "mkt_internal_campaigns_primary_goal_id_fkey" FOREIGN KEY (primary_goal_id) REFERENCES mkt_goals(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_internal_campaigns_program_id_fkey' AND conrelid='public.mkt_internal_campaigns'::regclass) THEN
    ALTER TABLE public."mkt_internal_campaigns" ADD CONSTRAINT "mkt_internal_campaigns_program_id_fkey" FOREIGN KEY (program_id) REFERENCES mkt_programs(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_landing_pages_org_fk' AND conrelid='public.mkt_landing_pages'::regclass) THEN
    ALTER TABLE public."mkt_landing_pages" ADD CONSTRAINT "mkt_landing_pages_org_fk" FOREIGN KEY (organization_id) REFERENCES mkt_organizations(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_lead_attributions_campaign_id_fkey' AND conrelid='public.mkt_lead_attributions'::regclass) THEN
    ALTER TABLE public."mkt_lead_attributions" ADD CONSTRAINT "mkt_lead_attributions_campaign_id_fkey" FOREIGN KEY (campaign_id) REFERENCES mkt_internal_campaigns(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_lead_attributions_content_item_id_fkey' AND conrelid='public.mkt_lead_attributions'::regclass) THEN
    ALTER TABLE public."mkt_lead_attributions" ADD CONSTRAINT "mkt_lead_attributions_content_item_id_fkey" FOREIGN KEY (content_item_id) REFERENCES mkt_content_items(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_lead_attributions_created_by_user_id_fkey' AND conrelid='public.mkt_lead_attributions'::regclass) THEN
    ALTER TABLE public."mkt_lead_attributions" ADD CONSTRAINT "mkt_lead_attributions_created_by_user_id_fkey" FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_lead_attributions_paid_ad_id_fkey' AND conrelid='public.mkt_lead_attributions'::regclass) THEN
    ALTER TABLE public."mkt_lead_attributions" ADD CONSTRAINT "mkt_lead_attributions_paid_ad_id_fkey" FOREIGN KEY (paid_ad_id) REFERENCES mkt_paid_ads(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_lead_attributions_publication_id_fkey' AND conrelid='public.mkt_lead_attributions'::regclass) THEN
    ALTER TABLE public."mkt_lead_attributions" ADD CONSTRAINT "mkt_lead_attributions_publication_id_fkey" FOREIGN KEY (publication_id) REFERENCES mkt_publications(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_lead_attributions_social_account_id_fkey' AND conrelid='public.mkt_lead_attributions'::regclass) THEN
    ALTER TABLE public."mkt_lead_attributions" ADD CONSTRAINT "mkt_lead_attributions_social_account_id_fkey" FOREIGN KEY (social_account_id) REFERENCES mkt_social_accounts(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_mgmt_comments_author_user_id_fkey' AND conrelid='public.mkt_mgmt_comments'::regclass) THEN
    ALTER TABLE public."mkt_mgmt_comments" ADD CONSTRAINT "mkt_mgmt_comments_author_user_id_fkey" FOREIGN KEY (author_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_mgmt_comments_resolved_by_user_id_fkey' AND conrelid='public.mkt_mgmt_comments'::regclass) THEN
    ALTER TABLE public."mkt_mgmt_comments" ADD CONSTRAINT "mkt_mgmt_comments_resolved_by_user_id_fkey" FOREIGN KEY (resolved_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_notifications_insight_id_fkey' AND conrelid='public.mkt_notifications'::regclass) THEN
    ALTER TABLE public."mkt_notifications" ADD CONSTRAINT "mkt_notifications_insight_id_fkey" FOREIGN KEY (insight_id) REFERENCES mkt_insights(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_observed_facts_campaign_id_fkey' AND conrelid='public.mkt_observed_facts'::regclass) THEN
    ALTER TABLE public."mkt_observed_facts" ADD CONSTRAINT "mkt_observed_facts_campaign_id_fkey" FOREIGN KEY (campaign_id) REFERENCES mkt_campaigns(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_observed_facts_content_post_id_fkey' AND conrelid='public.mkt_observed_facts'::regclass) THEN
    ALTER TABLE public."mkt_observed_facts" ADD CONSTRAINT "mkt_observed_facts_content_post_id_fkey" FOREIGN KEY (content_post_id) REFERENCES mkt_content_posts(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_observed_facts_organization_id_fkey' AND conrelid='public.mkt_observed_facts'::regclass) THEN
    ALTER TABLE public."mkt_observed_facts" ADD CONSTRAINT "mkt_observed_facts_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES mkt_organizations(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_observed_facts_paid_ad_id_fkey' AND conrelid='public.mkt_observed_facts'::regclass) THEN
    ALTER TABLE public."mkt_observed_facts" ADD CONSTRAINT "mkt_observed_facts_paid_ad_id_fkey" FOREIGN KEY (paid_ad_id) REFERENCES mkt_paid_ads(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_org_platform_research_account_id_fkey' AND conrelid='public.mkt_org_platform_research'::regclass) THEN
    ALTER TABLE public."mkt_org_platform_research" ADD CONSTRAINT "mkt_org_platform_research_account_id_fkey" FOREIGN KEY (account_id) REFERENCES mkt_social_accounts(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_org_platform_research_organization_id_fkey' AND conrelid='public.mkt_org_platform_research'::regclass) THEN
    ALTER TABLE public."mkt_org_platform_research" ADD CONSTRAINT "mkt_org_platform_research_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES mkt_organizations(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_paid_ads_ad_campaign_fk' AND conrelid='public.mkt_paid_ads'::regclass) THEN
    ALTER TABLE public."mkt_paid_ads" ADD CONSTRAINT "mkt_paid_ads_ad_campaign_fk" FOREIGN KEY (campaign_id) REFERENCES mkt_ad_campaigns(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_paid_ads_landing_page_fk' AND conrelid='public.mkt_paid_ads'::regclass) THEN
    ALTER TABLE public."mkt_paid_ads" ADD CONSTRAINT "mkt_paid_ads_landing_page_fk" FOREIGN KEY (landing_page_id) REFERENCES mkt_landing_pages(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_paid_ads_organization_id_fkey' AND conrelid='public.mkt_paid_ads'::regclass) THEN
    ALTER TABLE public."mkt_paid_ads" ADD CONSTRAINT "mkt_paid_ads_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES mkt_organizations(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_performance_snapshots_campaign_id_fkey' AND conrelid='public.mkt_performance_snapshots'::regclass) THEN
    ALTER TABLE public."mkt_performance_snapshots" ADD CONSTRAINT "mkt_performance_snapshots_campaign_id_fkey" FOREIGN KEY (campaign_id) REFERENCES mkt_internal_campaigns(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_performance_snapshots_content_item_id_fkey' AND conrelid='public.mkt_performance_snapshots'::regclass) THEN
    ALTER TABLE public."mkt_performance_snapshots" ADD CONSTRAINT "mkt_performance_snapshots_content_item_id_fkey" FOREIGN KEY (content_item_id) REFERENCES mkt_content_items(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_performance_snapshots_created_by_user_id_fkey' AND conrelid='public.mkt_performance_snapshots'::regclass) THEN
    ALTER TABLE public."mkt_performance_snapshots" ADD CONSTRAINT "mkt_performance_snapshots_created_by_user_id_fkey" FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_performance_snapshots_deliverable_id_fkey' AND conrelid='public.mkt_performance_snapshots'::regclass) THEN
    ALTER TABLE public."mkt_performance_snapshots" ADD CONSTRAINT "mkt_performance_snapshots_deliverable_id_fkey" FOREIGN KEY (deliverable_id) REFERENCES mkt_content_deliverables(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_performance_snapshots_publication_id_fkey' AND conrelid='public.mkt_performance_snapshots'::regclass) THEN
    ALTER TABLE public."mkt_performance_snapshots" ADD CONSTRAINT "mkt_performance_snapshots_publication_id_fkey" FOREIGN KEY (publication_id) REFERENCES mkt_publications(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_plan_projects_plan_id_fkey' AND conrelid='public.mkt_plan_projects'::regclass) THEN
    ALTER TABLE public."mkt_plan_projects" ADD CONSTRAINT "mkt_plan_projects_plan_id_fkey" FOREIGN KEY (plan_id) REFERENCES mkt_plans(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_plan_strategy_links_changed_by_user_id_fkey' AND conrelid='public.mkt_plan_strategy_links'::regclass) THEN
    ALTER TABLE public."mkt_plan_strategy_links" ADD CONSTRAINT "mkt_plan_strategy_links_changed_by_user_id_fkey" FOREIGN KEY (changed_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_plan_strategy_links_from_strategy_version_id_fkey' AND conrelid='public.mkt_plan_strategy_links'::regclass) THEN
    ALTER TABLE public."mkt_plan_strategy_links" ADD CONSTRAINT "mkt_plan_strategy_links_from_strategy_version_id_fkey" FOREIGN KEY (from_strategy_version_id) REFERENCES mkt_strategy_versions(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_plan_strategy_links_plan_id_fkey' AND conrelid='public.mkt_plan_strategy_links'::regclass) THEN
    ALTER TABLE public."mkt_plan_strategy_links" ADD CONSTRAINT "mkt_plan_strategy_links_plan_id_fkey" FOREIGN KEY (plan_id) REFERENCES mkt_plans(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_plan_strategy_links_to_strategy_version_id_fkey' AND conrelid='public.mkt_plan_strategy_links'::regclass) THEN
    ALTER TABLE public."mkt_plan_strategy_links" ADD CONSTRAINT "mkt_plan_strategy_links_to_strategy_version_id_fkey" FOREIGN KEY (to_strategy_version_id) REFERENCES mkt_strategy_versions(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_plans_approver_user_id_fkey' AND conrelid='public.mkt_plans'::regclass) THEN
    ALTER TABLE public."mkt_plans" ADD CONSTRAINT "mkt_plans_approver_user_id_fkey" FOREIGN KEY (approver_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_plans_created_by_user_id_fkey' AND conrelid='public.mkt_plans'::regclass) THEN
    ALTER TABLE public."mkt_plans" ADD CONSTRAINT "mkt_plans_created_by_user_id_fkey" FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_plans_owner_user_id_fkey' AND conrelid='public.mkt_plans'::regclass) THEN
    ALTER TABLE public."mkt_plans" ADD CONSTRAINT "mkt_plans_owner_user_id_fkey" FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_plans_parent_plan_id_fkey' AND conrelid='public.mkt_plans'::regclass) THEN
    ALTER TABLE public."mkt_plans" ADD CONSTRAINT "mkt_plans_parent_plan_id_fkey" FOREIGN KEY (parent_plan_id) REFERENCES mkt_plans(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_plans_strategy_version_id_fkey' AND conrelid='public.mkt_plans'::regclass) THEN
    ALTER TABLE public."mkt_plans" ADD CONSTRAINT "mkt_plans_strategy_version_id_fkey" FOREIGN KEY (strategy_version_id) REFERENCES mkt_strategy_versions(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_platform_campaigns_campaign_id_fkey' AND conrelid='public.mkt_platform_campaigns'::regclass) THEN
    ALTER TABLE public."mkt_platform_campaigns" ADD CONSTRAINT "mkt_platform_campaigns_campaign_id_fkey" FOREIGN KEY (campaign_id) REFERENCES mkt_internal_campaigns(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_platform_campaigns_created_by_user_id_fkey' AND conrelid='public.mkt_platform_campaigns'::regclass) THEN
    ALTER TABLE public."mkt_platform_campaigns" ADD CONSTRAINT "mkt_platform_campaigns_created_by_user_id_fkey" FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_platform_campaigns_owner_user_id_fkey' AND conrelid='public.mkt_platform_campaigns'::regclass) THEN
    ALTER TABLE public."mkt_platform_campaigns" ADD CONSTRAINT "mkt_platform_campaigns_owner_user_id_fkey" FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_post_details_content_item_id_fkey' AND conrelid='public.mkt_post_details'::regclass) THEN
    ALTER TABLE public."mkt_post_details" ADD CONSTRAINT "mkt_post_details_content_item_id_fkey" FOREIGN KEY (content_item_id) REFERENCES mkt_content_items(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_programs_created_by_user_id_fkey' AND conrelid='public.mkt_programs'::regclass) THEN
    ALTER TABLE public."mkt_programs" ADD CONSTRAINT "mkt_programs_created_by_user_id_fkey" FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_programs_initiative_id_fkey' AND conrelid='public.mkt_programs'::regclass) THEN
    ALTER TABLE public."mkt_programs" ADD CONSTRAINT "mkt_programs_initiative_id_fkey" FOREIGN KEY (initiative_id) REFERENCES mkt_initiatives(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_programs_owner_user_id_fkey' AND conrelid='public.mkt_programs'::regclass) THEN
    ALTER TABLE public."mkt_programs" ADD CONSTRAINT "mkt_programs_owner_user_id_fkey" FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_programs_plan_id_fkey' AND conrelid='public.mkt_programs'::regclass) THEN
    ALTER TABLE public."mkt_programs" ADD CONSTRAINT "mkt_programs_plan_id_fkey" FOREIGN KEY (plan_id) REFERENCES mkt_plans(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_programs_primary_goal_id_fkey' AND conrelid='public.mkt_programs'::regclass) THEN
    ALTER TABLE public."mkt_programs" ADD CONSTRAINT "mkt_programs_primary_goal_id_fkey" FOREIGN KEY (primary_goal_id) REFERENCES mkt_goals(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_project_coverage_developer_org_id_fkey' AND conrelid='public.mkt_project_coverage'::regclass) THEN
    ALTER TABLE public."mkt_project_coverage" ADD CONSTRAINT "mkt_project_coverage_developer_org_id_fkey" FOREIGN KEY (developer_org_id) REFERENCES mkt_organizations(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_project_organizations_organization_id_fkey' AND conrelid='public.mkt_project_organizations'::regclass) THEN
    ALTER TABLE public."mkt_project_organizations" ADD CONSTRAINT "mkt_project_organizations_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES mkt_organizations(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_pub_social_account_fk' AND conrelid='public.mkt_publications'::regclass) THEN
    ALTER TABLE public."mkt_publications" ADD CONSTRAINT "mkt_pub_social_account_fk" FOREIGN KEY (social_account_id) REFERENCES mkt_social_accounts(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_publications_ad_id_fkey' AND conrelid='public.mkt_publications'::regclass) THEN
    ALTER TABLE public."mkt_publications" ADD CONSTRAINT "mkt_publications_ad_id_fkey" FOREIGN KEY (ad_id) REFERENCES mkt_ads(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_publications_asset_file_id_fkey' AND conrelid='public.mkt_publications'::regclass) THEN
    ALTER TABLE public."mkt_publications" ADD CONSTRAINT "mkt_publications_asset_file_id_fkey" FOREIGN KEY (asset_file_id) REFERENCES files(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_publications_campaign_id_fkey' AND conrelid='public.mkt_publications'::regclass) THEN
    ALTER TABLE public."mkt_publications" ADD CONSTRAINT "mkt_publications_campaign_id_fkey" FOREIGN KEY (campaign_id) REFERENCES mkt_internal_campaigns(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_publications_content_item_id_fkey' AND conrelid='public.mkt_publications'::regclass) THEN
    ALTER TABLE public."mkt_publications" ADD CONSTRAINT "mkt_publications_content_item_id_fkey" FOREIGN KEY (content_item_id) REFERENCES mkt_content_items(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_publications_created_by_user_id_fkey' AND conrelid='public.mkt_publications'::regclass) THEN
    ALTER TABLE public."mkt_publications" ADD CONSTRAINT "mkt_publications_created_by_user_id_fkey" FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_publications_deliverable_id_fkey' AND conrelid='public.mkt_publications'::regclass) THEN
    ALTER TABLE public."mkt_publications" ADD CONSTRAINT "mkt_publications_deliverable_id_fkey" FOREIGN KEY (deliverable_id) REFERENCES mkt_content_deliverables(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_publications_locked_copy_version_id_fkey' AND conrelid='public.mkt_publications'::regclass) THEN
    ALTER TABLE public."mkt_publications" ADD CONSTRAINT "mkt_publications_locked_copy_version_id_fkey" FOREIGN KEY (locked_copy_version_id) REFERENCES mkt_content_versions(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_publications_locked_media_version_id_fkey' AND conrelid='public.mkt_publications'::regclass) THEN
    ALTER TABLE public."mkt_publications" ADD CONSTRAINT "mkt_publications_locked_media_version_id_fkey" FOREIGN KEY (locked_media_version_id) REFERENCES mkt_content_versions(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_publications_published_by_user_id_fkey' AND conrelid='public.mkt_publications'::regclass) THEN
    ALTER TABLE public."mkt_publications" ADD CONSTRAINT "mkt_publications_published_by_user_id_fkey" FOREIGN KEY (published_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_publications_social_account_id_fkey' AND conrelid='public.mkt_publications'::regclass) THEN
    ALTER TABLE public."mkt_publications" ADD CONSTRAINT "mkt_publications_social_account_id_fkey" FOREIGN KEY (social_account_id) REFERENCES mkt_social_accounts(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_publications_version_id_fkey' AND conrelid='public.mkt_publications'::regclass) THEN
    ALTER TABLE public."mkt_publications" ADD CONSTRAINT "mkt_publications_version_id_fkey" FOREIGN KEY (version_id) REFERENCES mkt_content_versions(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_raw_assets_campaign_id_fkey' AND conrelid='public.mkt_raw_assets'::regclass) THEN
    ALTER TABLE public."mkt_raw_assets" ADD CONSTRAINT "mkt_raw_assets_campaign_id_fkey" FOREIGN KEY (campaign_id) REFERENCES mkt_internal_campaigns(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_raw_assets_developer_org_id_fkey' AND conrelid='public.mkt_raw_assets'::regclass) THEN
    ALTER TABLE public."mkt_raw_assets" ADD CONSTRAINT "mkt_raw_assets_developer_org_id_fkey" FOREIGN KEY (developer_org_id) REFERENCES mkt_organizations(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_raw_assets_file_id_fkey' AND conrelid='public.mkt_raw_assets'::regclass) THEN
    ALTER TABLE public."mkt_raw_assets" ADD CONSTRAINT "mkt_raw_assets_file_id_fkey" FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_raw_assets_owner_user_id_fkey' AND conrelid='public.mkt_raw_assets'::regclass) THEN
    ALTER TABLE public."mkt_raw_assets" ADD CONSTRAINT "mkt_raw_assets_owner_user_id_fkey" FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_raw_assets_parent_asset_id_fkey' AND conrelid='public.mkt_raw_assets'::regclass) THEN
    ALTER TABLE public."mkt_raw_assets" ADD CONSTRAINT "mkt_raw_assets_parent_asset_id_fkey" FOREIGN KEY (parent_asset_id) REFERENCES mkt_raw_assets(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_raw_assets_recorded_by_user_id_fkey' AND conrelid='public.mkt_raw_assets'::regclass) THEN
    ALTER TABLE public."mkt_raw_assets" ADD CONSTRAINT "mkt_raw_assets_recorded_by_user_id_fkey" FOREIGN KEY (recorded_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_raw_assets_uploaded_by_user_id_fkey' AND conrelid='public.mkt_raw_assets'::regclass) THEN
    ALTER TABLE public."mkt_raw_assets" ADD CONSTRAINT "mkt_raw_assets_uploaded_by_user_id_fkey" FOREIGN KEY (uploaded_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_review_decisions_campaign_id_fkey' AND conrelid='public.mkt_review_decisions'::regclass) THEN
    ALTER TABLE public."mkt_review_decisions" ADD CONSTRAINT "mkt_review_decisions_campaign_id_fkey" FOREIGN KEY (campaign_id) REFERENCES mkt_internal_campaigns(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_review_decisions_goal_id_fkey' AND conrelid='public.mkt_review_decisions'::regclass) THEN
    ALTER TABLE public."mkt_review_decisions" ADD CONSTRAINT "mkt_review_decisions_goal_id_fkey" FOREIGN KEY (goal_id) REFERENCES mkt_goals(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_review_decisions_initiative_id_fkey' AND conrelid='public.mkt_review_decisions'::regclass) THEN
    ALTER TABLE public."mkt_review_decisions" ADD CONSTRAINT "mkt_review_decisions_initiative_id_fkey" FOREIGN KEY (initiative_id) REFERENCES mkt_initiatives(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_review_decisions_program_id_fkey' AND conrelid='public.mkt_review_decisions'::regclass) THEN
    ALTER TABLE public."mkt_review_decisions" ADD CONSTRAINT "mkt_review_decisions_program_id_fkey" FOREIGN KEY (program_id) REFERENCES mkt_programs(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_review_decisions_review_id_fkey' AND conrelid='public.mkt_review_decisions'::regclass) THEN
    ALTER TABLE public."mkt_review_decisions" ADD CONSTRAINT "mkt_review_decisions_review_id_fkey" FOREIGN KEY (review_id) REFERENCES mkt_reviews(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_reviews_created_by_user_id_fkey' AND conrelid='public.mkt_reviews'::regclass) THEN
    ALTER TABLE public."mkt_reviews" ADD CONSTRAINT "mkt_reviews_created_by_user_id_fkey" FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_reviews_plan_id_fkey' AND conrelid='public.mkt_reviews'::regclass) THEN
    ALTER TABLE public."mkt_reviews" ADD CONSTRAINT "mkt_reviews_plan_id_fkey" FOREIGN KEY (plan_id) REFERENCES mkt_plans(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_reviews_reviewer_user_id_fkey' AND conrelid='public.mkt_reviews'::regclass) THEN
    ALTER TABLE public."mkt_reviews" ADD CONSTRAINT "mkt_reviews_reviewer_user_id_fkey" FOREIGN KEY (reviewer_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_role_grants_granted_by_user_id_fkey' AND conrelid='public.mkt_role_grants'::regclass) THEN
    ALTER TABLE public."mkt_role_grants" ADD CONSTRAINT "mkt_role_grants_granted_by_user_id_fkey" FOREIGN KEY (granted_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_role_grants_user_id_fkey' AND conrelid='public.mkt_role_grants'::regclass) THEN
    ALTER TABLE public."mkt_role_grants" ADD CONSTRAINT "mkt_role_grants_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_share_of_voice_organization_id_fkey' AND conrelid='public.mkt_share_of_voice'::regclass) THEN
    ALTER TABLE public."mkt_share_of_voice" ADD CONSTRAINT "mkt_share_of_voice_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES mkt_organizations(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_social_accounts_organization_id_fkey' AND conrelid='public.mkt_social_accounts'::regclass) THEN
    ALTER TABLE public."mkt_social_accounts" ADD CONSTRAINT "mkt_social_accounts_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES mkt_organizations(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_strategy_versions_approver_user_id_fkey' AND conrelid='public.mkt_strategy_versions'::regclass) THEN
    ALTER TABLE public."mkt_strategy_versions" ADD CONSTRAINT "mkt_strategy_versions_approver_user_id_fkey" FOREIGN KEY (approver_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_strategy_versions_created_by_user_id_fkey' AND conrelid='public.mkt_strategy_versions'::regclass) THEN
    ALTER TABLE public."mkt_strategy_versions" ADD CONSTRAINT "mkt_strategy_versions_created_by_user_id_fkey" FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_strategy_versions_owner_user_id_fkey' AND conrelid='public.mkt_strategy_versions'::regclass) THEN
    ALTER TABLE public."mkt_strategy_versions" ADD CONSTRAINT "mkt_strategy_versions_owner_user_id_fkey" FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_strategy_versions_supersedes_version_id_fkey' AND conrelid='public.mkt_strategy_versions'::regclass) THEN
    ALTER TABLE public."mkt_strategy_versions" ADD CONSTRAINT "mkt_strategy_versions_supersedes_version_id_fkey" FOREIGN KEY (supersedes_version_id) REFERENCES mkt_strategy_versions(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_transcripts_content_media_id_fkey' AND conrelid='public.mkt_transcripts'::regclass) THEN
    ALTER TABLE public."mkt_transcripts" ADD CONSTRAINT "mkt_transcripts_content_media_id_fkey" FOREIGN KEY (content_media_id) REFERENCES mkt_content_media(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_transcripts_content_post_id_fkey' AND conrelid='public.mkt_transcripts'::regclass) THEN
    ALTER TABLE public."mkt_transcripts" ADD CONSTRAINT "mkt_transcripts_content_post_id_fkey" FOREIGN KEY (content_post_id) REFERENCES mkt_content_posts(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_video_details_content_item_id_fkey' AND conrelid='public.mkt_video_details'::regclass) THEN
    ALTER TABLE public."mkt_video_details" ADD CONSTRAINT "mkt_video_details_content_item_id_fkey" FOREIGN KEY (content_item_id) REFERENCES mkt_content_items(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_video_details_voiceover_user_id_fkey' AND conrelid='public.mkt_video_details'::regclass) THEN
    ALTER TABLE public."mkt_video_details" ADD CONSTRAINT "mkt_video_details_voiceover_user_id_fkey" FOREIGN KEY (voiceover_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_video_frames_content_media_id_fkey' AND conrelid='public.mkt_video_frames'::regclass) THEN
    ALTER TABLE public."mkt_video_frames" ADD CONSTRAINT "mkt_video_frames_content_media_id_fkey" FOREIGN KEY (content_media_id) REFERENCES mkt_content_media(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_video_frames_content_post_id_fkey' AND conrelid='public.mkt_video_frames'::regclass) THEN
    ALTER TABLE public."mkt_video_frames" ADD CONSTRAINT "mkt_video_frames_content_post_id_fkey" FOREIGN KEY (content_post_id) REFERENCES mkt_content_posts(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_video_scenes_assigned_user_id_fkey' AND conrelid='public.mkt_video_scenes'::regclass) THEN
    ALTER TABLE public."mkt_video_scenes" ADD CONSTRAINT "mkt_video_scenes_assigned_user_id_fkey" FOREIGN KEY (assigned_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_video_scenes_content_item_id_fkey' AND conrelid='public.mkt_video_scenes'::regclass) THEN
    ALTER TABLE public."mkt_video_scenes" ADD CONSTRAINT "mkt_video_scenes_content_item_id_fkey" FOREIGN KEY (content_item_id) REFERENCES mkt_content_items(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_video_scenes_deliverable_id_fkey' AND conrelid='public.mkt_video_scenes'::regclass) THEN
    ALTER TABLE public."mkt_video_scenes" ADD CONSTRAINT "mkt_video_scenes_deliverable_id_fkey" FOREIGN KEY (deliverable_id) REFERENCES mkt_content_deliverables(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_video_scenes_raw_asset_fk' AND conrelid='public.mkt_video_scenes'::regclass) THEN
    ALTER TABLE public."mkt_video_scenes" ADD CONSTRAINT "mkt_video_scenes_raw_asset_fk" FOREIGN KEY (raw_asset_id) REFERENCES mkt_raw_assets(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_visual_text_content_media_id_fkey' AND conrelid='public.mkt_visual_text'::regclass) THEN
    ALTER TABLE public."mkt_visual_text" ADD CONSTRAINT "mkt_visual_text_content_media_id_fkey" FOREIGN KEY (content_media_id) REFERENCES mkt_content_media(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_visual_text_content_post_id_fkey' AND conrelid='public.mkt_visual_text'::regclass) THEN
    ALTER TABLE public."mkt_visual_text" ADD CONSTRAINT "mkt_visual_text_content_post_id_fkey" FOREIGN KEY (content_post_id) REFERENCES mkt_content_posts(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_workflow_steps_artifact_type_fkey' AND conrelid='public.mkt_workflow_steps'::regclass) THEN
    ALTER TABLE public."mkt_workflow_steps" ADD CONSTRAINT "mkt_workflow_steps_artifact_type_fkey" FOREIGN KEY (artifact_type) REFERENCES mkt_artifact_types(key) ON UPDATE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_workflow_steps_template_key_fkey' AND conrelid='public.mkt_workflow_steps'::regclass) THEN
    ALTER TABLE public."mkt_workflow_steps" ADD CONSTRAINT "mkt_workflow_steps_template_key_fkey" FOREIGN KEY (template_key) REFERENCES mkt_workflow_templates(key) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='model_views_model_id_fkey' AND conrelid='public.model_views'::regclass) THEN
    ALTER TABLE public."model_views" ADD CONSTRAINT "model_views_model_id_fkey" FOREIGN KEY (model_id) REFERENCES models(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='models_group_id_fkey' AND conrelid='public.models'::regclass) THEN
    ALTER TABLE public."models" ADD CONSTRAINT "models_group_id_fkey" FOREIGN KEY (group_id) REFERENCES model_groups(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_account_metric_snapshots_account_id_fkey' AND conrelid='public.mos_account_metric_snapshots'::regclass) THEN
    ALTER TABLE public."mos_account_metric_snapshots" ADD CONSTRAINT "mos_account_metric_snapshots_account_id_fkey" FOREIGN KEY (account_id) REFERENCES mos_platform_accounts(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_ad_metrics_daily_ad_row_id_fkey' AND conrelid='public.mos_ad_metrics_daily'::regclass) THEN
    ALTER TABLE public."mos_ad_metrics_daily" ADD CONSTRAINT "mos_ad_metrics_daily_ad_row_id_fkey" FOREIGN KEY (ad_row_id) REFERENCES mos_execution_ads(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_ad_sets_execution_id_fkey' AND conrelid='public.mos_ad_sets'::regclass) THEN
    ALTER TABLE public."mos_ad_sets" ADD CONSTRAINT "mos_ad_sets_execution_id_fkey" FOREIGN KEY (execution_id) REFERENCES mos_campaign_executions(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_asset_links_asset_id_fkey' AND conrelid='public.mos_asset_links'::regclass) THEN
    ALTER TABLE public."mos_asset_links" ADD CONSTRAINT "mos_asset_links_asset_id_fkey" FOREIGN KEY (asset_id) REFERENCES mos_assets(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_asset_links_content_id_fkey' AND conrelid='public.mos_asset_links'::regclass) THEN
    ALTER TABLE public."mos_asset_links" ADD CONSTRAINT "mos_asset_links_content_id_fkey" FOREIGN KEY (content_id) REFERENCES mos_content(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_asset_links_uploaded_by_user_id_fkey' AND conrelid='public.mos_asset_links'::regclass) THEN
    ALTER TABLE public."mos_asset_links" ADD CONSTRAINT "mos_asset_links_uploaded_by_user_id_fkey" FOREIGN KEY (uploaded_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_asset_record_links_asset_id_fkey' AND conrelid='public.mos_asset_record_links'::regclass) THEN
    ALTER TABLE public."mos_asset_record_links" ADD CONSTRAINT "mos_asset_record_links_asset_id_fkey" FOREIGN KEY (asset_id) REFERENCES mos_assets(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_assets_parent_asset_id_fkey' AND conrelid='public.mos_assets'::regclass) THEN
    ALTER TABLE public."mos_assets" ADD CONSTRAINT "mos_assets_parent_asset_id_fkey" FOREIGN KEY (parent_asset_id) REFERENCES mos_assets(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_assets_shoot_request_id_fkey' AND conrelid='public.mos_assets'::regclass) THEN
    ALTER TABLE public."mos_assets" ADD CONSTRAINT "mos_assets_shoot_request_id_fkey" FOREIGN KEY (shoot_request_id) REFERENCES mos_shoot_requests(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_auto_assign_opt_out_user_id_fkey' AND conrelid='public.mos_auto_assign_opt_out'::regclass) THEN
    ALTER TABLE public."mos_auto_assign_opt_out" ADD CONSTRAINT "mos_auto_assign_opt_out_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_campaign_events_actor_user_id_fkey' AND conrelid='public.mos_campaign_events'::regclass) THEN
    ALTER TABLE public."mos_campaign_events" ADD CONSTRAINT "mos_campaign_events_actor_user_id_fkey" FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_campaign_events_campaign_id_fkey' AND conrelid='public.mos_campaign_events'::regclass) THEN
    ALTER TABLE public."mos_campaign_events" ADD CONSTRAINT "mos_campaign_events_campaign_id_fkey" FOREIGN KEY (campaign_id) REFERENCES mos_campaigns(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_campaign_executions_account_id_fkey' AND conrelid='public.mos_campaign_executions'::regclass) THEN
    ALTER TABLE public."mos_campaign_executions" ADD CONSTRAINT "mos_campaign_executions_account_id_fkey" FOREIGN KEY (account_id) REFERENCES mos_platform_accounts(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_campaign_executions_campaign_id_fkey' AND conrelid='public.mos_campaign_executions'::regclass) THEN
    ALTER TABLE public."mos_campaign_executions" ADD CONSTRAINT "mos_campaign_executions_campaign_id_fkey" FOREIGN KEY (campaign_id) REFERENCES mos_campaigns(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_campaign_executions_content_id_fkey' AND conrelid='public.mos_campaign_executions'::regclass) THEN
    ALTER TABLE public."mos_campaign_executions" ADD CONSTRAINT "mos_campaign_executions_content_id_fkey" FOREIGN KEY (content_id) REFERENCES mos_content(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_campaign_goals_campaign_id_fkey' AND conrelid='public.mos_campaign_goals'::regclass) THEN
    ALTER TABLE public."mos_campaign_goals" ADD CONSTRAINT "mos_campaign_goals_campaign_id_fkey" FOREIGN KEY (campaign_id) REFERENCES mos_campaigns(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_campaign_goals_goal_id_fkey' AND conrelid='public.mos_campaign_goals'::regclass) THEN
    ALTER TABLE public."mos_campaign_goals" ADD CONSTRAINT "mos_campaign_goals_goal_id_fkey" FOREIGN KEY (goal_id) REFERENCES mos_goals(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_campaign_plans_approved_by_user_id_fkey' AND conrelid='public.mos_campaign_plans'::regclass) THEN
    ALTER TABLE public."mos_campaign_plans" ADD CONSTRAINT "mos_campaign_plans_approved_by_user_id_fkey" FOREIGN KEY (approved_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_campaign_plans_campaign_id_fkey' AND conrelid='public.mos_campaign_plans'::regclass) THEN
    ALTER TABLE public."mos_campaign_plans" ADD CONSTRAINT "mos_campaign_plans_campaign_id_fkey" FOREIGN KEY (campaign_id) REFERENCES mos_campaigns(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_campaign_plans_created_by_user_id_fkey' AND conrelid='public.mos_campaign_plans'::regclass) THEN
    ALTER TABLE public."mos_campaign_plans" ADD CONSTRAINT "mos_campaign_plans_created_by_user_id_fkey" FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_campaign_plans_superseded_by_fkey' AND conrelid='public.mos_campaign_plans'::regclass) THEN
    ALTER TABLE public."mos_campaign_plans" ADD CONSTRAINT "mos_campaign_plans_superseded_by_fkey" FOREIGN KEY (superseded_by) REFERENCES mos_campaign_plans(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_campaigns_audience_id_fkey' AND conrelid='public.mos_campaigns'::regclass) THEN
    ALTER TABLE public."mos_campaigns" ADD CONSTRAINT "mos_campaigns_audience_id_fkey" FOREIGN KEY (audience_id) REFERENCES mos_audiences(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_campaigns_plan_id_fkey' AND conrelid='public.mos_campaigns'::regclass) THEN
    ALTER TABLE public."mos_campaigns" ADD CONSTRAINT "mos_campaigns_plan_id_fkey" FOREIGN KEY (plan_id) REFERENCES mos_campaign_plans(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_campaigns_signed_by_user_id_fkey' AND conrelid='public.mos_campaigns'::regclass) THEN
    ALTER TABLE public."mos_campaigns" ADD CONSTRAINT "mos_campaigns_signed_by_user_id_fkey" FOREIGN KEY (signed_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_caption_examples_source_post_id_fkey' AND conrelid='public.mos_caption_examples'::regclass) THEN
    ALTER TABLE public."mos_caption_examples" ADD CONSTRAINT "mos_caption_examples_source_post_id_fkey" FOREIGN KEY (source_post_id) REFERENCES mkt_content_posts(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_comments_campaign_id_fkey' AND conrelid='public.mos_comments'::regclass) THEN
    ALTER TABLE public."mos_comments" ADD CONSTRAINT "mos_comments_campaign_id_fkey" FOREIGN KEY (campaign_id) REFERENCES mos_campaigns(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_comments_content_id_fkey' AND conrelid='public.mos_comments'::regclass) THEN
    ALTER TABLE public."mos_comments" ADD CONSTRAINT "mos_comments_content_id_fkey" FOREIGN KEY (content_id) REFERENCES mos_content(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_content_approval_asset_id_fkey' AND conrelid='public.mos_content'::regclass) THEN
    ALTER TABLE public."mos_content" ADD CONSTRAINT "mos_content_approval_asset_id_fkey" FOREIGN KEY (approval_asset_id) REFERENCES mos_assets(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_content_campaign_id_fkey' AND conrelid='public.mos_content'::regclass) THEN
    ALTER TABLE public."mos_content" ADD CONSTRAINT "mos_content_campaign_id_fkey" FOREIGN KEY (campaign_id) REFERENCES mos_campaigns(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_content_content_type_id_fkey' AND conrelid='public.mos_content'::regclass) THEN
    ALTER TABLE public."mos_content" ADD CONSTRAINT "mos_content_content_type_id_fkey" FOREIGN KEY (content_type_id) REFERENCES mos_content_types(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_content_created_by_user_id_fkey' AND conrelid='public.mos_content'::regclass) THEN
    ALTER TABLE public."mos_content" ADD CONSTRAINT "mos_content_created_by_user_id_fkey" FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_content_row_id_fkey' AND conrelid='public.mos_content'::regclass) THEN
    ALTER TABLE public."mos_content" ADD CONSTRAINT "mos_content_row_id_fkey" FOREIGN KEY (row_id) REFERENCES mos_content_rows(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_content_workflow_id_fkey' AND conrelid='public.mos_content'::regclass) THEN
    ALTER TABLE public."mos_content" ADD CONSTRAINT "mos_content_workflow_id_fkey" FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_content_workflow_version_id_fkey' AND conrelid='public.mos_content'::regclass) THEN
    ALTER TABLE public."mos_content" ADD CONSTRAINT "mos_content_workflow_version_id_fkey" FOREIGN KEY (workflow_version_id) REFERENCES workflow_versions(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_content_approvals_approved_by_user_id_fkey' AND conrelid='public.mos_content_approvals'::regclass) THEN
    ALTER TABLE public."mos_content_approvals" ADD CONSTRAINT "mos_content_approvals_approved_by_user_id_fkey" FOREIGN KEY (approved_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_content_approvals_content_id_fkey' AND conrelid='public.mos_content_approvals'::regclass) THEN
    ALTER TABLE public."mos_content_approvals" ADD CONSTRAINT "mos_content_approvals_content_id_fkey" FOREIGN KEY (content_id) REFERENCES mos_content(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_content_events_actor_user_id_fkey' AND conrelid='public.mos_content_events'::regclass) THEN
    ALTER TABLE public."mos_content_events" ADD CONSTRAINT "mos_content_events_actor_user_id_fkey" FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_content_events_content_id_fkey' AND conrelid='public.mos_content_events'::regclass) THEN
    ALTER TABLE public."mos_content_events" ADD CONSTRAINT "mos_content_events_content_id_fkey" FOREIGN KEY (content_id) REFERENCES mos_content(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_content_plan_campaign_id_fkey' AND conrelid='public.mos_content_plan'::regclass) THEN
    ALTER TABLE public."mos_content_plan" ADD CONSTRAINT "mos_content_plan_campaign_id_fkey" FOREIGN KEY (campaign_id) REFERENCES mos_campaigns(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_content_plan_content_id_fkey' AND conrelid='public.mos_content_plan'::regclass) THEN
    ALTER TABLE public."mos_content_plan" ADD CONSTRAINT "mos_content_plan_content_id_fkey" FOREIGN KEY (content_id) REFERENCES mos_content(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_content_plan_plan_id_fkey' AND conrelid='public.mos_content_plan'::regclass) THEN
    ALTER TABLE public."mos_content_plan" ADD CONSTRAINT "mos_content_plan_plan_id_fkey" FOREIGN KEY (plan_id) REFERENCES mos_campaign_plans(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_content_rows_campaign_id_fkey' AND conrelid='public.mos_content_rows'::regclass) THEN
    ALTER TABLE public."mos_content_rows" ADD CONSTRAINT "mos_content_rows_campaign_id_fkey" FOREIGN KEY (campaign_id) REFERENCES mos_campaigns(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_content_rows_workflow_version_id_fkey' AND conrelid='public.mos_content_rows'::regclass) THEN
    ALTER TABLE public."mos_content_rows" ADD CONSTRAINT "mos_content_rows_workflow_version_id_fkey" FOREIGN KEY (workflow_version_id) REFERENCES workflow_versions(id);
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_content_types_workflow_id_fkey' AND conrelid='public.mos_content_types'::regclass) THEN
    ALTER TABLE public."mos_content_types" ADD CONSTRAINT "mos_content_types_workflow_id_fkey" FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_content_versions_content_id_fkey' AND conrelid='public.mos_content_versions'::regclass) THEN
    ALTER TABLE public."mos_content_versions" ADD CONSTRAINT "mos_content_versions_content_id_fkey" FOREIGN KEY (content_id) REFERENCES mos_content(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_content_versions_submitted_by_user_id_fkey' AND conrelid='public.mos_content_versions'::regclass) THEN
    ALTER TABLE public."mos_content_versions" ADD CONSTRAINT "mos_content_versions_submitted_by_user_id_fkey" FOREIGN KEY (submitted_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_creative_derivatives_package_id_fkey' AND conrelid='public.mos_creative_derivatives'::regclass) THEN
    ALTER TABLE public."mos_creative_derivatives" ADD CONSTRAINT "mos_creative_derivatives_package_id_fkey" FOREIGN KEY (package_id) REFERENCES mos_creative_packages(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_creative_jobs_content_id_fkey' AND conrelid='public.mos_creative_jobs'::regclass) THEN
    ALTER TABLE public."mos_creative_jobs" ADD CONSTRAINT "mos_creative_jobs_content_id_fkey" FOREIGN KEY (content_id) REFERENCES mos_content(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_creative_packages_content_id_fkey' AND conrelid='public.mos_creative_packages'::regclass) THEN
    ALTER TABLE public."mos_creative_packages" ADD CONSTRAINT "mos_creative_packages_content_id_fkey" FOREIGN KEY (content_id) REFERENCES mos_content(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_creative_packages_job_id_fkey' AND conrelid='public.mos_creative_packages'::regclass) THEN
    ALTER TABLE public."mos_creative_packages" ADD CONSTRAINT "mos_creative_packages_job_id_fkey" FOREIGN KEY (job_id) REFERENCES mos_creative_jobs(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_creative_ratings_content_id_fkey' AND conrelid='public.mos_creative_ratings'::regclass) THEN
    ALTER TABLE public."mos_creative_ratings" ADD CONSTRAINT "mos_creative_ratings_content_id_fkey" FOREIGN KEY (content_id) REFERENCES mos_content(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_creative_ratings_contributor_user_id_fkey' AND conrelid='public.mos_creative_ratings'::regclass) THEN
    ALTER TABLE public."mos_creative_ratings" ADD CONSTRAINT "mos_creative_ratings_contributor_user_id_fkey" FOREIGN KEY (contributor_user_id) REFERENCES users(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_creative_ratings_rated_by_fkey' AND conrelid='public.mos_creative_ratings'::regclass) THEN
    ALTER TABLE public."mos_creative_ratings" ADD CONSTRAINT "mos_creative_ratings_rated_by_fkey" FOREIGN KEY (rated_by) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_creative_refs_package_id_fkey' AND conrelid='public.mos_creative_refs'::regclass) THEN
    ALTER TABLE public."mos_creative_refs" ADD CONSTRAINT "mos_creative_refs_package_id_fkey" FOREIGN KEY (package_id) REFERENCES mos_creative_packages(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_creative_slots_ad_row_id_fkey' AND conrelid='public.mos_creative_slots'::regclass) THEN
    ALTER TABLE public."mos_creative_slots" ADD CONSTRAINT "mos_creative_slots_ad_row_id_fkey" FOREIGN KEY (ad_row_id) REFERENCES mos_execution_ads(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_creative_slots_bank_reserved_for_cycle_id_fkey' AND conrelid='public.mos_creative_slots'::regclass) THEN
    ALTER TABLE public."mos_creative_slots" ADD CONSTRAINT "mos_creative_slots_bank_reserved_for_cycle_id_fkey" FOREIGN KEY (bank_reserved_for_cycle_id) REFERENCES mos_refresh_cycles(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_creative_slots_content_id_fkey' AND conrelid='public.mos_creative_slots'::regclass) THEN
    ALTER TABLE public."mos_creative_slots" ADD CONSTRAINT "mos_creative_slots_content_id_fkey" FOREIGN KEY (content_id) REFERENCES mos_content(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_creative_slots_cycle_id_fkey' AND conrelid='public.mos_creative_slots'::regclass) THEN
    ALTER TABLE public."mos_creative_slots" ADD CONSTRAINT "mos_creative_slots_cycle_id_fkey" FOREIGN KEY (cycle_id) REFERENCES mos_refresh_cycles(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_creative_slots_execution_id_fkey' AND conrelid='public.mos_creative_slots'::regclass) THEN
    ALTER TABLE public."mos_creative_slots" ADD CONSTRAINT "mos_creative_slots_execution_id_fkey" FOREIGN KEY (execution_id) REFERENCES mos_campaign_executions(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_creative_slots_plan_id_fkey' AND conrelid='public.mos_creative_slots'::regclass) THEN
    ALTER TABLE public."mos_creative_slots" ADD CONSTRAINT "mos_creative_slots_plan_id_fkey" FOREIGN KEY (plan_id) REFERENCES mos_campaign_plans(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_discipline_actions_decided_by_fkey' AND conrelid='public.mos_discipline_actions'::regclass) THEN
    ALTER TABLE public."mos_discipline_actions" ADD CONSTRAINT "mos_discipline_actions_decided_by_fkey" FOREIGN KEY (decided_by) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_discipline_actions_late_event_id_fkey' AND conrelid='public.mos_discipline_actions'::regclass) THEN
    ALTER TABLE public."mos_discipline_actions" ADD CONSTRAINT "mos_discipline_actions_late_event_id_fkey" FOREIGN KEY (late_event_id) REFERENCES mos_late_events(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_discipline_actions_user_id_fkey' AND conrelid='public.mos_discipline_actions'::regclass) THEN
    ALTER TABLE public."mos_discipline_actions" ADD CONSTRAINT "mos_discipline_actions_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_execution_ads_ad_set_id_fkey' AND conrelid='public.mos_execution_ads'::regclass) THEN
    ALTER TABLE public."mos_execution_ads" ADD CONSTRAINT "mos_execution_ads_ad_set_id_fkey" FOREIGN KEY (ad_set_id) REFERENCES mos_ad_sets(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_execution_ads_content_id_fkey' AND conrelid='public.mos_execution_ads'::regclass) THEN
    ALTER TABLE public."mos_execution_ads" ADD CONSTRAINT "mos_execution_ads_content_id_fkey" FOREIGN KEY (content_id) REFERENCES mos_content(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_execution_ads_execution_id_fkey' AND conrelid='public.mos_execution_ads'::regclass) THEN
    ALTER TABLE public."mos_execution_ads" ADD CONSTRAINT "mos_execution_ads_execution_id_fkey" FOREIGN KEY (execution_id) REFERENCES mos_campaign_executions(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_execution_ads_replaced_by_ad_row_id_fkey' AND conrelid='public.mos_execution_ads'::regclass) THEN
    ALTER TABLE public."mos_execution_ads" ADD CONSTRAINT "mos_execution_ads_replaced_by_ad_row_id_fkey" FOREIGN KEY (replaced_by_ad_row_id) REFERENCES mos_execution_ads(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_execution_ads_slot_id_fkey' AND conrelid='public.mos_execution_ads'::regclass) THEN
    ALTER TABLE public."mos_execution_ads" ADD CONSTRAINT "mos_execution_ads_slot_id_fkey" FOREIGN KEY (slot_id) REFERENCES mos_creative_slots(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_execution_daily_execution_id_fkey' AND conrelid='public.mos_execution_daily'::regclass) THEN
    ALTER TABLE public."mos_execution_daily" ADD CONSTRAINT "mos_execution_daily_execution_id_fkey" FOREIGN KEY (execution_id) REFERENCES mos_campaign_executions(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_late_events_user_id_fkey' AND conrelid='public.mos_late_events'::regclass) THEN
    ALTER TABLE public."mos_late_events" ADD CONSTRAINT "mos_late_events_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_leaves_approved_by_fkey' AND conrelid='public.mos_leaves'::regclass) THEN
    ALTER TABLE public."mos_leaves" ADD CONSTRAINT "mos_leaves_approved_by_fkey" FOREIGN KEY (approved_by) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_leaves_user_id_fkey' AND conrelid='public.mos_leaves'::regclass) THEN
    ALTER TABLE public."mos_leaves" ADD CONSTRAINT "mos_leaves_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_load_buckets_content_type_id_fkey' AND conrelid='public.mos_load_buckets'::regclass) THEN
    ALTER TABLE public."mos_load_buckets" ADD CONSTRAINT "mos_load_buckets_content_type_id_fkey" FOREIGN KEY (content_type_id) REFERENCES mos_content_types(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_manual_tasks_assignee_user_id_fkey' AND conrelid='public.mos_manual_tasks'::regclass) THEN
    ALTER TABLE public."mos_manual_tasks" ADD CONSTRAINT "mos_manual_tasks_assignee_user_id_fkey" FOREIGN KEY (assignee_user_id) REFERENCES users(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_manual_tasks_blocked_by_fkey' AND conrelid='public.mos_manual_tasks'::regclass) THEN
    ALTER TABLE public."mos_manual_tasks" ADD CONSTRAINT "mos_manual_tasks_blocked_by_fkey" FOREIGN KEY (blocked_by) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_manual_tasks_campaign_id_fkey' AND conrelid='public.mos_manual_tasks'::regclass) THEN
    ALTER TABLE public."mos_manual_tasks" ADD CONSTRAINT "mos_manual_tasks_campaign_id_fkey" FOREIGN KEY (campaign_id) REFERENCES mos_campaigns(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_manual_tasks_closed_by_user_id_fkey' AND conrelid='public.mos_manual_tasks'::regclass) THEN
    ALTER TABLE public."mos_manual_tasks" ADD CONSTRAINT "mos_manual_tasks_closed_by_user_id_fkey" FOREIGN KEY (closed_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_manual_tasks_content_id_fkey' AND conrelid='public.mos_manual_tasks'::regclass) THEN
    ALTER TABLE public."mos_manual_tasks" ADD CONSTRAINT "mos_manual_tasks_content_id_fkey" FOREIGN KEY (content_id) REFERENCES mos_content(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_manual_tasks_created_by_user_id_fkey' AND conrelid='public.mos_manual_tasks'::regclass) THEN
    ALTER TABLE public."mos_manual_tasks" ADD CONSTRAINT "mos_manual_tasks_created_by_user_id_fkey" FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_manual_tasks_goal_id_fkey' AND conrelid='public.mos_manual_tasks'::regclass) THEN
    ALTER TABLE public."mos_manual_tasks" ADD CONSTRAINT "mos_manual_tasks_goal_id_fkey" FOREIGN KEY (goal_id) REFERENCES mos_goals(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_manual_tasks_series_id_fkey' AND conrelid='public.mos_manual_tasks'::regclass) THEN
    ALTER TABLE public."mos_manual_tasks" ADD CONSTRAINT "mos_manual_tasks_series_id_fkey" FOREIGN KEY (series_id) REFERENCES mos_task_series(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_meta_sync_state_holder_campaign_id_fkey' AND conrelid='public.mos_meta_sync_state'::regclass) THEN
    ALTER TABLE public."mos_meta_sync_state" ADD CONSTRAINT "mos_meta_sync_state_holder_campaign_id_fkey" FOREIGN KEY (holder_campaign_id) REFERENCES mos_campaigns(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_metric_snapshots_entered_by_user_id_fkey' AND conrelid='public.mos_metric_snapshots'::regclass) THEN
    ALTER TABLE public."mos_metric_snapshots" ADD CONSTRAINT "mos_metric_snapshots_entered_by_user_id_fkey" FOREIGN KEY (entered_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_metric_snapshots_publication_id_fkey' AND conrelid='public.mos_metric_snapshots'::regclass) THEN
    ALTER TABLE public."mos_metric_snapshots" ADD CONSTRAINT "mos_metric_snapshots_publication_id_fkey" FOREIGN KEY (publication_id) REFERENCES mos_publications(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_perf_kpi_goals_created_by_fkey' AND conrelid='public.mos_perf_kpi_goals'::regclass) THEN
    ALTER TABLE public."mos_perf_kpi_goals" ADD CONSTRAINT "mos_perf_kpi_goals_created_by_fkey" FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_perf_kpi_recipients_goal_id_fkey' AND conrelid='public.mos_perf_kpi_recipients'::regclass) THEN
    ALTER TABLE public."mos_perf_kpi_recipients" ADD CONSTRAINT "mos_perf_kpi_recipients_goal_id_fkey" FOREIGN KEY (goal_id) REFERENCES mos_perf_kpi_goals(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_perf_kpi_results_goal_id_fkey' AND conrelid='public.mos_perf_kpi_results'::regclass) THEN
    ALTER TABLE public."mos_perf_kpi_results" ADD CONSTRAINT "mos_perf_kpi_results_goal_id_fkey" FOREIGN KEY (goal_id) REFERENCES mos_perf_kpi_goals(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_perf_paid_monthly_execution_id_fkey' AND conrelid='public.mos_perf_paid_monthly'::regclass) THEN
    ALTER TABLE public."mos_perf_paid_monthly" ADD CONSTRAINT "mos_perf_paid_monthly_execution_id_fkey" FOREIGN KEY (execution_id) REFERENCES mos_campaign_executions(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_publications_account_id_fkey' AND conrelid='public.mos_publications'::regclass) THEN
    ALTER TABLE public."mos_publications" ADD CONSTRAINT "mos_publications_account_id_fkey" FOREIGN KEY (account_id) REFERENCES mos_platform_accounts(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_publications_asset_id_fkey' AND conrelid='public.mos_publications'::regclass) THEN
    ALTER TABLE public."mos_publications" ADD CONSTRAINT "mos_publications_asset_id_fkey" FOREIGN KEY (asset_id) REFERENCES mos_assets(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_publications_batch_id_fkey' AND conrelid='public.mos_publications'::regclass) THEN
    ALTER TABLE public."mos_publications" ADD CONSTRAINT "mos_publications_batch_id_fkey" FOREIGN KEY (batch_id) REFERENCES mos_publish_batches(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_publications_campaign_id_fkey' AND conrelid='public.mos_publications'::regclass) THEN
    ALTER TABLE public."mos_publications" ADD CONSTRAINT "mos_publications_campaign_id_fkey" FOREIGN KEY (campaign_id) REFERENCES mos_campaigns(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_publications_content_id_fkey' AND conrelid='public.mos_publications'::regclass) THEN
    ALTER TABLE public."mos_publications" ADD CONSTRAINT "mos_publications_content_id_fkey" FOREIGN KEY (content_id) REFERENCES mos_content(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_publications_execution_id_fkey' AND conrelid='public.mos_publications'::regclass) THEN
    ALTER TABLE public."mos_publications" ADD CONSTRAINT "mos_publications_execution_id_fkey" FOREIGN KEY (execution_id) REFERENCES mos_campaign_executions(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_publications_file_id_fkey' AND conrelid='public.mos_publications'::regclass) THEN
    ALTER TABLE public."mos_publications" ADD CONSTRAINT "mos_publications_file_id_fkey" FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_publications_published_by_user_id_fkey' AND conrelid='public.mos_publications'::regclass) THEN
    ALTER TABLE public."mos_publications" ADD CONSTRAINT "mos_publications_published_by_user_id_fkey" FOREIGN KEY (published_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_publish_batches_campaign_id_fkey' AND conrelid='public.mos_publish_batches'::regclass) THEN
    ALTER TABLE public."mos_publish_batches" ADD CONSTRAINT "mos_publish_batches_campaign_id_fkey" FOREIGN KEY (campaign_id) REFERENCES mos_campaigns(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_publish_batches_execution_id_fkey' AND conrelid='public.mos_publish_batches'::regclass) THEN
    ALTER TABLE public."mos_publish_batches" ADD CONSTRAINT "mos_publish_batches_execution_id_fkey" FOREIGN KEY (execution_id) REFERENCES mos_campaign_executions(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_publish_batches_plan_id_fkey' AND conrelid='public.mos_publish_batches'::regclass) THEN
    ALTER TABLE public."mos_publish_batches" ADD CONSTRAINT "mos_publish_batches_plan_id_fkey" FOREIGN KEY (plan_id) REFERENCES mos_campaign_plans(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_refresh_cycles_execution_id_fkey' AND conrelid='public.mos_refresh_cycles'::regclass) THEN
    ALTER TABLE public."mos_refresh_cycles" ADD CONSTRAINT "mos_refresh_cycles_execution_id_fkey" FOREIGN KEY (execution_id) REFERENCES mos_campaign_executions(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_refresh_cycles_plan_id_fkey' AND conrelid='public.mos_refresh_cycles'::regclass) THEN
    ALTER TABLE public."mos_refresh_cycles" ADD CONSTRAINT "mos_refresh_cycles_plan_id_fkey" FOREIGN KEY (plan_id) REFERENCES mos_campaign_plans(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_reward_claims_decided_by_fkey' AND conrelid='public.mos_reward_claims'::regclass) THEN
    ALTER TABLE public."mos_reward_claims" ADD CONSTRAINT "mos_reward_claims_decided_by_fkey" FOREIGN KEY (decided_by) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_reward_claims_reward_id_fkey' AND conrelid='public.mos_reward_claims'::regclass) THEN
    ALTER TABLE public."mos_reward_claims" ADD CONSTRAINT "mos_reward_claims_reward_id_fkey" FOREIGN KEY (reward_id) REFERENCES mos_rewards(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_reward_claims_user_id_fkey' AND conrelid='public.mos_reward_claims'::regclass) THEN
    ALTER TABLE public."mos_reward_claims" ADD CONSTRAINT "mos_reward_claims_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_role_load_role_id_fkey' AND conrelid='public.mos_role_load'::regclass) THEN
    ALTER TABLE public."mos_role_load" ADD CONSTRAINT "mos_role_load_role_id_fkey" FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_role_sla_role_id_fkey' AND conrelid='public.mos_role_sla'::regclass) THEN
    ALTER TABLE public."mos_role_sla" ADD CONSTRAINT "mos_role_sla_role_id_fkey" FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_scene_references_content_id_fkey' AND conrelid='public.mos_scene_references'::regclass) THEN
    ALTER TABLE public."mos_scene_references" ADD CONSTRAINT "mos_scene_references_content_id_fkey" FOREIGN KEY (content_id) REFERENCES mos_content(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_scene_references_draft_id_fkey' AND conrelid='public.mos_scene_references'::regclass) THEN
    ALTER TABLE public."mos_scene_references" ADD CONSTRAINT "mos_scene_references_draft_id_fkey" FOREIGN KEY (draft_id) REFERENCES mos_script_drafts(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_scene_references_scene_id_fkey' AND conrelid='public.mos_scene_references'::regclass) THEN
    ALTER TABLE public."mos_scene_references" ADD CONSTRAINT "mos_scene_references_scene_id_fkey" FOREIGN KEY (scene_id) REFERENCES mos_scenes(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_scenes_content_id_fkey' AND conrelid='public.mos_scenes'::regclass) THEN
    ALTER TABLE public."mos_scenes" ADD CONSTRAINT "mos_scenes_content_id_fkey" FOREIGN KEY (content_id) REFERENCES mos_content(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_script_drafts_content_id_fkey' AND conrelid='public.mos_script_drafts'::regclass) THEN
    ALTER TABLE public."mos_script_drafts" ADD CONSTRAINT "mos_script_drafts_content_id_fkey" FOREIGN KEY (content_id) REFERENCES mos_content(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_script_drafts_job_id_fkey' AND conrelid='public.mos_script_drafts'::regclass) THEN
    ALTER TABLE public."mos_script_drafts" ADD CONSTRAINT "mos_script_drafts_job_id_fkey" FOREIGN KEY (job_id) REFERENCES mos_script_jobs(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_script_feedback_draft_id_fkey' AND conrelid='public.mos_script_feedback'::regclass) THEN
    ALTER TABLE public."mos_script_feedback" ADD CONSTRAINT "mos_script_feedback_draft_id_fkey" FOREIGN KEY (draft_id) REFERENCES mos_script_drafts(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_script_jobs_content_id_fkey' AND conrelid='public.mos_script_jobs'::regclass) THEN
    ALTER TABLE public."mos_script_jobs" ADD CONSTRAINT "mos_script_jobs_content_id_fkey" FOREIGN KEY (content_id) REFERENCES mos_content(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_settings_updated_by_user_id_fkey' AND conrelid='public.mos_settings'::regclass) THEN
    ALTER TABLE public."mos_settings" ADD CONSTRAINT "mos_settings_updated_by_user_id_fkey" FOREIGN KEY (updated_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_shoot_items_content_id_fkey' AND conrelid='public.mos_shoot_items'::regclass) THEN
    ALTER TABLE public."mos_shoot_items" ADD CONSTRAINT "mos_shoot_items_content_id_fkey" FOREIGN KEY (content_id) REFERENCES mos_content(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_shoot_items_request_id_fkey' AND conrelid='public.mos_shoot_items'::regclass) THEN
    ALTER TABLE public."mos_shoot_items" ADD CONSTRAINT "mos_shoot_items_request_id_fkey" FOREIGN KEY (request_id) REFERENCES mos_shoot_requests(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_shoot_items_scene_id_fkey' AND conrelid='public.mos_shoot_items'::regclass) THEN
    ALTER TABLE public."mos_shoot_items" ADD CONSTRAINT "mos_shoot_items_scene_id_fkey" FOREIGN KEY (scene_id) REFERENCES mos_scenes(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_task_reservations_assignee_user_id_fkey' AND conrelid='public.mos_task_reservations'::regclass) THEN
    ALTER TABLE public."mos_task_reservations" ADD CONSTRAINT "mos_task_reservations_assignee_user_id_fkey" FOREIGN KEY (assignee_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_task_reservations_consumed_task_id_fkey' AND conrelid='public.mos_task_reservations'::regclass) THEN
    ALTER TABLE public."mos_task_reservations" ADD CONSTRAINT "mos_task_reservations_consumed_task_id_fkey" FOREIGN KEY (consumed_task_id) REFERENCES workflow_role_tasks(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_task_reservations_content_id_fkey' AND conrelid='public.mos_task_reservations'::regclass) THEN
    ALTER TABLE public."mos_task_reservations" ADD CONSTRAINT "mos_task_reservations_content_id_fkey" FOREIGN KEY (content_id) REFERENCES mos_content(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_task_reservations_plan_id_fkey' AND conrelid='public.mos_task_reservations'::regclass) THEN
    ALTER TABLE public."mos_task_reservations" ADD CONSTRAINT "mos_task_reservations_plan_id_fkey" FOREIGN KEY (plan_id) REFERENCES mos_campaign_plans(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_task_reservations_row_id_fkey' AND conrelid='public.mos_task_reservations'::regclass) THEN
    ALTER TABLE public."mos_task_reservations" ADD CONSTRAINT "mos_task_reservations_row_id_fkey" FOREIGN KEY (row_id) REFERENCES mos_content_rows(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_task_reservations_superseded_by_plan_id_fkey' AND conrelid='public.mos_task_reservations'::regclass) THEN
    ALTER TABLE public."mos_task_reservations" ADD CONSTRAINT "mos_task_reservations_superseded_by_plan_id_fkey" FOREIGN KEY (superseded_by_plan_id) REFERENCES mos_campaign_plans(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_task_series_assignee_user_id_fkey' AND conrelid='public.mos_task_series'::regclass) THEN
    ALTER TABLE public."mos_task_series" ADD CONSTRAINT "mos_task_series_assignee_user_id_fkey" FOREIGN KEY (assignee_user_id) REFERENCES users(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_task_series_campaign_id_fkey' AND conrelid='public.mos_task_series'::regclass) THEN
    ALTER TABLE public."mos_task_series" ADD CONSTRAINT "mos_task_series_campaign_id_fkey" FOREIGN KEY (campaign_id) REFERENCES mos_campaigns(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_task_series_content_id_fkey' AND conrelid='public.mos_task_series'::regclass) THEN
    ALTER TABLE public."mos_task_series" ADD CONSTRAINT "mos_task_series_content_id_fkey" FOREIGN KEY (content_id) REFERENCES mos_content(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_task_series_created_by_user_id_fkey' AND conrelid='public.mos_task_series'::regclass) THEN
    ALTER TABLE public."mos_task_series" ADD CONSTRAINT "mos_task_series_created_by_user_id_fkey" FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_task_series_goal_id_fkey' AND conrelid='public.mos_task_series'::regclass) THEN
    ALTER TABLE public."mos_task_series" ADD CONSTRAINT "mos_task_series_goal_id_fkey" FOREIGN KEY (goal_id) REFERENCES mos_goals(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_user_capacity_user_id_fkey' AND conrelid='public.mos_user_capacity'::regclass) THEN
    ALTER TABLE public."mos_user_capacity" ADD CONSTRAINT "mos_user_capacity_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_xp_ledger_user_id_fkey' AND conrelid='public.mos_xp_ledger'::regclass) THEN
    ALTER TABLE public."mos_xp_ledger" ADD CONSTRAINT "mos_xp_ledger_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='notification_deliveries_notification_id_fkey' AND conrelid='public.notification_deliveries'::regclass) THEN
    ALTER TABLE public."notification_deliveries" ADD CONSTRAINT "notification_deliveries_notification_id_fkey" FOREIGN KEY (notification_id) REFERENCES notifications(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='notification_prefs_user_id_fkey' AND conrelid='public.notification_prefs'::regclass) THEN
    ALTER TABLE public."notification_prefs" ADD CONSTRAINT "notification_prefs_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='notification_rules_role_id_fkey' AND conrelid='public.notification_rules'::regclass) THEN
    ALTER TABLE public."notification_rules" ADD CONSTRAINT "notification_rules_role_id_fkey" FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='notifications_user_id_fkey' AND conrelid='public.notifications'::regclass) THEN
    ALTER TABLE public."notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='page_capture_manifest_artifact_id_fkey' AND conrelid='public.page_capture_manifest'::regclass) THEN
    ALTER TABLE public."page_capture_manifest" ADD CONSTRAINT "page_capture_manifest_artifact_id_fkey" FOREIGN KEY (artifact_id) REFERENCES raw_snapshot_artifacts(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='page_capture_manifest_snapshot_id_fkey' AND conrelid='public.page_capture_manifest'::regclass) THEN
    ALTER TABLE public."page_capture_manifest" ADD CONSTRAINT "page_capture_manifest_snapshot_id_fkey" FOREIGN KEY (snapshot_id) REFERENCES raw_snapshots(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='pdf_compress_jobs_file_id_fkey' AND conrelid='public.pdf_compress_jobs'::regclass) THEN
    ALTER TABLE public."pdf_compress_jobs" ADD CONSTRAINT "pdf_compress_jobs_file_id_fkey" FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='pdf_compress_jobs_result_file_id_fkey' AND conrelid='public.pdf_compress_jobs'::regclass) THEN
    ALTER TABLE public."pdf_compress_jobs" ADD CONSTRAINT "pdf_compress_jobs_result_file_id_fkey" FOREIGN KEY (result_file_id) REFERENCES files(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='portal_email_otp_claims_job_id_fkey' AND conrelid='public.portal_email_otp_claims'::regclass) THEN
    ALTER TABLE public."portal_email_otp_claims" ADD CONSTRAINT "portal_email_otp_claims_job_id_fkey" FOREIGN KEY (job_id) REFERENCES portal_registration_jobs(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='portal_registration_jobs_client_record_id_fkey' AND conrelid='public.portal_registration_jobs'::regclass) THEN
    ALTER TABLE public."portal_registration_jobs" ADD CONSTRAINT "portal_registration_jobs_client_record_id_fkey" FOREIGN KEY (client_record_id) REFERENCES records(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='portal_registration_jobs_interest_id_fkey' AND conrelid='public.portal_registration_jobs'::regclass) THEN
    ALTER TABLE public."portal_registration_jobs" ADD CONSTRAINT "portal_registration_jobs_interest_id_fkey" FOREIGN KEY (interest_id) REFERENCES client_project_interest(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='portal_registration_jobs_portal_record_id_fkey' AND conrelid='public.portal_registration_jobs'::regclass) THEN
    ALTER TABLE public."portal_registration_jobs" ADD CONSTRAINT "portal_registration_jobs_portal_record_id_fkey" FOREIGN KEY (portal_record_id) REFERENCES records(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='portal_registration_jobs_project_record_id_fkey' AND conrelid='public.portal_registration_jobs'::regclass) THEN
    ALTER TABLE public."portal_registration_jobs" ADD CONSTRAINT "portal_registration_jobs_project_record_id_fkey" FOREIGN KEY (project_record_id) REFERENCES records(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='posts_project_record_id_fkey' AND conrelid='public.posts'::regclass) THEN
    ALTER TABLE public."posts" ADD CONSTRAINT "posts_project_record_id_fkey" FOREIGN KEY (project_record_id) REFERENCES records(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='project_update_changes_run_id_fkey' AND conrelid='public.project_update_changes'::regclass) THEN
    ALTER TABLE public."project_update_changes" ADD CONSTRAINT "project_update_changes_run_id_fkey" FOREIGN KEY (run_id) REFERENCES project_update_runs(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='push_builtin_settings_whatsapp_inbox_user_id_fkey' AND conrelid='public.push_builtin_settings'::regclass) THEN
    ALTER TABLE public."push_builtin_settings" ADD CONSTRAINT "push_builtin_settings_whatsapp_inbox_user_id_fkey" FOREIGN KEY (whatsapp_inbox_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='push_outbox_user_id_fkey' AND conrelid='public.push_outbox'::regclass) THEN
    ALTER TABLE public."push_outbox" ADD CONSTRAINT "push_outbox_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='push_subscriptions_user_id_fkey' AND conrelid='public.push_subscriptions'::regclass) THEN
    ALTER TABLE public."push_subscriptions" ADD CONSTRAINT "push_subscriptions_user_id_fkey" FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='raw_blobs_aqar_evidence_listing_id_fkey' AND conrelid='public.raw_blobs'::regclass) THEN
    ALTER TABLE public."raw_blobs" ADD CONSTRAINT "raw_blobs_aqar_evidence_listing_id_fkey" FOREIGN KEY (aqar_evidence_listing_id) REFERENCES aqar_listing_evidence(listing_id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='raw_snapshot_artifacts_content_hash_fkey' AND conrelid='public.raw_snapshot_artifacts'::regclass) THEN
    ALTER TABLE public."raw_snapshot_artifacts" ADD CONSTRAINT "raw_snapshot_artifacts_content_hash_fkey" FOREIGN KEY (content_hash) REFERENCES raw_blobs(content_hash) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='raw_snapshot_artifacts_snapshot_id_fkey' AND conrelid='public.raw_snapshot_artifacts'::regclass) THEN
    ALTER TABLE public."raw_snapshot_artifacts" ADD CONSTRAINT "raw_snapshot_artifacts_snapshot_id_fkey" FOREIGN KEY (snapshot_id) REFERENCES raw_snapshots(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='raw_snapshots_source_fkey' AND conrelid='public.raw_snapshots'::regclass) THEN
    ALTER TABLE public."raw_snapshots" ADD CONSTRAINT "raw_snapshots_source_fkey" FOREIGN KEY (source) REFERENCES listing_sources(source_key) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='records_created_by_user_id_fkey' AND conrelid='public.records'::regclass) THEN
    ALTER TABLE public."records" ADD CONSTRAINT "records_created_by_user_id_fkey" FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='records_model_id_fkey' AND conrelid='public.records'::regclass) THEN
    ALTER TABLE public."records" ADD CONSTRAINT "records_model_id_fkey" FOREIGN KEY (model_id) REFERENCES models(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='reels_project_record_id_fkey' AND conrelid='public.reels'::regclass) THEN
    ALTER TABLE public."reels" ADD CONSTRAINT "reels_project_record_id_fkey" FOREIGN KEY (project_record_id) REFERENCES records(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='rega_lookup_jobs_listing_record_id_fkey' AND conrelid='public.rega_lookup_jobs'::regclass) THEN
    ALTER TABLE public."rega_lookup_jobs" ADD CONSTRAINT "rega_lookup_jobs_listing_record_id_fkey" FOREIGN KEY (listing_record_id) REFERENCES records(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='regions_created_by_user_id_fkey' AND conrelid='public.regions'::regclass) THEN
    ALTER TABLE public."regions" ADD CONSTRAINT "regions_created_by_user_id_fkey" FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='research_questions_answered_by_fkey' AND conrelid='public.research_questions'::regclass) THEN
    ALTER TABLE public."research_questions" ADD CONSTRAINT "research_questions_answered_by_fkey" FOREIGN KEY (answered_by) REFERENCES auth.users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='role_capabilities_role_id_fkey' AND conrelid='public.role_capabilities'::regclass) THEN
    ALTER TABLE public."role_capabilities" ADD CONSTRAINT "role_capabilities_role_id_fkey" FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='sales_experiments_control_process_version_id_fkey' AND conrelid='public.sales_experiments'::regclass) THEN
    ALTER TABLE public."sales_experiments" ADD CONSTRAINT "sales_experiments_control_process_version_id_fkey" FOREIGN KEY (control_process_version_id) REFERENCES sales_process_versions(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='sales_experiments_variant_process_version_id_fkey' AND conrelid='public.sales_experiments'::regclass) THEN
    ALTER TABLE public."sales_experiments" ADD CONSTRAINT "sales_experiments_variant_process_version_id_fkey" FOREIGN KEY (variant_process_version_id) REFERENCES sales_process_versions(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='sales_process_versions_sales_process_id_fkey' AND conrelid='public.sales_process_versions'::regclass) THEN
    ALTER TABLE public."sales_process_versions" ADD CONSTRAINT "sales_process_versions_sales_process_id_fkey" FOREIGN KEY (sales_process_id) REFERENCES sales_processes(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='schema_gap_events_platform_fkey' AND conrelid='public.schema_gap_events'::regclass) THEN
    ALTER TABLE public."schema_gap_events" ADD CONSTRAINT "schema_gap_events_platform_fkey" FOREIGN KEY (platform) REFERENCES listing_sources(source_key) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='shared_links_created_by_user_id_fkey' AND conrelid='public.shared_links'::regclass) THEN
    ALTER TABLE public."shared_links" ADD CONSTRAINT "shared_links_created_by_user_id_fkey" FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='shared_links_file_id_fkey' AND conrelid='public.shared_links'::regclass) THEN
    ALTER TABLE public."shared_links" ADD CONSTRAINT "shared_links_file_id_fkey" FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='social_file_settings_owner_user_id_fkey' AND conrelid='public.social_file_settings'::regclass) THEN
    ALTER TABLE public."social_file_settings" ADD CONSTRAINT "social_file_settings_owner_user_id_fkey" FOREIGN KEY (owner_user_id) REFERENCES users(id);
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='social_file_settings_root_folder_id_fkey' AND conrelid='public.social_file_settings'::regclass) THEN
    ALTER TABLE public."social_file_settings" ADD CONSTRAINT "social_file_settings_root_folder_id_fkey" FOREIGN KEY (root_folder_id) REFERENCES folders(id);
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='source_field_catalog_example_snapshot_id_fkey' AND conrelid='public.source_field_catalog'::regclass) THEN
    ALTER TABLE public."source_field_catalog" ADD CONSTRAINT "source_field_catalog_example_snapshot_id_fkey" FOREIGN KEY (example_snapshot_id) REFERENCES raw_snapshots(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='source_field_catalog_platform_fkey' AND conrelid='public.source_field_catalog'::regclass) THEN
    ALTER TABLE public."source_field_catalog" ADD CONSTRAINT "source_field_catalog_platform_fkey" FOREIGN KEY (platform) REFERENCES listing_sources(source_key) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='source_field_mappings_platform_fkey' AND conrelid='public.source_field_mappings'::regclass) THEN
    ALTER TABLE public."source_field_mappings" ADD CONSTRAINT "source_field_mappings_platform_fkey" FOREIGN KEY (platform) REFERENCES listing_sources(source_key) ON DELETE RESTRICT;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='surface_access_role_id_fkey' AND conrelid='public.surface_access'::regclass) THEN
    ALTER TABLE public."surface_access" ADD CONSTRAINT "surface_access_role_id_fkey" FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='tracked_link_events_link_id_fkey' AND conrelid='public.tracked_link_events'::regclass) THEN
    ALTER TABLE public."tracked_link_events" ADD CONSTRAINT "tracked_link_events_link_id_fkey" FOREIGN KEY (link_id) REFERENCES tracked_links(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='translation_field_policies_resource_kind_fkey' AND conrelid='public.translation_field_policies'::regclass) THEN
    ALTER TABLE public."translation_field_policies" ADD CONSTRAINT "translation_field_policies_resource_kind_fkey" FOREIGN KEY (resource_kind) REFERENCES translation_resources(resource_kind);
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='translation_revisions_resource_kind_entity_id_field_path_fkey' AND conrelid='public.translation_revisions'::regclass) THEN
    ALTER TABLE public."translation_revisions" ADD CONSTRAINT "translation_revisions_resource_kind_entity_id_field_path_fkey" FOREIGN KEY (resource_kind, entity_id, field_path) REFERENCES translation_units(resource_kind, entity_id, field_path) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='translation_segments_revision_id_fkey' AND conrelid='public.translation_segments'::regclass) THEN
    ALTER TABLE public."translation_segments" ADD CONSTRAINT "translation_segments_revision_id_fkey" FOREIGN KEY (revision_id) REFERENCES translation_revisions(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='translation_units_model_id_fkey' AND conrelid='public.translation_units'::regclass) THEN
    ALTER TABLE public."translation_units" ADD CONSTRAINT "translation_units_model_id_fkey" FOREIGN KEY (model_id) REFERENCES models(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='translation_units_resource_kind_fkey' AND conrelid='public.translation_units'::regclass) THEN
    ALTER TABLE public."translation_units" ADD CONSTRAINT "translation_units_resource_kind_fkey" FOREIGN KEY (resource_kind) REFERENCES translation_resources(resource_kind);
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='translation_variants_active_revision_id_fkey' AND conrelid='public.translation_variants'::regclass) THEN
    ALTER TABLE public."translation_variants" ADD CONSTRAINT "translation_variants_active_revision_id_fkey" FOREIGN KEY (active_revision_id) REFERENCES translation_revisions(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='translation_variants_last_approved_revision_id_fkey' AND conrelid='public.translation_variants'::regclass) THEN
    ALTER TABLE public."translation_variants" ADD CONSTRAINT "translation_variants_last_approved_revision_id_fkey" FOREIGN KEY (last_approved_revision_id) REFERENCES translation_revisions(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='translation_variants_resource_kind_entity_id_field_path_fkey' AND conrelid='public.translation_variants'::regclass) THEN
    ALTER TABLE public."translation_variants" ADD CONSTRAINT "translation_variants_resource_kind_entity_id_field_path_fkey" FOREIGN KEY (resource_kind, entity_id, field_path) REFERENCES translation_units(resource_kind, entity_id, field_path) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='users_profile_id_fkey' AND conrelid='public.users'::regclass) THEN
    ALTER TABLE public."users" ADD CONSTRAINT "users_profile_id_fkey" FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='wassel_documents_approval_updated_by_fkey' AND conrelid='public.wassel_documents'::regclass) THEN
    ALTER TABLE public."wassel_documents" ADD CONSTRAINT "wassel_documents_approval_updated_by_fkey" FOREIGN KEY (approval_updated_by) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='wassel_documents_file_id_fkey' AND conrelid='public.wassel_documents'::regclass) THEN
    ALTER TABLE public."wassel_documents" ADD CONSTRAINT "wassel_documents_file_id_fkey" FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='wassel_documents_last_edited_by_user_id_fkey' AND conrelid='public.wassel_documents'::regclass) THEN
    ALTER TABLE public."wassel_documents" ADD CONSTRAINT "wassel_documents_last_edited_by_user_id_fkey" FOREIGN KEY (last_edited_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='wassell_sales_config_default_sales_rep_fkey' AND conrelid='public.wassell_sales_config'::regclass) THEN
    ALTER TABLE public."wassell_sales_config" ADD CONSTRAINT "wassell_sales_config_default_sales_rep_fkey" FOREIGN KEY (default_sales_rep) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='webhook_payloads_consumed_by_fkey' AND conrelid='public.webhook_payloads'::regclass) THEN
    ALTER TABLE public."webhook_payloads" ADD CONSTRAINT "webhook_payloads_consumed_by_fkey" FOREIGN KEY (consumed_by) REFERENCES auth.users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='webhook_payloads_slug_id_fkey' AND conrelid='public.webhook_payloads'::regclass) THEN
    ALTER TABLE public."webhook_payloads" ADD CONSTRAINT "webhook_payloads_slug_id_fkey" FOREIGN KEY (slug_id) REFERENCES webhook_slugs(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='webhook_slugs_created_by_fkey' AND conrelid='public.webhook_slugs'::regclass) THEN
    ALTER TABLE public."webhook_slugs" ADD CONSTRAINT "webhook_slugs_created_by_fkey" FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='whatsapp_ai_replies_job_id_fkey' AND conrelid='public.whatsapp_ai_replies'::regclass) THEN
    ALTER TABLE public."whatsapp_ai_replies" ADD CONSTRAINT "whatsapp_ai_replies_job_id_fkey" FOREIGN KEY (job_id) REFERENCES claude_jobs(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='workflow_capture_models_model_id_fkey' AND conrelid='public.workflow_capture_models'::regclass) THEN
    ALTER TABLE public."workflow_capture_models" ADD CONSTRAINT "workflow_capture_models_model_id_fkey" FOREIGN KEY (model_id) REFERENCES models(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='workflow_role_tasks_assignee_user_id_fkey' AND conrelid='public.workflow_role_tasks'::regclass) THEN
    ALTER TABLE public."workflow_role_tasks" ADD CONSTRAINT "workflow_role_tasks_assignee_user_id_fkey" FOREIGN KEY (assignee_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='workflow_role_tasks_blocked_by_fkey' AND conrelid='public.workflow_role_tasks'::regclass) THEN
    ALTER TABLE public."workflow_role_tasks" ADD CONSTRAINT "workflow_role_tasks_blocked_by_fkey" FOREIGN KEY (blocked_by) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='workflow_role_tasks_closed_by_user_id_fkey' AND conrelid='public.workflow_role_tasks'::regclass) THEN
    ALTER TABLE public."workflow_role_tasks" ADD CONSTRAINT "workflow_role_tasks_closed_by_user_id_fkey" FOREIGN KEY (closed_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='workflow_role_tasks_offered_to_user_id_fkey' AND conrelid='public.workflow_role_tasks'::regclass) THEN
    ALTER TABLE public."workflow_role_tasks" ADD CONSTRAINT "workflow_role_tasks_offered_to_user_id_fkey" FOREIGN KEY (offered_to_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='workflow_role_tasks_reservation_id_fkey' AND conrelid='public.workflow_role_tasks'::regclass) THEN
    ALTER TABLE public."workflow_role_tasks" ADD CONSTRAINT "workflow_role_tasks_reservation_id_fkey" FOREIGN KEY (reservation_id) REFERENCES mos_task_reservations(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='workflow_role_tasks_workflow_version_id_fkey' AND conrelid='public.workflow_role_tasks'::regclass) THEN
    ALTER TABLE public."workflow_role_tasks" ADD CONSTRAINT "workflow_role_tasks_workflow_version_id_fkey" FOREIGN KEY (workflow_version_id) REFERENCES workflow_versions(id);
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='workflow_versions_created_by_user_id_fkey' AND conrelid='public.workflow_versions'::regclass) THEN
    ALTER TABLE public."workflow_versions" ADD CONSTRAINT "workflow_versions_created_by_user_id_fkey" FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='workflow_versions_workflow_id_fkey' AND conrelid='public.workflow_versions'::regclass) THEN
    ALTER TABLE public."workflow_versions" ADD CONSTRAINT "workflow_versions_workflow_id_fkey" FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='workflows_group_id_fkey' AND conrelid='public.workflows'::regclass) THEN
    ALTER TABLE public."workflows" ADD CONSTRAINT "workflows_group_id_fkey" FOREIGN KEY (group_id) REFERENCES workflow_groups(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='workflows_trigger_model_id_fkey' AND conrelid='public.workflows'::regclass) THEN
    ALTER TABLE public."workflows" ADD CONSTRAINT "workflows_trigger_model_id_fkey" FOREIGN KEY (trigger_model_id) REFERENCES models(id) ON DELETE CASCADE;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='workflows_trigger_webhook_slug_id_fkey' AND conrelid='public.workflows'::regclass) THEN
    ALTER TABLE public."workflows" ADD CONSTRAINT "workflows_trigger_webhook_slug_id_fkey" FOREIGN KEY (trigger_webhook_slug_id) REFERENCES webhook_slugs(id) ON DELETE SET NULL;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_task_blocked_needs_reason' AND conrelid='public.mkt_content_tasks'::regclass) THEN
    ALTER TABLE public."mkt_content_tasks" ADD CONSTRAINT "mkt_task_blocked_needs_reason" CHECK (((status <> 'blocked'::text) OR (blocked_reason IS NOT NULL) OR (depends_on_task_id IS NOT NULL))) NOT VALID;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mkt_pub_published_has_url' AND conrelid='public.mkt_publications'::regclass) THEN
    ALTER TABLE public."mkt_publications" ADD CONSTRAINT "mkt_pub_published_has_url" CHECK (((status <> 'published'::text) OR (published_url IS NOT NULL) OR (platform_post_id IS NOT NULL))) NOT VALID;
  END IF;
END
$fk$;
DO $fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='mos_task_reservations_one_subject' AND conrelid='public.mos_task_reservations'::regclass) THEN
    ALTER TABLE public."mos_task_reservations" ADD CONSTRAINT "mos_task_reservations_one_subject" CHECK ((num_nonnulls(content_id, row_id) <= 1)) NOT VALID;
  END IF;
END
$fk$;
