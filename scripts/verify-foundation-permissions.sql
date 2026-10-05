-- Run only against the bound Alkhoyool project. All fixture changes roll back.
BEGIN;
SET LOCAL request.jwt.claims = '{"sub":"ea99982f-c645-4406-b590-440d2425510d","role":"authenticated","aal":"aal1"}';
SET LOCAL ROLE authenticated;
DO $test$
BEGIN
  IF (SELECT count(*) FROM public.models) <> 43 THEN
    RAISE EXCEPTION 'The approved administrator cannot read configuration';
  END IF;
END;
$test$;
RESET ROLE;

-- An inactive account must lose access even with an unexpired access token.
UPDATE public.users SET is_active = false WHERE auth_uid = 'ea99982f-c645-4406-b590-440d2425510d';
SET LOCAL ROLE authenticated;
DO $test$
BEGIN
  IF EXISTS (SELECT 1 FROM public.models) OR EXISTS (SELECT 1 FROM public.users) THEN
    RAISE EXCEPTION 'Inactive account can read application data';
  END IF;
  BEGIN
    PERFORM public.record_save('f08c674a-0808-4c5e-8421-101d76b30187', gen_random_uuid(), '{"name_en":"Disposable denied write"}');
    RAISE EXCEPTION 'Inactive account can save records';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END;
$test$;
RESET ROLE;

-- A non-administrator profile cannot inherit administrator access.
UPDATE public.users SET is_active = true, profile_id = 'b303acd7-eaea-47f2-a9b7-404d3dc79ea8'
WHERE auth_uid = 'ea99982f-c645-4406-b590-440d2425510d';
SET LOCAL ROLE authenticated;
DO $test$
BEGIN
  IF EXISTS (SELECT 1 FROM public.models) OR EXISTS (SELECT 1 FROM storage.objects) THEN
    RAISE EXCEPTION 'Non-administrator can read foundation data';
  END IF;
  BEGIN
    PERFORM public.record_delete('f08c674a-0808-4c5e-8421-101d76b30187', gen_random_uuid());
    RAISE EXCEPTION 'Non-administrator can delete records';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END;
$test$;
RESET ROLE;

-- User-editable metadata cannot manufacture an approved application identity.
SET LOCAL request.jwt.claims = '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated","user_metadata":{"is_admin":true}}';
SET LOCAL ROLE authenticated;
DO $test$
BEGIN
  IF EXISTS (SELECT 1 FROM public.models) OR EXISTS (SELECT 1 FROM public.users) THEN
    RAISE EXCEPTION 'Unknown account can read application data';
  END IF;
END;
$test$;
RESET ROLE;
ROLLBACK;
SELECT 'Approved administrator, inactive account, non-administrator and forged metadata checks passed; fixtures rolled back' AS verification;
