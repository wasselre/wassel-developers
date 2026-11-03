-- Access smoke test (docs/workspaces-access.md). Run on a test company only, never on a customer's.
-- Each block creates synthetic people with limited roles, acts as them with SET LOCAL ROLE authenticated
-- and request.jwt.claims, and ends by raising its report: OUT: when every step held, FAILED: when a
-- refusal did not happen. The raise is what rolls everything back, so nothing stays behind.
-- Send each DO block on its own, inside BEGIN; ... ROLLBACK;.

-- ---------------------------------------------------------------- saves, deletes and scope
DO $proof$
DECLARE
  out_lines text[] := '{}';
  ws uuid := app_private.workspace_of_kind('sales');
  iw uuid := app_private.workspace_of_kind('inventory');
  owner_uid uuid;
  agent uuid := gen_random_uuid(); agent_auth uuid := gen_random_uuid();
  other uuid := gen_random_uuid(); other_auth uuid := gen_random_uuid();
  buddy uuid := gen_random_uuid(); buddy_auth uuid := gen_random_uuid();
  team uuid;
  role_id uuid; member_id uuid; other_member uuid; buddy_member uuid;
  m_clients uuid; m_contacts uuid; m_units uuid; m_projects uuid; m_chat_t uuid; m_decks uuid;
  mine uuid := gen_random_uuid(); theirs uuid := gen_random_uuid(); buddys uuid := gen_random_uuid();
  my_contact uuid := gen_random_uuid(); their_contact uuid := gen_random_uuid();
  project uuid := gen_random_uuid(); unit uuid := gen_random_uuid(); deal_mine uuid := gen_random_uuid(); deal_theirs uuid := gen_random_uuid();
  n int; v jsonb; msg text; ok boolean; profile uuid;
