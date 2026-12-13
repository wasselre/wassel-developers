import { whatsappCloudCapability } from '@/lib/isolation/whatsappCloud';
import { setPreviewService } from '@/lib/services';
import { setPreviewBackend } from '@/lib/whatsappCloud/client';
import { useAppStore } from '@/stores/appStore';
import type { AppRecord, WhatsAppNumber } from '@/types';

/*
 * For the previews whose windows send something to a customer: our sample WhatsApp lines, that customer's conversation,
 * and a stand-in for the two send routes that only writes down what was asked (window.__sent). Nothing leaves the page.
 *   ?lines=one        the customer wrote on one line, not the company's default
 *   ?lines=two        on two lines, last on the second
 *   ?lines=unknown    the conversation is on a retired session nobody lists
 *   ?lines=off        on a line that is switched off
 *   ?lines=left       the same, and the company has one other line left
 *   ?lines=official   on a Wassel line and on two official ones: one answered today, one silent for three days
 *   ?send=fail        the first send is refused by the sample server, the next goes through
 */
const line = (device_id: string, en: string, ar: string, end: string, extra: Partial<WhatsAppNumber> = {}): WhatsAppNumber => ({
  device_id, phone: `+1202555${end}`, friendly_name_en: en, friendly_name_ar: ar, is_default: false, is_operations: false, is_active: true,
  provider: 'waha', session_name: device_id, created_at: '', updated_at: '', ...extra,
});
const SALES = line('app_sales', 'Sales', 'المبيعات', '0110', { is_default: true });
const SECOND = line('app_second', 'Sales line 2 (sample)', 'خط المبيعات 2 (تجريبي)', '0122');
const OFF = line('app_off', 'Old line (sample)', 'خط قديم (تجريبي)', '0133', { is_active: false });
const OFFICIAL = line('app_official', 'Official (sample)', 'الرسمي (تجريبي)', '0144', { provider: 'meta_cloud' });
const OFFICIAL_2 = line('app_official_2', 'Official (sample)', 'الرسمي (تجريبي)', '0155', { provider: 'meta_cloud' });

const MODES: Record<string, { lines: WhatsAppNumber[]; wrote: Record<string, number> }> = {
  one: { lines: [SALES, SECOND], wrote: { app_second: 1 } },
  two: { lines: [SALES, SECOND], wrote: { app_sales: 30, app_second: 1 } },
  unknown: { lines: [SALES, SECOND], wrote: { retired_session: 1 } },
  off: { lines: [SALES, SECOND, OFF], wrote: { app_off: 1 } },
  left: { lines: [SALES, OFF], wrote: { app_off: 1 } },
  official: { lines: [SALES, OFFICIAL, OFFICIAL_2], wrote: { app_sales: 30, app_official: 72, app_official_2: 2 } },
};

export interface PreviewSend { deviceId: string; phone: string; body?: string; mediaFileName?: string; reference?: string }

export function installSendLinePreview(params: URLSearchParams, clientId: string): void {
  if (!import.meta.env.DEV) throw new Error('The sample WhatsApp lines are for local previews only.');
  const mode = MODES[params.get('lines') ?? ''];
  if (!mode) return;
  const hoursAgo = (n: number) => new Date(Date.now() - n * 3_600_000).toISOString();
  const sessions = Object.keys(mode.wrote);
  const { models, records } = useAppStore.getState();
  const phone = Object.values(records).flat().find((r) => r.id === clientId)?.data.phone_number;
  if (typeof phone !== 'string') throw new Error('The sample WhatsApp lines need a sample client with a number.');
  const wid = `${phone.replace(/\D/g, '')}@c.us`;
  const chats = models.find((m) => m.name === 'chats');
  if (!chats) throw new Error('The sample WhatsApp lines need the chats model.');
  const conversation = {
    id: '00000000-0000-4000-8000-000000000699', model_id: chats.id, version: 1, created_at: hoursAgo(300), updated_at: hoursAgo(1),
    data: { wid, kind: 'user', status: 'active', phone, client_link: clientId, device_id: sessions[0], lines: sessions, last_message_at: hoursAgo(Math.min(...Object.values(mode.wrote))) },
  } as unknown as AppRecord;
  const others = (records[chats.id] ?? []).filter((r) => r.data.client_link !== clientId);
  const sent: PreviewSend[] = [];
  (window as typeof window & { __sent?: PreviewSend[] }).__sent = sent;
  // A place to send: the sample projects have none of their own.
  const projects = models.find((m) => m.name === 'all_projects');
  const placed = projects ? { [projects.id]: (records[projects.id] ?? []).map((r) => ({ ...r, data: { latitude: 24.7, longitude: 46.7, ...r.data } })) } : {};
  useAppStore.setState({ waDevices: mode.lines, waDevicesLive: [], waDevicesLoaded: true, chatMessages: {}, records: { ...records, ...placed, [chats.id]: [...others, conversation] } });
  setPreviewService('/api/tracked-links/create', true);

  const from = () => {
    let session = '';
    const query = {
      select: () => query, order: () => query,
      eq: (column: string, value: string) => { if (column === 'device_id') session = value; return query; },
      limit: async () => ({ data: mode.wrote[session] ? [{ date: hoursAgo(mode.wrote[session]!) }] : [], error: null }),
    };
    return query;
  };
  setPreviewBackend({ capability: whatsappCloudCapability, database: { from } as never });

  let refusals = params.get('send') === 'fail' ? 1 : 0;
  const before = window.fetch;
  const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  window.fetch = async (input, init) => {
    const path = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, window.location.origin).pathname;
    if (path === '/api/tracked-links/create') {
      return answer({ token: 'sample', sections: ['units'], urls: { units: 'https://example.invalid/v/sample' }, unitUrl: 'https://example.invalid/v/unit', block: 'https://example.invalid/v/sample', coverFileId: null });
    }
    if (path === '/api/haberchat/messages') {
      const asked = JSON.parse(String(init?.body ?? '{}')) as PreviewSend;
      await new Promise((resolve) => setTimeout(resolve, 150));
      if (refusals > 0) { refusals -= 1; return answer({ error: 'sample refusal' }, 502); }
      sent.push(asked);
      return answer({ wid: `sample-${sent.length}`, status: 'sent', reference: asked.reference ?? null });
    }
    return before(input, init);
  };
}
