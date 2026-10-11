-- Bound Alkhoyool database only. All synthetic identities, settings, records,
-- allocation events and notifications roll back. No Auth account is created.
BEGIN;
SET LOCAL statement_timeout = '30s';
DO $sales_check$
DECLARE
 profile uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid();
 au uuid:=gen_random_uuid(); bu uuid:=gen_random_uuid(); project uuid:=gen_random_uuid();
 client uuid; second_client uuid; task uuid; coverage uuid; cm uuid; fm uuid; d jsonb; v integer;
 event text:='sales-release-smoke:'||gen_random_uuid()::text;
 denied boolean;
BEGIN
 INSERT INTO public.profiles(id,label_ar,label_en,is_admin)
 VALUES(profile,'اختبار إصدار مؤقت','Disposable release check',false);
 INSERT INTO public.users(id,auth_uid,profile_id,name_ar,name_en,email)
 VALUES(a,au,profile,'اختبار أ','Sales check A',a::text||'@example.invalid'),
       (b,bu,profile,'اختبار ب','Sales check B',b::text||'@example.invalid');
 SELECT id INTO STRICT cm FROM public.models WHERE name='clients';
 SELECT id INTO STRICT fm FROM public.models WHERE name='followups';
 INSERT INTO public.records(id,model_id,data)
 SELECT project,id,jsonb_build_object('project_name','Disposable Sales check')
 FROM public.models WHERE name='all_projects';
 -- Isolate synthetic routing within this rolled-back transaction.
 UPDATE public.alk_sales_agents SET available=false;
 INSERT INTO public.alk_sales_agents(user_id,role,available,daily_limit,project_ids)
 VALUES(a,'agent',true,1,ARRAY[project]),(b,'agent',true,1,'{}');
 client:=public.alk_sales_intake(event,'lead_form',jsonb_build_object(
   'phone','0599999801','main_project_id',project,'client_name','Disposable Sales lead'));
 SELECT r.id,r.data,r.version INTO STRICT task,d,v FROM public.records r
 WHERE r.model_id=fm AND r.data->>'client_id'=client::text
 AND r.data->>'followup_status'='open';
 IF d->>'sales_rep' IS DISTINCT FROM a::text THEN RAISE EXCEPTION 'Project routing failed'; END IF;
 IF public.alk_sales_intake(event,'lead_form',jsonb_build_object('phone','0599999801'))<>client
 OR (SELECT count(*) FROM public.alk_sales_allocations WHERE task_id=task)<>1
 THEN RAISE EXCEPTION 'Duplicate intake consumed another allocation'; END IF;
 -- Real authenticated role/RLS and the public checked-save contract.
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',au,'role','authenticated')::text,true);
 PERFORM set_config('request.jwt.claim.sub',au::text,true);
 EXECUTE 'SET LOCAL ROLE authenticated';
 IF (SELECT count(*) FROM public.records WHERE id=client)<>1 THEN RAISE EXCEPTION 'Assigned client is hidden'; END IF;
 PERFORM public.alk_sales_record_save(fm,task,d||jsonb_build_object(
   'followup_status','completed','call_result','no_answer','actual_datetime',now()),NULL,v);
 denied:=false;
 BEGIN PERFORM public.alk_sales_settings_save('{}');
 -- Since 20261011090000 the legacy save refuses everyone (settings moved to the Sales workspace).
 EXCEPTION WHEN insufficient_privilege OR feature_not_supported THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Agent changed manager settings'; END IF;
 denied:=false;
 BEGIN PERFORM public.alk_sales_intake(event||':forged','campaign','{}');
 EXCEPTION WHEN insufficient_privilege THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Agent executed service-only intake'; END IF;
 EXECUTE 'RESET ROLE';
 IF NOT EXISTS(SELECT 1 FROM public.alk_sales_allocations WHERE task_id=task AND agent_id=a)
 THEN RAISE EXCEPTION 'Completed allocation no longer counts'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.records WHERE model_id=fm AND data->>'client_id'=client::text
 AND data->>'followup_status'='open')
 THEN RAISE EXCEPTION 'Completion did not generate source retry'; END IF;
 -- The source retry is due tomorrow. Cover distinct work due today to check
 -- today's completed slot still blocks another preferred-agent allocation.
 coverage:=alkhoyool_private.sales_task(client,'whatsapp_follow_up',now(),event||':coverage');
 IF (SELECT data->>'sales_rep' FROM public.records WHERE id=coverage) IS DISTINCT FROM b::text
 THEN RAISE EXCEPTION 'Completed slot did not cause cross-project coverage'; END IF;
 IF (SELECT data->>'client_owner' FROM public.records WHERE id=client) IS DISTINCT FROM a::text
 THEN RAISE EXCEPTION 'Overflow transferred permanent ownership'; END IF;
 second_client:=public.alk_sales_intake(event||':second','lead_form',jsonb_build_object(
   'phone','0599999802','main_project_id',project,'client_name','Disposable overflow lead'));
 -- Everyone-full routing still creates exactly one new allocation.
 IF (SELECT count(*) FROM public.alk_sales_allocations l JOIN public.records r ON r.id=l.task_id
     WHERE r.data->>'client_id'=second_client::text)<>1
 THEN RAISE EXCEPTION 'Everyone-full routing lost work'; END IF;
 -- Anonymous callers have no checked-write/settings entry point.
 EXECUTE 'SET LOCAL ROLE anon';
 denied:=false;
 BEGIN PERFORM public.alk_sales_settings();
 EXCEPTION WHEN insufficient_privilege THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Anonymous settings access succeeded'; END IF;
 EXECUTE 'RESET ROLE';
END;
$sales_check$;
ROLLBACK;
SELECT 'PASS: real Alkhoyool triggers, project/overflow routing, duplicate intake, completed accounting, ownership, authenticated checked completion, manager/service/anonymous boundaries; synthetic changes rolled back.' AS sales_release_check;