BEGIN
  SELECT id INTO m_clients FROM models WHERE name='clients';
  SELECT id INTO m_contacts FROM models WHERE name='contacts';
  SELECT id INTO m_units FROM models WHERE name='units';
  SELECT id INTO m_projects FROM models WHERE name='all_projects';
  SELECT id INTO m_chat_t FROM models WHERE name='chat_templates';
  SELECT id INTO m_decks FROM models WHERE name='decks';
  SELECT profile_id INTO profile FROM users WHERE id NOT IN (SELECT user_id FROM app_system_owners) LIMIT 1;
  profile := coalesce(profile, '5c0f2a8e-3b1d-4e6a-9f27-1d8c4b7a2e90');
  SELECT u.auth_uid INTO owner_uid FROM users u JOIN app_system_owners o ON o.user_id = u.id LIMIT 1;

  INSERT INTO users(id,name_ar,name_en,email,profile_id,auth_uid,is_active) VALUES
    (agent,'مختبر','Limited rep','limited.proof@example.test',profile,agent_auth,true),
    (other,'زميل','Other rep','other.proof@example.test',profile,other_auth,true),
    (buddy,'زميل فريق','Team mate','buddy.proof@example.test',profile,buddy_auth,true);

  -- A limited role: clients own, contacts own (no delete), deals own. Nothing in Inventory but the default viewer.
  INSERT INTO app_workspace_roles(workspace_id,key,name_en,name_ar) VALUES (ws,'proof_limited','Limited','محدود') RETURNING id INTO role_id;
  INSERT INTO app_workspace_role_permissions(role_id,permission_key,scope) VALUES
    (role_id,'clients.view','own'),(role_id,'clients.edit','own'),(role_id,'contacts.view','own'),(role_id,'contacts.edit','own'),(role_id,'deals.view','own');
  INSERT INTO app_workspace_teams(workspace_id,name_en,name_ar) VALUES (ws,'Proof team','فريق') RETURNING id INTO team;
  INSERT INTO app_workspace_members(workspace_id,user_id,status,team_id) VALUES (ws,agent,'active',team) RETURNING id INTO member_id;
  INSERT INTO app_workspace_member_roles(member_id,role_id) VALUES (member_id,role_id);
  INSERT INTO app_workspace_members(workspace_id,user_id,status,team_id) VALUES (ws,buddy,'active',team) RETURNING id INTO buddy_member;
  INSERT INTO app_workspace_members(workspace_id,user_id,status) VALUES (ws,other,'active') RETURNING id INTO other_member;

  INSERT INTO records(id,model_id,data,created_by_user_id) VALUES
    (mine,m_clients,jsonb_build_object('client_name','Mine','phone_number','0500000101','client_owner',agent),agent),
    (theirs,m_clients,jsonb_build_object('client_name','Theirs','phone_number','0500000102','client_owner',other),other),
    (buddys,m_clients,jsonb_build_object('client_name','Team mate''s','phone_number','0500000103','client_owner',buddy),buddy),
    (my_contact,m_contacts,'{"name":"My contact"}',agent),(their_contact,m_contacts,'{"name":"Their contact"}',other);

  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub',agent_auth,'role','authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  v := public.app_access_me();
  out_lines := out_lines || format('app_access_me: %s kinds, %s model grants, deals.view=%s', jsonb_array_length(v->'kinds'), jsonb_array_length(v->'model_grants'),
    (SELECT w->'permissions'->>'deals.view' FROM jsonb_array_elements(v->'workspaces') w WHERE w->>'kind'='sales'));

  -- Sees only their scope.
  SELECT count(*) INTO n FROM records WHERE model_id=m_clients;
  out_lines := out_lines || format('own scope sees %s of 3 clients', n);
  SELECT count(*) INTO n FROM records WHERE model_id=m_contacts;
  out_lines := out_lines || format('own scope sees %s of 2 contacts', n);

  -- A save the role allows.
  PERFORM public.record_save(m_contacts, my_contact, '{"name":"My contact, edited"}'::jsonb, NULL, NULL);
  out_lines := out_lines || ('ALLOWED save own contact: ok')::text;
  PERFORM public.record_save(m_contacts, gen_random_uuid(), '{"name":"New contact"}'::jsonb, other, NULL);
  SELECT count(*) INTO n FROM records WHERE model_id=m_contacts AND data->>'name'='New contact' AND created_by_user_id=agent;
  out_lines := out_lines || format('ALLOWED create contact: ok, creator forced to the caller: %s', n);
  PERFORM public.app_sales_record_save(m_clients, mine, (SELECT data FROM records WHERE id=mine) || '{"budget":1200000}', NULL, (SELECT version FROM records WHERE id=mine));
  out_lines := out_lines || ('ALLOWED save own client through the sales flow: ok')::text;

  -- Saves the role does not allow.
  BEGIN PERFORM public.record_save(m_contacts, their_contact, '{"name":"Hijacked"}'::jsonb, NULL, NULL); out_lines := out_lines || ('REFUSE someone else''s contact: NOT REFUSED')::text;
  EXCEPTION WHEN others THEN out_lines := out_lines || format('REFUSED someone else''s contact: %s %s', SQLSTATE, SQLERRM); END;
  BEGIN PERFORM public.record_save(m_contacts, theirs, '{"name":"Wrong model"}'::jsonb, NULL, NULL); out_lines := out_lines || ('REFUSE a client through contacts: NOT REFUSED')::text;
  EXCEPTION WHEN others THEN out_lines := out_lines || format('REFUSED a client id through the contacts model: %s %s', SQLSTATE, SQLERRM); END;
  BEGIN PERFORM public.app_sales_record_save(m_clients, theirs, '{"client_name":"Hijacked","phone_number":"0500000102"}'::jsonb, NULL, 1); out_lines := out_lines || ('REFUSE other client: NOT REFUSED')::text;
  EXCEPTION WHEN others THEN out_lines := out_lines || format('REFUSED someone else''s client: %s %s', SQLSTATE, SQLERRM); END;
  BEGIN PERFORM public.record_save(m_units, gen_random_uuid(), '{"unit_number":"1"}'::jsonb, NULL, NULL); out_lines := out_lines || ('REFUSE unit: NOT REFUSED')::text;
  EXCEPTION WHEN others THEN out_lines := out_lines || format('REFUSED a unit (no projects.edit): %s %s', SQLSTATE, SQLERRM); END;
  BEGIN PERFORM public.record_save(m_decks, gen_random_uuid(), '{"a":1}'::jsonb, NULL, NULL); out_lines := out_lines || ('REFUSE deck: NOT REFUSED')::text;
  EXCEPTION WHEN others THEN out_lines := out_lines || format('REFUSED a deck (owner-only model): %s %s', SQLSTATE, SQLERRM); END;
  BEGIN PERFORM public.record_delete(m_contacts, my_contact); out_lines := out_lines || ('REFUSE delete: NOT REFUSED')::text;
  EXCEPTION WHEN others THEN out_lines := out_lines || format('REFUSED delete (no contacts.delete): %s %s', SQLSTATE, SQLERRM); END;

  RESET ROLE;
  -- Team scope: the same person now sees their team.
  UPDATE app_workspace_role_permissions SET scope='team' WHERE app_workspace_role_permissions.role_id = (SELECT id FROM app_workspace_roles WHERE key='proof_limited') AND permission_key IN ('clients.view','contacts.view');
  UPDATE app_workspace_role_permissions SET scope='all' WHERE app_workspace_role_permissions.role_id = (SELECT id FROM app_workspace_roles WHERE key='proof_limited') AND permission_key='contacts.delete';
  INSERT INTO app_workspace_role_permissions(role_id,permission_key,scope) VALUES ((SELECT id FROM app_workspace_roles WHERE key='proof_limited'),'contacts.delete','own');
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO n FROM records WHERE model_id=m_clients;
  out_lines := out_lines || format('team scope sees %s of 3 clients', n);
  PERFORM public.record_delete(m_contacts, my_contact);
  out_lines := out_lines || ('ALLOWED delete own contact once contacts.delete own is granted: ok')::text;
  BEGIN PERFORM public.record_delete(m_contacts, their_contact);
    out_lines := out_lines || ('REFUSE delete other: NOT REFUSED')::text;
  EXCEPTION WHEN others THEN out_lines := out_lines || format('REFUSED delete of another person''s contact: %s %s', SQLSTATE, SQLERRM); END;
  RESET ROLE;

  IF array_to_string(out_lines, E'\n') LIKE '%NOT REFUSED%' THEN RAISE EXCEPTION 'FAILED:%', array_to_string(out_lines, E'\n'); END IF;
  RAISE EXCEPTION 'OUT:%', array_to_string(out_lines, E'\n');
