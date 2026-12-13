import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CTA_PRESETS, EMPTY_BRAND, POST_GOALS, type BrandSettings } from '@/lib/studioWriter/core';
import { standardTokens } from '@/components/ui/standard/tokens';
import { PostPreview } from '@/components/ui/standard/PostPreview';
import { BrandPage } from './BrandPage';
import { colourCodeOk, tidyColourCode } from './brand/colourCode';

const app = vi.hoisted(() => ({ language: 'en', authUid: 'person' }));
const grants = vi.hoisted(() => ({ edit: true }));
const api = vi.hoisted(() => ({ brand: vi.fn(), company: vi.fn(), saveBrand: vi.fn() }));
const undo = vi.hoisted(() => ({ show: vi.fn(), announce: vi.fn() }));
const uploadFile = vi.hoisted(() => vi.fn());
vi.mock('@/stores/appStore', () => ({ useAppStore: Object.assign((pick: (state: typeof app) => unknown) => pick(app), { getState: () => app }) }));
vi.mock('@/lib/access/useAccess', () => ({ useHas: (_: string, key: string) => key === 'studio.brand' && grants.edit }));
vi.mock('@/lib/studioWriter/client', () => ({ useWriterApi: () => api }));
vi.mock('@/lib/studioDesigner/client', () => ({ useDesignerApi: () => ({}) }));
vi.mock('@/lib/companyProfile/client', () => ({ companyLogoUrl: () => null }));
vi.mock('@/lib/files/client', () => ({ uploadFile }));
vi.mock('@/lib/files/privateUrls', () => ({ privateFileUrl: async (_: unknown, id: string) => ({ url: `signed:${id}` }) }));
vi.mock('@/lib/supabase', () => ({ supabase: {} }));
vi.mock('@/components/ui/standard/UndoProvider', () => ({ useOptionalUndo: () => undo }));
vi.mock('../StudioWorkspace', () => ({ useStudio: () => ({ ar: app.language === 'ar', text: (ar: string, en: string) => (app.language === 'ar' ? ar : en) }) }));

const EARTH = standardTokens['--standard-earth'], CREAM = standardTokens['--standard-cream'];
const saved: BrandSettings = { ...EMPTY_BRAND, version: 3, name_ar: 'الاسم', name_en: 'Saved name', colors: [{ name: 'Main', hex: EARTH }], fonts: { heading: 'A font', body: '' },
  house_rules: [{ ar: 'قاعدة', en: 'First rule' }, { ar: '', en: 'Second rule' }], goals: [{ key: 'price', on: false, label_en: 'From' }], ctas: [{ ar: 'اتصل', en: 'Call us' }] };
let renderer: ReactTestRenderer, storage: Record<string, string>;
beforeEach(() => {
  app.language = 'en'; grants.edit = true; storage = {}; undo.show.mockReset(); uploadFile.mockReset();
  api.brand.mockReset().mockResolvedValue(saved); api.company.mockReset().mockResolvedValue({ display_name_en: 'Profile name', website: 'profile.example' });
  api.saveBrand.mockReset().mockImplementation(async (brand: BrandSettings) => ({ ...brand, version: brand.version + 1 }));
  vi.stubGlobal('window', { localStorage: { getItem: (key: string) => storage[key] ?? null, setItem: (key: string, value: string) => { storage[key] = value; }, removeItem: (key: string) => { delete storage[key]; } },
    matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }), setTimeout: () => 0, clearTimeout: () => undefined });
});
afterEach(() => { act(() => renderer.unmount()); vi.unstubAllGlobals(); });

