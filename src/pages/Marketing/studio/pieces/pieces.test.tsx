import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { standardTokens } from '@/components/ui/standard/tokens';
import { contrastRatio } from '@/lib/studioDesigner/core/formats';
import { CTA_PRESETS, EMPTY_BRAND } from '@/lib/studioWriter/core';
import { studioAccountFrom, StudioSetupLine, useGridList, useStudioAccount, WordsArt, type GridList, type StudioAccount } from './index';
import { readableHex, wordsInk } from './wordsInk';

const app = vi.hoisted(() => ({ language: 'en', authUid: 'person' }));
const api = vi.hoisted(() => ({ brand: vi.fn(), company: vi.fn() }));
vi.mock('@/stores/appStore', () => ({ useAppStore: Object.assign((pick: (state: typeof app) => unknown) => pick(app), { getState: () => app }) }));
vi.mock('@/lib/studioWriter/client', () => ({ useWriterApi: () => api }));
vi.mock('@/lib/studioDesigner/client', () => ({ useDesignerApi: () => ({}) }));
vi.mock('@/lib/companyProfile/client', () => ({ companyLogoUrl: ({ logo_path }: { logo_path: string }) => `public:${logo_path}` }));
vi.mock('@/lib/files/privateUrls', () => ({ privateFileUrl: async (_: unknown, id: string) => { if (id === 'refused') throw new Error('no access'); return { url: `signed:${id}` }; } }));
vi.mock('@/lib/supabase', () => ({ supabase: {} }));

let renderer: ReactTestRenderer | undefined;
beforeEach(() => { app.language = 'en'; });
afterEach(() => { if (renderer) act(() => renderer!.unmount()); renderer = undefined; });
const COLOR = standardTokens['--standard-earth'], PALE = standardTokens['--standard-cream'];