END $proof$;

-- ---------------------------------------------------------------- deals, screens, people, kinds, defaults
DO $proof$
DECLARE
  out_lines text[] := '{}';
  ws uuid := app_private.workspace_of_kind('sales');
  tw uuid := app_private.workspace_of_kind('technical');
  agent uuid := gen_random_uuid(); agent_auth uuid := gen_random_uuid();
  other uuid := gen_random_uuid(); other_auth uuid := gen_random_uuid();
  buddy uuid := gen_random_uuid(); buddy_auth uuid := gen_random_uuid();
  owner_row uuid;
  team uuid; role_id uuid; tech_role uuid; m uuid;
  m_clients uuid; m_res uuid; m_units uuid; m_projects uuid;
  mine uuid := gen_random_uuid(); theirs uuid := gen_random_uuid(); buddys uuid := gen_random_uuid();
  project uuid := gen_random_uuid(); u1 uuid := gen_random_uuid(); u2 uuid := gen_random_uuid(); u3 uuid := gen_random_uuid();
  d1 uuid := gen_random_uuid(); d2 uuid := gen_random_uuid(); d3 uuid := gen_random_uuid();
  n int; v jsonb; profile uuid := '5c0f2a8e-3b1d-4e6a-9f27-1d8c4b7a2e90'; t text; r record;