const mount = () => act(async () => { renderer = create(<BrandPage />); });
const words = (node: ReactTestInstance | string): string => (typeof node === 'string' ? node : node.children.map(words).join(''));
const page = () => words(renderer.root);
const button = (name: string) => renderer.root.findAll((n) => n.type === 'button' && (n.props['aria-label'] === name || (!n.props['aria-label'] && words(n).startsWith(name))))[0]!;
const press = (name: string) => act(async () => { await button(name).props.onClick({ preventDefault: () => undefined }); });
const boxes = (name: string) => {
  const ids = renderer.root.findAll((n) => n.type === 'label' && words(n) === name).map((n) => n.props.htmlFor as string);
  return ids.flatMap((id) => renderer.root.findAll((n) => n.type === 'input' && n.props.id === id));
};
const type = (box: ReactTestInstance, value: string) => act(async () => { box.props.onChange({ target: { value }, currentTarget: { value } }); });
const sample = () => renderer.root.findByType(PostPreview).props;
const save = () => button('Save the brand');

describe('the brand board', () => {
  it('reads without fields, says where a missing value comes from, and keeps Save off until something changes', async () => {
    await mount();
    expect(renderer.root.findAllByType('input').filter((n) => n.props.type !== 'file')).toHaveLength(0);
    for (const text of ['Saved name', 'From the company profile: Profile name', 'profile.example', EARTH, 'A font', 'First rule', 'No Arabic yet', 'Your name: From', 'Call us']) expect(page()).toContain(text);
    expect(save().props.disabled).toBe(true);
    for (const card of ['Colours', 'Type', 'The company', 'Voice: house rules', 'Calls to action']) await press(`Edit: ${card}`);
    expect(save().props.disabled).toBe(true);
  });
  it('keeps what was typed when its card closes, says it is not saved, and follows it in the sample', async () => {
    await mount(); await press('Edit: The company'); await type(boxes('Name in English')[0]!, 'New name'); await press('Done: The company');
    expect(boxes('Name in English')).toHaveLength(0);
    expect(page()).toContain('Not saved yet');
    expect(sample().account.name).toBe('New name');
    expect(save().props.disabled).toBe(false);
  });
  it('opens the card of an unfinished edit on coming back, with its words', async () => {
    await mount(); await press('Edit: Type'); await type(boxes('Heading font')[0]!, 'Another font');
    act(() => renderer.unmount()); await mount();
    expect(boxes('Heading font')[0]!.props.value).toBe('Another font');
    expect(boxes('Rule in English')).toHaveLength(0);
    await press('Discard changes');
    expect(page()).toContain('A font'); expect(save().props.disabled).toBe(true);
  });
  it('saves the whole draft with its version, then closes the cards; a refusal keeps them open', async () => {
    await mount(); await press('Edit: Voice: house rules'); await type(boxes('Rule in English')[0]!, 'Changed rule');
    api.saveBrand.mockRejectedValueOnce(new Error('offline')); await press('Save the brand');
    expect(boxes('Rule in English')[0]!.props.value).toBe('Changed rule'); expect(page()).toContain('Your entries are still here');
    await press('Save the brand');
    expect(api.saveBrand.mock.calls[1]![0]).toMatchObject({ version: 3, name_en: 'Saved name', house_rules: [{ ar: 'قاعدة', en: 'Changed rule' }, { ar: '', en: 'Second rule' }], goals: saved.goals });
    expect(boxes('Rule in English')).toHaveLength(0); expect(page()).toContain('Changed rule'); expect(save().props.disabled).toBe(true);
  });
  it('brings a removed row back, and refuses once the list has changed since', async () => {
    await mount(); await press('Edit: Voice: house rules'); await press('Remove');
    expect(boxes('Rule in English')).toHaveLength(1);
    await act(async () => { undo.show.mock.calls[0]![0].undo(); });
    expect(boxes('Rule in English')).toHaveLength(2);
    await press('Remove'); await type(boxes('Rule in English')[0]!, 'Typed after');
    expect(() => undo.show.mock.calls[1]![0].undo()).toThrow();
    expect(boxes('Rule in English')[0]!.props.value).toBe('Typed after');
  });
  it('takes a colour as a code, adds a missing #, and stops Save on anything the save would refuse', async () => {
    await mount(); await press('Edit: Colours');
    const code = () => boxes('Colour code')[0]!;
    await type(code(), '#12'); expect(save().props.disabled).toBe(true); expect(page()).toContain('Fix the colour code first.');
    await type(code(), CREAM.slice(1)); await act(async () => { code().props.onBlur({}); });
    expect(code().props.value).toBe(CREAM); expect(save().props.disabled).toBe(false);
    expect(tidyColourCode(` ${CREAM} `)).toBe(CREAM);
    for (const bad of ['', 'red', EARTH.slice(0, 4), `${EARTH}0`]) expect(colourCodeOk(tidyColourCode(bad))).toBe(false);
  });
  it('shows the ready-made calls to action until the company has its own, never on the sample, with 30 characters each', async () => {
    api.brand.mockResolvedValue(EMPTY_BRAND); await mount();
    for (const cta of CTA_PRESETS) expect(page()).toContain(cta.en);
    expect(sample().cta).toBeUndefined();
    await press('Edit: Calls to action'); expect(boxes('In English').map((n) => n.props.maxLength)).toEqual(CTA_PRESETS.map(() => 30));
    await type(boxes('In English')[0]!, 'Our own'); await press('Save the brand');
    expect(api.saveBrand.mock.calls[0]![0].ctas).toEqual([{ ...CTA_PRESETS[0], en: 'Our own' }, ...CTA_PRESETS.slice(1)]);
  });
  it('starts every goal on, switches one off, and names one on its own row', async () => {
    api.brand.mockResolvedValue(EMPTY_BRAND); await mount();
    const switches = () => renderer.root.findAll((n) => n.type === 'button' && n.props.role === 'switch');
    expect(switches().map((n) => n.props['aria-checked'])).toEqual(POST_GOALS.map(() => true));
    await act(async () => { switches()[0]!.props.onClick(); });
    await press(`Your own name for: ${POST_GOALS[1]!.label_en}`); await type(boxes('English label')[0]!, 'Our place');
    await press('Save the brand');
    expect(api.saveBrand.mock.calls[0]![0].goals).toMatchObject([{ key: POST_GOALS[0]!.key, on: false }, { key: POST_GOALS[1]!.key, on: true, label_en: 'Our place' }]);
  });
  it('keeps an uploaded logo in the draft until it is saved', async () => {
    uploadFile.mockResolvedValue({ id: 'logo-1' }); await mount();
    const input = renderer.root.findAll((n) => n.type === 'input' && n.props.type === 'file')[0]!;
    await act(async () => { input.props.onChange({ target: { files: ['picture'] } }); });
    expect(uploadFile).toHaveBeenCalledWith('picture'); expect(api.saveBrand).not.toHaveBeenCalled();
    expect(renderer.root.findAllByProps({ src: 'signed:logo-1' }).length).toBeGreaterThanOrEqual(2); expect(sample().account.avatarUrl).toBe('signed:logo-1');
    await press('Save the brand'); expect(api.saveBrand.mock.calls[0]![0].logo_file_id).toBe('logo-1');
  });
  it('is whole and read only without studio.brand, in Arabic too', async () => {
    grants.edit = false; app.language = 'ar'; await mount();
    for (const text of ['الاسم', 'Saved name', 'First rule', 'اتصل', 'لا نص بالعربية بعد']) expect(page()).toContain(text);
    const all = renderer.root.findAllByType('button');
    expect(all.filter((n) => /^(تعديل|إزالة|حذف)/.test(String(n.props['aria-label'] ?? '')) || words(n) === 'حفظ الهوية')).toHaveLength(0);
    expect(all.filter((n) => n.props.role === 'switch').every((n) => n.props.disabled)).toBe(true);
    expect(renderer.root.findAllByType('input')).toHaveLength(0);
  });
});
