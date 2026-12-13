/**
 * Studio → Brochures, one sample row for every state the page draws. Rows change in this page's memory only, so the
 * buttons can be tried; nothing is made, read, sent or spent.
 *
 *   ?empty=brochures        the first day, with nothing made and nothing uploaded
 *   ?brochures=nocontact    the company has no contact details yet (with &empty=brochures too)
 *   ?brochures=off | plan   the designer is switched off, or not in the plan
 *   ?brochures=loading | failed | nowaiting
 *   ?brochures=reading | readfailed | noreading    the latest reading's other states
 *   ?role=brochureMaker | brochureReleaser | brochureNeither    who is looking; default: both permissions
 */
import { marketingWorkspaceFixture } from '@/dev/marketingWorkspacePreview';
import type { BrochureOverview, BrochureRow, ProfileRow, RunRow, SourceRow, TypeRow } from '@/lib/studioBrochures/client';
import { day, json, ME, P1, P2, P3, picture, uuid, type Lane } from '../../base';

const params = new URLSearchParams(window.location.search);
const empty = params.get('empty') === 'brochures';
const show = params.get('brochures') ?? '';

const permissions = (keys: string[]) => ({ user_id: ME, is_owner: false, workspaces: [{ kind: 'marketing', member: true, permissions: Object.fromEntries(['overview.view', 'studio.view', ...keys].map((k) => [k, 'all'])) }] } as unknown as (typeof marketingWorkspaceFixture.roles)[string]);
Object.assign(marketingWorkspaceFixture.roles, {
  brochureMaker: permissions(['studio.brochure_make']), brochureReleaser: permissions(['studio.brochure_release']), brochureNeither: permissions([]),
});

const CALM = uuid(1401), FACTS = uuid(1402);
const brochure = (n: number, project: string, status: BrochureRow['status'], orientation: BrochureRow['orientation'], patch: Partial<BrochureRow> = {}): BrochureRow => ({
  id: uuid(1300 + n), brochure_no: n, project_id: project, profile_id: null, profile_version: null, orientation, language: 'ar', is_sample: false, note: null,
  status, stage: status === 'running' ? 'pages' : null, progress: {}, pages: status === 'ready' ? Array.from({ length: 6 + n % 3 * 2 }, (_, i) => ({ page: i + 1, path: `sample/brochure-${n}-${i + 1}`, layout: 'photo' })) : [],
  issues: [], pdf_file_id: status === 'ready' ? uuid(1350 + n) : null, error_kind: null, released_at: null, created_at: day(n - 13), finished_at: status === 'ready' ? day(n - 13, 11) : null, blocked: null, ...patch,
});
let brochures: BrochureRow[] = empty ? [] : [
  brochure(12, P3, 'running', 'portrait'),
  brochure(11, P1, 'ready', 'landscape', { language: 'ar_en', profile_id: CALM, profile_version: 1, note: 'ابدأ بالحديقة.' }),
  brochure(10, P2, 'ready', 'portrait', { issues: [{ page: 4, kind: 'unverified_number', name_ar: 'المساحات', name_en: 'Areas', note: '' }, { page: 7, kind: 'skipped', name_ar: 'الموقع', name_en: 'Location', note: '' }] }),
  brochure(9, P2, 'queued', 'portrait', { stage: 'retrying' }),
  brochure(8, P1, 'ready', 'portrait', { released_at: day(-4), profile_id: CALM, profile_version: 1 }),
  brochure(7, P1, 'failed', 'portrait', { error_kind: 'no_pictures', profile_id: CALM, note: 'ركّز على المرافق.' }),
  brochure(6, P3, 'ready', 'portrait', { blocked: 'no_contact' }),
  brochure(5, P2, 'ready', 'landscape', { blocked: 'old_maker' }),
  brochure(4, P1, 'ready', 'portrait', { is_sample: true, profile_id: FACTS, profile_version: 1 }),
  brochure(3, P3, 'cancelled', 'portrait'),
];
const RATIO = { portrait: '210:297', landscape: '16:9' } as const;
const PROJECT: Record<string, string> = { [P1]: 'مشروع الواحة', [P2]: 'مشروع النخيل', [P3]: 'برج الريم' };
const pagePicture = (b: BrochureRow, page: number) => picture(b.brochure_no + page - 1, RATIO[b.orientation], page === 1 ? PROJECT[b.project_id]! : '');
// The page reads a cover by its first page's path.
const coversOf = (rows: BrochureRow[]) => Object.fromEntries(rows.flatMap((b) => (b.pages[0] ? [[b.pages[0].path, pagePicture(b, 1)]] : [])));

