-- Smoke test for the file label and named papers (migration 20261109100000_library_reach.sql).
-- Production-safe: synthetic people, records and files inside one transaction that ends in
-- ROLLBACK, so nothing is kept. Run it on the TEST company only, never on a customer's database.
-- Each check writes one row; the last SELECT lists them, and every ok must be true.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TEMP TABLE smoke(n serial PRIMARY KEY, name text NOT NULL, ok boolean, detail text);
CREATE TEMP TABLE ids(k text PRIMARY KEY, v uuid);
GRANT ALL ON smoke TO authenticated; GRANT ALL ON SEQUENCE smoke_n_seq TO authenticated; GRANT SELECT ON ids TO authenticated;
INSERT INTO ids VALUES ('projects', (SELECT id FROM public.models WHERE name = 'all_projects')),
                       ('units', (SELECT id FROM public.models WHERE name = 'units')),
                       ('clients', (SELECT id FROM public.models WHERE name = 'clients'));

-- People: an inventory manager (approver), an inventory editor, two salespeople, customer service.
INSERT INTO public.users(id, name_ar, name_en, email, auth_uid, is_active) VALUES
 ('a0000000-0000-4000-8000-000000000001', 'مدير المخزون', 'Smoke approver', 'smoke-approver@example.invalid', 'b0000000-0000-4000-8000-000000000001', true),
 ('a0000000-0000-4000-8000-000000000002', 'محرر', 'Smoke editor', 'smoke-editor@example.invalid', 'b0000000-0000-4000-8000-000000000002', true),
 ('a0000000-0000-4000-8000-000000000003', 'مبيعات', 'Smoke agent', 'smoke-agent@example.invalid', 'b0000000-0000-4000-8000-000000000003', true),
 ('a0000000-0000-4000-8000-000000000004', 'خدمة العملاء', 'Smoke service', 'smoke-service@example.invalid', 'b0000000-0000-4000-8000-000000000004', true),
 ('a0000000-0000-4000-8000-000000000005', 'مبيعات ٢', 'Smoke agent two', 'smoke-agent2@example.invalid', 'b0000000-0000-4000-8000-000000000005', true);
WITH m AS (
  INSERT INTO public.app_workspace_members(workspace_id, user_id, status)
  SELECT w.id, v.uid, 'active'
    FROM (VALUES ('a0000000-0000-4000-8000-000000000001'::uuid, 'inventory'), ('a0000000-0000-4000-8000-000000000002'::uuid, 'inventory'),
                 ('a0000000-0000-4000-8000-000000000003'::uuid, 'sales'), ('a0000000-0000-4000-8000-000000000004'::uuid, 'sales'),
                 ('a0000000-0000-4000-8000-000000000005'::uuid, 'sales')) v(uid, kind)
    JOIN public.app_workspaces w ON w.kind = v.kind
  RETURNING id, workspace_id, user_id)
INSERT INTO public.app_workspace_member_roles(member_id, role_id)
SELECT m.id, r.id FROM m
  JOIN (VALUES ('a0000000-0000-4000-8000-000000000001'::uuid, 'manager'), ('a0000000-0000-4000-8000-000000000002'::uuid, 'editor'),
               ('a0000000-0000-4000-8000-000000000003'::uuid, 'agent'), ('a0000000-0000-4000-8000-000000000004'::uuid, 'customer_service'),
               ('a0000000-0000-4000-8000-000000000005'::uuid, 'agent')) v(uid, rk) ON v.uid = m.user_id
  JOIN public.app_workspace_roles r ON r.workspace_id = m.workspace_id AND r.key = v.rk;

-- Records: one project, the first agent's client, the second agent's client.
INSERT INTO public.records(id, model_id, data) VALUES
 ('c0000000-0000-4000-8000-000000000001', (SELECT v FROM ids WHERE k = 'projects'), '{"project_name": "Smoke project"}'),
 ('c0000000-0000-4000-8000-000000000002', (SELECT v FROM ids WHERE k = 'clients'), '{"name": "Smoke client one", "client_owner": "a0000000-0000-4000-8000-000000000003"}'),
 ('c0000000-0000-4000-8000-000000000003', (SELECT v FROM ids WHERE k = 'clients'), '{"name": "Smoke client two", "client_owner": "a0000000-0000-4000-8000-000000000005"}'),
 ('c0000000-0000-4000-8000-000000000004', (SELECT v FROM ids WHERE k = 'units'), '{"unit_number": "SMOKE-1", "project_id": "c0000000-0000-4000-8000-000000000001"}');

