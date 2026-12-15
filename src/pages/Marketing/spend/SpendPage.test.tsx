import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase', () => ({ supabase: { rpc: vi.fn() } }));
vi.mock('@/stores/appStore', () => ({ useAppStore: <T,>(select: (state: { language: string }) => T) => select({ language: 'ar' }) }));
vi.mock('./GoogleTransparency', () => ({ default: () => null }));
vi.mock('./BudgetSection', () => ({ BudgetSection: () => <aside>BUDGET-SECTION</aside> }));
vi.mock('./MetaAccountOverview', () => ({ default: () => null }));
vi.mock('./ClientOwnedSpend', () => ({ default: () => null }));
// No browser here: the shared pop-ups and pickers ask for the screen's width.
const screen = vi.hoisted(() => ({ narrow: false }));
vi.mock('@/components/ui/standard/responsive', () => ({ useNarrowScreen: () => screen.narrow }));
vi.mock('@/components/ui/standard/DatePicker', () => ({
  DatePicker: ({ value, onChange }: { value: string; onChange: (next: string) => void }) => <input data-picker aria-label="date" value={value} onChange={event => onChange(event.target.value)} />,
}));
import SpendPage, { daysRange, Money, readSpendStatement, spendMoney, validRange } from './SpendPage';
import { HelpButton } from '@/components/ui/standard/HelpButton';
import { KeyFigure } from '@/components/ui/standard/KeyFigure';
import { supabase } from '@/lib/supabase';

const nodeText = (value: unknown): string => typeof value === 'string' || typeof value === 'number' ? String(value)
  : Array.isArray(value) ? value.map(nodeText).join('')
  : value && typeof value === 'object' && 'props' in value ? nodeText((value as { props: { children?: unknown } }).props.children) : '';

