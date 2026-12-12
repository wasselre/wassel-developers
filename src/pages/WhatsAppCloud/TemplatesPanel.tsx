// Settings → WhatsApp → Templates: Meta's approved messages, the only kind that can open a
// conversation or go after 24 hours. New ones go to Meta for review; the list shows each
// one's review status, refreshed from Meta.
//
// Layout (design standard P13, owner rule 16): the four boxes are the list's filters
// (all / approved / in review / rejected or stopped), one row of search and kind chips, then
// the list: a table on a computer, cards on a phone. A row opens the template as WhatsApp
// shows it; «Use» takes it to a broadcast. A new template is written beside its live preview.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, RefreshCw, Send, Trash2 } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useHas } from '@/lib/access/useAccess';
import { cloudCapability } from '@/lib/whatsappCloud/client';
import { createTemplate, deleteTemplate, loadOfficialLines, loadTemplates, refreshTemplates, templateBody, type CloudTemplate, type OfficialLine } from '@/lib/whatsappCloud/data';
import { Panel } from '@/pages/Settings/Workspaces/ui';
import { qualityLabel, rejectionLabel } from './format';
import { Button } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { StatusChip, type StatusTone } from '@/components/ui/standard/Chips';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { DataList, type DataColumn, type DataRowAction } from '@/components/ui/standard/DataList';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import { TextField } from '@/components/ui/standard/Field';
import { KeyFigures } from '@/components/ui/standard/KeyFigure';
import { ListControls } from '@/components/ui/standard/ListControls';
import { Overlay } from '@/components/ui/standard/Overlay';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { formatDate, formatFull, formatTime, toDateValue, toTimeValue } from '@/components/ui/standard/dates';

/** A visible caption over a choice group. Not a Field: its <label> would pass a click to the first choice. */
function Captioned({ caption, children }: { caption: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 gap-1.5 text-sm font-bold text-(--standard-earth)">
      <span aria-hidden="true">{caption}</span>
      {children}
    </div>
  );
}

/** ConfirmAction shows only UserFacingError text; keep the server's reason, as the page error did before. */
export function asUserFacing(err: unknown): UserFacingError {
  return err instanceof UserFacingError ? err : new UserFacingError(err instanceof Error ? err.message : String(err));
}

interface Draft {
  wabaId: string;
  name: string;
  category: 'MARKETING' | 'UTILITY';
  language: 'ar' | 'en';
  header: string;
  body: string;
  examples: string[];
  footer: string;
  buttons: string[];
}

const REGIONS: Record<string, [string, string]> = { US: ['US', 'أمريكية'], GB: ['UK', 'بريطانية'], SA: ['Saudi', 'سعودية'] };

/** «Arabic», «English (US)»: Meta's language code in words. */
export function languageName(code: string, ar: boolean): string {
  const [base = '', region] = code.split('_');
  const names: Record<string, [string, string]> = { ar: ['Arabic', 'العربية'], en: ['English', 'الإنجليزية'] };
  const name = names[base];
  if (!name) return code || (ar ? 'غير محددة' : 'unknown');
  if (!region) return ar ? name[1] : name[0];
  const place = REGIONS[region];
  return `${ar ? name[1] : name[0]} (${place ? (ar ? place[1] : place[0]) : region})`;
}

export function statusLabel(status: string, ar: boolean): string {
  const labels: Record<string, [string, string]> = {
    APPROVED: ['Approved', 'معتمد'], PENDING: ['In review', 'قيد المراجعة'], IN_APPEAL: ['Appealed', 'قيد الاعتراض'],
    REJECTED: ['Rejected', 'مرفوض'], PAUSED: ['Paused by Meta', 'أوقفته ميتا'], DISABLED: ['Disabled', 'معطّل'],
  };
  const pair = labels[status];
  return pair ? (ar ? pair[1] : pair[0]) : status;
}