-- Uploads, each by its own person into their own folder.
SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
INSERT INTO public.files(id, uploaded_by_user_id, owner_user_id, original_name, mime_type, size_bytes, storage_bucket, storage_path, kind, document_type, model_id, record_id) VALUES
 ('d0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000002', 'editor-brochure.pdf',
  'application/pdf', 1000, 'wassel-files', 'b0000000-0000-4000-8000-000000000002/editor-brochure.pdf', 'pdf', 'brochure', (SELECT v FROM ids WHERE k = 'projects'), 'c0000000-0000-4000-8000-000000000001');
INSERT INTO public.files(id, uploaded_by_user_id, owner_user_id, original_name, mime_type, size_bytes, storage_bucket, storage_path, kind, document_type, reach, model_id, record_id) VALUES
 ('d0000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000002', 'editor-photo.jpg',
  'image/jpeg', 1000, 'wassel-files', 'b0000000-0000-4000-8000-000000000002/editor-photo.jpg', 'image', 'gallery_image', 'public', (SELECT v FROM ids WHERE k = 'projects'), 'c0000000-0000-4000-8000-000000000001');
RESET ROLE;

SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
INSERT INTO public.files(id, uploaded_by_user_id, owner_user_id, original_name, mime_type, size_bytes, storage_bucket, storage_path, kind, document_type, model_id, record_id) VALUES
 ('d0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'approver-brochure.pdf',
  'application/pdf', 1000, 'wassel-files', 'b0000000-0000-4000-8000-000000000001/approver-brochure.pdf', 'pdf', 'brochure', (SELECT v FROM ids WHERE k = 'projects'), 'c0000000-0000-4000-8000-000000000001'),
 ('d0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'price-list.pdf',
  'application/pdf', 1000, 'wassel-files', 'b0000000-0000-4000-8000-000000000001/price-list.pdf', 'pdf', 'price_list', (SELECT v FROM ids WHERE k = 'projects'), 'c0000000-0000-4000-8000-000000000001'),
 ('d0000000-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'unit-plan.pdf',
  'application/pdf', 1000, 'wassel-files', 'b0000000-0000-4000-8000-000000000001/unit-plan.pdf', 'pdf', 'plan', (SELECT v FROM ids WHERE k = 'units'), 'c0000000-0000-4000-8000-000000000004');
RESET ROLE;

SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
INSERT INTO public.files(id, uploaded_by_user_id, owner_user_id, original_name, mime_type, size_bytes, storage_bucket, storage_path, kind, document_type, model_id, record_id) VALUES
 ('d0000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000003', 'client-id.pdf',
  'application/pdf', 1000, 'wassel-files', 'b0000000-0000-4000-8000-000000000003/client-id.pdf', 'pdf', 'national_id', (SELECT v FROM ids WHERE k = 'clients'), 'c0000000-0000-4000-8000-000000000002');
RESET ROLE;
-- Record links are filled in at commit (a deferred trigger); settle them now, as a real save does.
SET CONSTRAINTS ALL IMMEDIATE;

-- The label each upload got.
INSERT INTO smoke(name, ok, detail) SELECT 'an editor''s brochure waits at staff', reach = 'staff' AND reach_waiting, reach || ' waiting=' || reach_waiting
  FROM public.files WHERE id = 'd0000000-0000-4000-8000-000000000001';
INSERT INTO smoke(name, ok, detail) SELECT 'an editor cannot set public on upload', reach = 'staff' AND reach_waiting, reach || ' waiting=' || reach_waiting
  FROM public.files WHERE id = 'd0000000-0000-4000-8000-000000000005';
