import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GRAPH_VERSION } from '../../../src/lib/isolation/whatsappCloud';
import { permitsWhatsAppCloudLine } from '../networkIsolation';

beforeEach(() => { vi.stubEnv('APP_PROJECT_REF', 'fakeverifywhatsap001'); });

describe('the business profile of a number', () => {
  it("is reached only for this company's open line", async () => {
    const url = new URL(`https://graph.facebook.com/${GRAPH_VERSION}/106540352242922/whatsapp_business_profile`);
    const approved = vi.fn(async (id: string) => id === '106540352242922');
    expect(await permitsWhatsAppCloudLine(url, 'POST', approved)).toBe(true);
    expect(approved).toHaveBeenCalledWith('106540352242922');
    const other = new URL(`https://graph.facebook.com/${GRAPH_VERSION}/999999999999999/whatsapp_business_profile`);
    expect(await permitsWhatsAppCloudLine(other, 'POST', approved)).toBe(false);
  });
});
