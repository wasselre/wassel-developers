// This company's identity, from its own Edge Function secrets (APP_PROJECT_REF,
// APP_ORIGIN). Handlers compare the ref with the SUPABASE_URL the platform gives
// them and refuse when it is missing or different; an unset origin allows no caller.
export function deploymentBinding() {
  const appOrigin = (Deno.env.get('APP_ORIGIN') ?? '').trim().replace(/\/+$/, '');
  return {
    supabaseProjectRef: (Deno.env.get('APP_PROJECT_REF') ?? '').trim(),
    appOrigin,
    allowedOrigins: appOrigin ? [appOrigin] : [],
  };
}
