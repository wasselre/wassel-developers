import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GoogleRequestError, type GoogleCampaign, type GoogleCampaignEditView } from '@/lib/googleAds/client';

const flags = vi.hoisted(() => ({ ar: false }));
vi.mock('../StudioWorkspace', () => ({
  useStudio: () => ({ ar: flags.ar, text: (arabic: string, english: string) => flags.ar ? arabic : english }),
  ErrorNotice: ({ error }: { error: string | null }) => error ? <div role="alert">{error}</div> : null,
}));
vi.mock('../StudioForms', () => ({
  Modal: ({ title, children, footer }: { title: string; children: ReactNode; footer?: ReactNode }) => <section role="dialog" aria-label={title}><h3>{title}</h3>{children}{footer}</section>,
  Field: ({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: ReactNode }) => <label>{label}{children}<small>{hint}</small>{error && <small role="alert">{error}</small>}</label>,
}));
vi.mock('@/components/ui/standard/ChoiceButtons', () => ({
  ChoiceButtons: ({ label, options, value, onChange }: { label: string; options: { value: string; label: string }[]; value: string; onChange: (value: string) => void }) => <div role="radiogroup" aria-label={label}>{options.map(option => <button type="button" role="radio" aria-checked={value === option.value} key={option.value} onClick={() => onChange(option.value)}>{option.label}</button>)}</div>,
}));
vi.mock('@/components/ui/standard/Tabs', () => ({
  Tabs: ({ items, selectedKey, onChange }: { items: { key: string; label: string; content: ReactNode }[]; selectedKey: string; onChange: (key: string) => void }) => <div>
    {items.map(item => <button type="button" role="tab" aria-selected={item.key === selectedKey} key={item.key} onClick={() => onChange(item.key)}>{item.label}</button>)}
    <div role="tabpanel">{items.find(item => item.key === selectedKey)?.content}</div>
  </div>,
}));
vi.mock('@/components/ui/standard/ConfirmAction', () => ({
  ConfirmAction: ({ open, title, consequence, actionLabel, onConfirm, onClose }: { open: boolean; title: string; consequence: string; actionLabel: string; onConfirm: () => Promise<void>; onClose: () => void }) => open
    ? <div role="alertdialog" aria-label={title}><p>{consequence}</p><button type="button" onClick={async () => { await onConfirm(); onClose(); }}>{actionLabel}</button></div> : null,
}));

import { GoogleCampaignEdit } from './GoogleCampaignEdit';

const campaign = (hold: GoogleCampaign['hold'] = null): GoogleCampaign => ({
  external_id: '42', campaign_id: '00000000-0000-4000-8000-000000000001', name: 'Synthetic search', status: 'PAUSED', lifetime_budget: 100,
  ends_at: '2099-01-01T20:59:59.000Z', hold, google_cost: 0, impressions: 0, clicks: 0,
});
const editView = (overrides: Partial<GoogleCampaignEditView> = {}): GoogleCampaignEditView => ({
  external_id: '42', customer_id: '3000223874', status: 'PAUSED', ends_at: '2099-01-01T20:59:59.000Z', lifetime_budget: 100,
  budget: { budget_id: '77', amount_sar: 100 }, ad_group_id: '9',
  keywords: [
    { criterion_id: '1001', text: 'synthetic villas', match_type: 'EXACT', status: 'ENABLED', approval_status: 'APPROVED' },
    { criterion_id: '1002', text: 'synthetic homes', match_type: 'PHRASE', status: 'PAUSED', approval_status: 'APPROVED' },
  ],
  ad: { ad_id: '555', headlines: ['Synthetic one', 'Synthetic two', 'Synthetic three'], descriptions: ['First description', 'Second description'], final_url: 'https://example.com/property', review_status: 'REVIEWED', approval_status: 'APPROVED' },
  changes: [{ id: 'c1', action: 'budget', status: 'confirmed', reason: null, created_at: '2026-12-06T09:30:00Z', finished_at: '2026-12-06T09:30:02Z', before: { amount_sar: 80 }, requested: { lifetime_budget: 100 } }],
  ...overrides,
});
function fixture(view = editView()) {
  return {
    editView: vi.fn(async () => view), changeBudget: vi.fn(async () => ({ state: 'confirmed' as const })),
    addKeywords: vi.fn(async () => ({ state: 'confirmed' as const })), keywordStatus: vi.fn(async () => ({ state: 'confirmed' as const })),
    removeKeyword: vi.fn(async () => ({ state: 'confirmed' as const })), editAd: vi.fn(async () => ({ state: 'confirmed' as const })),
  };
}
type Node = { children: Array<Node | string> | null };
const textOf = (node: Node | string | null): string => node === null ? '' : typeof node === 'string' ? node : (node.children ?? []).map(textOf).join('');
const all = (renderer: ReactTestRenderer) => textOf(renderer.toJSON() as unknown as Node).replace(/\s/g, ' ');
const buttons = (renderer: ReactTestRenderer, label: string) => renderer.root.findAll(node => node.type === 'button' && textOf(node as unknown as Node) === label);
const input = (renderer: ReactTestRenderer, label: string) => renderer.root.find(node => (node.type === 'input' || node.type === 'textarea') && node.props['aria-label'] === label);
async function click(node: ReactTestInstance) { await act(async () => { await node.props.onClick?.(); }); }
async function type(node: ReactTestInstance, value: string) { await act(async () => { node.props.onChange({ target: { value } }); }); }
async function submit(renderer: ReactTestRenderer) { await act(async () => { renderer.root.findByType('form').props.onSubmit({ preventDefault() {} }); }); }
async function render(api: ReturnType<typeof fixture>, options: { canBudget?: boolean; canPush?: boolean; row?: GoogleCampaign; onChanged?: () => Promise<void> } = {}) {
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(<GoogleCampaignEdit api={api} campaign={options.row ?? campaign()} canBudget={options.canBudget ?? true} canPush={options.canPush ?? true}
      onClose={() => {}} onChanged={options.onChanged ?? (async () => {})} />);
  });
  return renderer;
}