/** B1.6: green only for approved, red only for refused; review is sand, stopped is quiet. */
export function statusTone(status: string): StatusTone {
  if (status === 'APPROVED') return 'success';
  if (status === 'REJECTED') return 'danger';
  if (status === 'PENDING' || status === 'IN_APPEAL') return 'sand';
  return 'quiet';
}

export function categoryLabel(category: string, ar: boolean): string {
  if (category === 'MARKETING') return ar ? 'تسويق' : 'Marketing';
  if (category === 'UTILITY') return ar ? 'خدمة' : 'Service';
  if (category === 'AUTHENTICATION') return ar ? 'رمز تحقق' : 'Verification code';
  return category;
}

/** Which box a template counts in. */
type Figure = 'all' | 'approved' | 'review' | 'stopped';
export function figureOf(status: string): Exclude<Figure, 'all'> {
  if (status === 'APPROVED') return 'approved';
  if (status === 'PENDING' || status === 'IN_APPEAL') return 'review';
  return 'stopped';
}

/** Meta's template parts from the form; the body's {{n}} values need an example each. */
export function templateComponents(draft: Draft): unknown[] {
  const components: unknown[] = [];
  if (draft.header.trim()) components.push({ type: 'HEADER', format: 'TEXT', text: draft.header.trim() });
  const params = [...draft.body.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].length;
  components.push({ type: 'BODY', text: draft.body.trim(), ...(params > 0 ? { example: { body_text: [draft.examples.slice(0, params)] } } : {}) });
  if (draft.footer.trim()) components.push({ type: 'FOOTER', text: draft.footer.trim() });
  const buttons = draft.buttons.map((b) => b.trim()).filter(Boolean);
  if (buttons.length > 0) components.push({ type: 'BUTTONS', buttons: buttons.map((text) => ({ type: 'QUICK_REPLY', text })) });
  return components;
}

/** The parts WhatsApp shows, from a saved template's components. */
export function templateParts(template: Pick<CloudTemplate, 'components'>): { header: string; body: string; footer: string; buttons: string[]; media: string | null } {
  const part = (type: string) => (template.components ?? []).find((c) => (c.type ?? '').toUpperCase() === type);
  const head = part('HEADER');
  const media = head && head.format && head.format.toUpperCase() !== 'TEXT' ? head.format.toUpperCase() : null;
  return {
    header: media ? '' : head?.text ?? '',
    body: part('BODY')?.text ?? '',
    footer: part('FOOTER')?.text ?? '',
    buttons: (part('BUTTONS')?.buttons ?? []).map((b) => b.text ?? '').filter(Boolean),
    media,
  };
}

/** Body text with each {{n}} drawn as a small sand mark, so the changing values stand out. */
function BodyText({ text }: { text: string }) {
  const pieces = text.split(/(\{\{\s*\d+\s*\}\})/g);
  return (
    <>
      {pieces.map((piece, i) => /^\{\{\s*\d+\s*\}\}$/.test(piece)
        ? <bdi key={i} className="mx-0.5 rounded-md bg-sand/60 px-1 font-bold text-(--standard-earth)">{piece.replace(/\s/g, '')}</bdi>
        : <span key={i}>{piece}</span>)}
    </>
  );
}

/** One template as the customer sees it in WhatsApp: a white message on the cream chat ground. */
export function MessagePreview({ header, body, footer, buttons, media, rtl, emptyText }: {
  header: string; body: string; footer: string; buttons: string[]; media?: string | null; rtl: boolean; emptyText: string;
}) {
  return (
    <div className="rounded-2xl border border-sand/70 bg-cream p-3" dir={rtl ? 'rtl' : 'ltr'}>
      <div className="max-w-sm rounded-xl border border-sand/60 bg-white p-3 text-base leading-relaxed text-charcoal">
        {media && <p className="mb-2 rounded-lg bg-sand/40 px-2 py-6 text-center text-sm font-bold text-(--standard-earth)">{media}</p>}
        {header && <p className="mb-1 font-bold" dir="auto">{header}</p>}
        <p className="whitespace-pre-wrap break-words" dir="auto">{body.trim() ? <BodyText text={body} /> : <span className="text-(--standard-earth)">{emptyText}</span>}</p>
        {footer && <p className="mt-2 text-sm text-(--standard-earth)" dir="auto">{footer}</p>}
      </div>
      {buttons.length > 0 && (
        <div className="mt-1.5 grid max-w-sm gap-1.5">
          {buttons.map((label, i) => <span key={i} className="rounded-xl border border-sand/60 bg-white px-3 py-2 text-center text-sm font-bold text-(--standard-earth)" dir="auto">{label}</span>)}
        </div>
      )}
    </div>
  );
}

