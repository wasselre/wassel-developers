import { validMaqsamOrigin } from '../_shared/maqsamConnection.ts';
import { parseCall, type ProviderCall } from '../_shared/maqsamCalls.ts';

export { callData, mapMaqsamStatus, parseCall, type ProviderCall } from '../_shared/maqsamCalls.ts';

export function createProvider(origin: string, key: string, secret: string, transport: typeof fetch = fetch) {
  if (!validMaqsamOrigin(origin) || !key || !secret) throw new Error('Invalid account binding');
  async function request(path: string) {
    if (!/^\/v3\/(calls(?:\/(?:id|reference_id)\/[A-Za-z0-9_-]+)?|recording\/id\/[A-Za-z0-9_-]+)(\?|$)/.test(path)) throw new Error('Unreviewed provider path');
    const res = await transport(origin + path, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(12_000), headers: { authorization: `Basic ${btoa(`${key}:${secret}`)}` } });
    if (!res.ok && res.status !== 404) throw new Error(`Provider HTTP ${res.status}`);
    return res;
  }
  return {
    async list(start: number, end: number, page: number) {
      const res = await request(`/v3/calls?${new URLSearchParams({ start_time: String(start), end_time: String(end), page: String(page) })}`);
      if (!res.ok) throw new Error('Provider list unavailable');
      const raw = await res.json(); if (raw.error || !Array.isArray(raw.message) || raw.message.length > 100) throw new Error('Invalid provider page');
      return raw.message.map(parseCall) as ProviderCall[];
    },
    async get(id: string) {
      if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) throw new Error('Invalid call ID');
      const res = await request(`/v3/calls/id/${id}`); if (!res.ok) throw new Error('Call unavailable');
      return parseCall((await res.json()).message);
    },
    async recording(id: string, limit: number) {
      if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) throw new Error('Invalid call ID');
      const res = await request(`/v3/recording/id/${id}`); if (res.status === 404) return null;
      if (!(res.headers.get('content-type') ?? '').toLowerCase().startsWith('audio/mpeg') || Number(res.headers.get('content-length')) > limit) throw new Error('Invalid recording');
      const reader = res.body?.getReader(); if (!reader) throw new Error('Empty audio');
      const chunks: Uint8Array[] = []; let size = 0;
      try {
        while (true) {
          const { done, value } = await reader.read(); if (done) break;
          size += value.length; if (size > limit) throw new Error('Audio too large'); chunks.push(value);
        }
      } finally { await reader.cancel().catch(() => {}); }
      if (!size) throw new Error('Empty audio');
      const bytes = new Uint8Array(size); let offset = 0;
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
      return bytes;
    },
  };
}
