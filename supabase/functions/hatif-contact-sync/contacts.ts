import { HatifError, createHatifClient, hatifContactLabel, normalizeHatifPhone, planHatifContact } from '../_shared/hatif.ts';

export type HatifContactItem = {
  id: string;
  client_name?: unknown;
  client_code?: unknown;
  phone_number: string;
  sent_name?: string | null;
  provider_contact_id?: string | null;
};
export type HatifContactClient = Pick<ReturnType<typeof createHatifClient>, 'findContact' | 'saveContact'>;
export type ContactSyncResult = {
  processed: number; writes: number; synced: number; kept: number; skipped: number; failed: number; parked: number;
  stopped: boolean; retryAfter: number;
};
export type HatifContactSyncDependencies = {
  client: HatifContactClient;
  saveResult(id: string, status: 'synced' | 'kept_hatif_name' | 'skipped' | 'failed' | 'parked', desiredName: string, providerContactId?: string | null, detail?: string | null): Promise<void>;
  retry(id: string, delaySeconds: number, detail: string): Promise<void>;
};

export async function syncHatifContacts(items: HatifContactItem[], deps: HatifContactSyncDependencies, maxWrites = 45): Promise<ContactSyncResult> {
  const result: ContactSyncResult = { processed: 0, writes: 0, synced: 0, kept: 0, skipped: 0, failed: 0, parked: 0, stopped: false, retryAfter: 0 };
  let cursor = 0;
  async function worker(): Promise<void> {
    while (!result.stopped && result.writes < maxWrites && cursor < items.length) {
      const item = items[cursor++]!;
      const desiredName = hatifContactLabel(item.client_name, item.client_code);
      const phone = normalizeHatifPhone(item.phone_number);
      if (!phone || !desiredName) {
        await deps.saveResult(item.id, !phone ? 'parked' : 'skipped', desiredName, item.provider_contact_id, !phone ? 'Invalid phone number' : 'No client name or code');
        result.processed++;
        if (!phone) result.parked++; else result.skipped++;
        continue;
      }
      try {
        const existing = await deps.client.findContact(phone);
        if (result.stopped || result.writes >= maxWrites) return;
        const plan = planHatifContact({ desiredName, sentName: item.sent_name, contact: existing });
        if (plan.action === 'keep') {
          await deps.saveResult(item.id, 'kept_hatif_name', desiredName, plan.contactId ?? item.provider_contact_id, 'Kept the name entered in Hatif');
          result.processed++; result.kept++; continue;
        }
        if (plan.action === 'skip') {
          await deps.saveResult(item.id, 'skipped', desiredName, plan.contactId ?? item.provider_contact_id, 'Name already matches');
          result.processed++; result.skipped++; continue;
        }
        result.writes++;
        const contactId = await deps.client.saveContact(phone, plan.name ?? desiredName, plan.contactId);
        await deps.saveResult(item.id, 'synced', plan.name ?? desiredName, contactId ?? plan.contactId ?? item.provider_contact_id);
        result.processed++; result.synced++;
      } catch (error) {
        const status = error instanceof HatifError ? error.status : 0;
        if (status === 429) {
          const retryAfter = Math.max(1, error instanceof HatifError ? error.retryAfter || 60 : 60);
          result.retryAfter = Math.max(result.retryAfter, retryAfter);
          result.stopped = true;
          await deps.retry(item.id, retryAfter, 'Hatif rate limit reached');
          return;
        }
        if (status === 400) {
          await deps.saveResult(item.id, 'parked', desiredName, item.provider_contact_id, 'Hatif rejected this phone number');
          result.processed++; result.parked++;
          continue;
        }
        await deps.saveResult(item.id, 'failed', desiredName, item.provider_contact_id, status === 401 || status === 403 ? 'Hatif credentials were rejected' : 'Hatif contact sync failed');
        result.processed++; result.failed++;
        if (status === 401 || status === 403) result.stopped = true;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, Math.max(1, items.length)) }, worker));
  if (result.writes >= maxWrites) result.stopped = true;
  return result;
}