describe('the words on a company’s colour', () => {
  it('takes white on a dark colour and shade on a pale one', () => {
    expect(wordsInk(COLOR)).toEqual({ ground: COLOR.toLowerCase(), ink: 'white', plate: false });
    expect(wordsInk(PALE)).toEqual({ ground: PALE.toLowerCase(), ink: 'shade', plate: false });
  });
  it('reads at 4.5:1 or better on every colour, with a plate where neither ink does', () => {
    let plates = 0;
    for (let r = 0; r < 256; r += 17) for (let g = 0; g < 256; g += 17) for (let b = 0; b < 256; b += 17) {
      const hex = `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
      const { ink, plate } = wordsInk(hex);
      if (plate) plates += 1;
      const under = plate ? standardTokens['--standard-white'] : hex;
      expect(contrastRatio(under, standardTokens[`--standard-${ink}`])).toBeGreaterThanOrEqual(4.5);
    }
    expect(plates).toBeGreaterThan(0);
  });
  it('reads short codes and refuses anything else', () => {
    const short = (digits: string) => ` #${digits} `;
    expect(readableHex(short('AbC'))).toBe(short('aabbcc').trim());
    for (const bad of ['', 'red', '#12', '#12345g', 'url(x)', null, undefined]) expect(readableHex(bad)).toBeNull();
    expect(wordsInk('url(x)')).toEqual({ ground: null, ink: 'shade', plate: false });
  });
  it('draws the words given and says they are only words, or that there are none', () => {
    const html = renderToStaticMarkup(<WordsArt format="4:5" headline="Three rooms" lines={['A garden', '  ']} />);
    expect(html).toContain('Three rooms');
    expect(html.match(/<li>/g)).toHaveLength(1);
    expect(html).toContain('Words only');
    expect(renderToStaticMarkup(<WordsArt format="9:16" />)).toContain('No words yet');
  });
});

describe('StudioSetupLine', () => {
  const steps = [{ done: true, text: 'Name the company', to: '/a' }, { done: false, text: 'Add a project', to: '/b' }, { done: false, text: 'Approve a profile' }];
  const draw = (list = steps) => act(() => { renderer = create(<MemoryRouter><StudioSetupLine label="Before the writer starts" steps={list} /></MemoryRouter>); });
  const links = () => renderer!.root.findAllByType('a').map((a) => a.props.href);

  it('says how many are ready and links the first one missing', () => {
    draw();
    expect(renderToStaticMarkup(<MemoryRouter><StudioSetupLine label="Before" steps={steps} /></MemoryRouter>).replace(/<[^>]+>/g, '')).toContain('1 of 3 ready');
    expect(links()).toEqual(['/b']);
    expect(renderer!.root.findAllByType('li')).toHaveLength(0);
  });
  it('opens the whole list, each step with its state in words, and closes again', () => {
    draw();
    const button = () => renderer!.root.findByType('button');
    act(() => button().props.onClick());
    expect(button().props['aria-expanded']).toBe(true);
    expect(renderer!.root.findAllByProps({ className: 'st-setup__state' }).map((x) => x.props.children)).toEqual(['Done', 'Missing', 'Missing']);
    expect(links()).toEqual(['/a', '/b']);
    act(() => button().props.onClick());
    expect(renderer!.root.findAllByType('li')).toHaveLength(0);
  });
  it('draws nothing when every step is done, or there are none', () => {
    draw(steps.map((step) => ({ ...step, done: true })));
    expect(renderer!.toJSON()).toBeNull();
    expect(renderToStaticMarkup(<MemoryRouter><StudioSetupLine label="Before" steps={[]} /></MemoryRouter>)).toBe('');
  });
  it('is written in Arabic, right to left', () => {
    app.language = 'ar';
    const html = renderToStaticMarkup(<MemoryRouter><StudioSetupLine label="قبل" steps={steps} /></MemoryRouter>);
    expect(html).toContain('dir="rtl"');
    expect(html.replace(/<[^>]+>/g, '')).toContain('جاهز 1 من 3');
  });
});

describe('the company a preview speaks as', () => {
  it('gives neutral values when nothing is saved, and none of the ready-made calls to action', () => {
    for (const brand of [null, EMPTY_BRAND]) expect(studioAccountFrom(brand, null, false)).toEqual({ account: { name: 'Company name' }, named: false });
    expect(studioAccountFrom(null, null, true).account.name).toBe('اسم الشركة');
    expect(CTA_PRESETS.map((c) => c.en)).not.toContain(studioAccountFrom(EMPTY_BRAND, null, false).cta);
  });
  it('takes the brand first, then the company profile, and the other language before nothing', () => {
    const brand = { ...EMPTY_BRAND, name_ar: 'الاسم', colors: [{ name: '', hex: 'no' }, { name: '', hex: COLOR }], ctas: [{ ar: ' ', en: '' }, { ar: 'احجز', en: '' }] };
    const company = { display_name_ar: 'آخر', display_name_en: 'Profile name', primary_color: PALE };
    expect(studioAccountFrom(brand, company, true, 'logo')).toEqual({ account: { name: 'الاسم', avatarUrl: 'logo' }, named: true, color: COLOR.toLowerCase(), cta: 'احجز' });
    expect(studioAccountFrom(brand, company, false)).toMatchObject({ account: { name: 'Profile name' }, cta: 'احجز' });
    expect(studioAccountFrom(brand, null, false).account.name).toBe('الاسم');
    expect(studioAccountFrom(EMPTY_BRAND, company, false).color).toBe(PALE.toLowerCase());
  });

  let seen!: StudioAccount & { loading: boolean };
  function Probe() { seen = useStudioAccount(); return null; }
  const mount = () => act(async () => { renderer = create(<Probe />); });
  it('reads the saved logo', async () => {
    api.brand.mockResolvedValue({ ...EMPTY_BRAND, name_en: 'Saved', logo_file_id: 'f1' }); api.company.mockResolvedValue(null);
    await mount();
    expect(seen).toMatchObject({ account: { name: 'Saved', avatarUrl: 'signed:f1' }, loading: false });
  });
  it('keeps what can be read when another read is refused', async () => {
    api.brand.mockRejectedValue(new Error('permission denied')); api.company.mockResolvedValue({ display_name_en: 'Profile name', logo_path: 'l.png' });
    await mount();
    expect(seen).toMatchObject({ account: { name: 'Profile name', avatarUrl: 'public:l.png' }, loading: false });
    api.brand.mockResolvedValue({ ...EMPTY_BRAND, name_en: 'Saved', logo_file_id: 'refused' }); api.company.mockRejectedValue(new Error('offline'));
    act(() => renderer!.unmount()); await mount();
    expect(seen).toMatchObject({ account: { name: 'Saved' }, loading: false });
    expect(seen.account.avatarUrl).toBeUndefined();
  });
  it('stays neutral when every read fails', async () => {
    api.brand.mockRejectedValue(new Error('offline')); api.company.mockRejectedValue(new Error('offline'));
    await mount();
    expect(seen).toEqual({ account: { name: 'Company name' }, named: false, loading: false });
  });
});

describe('Grid | List', () => {
  let layout!: GridList, choose!: (next: GridList) => void;
  function Probe() { [layout, choose] = useGridList(); return null; }
  const at = (address: string) => act(() => { renderer = create(<MemoryRouter initialEntries={[address]}><Probe /></MemoryRouter>); });
  it('starts on Grid, opens the list its address names, and changes in place', () => {
    at('/m/studio/designer?project=p1');
    expect(layout).toBe('grid');
    act(() => choose('list')); expect(layout).toBe('list');
    act(() => choose('grid')); expect(layout).toBe('grid');
    act(() => renderer!.unmount()); at('/m/studio/designer?layout=list');
    expect(layout).toBe('list');
    act(() => renderer!.unmount()); at('/m/studio/designer?layout=other');
    expect(layout).toBe('grid');
  });
});
