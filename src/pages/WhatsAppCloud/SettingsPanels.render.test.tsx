import { readFileSync } from 'node:fs';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Tags and Templates follow the design standard: no native <select>, no browser confirm pop-up.
const f = vi.hoisted(() => ({
  language: 'en',
  confirm: [] as Array<{ open: boolean; title: string; consequence: string; actionLabel: string; onConfirm: () => unknown; onClose: () => void }>,
  deleteTag: vi.fn(), deleteTemplate: vi.fn(), loadTags: vi.fn(), loadTemplates: vi.fn(), loadOfficialLines: vi.fn(), loadChatTags: vi.fn(), navigate: vi.fn(),
}));
vi.mock('@/stores/appStore', () => ({ useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: f.language }) }));
vi.mock('@/lib/access/useAccess', () => ({ useHas: () => true }));
vi.mock('react-router-dom', () => ({ useNavigate: () => f.navigate }));
// The view sheet: its title and buttons, drawn in place (the real one portals out of the test renderer).
vi.mock('@/components/ui/standard/Overlay', () => ({
  Overlay: (props: { open: boolean; title: string; children: unknown; primary?: { label: string; onClick: () => void; disabledReason?: string } }) => props.open
    ? <div data-testid="sheet" title={props.title}>{props.children as never}{props.primary && <button type="button" data-reason={props.primary.disabledReason} onClick={props.primary.onClick}>{props.primary.label}</button>}</div>
    : null,
}));
vi.mock('@/lib/whatsappCloud/client', () => ({ cloudCapability: () => ({ templateManagementEnabled: true, templateSendingEnabled: true }) }));
vi.mock('@/lib/whatsappCloud/data', () => ({
  loadTags: f.loadTags, loadChatTags: f.loadChatTags, saveTag: vi.fn(), deleteTag: f.deleteTag,
  loadTemplates: f.loadTemplates, loadOfficialLines: f.loadOfficialLines, createTemplate: vi.fn(), refreshTemplates: vi.fn(), deleteTemplate: f.deleteTemplate,
  templateFileMissing: () => false,
  keepTemplateFile: async () => ({}),
  loadTemplateUses: async () => ({ broadcasts: [], flows: [] }),
  templateBody: (tpl: { components: Array<{ type: string; text: string }> }) => ({ text: tpl.components.find((c) => c.type === 'BODY')?.text ?? '', params: 0 }),
}));
vi.mock('@/components/ui/standard/ConfirmAction', () => ({
  ConfirmAction: (props: (typeof f.confirm)[number]) => { f.confirm.push(props); return props.open ? <div data-testid="confirm">{props.title}</div> : null; },
}));

vi.mock('@/components/ui/standard/SearchPicker', () => ({
  SearchPicker: (props: { label: string; options: unknown[] }) => <div data-testid="search-picker" aria-label={props.label}>{props.options.length}</div>,
}));

import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import TagsPanel from './TagsPanel';
import TemplatesPanel, { figureOf, languageName, statusTone } from './TemplatesPanel';
import { shownValue, templateMessage } from './TemplatePhone';
import { tagCounts } from './TagsPanel';
import { conversationCount, rejectionLabel } from './format';