INSERT INTO smoke(name, ok, detail) SELECT 'an approver''s brochure is client-ready', reach = 'clients' AND NOT reach_waiting AND usage_rights = 'approved',
  reach || ' ' || coalesce(usage_rights, '-') FROM public.files WHERE id = 'd0000000-0000-4000-8000-000000000002';
INSERT INTO smoke(name, ok, detail) SELECT 'a price list always waits', reach = 'staff' AND reach_waiting, reach || ' waiting=' || reach_waiting
  FROM public.files WHERE id = 'd0000000-0000-4000-8000-000000000003';
INSERT INTO smoke(name, ok, detail) SELECT 'an ID is named', reach = 'named' AND confidentiality = 'restricted', reach || ' ' || confidentiality
  FROM public.files WHERE id = 'd0000000-0000-4000-8000-000000000004';
INSERT INTO smoke(name, ok, detail) SELECT 'a project send offers only client-ready files',
  array_agg(id ORDER BY id) = ARRAY['d0000000-0000-4000-8000-000000000002'::uuid], array_agg(id ORDER BY id)::text
  FROM app_private.project_sendable_files('c0000000-0000-4000-8000-000000000001');
INSERT INTO smoke(name, ok, detail) SELECT 'only client-ready files may leave',
  app_private.share_file_ok(a) AND NOT app_private.share_file_ok(b) AND NOT app_private.share_file_ok(c), NULL
  FROM public.files a, public.files b, public.files c
 WHERE a.id = 'd0000000-0000-4000-8000-000000000002' AND b.id = 'd0000000-0000-4000-8000-000000000001' AND c.id = 'd0000000-0000-4000-8000-000000000004';

-- Approving.
SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  BEGIN
    PERFORM public.app_file_reach_set('d0000000-0000-4000-8000-000000000001', 'clients');
    INSERT INTO smoke(name, ok, detail) VALUES ('an editor cannot approve', false, 'it was allowed');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO smoke(name, ok, detail) VALUES ('an editor cannot approve', SQLERRM LIKE 'reach_not_allowed%', SQLERRM);
  END;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$ DECLARE r jsonb; BEGIN
  BEGIN
    r := public.app_file_reach_set('d0000000-0000-4000-8000-000000000001', 'clients');
    INSERT INTO smoke(name, ok, detail) VALUES ('an approver approves', r->>'reach' = 'clients' AND NOT (r->>'reach_waiting')::boolean, r::text);
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO smoke(name, ok, detail) VALUES ('an approver approves', false, SQLERRM);
  END;
  BEGIN
    PERFORM public.app_file_reach_set('d0000000-0000-4000-8000-000000000004', 'clients');
    INSERT INTO smoke(name, ok, detail) VALUES ('an approver cannot see or loosen an ID', false, 'it was allowed');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO smoke(name, ok, detail) VALUES ('an approver cannot see or loosen an ID', SQLERRM LIKE 'file_not_found%' OR SQLERRM LIKE 'reach_not_allowed%', SQLERRM);
  END;
END $$;
RESET ROLE;

