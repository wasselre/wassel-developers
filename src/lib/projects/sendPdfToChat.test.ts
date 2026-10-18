import { describe, expect, it, vi } from 'vitest';
const f = vi.hoisted(() => ({ sendChatMessage: vi.fn(async () => {}), addToast: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: {} }));
vi.mock('@/stores/appStore', () => ({ useAppStore: { getState: () => ({ language: 'ar', ...f }) } }));
vi.mock('@/lib/jobs/jobCenter', () => ({ startJob: () => 'job', completeJob: vi.fn(), failJob: vi.fn(), updateJob: vi.fn() }));
vi.mock('@/lib/chat/sendLane', () => ({ isSendLaneBusy: () => false, getSendLaneHolds: () => [], describeSendLaneHolds: () => '' }));
// The upload stores the bytes as `<uuid>.pdf` and returns the file's own name apart.
vi.mock('@/lib/haberchat/client', () => ({
  uploadLocalFile: async (file: File) => ({ fileId: 'wt_waha-outbound/3f2a9c1e-5b7d-4e2a-9c1f-0d8e7a6b5c4d.pdf', mime: file.type, size: file.size, filename: file.name }),
}));
import { sendPdfToChat } from './sendPdfToChat';
import { paymentPlansPdfFilename } from './paymentPlans';

describe('sending a generated PDF to a client', () => {
  it('sends it under its own name, not the stored one', async () => {
    const result = await sendPdfToChat('966500000001@c.us', new Blob(['%PDF'], { type: 'application/pdf' }), 'alkhoyool-units-SAMA.pdf', 'وحدات مشروع سما');
    expect(result).toEqual({ ok: true });
    expect(f.sendChatMessage).toHaveBeenCalledWith('966500000001@c.us', expect.objectContaining({
      mediaFileId: 'wt_waha-outbound/3f2a9c1e-5b7d-4e2a-9c1f-0d8e7a6b5c4d.pdf',
      mediaFileName: 'alkhoyool-units-SAMA.pdf',
      kind: 'document',
    }));
  });

  it("names a payment-plans PDF for Alkhoyool, since the client's WhatsApp shows the name", () => {
    expect(paymentPlansPdfFilename({ id: '0f6e2d1c-0000-4000-8000-000000000001', projectId: 'SAMA-01', name: 'سما' })).toBe('alkhoyool-payment-plans-SAMA-01.pdf');
  });
});