const source = (n: number, company: string | null, project: string | null, status: SourceRow['status'], patch: Partial<SourceRow> = {}): SourceRow => ({
  id: uuid(1410 + n), file_id: uuid(1430 + n), company_label: company, project_name: project, status, error_kind: null, pages: 16 + n, orientation: 'portrait', created_at: day(-12 - n), ...patch,
});
let sources: SourceRow[] = empty ? [] : [
  source(1, 'شركة المثال الأولى', 'برج البحر', 'ready'), source(2, 'شركة المثال الثانية', 'حي السدر', 'ready'), source(3, null, null, 'ingesting', { pages: 0 }),
  source(4, 'شركة المثال الثالثة', null, 'failed', { error_kind: 'bad_pdf', pages: 0 }),
];
const runStatus: RunRow['status'] = show === 'reading' ? 'reading' : show === 'readfailed' ? 'failed' : 'types_ready';
let runs: RunRow[] = empty || show === 'noreading' ? [] : [{ id: uuid(1440), label: null, source_ids: [], budget_usd: 10, status: runStatus, stage: null, progress: {}, cost_usd: 1, error_kind: runStatus === 'failed' ? 'budget' : null, created_at: day(-3) }];
const type = (n: number, kind: TypeRow['kind'], ar: string, en: string, defAr: string, defEn: string): TypeRow => ({ id: uuid(1450 + n), kind, key: `t${n}`, name_ar: ar, name_en: en, definition_ar: defAr, definition_en: defEn, member_count: 2 });
const types = [type(1, 'writing', 'حكاية المكان', 'The story of the place', 'يبدأ بالحي ثم البيت.', 'It starts with the neighbourhood, then the home.'), type(2, 'writing', 'الأرقام أولًا', 'Numbers first', 'المساحات والأسعار قبل الوصف.', 'Areas and prices before the description.'), type(3, 'page', 'صفحة صورة', 'A picture page', '', '')];
const profile = (n: number, ar: string, en: string, status: ProfileRow['status'], patch: Partial<ProfileRow> = {}): ProfileRow => ({
  id: uuid(1400 + n), profile_no: n, run_id: null, writing_type_id: null, name_ar: ar, name_en: en, summary_ar: null, summary_en: null, status, error_kind: null, current_version: 1, approved_version: status === 'approved' ? 1 : null, sample_project_id: P1, ...patch,
});
let profiles: ProfileRow[] = empty ? [] : [
  profile(1, 'هادئ بصور كبيرة', 'Calm, large pictures', 'approved', { summary_ar: 'صورة كاملة ثم كلام قليل.', summary_en: 'A full picture, then few words.' }),
  profile(2, 'الأرقام أولًا', 'Numbers first', 'draft', { summary_ar: 'المساحات والأسعار قبل الوصف.', summary_en: 'Areas and prices before the description.' }),
  profile(3, 'حكاية المكان', 'The story of the place', 'building', { current_version: null }),
  profile(4, 'قائمة المرافق', 'A list of amenities', 'failed', { error_kind: 'provider', current_version: null }),
];

const switched = { enabled: true, in_plan: show !== 'plan', switched_on: show !== 'off' };
const overview = (): BrochureOverview => ({ ...switched, has_contact: show !== 'nocontact', budget_max_sar: 200, sources, runs, profiles, brochures, covers: coversOf(brochures) });
const waiting = () => brochures.filter((b) => b.status === 'ready' && !b.released_at && !b.is_sample && show !== 'nowaiting');
const change = <T extends { id: string }>(rows: T[], id: unknown, patch: Partial<T>) => rows.map((row) => (row.id === id ? { ...row, ...patch } : row));

export const brochuresLane: Lane = {
  name: 'studio-brochures',
  answer: ({ path, body }) => {
    // What a job is likely to cost, so its question can be read; the same sample figures for every job.
    if (path === '/rest/v1/rpc/app_ai_estimate' && body.p_feature === 'brochure_design') {
      const units = Number(body.p_units);
      return json(200, { feature: 'brochure_design', units, basis: 'history', calls_seen: 12, per_unit_sar: 1.5, estimate_sar: units * 1.5, fits: true, paused: false, remaining_sar: 240 });
    }
    if (path !== '/api/marketing-studio' || !String(body.action).startsWith('brochure_')) return null;
    if (show === 'loading') return 'never';
    if (show === 'failed') return json(500, { error: 'Sample failure', error_ar: 'تعثّر تجريبي' });
    const done = () => json(200, { ok: true });
    switch (body.action) {
      case 'brochure_overview': return json(200, overview());
      case 'brochure_status': return json(200, switched);
      case 'brochure_waiting': return json(200, { brochures: waiting(), covers: coversOf(waiting()) });
      case 'brochure_run_get': return json(200, { run: runs[0], types });
      case 'brochure_get': case 'brochure_review_get': {
        const row = brochures.find((b) => b.id === body.brochure_id);
        return row ? json(200, { brochure: row, pdf_url: null, previews: Object.fromEntries(row.pages.map((p) => [p.path, pagePicture(row, p.page)])) }) : null;
      }
      case 'brochure_release': brochures = change(brochures, body.brochure_id, { released_at: new Date().toISOString() }); return done();
      case 'brochure_unrelease': brochures = change(brochures, body.brochure_id, { released_at: null }); return done();
      case 'brochure_cancel': brochures = change(brochures, body.brochure_id, { status: 'cancelled', stage: null }); return done();
      case 'brochure_library_archive': sources = sources.filter((x) => x.id !== body.id); return done();
      case 'brochure_run_cancel': runs = change(runs, body.run_id, { status: 'cancelled' }); return done();
      case 'brochure_profile_approve': profiles = change(profiles, body.profile_id, { status: 'approved' }); return done();
      case 'brochure_profile_archive': profiles = profiles.filter((p) => p.id !== body.profile_id); return done();
      // Making, reading and drafting spend AI money: the preview refuses them.
      default: return json(409, { error: 'Preview only: nothing was made and nothing was spent.', error_ar: 'معاينة فقط: لم يُصنع شيء ولم يُنفق شيء.' });
    }
  },
};