-- Changing a file's details.
SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$ DECLARE r jsonb; BEGIN
  BEGIN
    r := public.app_file_edit('d0000000-0000-4000-8000-000000000002', '{"title": "Smoke brochure, renamed", "subjects": ["brochure", "render"]}'::jsonb);
    INSERT INTO smoke(name, ok, detail) VALUES ('an inventory editor renames project material', r->>'title' = 'Smoke brochure, renamed'
      AND (SELECT count(*) FROM public.file_subjects WHERE file_id = 'd0000000-0000-4000-8000-000000000002') = 2, r->>'title');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO smoke(name, ok, detail) VALUES ('an inventory editor renames project material', false, SQLERRM);
  END;
  BEGIN
    PERFORM public.app_file_edit('d0000000-0000-4000-8000-000000000002', '{"document_type": "national_id"}'::jsonb);
    INSERT INTO smoke(name, ok, detail) VALUES ('an inventory editor cannot move a file onto the deal shelf', false, 'it was allowed');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO smoke(name, ok, detail) VALUES ('an inventory editor cannot move a file onto the deal shelf', SQLERRM LIKE 'edit_not_allowed%', SQLERRM);
  END;
  r := public.app_file_rights(ARRAY['d0000000-0000-4000-8000-000000000002'::uuid]);
  INSERT INTO smoke(name, ok, detail) VALUES ('the rights say an editor edits but does not approve or delete',
    (r->'d0000000-0000-4000-8000-000000000002'->>'edit')::boolean AND NOT (r->'d0000000-0000-4000-8000-000000000002'->>'approve')::boolean
    AND NOT (r->'d0000000-0000-4000-8000-000000000002'->>'delete')::boolean, r::text);
  r := public.app_file_rights(ARRAY['d0000000-0000-4000-8000-000000000001'::uuid]);
  INSERT INTO smoke(name, ok, detail) VALUES ('the uploader may delete their own file',
    (r->'d0000000-0000-4000-8000-000000000001'->>'delete')::boolean, r::text);
  INSERT INTO smoke(name, ok, detail) SELECT 'type labels are readable', count(*) > 20, count(*)::text FROM public.file_document_types;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-4000-8000-000000000004","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  BEGIN
    PERFORM public.app_file_edit('d0000000-0000-4000-8000-000000000002', '{"title": "x"}'::jsonb);
    INSERT INTO smoke(name, ok, detail) VALUES ('customer service cannot change project material', false, 'it was allowed');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO smoke(name, ok, detail) VALUES ('customer service cannot change project material', SQLERRM LIKE 'edit_not_allowed%', SQLERRM);
  END;
END $$;
RESET ROLE;

-- Who sees the ID.
SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
INSERT INTO smoke(name, ok, detail) SELECT 'the salesperson sees their own client''s ID', count(*) = 1, count(*)::text
  FROM public.files WHERE id = 'd0000000-0000-4000-8000-000000000004';
RESET ROLE;
SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-4000-8000-000000000005","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
INSERT INTO smoke(name, ok, detail) SELECT 'another salesperson does not', count(*) = 0, count(*)::text
  FROM public.files WHERE id = 'd0000000-0000-4000-8000-000000000004';
RESET ROLE;
SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-4000-8000-000000000004","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
INSERT INTO smoke(name, ok, detail) SELECT 'customer service sees the client but not the ID',
  (SELECT count(*) FROM public.records WHERE id = 'c0000000-0000-4000-8000-000000000002') = 1 AND count(*) = 0, count(*)::text
  FROM public.files WHERE id = 'd0000000-0000-4000-8000-000000000004';
INSERT INTO smoke(name, ok, detail) SELECT 'customer service sees the project''s brochure', count(*) = 1, count(*)::text
  FROM public.files WHERE id = 'd0000000-0000-4000-8000-000000000002';
DO $$ DECLARE r jsonb; BEGIN
  BEGIN
    r := public.business_files_search(NULL, '{}'::jsonb);
    INSERT INTO smoke(name, ok, detail) VALUES ('the library search opens without files.manage',
      (r->>'total')::int >= 1 AND NOT (r::text LIKE '%d0000000-0000-4000-8000-000000000004%'), 'total ' || (r->>'total'));
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO smoke(name, ok, detail) VALUES ('the library search opens without files.manage', false, SQLERRM);
  END;
END $$;
RESET ROLE;