BEGIN
  SELECT id INTO m_clients FROM models WHERE name='clients';
  SELECT id INTO m_res FROM models WHERE name='reservations';
  SELECT id INTO m_units FROM models WHERE name='units';
  SELECT id INTO m_projects FROM models WHERE name='all_projects';
  SELECT user_id INTO owner_row FROM app_system_owners LIMIT 1;

  INSERT INTO users(id,name_ar,name_en,email,profile_id,auth_uid,is_active) VALUES
    (agent,'مختبر','Limited rep','limited.proof@example.test',profile,agent_auth,true),
    (other,'زميل','Other rep','other.proof@example.test',profile,other_auth,true),
    (buddy,'زميل فريق','Team mate','buddy.proof@example.test',profile,buddy_auth,true);
  INSERT INTO app_workspace_roles(workspace_id,key,name_en,name_ar) VALUES (ws,'proof_limited','Limited','محدود') RETURNING id INTO role_id;
  INSERT INTO app_workspace_role_permissions(role_id,permission_key,scope) VALUES (role_id,'deals.view','own');
  INSERT INTO app_workspace_teams(workspace_id,name_en,name_ar) VALUES (ws,'Proof team','فريق') RETURNING id INTO team;
  INSERT INTO app_workspace_members(workspace_id,user_id,status,team_id) VALUES (ws,agent,'active',team) RETURNING id INTO m;
  INSERT INTO app_workspace_member_roles(member_id,role_id) VALUES (m,role_id);
  INSERT INTO app_workspace_members(workspace_id,user_id,status,team_id) VALUES (ws,buddy,'active',team);
  INSERT INTO app_workspace_members(workspace_id,user_id,status) VALUES (ws,other,'active');
  -- A Technical role holding one key each, to prove the keys open what they name.
  INSERT INTO app_workspace_roles(workspace_id,key,name_en,name_ar) VALUES (tw,'proof_tech','Tech','تقني') RETURNING id INTO tech_role;
  INSERT INTO app_workspace_role_permissions(role_id,permission_key,scope) VALUES (tech_role,'audit.view','all'),(tech_role,'users.manage','all'),(tech_role,'models.manage','all');
  INSERT INTO app_workspace_members(workspace_id,user_id,status) VALUES (tw,agent,'active') RETURNING id INTO m;
  INSERT INTO app_workspace_member_roles(member_id,role_id) VALUES (m,tech_role);

  INSERT INTO records(id,model_id,data,created_by_user_id) VALUES
    (mine,m_clients,jsonb_build_object('client_name','Mine','phone_number','0500000101','client_owner',agent),agent),
    (theirs,m_clients,jsonb_build_object('client_name','Theirs','phone_number','0500000102','client_owner',other),other),
    (buddys,m_clients,jsonb_build_object('client_name','Buddy','phone_number','0500000103','client_owner',buddy),buddy),
    (project,m_projects,'{"project_name":"Proof"}',owner_row);
  PERFORM set_config('app.inventory_action','on',true);
  INSERT INTO records(id,model_id,data,created_by_user_id) VALUES
    (u1,m_units,jsonb_build_object('unit_number','1','project_id',project),owner_row),
    (u2,m_units,jsonb_build_object('unit_number','2','project_id',project),owner_row),
    (u3,m_units,jsonb_build_object('unit_number','3','project_id',project),owner_row),
    (d1,m_res,jsonb_build_object('client_id',mine,'unit_id',u1,'reservation_status','draft','sales_rep',agent),agent),
    (d2,m_res,jsonb_build_object('client_id',theirs,'unit_id',u2,'reservation_status','draft','sales_rep',other),other),
    (d3,m_res,jsonb_build_object('client_id',buddys,'unit_id',u3,'reservation_status','draft','sales_rep',buddy),buddy);
  PERFORM set_config('app.inventory_action','off',true);

  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub',agent_auth,'role','authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v := public.app_deals();
  out_lines := out_lines || format('deals.view own: %s of 3 deals', jsonb_array_length(v->'deals'));
  BEGIN PERFORM public.app_deal_action('state', d2, '{}'); out_lines := out_lines || ('REFUSE other deal: NOT REFUSED')::text;
  EXCEPTION WHEN others THEN out_lines := out_lines || format('REFUSED opening another person''s deal: %s %s', SQLSTATE, SQLERRM); END;
  RESET ROLE;
  UPDATE app_workspace_role_permissions p SET scope='team' WHERE p.role_id=(SELECT id FROM app_workspace_roles WHERE key='proof_limited') AND permission_key='deals.view';
  SET LOCAL ROLE authenticated;
  v := public.app_deals();
  out_lines := out_lines || format('deals.view team: %s of 3 deals', jsonb_array_length(v->'deals'));
  RESET ROLE;
  UPDATE app_workspace_role_permissions p SET scope='all' WHERE p.role_id=(SELECT id FROM app_workspace_roles WHERE key='proof_limited') AND permission_key='deals.view';
  SET LOCAL ROLE authenticated;
  v := public.app_deals();
  out_lines := out_lines || format('deals.view all: %s of 3 deals', jsonb_array_length(v->'deals'));
  RESET ROLE;
  DELETE FROM app_workspace_role_permissions p WHERE permission_key='deals.view' AND p.role_id IN (SELECT id FROM app_workspace_roles WHERE key='proof_limited' UNION SELECT default_role_id FROM app_workspaces WHERE id=ws);
  SET LOCAL ROLE authenticated;
  BEGIN PERFORM public.app_deals(); out_lines := out_lines || ('REFUSE deals without key: NOT REFUSED')::text;
  EXCEPTION WHEN others THEN out_lines := out_lines || format('REFUSED the deals list with no key: %s %s', SQLSTATE, SQLERRM); END;

  -- A key opens exactly what it names.
  SELECT count(*) INTO n FROM public.audit_log;
  out_lines := out_lines || format('audit.view reads audit_log: %s rows, no error', n);
  BEGIN PERFORM 1 FROM public.ai_usage LIMIT 1; GET DIAGNOSTICS n = ROW_COUNT; out_lines := out_lines || format('ai_usage without its key: %s rows', n);
  EXCEPTION WHEN others THEN out_lines := out_lines || format('ai_usage: %s', SQLERRM); END;
  BEGIN UPDATE public.models SET label_en = label_en WHERE name = 'contacts'; GET DIAGNOSTICS n = ROW_COUNT; out_lines := out_lines || format('models.manage writes models: %s row', n);
  EXCEPTION WHEN others THEN out_lines := out_lines || format('models write failed: %s %s', SQLSTATE, SQLERRM); END;
  BEGIN UPDATE public.users SET name_en = 'Renamed' WHERE id = other; GET DIAGNOSTICS n = ROW_COUNT; out_lines := out_lines || format('users.manage edits a person: %s row', n);
  EXCEPTION WHEN others THEN out_lines := out_lines || format('users write failed: %s %s', SQLSTATE, SQLERRM); END;
  BEGIN UPDATE public.users SET profile_id = 'ed8349bc-e083-46cb-9bcb-34727fb7fb78' WHERE id = agent; out_lines := out_lines || ('REFUSE self-promotion: NOT REFUSED')::text;
  EXCEPTION WHEN others THEN out_lines := out_lines || format('REFUSED making oneself an owner: %s %s', SQLSTATE, SQLERRM); END;
  BEGIN UPDATE public.users SET name_en = 'Owner renamed' WHERE id = owner_row; out_lines := out_lines || ('REFUSE edit owner: NOT REFUSED')::text;
  EXCEPTION WHEN others THEN out_lines := out_lines || format('REFUSED changing a system owner: %s %s', SQLSTATE, SQLERRM); END;
  RESET ROLE;

  -- A new kind is one row.
  INSERT INTO app_workspace_kinds(kind,name_en,name_ar,icon,sort) VALUES ('legal','Legal','القانونية','scale',50);
  SELECT jsonb_build_object('workspace', w.name_en, 'roles', (SELECT jsonb_agg(r2.key ORDER BY r2.sort) FROM app_workspace_roles r2 WHERE r2.workspace_id=w.id),
     'default', (SELECT r3.key FROM app_workspace_roles r3 WHERE r3.id=w.default_role_id), 'manager_keys', (SELECT count(*) FROM app_workspace_role_permissions p JOIN app_workspace_roles r4 ON r4.id=p.role_id WHERE r4.workspace_id=w.id AND r4.key='manager')) INTO v
    FROM app_workspaces w WHERE w.kind='legal';
  out_lines := out_lines || format('one kind row made: %s', v);

  -- Every workspace: roles and a default role.
  FOR r IN SELECT w.kind, w.name_en, (SELECT r2.key||' / '||r2.name_en||' / '||r2.name_ar FROM app_workspace_roles r2 WHERE r2.id=w.default_role_id) d,
      (SELECT string_agg(r3.key, ', ' ORDER BY r3.sort) FROM app_workspace_roles r3 WHERE r3.workspace_id=w.id AND r3.key NOT LIKE 'proof%') roles
    FROM app_workspaces w WHERE w.kind <> 'legal' ORDER BY w.kind LOOP
    out_lines := out_lines || format('%s: default %s; roles %s', r.kind, r.d, r.roles);
  END LOOP;

  SELECT count(*) INTO n FROM models m2 WHERE NOT EXISTS (SELECT 1 FROM app_model_grants g WHERE g.model_name=m2.name);
  out_lines := out_lines || format('models without a grant: %s of %s', n, (SELECT count(*) FROM models));
  SELECT string_agg(g.model_name, ' ' ORDER BY g.model_name) INTO t FROM app_model_grants g WHERE g.nav_hidden;
  out_lines := out_lines || format('hidden and owner-only: %s', t);
  SELECT string_agg(p.proname, ' ' ORDER BY p.proname) INTO t FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace
    WHERE ns.nspname IN ('public','app_private') AND p.prolang IN (SELECT oid FROM pg_language WHERE lanname IN ('sql','plpgsql'))
      AND p.proname <> 'sales_manager' AND pg_get_functiondef(p.oid) LIKE '%sales_manager()%';
  out_lines := out_lines || format('functions still calling sales_manager(): %s', coalesce(t,'none'));
  SELECT string_agg(p.proname, ' ' ORDER BY p.proname) INTO t FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace
    WHERE ns.nspname IN ('public','app_private') AND p.prokind='f' AND p.prolang IN (SELECT oid FROM pg_language WHERE lanname IN ('sql','plpgsql'))
      AND pg_get_functiondef(p.oid) LIKE '%@wassel.re%';
  out_lines := out_lines || format('functions naming an email: %s', coalesce(t,'none'));
  SELECT string_agg(tablename||'.'||policyname, ' ') INTO t FROM pg_policies WHERE schemaname='public' AND coalesce(qual,'')||coalesce(with_check,'') LIKE '%sales_manager()%';
  out_lines := out_lines || format('policies still using sales_manager(): %s', coalesce(t,'none'));
  FOR r IN SELECT w.kind, ro.key, string_agg(p.permission_key||':'||p.scope, ' ' ORDER BY p.permission_key) ks
    FROM app_workspace_roles ro JOIN app_workspaces w ON w.id=ro.workspace_id JOIN app_workspace_role_permissions p ON p.role_id=ro.id
    WHERE ro.key IN ('agent','customer_service','member','content_writer','designer','external_viewer','editor','viewer') GROUP BY 1,2 ORDER BY 1,2 LOOP
    out_lines := out_lines || format('%s/%s: %s', r.kind, r.key, r.ks);
  END LOOP;
  IF array_to_string(out_lines, E'\n') LIKE '%NOT REFUSED%' THEN RAISE EXCEPTION 'FAILED:%', array_to_string(out_lines, E'\n'); END IF;
  RAISE EXCEPTION 'OUT:%', array_to_string(out_lines, E'\n');
