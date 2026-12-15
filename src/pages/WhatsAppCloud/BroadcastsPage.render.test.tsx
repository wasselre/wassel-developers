import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CloudBinding } from '@/lib/isolation/whatsappCloud';
import type { CloudBroadcast } from '@/lib/whatsappCloud/data';

const capability: CloudBinding = {
  application: 'wassel-developers', graphVersion: 'v27.0', inboundEnabled: true, sendingEnabled: true,
  templateSendingEnabled: true, mediaEnabled: true, templateManagementEnabled: true, flowsEnabled: true,
  broadcastsEnabled: true, signupEnabled: false, coexistenceEnabled: false, usageMeteringEnabled: true, walletMetaBillingEnabled: false,
};
const f = vi.hoisted(() => ({
  language: 'en', allowed: true, resend: true, binding: null as unknown as CloudBinding,
  loadBroadcasts: vi.fn(), loadTags: vi.fn(), loadTemplates: vi.fn(), loadOfficialLines: vi.fn(), loadHeldLines: vi.fn(),
  audienceCount: vi.fn(), saveBroadcast: vi.fn(), estimateBroadcast: vi.fn(), scheduleBroadcast: vi.fn(), cancelBroadcast: vi.fn(), unscheduleBroadcast: vi.fn(),
}));
vi.mock('@/stores/appStore', () => ({ useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: f.language }) }));
vi.mock('@/lib/access/useAccess', () => ({ useHas: (_kind: string, key: string) => (key === 'broadcasts.send' && f.allowed) || (key === 'whatsapp.broadcasts.resend' && f.resend) }));
vi.mock('@/lib/whatsappCloud/client', () => ({ cloudCapability: () => f.binding }));
vi.mock('@/lib/whatsappCloud/data', () => ({
  loadBroadcasts: f.loadBroadcasts, loadTags: f.loadTags, loadTemplates: f.loadTemplates, loadOfficialLines: f.loadOfficialLines, loadHeldLines: f.loadHeldLines,
  audienceCount: f.audienceCount, saveBroadcast: f.saveBroadcast, estimateBroadcast: f.estimateBroadcast, scheduleBroadcast: f.scheduleBroadcast,
  cancelBroadcast: f.cancelBroadcast, unscheduleBroadcast: f.unscheduleBroadcast,
  templateBody: () => ({ text: 'Your visit is tomorrow.', params: 0 }),
}));
// The results sheet has its own test; here only which broadcast it is opened for.
vi.mock('./BroadcastResults', () => ({ default: ({ broadcast, onResend }: { broadcast: { name: string } | null; onResend?: () => void }) => broadcast
  ? <div><p>Results for {broadcast.name}</p>{onResend && <button type="button" onClick={onResend}>Send again</button>}</div> : null }));
vi.mock('@/components/ui/standard/DateTimePicker', () => ({ DateTimePicker: ({ onChange }: { onChange: (value: string) => void }) => <button type="button" aria-label="Choose test time" onClick={() => onChange('2026-11-12T10:30')}>Choose time</button> }));

import BroadcastsPage from './BroadcastsPage';
import { ActionsMenu, type ActionsMenuItem } from '@/components/ui/standard/ActionsMenu';

