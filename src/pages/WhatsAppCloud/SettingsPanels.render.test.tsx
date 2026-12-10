import { readFileSync } from 'node:fs';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Tags and Templates follow the design standard: no native <select>, no browser confirm pop-up.
const f = vi.hoisted(() => ({
  language: 'en',
  confirm: [] as Array<{ open: boolean; title: string; consequence: string; actionLabel: string; onConfirm: () => unknown; onClose: () => void }>,
  deleteTag: vi.fn(), deleteTemplate: vi.fn(), loadTags: vi.fn(), loadTemplates: vi.fn(), loadOfficialLines: vi.fn(),
}));
vi.mock('@/stores/appStore', () => ({ useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: f.language }) }));
vi.mock('@/lib/access/useAccess', () => ({ useHas: () => true }));
vi.mock('@/lib/whatsappCloud/client', () => ({ cloudCapability: () => ({ templateManagementEnabled: true, templateSendingEnabled: true }) }));
vi.mock('@/lib/whatsappCloud/data', () => ({
  loadTags: f.loadTags, saveTag: vi.fn(), deleteTag: f.deleteTag,
  loadTemplates: f.loadTemplates, loadOfficialLines: f.loadOfficialLines, createTemplate: vi.fn(), refreshTemplates: vi.fn(), deleteTemplate: f.deleteTemplate,
  templateBody: () => ({ text: 'Hello' }),
}));
vi.mock('@/components/ui/standard/ConfirmAction', () => ({
  ConfirmAction: (props: (typeof f.confirm)[number]) => { f.confirm.push(props); return props.open ? <div data-testid="confirm">{props.title}</div> : null; },
}));

vi.mock('@/components/ui/standard/SearchPicker', () => ({
  SearchPicker: (props: { label: string; options: unknown[] }) => <div data-testid="search-picker" aria-label={props.label}>{props.options.length}</div>,
}));

import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import TagsPanel from './TagsPanel';
import TemplatesPanel from './TemplatesPanel';

const tag = { id: 't1', key: 'hot', label_ar: 'ساخن', label_en: 'Hot', color: 'tag-colour', version: 1 };
const template = { template_id: 'x1', name: 'launch', language: 'ar', category: 'MARKETING', status: 'APPROVED', rejected_reason: null };
let renderer: ReactTestRenderer | null = null;
const mount = async (node: JSX.Element) => {
  await act(async () => { renderer = create(node); await Promise.resolve(); await Promise.resolve(); });
  return renderer!;
};
const lastConfirm = () => f.confirm[f.confirm.length - 1]!;
const text = (node: import('react-test-renderer').ReactTestInstance): string => node.children.map((child) => typeof child === 'string' ? child : text(child)).join('');
const deleteButton = (view: ReactTestRenderer) => view.root.find((node) => node.type === 'button' && node.props['aria-label'] === 'Delete');

// The ⓘ beside a card's title reads the screen width; here the screen is a computer.
vi.stubGlobal('window', { ...globalThis, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });

beforeEach(() => {
  f.language = 'en'; f.confirm = [];
  f.loadTags.mockReset().mockResolvedValue([tag]);
  f.loadTemplates.mockReset().mockResolvedValue([template]);
  f.loadOfficialLines.mockReset().mockResolvedValue([{ session_name: 'app_a', waba_id: '1444133197851144', verified_name: 'Example' }]);
  f.deleteTag.mockReset().mockResolvedValue(undefined);
  f.deleteTemplate.mockReset().mockResolvedValue(undefined);
});
afterEach(async () => {
  if (renderer) await act(async () => { renderer?.unmount(); });
  renderer = null;
  vi.restoreAllMocks();
});