END $proof$;

-- ---------------------------------------------------------------- the inventory flow and generic unit saves
DO $proof$
DECLARE
  out_lines text[] := '{}';
  sw uuid := app_private.workspace_of_kind('sales');
  iw uuid := app_private.workspace_of_kind('inventory');
  rep uuid := gen_random_uuid(); rep_auth uuid := gen_random_uuid();
  rs uuid; ri uuid; m uuid; owner_row uuid;
  m_clients uuid; m_units uuid; m_projects uuid; m_res uuid;
  client uuid := gen_random_uuid(); project uuid := gen_random_uuid(); unit uuid := gen_random_uuid(); unit2 uuid := gen_random_uuid(); unit3 uuid := gen_random_uuid();
  n int; v jsonb;
BEGIN
  SELECT id INTO m_clients FROM models WHERE name='clients';
  SELECT id INTO m_units FROM models WHERE name='units';
  SELECT id INTO m_projects FROM models WHERE name='all_projects';
  SELECT id INTO m_res FROM models WHERE name='reservations';
  SELECT user_id INTO owner_row FROM app_system_owners LIMIT 1;
  INSERT INTO users(id,name_ar,name_en,email,profile_id,auth_uid,is_active) VALUES
    (rep,'مندوب','Rep','rep.proof@example.test','5c0f2a8e-3b1d-4e6a-9f27-1d8c4b7a2e90',rep_auth,true);
  INSERT INTO app_workspace_roles(workspace_id,key,name_en,name_ar) VALUES (sw,'proof_res','Reservations','حجوزات') RETURNING id INTO rs;
  INSERT INTO app_workspace_role_permissions(role_id,permission_key,scope) VALUES (rs,'clients.view','all'),(rs,'reservations.manage','all'),(rs,'reservations.confirm','all'),(rs,'deals.view','all');
  INSERT INTO app_workspace_members(workspace_id,user_id,status) VALUES (sw,rep,'active') RETURNING id INTO m;
  INSERT INTO app_workspace_member_roles(member_id,role_id) VALUES (m,rs);
  INSERT INTO app_workspace_roles(workspace_id,key,name_en,name_ar) VALUES (iw,'proof_inv','Editor','محرر') RETURNING id INTO ri;
  INSERT INTO app_workspace_role_permissions(role_id,permission_key,scope) VALUES (ri,'projects.view','all'),(ri,'projects.edit','all');
  INSERT INTO app_workspace_members(workspace_id,user_id,status) VALUES (iw,rep,'active') RETURNING id INTO m;
  INSERT INTO app_workspace_member_roles(member_id,role_id) VALUES (m,ri);
  INSERT INTO records(id,model_id,data,created_by_user_id) VALUES
    (client,m_clients,jsonb_build_object('client_name','Buyer','phone_number','0500000201','client_owner',rep),rep),
    (project,m_projects,'{"project_name":"Proof"}',owner_row),
    (unit,m_units,jsonb_build_object('unit_number','1','project_id',project,'total_price',1000000),owner_row),
    (unit2,m_units,jsonb_build_object('unit_number','2','project_id',project,'total_price',2000000),owner_row),
    (unit3,m_units,jsonb_build_object('unit_number','4','project_id',project,'total_price',3000000),owner_row);

  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub',rep_auth,'role','authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  -- The inventory flow writes reservations and units through its own checked path.
  v := public.app_inventory_action('draft_reservation', unit, NULL, jsonb_build_object('client_id',client,'sales_rep',rep,'agreed_price',1000000,'reservation_amount',50000,
    'expires_at',(now()+interval '3 days')::text));
  SELECT count(*) INTO n FROM records WHERE model_id=m_res AND data->>'unit_id'=unit::text;
  out_lines := out_lines || format('inventory flow: draft reservation saved through record_save: %s row', n);
  v := public.app_inventory_action('block', unit2, NULL, '{"notes":"proof"}'::jsonb);
  SELECT count(*) INTO n FROM records WHERE id=unit2 AND data->>'unit_status'='blocked';
  out_lines := out_lines || format('inventory flow: block a unit with projects.edit: %s row', n);
  BEGIN PERFORM public.app_inventory_action('settings', NULL, NULL, '{"discount_limit":5}'::jsonb); out_lines := out_lines || ('REFUSE discount setting: NOT REFUSED')::text;
  EXCEPTION WHEN others THEN out_lines := out_lines || format('REFUSED the discount limit without prices.edit: %s', SQLSTATE); END;

  -- Generic save on inventory: projects.edit opens it, prices.edit guards the price.
  PERFORM public.record_save(m_units, gen_random_uuid(), jsonb_build_object('unit_number','3','project_id',project), NULL, NULL);
  out_lines := out_lines || ('ALLOWED create a unit with no price: ok')::text;
  PERFORM public.record_save(m_units, unit3, (SELECT data FROM records WHERE id=unit3) || '{"unit_number":"4B"}', NULL, NULL);
  out_lines := out_lines || ('ALLOWED rename a unit: ok')::text;
  BEGIN PERFORM public.record_save(m_units, unit3, (SELECT data FROM records WHERE id=unit3) || '{"total_price":1}', NULL, NULL); out_lines := out_lines || ('REFUSE price change: NOT REFUSED')::text;
  EXCEPTION WHEN others THEN out_lines := out_lines || format('REFUSED changing a price without prices.edit: %s %s', SQLSTATE, SQLERRM); END;
  BEGIN PERFORM public.record_save(m_units, unit3, (SELECT data FROM records WHERE id=unit3) || '{"unit_status":"sold"}', NULL, NULL); out_lines := out_lines || ('REFUSE status change: NOT REFUSED')::text;
  EXCEPTION WHEN others THEN out_lines := out_lines || format('REFUSED setting a unit status directly: %s %s', SQLSTATE, SQLERRM); END;
  RESET ROLE;
  IF array_to_string(out_lines, E'\n') LIKE '%NOT REFUSED%' THEN RAISE EXCEPTION 'FAILED:%', array_to_string(out_lines, E'\n'); END IF;
  RAISE EXCEPTION 'OUT:%', array_to_string(out_lines, E'\n');
