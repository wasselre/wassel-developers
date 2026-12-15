/**
 * /m/packages: «الحزم». One request asks for a whole package — the idea, its words, its design and its brochure — and
 * each part goes to its own studio and keeps its own approval (docs/marketing/content.md). The list shows every
 * package of the chosen client and project with each part's state; a row opens in place with its parts, what is
 * waiting for whom, and the package's actions.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useHas } from '@/lib/access/useAccess';
import { useMarketingClient } from '@/lib/marketingClients';
import { contentApi, type NewPackage, type PackagePart, type PackageRow, type StylesOverview } from '@/lib/marketingContent/api';
import { failureText, packageState, partState, PART_NAMES, when, type PartStage } from '@/lib/marketingContent/words';
import { POST_GOALS } from '@/lib/studioWriter/core';
import { Button } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { StatusChip } from '@/components/ui/standard/Chips';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { FormRow, TextField } from '@/components/ui/standard/Field';
import { KeyFigures } from '@/components/ui/standard/KeyFigure';
import { Overlay } from '@/components/ui/standard/Overlay';
import { MultiSelectField, SelectField } from '@/components/ui/standard/SelectField';
import { EmptyState, FailedState, LoadingShapes, NoAccessState } from '@/components/ui/standard/States';
import { StandardLink } from '@/components/ui/standard/Link';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { useAiCostConfirm } from '@/components/AiCostConfirm';
import { MarketingPageHead } from '../MarketingPageHead';
import { useStudio } from '../StudioWorkspace';
import { useLoad } from '../studio/common';
import { OutdatedLine } from './OutdatedLine';
import './content.css';

type Filter = 'all' | 'attention' | 'review' | 'done';
const EMPTY: NewPackage = { project_id: '', title: '', idea: '', parts: ['text', 'design'], goals: [], purpose: 'paid' };

export function PackagesPage() {
  const s = useStudio();
  const lang = useStandardLanguage();
  const ar = lang === 'ar';
  const t = (a: string, e: string) => (ar ? a : e);
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const { clientId } = useMarketingClient();
  const canView = useHas('marketing', 'content.packages_view');
  const canMake = useHas('marketing', 'content.package_make');
  const canStyles = useHas('marketing', 'content.styles_view');
  const list = useLoad(() => (canView ? contentApi.packages(clientId, s.project || null) : Promise.resolve(null)), [canView, clientId, s.project]);
  const styles = useLoad(() => (canStyles ? contentApi.styles(clientId) : Promise.resolve(null)), [canStyles, clientId]);
  const reload = useRef(() => { void list.reload(); });
  reload.current = () => { void list.reload(); };
  useEffect(() => contentApi.subscribe(() => reload.current()), []);

  const [filter, setFilter] = useState<Filter>('all');
  const openId = params.get('open');
  const setOpen = (id: string | null) => setParams((old) => {
    const next = new URLSearchParams(old);
    if (id) next.set('open', id); else next.delete('open');
    return next;
  }, { replace: true });

  const [asking, setAsking] = useState(false);
  const [draft, setDraft] = useState<NewPackage>({ ...EMPTY, project_id: s.project });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const [archiving, setArchiving] = useState<PackageRow | null>(null);
  const { confirmCost, costDialog } = useAiCostConfirm();

  const rows = useMemo(() => list.data ?? [], [list.data]);
  const stageOf = (p: PackageRow): PartStage => packageState(p, lang).stage;
  const counts = useMemo(() => ({
    all: rows.length,
    attention: rows.filter((p) => stageOf(p) === 'attention').length,
    review: rows.filter((p) => stageOf(p) === 'review').length,
    done: rows.filter((p) => stageOf(p) === 'done').length,
  }), [rows]); // eslint-disable-line react-hooks/exhaustive-deps
  // Packages that need a person come first (L1.3), then the newest.
  const order: Record<PartStage, number> = { attention: 0, review: 1, working: 2, idle: 2, done: 3 };
  const shown = rows
    .filter((p) => filter === 'all' || stageOf(p) === filter)
    .sort((a, b) => order[stageOf(a)] - order[stageOf(b)] || b.updated_at.localeCompare(a.updated_at));

  const projectOptions = s.data.projects.map((p) => ({ value: p.id, label: p.project_name ?? t('مشروع بلا اسم', 'Unnamed project') }));
  const goalOptions = POST_GOALS.map((g) => ({ value: g.key, label: ar ? g.label_ar : g.label_en }));
  const wantsWords = draft.parts.includes('text');
  const askReason = !draft.project_id ? t('اختر المشروع.', 'Choose the project.')
    : !draft.title.trim() ? t('اكتب عنوانًا للطلب.', 'Give the request a title.')
      : !draft.parts.length ? t('اختر ما تحتاجه.', 'Choose what you need.')
        : wantsWords && !draft.goals.length ? t('اختر هدفًا واحدًا على الأقل للكلمات.', 'Choose at least one goal for the words.')
          : undefined;

  const openAsk = () => { setDraft({ ...EMPTY, project_id: s.project }); setError(''); setAsking(true); };
  async function ask() {
    // The package starts AI work: its likely cost is shown first (docs/ai-billing.md), for its largest part.
    const feature = draft.parts.includes('brochure') && draft.parts.length === 1 ? 'brochure_design' : draft.parts.includes('design') ? 'image_design' : 'studio_writer';
    // The cost question is a pop-up of its own: the request steps aside for it and comes back, as typed, if the cost is
    // declined or the request is refused.
    setAsking(false);
    if (!await confirmCost({ feature, units: draft.parts.length, what: { ar: `حزمة «${draft.title.trim()}».`, en: `The package "${draft.title.trim()}".` } })) { setAsking(true); return; }
    setBusy(true); setError('');
    try {
      const parts: PackagePart[] = draft.parts.includes('design') && !draft.parts.includes('text') ? ['text', ...draft.parts] : draft.parts;
      const made = await contentApi.createPackage({ ...draft, parts, title: draft.title.trim(), idea: draft.idea?.trim() || undefined });
      setFilter('all');
      await list.reload();
      setOpen(made.id);
    } catch (e) {
      setError(failureText(e, lang, ['لم يُرسل الطلب. ما كتبته ما زال هنا؛ أعد المحاولة.', 'The request was not sent. What you wrote is still here; try again.']));
      setAsking(true);
    } finally { setBusy(false); }
  }
  async function act(work: () => Promise<unknown>, fallback: [string, string]) {
    setBusy(true);
    try { await work(); setFailure(null); await list.reload(); }
    catch (e) { setFailure((old) => ({ message: failureText(e, lang, fallback), attempt: (old?.attempt ?? 0) + 1 })); }
    finally { setBusy(false); }
  }

  const head = (
    <MarketingPageHead title={t('الحزم', 'Packages')}
      help={t('اطلب الحزمة مرة واحدة: الفكرة والكلمات والتصميم والبروشور. يذهب كل جزء إلى مكانه ويُعتمد وحده، وتتابع هنا أين وصل كل جزء.',
        'Ask for the package once: the idea, its words, its design and its brochure. Each part goes to its own studio and is approved on its own; follow every part here.')}
      primary={canMake ? { label: t('طلب حزمة', 'Request a package'), onClick: openAsk } : undefined}
      refresh={{ onClick: () => void list.reload(), busy: list.loading }} />
  );

  if (!canView) return <div className="mw-page mct-page">{head}<NoAccessState message={t('عرض الحزم يحتاج صلاحية «عرض الحزم».', 'Viewing packages needs the View packages permission.')} /></div>;

  return (
    <div className="mw-page mct-page">
      {head}
      <OutdatedLine />
      {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onClose={() => setFailure(null)} />}
      {list.error && !list.data ? <FailedState message={t('تعذّر تحميل الحزم.', 'The packages could not be loaded.')} onRetry={list.retry} attempt={list.attempt} />
        : !list.data ? <LoadingShapes variant="list" />
          : rows.length === 0
            ? <EmptyState message={canMake ? t('لا حزم بعد. اطلب أول حزمة من «طلب حزمة»، وستظهر هنا مع حال كل جزء منها.', 'No packages yet. Use Request a package, and it shows here with each part’s state.')
              : t('لا حزم بعد. حين يطلب أحد الفريق حزمة تظهر هنا مع حال كل جزء منها.', 'No packages yet. When someone on the team requests one, it shows here with each part’s state.')} />
            : (
              <>
                <KeyFigures label={t('أرقام الحزم', 'Package figures')} selected={filter} onSelect={(k) => setFilter(k === filter ? 'all' : k as Filter)}
                  items={[
                    { key: 'all', label: t('الكل', 'All'), value: counts.all },
                    { key: 'attention', label: t('تحتاج انتباهك', 'Need you'), value: counts.attention, tone: counts.attention ? 'danger' : 'default' },
                    { key: 'review', label: t('بانتظار المراجعة', 'Waiting for review'), value: counts.review },
                    { key: 'done', label: t('اكتملت', 'Complete'), value: counts.done },
                  ]} />
                {shown.length === 0
                  ? <p className="mct-note">{t('لا حزم في هذه الخانة.', 'No packages in this box.')}</p>
                  : (
                    <ul className="mct-list" aria-label={t('الحزم', 'Packages')}>
                      {shown.map((p) => (
                        <PackageItem key={p.id} p={p} open={openId === p.id} onToggle={() => setOpen(openId === p.id ? null : p.id)}
                          styles={styles.data} canMake={canMake} busy={busy} search={location.search}
                          onAdvance={(stylesPicked) => void (async () => {
                            if (!stylesPicked && !await confirmCost({ feature: p.parts.includes('design') ? 'image_design' : p.parts.includes('brochure') ? 'brochure_design' : 'studio_writer', units: 1,
                              what: { ar: `إكمال حزمة «${p.title}».`, en: `Moving the package "${p.title}" on.` } })) return;
                            await act(() => contentApi.advancePackage(p.id, stylesPicked), stylesPicked
                              ? ['لم يُحفظ النمط. أعد المحاولة.', 'The style was not saved. Try again.']
                              : ['لم تكتمل الحزمة. أعد المحاولة.', 'The package did not move on. Try again.']);
                          })()}
                          onArchive={() => setArchiving(p)} />
                      ))}
                    </ul>
                  )}
              </>
            )}

      <Overlay open={asking} onClose={() => { if (!busy) setAsking(false); }} title={t('طلب حزمة', 'Request a package')}
        primary={{ label: t('إرسال الطلب', 'Send the request'), onClick: ask, busy, disabledReason: askReason }}
        secondary={{ label: t('إلغاء', 'Cancel'), onClick: () => setAsking(false), initialFocus: true }}>
        <FormRow>
          <SelectField label={t('المشروع *', 'Project *')} value={draft.project_id} options={projectOptions} onChange={(v) => setDraft({ ...draft, project_id: v })} />
          <TextField label={t('العنوان *', 'Title *')} value={draft.title} onChange={(v) => setDraft({ ...draft, title: v })} maxLength={200}
            placeholder={t('مثال: المرحلة الثانية', 'e.g. Phase two')} />
        </FormRow>
        <TextField label={t('الفكرة', 'The idea')} textarea rows={3} value={draft.idea ?? ''} onChange={(v) => setDraft({ ...draft, idea: v })} maxLength={2000} optional
          hint={t('ما تريد أن يشعر به من يرى المادة أو يعرفه، بجملة أو جملتين.', 'What the viewer should feel or learn, in a sentence or two.')} />
        <Choice label={t('ما تحتاجه *', 'What you need *')}>
          <ChoiceButtons multiple label={t('ما تحتاجه', 'What you need')} value={draft.parts}
            options={(['text', 'design', 'brochure'] as PackagePart[]).map((k) => ({ value: k, label: t(...PART_NAMES[k]) }))}
            onChange={(v) => setDraft({ ...draft, parts: v as PackagePart[] })} />
        </Choice>
        {draft.parts.includes('design') && !draft.parts.includes('text') && (
          <p className="mct-note">{t('التصميم يُبنى على كلمات معتمدة، فستُكتب الكلمات أولًا.', 'A design is built on approved words, so the words are written first.')}</p>
        )}
        {(wantsWords || draft.parts.includes('design')) && (
          <FormRow>
            <MultiSelectField label={t('الأهداف *', 'Goals *')} value={draft.goals} options={goalOptions} onChange={(v) => setDraft({ ...draft, goals: v })} />
            <Choice label={t('النشر', 'Publishing')}>
              <ChoiceButtons label={t('النشر', 'Publishing')} value={draft.purpose ?? 'paid'}
                options={[{ value: 'paid', label: t('إعلان ممول', 'Paid ad') }, { value: 'organic', label: t('منشور عادي', 'Organic post') }]}
                onChange={(v) => setDraft({ ...draft, purpose: v as 'paid' | 'organic' })} />
            </Choice>
          </FormRow>
        )}
        <p className="mct-note">{t('تُكتب الكلمات بنمط العميل المعتاد فور الإرسال، ويُرسم التصميم تلقائيًا بعد اعتمادها. تغيير نمط جزء لم يبدأ بعد يحفظه فقط، ويبدأ العمل حين تضغط «شغّل الأجزاء المتوقفة».',
          'The words are written in the client’s default style as soon as you send, and the design is drawn by itself once they are approved. Changing the style of a part that has not started only saves it; work starts when you press "Restart the held parts".')}</p>
        {error && <p className="mct-error" role="alert">{error}</p>}
      </Overlay>

      <ConfirmAction open={Boolean(archiving)} onClose={() => setArchiving(null)} title={t('أرشفة الحزمة', 'Archive the package')}
        consequence={t('تختفي الحزمة من القائمة. أجزاؤها تبقى في الكاتب والمصمم والبروشورات، وأي تنبيه كانت تجيب عنه يعود بانتظار قرار.',
          'The package leaves the list. Its parts stay in the writer, designer and brochures, and any warning it was answering waits for a decision again.')}
        actionLabel={t('أرشفة الحزمة', 'Archive the package')}
        onConfirm={async () => {
          const p = archiving; if (!p) return;
          await contentApi.archivePackage(p.id);
          setArchiving(null); setOpen(null); await list.reload();
        }} />
      {costDialog}
    </div>
  );
}

/** ChoiceButtons names its group for a screen reader only; a form shows the same words above it (P7.7). */
function Choice({ label, children }: { label: string; children: ReactNode }) {
  return <div className="mct-choice"><span className="standard-field__label" aria-hidden="true">{label}</span>{children}</div>;
}

