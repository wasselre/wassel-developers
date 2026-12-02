export function requireAppUrl(value: string | undefined): string {
  if (!value?.trim()) throw new Error('APP_ORIGIN is required');
  return new URL(value).origin;
}

/**
 * The company's database address: its own Supabase stack's (APP_DATA_ORIGIN, the move to Google,
 * docs/cloud-run.md) when it runs one, otherwise its hosted project's, https://<ref>.supabase.co.
 * A malformed stack address, or one naming a hosted project, throws: no fallback to the hosted one.
 */
export function projectOriginFor(env: NodeJS.ProcessEnv, ref: string | undefined): string {
  const data = env.APP_DATA_ORIGIN?.trim();
  if (!data) return `https://${ref}.supabase.co`;
  const url = new URL(data);
  if (url.protocol !== 'https:' || url.port || url.username || url.password || !['', '/'].includes(url.pathname)
    || url.search || url.hash || url.hostname.endsWith('.supabase.co')) {
    throw new Error('APP_DATA_ORIGIN must be the plain https address of the company\'s own Supabase stack.');
  }
  return url.origin;
}

export function assertProjectUrl(value: string): string {
  const ref = process.env.APP_PROJECT_REF?.trim();
  const url = new URL(value);
  if (!ref || !/^[a-z0-9]{20}$/.test(ref) || url.origin !== projectOriginFor(process.env, ref) || url.username || url.password) {
    throw new Error('Worker database URL does not match this deployment\'s project (APP_PROJECT_REF).');
  }
  return url.origin;
}