describe('ad spend statement', () => {
  it('writes money with Latin digits and no VAT', () => {
    expect(spendMoney(1234.5, true)).toBe('\u2067\u20661,234.50\u2069\u00a0ر.س\u061c\u2069');
    expect(spendMoney(1234.5, false)).toBe('SAR\u00a01,234.50');
    expect(spendMoney(1234.5, true)).not.toMatch(/[٠-٩]/);
  });

  it('isolates only the figure, so the unit follows the Arabic sentence', () => {
    const html = renderToStaticMarkup(<Money value={1234.5} ar />);
    expect(html).toBe('<bdi>\u2067\u20661,234.50\u2069\u00a0ر.س\u061c\u2069</bdi>');
    expect(html).not.toContain('dir="ltr"');
  });

  it('reads the permission-enforced statement RPC directly with an inclusive range', async () => {
    if (!supabase) throw new Error('The test Supabase client must exist.');
    vi.mocked(supabase.rpc).mockResolvedValue({ data: [], error: null } as never);
    await expect(readSpendStatement('2026-11-01', '2026-11-30')).resolves.toEqual([]);
    expect(supabase.rpc).toHaveBeenCalledWith('app_ad_spend_statement', { p_from: '2026-11-01', p_to: '2026-11-30' });
  });

  it('builds inclusive quick ranges and refuses a reversed one', () => {
    const now = Date.parse('2026-11-12T09:00:00Z');
    expect(daysRange(7, now)).toEqual({ from: '2026-11-06', to: '2026-11-12' });
    expect(validRange({ from: '2026-11-12', to: '2026-11-01' })).toBe(false);
    expect(validRange({ from: '2026-11-01', to: '2026-11-01' })).toBe(true);
  });

  it('loads a quick range the moment it is chosen and marks it pressed', async () => {
    if (!supabase) throw new Error('The test Supabase client must exist.');
    const rpc = vi.mocked(supabase.rpc);
    rpc.mockReset();
    rpc.mockResolvedValue({ data: [{ campaign_ref: 'C-1', platform: 'tiktok', external_campaign_id: null, platform_spend: 10, fee: 3, total: 13, impressions: 100, clicks: 5 }], error: null } as never);
    let renderer!: ReactTestRenderer;
    await act(async () => { renderer = create(<MemoryRouter><SpendPage readFee={async () => 0} /></MemoryRouter>); });
    expect(rpc).toHaveBeenCalledTimes(1);
    const chip = (days: number) => renderer.root.findAllByType('button').find(node => nodeText(node.props.children).includes(days === 7 ? 'آخر 7 أيام' : `آخر ${days} يوماً`))!;
    expect(chip(30).props['aria-checked']).toBe(true);
    expect(chip(7).props['aria-checked']).toBe(false);
    await act(async () => { chip(7).props.onClick(); });
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc).toHaveBeenLastCalledWith('app_ad_spend_statement', { p_from: daysRange(7).from, p_to: daysRange(7).to });
    expect(chip(7).props['aria-checked']).toBe(true);
    const showing = () => renderer.root.find(node => node.type === 'p' && node.props['aria-live'] === 'polite');
    expect(nodeText(showing().props.children)).toContain('الأرقام المعروضة:');
    expect(showing().props.className).toBe('standard-visually-hidden');
    const json = JSON.stringify(renderer.toJSON());
    expect(json).toContain('تيك توك');
    expect(json).not.toContain('"tiktok"');
    expect(json).not.toContain('right-0');
    expect(renderer.root.findAllByType('button').filter(node => String(node.props.className ?? '').includes('primary'))).toHaveLength(0);
    // A reversed pick waits with its message instead of loading.
    const [from] = renderer.root.findAll(node => node.type === 'input' && node.props['data-picker']);
    await act(async () => { from!.props.onChange({ target: { value: '2099-01-01' } }); });
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(renderer.toJSON())).toContain('اختر تاريخ بداية لا يتجاوز تاريخ النهاية.');
    // The numbers still stand for the seven days loaded, so the page now says which; before, the boxes said it.
    expect(showing().props.className).toBe('spend-range__shown');
    await act(async () => { renderer.unmount(); });
  });

  it('folds the filter by its title, which then says the chosen days; folding loads nothing and changes no date', async () => {
    if (!supabase) throw new Error('The test Supabase client must exist.');
    const rpc = vi.mocked(supabase.rpc);
    rpc.mockReset();
    rpc.mockResolvedValue({ data: [], error: null } as never);
    const mount = async (narrow: boolean) => {
      screen.narrow = narrow;
      let renderer!: ReactTestRenderer;
      await act(async () => { renderer = create(<MemoryRouter><SpendPage readFee={async () => 0} /></MemoryRouter>); });
      const fold = () => renderer.root.findByType('details');
      const toggle = (open: boolean) => act(async () => { fold().props.onToggle({ currentTarget: { open } }); });
      const row = () => renderToStaticMarkup(<>{renderer.root.findByType('summary').props.children}</>).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
      return { renderer, fold, toggle, row };
    };
    const dayWords = (value: string) => new Intl.DateTimeFormat('ar-SA-u-nu-latn-ca-gregory', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${value}T12:00:00Z`));
    const month = daysRange(30);

    const wide = await mount(false);
    expect(wide.fold().props.open).toBe(true);
    expect(wide.row()).toBe('تصفية');
    await wide.toggle(false);
    expect(wide.fold().props.open).toBe(false);
    expect(wide.row()).toContain('تصفيةآخر 30 يوماً · ');
    if (month.from.slice(0, 4) === month.to.slice(0, 4)) expect(wide.row()).toContain(`${dayWords(month.from)} إلى ${dayWords(month.to)}`);
    expect(wide.row()).not.toMatch(/[٠-٩]/);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(wide.renderer.root.findAll(node => node.type === 'input' && node.props['data-picker']).map(node => node.props.value)).toEqual([month.from, month.to]);
    // Days picked by hand: the folded row follows them and names no quick range.
    await act(async () => { wide.renderer.root.findAll(node => node.type === 'input' && node.props['data-picker'])[1]!.props.onChange({ target: { value: month.from } }); });
    expect(wide.fold().props.open).toBe(false);
    expect(wide.row()).not.toContain('آخر');
    expect(wide.row()).toContain(`${dayWords(month.from).split(' ')[0]} `);
    expect(wide.row().startsWith('تصفية')).toBe(true);
    await act(async () => { wide.renderer.unmount(); });

    // A phone starts folded. Days that can't be used open the filter, and a press on its title doesn't hide their message.
    const phone = await mount(true);
    expect(phone.fold().props.open).toBe(false);
    await act(async () => { phone.renderer.root.findAll(node => node.type === 'input' && node.props['data-picker'])[0]!.props.onChange({ target: { value: '2099-01-01' } }); });
    expect(phone.fold().props.open).toBe(true);
    expect(phone.row()).toBe('تصفية');
    const preventDefault = vi.fn();
    phone.renderer.root.findByType('summary').props.onClick({ preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(1);
    await act(async () => { phone.renderer.unmount(); });
    screen.narrow = false;
  });

  it('keeps the spend first: the budget comes after the page’s own figures and statement (P13.S3.1)', async () => {
    if (!supabase) throw new Error('The test Supabase client must exist.');
    const rpc = vi.mocked(supabase.rpc);
    rpc.mockReset();
    rpc.mockResolvedValue({ data: [{ campaign_ref: 'C-ORDER', platform: 'tiktok', external_campaign_id: null, platform_spend: 10, fee: 0, total: 10, impressions: 100, clicks: 5 }], error: null } as never);
    let renderer!: ReactTestRenderer;
    await act(async () => { renderer = create(<MemoryRouter><SpendPage readFee={async () => 0} /></MemoryRouter>); });
    const json = JSON.stringify(renderer.toJSON());
    const figures = json.indexOf('إجمالي الإنفاق'), statement = json.indexOf('C-ORDER'), budget = json.indexOf('BUDGET-SECTION');
    expect(figures).toBeGreaterThan(-1);
    expect(statement).toBeGreaterThan(figures);
    expect(budget).toBeGreaterThan(statement);
    await act(async () => { renderer.unmount(); });
  });

  it('says so on one card when the period has no spend, and tells a person with no permission whom to ask', async () => {
    if (!supabase) throw new Error('The test Supabase client must exist.');
    const rpc = vi.mocked(supabase.rpc);
    const json = async () => {
      let renderer!: ReactTestRenderer;
      await act(async () => { renderer = create(<MemoryRouter><SpendPage readFee={async () => 0} /></MemoryRouter>); });
      const out = JSON.stringify(renderer.toJSON());
      await act(async () => { renderer.unmount(); });
      return out;
    };
    rpc.mockResolvedValue({ data: [], error: null } as never);
    expect(await json()).toContain('لا يوجد إنفاق مسجل في هذه الفترة');
    rpc.mockResolvedValue({ data: null, error: { code: '42501' } } as never);
    expect(await json()).toContain('لا تملك صلاحية عرض الإنفاق. اطلبها من مسؤول مساحة التسويق.');
  });

  describe('Wassel’s fee follows the fee setting (owner, 16 Nov: no fee for now)', () => {
    const row = (fee: number, spend = 100) => ({ campaign_ref: `C-${spend}-${fee}`, platform: 'google_ads', external_campaign_id: null, platform_spend: spend, fee, total: spend + fee, impressions: 100, clicks: 5 });
    async function mount(readFee: () => Promise<number | null>, rows: ReturnType<typeof row>[]) {
      if (!supabase) throw new Error('The test Supabase client must exist.');
      const rpc = vi.mocked(supabase.rpc);
      rpc.mockReset();
      rpc.mockResolvedValue({ data: rows, error: null } as never);
      let renderer!: ReactTestRenderer;
      await act(async () => { renderer = create(<MemoryRouter><SpendPage readFee={readFee} /></MemoryRouter>); });
      const read = () => ({
        json: JSON.stringify(renderer.toJSON()),
        headers: renderer.root.findAllByType('th').filter(node => node.props.scope === 'col').map(node => nodeText(node.props.children)),
        // The summary boxes (KeyFigure), then the phone cards' labels.
        tiles: [...renderer.root.findAllByType(KeyFigure).map(node => node.props.label as string), ...renderer.root.findAllByType('dt').map(node => nodeText(node.props.children))],
        boxes: renderer.root.findAllByType(KeyFigure).map(node => [node.props.label, renderToStaticMarkup(<>{node.props.value}</>).replace(/<[^>]+>/g, ''), nodeText((node.props.hint as { props?: unknown } | undefined) ?? '')]),
        help: renderer.root.findAllByType(HelpButton).map(node => nodeText(node.props.children)).join(' '),
        title: nodeText(renderer.root.findByType('h1').props.children),
        bdis: renderer.root.findAllByType('bdi').map(node => nodeText(node.props.children)),
      });
      return { renderer, read };
    }
    async function render(fee: number | null, rows: ReturnType<typeof row>[]) {
      const { renderer, read } = await mount(async () => fee, rows);
      const view = read();
      await act(async () => { renderer.unmount(); });
      return view;
    }

    it('with the fee off shows one total-spend figure: no fee, no separate total, a title without fees', async () => {
      const { json, headers, tiles, boxes, help, title } = await render(0, [row(0)]);
      expect(title).toBe('إنفاق الإعلانات');
      expect(headers).toEqual(['الحملة', 'إجمالي الإنفاق', 'النقرات', 'مرات الظهور']);
      // One summary tile; the phone card has one money line too (its dt list: total spend, clicks, impressions).
      expect(tiles.filter(label => label === 'إجمالي الإنفاق')).toHaveLength(2);
      expect(tiles).not.toContain('الإجمالي');
      expect(tiles).not.toContain('إنفاق المنصة');
      // The explanation, with the tax sentence, sits behind the ⓘ beside the title.
      expect(help).toContain('ما صرفته المنصات على حملاتك.');
      expect(help).toContain('لا تُضاف ضريبة هنا؛ تُحصّل عند شحن المحفظة.');
      expect(help).not.toContain('رسوم');
      expect(boxes).toEqual([['إجمالي الإنفاق', '\u2067\u2066100.00\u2069\u00a0ر.س\u061c\u2069', ''], ['النقرات', '5', ''], ['مرات الظهور', '100', '']]);
      expect(json).not.toContain('رسوم');
      expect(json).not.toContain('30%');
    });

    it('with an unreadable fee setting and no charged rows shows no fee', async () => {
      const { json, title } = await render(null, [row(0)]);
      expect(title).toBe('إنفاق الإعلانات');
      expect(json).not.toContain('رسوم');
    });

    it('with the fee on names the real percentage, isolated so it reads correctly in Arabic', async () => {
      const { headers, title, json, bdis, tiles, boxes } = await render(12.5, [row(12.5)]);
      expect(title).toBe('إنفاق الإعلانات ورسوم وصل');
      expect(headers).toEqual(['الحملة', 'إنفاق المنصة', 'رسوم خدمة الإعلانات من وصل (12.5%)', 'الإجمالي', 'النقرات', 'مرات الظهور']);
      expect(tiles).toContain('رسوم خدمة الإعلانات من وصل (12.5%)');
      expect(boxes.slice(0, 3)).toEqual([['إنفاق المنصة', '\u2067\u2066100.00\u2069\u00a0ر.س\u061c\u2069', ''], ['رسوم خدمة الإعلانات من وصل', '\u2067\u206612.50\u2069\u00a0ر.س\u061c\u2069', '12.5%'], ['الإجمالي', '\u2067\u2066112.50\u2069\u00a0ر.س\u061c\u2069', '']]);
      expect(boxes[3]!.slice(0, 2)).toEqual(['النقرات', '5']);
      // Header, tile and phone line each carry the percentage in its own <bdi>.
      expect(bdis.filter(text => text === '12.5%')).toHaveLength(3);
      expect(json).not.toContain('30%');
      expect(json).not.toMatch(/[٠-٩]/);
    });

    it('keeps a historic charged fee visible even while the fee is off, without claiming a rate', async () => {
      const { headers, title, json } = await render(0, [row(30), row(0, 50)]);
      expect(title).toBe('إنفاق الإعلانات ورسوم وصل');
      expect(headers).toContain('رسوم خدمة الإعلانات من وصل');
      expect(headers.some(label => label.includes('%'))).toBe(false);
      expect(json).toContain('30.00');
    });

    it('does not name a rate over rows charged at another one, or over spend that carried none', async () => {
      expect((await render(10, [row(30)])).headers.some(label => label.includes('%'))).toBe(false);
      expect((await render(30, [row(30), row(0, 50)])).headers.some(label => label.includes('%'))).toBe(false);
    });

    it('shows the statement without waiting for the fee, and reads an unread fee again on the next load', async () => {
      let answer!: (value: number | null) => void;
      const readFee = vi.fn(() => new Promise<number | null>(resolve => { answer = resolve; }));
      const { renderer, read } = await mount(readFee, [row(0)]);
      expect(read().json).toContain('C-100-0');
      expect(read().title).toBe('إنفاق الإعلانات');
      await act(async () => { answer(null); });
      const chip = renderer.root.findAllByType('button').find(node => nodeText(node.props.children).includes('آخر 7 أيام'))!;
      await act(async () => { chip.props.onClick(); });
      expect(readFee).toHaveBeenCalledTimes(2);
      await act(async () => { answer(15); });
      // The fee is now on, so its column appears (unnamed: this row's spend carried no fee).
      expect(read().headers).toContain('رسوم خدمة الإعلانات من وصل');
      // A fee that was read is not read again.
      await act(async () => { chip.props.onClick(); });
      expect(readFee).toHaveBeenCalledTimes(2);
      await act(async () => { renderer.unmount(); });
    });
  });
});
