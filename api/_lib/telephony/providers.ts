import { createHatifClient } from '../../../supabase/functions/_shared/hatif.js';
import { validMaqsamApiOrigin } from '../../../src/lib/isolation/telephony.js';

export type TelephonyCredentials = {
  connection_id: string;
  provider: 'hatif' | 'maqsam';
  status: string;
  api_origin: string | null;
  client_id: string;
  client_secret: string;
};

export function parseTelephonyCredentials(value: unknown): TelephonyCredentials {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Phone connection was not found.');
  const row = value as Record<string, unknown>;
  if (!['hatif', 'maqsam'].includes(String(row.provider)) || typeof row.connection_id !== 'string'
    || typeof row.client_id !== 'string' || !row.client_id || typeof row.client_secret !== 'string' || !row.client_secret) {
    throw new Error('Phone credentials are not complete.');
  }
  if (row.provider === 'maqsam' && (typeof row.api_origin !== 'string' || !validMaqsamApiOrigin(row.api_origin))) {
    throw new Error('Phone provider origin is not allowed.');
  }
  return row as unknown as TelephonyCredentials;
}

export function hatifProvider(credentials: TelephonyCredentials) {
  if (credentials.provider !== 'hatif') throw new Error('Wrong phone provider.');
  return createHatifClient({
    connectionId: credentials.connection_id,
    credentials: { clientId: credentials.client_id, clientSecret: credentials.client_secret },
  });
}

export type TelephonyAgent = { userId: string; id: string; name: string; email: string | null; active: boolean };

async function maqsamPage(credentials: TelephonyCredentials, page: number): Promise<unknown[]> {
  if (credentials.provider !== 'maqsam' || !validMaqsamApiOrigin(credentials.api_origin ?? '')) throw new Error('Phone provider origin is not allowed.');
  let response: Response;
  try {
    response = await fetch(`${credentials.api_origin}/v1/agents/page/${page}`, {
      method: 'GET', redirect: 'error', signal: AbortSignal.timeout(12_000),
      headers: { Authorization: `Basic ${btoa(`${credentials.client_id}:${credentials.client_secret}`)}`, Accept: 'application/json' },
    });
  } catch { throw new Error('Maqsam did not respond.'); }
  if (!response.ok) throw new Error(`Maqsam request failed (${response.status}).`);
  const raw = await response.json().catch(() => null) as Record<string, unknown> | null;
  if (!raw || !Array.isArray(raw.message) || raw.message.length > 100) throw new Error('Invalid Maqsam staff list.');
  return raw.message;
}

export async function maqsamAgents(credentials: TelephonyCredentials): Promise<TelephonyAgent[]> {
  const agents: TelephonyAgent[] = [];
  for (let page = 1; page <= 20; page++) {
    const rows = await maqsamPage(credentials, page);
    for (const value of rows) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid Maqsam staff member.');
      const row = value as Record<string, unknown>;
      const id = row.identifier ?? row.id;
      if ((typeof id !== 'string' && typeof id !== 'number') || !/^[A-Za-z0-9_-]{1,200}$/.test(String(id))) throw new Error('Invalid Maqsam staff identity.');
      agents.push({
        userId: String(id), id: String(id), name: typeof row.name === 'string' ? row.name.slice(0, 200) : '',
        email: typeof row.email === 'string' && row.email ? row.email.slice(0, 254) : null, active: row.active !== false,
      });
    }
    if (rows.length < 100) return agents;
  }
  throw new Error('Maqsam staff list exceeded the safe page limit.');
}
