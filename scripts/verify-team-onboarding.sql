-- Bound independent project only. Every fixture change is rolled back.
BEGIN;
INSERT INTO public.users(id,name_ar,name_en,email,profile_id,role_assignments,is_active,auth_uid)
VALUES('a9999999-1111-4111-8111-111111111111','عضو تجريبي','Invitation QA','invitation-qa@example.invalid',
 'b303acd7-eaea-47f2-a9b7-404d3dc79ea8','[]',true,'a9999999-2222-4222-8222-222222222222');
SET LOCAL request.jwt.claims = '{"sub":"a9999999-2222-4222-8222-222222222222","role":"authenticated","aal":"aal1"}';
SET LOCAL ROLE authenticated;
SET LOCAL statement_timeout='2s';
DO $test$
BEGIN
 IF (SELECT count(*) FROM public.users)<>1 THEN RAISE EXCEPTION 'Member must see only their own identity'; END IF;
 IF (SELECT count(*) FROM public.profiles)<>1 THEN RAISE EXCEPTION 'Member must see only their own profile'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.models) OR NOT EXISTS(SELECT 1 FROM public.roles) OR NOT EXISTS(SELECT 1 FROM public.model_groups) THEN RAISE EXCEPTION 'Member bootstrap configuration missing'; END IF;
 IF (SELECT count(*) FROM public.records)<>0 THEN RAISE EXCEPTION 'Invitation must not grant business-record access'; END IF;
 UPDATE public.users SET profile_id='ed8349bc-e083-46cb-9bcb-34727fb7fb78' WHERE id='a9999999-1111-4111-8111-111111111111';
 IF FOUND THEN RAISE EXCEPTION 'Member can elevate their own profile'; END IF;
 UPDATE public.profiles SET is_admin=true WHERE id='b303acd7-eaea-47f2-a9b7-404d3dc79ea8';
 IF FOUND THEN RAISE EXCEPTION 'Member can elevate profile configuration'; END IF;
END;
$test$;
RESET ROLE;
SET LOCAL statement_timeout='0';
UPDATE public.users SET is_active=false WHERE id='a9999999-1111-4111-8111-111111111111';
SET LOCAL ROLE authenticated;
DO $test$
BEGIN
 IF EXISTS(SELECT 1 FROM public.users) OR EXISTS(SELECT 1 FROM public.profiles)
 OR EXISTS(SELECT 1 FROM public.models) OR EXISTS(SELECT 1 FROM public.roles) THEN RAISE EXCEPTION 'Inactive member retains access'; END IF;
END;
$test$;
RESET ROLE;
SET LOCAL request.jwt.claims = '{"sub":"a9999999-3333-4333-8333-333333333333","role":"authenticated","user_metadata":{"is_admin":true}}';
SET LOCAL ROLE authenticated;
DO $test$
BEGIN
 IF EXISTS(SELECT 1 FROM public.users) OR EXISTS(SELECT 1 FROM public.profiles)
 OR EXISTS(SELECT 1 FROM public.models) OR EXISTS(SELECT 1 FROM public.records) THEN RAISE EXCEPTION 'Unprovisioned identity can access app data'; END IF;
END;
$test$;
RESET ROLE;
SET LOCAL request.jwt.claims = '{}';
SET LOCAL ROLE anon;
DO $test$
BEGIN
 IF EXISTS(SELECT 1 FROM public.users) OR EXISTS(SELECT 1 FROM public.profiles)
 OR EXISTS(SELECT 1 FROM public.models) THEN RAISE EXCEPTION 'Anonymous access granted'; END IF;
END;
$test$;
RESET ROLE;
ROLLBACK;