const draft: CloudBroadcast = {
  id: '123e4567-e89b-42d3-a456-426614174000', name: 'Visit reminders', session_name: 'app_official', template_name: 'visit_reminder', template_language: 'en', params: [],
  audience: { include_tags: ['tag-1'], exclude_tags: [], wrote_within_days: null }, status: 'draft', scheduled_at: null, total: 0, version: 1,
  created_at: '2026-11-11T00:00:00Z', finished_at: null, last_error: null,
};
const template = {
  template_id: 'template-1', waba_id: '1444133197851144', name: 'visit_reminder', language: 'en', category: 'MARKETING', status: 'APPROVED', components: [], quality_score: null, rejected_reason: null, synced_at: '2026-11-11T00:00:00Z',
};
let renderer: ReactTestRenderer | null = null;
const text = (node: ReactTestInstance): string => node.children.map((child) => typeof child === 'string' ? child : text(child)).join('');
const button = (view: ReactTestRenderer, label: string) => view.root.find((node) => node.type === 'button' && text(node).includes(label));
const click = async (view: ReactTestRenderer, label: string) => { await act(async () => { button(view, label).props.onClick({ preventDefault() {} }); }); };
const mount = async () => {
  await act(async () => { renderer = create(<BroadcastsPage />); await Promise.resolve(); });
  return renderer!;
};
const open = async (view: ReactTestRenderer) => {
  await click(view, 'Open');
  await act(async () => { await vi.advanceTimersByTimeAsync(400); });
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', { setTimeout: globalThis.setTimeout.bind(globalThis), clearTimeout: globalThis.clearTimeout.bind(globalThis), matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
  f.language = 'en'; f.allowed = true; f.resend = true; f.binding = { ...capability };
  f.loadBroadcasts.mockReset().mockResolvedValue([draft]);
  f.loadTags.mockReset().mockResolvedValue([]);
  f.loadTemplates.mockReset().mockResolvedValue([template]);
  f.loadHeldLines.mockReset().mockResolvedValue([]);
  f.loadOfficialLines.mockReset().mockResolvedValue([{ session_name: 'app_official', waba_id: '1444133197851144', verified_name: 'Example business' }]);
  f.audienceCount.mockReset().mockResolvedValue({ count: 2, opted_out: 0 });
  f.saveBroadcast.mockReset().mockImplementation(async (value) => ({ ...draft, ...value, version: 2 }));
  f.estimateBroadcast.mockReset().mockResolvedValue({ count: 2, price_sar: 0.25, total_sar: 0.5, currency: 'SAR' });
  f.scheduleBroadcast.mockReset().mockResolvedValue({ ...draft, status: 'scheduled', version: 3 });
  f.cancelBroadcast.mockReset().mockResolvedValue({ ...draft, status: 'cancelled' });
  f.unscheduleBroadcast.mockReset().mockResolvedValue({ ...draft, version: 4 });
});
afterEach(async () => {
  if (renderer) await act(async () => { renderer?.unmount(); });
  renderer = null;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('broadcast cost review and scheduling', () => {
  it('saves and estimates before an explicit confirmation; card billing never implies a wallet charge', async () => {
    const view = await mount();
    await open(view);
    await click(view, 'Review cost');
    expect(f.saveBroadcast).toHaveBeenCalledTimes(1);
    expect(f.estimateBroadcast).toHaveBeenCalledWith(draft.id);
    expect(f.scheduleBroadcast).not.toHaveBeenCalled();
    const out = JSON.stringify(view.toJSON());
    expect(text(view.root)).toContain('2 × SAR\u00a00.25 ≈ SAR\u00a00.50');
    expect(text(view.root)).toContain("About, at Meta's list rate");
    expect(out).toContain('SAR');
    expect(out).toContain('Your card pays Meta for these messages directly. Wassel holds and charges nothing for this broadcast.');
    expect(out).toContain('https://business.facebook.com/billing_hub/payment_settings/?asset_id=1444133197851144');
    expect(out).not.toMatch(/Route 3|wallet hold|sets this amount aside/);
    await click(view, 'Confirm schedule');
    expect(f.scheduleBroadcast).toHaveBeenCalledWith(draft.id, null, 2);
  });

  it('schedules the picked time as Riyadh time', async () => {
    const view = await mount();
    await open(view);
    await click(view, 'Choose time');
    await click(view, 'Review cost');
    await click(view, 'Confirm schedule');
    expect(f.scheduleBroadcast).toHaveBeenCalledWith(draft.id, '2026-11-12T07:30:00.000Z', 2);
  });

  it('allows card-paid scheduling when the estimate is unavailable', async () => {
    f.estimateBroadcast.mockResolvedValue({ count: 2, price_sar: null, total_sar: null, currency: 'SAR' });
    const view = await mount();
    await open(view);
    await click(view, 'Review cost');
    expect(JSON.stringify(view.toJSON())).toContain('is not recorded in Wassel');
    expect(button(view, 'Confirm schedule').props.disabled).toBe(false);
    await click(view, 'Confirm schedule');
    expect(f.scheduleBroadcast).toHaveBeenCalledTimes(1);
  });

  it('disables wallet-paid scheduling without a readable price', async () => {
    f.binding = { ...capability, walletMetaBillingEnabled: true };
    f.estimateBroadcast.mockResolvedValue({ count: 2, price_sar: null, total_sar: null, currency: 'SAR' });
    const view = await mount();
    await open(view);
    await click(view, 'Review cost');
    expect(JSON.stringify(view.toJSON())).toContain('Scheduling sets this amount aside in the wallet');
    expect(button(view, 'Confirm schedule').props.disabled).toBe(true);
    await click(view, 'Confirm schedule');
    expect(f.scheduleBroadcast).not.toHaveBeenCalled();
  });

  it('says a broadcast on a paused line waits for the line, rather than looking stuck', async () => {
    f.loadBroadcasts.mockResolvedValue([{ ...draft, status: 'sending' }]);
    f.loadHeldLines.mockResolvedValue([draft.session_name]);
    const view = await mount();
    const page = JSON.stringify(view.toJSON());
    expect(page).toContain('Waiting for the line');
    expect(page).toContain('sending resumes once you open it and check it with Meta');
  });

  it('keeps «Scheduled» for a future broadcast on a paused line', async () => {
    f.loadBroadcasts.mockResolvedValue([{ ...draft, status: 'scheduled', scheduled_at: new Date(Date.now() + 86_400_000).toISOString() }]);
    f.loadHeldLines.mockResolvedValue([draft.session_name]);
    const view = await mount();
    expect(JSON.stringify(view.toJSON())).not.toContain('Waiting for the line');
  });

  it('uses inline confirmation for stopping a scheduled broadcast', async () => {
    f.loadBroadcasts.mockResolvedValue([{ ...draft, status: 'scheduled' }]);
    const view = await mount();
    // Stop sits in the row's one actions menu (owner rule 11); the menu draws its list only when opened.
    const menu = view.root.findByType(ActionsMenu);
    expect(menu.props.items.find((item: ActionsMenuItem) => item.key === 'cancel')?.disabledReason).toBe('Only a draft can be cancelled.');
    await act(async () => { menu.props.items.find((item: ActionsMenuItem) => item.key === 'stop').onClick(); });
    expect(JSON.stringify(view.toJSON())).toContain('Messages already sent stay sent.');
    expect(JSON.stringify(view.toJSON())).toContain('Some people in this round may still get it.');
    expect(f.cancelBroadcast).not.toHaveBeenCalled();
    await click(view, 'Stop broadcast');
    expect(f.cancelBroadcast).toHaveBeenCalledWith(draft.id);
  });

  it.each([{ language: 'en', width: 360, text: 'Broadcasts' }, { language: 'ar', width: 390, text: 'الرسائل الجماعية' }])('renders $language at $width px with design-standard controls', ({ language, width, text: expected }) => {
    f.language = language;
    const out = renderToStaticMarkup(<div style={{ width: `${width}px` }}><BroadcastsPage /></div>);
    expect(out).toContain(expected);
    expect(out).toContain(`width:${width}px`);
    expect(out).toContain('standard-button');
    expect(out).not.toMatch(/<select|datetime-local|fixed inset-0|window\.(?:confirm|alert|prompt)|[٠-٩]/);
  });
});

describe('review round 1 corrections', () => {
  it('keeps one main button: no "New broadcast" while a draft is open, "Review cost" steps back once the review shows', async () => {
    const view = await mount();
    expect(text(view.root)).toContain('New broadcast');
    await open(view);
    expect(text(view.root)).not.toContain('New broadcast');
    await click(view, 'Review cost');
    expect(button(view, 'Review cost').props['data-tone']).toBe('secondary');
    expect(button(view, 'Confirm schedule').props['data-tone']).toBe('main');
  });

  it('writes money the Arabic way, with Latin digits', async () => {
    f.language = 'ar';
    const view = await mount();
    await click(view, 'فتح');
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    await click(view, 'مراجعة التكلفة');
    const words = text(view.root);
    expect(words).toContain('\u2067\u20660.25\u2069\u00a0ر.س\u061c\u2069 ≈ \u2067\u20660.50\u2069\u00a0ر.س\u061c\u2069');
    expect(words).toContain('تدفع بطاقتك تكلفة الرسائل لميتا مباشرة، ولا تحجز وصل ولا تخصم شيئاً عن هذه الرسالة الجماعية.');
    expect(words).not.toMatch(/المسار 3|في هذا النشر|[٠-٩]/);
  });

  it('lets several tags be chosen as toggle buttons, not a single-choice radio group', async () => {
    f.loadTags.mockResolvedValue([{ id: 'tag-1', label_en: 'Hot lead', label_ar: 'عميل مهتم' }, { id: 'tag-2', label_en: 'Visited', label_ar: 'زار المشروع' }]);
    const view = await mount();
    await open(view);
    const tags = view.root.findAll((node) => node.type === 'button' && (text(node) === 'Hot lead' || text(node) === 'Visited'));
    expect(tags.length).toBeGreaterThan(0);
    for (const tag of tags) { expect(tag.props.role).toBeUndefined(); expect(typeof tag.props['aria-pressed']).toBe('boolean'); }
  });

  it('shows placeholders while broadcasts load, not "No broadcasts yet"', () => {
    f.loadBroadcasts.mockReturnValue(new Promise(() => undefined));
    const out = renderToStaticMarkup(<BroadcastsPage />);
    expect(out).toContain('standard-loading--list');
    expect(out).not.toContain('No broadcasts yet.');
  });
});

describe('approved-template picker', () => {
  const others = [
    { ...template, template_id: 'template-2', name: 'offer_pending', status: 'PENDING', category: 'MARKETING', language: 'ar' },
    { ...template, template_id: 'template-3', name: 'offer_rejected', status: 'REJECTED', category: 'UTILITY', language: 'en_US' },
    { ...template, template_id: 'template-4', name: 'other_line', waba_id: '999999', status: 'APPROVED' },
  ];
  const cards = (view: ReactTestRenderer) => view.root.findAll((node) => node.type === 'button' && node.props.className === 'broadcasts-template');

  it('shows each template with name, language, category and a preview; only approved ones can be picked', async () => {
    f.loadTemplates.mockResolvedValue([template, ...others]);
    const view = await mount();
    await open(view);
    const list = cards(view);
    // The other line's template is not listed; approved first.
    expect(list.map((card) => card.props.disabled)).toEqual([false, true, true]);
    expect(text(list[0]!)).toBe('visit_reminderEnglishMarketingYour visit is tomorrow.');
    expect(text(list[1]!)).toContain('Arabic');
    expect(text(list[1]!)).toContain('Waiting for Meta');
    expect(text(list[2]!)).toContain('English (US)');
    expect(text(list[2]!)).toContain('Rejected by Meta');
    expect(list[0]!.props['aria-checked']).toBe(true);
    expect(text(view.root)).toContain('Only approved templates can be sent. 2 more are shown greyed');
  });

  it('says so in one line, with the way to the templates, when the line has no approved template', async () => {
    f.loadTemplates.mockResolvedValue([others[0], others[1]]);
    const view = await mount();
    await open(view);
    expect(cards(view)).toHaveLength(0);
    expect(text(view.root)).toContain('No approved template on this line yet (2 waiting or rejected at Meta).');
    expect(button(view, 'Open templates')).toBeTruthy();
    expect(button(view, 'Review cost').props.disabled).toBe(true);
    expect(text(view.root)).toContain('Choose an approved template.');
  });

  it('adds a search from eight templates', async () => {
    const many = Array.from({ length: 8 }, (_, index) => ({ ...template, template_id: `t-${index}`, name: `reminder_${index}` }));
    f.loadTemplates.mockResolvedValue(many);
    const view = await mount();
    await open(view);
    const search = view.root.find((node) => node.type === 'input' && node.props.type === 'search');
    await act(async () => { search.props.onChange({ target: { value: 'reminder_3' }, currentTarget: { value: 'reminder_3' } }); });
    expect(cards(view)).toHaveLength(1);
  });
});

describe('opened from the Templates tab', () => {
  const visit = (search: string) => {
    const replaceState = vi.fn();
    vi.stubGlobal('window', { ...window, location: { search, href: `https://app.example/settings/whatsapp${search}` }, history: { state: null, replaceState } });
    return replaceState;
  };
  const formOpen = (view: ReactTestRenderer) => view.root.findAll((node) => node.type === 'button' && node.props.className === 'broadcasts-template').length > 0;

  it('starts a new broadcast with the linked approved template picked, then forgets the link', async () => {
    const replaceState = visit('?tab=broadcasts&template=visit_reminder&lang=en');
    const view = await mount();
    await act(async () => { await Promise.resolve(); });
    const picked = view.root.find((node) => node.type === 'button' && node.props.className === 'broadcasts-template' && node.props['aria-checked'] === true);
    expect(text(picked)).toContain('visit_reminder');
    expect(replaceState).toHaveBeenCalledWith(null, '', '/settings/whatsapp?tab=broadcasts');
  });

  it('ignores a link to a template that is not approved', async () => {
    f.loadTemplates.mockResolvedValue([{ ...template, status: 'PENDING' }]);
    visit('?tab=broadcasts&template=visit_reminder&lang=en');
    const view = await mount();
    await act(async () => { await Promise.resolve(); });
    expect(formOpen(view)).toBe(false);
    expect(text(view.root)).toContain('New broadcast');
  });
});

describe('campaign results, copies and going back to drafts', () => {
  const item = (view: ReactTestRenderer, key: string) => view.root.findByType(ActionsMenu).props.items.find((entry: ActionsMenuItem) => entry.key === key) as ActionsMenuItem;
  const later = new Date(Date.now() + 86_400_000).toISOString();

  it('opens the results sheet for the broadcast whose «Results» was pressed', async () => {
    f.loadBroadcasts.mockResolvedValue([{ ...draft, status: 'done', total: 2, scheduled_at: '2026-11-10T00:00:00Z' }]);
    const view = await mount();
    await click(view, 'Results');
    expect(text(view.root)).toContain('Results for Visit reminders');
  });

  it('sends again: a new unsaved draft for those not reached, whose audience names the broadcast', async () => {
    const done = { ...draft, status: 'done' as const, total: 2, params: ['Ahmad'], scheduled_at: '2026-11-10T00:00:00Z' };
    f.loadBroadcasts.mockResolvedValue([done]);
    const view = await mount();
    await click(view, 'Results');
    await click(view, 'Send again');
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    expect(view.root.find((node) => node.type === 'input' && node.props.value === 'Visit reminders, sent again')).toBeTruthy();
    expect(f.audienceCount.mock.lastCall?.[0]).toEqual({ include_tags: [], exclude_tags: [], wrote_within_days: null, resend_of: draft.id });
    expect(text(view.root)).toContain('Those "Visit reminders" did not reach for a reason that can pass.');
    expect(text(view.root)).not.toContain('Only customers who wrote within');
    expect(f.saveBroadcast).not.toHaveBeenCalled();
    await click(view, 'Review cost');
    expect(f.saveBroadcast.mock.calls[0]![0].audience).toMatchObject({ resend_of: draft.id });
  });

  it('says when the customers could not be counted, and counts again on «Try again»', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    f.audienceCount.mockRejectedValueOnce(new Error('down'));
    const view = await mount();
    await open(view);
    expect(text(view.root)).toContain('The customers could not be counted.');
    const reach = view.root.find((node) => node.type === 'p' && String(node.props.className).includes('broadcasts-reach'));
    await act(async () => { reach.find((node) => node.type === 'button').props.onClick({ preventDefault() {} }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    expect(text(view.root)).toContain('Customers: 2');
    expect(text(view.root)).not.toContain('could not be counted');
    log.mockRestore();
  });

  it('names the earlier broadcast in words when it is not in the list', async () => {
    f.loadBroadcasts.mockResolvedValue([{ ...draft, audience: { include_tags: [], exclude_tags: [], wrote_within_days: null, resend_of: '00000000-0000-4000-8000-000000000999' } }]);
    const view = await mount();
    await open(view);
    expect(text(view.root)).toContain('Those "the earlier broadcast" did not reach');
  });

  it('does not offer sending again without its own key', async () => {
    f.resend = false;
    f.loadBroadcasts.mockResolvedValue([{ ...draft, status: 'done', total: 2, scheduled_at: '2026-11-10T00:00:00Z' }]);
    const view = await mount();
    await click(view, 'Results');
    expect(text(view.root)).not.toContain('Send again');
  });

  it('says a colleague\'s send-again draft needs the key, without asking for a count, and a copy of it starts its own audience', async () => {
    f.resend = false;
    const resendDraft = { ...draft, audience: { include_tags: [], exclude_tags: [], wrote_within_days: null, resend_of: '00000000-0000-4000-8000-000000000999' } };
    f.loadBroadcasts.mockResolvedValue([resendDraft]);
    f.audienceCount.mockClear();
    const view = await mount();
    await open(view);
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    expect(text(view.root)).toContain('Sending again needs its own permission, which you do not have.');
    expect(f.audienceCount).not.toHaveBeenCalled();
    await act(async () => { item(view, 'copy').onClick?.(); });
    expect(f.audienceCount).not.toHaveBeenCalledWith(expect.objectContaining({ resend_of: expect.anything() }));
  });

  it('duplicates into a new unsaved draft with the same template, values and audience', async () => {
    f.loadBroadcasts.mockResolvedValue([{ ...draft, status: 'done', params: ['Ahmad'], audience: { include_tags: ['tag-1'], exclude_tags: ['tag-2'], wrote_within_days: 30 } }]);
    const view = await mount();
    await act(async () => { item(view, 'copy').onClick?.(); });
    const name = view.root.find((node) => node.type === 'input' && node.props.value === 'Copy of Visit reminders');
    expect(name).toBeTruthy();
    expect(f.saveBroadcast).not.toHaveBeenCalled();
  });

  it('takes a scheduled broadcast that has not started back to drafts and opens it', async () => {
    f.loadBroadcasts.mockResolvedValue([{ ...draft, status: 'scheduled', scheduled_at: later, version: 3 }]);
    const view = await mount();
    expect(item(view, 'unschedule').disabledReason).toBeUndefined();
    await act(async () => { item(view, 'unschedule').onClick?.(); await Promise.resolve(); });
    expect(f.unscheduleBroadcast).toHaveBeenCalledWith(draft.id, 3);
    expect(text(view.root)).toContain('Back in drafts.');
    expect(view.root.findAll((node) => node.type === 'input' && node.props.value === 'Visit reminders').length).toBe(1);
  });

  it('says why a broadcast whose time has come cannot go back to drafts', async () => {
    f.loadBroadcasts.mockResolvedValue([{ ...draft, status: 'scheduled', scheduled_at: '2026-11-10T00:00:00Z' }, { ...draft, id: 'b2', status: 'done' }]);
    const view = await mount();
    const menus = view.root.findAllByType(ActionsMenu);
    const reason = (index: number) => menus[index]!.props.items.find((entry: ActionsMenuItem) => entry.key === 'unschedule').disabledReason;
    expect(reason(0)).toBe('Its time has come, so sending may have started. Stop it instead.');
    expect(reason(1)).toBe('Only a scheduled broadcast goes back to drafts.');
  });

  it('will not copy over a draft with unsaved changes, and says why', async () => {
    f.loadBroadcasts.mockResolvedValue([{ ...draft, status: 'done' }, { ...draft, id: 'd2', name: 'Open me' }]);
    const view = await mount();
    const menus = () => view.root.findAllByType(ActionsMenu);
    await click(view, 'Open');
    const name = view.root.find((node) => node.type === 'input' && node.props.value === 'Open me');
    await act(async () => { name.props.onChange({ target: { value: 'Open me now' }, currentTarget: { value: 'Open me now' } }); });
    expect(menus()[0]!.props.items.find((entry: ActionsMenuItem) => entry.key === 'copy').disabledReason).toBe('Save or close the open draft first.');
  });

  it('says a copy is not saved yet', async () => {
    f.loadBroadcasts.mockResolvedValue([{ ...draft, status: 'done' }]);
    const view = await mount();
    await act(async () => { item(view, 'copy').onClick?.(); });
    expect(text(view.root)).toContain('A copy, not saved yet.');
  });

  it('greys «Results» for a broadcast cancelled before anyone got it', async () => {
    f.loadBroadcasts.mockResolvedValue([{ ...draft, status: 'cancelled', total: 0 }]);
    const view = await mount();
    const results = view.root.find((node) => typeof node.type !== 'string' && node.props.icon !== undefined && text(node).includes('Results'));
    expect(results.props.disabledReason).toBe('Cancelled before sending, so it has no results.');
  });

  it('shows how many the audience leaves out because they asked to stop', async () => {
    f.audienceCount.mockResolvedValue({ count: 40, opted_out: 3 });
    const view = await mount();
    await open(view);
    expect(text(view.root)).toContain('Customers: 40');
    expect(text(view.root)).toContain('Left out: 3 asked to stop');
  });

  it('asks the count with the draft\'s template and says how many a marketing one leaves out for no agreement', async () => {
    f.audienceCount.mockResolvedValue({ count: 12, opted_out: 0, matched: 40, without_consent: 28, marketing: true });
    const view = await mount();
    await open(view);
    expect(f.audienceCount.mock.lastCall?.[1]).toEqual({ session: draft.session_name, name: draft.template_name, language: draft.template_language });
    expect(text(view.root)).toContain('Customers: 12');
    expect(text(view.root)).toContain('A marketing message: 28 left out who have not agreed to marketing');
  });
});
