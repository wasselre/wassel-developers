import { readFileSync } from 'node:fs';

export function requireAppUrl(value: string | undefined): string {
  if (!value?.trim()) throw new Error('APP_URL is required');
  return new URL(value).origin;
}

export function assertProjectUrl(value: string): string {
  const config = JSON.parse(readFileSync(new URL('../../../config/isolation.json', import.meta.url), 'utf8'));
  const url = new URL(value);
  if (!config.supabaseProjectRef || url.origin !== `https://${config.supabaseProjectRef}.supabase.co` || url.username || url.password) {
    throw new Error('Worker database URL does not match the approved Alkhoyool project.');
  }
  return url.origin;
}
