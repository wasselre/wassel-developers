-- Receiving-only mapping; does not activate voice, old telephony, or provider routing.
CREATE TABLE public.alk_maqsam_voice_agents (
 user_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
 provider_email text NOT NULL UNIQUE CHECK(provider_email=lower(trim(provider_email)) AND length(provider_email)<=254 AND provider_email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'),
 enabled boolean NOT NULL DEFAULT false,
 session_issued_at timestamptz
);
ALTER TABLE public.alk_maqsam_voice_agents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.alk_maqsam_voice_agents FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.alk_maqsam_voice_agents TO authenticated;
GRANT ALL ON public.alk_maqsam_voice_agents TO service_role;
-- Browser registration must never select an arbitrary provider identity.
CREATE POLICY maqsam_voice_own_read ON public.alk_maqsam_voice_agents FOR SELECT TO authenticated
 USING(user_id=(SELECT alkhoyool_private.maqsam_incoming_actor()) OR (SELECT alkhoyool_private.is_foundation_administrator()));
INSERT INTO public.alk_maqsam_voice_agents(user_id,provider_email)
 SELECT id,'r.abanumay@alkhoyool.com' FROM public.users WHERE lower(email)='r.abanumay@wassel.re' AND is_active;

CREATE FUNCTION public.alk_maqsam_voice_context(p_user uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT jsonb_build_object('email',a.provider_email,'enabled',a.enabled)
 FROM public.alk_maqsam_voice_agents a JOIN public.users u ON u.id=a.user_id AND u.is_active
 WHERE a.user_id=p_user
$$;
CREATE FUNCTION public.alk_maqsam_voice_claim_session(p_user uuid) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 UPDATE public.alk_maqsam_voice_agents a SET session_issued_at=clock_timestamp()
 WHERE a.user_id=p_user AND a.enabled
 AND EXISTS(SELECT 1 FROM public.users u WHERE u.id=p_user AND u.is_active)
 AND (a.session_issued_at IS NULL OR a.session_issued_at<clock_timestamp()-interval '20 seconds');
 IF NOT FOUND THEN RAISE EXCEPTION 'Voice session unavailable or requested too soon';END IF;
END $$;
REVOKE ALL ON FUNCTION public.alk_maqsam_voice_context(uuid),public.alk_maqsam_voice_claim_session(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.alk_maqsam_voice_context(uuid),public.alk_maqsam_voice_claim_session(uuid) TO service_role;
NOTIFY pgrst,'reload schema';
