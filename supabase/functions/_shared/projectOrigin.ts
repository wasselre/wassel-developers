// The address SUPABASE_URL must equal for a function to act: the hosted project's,
// https://<ref>.supabase.co, or, on the company's own Supabase stack (the move to Google,
// docs/cloud-run.md), that stack's public address, APP_DATA_ORIGIN. A self-run stack gives
// its functions an internal SUPABASE_URL by default; it is set to the public address
// instead, so links and checks built from it are the ones callers see. Pure: tested in Node.
export function projectOriginFor(ref: string, dataOrigin = ''): string | null {
  const data = dataOrigin.trim();
  if (!data) return `https://${ref}.supabase.co`;
  let url: URL;
  try { url = new URL(data); } catch { return null; /* Malformed: matches nothing, so the function refuses. */ }
  if (url.protocol !== 'https:' || url.port || url.username || url.password || !['', '/'].includes(url.pathname)
    || url.search || url.hash || url.hostname.endsWith('.supabase.co')) return null;
  return url.origin;
}