describe('WhatsApp settings panels', () => {
  it('have no native select or browser pop-up in their source', () => {
    for (const file of ['TagsPanel.tsx', 'TemplatesPanel.tsx']) {
      const source = readFileSync(`src/pages/WhatsAppCloud/${file}`, 'utf8');
      expect(source).not.toMatch(/<select|<option|window\.(?:confirm|alert|prompt)|fixed inset-0|[٠-٩]/);
    }
  });

  it('asks before deleting a tag, names the consequence, and deletes only on confirm', async () => {
    const view = await mount(<TagsPanel />);
    expect(lastConfirm().open).toBe(false);
    await act(async () => { deleteButton(view).props.onClick(); });
    expect(lastConfirm()).toMatchObject({ open: true, title: 'Delete the tag "Hot"?', actionLabel: 'Delete tag' });
    expect(lastConfirm().consequence).toMatch(/every conversation/);
    expect(f.deleteTag).not.toHaveBeenCalled();
    await act(async () => { await lastConfirm().onConfirm(); });
    expect(f.deleteTag).toHaveBeenCalledWith('t1');
  });

  it('lets a failed tag delete reach the confirmation instead of closing it', async () => {
    f.deleteTag.mockRejectedValueOnce(new Error('offline'));
    const view = await mount(<TagsPanel />);
    await act(async () => { deleteButton(view).props.onClick(); });
    // The server's own reason reaches the confirmation as a UserFacingError, so it is shown, not replaced.
    const failure = await Promise.resolve(lastConfirm().onConfirm()).catch((err: unknown) => err);
    expect(failure).toBeInstanceOf(UserFacingError);
    expect((failure as Error).message).toBe('offline');
  });

  it('shows a visible caption over every choice group in the template form', async () => {
    const view = await mount(<TemplatesPanel />);
    const open = view.root.find((node) => node.type === 'button' && text(node).includes('New template'));
    await act(async () => { open.props.onClick(); });
    const captions = view.root.findAll((node) => node.type === 'span' && node.props['aria-hidden'] === 'true').map(text);
    expect(captions).toEqual(expect.arrayContaining(['Account', 'Kind', 'Language']));
  });

  it('switches the account choice to a search picker above seven accounts', async () => {
    f.loadOfficialLines.mockResolvedValue(Array.from({ length: 8 }, (_, i) => ({ session_name: `app_${i}`, waba_id: `14441331978511${String(i).padStart(2, '0')}`, verified_name: `Account ${i}` })));
    const view = await mount(<TemplatesPanel />);
    const open = view.root.find((node) => node.type === 'button' && text(node).includes('New template'));
    await act(async () => { open.props.onClick(); });
    expect(text(view.root.find((node) => node.props['data-testid'] === 'search-picker'))).toBe('8');
  });

  it('names the language in Arabic and words the consequence of a non-approved template for its current state', async () => {
    f.language = 'ar';
    f.loadTemplates.mockResolvedValue([template, { ...template, template_id: 'x2', name: 'draft_one', status: 'REJECTED' }]);
    const view = await mount(<TemplatesPanel />);
    const deletes = view.root.findAll((node) => node.type === 'button' && node.props['aria-label'] === 'حذف');
    await act(async () => { deletes[0]!.props.onClick(); });
    expect(lastConfirm()).toMatchObject({ title: 'حذف القالب launch (العربية) لدى ميتا؟', actionLabel: 'حذف القالب' });
    expect(lastConfirm().consequence).toContain('30 يوماً');
    await act(async () => { deletes[1]!.props.onClick(); });
    expect(lastConfirm().consequence).toContain('ليس معتمداً الآن');
    expect(lastConfirm().consequence).not.toContain('ستفشل');
  });

  it('asks before deleting a template at Meta and offers choice buttons in the form', async () => {
    const view = await mount(<TemplatesPanel />);
    await act(async () => { deleteButton(view).props.onClick(); });
    expect(lastConfirm()).toMatchObject({ open: true, actionLabel: 'Delete template' });
    expect(lastConfirm().consequence).toMatch(/30 days/);
    await act(async () => { await lastConfirm().onConfirm(); });
    expect(f.deleteTemplate).toHaveBeenCalledWith(template);
    const open = view.root.find((node) => node.type === 'button' && text(node).includes('New template'));
    await act(async () => { open.props.onClick(); });
    const radios = view.root.findAll((node) => node.type === 'button' && node.props.role === 'radio');
    expect(radios.length).toBeGreaterThanOrEqual(5);
    expect(view.root.findAll((node) => node.type === 'select')).toEqual([]);
  });

  it('renders Arabic labels in the confirmation', async () => {
    f.language = 'ar';
    const view = await mount(<TagsPanel />);
    await act(async () => { view.root.find((node) => node.type === 'button' && node.props['aria-label'] === 'حذف').props.onClick(); });
    expect(lastConfirm()).toMatchObject({ title: 'حذف الوسم «ساخن»؟', actionLabel: 'حذف الوسم' });
  });
});