END $proof$;

-- ---------------------------------------------------------------- closed builders
-- A system owner passes every permission, and still cannot add or delete these rows directly.
DO $proof$
DECLARE
  out_lines text[] := '{}';
  owner_uid uuid;
  m models%ROWTYPE;
  w workflows%ROWTYPE;
  n int;
BEGIN
  SELECT u.auth_uid INTO owner_uid FROM users u JOIN app_system_owners o ON o.user_id = u.id LIMIT 1;
  SELECT * INTO m FROM models WHERE name='contacts';
  SELECT * INTO w FROM workflows LIMIT 1;
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub',owner_uid,'role','authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  BEGIN INSERT INTO models(name,label_ar,label_en) VALUES ('closed_builder_proof','نموذج','Proof'); out_lines := out_lines || ('REFUSE new model: NOT REFUSED')::text;
  EXCEPTION WHEN others THEN out_lines := out_lines || format('REFUSED a new model: %s %s', SQLSTATE, SQLERRM); END;
  BEGIN INSERT INTO models(id,name,label_ar,label_en) VALUES (gen_random_uuid(),'closed_builder_proof','نموذج','Proof') ON CONFLICT (id) DO UPDATE SET label_en = EXCLUDED.label_en; out_lines := out_lines || ('REFUSE new model by upsert: NOT REFUSED')::text;
  EXCEPTION WHEN others THEN out_lines := out_lines || format('REFUSED a new model by upsert: %s %s', SQLSTATE, SQLERRM); END;
  BEGIN DELETE FROM models WHERE id = m.id; out_lines := out_lines || ('REFUSE deleting a model: NOT REFUSED')::text;
  EXCEPTION WHEN others THEN out_lines := out_lines || format('REFUSED deleting a model: %s %s', SQLSTATE, SQLERRM); END;
  BEGIN INSERT INTO model_groups(label_ar,label_en) VALUES ('مجموعة','Proof'); out_lines := out_lines || ('REFUSE new group: NOT REFUSED')::text;
  EXCEPTION WHEN others THEN out_lines := out_lines || format('REFUSED a new group: %s %s', SQLSTATE, SQLERRM); END;
  BEGIN INSERT INTO workflows(label_ar,label_en) VALUES ('قاعدة','Proof'); out_lines := out_lines || ('REFUSE new workflow: NOT REFUSED')::text;
  EXCEPTION WHEN others THEN out_lines := out_lines || format('REFUSED a new workflow: %s %s', SQLSTATE, SQLERRM); END;
  BEGIN DELETE FROM workflows WHERE id = w.id; out_lines := out_lines || ('REFUSE deleting a workflow: NOT REFUSED')::text;
  EXCEPTION WHEN others THEN out_lines := out_lines || format('REFUSED deleting a workflow: %s %s', SQLSTATE, SQLERRM); END;
  BEGIN INSERT INTO webhook_slugs(slug,name) VALUES ('closed-builder-proof','Proof'); out_lines := out_lines || ('REFUSE new webhook: NOT REFUSED')::text;
  EXCEPTION WHEN others THEN out_lines := out_lines || format('REFUSED a new webhook: %s %s', SQLSTATE, SQLERRM); END;

  -- What stays: a label edit on a stored row, as the browser saves it.
  INSERT INTO models(id,name,label_ar,label_en) VALUES (m.id,m.name,m.label_ar,'Contacts proof') ON CONFLICT (id) DO UPDATE SET label_en = EXCLUDED.label_en;
  SELECT count(*) INTO n FROM models WHERE id = m.id AND label_en = 'Contacts proof';
  out_lines := out_lines || CASE WHEN n = 1 THEN 'ALLOWED changing a stored model' ELSE 'ALLOW label edit: NOT REFUSED' END;
  RESET ROLE;

  -- Migrations and jobs are not a signed-in person.
  PERFORM set_config('request.jwt.claims', '', true);
  INSERT INTO model_groups(label_ar,label_en) VALUES ('مجموعة','Proof');
  out_lines := out_lines || 'ALLOWED a migration adding a row'::text;

  -- A refusal counts only when it is this one: a typo in a statement above would fail as well.
  IF array_to_string(out_lines, E'\n') LIKE '%NOT REFUSED%'
     OR (SELECT count(*) FROM unnest(out_lines) l WHERE l LIKE 'REFUSED %: WS403 %') <> 7 THEN
    RAISE EXCEPTION 'FAILED:%', array_to_string(out_lines, E'\n');
  END IF;
  RAISE EXCEPTION 'OUT:%', array_to_string(out_lines, E'\n');
END $proof$;
