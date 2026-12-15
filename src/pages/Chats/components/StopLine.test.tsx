import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({ language: 'en', canSend: true, asked: [] as string[], load: vi.fn(), start: vi.fn(), marketing: vi.fn(), marketingBack: vi.fn(), skip: vi.fn(), consentOpened: 0 }));
vi.mock('@/stores/appStore', () => ({ useAppStore: (selector: (s: object) => unknown) => selector({ language: f.language }) }));
vi.mock('@/lib/access/useAccess', () => ({ useHas: (kind: string, key: string) => { f.asked.push(`${kind}/${key}`); return f.canSend; } }));
vi.mock('@/lib/whatsappCloud/stopList', () => ({ loadStopEntry: f.load, startAutomaticMessages: f.start, loadMarketingOff: f.marketing, startMarketingMessages: f.marketingBack, loadFlowSkip: f.skip }));
vi.mock('./MarketingConsent', () => ({ default: ({ onClose }: { onClose: () => void }) => { f.consentOpened += 1; return <div data-consent-window><button onClick={onClose}>close consent</button></div>; } }));
// The window's frame only (it needs a real page); its buttons are the shared ones, wired as the real footer does.
vi.mock('@/components/ui/standard/Overlay', async () => {
  const { Button } = await import('@/components/ui/standard/Button');
  const Overlay = ({ open, title, children, primary, secondary }: OverlayProps) => (open ? (
    <div role="dialog">
      <h2>{title}</h2>{children}
      {primary && <Button tone={primary.tone ?? 'main'} busy={primary.busy} disabledReason={primary.disabledReason} onClick={() => primary.onClick()}>{primary.label}</Button>}
      {secondary && <Button tone="quiet" disabledReason={secondary.disabledReason} onClick={() => secondary.onClick()}>{secondary.label}</Button>}
    </div>
  ) : null);
  return { Overlay };
});

import { Overlay, type OverlayProps } from '@/components/ui/standard/Overlay';
import StopLine from './StopLine';

const WID = '12025550101@c.us';
const row = { chat_wid: WID, source: 'keyword', opted_out_at: '2026-11-16T13:30:00.000Z' };
let view: ReactTestRenderer | null = null;

const words = (node: ReactTestInstance | string): string => (typeof node === 'string' ? node : node.children.map(words).join(''));
const all = () => words(view!.root);
const lines = () => view!.root.findAll((n) => n.type === 'div' && n.props['data-stop-line'] !== undefined);
const dialogs = () => view!.root.findAll((n) => n.type === 'div' && n.props.role === 'dialog');
const button = (label: string) => view!.root.findAll((n) => n.type === 'button' && words(n).includes(label))[0];
const press = async (label: string) => { await act(async () => { button(label)!.props.onClick({ preventDefault() {}, stopPropagation() {} }); await Promise.resolve(); }); };
const undone = vi.fn();
const overlay = () => view!.root.findByType(Overlay).props as OverlayProps;
const mount = async (newest = 'a', inbound: string | null = null) => { await act(async () => { view = create(<StopLine chatWid={WID} newest={newest} inbound={inbound} onUndone={undone} />); }); };