-- The shelves' reads.
SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$ DECLARE r jsonb; p jsonb; BEGIN
  BEGIN
    r := public.app_project_material();
    SELECT x INTO p FROM jsonb_array_elements(r) x WHERE x->>'id' = 'c0000000-0000-4000-8000-000000000001';
    INSERT INTO smoke(name, ok, detail) VALUES ('project material counts what may go to clients',
      (p->>'brochure')::boolean AND p->>'price_list' = 'waiting' AND (p->>'waiting')::int = 2, p::text);
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO smoke(name, ok, detail) VALUES ('project material counts what may go to clients', false, SQLERRM);
  END;
  BEGIN
    r := public.app_file_uses('d0000000-0000-4000-8000-000000000002');
    INSERT INTO smoke(name, ok, detail) VALUES ('a file lists where it is used', (r->>'total')::int >= 1
      AND EXISTS (SELECT 1 FROM jsonb_array_elements(r->'uses') u WHERE u->>'kind' = 'record'), r::text);
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO smoke(name, ok, detail) VALUES ('a file lists where it is used', false, SQLERRM);
  END;
  BEGIN
    r := public.business_files_search(NULL, '{"shelf": ["project"], "waiting": true, "record_id": "c0000000-0000-4000-8000-000000000001"}'::jsonb);
    INSERT INTO smoke(name, ok, detail) VALUES ('the waiting list shows the two waiting files', (r->>'total')::int = 2,
      'synthetic project total ' || (r->>'total'));
    r := public.business_files_search(NULL, '{"linked_model": "all_projects", "reach": ["clients", "public"]}'::jsonb, 'created_desc', 1, 200);
    INSERT INTO smoke(name, ok, detail) VALUES ('the sales kit includes a unit-linked client file',
      r::text LIKE '%d0000000-0000-4000-8000-000000000006%' AND r::text LIKE '%d0000000-0000-4000-8000-000000000002%', r::text);
    r := public.business_files_search(NULL, '{"unlinked": true}'::jsonb);
    INSERT INTO smoke(name, ok, detail) VALUES ('attached files are not unlinked',
      NOT (r::text LIKE '%d0000000-0000-4000-8000-000000000002%'), 'total ' || (r->>'total'));
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO smoke(name, ok, detail) VALUES ('the waiting list shows the two waiting files', false, SQLERRM);
  END;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  BEGIN
    PERFORM public.app_pm_papers();
    INSERT INTO smoke(name, ok, detail) VALUES ('property papers need their permission', false, 'it opened');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO smoke(name, ok, detail) VALUES ('property papers need their permission', SQLERRM LIKE 'not_allowed%', SQLERRM);
  END;
  BEGIN
    PERFORM public.app_project_material();
    INSERT INTO smoke(name, ok, detail) VALUES ('project material opens for everyone with projects', true, NULL);
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO smoke(name, ok, detail) VALUES ('project material opens for everyone with projects', false, SQLERRM);
  END;
END $$;
RESET ROLE;

-- Labels that change: expiry, retyping, an older writer, a writer with nobody signed in.
UPDATE public.files SET valid_until = now() - interval '1 day' WHERE id = 'd0000000-0000-4000-8000-000000000002';
INSERT INTO smoke(name, ok, detail) SELECT 'an expired file does not leave', NOT app_private.share_file_ok(f), NULL
  FROM public.files f WHERE id = 'd0000000-0000-4000-8000-000000000002';
UPDATE public.files SET document_type = 'sales_contract' WHERE id = 'd0000000-0000-4000-8000-000000000002';
INSERT INTO smoke(name, ok, detail) SELECT 'retyped to a contract, it becomes named', reach = 'named', reach
  FROM public.files WHERE id = 'd0000000-0000-4000-8000-000000000002';
UPDATE public.files SET usage_rights = 'approved' WHERE id = 'd0000000-0000-4000-8000-000000000003';
INSERT INTO smoke(name, ok, detail) SELECT 'a writer with nobody signed in cannot approve', reach = 'staff', reach
  FROM public.files WHERE id = 'd0000000-0000-4000-8000-000000000003';
UPDATE public.files SET usage_rights = 'do_not_use' WHERE id = 'd0000000-0000-4000-8000-000000000001';
INSERT INTO smoke(name, ok, detail) SELECT 'an older screen''s do-not-use tightens it', reach = 'staff', reach || ' ' || usage_rights
  FROM public.files WHERE id = 'd0000000-0000-4000-8000-000000000001';
INSERT INTO smoke(name, ok, detail) SELECT 'the portal lists named papers on its rows',
  position('restricted' IN pg_get_functiondef('public.app_pm_portal_files()'::regprocedure)) = 0, NULL;

SELECT n, name, ok, detail FROM smoke ORDER BY n;
ROLLBACK;
