-- Recruiting belongs exclusively to wd-control. Depends on the deployed HQ core.
SET LOCAL lock_timeout = '5s';
CREATE TABLE public.hq_jobs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), slug text UNIQUE NOT NULL CHECK(slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(slug)<=100),
 title_ar text NOT NULL, title_en text NOT NULL, body_ar text NOT NULL, body_en text NOT NULL,
 fields jsonb NOT NULL DEFAULT '[]', status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','published','closed')),
 version integer NOT NULL DEFAULT 1, published_at timestamptz, updated_at timestamptz NOT NULL DEFAULT now(), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.hq_job_uploads (
 id uuid PRIMARY KEY, job_id uuid NOT NULL REFERENCES public.hq_jobs, client_hash text NOT NULL, fingerprint text NOT NULL,
 lease_id uuid NOT NULL, expires_at timestamptz NOT NULL, rejected boolean NOT NULL DEFAULT false, attempt_count integer NOT NULL DEFAULT 1, last_attempt_at timestamptz NOT NULL DEFAULT now(), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX hq_job_uploads_client_time ON public.hq_job_uploads(client_hash, created_at);
CREATE TABLE public.hq_applications (
 id uuid PRIMARY KEY REFERENCES public.hq_job_uploads(id), job_id uuid NOT NULL REFERENCES public.hq_jobs,
 number bigint GENERATED ALWAYS AS IDENTITY UNIQUE, received_at timestamptz NOT NULL DEFAULT now(),
 name text NOT NULL CHECK(length(name) BETWEEN 2 AND 120), email text NOT NULL CHECK(length(email)<=200), phone text NOT NULL CHECK(length(phone) BETWEEN 6 AND 40),
 lang text NOT NULL CHECK(lang IN ('ar','en')), answers jsonb NOT NULL, files jsonb NOT NULL,
 job_snapshot jsonb NOT NULL, consent_at timestamptz NOT NULL DEFAULT now(),
 status text NOT NULL DEFAULT 'new' CHECK(status IN ('new','reviewing','interview','offered','hired','rejected','withdrawn')),
 note text NOT NULL DEFAULT '' CHECK(length(note)<=5000), version integer NOT NULL DEFAULT 1, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX hq_applications_job_time ON public.hq_applications(job_id, received_at DESC);
ALTER TABLE public.hq_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hq_job_uploads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hq_applications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hq_jobs, public.hq_job_uploads, public.hq_applications FROM PUBLIC,anon,authenticated;
GRANT ALL ON public.hq_jobs, public.hq_job_uploads, public.hq_applications TO service_role;
REVOKE ALL ON SEQUENCE public.hq_applications_number_seq FROM PUBLIC,anon,authenticated;
GRANT ALL ON SEQUENCE public.hq_applications_number_seq TO service_role;
INSERT INTO public.fleet_permission_catalog(key,label_ar,label_en) VALUES
 ('hq.jobs.view','عرض الوظائف','View jobs'), ('hq.jobs.manage','إدارة ونشر الوظائف','Manage and publish jobs'),
 ('hq.applications.view','عرض طلبات التوظيف ومرفقاتها','View applications and attachments'), ('hq.applications.manage','متابعة طلبات التوظيف','Manage applications') ON CONFLICT DO NOTHING;
INSERT INTO public.fleet_operator_permissions(user_id,key)
SELECT p.user_id,k.key FROM public.fleet_operator_permissions p JOIN public.fleet_operators o ON o.user_id=p.user_id AND o.active
CROSS JOIN (VALUES('hq.jobs.view'),('hq.jobs.manage'),('hq.applications.view'),('hq.applications.manage')) k(key)
WHERE p.key='hq.tickets.manage' ON CONFLICT DO NOTHING;

CREATE FUNCTION control_private.hq_job_fields_valid(p_fields jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE f jsonb; ids text[]='{}'; n integer=0; e text;
BEGIN
 IF jsonb_typeof(p_fields) IS DISTINCT FROM 'array' OR jsonb_array_length(p_fields)>15 THEN RETURN false; END IF;
 FOR f IN SELECT value FROM jsonb_array_elements(p_fields) LOOP
  IF jsonb_typeof(f) IS DISTINCT FROM 'object' OR (f->>'id') IS NULL OR NOT (f->>'id' ~ '^[a-z][a-z0-9_]{0,39}$') OR f->>'id'=ANY(ids)
   OR coalesce(f->>'type','') NOT IN ('text','textarea','file') OR jsonb_typeof(f->'required') IS DISTINCT FROM 'boolean'
   OR jsonb_typeof(f->'label_ar') IS DISTINCT FROM 'string' OR jsonb_typeof(f->'label_en') IS DISTINCT FROM 'string'
   OR coalesce(length(btrim(f->>'label_ar')),0) NOT BETWEEN 2 AND 160 OR coalesce(length(btrim(f->>'label_en')),0) NOT BETWEEN 2 AND 160 THEN RETURN false; END IF;
  ids=array_append(ids,f->>'id');
  IF f->>'type'='file' THEN
   n=n+1;
   IF n>3 OR jsonb_typeof(f->'extensions') IS DISTINCT FROM 'array' OR jsonb_array_length(f->'extensions') NOT BETWEEN 1 AND 9
    OR jsonb_typeof(f->'max_bytes') IS DISTINCT FROM 'number'
    OR (SELECT count(*) FROM jsonb_array_elements(f->'extensions')) <> (SELECT count(DISTINCT value) FROM jsonb_array_elements(f->'extensions'))
    OR coalesce(f->>'max_bytes','') !~ '^[0-9]{1,7}$' THEN RETURN false; END IF;
   IF (f->>'max_bytes')::integer NOT BETWEEN 1024 AND 3145728 THEN RETURN false; END IF;
   FOR e IN SELECT jsonb_array_elements_text(f->'extensions') LOOP
    IF e NOT IN ('pdf','docx','png','jpg','mp3','m4a','wav','ogg','webm') THEN RETURN false; END IF;
   END LOOP;
  END IF;
 END LOOP;
 RETURN true;
END $$;
CREATE FUNCTION public.hq_jobs_list() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 PERFORM control_private.hq_guard('hq.jobs.view');
 RETURN coalesce((SELECT jsonb_agg(to_jsonb(j) ORDER BY j.created_at DESC) FROM public.hq_jobs j),'[]');
END $$;
CREATE FUNCTION public.hq_job_save(p_job jsonb,p_version integer DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE j public.hq_jobs; old public.hq_jobs; jid uuid;
BEGIN
 PERFORM control_private.hq_guard('hq.jobs.manage');
 IF jsonb_typeof(p_job) IS DISTINCT FROM 'object'
 OR EXISTS(SELECT 1 FROM unnest(ARRAY['slug','title_ar','title_en','body_ar','body_en']) k WHERE jsonb_typeof(p_job->k) IS DISTINCT FROM 'string')
 OR coalesce(p_job->>'slug','') !~ '^[a-z0-9]+(-[a-z0-9]+)*$' OR length(p_job->>'slug')>100
 OR coalesce(length(btrim(p_job->>'title_ar')),0) NOT BETWEEN 2 AND 200 OR coalesce(length(btrim(p_job->>'title_en')),0) NOT BETWEEN 2 AND 200
 OR coalesce(length(btrim(p_job->>'body_ar')),0) NOT BETWEEN 20 AND 20000 OR coalesce(length(btrim(p_job->>'body_en')),0) NOT BETWEEN 20 AND 20000
 OR coalesce(p_job->>'status','') NOT IN ('draft','published','closed') OR NOT control_private.hq_job_fields_valid(p_job->'fields') THEN RAISE EXCEPTION 'invalid_job' USING ERRCODE='22023'; END IF;
 jid=nullif(p_job->>'id','')::uuid;
 IF jid IS NOT NULL THEN
  SELECT * INTO old FROM public.hq_jobs WHERE id=jid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'job_not_found'; END IF;
  IF old.published_at IS NULL AND p_job->>'status'='closed' THEN RAISE EXCEPTION 'publish_before_close'; END IF;
  IF old.version IS DISTINCT FROM p_version THEN RAISE EXCEPTION 'version_conflict'; END IF;
  IF old.published_at IS NOT NULL AND (old.slug<>p_job->>'slug' OR p_job->>'status'='draft') THEN RAISE EXCEPTION 'published_job_immutable'; END IF;
  UPDATE public.hq_jobs SET title_ar=btrim(p_job->>'title_ar'),title_en=btrim(p_job->>'title_en'),body_ar=btrim(p_job->>'body_ar'),body_en=btrim(p_job->>'body_en'),
   fields=p_job->'fields',status=p_job->>'status',slug=p_job->>'slug',version=version+1,updated_at=now(),published_at=coalesce(published_at,CASE WHEN p_job->>'status'='published' THEN now() END)
   WHERE id=jid RETURNING * INTO j;
 ELSE
  IF p_job->>'status'='closed' THEN RAISE EXCEPTION 'publish_before_close'; END IF;
  INSERT INTO public.hq_jobs(slug,title_ar,title_en,body_ar,body_en,fields,status,published_at)
  VALUES(p_job->>'slug',btrim(p_job->>'title_ar'),btrim(p_job->>'title_en'),btrim(p_job->>'body_ar'),btrim(p_job->>'body_en'),p_job->'fields',p_job->>'status',CASE WHEN p_job->>'status'='published' THEN now() END) RETURNING * INTO j;
 END IF;
 PERFORM control_private.hq_audit('hq_job_saved',NULL,jsonb_build_object('job_id',j.id,'status',j.status,'version',j.version));
 RETURN to_jsonb(j);
END $$;
CREATE FUNCTION public.hq_job_applications(p_job_id uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 PERFORM control_private.hq_guard('hq.applications.view');
 RETURN coalesce((SELECT jsonb_agg(to_jsonb(a) ORDER BY received_at DESC) FROM public.hq_applications a WHERE job_id=p_job_id),'[]');
END $$;
CREATE FUNCTION public.hq_application_update(p_id uuid,p_status text,p_note text,p_version integer) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE a public.hq_applications;
BEGIN
 PERFORM control_private.hq_guard('hq.applications.manage');
 IF p_status IS NULL OR p_status NOT IN ('new','reviewing','interview','offered','hired','rejected','withdrawn') OR p_note IS NULL OR length(p_note)>5000 THEN RAISE EXCEPTION 'invalid_application'; END IF;
 UPDATE public.hq_applications SET status=p_status,note=p_note,version=version+1,updated_at=now() WHERE id=p_id AND version=p_version RETURNING * INTO a;
 IF NOT FOUND THEN RAISE EXCEPTION 'version_conflict'; END IF;
 PERFORM control_private.hq_audit('hq_application_updated',NULL,jsonb_build_object('application_id',p_id,'status',p_status));
 RETURN to_jsonb(a);
END $$;
-- Only the control gateway may authenticate the website server. Never returns the secret/hash.
CREATE FUNCTION public.hq_jobs_gateway_auth(p_secret text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(length(p_secret)>=20 AND EXISTS(SELECT 1 FROM public.control_settings WHERE key='website_intake_secret_sha256' AND value=encode(sha256(convert_to(p_secret,'UTF8')),'hex')),false)
$$;
CREATE FUNCTION public.hq_job_intake_begin(p_id uuid,p_slug text,p_client_hash text,p_fingerprint text,p_version integer) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE j public.hq_jobs; u public.hq_job_uploads; a public.hq_applications; lid uuid=gen_random_uuid();
BEGIN
 IF p_client_hash IS NULL OR p_fingerprint IS NULL OR p_client_hash !~ '^[a-f0-9]{64}$' OR p_fingerprint !~ '^[a-f0-9]{64}$' OR p_id IS NULL THEN RAISE EXCEPTION 'invalid_request'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_id::text,1));
 SELECT * INTO u FROM public.hq_job_uploads WHERE id=p_id FOR UPDATE;
 IF FOUND THEN
  SELECT * INTO a FROM public.hq_applications WHERE id=p_id;
  IF FOUND THEN
   IF u.fingerprint<>p_fingerprint THEN RAISE EXCEPTION 'retry_conflict'; END IF;
   RETURN jsonb_build_object('receipt',a.number);
  END IF;
  IF NOT u.rejected AND u.expires_at>now() AND u.fingerprint<>p_fingerprint THEN RAISE EXCEPTION 'retry_conflict'; END IF;
  IF NOT u.rejected AND u.expires_at>now() THEN RAISE EXCEPTION 'submission_busy'; END IF;
 END IF;
 SELECT * INTO j FROM public.hq_jobs WHERE slug=p_slug FOR SHARE;
 IF NOT FOUND OR j.status<>'published' THEN RAISE EXCEPTION 'job_closed'; END IF;
 IF j.version IS DISTINCT FROM p_version THEN RAISE EXCEPTION 'form_changed'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_client_hash,2));
 IF (SELECT coalesce(sum(attempt_count),0) FROM public.hq_job_uploads WHERE client_hash=p_client_hash AND last_attempt_at>now()-interval '1 hour')>=10 THEN RAISE EXCEPTION 'rate_limited'; END IF;
 INSERT INTO public.hq_job_uploads(id,job_id,client_hash,fingerprint,lease_id,expires_at) VALUES(p_id,j.id,p_client_hash,p_fingerprint,lid,now()+interval '5 minutes')
 ON CONFLICT(id) DO UPDATE SET lease_id=excluded.lease_id,expires_at=excluded.expires_at,
  fingerprint=excluded.fingerprint,job_id=excluded.job_id,client_hash=excluded.client_hash,rejected=false,
  attempt_count=CASE WHEN hq_job_uploads.last_attempt_at<now()-interval '1 hour' THEN 1 ELSE hq_job_uploads.attempt_count+1 END,last_attempt_at=now();
 RETURN jsonb_build_object('lease_id',lid,'job',to_jsonb(j));
END $$;
CREATE FUNCTION public.hq_job_intake_finish(p_id uuid,p_lease uuid,p_application jsonb,p_files jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE u public.hq_job_uploads; j public.hq_jobs; n bigint; f jsonb;
BEGIN
 SELECT * INTO u FROM public.hq_job_uploads WHERE id=p_id AND lease_id=p_lease FOR UPDATE;
 IF NOT FOUND OR u.rejected OR u.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'lease_expired'; END IF;
 SELECT * INTO j FROM public.hq_jobs WHERE id=u.job_id FOR SHARE;
 IF j.status<>'published' THEN RAISE EXCEPTION 'job_closed'; END IF;
 IF j.version IS DISTINCT FROM (p_application->>'job_version')::integer THEN RAISE EXCEPTION 'form_changed'; END IF;
 IF jsonb_typeof(p_files) IS DISTINCT FROM 'array' OR jsonb_array_length(p_files)>3 THEN RAISE EXCEPTION 'invalid_files'; END IF;
 FOR f IN SELECT value FROM jsonb_array_elements(p_files) LOOP
  IF NOT (f->>'path' LIKE p_id::text||'/'||p_lease::text||'/%') OR NOT EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='hq-applications' AND name=f->>'path') THEN RAISE EXCEPTION 'invalid_files'; END IF;
 END LOOP;
 INSERT INTO public.hq_applications(id,job_id,name,email,phone,lang,answers,files,job_snapshot)
 VALUES(p_id,j.id,p_application->>'name',p_application->>'email',p_application->>'phone',p_application->>'lang',p_application->'answers',p_files,to_jsonb(j)) RETURNING number INTO n;
 RETURN jsonb_build_object('receipt',n);
END $$;
-- Recovery MUST acquire the same row lock as finish before deciding whether cleanup is safe.
-- Separate volatile statements see a finish that committed while recovery waited for its lock.
CREATE FUNCTION public.hq_job_intake_abort(p_id uuid,p_lease uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE u public.hq_job_uploads; n bigint;
BEGIN
 SELECT * INTO u FROM public.hq_job_uploads WHERE id=p_id AND lease_id=p_lease FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('safe_to_clean',false); END IF;
 SELECT number INTO n FROM public.hq_applications WHERE id=p_id;
 IF FOUND THEN RETURN jsonb_build_object('receipt',n,'safe_to_clean',false); END IF;
 UPDATE public.hq_job_uploads SET expires_at=clock_timestamp()-interval '1 second',rejected=true WHERE id=p_id AND lease_id=p_lease;
 RETURN jsonb_build_object('safe_to_clean',true);
END $$;
CREATE FUNCTION public.hq_application_file_access(p_path text) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 PERFORM control_private.hq_guard('hq.applications.view');
 RETURN EXISTS(SELECT 1 FROM public.hq_applications a CROSS JOIN LATERAL jsonb_array_elements(a.files) f WHERE f->>'path'=p_path);
END $$;
INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types) VALUES('hq-applications','hq-applications',false,3145728,ARRAY['application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document','image/png','image/jpeg','audio/mpeg','audio/mp4','audio/wav','audio/ogg','audio/webm']);
CREATE POLICY hq_application_download ON storage.objects FOR SELECT TO authenticated USING(bucket_id='hq-applications' AND public.hq_application_file_access(name));
REVOKE ALL ON FUNCTION control_private.hq_job_fields_valid(jsonb) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.hq_jobs_list(),public.hq_job_save(jsonb,integer),public.hq_job_applications(uuid),public.hq_application_update(uuid,text,text,integer),public.hq_application_file_access(text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.hq_jobs_list(),public.hq_job_save(jsonb,integer),public.hq_job_applications(uuid),public.hq_application_update(uuid,text,text,integer),public.hq_application_file_access(text) TO authenticated,service_role;
REVOKE ALL ON FUNCTION public.hq_jobs_gateway_auth(text),public.hq_job_intake_begin(uuid,text,text,text,integer),public.hq_job_intake_finish(uuid,uuid,jsonb,jsonb),public.hq_job_intake_abort(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.hq_jobs_gateway_auth(text),public.hq_job_intake_begin(uuid,text,text,text,integer),public.hq_job_intake_finish(uuid,uuid,jsonb,jsonb),public.hq_job_intake_abort(uuid,uuid) TO service_role;
