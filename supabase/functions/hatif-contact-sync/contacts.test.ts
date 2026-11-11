import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HatifError } from '../_shared/hatif.js';
import { syncHatifContacts, type HatifContactClient, type HatifContactItem } from './contacts.js';

const item = (index: number): HatifContactItem => ({ id: `item-${index}`, client_name: `Client ${index}`, client_code: `C-${index}`, phone_number: `+96650000${String(index).padStart(4, '0')}`, sent_name: null, provider_contact_id: null });
function setup(find: HatifContactClient['findContact'] = async () => null) {
  const client: HatifContactClient = { findContact: vi.fn(find), saveContact: vi.fn(async (_phone, _name, id) => id ?? 'new-contact') };
  const saveResult = vi.fn(async () => {});
  const retry = vi.fn(async () => {});
  return { client, saveResult, retry };
}
beforeEach(() => vi.clearAllMocks());

describe('Hatif contact-name sync', () => {
  it('stops the whole batch on 429 and schedules the current item for Retry-After', async () => {
    const { client, saveResult, retry } = setup();
    vi.mocked(client.saveContact).mockRejectedValue(new HatifError(429, 'limited', 42));
    const result = await syncHatifContacts(Array.from({ length: 10 }, (_, index) => item(index)), { client, saveResult, retry });
    expect(result.stopped).toBe(true); expect(result.retryAfter).toBe(42);
    expect(vi.mocked(client.saveContact).mock.calls.length).toBeLessThanOrEqual(3);
    expect(vi.mocked(client.saveContact).mock.calls.length).toBeLessThan(10);
    expect(retry).toHaveBeenCalledWith(expect.any(String), 42, 'Hatif rate limit reached');
  });

  it('parks a 400 number and continues with independent items', async () => {
    const { client, saveResult, retry } = setup();
    vi.mocked(client.saveContact).mockRejectedValueOnce(new HatifError(400, 'invalid')).mockResolvedValue('saved');
    const result = await syncHatifContacts([item(1), item(2)], { client, saveResult, retry });
    expect(result.parked).toBe(1); expect(result.synced).toBe(1);
    expect(saveResult).toHaveBeenCalledWith('item-1', 'parked', 'Client 1 · C-1', null, 'Hatif rejected this phone number');
    expect(retry).not.toHaveBeenCalled();
  });

  it('keeps a name a person entered in Hatif rather than overwriting it', async () => {
    const { client, saveResult, retry } = setup(async () => ({ id: 'contact-1', name: 'Name entered by a person', phoneNumber: '+966500000001', isAnonymous: false }));
    const result = await syncHatifContacts([{ ...item(1), sent_name: 'Earlier automatic name' }], { client, saveResult, retry });
    expect(result.kept).toBe(1); expect(client.saveContact).not.toHaveBeenCalled();
    expect(saveResult).toHaveBeenCalledWith('item-1', 'kept_hatif_name', 'Client 1 · C-1', 'contact-1', 'Kept the name entered in Hatif');
  });

  it('never exceeds 45 writes in a tick, even with three concurrent workers', async () => {
    const { client, saveResult, retry } = setup();
    const result = await syncHatifContacts(Array.from({ length: 50 }, (_, index) => item(index)), { client, saveResult, retry }, 45);
    expect(result.writes).toBe(45); expect(result.synced).toBe(45); expect(result.stopped).toBe(true);
    expect(vi.mocked(client.saveContact).mock.calls).toHaveLength(45);
    expect(saveResult).toHaveBeenCalledTimes(45);
  });

  it('uses bounded retries for transient failures and stops on rejected credentials', async () => {
    const transient = setup();
    vi.mocked(transient.client.findContact).mockRejectedValue(new HatifError(500, 'unavailable'));
    const result = await syncHatifContacts([item(1)], { client: transient.client, saveResult: transient.saveResult, retry: transient.retry });
    expect(result.failed).toBe(1);
    expect(transient.saveResult).toHaveBeenCalledWith('item-1', 'failed', 'Client 1 · C-1', null, 'Hatif contact sync failed');
    const denied = setup();
    vi.mocked(denied.client.findContact).mockRejectedValue(new HatifError(403, 'denied'));
    const stopped = await syncHatifContacts([item(1), item(2), item(3), item(4)], { client: denied.client, saveResult: denied.saveResult, retry: denied.retry });
    expect(stopped.stopped).toBe(true); expect(stopped.retryAfter).toBe(0);
    expect(denied.saveResult).toHaveBeenCalledWith(expect.any(String), 'failed', expect.any(String), null, 'Hatif credentials were rejected');
  });
});