const tag = { id: 't1', key: 'hot', label_ar: 'ساخن', label_en: 'Hot', color: 'tag-colour', version: 1 };
const template = { template_id: 'x1', waba_id: '1444133197851144', name: 'launch', language: 'ar', category: 'MARKETING', status: 'APPROVED', rejected_reason: null, quality_score: null,
  synced_at: '2026-12-12T10:00:00Z', components: [{ type: 'HEADER', format: 'TEXT', text: 'News' }, { type: 'BODY', text: 'Hello {{1}}' }, { type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY', text: 'Stop' }] }] };
let renderer: ReactTestRenderer | null = null;
const mount = async (node: JSX.Element) => {
  await act(async () => { renderer = create(node); await Promise.resolve(); await Promise.resolve(); });
  return renderer!;
};
const lastConfirm = () => f.confirm[f.confirm.length - 1]!;
const text = (node: import('react-test-renderer').ReactTestInstance): string => node.children.map((child) => typeof child === 'string' ? child : text(child)).join('');
const deleteButton = (view: ReactTestRenderer) => view.root.find((node) => node.type === 'button' && node.props['aria-label'] === 'Delete');
const button = (view: ReactTestRenderer, words: string) => view.root.find((node) => node.type === 'button' && (text(node).includes(words) || String(node.props['aria-label'] ?? '').includes(words)));

// The ⓘ beside a card's title reads the screen width; here the screen is a computer.
vi.stubGlobal('window', { ...globalThis, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });

beforeEach(() => {
  f.language = 'en'; f.confirm = [];
  f.loadTags.mockReset().mockResolvedValue([tag]);
  f.loadTemplates.mockReset().mockResolvedValue([template]);
  f.loadOfficialLines.mockReset().mockResolvedValue([{ session_name: 'app_a', waba_id: '1444133197851144', verified_name: 'Example' }]);
  f.loadChatTags.mockReset().mockResolvedValue(new Map([['c1', ['t1']], ['c2', ['t1']]]));
  f.navigate.mockReset();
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
    await act(async () => { button(view, 'Edit Hot').props.onClick(); });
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
    await act(async () => { button(view, 'Edit Hot').props.onClick(); });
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
    expect(captions).toEqual(expect.arrayContaining(['Account', 'Kind', 'Header']));
  });

  it('switches the account choice to a search picker above seven accounts', async () => {
    f.loadOfficialLines.mockResolvedValue(Array.from({ length: 8 }, (_, i) => ({ session_name: `app_${i}`, waba_id: `14441331978511${String(i).padStart(2, '0')}`, verified_name: `Account ${i}` })));
    const view = await mount(<TemplatesPanel />);
    const open = view.root.find((node) => node.type === 'button' && text(node).includes('New template'));
    await act(async () => { open.props.onClick(); });
    // The account and the language (18 of Meta's languages) are both searched.
    expect(view.root.findAll((node) => node.props['data-testid'] === 'search-picker').map(text)).toEqual(['8', '18']);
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
    await act(async () => { button(view, 'تعديل ساخن').props.onClick(); });
    await act(async () => { view.root.find((node) => node.type === 'button' && node.props['aria-label'] === 'حذف').props.onClick(); });
    expect(lastConfirm()).toMatchObject({ title: 'حذف الوسم «ساخن»؟', actionLabel: 'حذف الوسم' });
  });
  it('words Meta codes and colours each status by the standard pairs', () => {
    expect(languageName('en_US', false)).toBe('English (US)');
    expect(languageName('ar', true)).toBe('العربية');
    expect([statusTone('APPROVED'), statusTone('REJECTED'), statusTone('PENDING'), statusTone('PAUSED')]).toEqual(['success', 'danger', 'sand', 'quiet']);
    expect([figureOf('APPROVED'), figureOf('IN_APPEAL'), figureOf('DISABLED')]).toEqual(['approved', 'review', 'stopped']);
    expect(templateMessage(template.components)).toEqual({ message: { header: { type: 'text', text: 'News' }, body: 'Hello {{1}}', footer: undefined, buttons: [{ text: 'Stop', kind: 'reply' }] }, samples: [] });
    expect(templateMessage([{ type: 'HEADER', format: 'IMAGE' }, { type: 'BODY', text: 'Hi {{1}}', example: { body_text: [['Ahmad']] } }, { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Open' }, { type: 'FLOW', text: 'Book' }] }]))
      .toEqual({ message: { header: { type: 'image' }, body: 'Hi {{1}}', footer: undefined, buttons: [{ text: 'Open', kind: 'link' }, { text: 'Book', kind: 'form' }] }, samples: ['Ahmad'] });
    expect(shownValue('{{name|customer}}')).toBe('customer');
    expect(tagCounts(new Map([['a', ['x', 'y']], ['b', ['x']]]))).toEqual(new Map([['x', 2], ['y', 1]]));
  });

  it('filters the list by the status boxes and opens a template as the customer sees it', async () => {
    f.loadTemplates.mockResolvedValue([template, { ...template, template_id: 'x2', name: 'draft_one', status: 'REJECTED', rejected_reason: 'INVALID_FORMAT' }]);
    const view = await mount(<TemplatesPanel />);
    const names = () => view.root.findAll((node) => node.type === 'bdi' && node.props.dir === 'ltr').map(text);
    expect(names()).toEqual(expect.arrayContaining(['launch', 'draft_one']));
    await act(async () => { button(view, 'Rejected or stopped').props.onClick(); });
    expect(names()).toContain('draft_one');
    expect(names()).not.toContain('launch');
    await act(async () => { button(view, 'Rejected or stopped').props.onClick(); });
    expect(names()).toContain('launch');
    await act(async () => { view.root.findAll((node) => node.type === 'button' && node.props['aria-label'] === 'Open launch')[0]!.props.onClick(); });
    const sheet = view.root.find((node) => node.props['data-testid'] === 'sheet');
    expect(sheet.props.title).toBe('launch');
    expect(text(sheet)).toContain('News');
    expect(text(sheet)).toContain('Stop');
    await act(async () => { button(view, 'Use in a broadcast').props.onClick(); });
    expect(f.navigate).toHaveBeenCalledWith('/settings/whatsapp?tab=broadcasts&template=launch&lang=ar');
  });

  it('words Meta rejection reasons without codes and counts conversations in both languages', () => {
    expect(rejectionLabel('INVALID_FORMAT', false)).toBe("The format breaks Meta's rules: check the values, symbols and length.");
    expect(rejectionLabel('SOMETHING_NEW', true)).toBe('لم تذكر ميتا السبب.');
    expect([0, 1, 2, 5].map((n) => conversationCount(n, false))).toEqual(['0 conversations', '1 conversation', '2 conversations', '5 conversations']);
    expect([0, 1, 2, 5, 11].map((n) => conversationCount(n, true))).toEqual(['لا محادثات', 'محادثة واحدة', 'محادثتان', '5 محادثات', '11 محادثة']);
  });

  it('shows each tag with how many conversations carry it', async () => {
    const view = await mount(<TagsPanel />);
    expect(button(view, 'Edit Hot').props['aria-label']).toBe('Edit Hot: 2 conversations');
  });
});