beforeEach(() => { flags.ar = false; });

describe('Google campaign edit dialog', () => {
  it('reads the campaign from Google and shows its budget and recent changes', async () => {
    const api = fixture();
    const renderer = await render(api);
    expect(api.editView).toHaveBeenCalledWith('42');
    expect(all(renderer)).toContain('Lifetime budget at Google: SAR 100.00');
    expect(all(renderer)).toContain('Changing it doesn’t turn the campaign on or off.');
    expect(all(renderer)).toContain('Budget: SAR 80.00 → SAR 100.00');
    expect(all(renderer)).toContain('Confirmed by Google');
    // Riyadh time (UTC+3) for a 09:30 UTC change.
    expect(all(renderer)).toContain('12:30 pm');
  });

  it('changes the budget after checking it like create, then reads Google again', async () => {
    const api = fixture();
    const onChanged = vi.fn(async () => {});
    const renderer = await render(api, { onChanged });
    const amount = input(renderer, 'New lifetime budget (SAR)');
    await type(amount, '150.555');
    await submit(renderer);
    expect(all(renderer)).toContain('Enter a positive budget with at most two decimal places.');
    expect(api.changeBudget).not.toHaveBeenCalled();
    await type(amount, '150.5');
    await submit(renderer);
    expect(api.changeBudget).toHaveBeenCalledWith('42', 150.5);
    expect(api.editView).toHaveBeenCalledTimes(2);
    expect(onChanged).toHaveBeenCalledOnce();
    expect(all(renderer)).toContain('Google confirmed the new budget.');
  });

  it('keeps the budget read-only without campaigns.budget or while a wallet hold is open', async () => {
    const noPermission = await render(fixture(), { canBudget: false });
    expect(noPermission.root.findAll(node => node.type === 'input')).toHaveLength(0);
    // Without the budget permission the dialog opens on keywords; the budget tab still reads.
    await click(buttons(noPermission, 'Budget')[0]!);
    expect(all(noPermission)).toContain('You don’t have permission to change budgets.');
    const held = await render(fixture(), { row: campaign({ amount_held: 130, amount_settled: 0, status: 'open' }) });
    expect(all(held)).toContain('the budget can’t change while that hold is open');
    expect(held.root.findAll(node => node.type === 'input')).toHaveLength(0);
  });

  it('shows Google’s own reason when it refuses a change', async () => {
    const api = fixture();
    api.changeBudget.mockRejectedValueOnce(new GoogleRequestError(502, 'edit_refused', undefined, { google_reason: 'TOTAL_BUDGET_AMOUNT_TOO_SMALL: too small' }));
    const renderer = await render(api);
    await type(input(renderer, 'New lifetime budget (SAR)'), '1');
    await submit(renderer);
    expect(all(renderer)).toContain('Google refused this change, and nothing changed. Google’s reason: TOTAL_BUDGET_AMOUNT_TOO_SMALL: too small');
  });

  it('pauses, turns on, removes and adds keywords with create’s match types', async () => {
    const api = fixture();
    const renderer = await render(api);
    await click(buttons(renderer, 'Keywords')[0]!);
    expect(all(renderer)).toContain('2 of 20 keywords.');
    await click(buttons(renderer, 'Pause')[0]!);
    expect(api.keywordStatus).toHaveBeenCalledWith('42', '1001', 'PAUSED');
    await click(buttons(renderer, 'Turn on')[0]!);
    expect(api.keywordStatus).toHaveBeenLastCalledWith('42', '1002', 'ENABLED');
    await click(buttons(renderer, 'Remove')[0]!);
    expect(all(renderer)).toContain('“synthetic villas” will be removed from the campaign at Google for good.');
    await click(buttons(renderer, 'Remove keyword')[0]!);
    expect(api.removeKeyword).toHaveBeenCalledWith('42', '1001');
    const words = input(renderer, 'New keywords, one per line');
    await type(words, 'Synthetic  Villas');
    await submit(renderer);
    expect(all(renderer)).toContain('already in the campaign with the same match type');
    await click(buttons(renderer, 'Broad')[0]!);
    await type(words, 'synthetic flats\nsynthetic villas');
    await submit(renderer);
    expect(api.addKeywords).toHaveBeenCalledWith('42', [{ text: 'synthetic flats', match_type: 'BROAD' }, { text: 'synthetic villas', match_type: 'BROAD' }]);
  });

  it('never offers to remove the last keyword', async () => {
    const renderer = await render(fixture(editView({ keywords: [{ criterion_id: '1001', text: 'synthetic villas', match_type: 'EXACT', status: 'ENABLED', approval_status: null }] })));
    await click(buttons(renderer, 'Keywords')[0]!);
    expect(buttons(renderer, 'Remove')[0]!.props.disabled).toBe(true);
  });

  it('edits the ad text within Google’s limits and says Google reviews it again', async () => {
    const api = fixture();
    const renderer = await render(api);
    await click(buttons(renderer, 'Ad')[0]!);
    expect(all(renderer)).toContain('Google reviews an edited ad again before it can show.');
    expect(all(renderer)).toContain('Approved by Google');
    const headlines = input(renderer, 'Headlines, one per line');
    expect(headlines.props.value).toBe('Synthetic one\nSynthetic two\nSynthetic three');
    await type(headlines, 'Only one\nOnly two');
    await submit(renderer);
    expect(all(renderer)).toContain('Enter 3–15 distinct headlines');
    expect(api.editAd).not.toHaveBeenCalled();
    await type(headlines, 'New one\nNew two\nNew three\nNew four');
    await submit(renderer);
    expect(api.editAd).toHaveBeenCalledWith('42', '555', { headlines: ['New one', 'New two', 'New three', 'New four'], descriptions: ['First description', 'Second description'] });
    expect(all(renderer)).toContain('Google reviews the ad before it can show.');
  });

  it('shows the dialog in Arabic, and offers a retry when Google can’t be read', async () => {
    flags.ar = true;
    const api = fixture();
    api.editView.mockRejectedValueOnce(new GoogleRequestError(503, 'google_unavailable'));
    const renderer = await render(api);
    expect(all(renderer)).toContain('تعديل حملة Google');
    expect(all(renderer)).toContain('تعذر الوصول إلى Google الآن');
    await click(buttons(renderer, 'إعادة المحاولة')[0]!);
    expect(api.editView).toHaveBeenCalledTimes(2);
    expect(all(renderer)).toContain('الميزانية الكاملة في Google');
    await click(buttons(renderer, 'الإعلان')[0]!);
    expect(all(renderer)).toContain('تراجع Google الإعلان المعدَّل من جديد قبل أن يظهر');
  });

  it('read-only people see keywords and ad text without edit controls', async () => {
    const api = fixture();
    const renderer = await render(api, { canBudget: false, canPush: false });
    expect(buttons(renderer, 'Pause')).toHaveLength(0);
    expect(all(renderer)).toContain('You don’t have permission to edit keywords.');
    await click(buttons(renderer, 'Ad')[0]!);
    expect(all(renderer)).toContain('Synthetic one');
    expect(renderer.root.findAll(node => node.type === 'textarea')).toHaveLength(0);
  });

  it('keeps Google’s confirmation in the language shown after a switch', async () => {
    const api = fixture();
    const renderer = await render(api);
    await type(input(renderer, 'New lifetime budget (SAR)'), '150');
    await submit(renderer);
    expect(all(renderer)).toContain('Google confirmed the new budget.');
    flags.ar = true;
    await act(async () => {
      renderer.update(<GoogleCampaignEdit api={api} campaign={campaign()} canBudget canPush onClose={() => {}} onChanged={async () => {}} />);
    });
    expect(all(renderer)).toContain('أكدت Google الميزانية الجديدة.');
    expect(all(renderer)).not.toContain('Google confirmed the new budget.');
  });

  it('names the field Wassel refused, in the language shown', async () => {
    const api = fixture();
    api.changeBudget.mockRejectedValueOnce(new GoogleRequestError(400, 'invalid_request', undefined, { code: 'invalid_request', field: 'lifetime_budget' }));
    const renderer = await render(api);
    await type(input(renderer, 'New lifetime budget (SAR)'), '150');
    await submit(renderer);
    expect(all(renderer)).toContain('Wassel didn’t accept this field: Lifetime budget (SAR). Check it and try again. Nothing was sent to Google.');
    flags.ar = true;
    await act(async () => {
      renderer.update(<GoogleCampaignEdit api={api} campaign={campaign()} canBudget canPush onClose={() => {}} onChanged={async () => {}} />);
    });
    expect(all(renderer)).toContain('لم تقبل وصل هذا الحقل: الميزانية الكاملة (ر.س). راجعه ثم أعد المحاولة. لم يُرسل شيء إلى Google.');
  });
});
