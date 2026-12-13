import type { ReactNode } from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The two sending windows no rendered check opens: payment plans, and several projects to one client. Their own buttons
// are pressed; only the frame, the steps before the review and the send itself stand in.
const f = vi.hoisted(() => ({ state: {} as Record<string, unknown>, send: vi.fn(), queue: vi.fn(), last: vi.fn() }));
vi.mock('@/stores/appStore', () => {
  const useAppStore = (selector: (s: object) => unknown) => selector(f.state);
  useAppStore.getState = () => f.state;
  return { useAppStore };
});
vi.mock('@/lib/whatsappCloud/data', () => ({ lastCustomerMessageAt: f.last }));
vi.mock('@/lib/projects/bulkProjectSend', () => ({ enqueueBulkProjectSend: f.queue }));
vi.mock('@/lib/projects/sendPdfToChat', () => ({ sendPdfToChat: vi.fn(), downloadPdf: vi.fn() }));
vi.mock('@/components/ui/Modal', () => ({ default: ({ children, footer }: { children: ReactNode; footer: ReactNode }) => <div>{children}{footer}</div> }));
vi.mock('@/pages/Chats/components/ProjectMessageComposeStep', () => ({ default: ({ onAccept }: { onAccept: (m: object) => void }) => <button type="button" onClick={() => onAccept({ text: 'Project', sendLang: 'en' })}>compose</button> }));
vi.mock('@/pages/Chats/components/ProjectFilePickerModal', () => ({ default: ({ onConfirm }: { onConfirm: (refs: string[]) => void }) => <button type="button" onClick={() => onConfirm(['photo'])}>files</button> }));

import { openChatLine, setOpenChatLine } from '@/lib/chat/openLine';
import BulkProjectSendFlow from './BulkProjectSendFlow';
import SendPaymentPlansModal from './SendPaymentPlansModal';
import { dropSendLine } from './useSendLine';

const WID = '12025550101@c.us';
const line = (device_id: string, name: string, end: string, extra: object = {}) => ({ device_id, phone: `+1202555${end}`, friendly_name_en: name, friendly_name_ar: name, is_default: false, is_active: true, provider: 'waha', ...extra });
const A = line('app_a', 'A', '0110', { is_default: true });
const B = line('app_b', 'Second', '0122');
let view: ReactTestRenderer | null = null;
const words = (node: ReactTestInstance | string): string => (typeof node === 'string' ? node : node.children.map(words).join(''));
const button = (label: RegExp) => view!.root.findAll((n) => n.type === 'button' && label.test(words(n)))[0]!;
const press = async (label: RegExp) => { await act(async () => { button(label).props.onClick({ preventDefault() {}, stopPropagation() {} }); }); };
const radios = () => view!.root.findAll((n) => n.type === 'button' && n.props.role === 'radio' && /…/.test(words(n)));
const chat = (lines: string[]) => ({ chats: [{ id: 'c', model_id: 'chats', data: { wid: WID, phone: '+12025550101', kind: 'user', device_id: lines[0], lines } }] });
const plans = async () => {
  await act(async () => {
    view = create(<SendPaymentPlansModal open onClose={() => {}} chatWid={WID} clientName="Sample" clientPhone="+12025550101" projectName="P" planCount={1}
      buildPdfFor={async () => new Blob()} filenameFor={() => 'p.pdf'} messageFor={() => 'The plans'} captionFor={() => ''} />);
  });
  await press(/Text message/);
};

beforeEach(() => {
  vi.stubGlobal('window', globalThis);
  f.send.mockReset().mockResolvedValue(undefined);
  f.queue.mockReset().mockResolvedValue({ chatWid: WID, queuedProjects: 1, failedProjects: 0, queuedMedia: 1 });
  f.last.mockReset().mockImplementation(async (_wid: string, device: string) => (device === 'app_b' ? '2026-12-13T10:00:00Z' : '2026-12-01T10:00:00Z'));
  f.state = { language: 'en', models: [{ id: 'chats', name: 'chats' }], records: chat(['app_a', 'app_b']), waDevices: [A, B], waDevicesLive: [], waDevicesLoaded: true, addToast: vi.fn(), sendChatMessage: f.send };
});
afterEach(() => { if (view) act(() => view!.unmount()); view = null; dropSendLine(WID); setOpenChatLine(WID, null); vi.unstubAllGlobals(); });

