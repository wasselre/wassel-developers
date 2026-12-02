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

/**
 * On a self-run stack the address no longer names the company, so its keys do: they carry a `ref`
 * claim equal to APP_PROJECT_REF (docs/cloud-run.md). True for a hosted project (no data origin),
 * where the address binds it; on a stack, only for a key whose `ref` claim is the company's.
 */
export function keyBelongsTo(ref: string, dataOrigin = '', key = ''): boolean {
  if (!dataOrigin.trim()) return true;
  const payload = key.trim().split('.')[1];
  if (!payload || !ref) return false;
  try {
    const claims = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(payload.length / 4) * 4, '=')));
    return claims?.ref === ref;
  } catch { return false; /* Not a JWT: names no company. */ }
}
