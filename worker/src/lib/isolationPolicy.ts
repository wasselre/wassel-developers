export function requireAppUrl(value: string | undefined): string {
  if (!value?.trim()) throw new Error('APP_ORIGIN is required');
  return new URL(value).origin;
}

export function assertProjectUrl(value: string): string {
  const ref = process.env.APP_PROJECT_REF?.trim();
  const url = new URL(value);
  if (!ref || !/^[a-z0-9]{20}$/.test(ref) || url.origin !== `https://${ref}.supabase.co` || url.username || url.password) {
    throw new Error('Worker database URL does not match this deployment\'s project (APP_PROJECT_REF).');
  }
  return url.origin;
}