describe('payment plans', () => {
  it('asks on two lines, the last one first, and sends once from the chosen one', async () => {
    await plans();
    expect(radios().map((r) => [words(r).replace(/[⁦⁩]/g, ''), r.props['aria-checked']])).toEqual([['Second · …0122', false], ['Sales · …0110', false]]);
    expect(button(/^Send to client$/).props.disabled).toBe(true);
    await act(async () => { radios()[1]!.props.onClick(); });
    const send = button(/^Send to client$/);
    await act(async () => { send.props.onClick({}); send.props.onClick({}); });
    expect(f.send.mock.calls).toEqual([[WID, { body: 'The plans', deviceId: 'app_a' }]]);
  });
  it('keeps the window and the choice when the send fails', async () => {
    f.send.mockRejectedValueOnce(new Error('down'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await plans();
    await act(async () => { radios()[0]!.props.onClick(); });
    await press(/^Send to client$/);
    expect(radios()[0]!.props['aria-checked']).toBe(true);
    await press(/^Send to client$/);
    expect(f.send.mock.calls.map(([, m]) => m.deviceId)).toEqual(['app_b', 'app_b']);
  });
  it('asks nothing for one line, nor in an open chat', async () => {
    f.state.records = chat(['app_b']);
    await plans();
    expect(radios()).toHaveLength(0);
    act(() => view!.unmount());
    f.state.records = chat(['app_a', 'app_b']);
    setOpenChatLine(WID, 'app_b');
    await plans();
    expect(openChatLine(WID)).toBe('app_b');
    expect(radios()).toHaveLength(0);
    await press(/^Send to client$/);
    expect(f.send.mock.calls[0]![1].deviceId).toBe('app_b');
  });
  it('offers only lines that are on, and says when none is', async () => {
    f.state.waDevices = [A, { ...B, is_active: false }];
    f.state.records = chat(['app_b']);
    await plans();
    expect(radios()).toHaveLength(1);
    expect(words(view!.root)).toContain('The line this customer wrote on is off');
    expect(button(/^Send to client$/).props.disabled).toBe(true);
    await act(async () => { radios()[0]!.props.onClick(); });
    expect(button(/^Send to client$/).props.disabled).toBe(false);
    act(() => view!.unmount());
    f.state.waDevices = [A];
    f.state.records = chat(['retired_session']);
    await plans();
    expect(radios()).toHaveLength(0);
    expect(button(/^Send to client$/).props.disabled).toBe(false);
    act(() => view!.unmount());
    f.state.waDevices = [{ ...A, is_active: false }, { ...B, is_active: false }];
    await plans();
    expect(words(view!.root)).toContain('Every WhatsApp line is off');
    expect(button(/^Send to client$/).props.disabled).toBe(true);
  });
});

describe('several projects to one client', () => {
  it('asks at the review, and the whole plan carries the chosen line', async () => {
    const client = { recordId: 'r', name: 'Sample', phone: '+12025550101' };
    await act(async () => { view = create(<BulkProjectSendFlow isAr={false} projectIds={['p1']} recipient={{ kind: 'client', client } as never} onClose={() => {}} />); });
    await press(/compose/);
    await press(/files/);
    expect(button(/^Send all/).props.disabled).toBe(true);
    await act(async () => { radios()[0]!.props.onClick(); });
    const send = button(/^Send all/);
    await act(async () => { send.props.onClick({}); send.props.onClick({}); });
    expect(f.queue).toHaveBeenCalledTimes(1);
    expect(f.queue.mock.calls[0]![0]).toMatchObject({ kind: 'new', deviceId: 'app_b' });
  });
  it('a plan that could not be queued comes back to the review with its line, and can be sent again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    f.queue.mockRejectedValueOnce(new Error('offline'));
    await act(async () => { view = create(<BulkProjectSendFlow isAr={false} projectIds={['p1']} recipient={{ kind: 'chat', chatWid: WID }} onClose={() => {}} />); });
    await press(/compose/);
    await press(/files/);
    await act(async () => { radios()[1]!.props.onClick(); });
    await press(/^Send all/);
    expect(f.state.addToast).toHaveBeenCalledWith(expect.stringContaining('offline'), 'error');
    expect(radios()[1]!.props['aria-checked']).toBe(true);
    await press(/^Send all/);
    expect(f.queue.mock.calls.map(([to]) => to.deviceId)).toEqual(['app_a', 'app_a']);
  });
});
