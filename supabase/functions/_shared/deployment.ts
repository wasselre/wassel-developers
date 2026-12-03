// This company's identity, from its own Edge Function secrets (APP_PROJECT_REF,
// APP_ORIGIN, and APP_DATA_ORIGIN on its own stack). Handlers compare the project's
// address (projectOrigin.ts) with the SUPABASE_URL the platform gives them and refuse
// when it is missing or different; an unset origin allows no caller.
export function deploymentBinding() {
  const appOrigin = (Deno.env.get('APP_ORIGIN') ?? '').trim().replace(/\/+$/, '');
  return {
    supabaseProjectRef: (Deno.env.get('APP_PROJECT_REF') ?? '').trim(),
    dataOrigin: (Deno.env.get('APP_DATA_ORIGIN') ?? '').trim(),
    appOrigin,
    allowedOrigins: appOrigin ? [appOrigin] : [],
  };
}