beforeEach(() => {
  vi.stubGlobal('window', globalThis);
  vi.useFakeTimers({ now: new Date('2026-11-20T09:00:00.000Z'), toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  f.language = 'en'; f.canSend = true; f.asked = [];
  f.load.mockReset().mockResolvedValue(row);
  f.start.mockReset().mockResolvedValue(true);
  f.marketing.mockReset().mockResolvedValue(null);
  f.marketingBack.mockReset().mockResolvedValue(true);
  f.skip.mockReset().mockResolvedValue(null); f.consentOpened = 0;
  undone.mockReset();
});
afterEach(() => {
  if (view) act(() => view!.unmount());
  view = null;
  vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks();
});

describe('the line in the chat', () => {
  it('says the customer stopped automatic messages, and when, in both languages', async () => {
    await mount();
    expect(f.load).toHaveBeenCalledWith(WID);
    expect(all()).toContain('Customer stopped automatic messages');
    expect(all()).toMatch(/4:30/); // 13:30 UTC is 4:30 pm in Riyadh
    act(() => view!.unmount());
    f.language = 'ar';
    await mount();
    expect(all()).toContain('أوقف العميل الرسائل التلقائية');
    expect(all()).toContain('الاثنين 16 نوفمبر');
    expect(button('تراجع')).toBeTruthy();
  });

  it('is not there without a row, nor when the list cannot be read', async () => {
    f.load.mockResolvedValue(null);
    await mount();
    expect(lines()).toHaveLength(0);
    act(() => view!.unmount());
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    f.load.mockRejectedValue(new Error('permission denied'));
    await mount();
    expect(lines()).toHaveLength(0);
    expect(log).toHaveBeenCalled();
  });

  it('reads again when the conversation moves', async () => {
    f.load.mockResolvedValueOnce(null);
    await mount('a');
    expect(lines()).toHaveLength(0);
    await act(async () => { view!.update(<StopLine chatWid={WID} newest="b" inbound={null} />); });
    expect(f.load).toHaveBeenCalledTimes(2);
    expect(lines()).toHaveLength(1);
  });

  it('reads once more, 3 seconds after a new message from the customer, and never by itself', async () => {
    f.load.mockResolvedValue(null);
    await mount('a', 'in-1');
    await act(async () => { vi.advanceTimersByTime(60_000); });
    expect(f.load).toHaveBeenCalledTimes(1);
    await act(async () => { view!.update(<StopLine chatWid={WID} newest="b" inbound="in-2" />); });
    expect(f.load).toHaveBeenCalledTimes(2);
    f.load.mockResolvedValue(row); // the server saves the stop just after the message
    await act(async () => { vi.advanceTimersByTime(2_999); });
    expect(lines()).toHaveLength(0);
    await act(async () => { vi.advanceTimersByTime(1); });
    expect(lines()).toHaveLength(1);
    await act(async () => { vi.advanceTimersByTime(60_000); });
    expect(f.load).toHaveBeenCalledTimes(3);
  });

  it('drops the later read when the chat is left', async () => {
    await mount('a', 'in-1');
    await act(async () => { view!.update(<StopLine chatWid={WID} newest="b" inbound="in-2" />); });
    act(() => view!.unmount());
    view = null;
    vi.advanceTimersByTime(60_000);
    expect(f.load).toHaveBeenCalledTimes(2);
  });

  it('does not say the customer did it when a person recorded it', async () => {
    f.load.mockResolvedValue({ ...row, source: 'person' });
    await mount();
    expect(all()).toContain('Automatic messages stopped');
    expect(all()).not.toContain('Customer stopped');
    act(() => view!.unmount());
    f.language = 'ar';
    await mount();
    expect(all()).toContain('الرسائل التلقائية متوقفة');
  });

  it('shows Undo only to a person who may send', async () => {
    f.canSend = false;
    await mount();
    expect(lines()).toHaveLength(1);
    expect(button('Undo')).toBeUndefined();
    expect(f.asked).toContain('sales/conversations.send');
  });
});

describe('Undo', () => {
  it('asks first, and changes nothing until it is confirmed', async () => {
    await mount();
    await press('Undo');
    expect(dialogs()).toHaveLength(1);
    expect(all()).toContain('Only if the customer wants them and they were stopped by mistake. Your name and the time are kept.');
    expect(f.start).not.toHaveBeenCalled();
    // It can be put right again, so it is the window's one brown main button, never a red one (P1.3).
    expect(view!.root.findAll((n) => n.type === 'button' && n.props['data-tone'] === 'main')).toHaveLength(1);
    expect(view!.root.findAll((n) => n.type === 'button' && n.props['data-tone'] === 'danger')).toHaveLength(0);
    expect(overlay().secondary?.initialFocus).toBe(true);
    await press('Cancel');
    expect(dialogs()).toHaveLength(0);
    expect(lines()).toHaveLength(1);
    expect(f.start).not.toHaveBeenCalled();
    expect(undone).not.toHaveBeenCalled();
  });

  it('takes the chat off the list once, however often it is pressed, then the line and the window go', async () => {
    let finish!: (back: boolean) => void;
    f.start.mockImplementation(() => new Promise<boolean>((resolve) => { finish = resolve; }));
    await mount();
    await press('Undo');
    const confirm = button('Start automatic messages')!;
    await act(async () => { const event = { preventDefault() {}, stopPropagation() {} }; confirm.props.onClick(event); confirm.props.onClick(event); });
    await press('Start automatic messages');
    expect(f.start).toHaveBeenCalledTimes(1);
    expect(f.start).toHaveBeenCalledWith(WID);
    // While it runs the window cannot be closed.
    expect(overlay().closeBlocked).toBe(true);
    expect(overlay().secondary?.disabledReason).toBe('Running…');
    await act(async () => { overlay().onClose(); });
    expect(dialogs()).toHaveLength(1);
    await act(async () => { finish(true); });
    act(() => { vi.advanceTimersByTime(0); });
    expect(undone).toHaveBeenCalledTimes(1);
    expect(lines()).toHaveLength(0);
    expect(dialogs()).toHaveLength(0);
  });

  it('stays open and says so in plain words when it fails, and can be tried again', async () => {
    f.start.mockRejectedValueOnce(new Error('P0001: app_wa_opt_back_staff refused'));
    await mount();
    await press('Undo');
    await press('Start automatic messages');
    expect(dialogs()).toHaveLength(1);
    expect(lines()).toHaveLength(1);
    expect(all()).toContain('The server refused the request; nothing was changed.');
    expect(all()).not.toContain('P0001');
    expect(all()).not.toMatch(/red button/i);
    expect(undone).not.toHaveBeenCalled();
    await press('Start automatic messages');
    expect(lines()).toHaveLength(0);
  });

  it('says a lost connection as one', async () => {
    f.start.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await mount();
    await press('Undo');
    await press('Start automatic messages');
    expect(all()).toContain('Could not connect.');
  });

  it('trusts the list when the answer is that nothing was taken off', async () => {
    f.start.mockResolvedValue(false);
    await mount();
    await press('Undo');
    await press('Start automatic messages');
    expect(all()).toContain('automatic messages are still stopped');
    f.load.mockResolvedValue(null); // a colleague undid it meanwhile
    await press('Start automatic messages');
    expect(lines()).toHaveLength(0);
  });

  it('is not brought back by a read that started before it', async () => {
    let late!: (value: typeof row) => void;
    await mount('a');
    await press('Undo');
    f.load.mockImplementationOnce(() => new Promise((resolve) => { late = resolve; }));
    await act(async () => { view!.update(<StopLine chatWid={WID} newest="b" inbound={null} />); });
    await press('Start automatic messages');
    await act(async () => { late(row); });
    expect(lines()).toHaveLength(0);
  });
});

describe('marketing turned off at WhatsApp', () => {
  const off = { chat_wid: WID, off_at: '2026-11-16T13:30:00.000Z' };

  it('says so, and when, while no stop covers it', async () => {
    f.load.mockResolvedValue(null);
    f.marketing.mockResolvedValue(off);
    await mount();
    expect(f.marketing).toHaveBeenCalledWith(WID);
    expect(all()).toContain('Customer turned off marketing messages in WhatsApp');
    expect(all()).toMatch(/4:30/);
    act(() => view!.unmount());
    f.language = 'ar';
    await mount();
    expect(all()).toContain('أوقف العميل الرسائل التسويقية من واتساب');
    expect(button('تفعيل التسويق')).toBeTruthy();
  });

  it('shows only the stop when both are there: the stop covers marketing', async () => {
    f.marketing.mockResolvedValue(off);
    await mount();
    expect(lines()).toHaveLength(1);
    expect(all()).toContain('Customer stopped automatic messages');
    expect(all()).not.toContain('marketing');
  });

  it('brings marketing back after asking, and the line goes', async () => {
    f.load.mockResolvedValue(null);
    f.marketing.mockResolvedValue(off);
    await mount();
    await press('Turn marketing on');
    expect(dialogs()).toHaveLength(1);
    expect(overlay().title).toBe('Send marketing messages again?');
    expect(all()).toContain('Only if the customer turned them back on in WhatsApp');
    await press('Send marketing again');
    expect(f.marketingBack).toHaveBeenCalledWith(WID);
    expect(f.start).not.toHaveBeenCalled();
    expect(lines()).toHaveLength(0);
    expect(dialogs()).toHaveLength(0);
  });

  it('keeps the window open and says nothing changed when it fails', async () => {
    f.load.mockResolvedValue(null);
    f.marketing.mockResolvedValue(off);
    f.marketingBack.mockResolvedValue(false);
    await mount();
    await press('Turn marketing on');
    await press('Send marketing again');
    expect(all()).toContain('Nothing changed: marketing messages are still off. Try again.');
    expect(lines()).toHaveLength(1);
  });

  it('offers no way back without the access that undoes a stop', async () => {
    f.canSend = false;
    f.load.mockResolvedValue(null);
    f.marketing.mockResolvedValue(off);
    await mount();
    expect(lines()).toHaveLength(1);
    expect(button('Turn marketing on')).toBeUndefined();
  });
});

describe('a flow step skipped for no recorded consent', () => {
  const skipped = { reason: 'no_consent', flow_name_ar: 'ترحيب', flow_name_en: 'Welcome', at: '2026-11-19T10:00:00.000Z' };

  it('says which flow did not send, and when, only when no stop or marketing-off line is shown', async () => {
    f.load.mockResolvedValue(null);
    f.skip.mockResolvedValue(skipped);
    await mount();
    expect(f.skip).toHaveBeenCalledWith(WID);
    expect(lines().map((l) => l.props['data-stop-line'])).toEqual(['flow-skip']);
    expect(all()).toContain('Flow "Welcome" did not send a marketing message: no recorded consent');
    act(() => view!.unmount());
    f.language = 'ar';
    await mount();
    expect(all()).toContain('لم يُرسل المسار الآلي «ترحيب» رسالة تسويقية لعدم وجود موافقة مسجّلة');
    act(() => view!.unmount());
    f.load.mockResolvedValue(row);
    await mount();
    expect(lines().map((l) => l.props['data-stop-line'])).toEqual([true]);
  });

  it('opens the consent window for a consent key holder and reads again when it closes; nothing to press without one', async () => {
    f.load.mockResolvedValue(null);
    f.skip.mockResolvedValue(skipped);
    await mount();
    await press('Record consent');
    expect(f.consentOpened).toBeGreaterThan(0);
    f.skip.mockResolvedValue(null);
    await press('close consent');
    expect(lines()).toHaveLength(0);
    expect(f.asked).toEqual(expect.arrayContaining(['whatsapp/whatsapp.consent.view', 'whatsapp/whatsapp.consent.manage', 'sales/conversations.consent_record']));
    act(() => view!.unmount());
    f.canSend = false;
    f.skip.mockResolvedValue(skipped);
    await mount();
    expect(lines()).toHaveLength(1);
    expect(view!.root.findAll((n) => n.type === 'button')).toHaveLength(0);
  });
});
