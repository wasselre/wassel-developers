import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAppStore } from '@/stores/appStore';
import type { RecordPapers as Papers } from '@/lib/propertyManagement/ejar';
import type { PmApi } from '@/lib/propertyManagement/api';
import { PapersBody, attachUploaded, attachableRows } from './EjarDetailsPapers';
import { formsError } from './EjarDetailsWords';

vi.mock('@/stores/appStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/stores/appStore')>();
  const hook = Object.assign((selector?: (state: ReturnType<typeof actual.useAppStore.getState>) => unknown) => {
    const state = actual.useAppStore.getState();
    return selector ? selector(state) : state;
  }, actual.useAppStore);
  return { ...actual, useAppStore: hook };
});

const originalApp = useAppStore.getState();
afterEach(() => useAppStore.setState(originalApp, true));
const lang = (language: 'ar' | 'en') => useAppStore.setState({ language } as never);
const upload = { id: 'f1', name: 'deed.pdf' };

describe('attaching a paper', () => {
  it('sends nothing without an uploaded file', async () => {
    const api = { attachPaper: vi.fn() };
    await expect(attachUploaded(api, { entity: 'unit', id: 'u1', upload: null, role: 'title_deed' })).rejects.toThrow('file_required');
    expect(api.attachPaper).not.toHaveBeenCalled();
  });

  it('marks a unit\'s deed scan and a person\'s proxy document, and sends no role for «another paper»', async () => {
    const api = { attachPaper: vi.fn().mockResolvedValue({ ok: true, id: 'l1' }) };
    await attachUploaded(api, { entity: 'unit', id: 'u1', upload, role: 'title_deed' });
    await attachUploaded(api, { entity: 'party', id: 'p1', upload, role: 'proxy_document' });
    await attachUploaded(api, { entity: 'lease', id: 'l1', upload, role: 'other' });
    expect(api.attachPaper.mock.calls.map((c) => c[0])).toEqual([
      { entity: 'unit', entity_id: 'u1', file_id: 'f1', role: 'title_deed' },
      { entity: 'party', entity_id: 'p1', file_id: 'f1', role: 'proxy_document' },
      { entity: 'lease', entity_id: 'l1', file_id: 'f1' },
    ]);
  });

  it('refuses a role the row does not take, before sending', async () => {
    const api = { attachPaper: vi.fn() };
    await expect(attachUploaded(api, { entity: 'lease', id: 'l1', upload, role: 'title_deed' })).rejects.toThrow('ejar_field');
    await expect(attachUploaded(api, { entity: 'unit', id: 'u1', upload, role: 'proxy_document' })).rejects.toThrow('ejar_field');
    expect(api.attachPaper).not.toHaveBeenCalled();
  });

  it('offers from Papers only the kinds of row the person edits, dropping a list they cannot read', async () => {
    const api = {
      portfolio: vi.fn().mockResolvedValue({ can: { manage: true }, units: [{ id: 'u1', label: 'Court 5', building: { id: 'b1', name: 'برج', name_en: 'Tower', number: null } }] }),
      leasing: vi.fn().mockResolvedValue({ can: { manage: false }, leases: [{ id: 'l1', number: 'L-1' }] }),
      parties: vi.fn().mockRejectedValue(new Error('permission_required: pm.parties.view')),
    } as unknown as Pick<PmApi, 'portfolio' | 'leasing' | 'parties'>;
    const rows = await attachableRows(api, false);
    expect(Object.keys(rows)).toEqual(['unit']);
    expect(rows.unit).toEqual([{ value: 'u1', label: 'Court 5', description: 'Tower', keywords: 'برج Tower' }]);
  });
});

describe('a row\'s papers', () => {
  const papers = (can: boolean): Papers => ({ can: { attach: can }, papers: [
    { id: 'l1', file_id: 'f1', name: 'deed-scan.pdf', mime_type: 'application/pdf', role: 'title_deed', added_at: '2026-11-20T08:00:00Z', added_by: { id: 'u', name: 'Manager' } },
    { id: 'l2', file_id: 'f2', name: 'photo.jpg', mime_type: 'image/jpeg', role: null, added_at: '2026-11-19T08:00:00Z', added_by: null }] });
  const draw = (data: Papers, entity: 'unit' | 'party' | 'lease' = 'unit') =>
    renderToStaticMarkup(<PapersBody entity={entity} data={data} onOpen={() => undefined} onAttach={() => undefined} />);

  it('lists each paper with what it is in words, and offers «Attach a paper» to whoever edits the row', () => {
    lang('en');
    const html = draw(papers(true));
    expect(html).toContain('deed-scan.pdf');
    expect(html).toContain('Title deed scan');
    expect(html).toContain('Other paper');
    expect(html).not.toContain('title_deed');
    expect(html).toMatch(/aria-haspopup="dialog"[^>]*>[\s\S]*?Attach a paper/);
  });

  it('keeps «Attach a paper» visible but disabled, with who may attach, for a reader who does not edit the row', () => {
    lang('ar');
    const html = draw(papers(false), 'party');
    expect(html).toContain('إرفاق ورقة');
    expect(html).toContain('يرفق الأوراق من يملك صلاحية تعديل الأشخاص.');
    expect(html).toContain('صورة الصك');
    expect(html).not.toContain('aria-haspopup="dialog"');
  });

  it('says what will appear when a row has no papers, with the paper Ejar needs from it', () => {
    lang('en');
    expect(draw({ can: { attach: true }, papers: [] }, 'party')).toContain('attach their proxy document here');
    expect(draw({ can: { attach: true }, papers: [] }, 'unit')).toContain('Attach the title deed scan here');
  });

  it('in a card that holds «Attach a paper» in its head, lists papers with no button of its own, and says no papers in one line ending in it (UI-SP-06)', () => {
    lang('en');
    const head = (data: Papers) => renderToStaticMarkup(<PapersBody entity="unit" data={data} onOpen={() => undefined} onAttach={() => undefined} attachInHead />);
    const listed = head(papers(true));
    expect(listed).toContain('deed-scan.pdf');
    expect(listed).not.toContain('Attach a paper');
    const empty = head({ can: { attach: true }, papers: [] });
    expect(empty).toContain('standard-empty-line');
    expect(empty).toMatch(/No papers on this unit\.[\s\S]*Attach a paper/);
    const refused = head({ can: { attach: false }, papers: [] });
    expect(refused).toContain('Someone who can edit properties attaches papers.');
  });

  it('says a refusal in words, never its code', () => {
    expect(formsError(new Error('stale_version: Someone changed this in the meantime; reopen it'), false)).toBe('Someone else changed these details before you saved. Reopen them, then save your change.');
    expect(formsError(new Error('ejar_field: role cannot be set here'), true)).toBe('لا يُحفظ هذا الحقل هنا.');
    expect(formsError(new Error('file_not_yours: Attach a file you uploaded yourself'), false)).not.toContain('file_not_yours');
  });
});