/** When Meta was last asked, short enough for a box's hint line: the time today, else the day. */
export function checkedAt(iso: string, ar: boolean, now = new Date()): string {
  const date = new Date(iso);
  const language = ar ? 'ar' : 'en';
  return toDateValue(date) === toDateValue(now) ? formatTime(toTimeValue(date), language) : formatDate(toDateValue(date), now, language);
}

type Row = CloudTemplate & { id: string; preview: string } & Record<string, unknown>;

export default function TemplatesPanel() {
  const ar = useAppStore((s) => s.language === 'ar');
  const t = (enText: string, arText: string) => (ar ? arText : enText);
  const navigate = useNavigate();
  const canManage = useHas('sales', 'templates.manage');
  const canBroadcast = useHas('sales', 'broadcasts.send');
  const narrow = useNarrowScreen();
  const capability = cloudCapability();
  const [templates, setTemplates] = useState<CloudTemplate[] | null>(null);
  const [lines, setLines] = useState<OfficialLine[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<CloudTemplate | null>(null);
  const [viewing, setViewing] = useState<CloudTemplate | null>(null);
  const [figure, setFigure] = useState<Figure>('all');
  const [search, setSearch] = useState('');
  const [kinds, setKinds] = useState<string[]>([]);

  const reload = () => loadTemplates().then(setTemplates).catch((err: unknown) => { setTemplates((now) => now ?? []); setError(err instanceof Error ? err.message : String(err)); });
  useEffect(() => {
    void reload();
    void loadOfficialLines().then(setLines).catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  }, []);

  const all = templates ?? [];
  const accounts = useMemo(() => [...new Map(lines.map((l) => [l.waba_id, l])).values()], [lines]);
  const params = draft ? [...draft.body.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].length : 0;
  const counts = useMemo(() => {
    const c = { all: all.length, approved: 0, review: 0, stopped: 0 };
    for (const tpl of all) c[figureOf(tpl.status)] += 1;
    return c;
  }, [all]);
  const lastSync = useMemo(() => all.reduce<string | null>((latest, tpl) => (!latest || tpl.synced_at > latest ? tpl.synced_at : latest), null), [all]);
  const presentKinds = useMemo(() => ['UTILITY', 'MARKETING', 'AUTHENTICATION'].filter((k) => all.some((tpl) => tpl.category === k)), [all]);
  const query = search.trim().toLowerCase();
  const rows: Row[] = all
    .filter((tpl) => figure === 'all' || figureOf(tpl.status) === figure)
    .filter((tpl) => kinds.length === 0 || kinds.includes(tpl.category))
    .filter((tpl) => !query || tpl.name.toLowerCase().includes(query) || templateBody(tpl).text.toLowerCase().includes(query))
    .map((tpl) => ({ ...tpl, id: tpl.template_id, preview: templateBody(tpl).text.replace(/\s+/g, ' ').trim() }));

  const act = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true); setError(null); setNotice(null);
    try { await work(); setNotice(done); await reload(); } catch (err) { setError(err instanceof Error ? err.message : String(err)); } finally { setBusy(false); }
  };
  const submit = () => {
    if (!draft) return;
    if (!/^[a-z0-9_]{1,512}$/.test(draft.name)) { setError(t('The name takes small English letters, digits and underscores.', 'الاسم من حروف إنجليزية صغيرة وأرقام وشرطة سفلية.')); return; }
    if (!draft.body.trim() || draft.body.length > 1024) { setError(t('Write the message body, up to 1,024 characters.', 'اكتب نص الرسالة، حتى 1,024 حرفاً.')); return; }
    if (draft.examples.slice(0, params).some((e) => !e.trim())) { setError(t('Give an example for each {{n}} value; Meta reviews with them.', 'اكتب مثالاً لكل قيمة {{n}}؛ تراجع ميتا القالب بها.')); return; }
    void act(async () => {
      await createTemplate(draft.wabaId, { name: draft.name, language: draft.language, category: draft.category, components: templateComponents(draft) });
      setDraft(null);
    }, t('Sent to Meta for review. Its status updates here.', 'أُرسل إلى ميتا للمراجعة، وتتحدث حالته هنا.'));
  };

  const mayRefresh = capability.templateManagementEnabled || capability.templateSendingEnabled;
  const createReason = !capability.templateManagementEnabled ? t('Template management is off here.', 'إدارة القوالب متوقفة هنا.')
    : accounts.length === 0 ? t('Connect an official line first.', 'اربط خطاً رسمياً أولاً.') : undefined;
  const startDraft = () => setDraft({ wabaId: accounts[0]?.waba_id ?? '', name: '', category: 'UTILITY', language: 'ar', header: '', body: '', examples: [], footer: '', buttons: [] });
  const useReason = (tpl: CloudTemplate) => (tpl.status === 'APPROVED' ? undefined : t('Only approved templates can be sent.', 'يُرسل القالب المعتمد فقط.'));
  /** Opens New broadcast with this template picked (Broadcasts reads template and lang). */
  const useTemplate = (tpl: CloudTemplate) => navigate(`/settings/whatsapp?${new URLSearchParams({ tab: 'broadcasts', template: tpl.name, lang: tpl.language })}`);

  const columns: DataColumn<Row>[] = [
    // The name and the first line of the message share one cell, so a row reads «what it is and what it says».
    { key: 'name', label: t('Template', 'القالب'), kind: 'text', primary: true, phone: 'title', value: (r) => r.name,
      render: (r) => (
        <span className="grid min-w-0 gap-0.5">
          <bdi dir="ltr" className="truncate font-bold">{r.name}</bdi>
          {r.rejected_reason
            ? <span className="truncate text-sm text-(--standard-danger)">{t('Meta\'s reason', 'سبب ميتا')}: {rejectionLabel(r.rejected_reason, ar)}</span>
            : <span className="truncate text-sm font-medium text-(--standard-earth)" dir="auto" title={r.preview}>{r.preview}</span>}
        </span>
      ) },
    { key: 'language', label: t('Language', 'اللغة'), kind: 'text', phone: 'fact', value: (r) => languageName(r.language, ar) },
    { key: 'category', label: t('Kind', 'النوع'), kind: 'text', phone: 'fact', value: (r) => categoryLabel(r.category, ar) },
    { key: 'status', label: t('Meta status', 'حالة ميتا'), kind: 'status', phone: 'chip', value: (r) => ({ label: statusLabel(r.status, ar), tone: statusTone(r.status) }) },
  ];
  // «Use» sits in the template's sheet, where a template that is not approved yet shows why it can't be sent.
  const rowActions = (r: Row): DataRowAction[] => [
    ...(canManage && capability.templateManagementEnabled ? [{ key: 'delete', label: t('Delete', 'حذف'), icon: <Trash2 size={18} />, opensDialog: true, onClick: () => setRemoving(all.find((tpl) => tpl.template_id === r.template_id) ?? r) }] : []),
  ];

  const view = viewing ? templateParts(viewing) : null;

  return (
    <section className="max-w-6xl" dir={ar ? 'rtl' : 'ltr'} aria-label="WhatsApp templates">
      <Panel
        title={t('Message templates', 'قوالب الرسائل')} hintInHelp
        hint={t('Approved templates open conversations, follow up after 24 hours and go out in broadcasts. Meta reviews each one, usually within a day.',
          'القوالب المعتمدة تبدأ المحادثات وتتابع بعد 24 ساعة وتُرسل في الرسائل الجماعية. تراجع ميتا كل قالب، غالباً خلال يوم.')}
        actions={
          <>
            <Button tone="quiet" busy={busy} disabledReason={mayRefresh ? undefined : t('Templates are off here.', 'القوالب متوقفة هنا.')}
              icon={<RefreshCw size={18} />} onClick={() => void act(refreshTemplates, t('Refreshed from Meta.', 'حُدّثت من ميتا.'))}>{t('Refresh', 'تحديث')}</Button>
            {canManage && <Button tone="secondary" disabledReason={draft ? t('Finish the open template first.', 'أكمل القالب المفتوح أولاً.') : createReason}
              icon={<Plus size={18} />} onClick={startDraft}>{t('New template', 'قالب جديد')}</Button>}
          </>
        }
      >
        {!capability.templateManagementEnabled && (
          <p role="status" className="mb-3 rounded-xl bg-sand/40 px-3 py-2 text-sm text-(--standard-earth)">{t('Template management is off here; the list is the last copy from Meta.', 'إدارة القوالب متوقفة هنا؛ القائمة آخر نسخة من ميتا.')}</p>
        )}
        {error && <p role="alert" className="mb-3 rounded-xl bg-(--standard-danger-surface) px-3 py-2 text-sm text-(--standard-danger)">{error}</p>}
        {notice && <p role="status" className="mb-3 rounded-xl bg-(--standard-success-surface) px-3 py-2 text-sm text-(--standard-success)">{notice}</p>}

        {draft && (
          <div className="mb-5 grid gap-4 rounded-2xl border border-sand/70 p-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <div className="grid min-w-0 content-start gap-3">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {accounts.length > 7 ? (
                  <SearchPicker label={t('Account', 'الحساب')} recentKey="whatsapp-template-account" value={draft.wabaId}
                    options={accounts.map((a) => ({ value: a.waba_id, label: a.verified_name ?? a.session_name, keywords: a.waba_id }))}
                    onChange={(wabaId) => setDraft({ ...draft, wabaId })} />
                ) : (
                  <Captioned caption={t('Account', 'الحساب')}>
                    <ChoiceButtons label={t('Account', 'الحساب')} value={draft.wabaId}
                      options={accounts.map((a) => ({ value: a.waba_id, label: a.verified_name ?? a.session_name }))}
                      onChange={(wabaId) => setDraft({ ...draft, wabaId })} />
                  </Captioned>
                )}
                <TextField label={t('Name for Meta', 'الاسم لدى ميتا')} required dir="ltr" value={draft.name}
                  hint={<bdi dir="ltr">a-z 0-9 _</bdi>}
                  onChange={(value) => setDraft({ ...draft, name: value.toLowerCase().replace(/[^a-z0-9_]/g, '_') })} />
                <Captioned caption={t('Kind', 'النوع')}>
                  <ChoiceButtons label={t('Kind', 'النوع')} value={draft.category}
                    options={[
                      { value: 'UTILITY', label: t('Service', 'خدمة') },
                      { value: 'MARKETING', label: t('Marketing', 'تسويق') },
                    ]}
                    onChange={(category) => setDraft({ ...draft, category: category as Draft['category'] })} />
                </Captioned>
                <Captioned caption={t('Language', 'اللغة')}>
                  <ChoiceButtons label={t('Language', 'اللغة')} value={draft.language}
                    options={[{ value: 'ar', label: 'العربية' }, { value: 'en', label: 'English' }]}
                    onChange={(language) => setDraft({ ...draft, language: language as Draft['language'] })} />
                </Captioned>
              </div>
              <TextField label={t('Message', 'الرسالة')} required textarea rows={4} maxLength={1024} value={draft.body}
                hint={t('{{1}}, {{2}} for values that change', '{{1}} و{{2}} للقيم المتغيرة')}
                onChange={(body) => setDraft({ ...draft, body })} />
              {params > 0 && (
                <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                  {Array.from({ length: params }, (_, i) => (
                    <TextField key={i} required label={t(`Example for {{${i + 1}}}`, `مثال لـ {{${i + 1}}}`)} value={draft.examples[i] ?? ''}
                      onChange={(value) => { const examples = [...draft.examples]; examples[i] = value; setDraft({ ...draft, examples }); }} />
                  ))}
                </div>
              )}
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <TextField label={t('Title', 'العنوان')} optional maxLength={60} value={draft.header} onChange={(header) => setDraft({ ...draft, header })} />
                <TextField label={t('Footer', 'التذييل')} optional maxLength={60} value={draft.footer} onChange={(footer) => setDraft({ ...draft, footer })} />
              </div>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                {[0, 1, 2].map((i) => (
                  <TextField key={i} label={t(`Reply button ${i + 1}`, `زر رد ${i + 1}`)} optional maxLength={25} value={draft.buttons[i] ?? ''}
                    onChange={(value) => { const buttons = [...draft.buttons]; buttons[i] = value; setDraft({ ...draft, buttons }); }} />
                ))}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button busy={busy} icon={<Send size={18} />} onClick={submit}>{t('Send for review', 'إرسال للمراجعة')}</Button>
                <Button tone="secondary" onClick={() => setDraft(null)}>{t('Cancel', 'إلغاء')}</Button>
              </div>
            </div>
            <div className="grid min-w-0 content-start gap-1.5">
              <span className="text-sm font-bold text-(--standard-earth)">{t('How the customer sees it', 'كما يراه العميل')}</span>
              <MessagePreview header={draft.header} body={draft.body} footer={draft.footer} buttons={draft.buttons.map((b) => b.trim()).filter(Boolean)}
                rtl={draft.language === 'ar'} emptyText={t('Your message shows here.', 'تظهر رسالتك هنا.')} />
            </div>
          </div>
        )}

        {templates !== null && all.length === 0 ? (
          <EmptyLine message={t('No templates yet', 'لا توجد قوالب بعد')}
            action={canManage ? { label: t('New template', 'قالب جديد'), onClick: startDraft, disabledReason: createReason } : undefined} />
        ) : (
          <div className="grid gap-3">
            <KeyFigures label={t('Templates by Meta status', 'القوالب حسب حالة ميتا')} selected={figure}
              onSelect={(key) => setFigure(key === figure ? 'all' : key as Figure)}
              items={[
                { key: 'all', label: t('All', 'الكل'), value: templates ? counts.all : undefined,
                  hint: lastSync ? `${t('Checked', 'آخر تحديث')} ${checkedAt(lastSync, ar)}` : undefined },
                { key: 'approved', label: t('Approved', 'معتمدة'), value: templates ? counts.approved : undefined },
                { key: 'review', label: t('In review', 'قيد المراجعة'), value: templates ? counts.review : undefined },
                { key: 'stopped', label: t('Rejected or stopped', 'مرفوضة أو موقوفة'), value: templates ? counts.stopped : undefined, tone: counts.stopped > 0 ? 'danger' : 'default' },
              ]} />
            <ListControls
              search={search} onSearchChange={setSearch}
              searchLabel={t('Search templates', 'بحث في القوالب')} searchPlaceholder={t('Name or words', 'الاسم أو كلمات من الرسالة')}
              quickFilters={presentKinds.length > 1 ? presentKinds.map((k) => ({ key: k, label: categoryLabel(k, ar) })) : []}
              activeFilters={kinds} onActiveFiltersChange={setKinds}
              outsideFiltersOn={figure === 'all' ? 0 : 1}
              totalShownElsewhere
              resultCount={rows.length}
              onClearFilters={() => { setSearch(''); setKinds([]); setFigure('all'); }} />
            <DataList rows={rows} columns={columns} onOpen={(r) => setViewing(r)} openCue rowActions={narrow ? undefined : rowActions}
              filtered={figure !== 'all' || kinds.length > 0 || query !== ''} totalShownElsewhere autoMore={false}
              resetKey={`${figure}|${kinds.join(',')}|${query}`} />
          </div>
        )}
      </Panel>

      <Overlay open={viewing !== null} onClose={() => setViewing(null)} title={viewing?.name ?? ''}
        primary={viewing && canBroadcast ? { label: t('Use in a broadcast', 'استخدام في رسالة جماعية'), onClick: () => useTemplate(viewing), disabledReason: useReason(viewing) } : undefined}
        secondary={{ label: t('Close', 'إغلاق'), onClick: () => setViewing(null) }}>
        {viewing && view && (
          <div className="grid gap-3" dir={ar ? 'rtl' : 'ltr'}>
            <div className="flex flex-wrap items-center gap-2 text-sm text-(--standard-earth)">
              <StatusChip tone={statusTone(viewing.status)}>{statusLabel(viewing.status, ar)}</StatusChip>
              <span>{languageName(viewing.language, ar)}</span>
              <span aria-hidden="true">·</span>
              <span>{categoryLabel(viewing.category, ar)}</span>
              {viewing.quality_score && <><span aria-hidden="true">·</span><span>{t('Quality', 'الجودة')}: {qualityLabel(viewing.quality_score, ar)}</span></>}
            </div>
            {viewing.rejected_reason && <p className="rounded-xl bg-(--standard-danger-surface) px-3 py-2 text-sm text-(--standard-danger)">{t('Meta\'s reason', 'سبب ميتا')}: {rejectionLabel(viewing.rejected_reason, ar)}</p>}
            <MessagePreview {...view} rtl={viewing.language.startsWith('ar')} emptyText="—" />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-(--standard-earth)">{t('Checked with Meta', 'آخر تحديث من ميتا')} {formatFull(new Date(viewing.synced_at), new Date(), ar ? 'ar' : 'en')}</p>
              {/* On a phone a row has no buttons of its own, so delete sits here; the sheet closes before the question opens (one pop-up at a time). */}
              {canManage && capability.templateManagementEnabled && (
                <Button tone="quiet" icon={<Trash2 size={18} />} onClick={() => { const tpl = viewing; setViewing(null); setRemoving(all.find((x) => x.template_id === tpl.template_id) ?? tpl); }}>{t('Delete template', 'حذف القالب')}</Button>
              )}
            </div>
          </div>
        )}
      </Overlay>

      <ConfirmAction
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title={removing ? t(`Delete the template ${removing.name} (${languageName(removing.language, false)}) at Meta?`, `حذف القالب ${removing.name} (${languageName(removing.language, true)}) لدى ميتا؟`) : ''}
        consequence={['APPROVED', 'PAUSED', 'DISABLED'].includes(removing?.status ?? '') // approved at some point
          ? t('Meta removes it for every line on this account. Scheduled broadcasts and flows that use it will fail to send. The name of an approved template cannot be used again for 30 days.',
            'تحذفه ميتا من كل خطوط هذا الحساب. ستفشل الرسائل الجماعية المجدولة والمسارات التي تستخدمه، ولا يمكن استخدام اسم قالب معتمد مرة أخرى قبل 30 يوماً.')
          : t('Meta removes it for every line on this account. It is not approved now, so nothing can send it. If it was approved before an edit, its name cannot be used again for 30 days.',
            'تحذفه ميتا من كل خطوط هذا الحساب. ليس معتمداً الآن، فلا يُرسَل به شيء. إن كان معتمداً قبل تعديله، فلا يمكن استخدام اسمه مرة أخرى قبل 30 يوماً.')}
        actionLabel={t('Delete template', 'حذف القالب')}
        onConfirm={async () => {
          if (!removing) return;
          try { await deleteTemplate(removing); } catch (err) { throw asUserFacing(err); }
          setError(null);
          setNotice(t('Deleted.', 'حُذف.'));
          await reload();
        }}
      />
    </section>
  );
}