function PackageItem({ p, open, onToggle, styles, canMake, busy, search, onAdvance, onArchive }: {
  p: PackageRow; open: boolean; onToggle: () => void; styles: StylesOverview | null; canMake: boolean; busy: boolean; search: string;
  onAdvance: (styles?: Partial<Record<'writing_profile_id' | 'design_profile_id' | 'brochure_profile_id', string>>) => void; onArchive: () => void;
}) {
  const lang = useStandardLanguage();
  const ar = lang === 'ar';
  const t = (a: string, e: string) => (ar ? a : e);
  const Chevron = ar ? ChevronLeft : ChevronRight;
  const state = packageState(p, lang);
  const parts = p.parts.map((part) => ({ part, ...partState(p, part, lang) }));
  const id = `mct-pkg-${p.id}`;
  const styleName = (kind: 'writing' | 'design' | 'brochure', sid: string | null) => {
    const row = styles?.[kind].find((x) => x.id === sid);
    return row ? (ar ? row.name_ar : row.name_en) || row.name_ar : sid ? t('نمط آخر', 'Another style') : t('النمط القياسي', 'The standard style');
  };
  const choices = (kind: 'writing' | 'design' | 'brochure') => (styles?.[kind] ?? [])
    .filter((x) => x.client_id === p.client_id && x.status === 'approved')
    .map((x) => ({ value: x.id, label: (ar ? x.name_ar : x.name_en) || x.name_ar }));
  const field: Record<'writing' | 'design' | 'brochure', 'writing_profile_id' | 'design_profile_id' | 'brochure_profile_id'> = {
    writing: 'writing_profile_id', design: 'design_profile_id', brochure: 'brochure_profile_id',
  };
  const kindOf: Record<PackagePart, 'writing' | 'design' | 'brochure'> = { text: 'writing', design: 'design', brochure: 'brochure' };
  // A style is chosen before its part exists (the words: while still at the brief); a started part keeps its own.
  const notStarted = (part: PackagePart) => (part === 'text' ? !p.card || p.card.step === 'brief' : part === 'design' ? !p.design : !p.brochure);
  const stuck = parts.some((x) => x.stage === 'attention') || (p.attention?.length ?? 0) > 0 || parts.some((x) => !x.href && x.stage === 'idle');

  return (
    <li>
      <button type="button" className="mct-row" aria-expanded={open} aria-controls={id} onClick={onToggle}>
        <span className="mct-row__main">
          <span className="mct-row__title" title={p.title}>{p.title}</span>
          <span className="mct-row__sub">
            {[p.project_name, parts.map((x) => `${t(...PART_NAMES[x.part])}: ${x.label}`).join(' · ')].filter(Boolean).join(' — ')}
          </span>
        </span>
        <span className="mct-row__side">
          {p.replaces && <span className="mct-kind">{t('تحديث', 'Update')}</span>}
          <StatusChip tone={state.tone}>{state.label}</StatusChip>
          <Chevron className="mct-row__go" aria-hidden size={20} />
        </span>
      </button>
      {open && (
        <div className="mct-detail" id={id}>
          {(p.attention?.length ?? 0) > 0 && (
            <ul className="mct-notes" aria-label={t('ما يوقف الحزمة', 'What holds the package')}>
              {p.attention!.map((a) => <li key={`${a.part}-${a.code}`}>{t(...PART_NAMES[a.part])}: {ar ? a.ar : a.en}</li>)}
            </ul>
          )}
          <ul className="mct-parts">
            {parts.map((x) => (
              <li key={x.part} className="mct-part">
                <div className="mct-part__row">
                  <h3>{t(...PART_NAMES[x.part])}</h3>
                  <StatusChip tone={x.tone}>{x.label}</StatusChip>
                </div>
                {canMake && choices(kindOf[x.part]).length > 0 && notStarted(x.part)
                  ? <SelectField label={t('النمط', 'Style')} value={p[field[kindOf[x.part]]] ?? ''} options={choices(kindOf[x.part])}
                    onChange={(v) => onAdvance({ [field[kindOf[x.part]]]: v })} disabled={busy} />
                  : <p className="mct-note">{t('النمط', 'Style')}: {styleName(kindOf[x.part], p[field[kindOf[x.part]]])}</p>}
                {x.part === 'design' && !p.design && p.card && p.card.step !== 'approved' && (
                  <p className="mct-note">{t('يُرسم التصميم بعد اعتماد الكلمات.', 'The design is drawn once the words are approved.')}</p>
                )}
                {x.href && <StandardLink to={`${x.href}${search}`} tap>{t('فتح', 'Open')} {t(...PART_NAMES[x.part])}</StandardLink>}
              </li>
            ))}
          </ul>
          <dl className="mct-facts">
            {p.idea && <div><dt>{t('الفكرة', 'Idea')}</dt><dd>{p.idea}</dd></div>}
            {p.goals.length > 0 && <div><dt>{t('الأهداف', 'Goals')}</dt><dd>{p.goals.map((g) => { const goal = POST_GOALS.find((x) => x.key === g); return goal ? (ar ? goal.label_ar : goal.label_en) : g; }).join('، ')}</dd></div>}
            {p.replaces?.note && <div><dt>{t('سبب التحديث', 'Why the update')}</dt><dd>{p.replaces.note}</dd></div>}
            <div><dt>{t('طُلبت', 'Requested')}</dt><dd>{when(p.created_at, lang)}</dd></div>
          </dl>
          {(canMake || p.content_id) && (
            <div className="mct-actions">
              {canMake && <Button tone="secondary" busy={busy && stuck} onClick={() => onAdvance()}
                disabledReason={busy ? t('انتظر حتى ينتهي الإجراء الحالي.', 'Wait for the current action to finish.')
                  : !stuck ? t('لا جزء متوقف الآن؛ كل جزء يتقدم وحده.', 'Nothing is held now; each part moves on by itself.') : undefined}>
                {t('شغّل الأجزاء المتوقفة', 'Restart the held parts')}
              </Button>}
              {canMake && <Button tone="quiet" onClick={onArchive} disabledReason={busy ? t('انتظر حتى ينتهي الإجراء الحالي.', 'Wait for the current action to finish.') : undefined}>
                {t('أرشفة الحزمة', 'Archive the package')}
              </Button>}
              {p.content_id && <StandardLink to={`/m/content/${p.content_id}${search}`} tap>{t('فتح المادة', 'Open the post')}</StandardLink>}
            </div>
          )}
        </div>
      )}
    </li>
  );
}
