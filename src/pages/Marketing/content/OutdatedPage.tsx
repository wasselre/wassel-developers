/**
 * /m/outdated: «مواد قديمة». When a unit's price changes or the last available unit of a type is sold, every approved
 * post, words, design, brochure and campaign of that project is flagged here (docs/marketing/content.md). For each,
 * one press prepares the update — a package that remakes it on the project's facts as they are now, in its client's
 * styles — and the update waits for approval like any work; once approved the warning closes by itself. A person may
 * instead record that the material still holds (with why) or is no longer used.
 */
import { useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useHas } from '@/lib/access/useAccess';
import { useMarketingClient } from '@/lib/marketingClients';
import { contentApi, type FlagState, type MaterialFlag } from '@/lib/marketingContent/api';
import { failureText, flagReason, FLAG_STATES, KIND_NAMES, when } from '@/lib/marketingContent/words';
import { ActionsMenu } from '@/components/ui/standard/ActionsMenu';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { Switch, TextField } from '@/components/ui/standard/Field';
import { KeyFigures } from '@/components/ui/standard/KeyFigure';
import { Overlay } from '@/components/ui/standard/Overlay';
import { MultiSelectField } from '@/components/ui/standard/SelectField';
import { POST_GOALS } from '@/lib/studioWriter/core';
import { WriterError } from '@/lib/studioWriter/client';
import { EmptyState, FailedState, LoadingShapes, NoAccessState } from '@/components/ui/standard/States';
import { StandardLink } from '@/components/ui/standard/Link';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { useAiCostConfirm } from '@/components/AiCostConfirm';
import { MarketingPageHead } from '../MarketingPageHead';
import { useStudio } from '../StudioWorkspace';
import { useLoad } from '../studio/common';
import './content.css';

type Box = 'open' | 'working' | 'closed';
const BOX_OF: Record<FlagState, Box> = { open: 'open', preparing: 'working', ready: 'working', updated: 'closed', still_true: 'closed', dismissed: 'closed' };

export function OutdatedPage() {
  const s = useStudio();
  const lang = useStandardLanguage();
  const ar = lang === 'ar';
  const t = (a: string, e: string) => (ar ? a : e);
  const location = useLocation();
  const navigate = useNavigate();
  const { clientId } = useMarketingClient();
  const canView = useHas('marketing', 'content.outdated_view');
  const canUpdate = useHas('marketing', 'content.outdated_update');
  // A post's «still holds» is its facts check, which its own page gives to content.recheck alone.
  const canRecheck = useHas('marketing', 'content.recheck');
  const read = useLoad(() => (canView ? contentApi.flags(clientId, s.project || null, false) : Promise.resolve(null)), [canView, clientId, s.project]);
  const [box, setBox] = useState<Box>('open');
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const [holding, setHolding] = useState<MaterialFlag | null>(null);
  const [why, setWhy] = useState('');
  const [whyError, setWhyError] = useState('');
  const [dropping, setDropping] = useState<MaterialFlag | null>(null);
  // One price change flags every material of the project: «still holds» can say so once for all of them.
  // Off by default: confirming a fact for other materials is a choice the person makes, with their names in front of them.
  const [forSiblings, setForSiblings] = useState(false);
  // Warnings already settled in this dialog, so a retry after a partial failure sends only the rest.
  const [settled, setSettled] = useState<string[]>([]);
  const { confirmCost, costDialog } = useAiCostConfirm();
  const [goalFor, setGoalFor] = useState<MaterialFlag | null>(null);
  const [goals, setGoals] = useState<string[]>([]);

  const flags = useMemo(() => read.data?.flags ?? [], [read.data]);
  const counts = useMemo(() => ({
    open: flags.filter((f) => BOX_OF[f.state] === 'open').length,
    working: flags.filter((f) => BOX_OF[f.state] === 'working').length,
    closed: flags.filter((f) => BOX_OF[f.state] === 'closed').length,
  }), [flags]);
  const shown = flags.filter((f) => BOX_OF[f.state] === box);
  // Other warnings from the same change that this person may also settle (a post's needs content.recheck).
  const nameOf = (f: MaterialFlag) => f.title?.trim() || t(...KIND_NAMES[f.material_kind]);
  const siblings = holding ? flags.filter((f) => f.id !== holding.id && f.state === 'open' && f.project_id === holding.project_id
    && f.reason === holding.reason && (f.unit_type ?? '') === (holding.unit_type ?? '') && (f.material_kind !== 'post' || canRecheck)) : [];

  async function run(key: string, work: () => Promise<unknown>, fallback: [string, string]) {
    setBusy(key);
    try { await work(); setFailure(null); await read.reload(); return true; }
    catch (e) { setFailure((old) => ({ message: failureText(e, lang, fallback), attempt: (old?.attempt ?? 0) + 1 })); return false; }
    finally { setBusy(null); }
  }
  const prepare = (f: MaterialFlag) => void (async () => {
    // Preparing writes the material again with AI: its likely cost is shown first (docs/ai-billing.md).
    const name = f.title?.trim() || t(...KIND_NAMES[f.material_kind]);
    const feature = f.material_kind === 'brochure' ? 'brochure_design' : f.material_kind === 'words' || f.material_kind === 'post' ? 'studio_writer' : 'image_design';
    if (!await confirmCost({ feature, units: 1, what: { ar: `تحديث «${name}» على أسعار المشروع ووحداته الحالية.`, en: `Updating "${name}" to the project's current prices and units.` } })) return;
    await make(f);
  })();
  // An update is made from the material's saved goal; a material with none (a campaign, an imported post) asks for one.
  async function make(f: MaterialFlag, goals?: string[]) {
    let made: string | null = null, noGoal = false;
    const ok = await run(f.id, async () => {
      try { made = (await contentApi.prepareUpdate(f.id, goals)).package_id; }
      catch (e) { if (e instanceof WriterError && e.code === 'no_goal' && !goals) { noGoal = true; return; } throw e; }
    }, ['لم يُجهَّز التحديث. التنبيه ما زال هنا؛ أعد المحاولة.', 'The update was not prepared. The warning is still here; try again.']);
    if (noGoal) { setGoals([]); setGoalFor(f); return; }
    if (ok && made) navigate(`/m/packages${location.search}${location.search ? '&' : '?'}open=${made}`);
  }

  const head = (
    <MarketingPageHead title={t('مواد تحتاج تحديثًا', 'Outdated materials')}
      help={t('حين يتغيّر سعر وحدة أو تنفد وحدات نوع في مشروع، تظهر هنا كل مادة معتمدة لذلك المشروع: المنشورات والكلمات والتصاميم والبروشورات والحملات. جهّز التحديث بضغطة، ويُعتمد كأي عمل آخر، ثم يُغلق التنبيه وحده.',
        'When a unit’s price changes or a unit type sells out in a project, every approved material of that project shows here: posts, words, designs, brochures and campaigns. Prepare the update with one press; it is approved like any work, then the warning closes by itself.')}
      refresh={{ onClick: () => void read.reload(), busy: read.loading }} />
  );
  if (!canView) return <div className="mw-page mct-page">{head}<NoAccessState message={t('عرض المواد القديمة يحتاج صلاحية «عرض المواد القديمة».', 'Viewing outdated materials needs the View outdated materials permission.')} /></div>;

  return (
    <div className="mw-page mct-page">
      {head}
      {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onClose={() => setFailure(null)} />}
      {read.error && !read.data ? <FailedState message={t('تعذّر تحميل التنبيهات.', 'The warnings could not be loaded.')} onRetry={read.retry} attempt={read.attempt} />
        : !read.data ? <LoadingShapes variant="list" />
          : flags.length === 0
            ? <EmptyState message={t('كل المواد المعتمدة مطابقة لأسعار مشاريعها ووحداتها المتاحة. إن تغيّر سعر أو نفد نوع، تظهر المواد المتأثرة هنا.',
              'Every approved material matches its project’s prices and available units. If a price changes or a type sells out, the affected materials show here.')} />
            : (
              <>
                <KeyFigures label={t('أرقام التنبيهات', 'Warning figures')} selected={box} onSelect={(k) => setBox(k as Box)} items={[
                  { key: 'open', label: t('بانتظار قرار', 'Waiting for a decision'), value: counts.open, tone: counts.open ? 'danger' : 'default' },
                  { key: 'working', label: t('تحديثات قيد العمل', 'Updates in progress'), value: counts.working },
                  { key: 'closed', label: t('حُسمت', 'Settled'), value: counts.closed, hint: t('آخر 300 تنبيه', 'The last 300 warnings') },
                ]} />
                {shown.length === 0
                  ? <p className="mct-note">{box === 'open' ? t('لا شيء بانتظار قرار.', 'Nothing is waiting for a decision.') : t('لا تنبيهات في هذه الخانة.', 'No warnings in this box.')}</p>
                  : (
                    <ul className="mct-list" aria-label={t('مواد تحتاج تحديثًا', 'Outdated materials')}>
                      {shown.map((f) => {
                        const [sa, se, tone] = FLAG_STATES[f.state];
                        const name = f.title?.trim() || t(...KIND_NAMES[f.material_kind]);
                        const reasonBusy = busy ? t('انتظر حتى ينتهي الإجراء الحالي.', 'Wait for the current action to finish.') : undefined;
                        return (
                          <li key={f.id}>
                            <div className="mct-row mct-row--still">
                              <span className="mct-kind">{t(...KIND_NAMES[f.material_kind])}</span>
                              <span className="mct-row__main">
                                <span className="mct-row__title" title={name}>{name}</span>
                                <span className="mct-row__sub">{[f.project_name, flagReason(f, lang), when(f.last_at, lang)].filter(Boolean).join(' · ')}</span>
                                {f.note && <span className="mct-row__sub">{t('السبب', 'Why')}: {f.note}</span>}
                              </span>
                              <span className="mct-row__side">
                                <StatusChip tone={tone}>{t(sa, se)}</StatusChip>
                                {f.state !== 'open' && f.state !== 'preparing' && f.state !== 'ready' ? null : canUpdate && <>
                                  <Button tone="secondary" busy={busy === f.id} disabledReason={f.state === 'ready' ? t('التحديث جاهز للاعتماد؛ بعد اعتماده يُغلق التنبيه، أو يعود إن تغيّرت المادة مرة أخرى.', 'The update is ready for approval; then the warning closes, or comes back if the material changed again.')
                                    : f.state !== 'open' ? t('التحديث قيد التجهيز؛ افتحه لمتابعته.', 'The update is being prepared; open it to follow it.')
                                    : busy && busy !== f.id ? reasonBusy : undefined} onClick={() => prepare(f)}>
                                    {t('جهّز التحديث', 'Prepare the update')}
                                  </Button>
                                  <ActionsMenu compact ariaLabel={t(`إجراءات أخرى: ${name}`, `More actions: ${name}`)} items={[
                                    { key: 'holds', label: t('ما زالت صحيحة', 'It still holds'), onClick: () => { setWhy(''); setWhyError(''); setForSiblings(false); setSettled([]); setHolding(f); },
                                      disabledReason: reasonBusy ?? (f.state !== 'open' ? t('للتنبيه تحديث قيد العمل؛ بعد اعتماده يُغلق، أو يعود إن تغيّرت المادة مرة أخرى.', 'An update is in progress; once approved the warning closes, or comes back if the material changed again.') : undefined) ?? (f.material_kind === 'post' && !canRecheck ? t('تأكيد صحة منشور يحتاج صلاحية مراجعة الحقائق.', 'Confirming a post needs the facts-check permission.') : undefined) },
                                    { key: 'drop', label: t('لم تعد مستخدمة', 'No longer used'), onClick: () => setDropping(f), disabledReason: reasonBusy ?? (f.state !== 'open' ? t('للتنبيه تحديث قيد العمل؛ بعد اعتماده يُغلق، أو يعود إن تغيّرت المادة مرة أخرى.', 'An update is in progress; once approved the warning closes, or comes back if the material changed again.') : undefined) },
                                  ]} />
                                </>}
                                {(f.state === 'preparing' || f.state === 'ready') && f.update_package_id && (
                                  <StandardLink to={`/m/packages${location.search}${location.search ? '&' : '?'}open=${f.update_package_id}`} tap>{t('فتح التحديث', 'Open the update')}</StandardLink>
                                )}
                              </span>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
              </>
            )}

      <Overlay open={Boolean(holding)} onClose={() => { if (!busy) setHolding(null); }} title={t('المادة ما زالت صحيحة', 'The material still holds')}
        primary={{ label: t('حفظ القرار', 'Save the decision'), busy: Boolean(busy), disabledReason: why.trim().length < 3 ? t('اكتب السبب بكلمات قليلة.', 'Say why in a few words.') : undefined,
          onClick: async () => {
            const f = holding; if (!f) return;
            setWhyError('');
            const all = [f, ...(forSiblings ? siblings : [])];
            const done = [...settled];
            try {
              for (const x of all) {
                if (done.includes(x.id)) continue;
                await contentApi.decideFlag(x.id, 'still_true', why.trim());
                done.push(x.id); setSettled([...done]);
              }
              setHolding(null); setSettled([]); await read.reload();
            } catch (e) {
              const left = all.filter((x) => !done.includes(x.id)).map(nameOf);
              const why2 = failureText(e, lang, ['', '']);
              setWhyError(done.length === 0
                ? failureText(e, lang, ['لم يُحفظ القرار. ما كتبته ما زال هنا؛ أعد المحاولة.', 'The decision was not saved. What you wrote is still here; try again.'])
                : t(`حُفظ القرار لـ${done.length === 1 ? 'مادة واحدة' : done.length === 2 ? 'مادتين' : `${done.length} مواد`}، ولم يُحفظ بعد لـ: ${left.join('، ')}. أعد المحاولة لحفظ الباقي فقط.${why2 ? ` ${why2}` : ''}`,
                  `Saved for ${done.length}; not yet for: ${left.join(', ')}. Try again to save only the rest.${why2 ? ` ${why2}` : ''}`));
            }
          } }}
        secondary={{ label: t('إلغاء', 'Cancel'), onClick: () => setHolding(null), initialFocus: true }}>
        <p className="mct-note">{holding ? flagReason(holding, lang) : ''}</p>
        <TextField label={t('لماذا ما زالت صحيحة؟ *', 'Why does it still hold? *')} textarea rows={3} value={why} onChange={setWhy} maxLength={300}
          placeholder={t('مثال: المنشور لا يذكر السعر', 'For example: the post does not mention the price')} />
        {siblings.length > 0 && (
          <Switch label={siblings.length === 1 ? t(`احفظ القرار نفسه لـ«${nameOf(siblings[0]!)}»`, `Save the same decision for "${nameOf(siblings[0]!)}"`)
            : t('احفظ القرار نفسه لبقية المواد المتأثرة', 'Save the same decision for the other affected materials')}
            description={siblings.length === 1
              ? t('تأثرت بالتغيير نفسه، ويُحفظ لها السبب نفسه.', 'It was affected by the same change, and the same reason is saved for it.')
              : t(`وهي: ${siblings.map(nameOf).join('، ')}. يُحفظ لها السبب نفسه.`, `They are: ${siblings.map(nameOf).join(', ')}. The same reason is saved for them.`)}
            checked={forSiblings} onChange={setForSiblings} />
        )}
        {whyError && <p className="mct-error" role="alert">{whyError}</p>}
      </Overlay>

      <ConfirmAction open={Boolean(dropping)} onClose={() => setDropping(null)} title={t('المادة لم تعد مستخدمة', 'The material is no longer used')}
        consequence={t('يُغلق التنبيه دون تحديث، ولن تُنبَّه عن هذه المادة بعد اليوم. المادة نفسها لا تتغير.',
          'The warning closes without an update, and this material is not flagged again. The material itself does not change.')}
        actionLabel={t('إغلاق التنبيه', 'Close the warning')}
        onConfirm={async () => {
          const f = dropping; if (!f) return;
          await contentApi.decideFlag(f.id, 'dismissed');
          setDropping(null); await read.reload();
        }} />
      <Overlay open={Boolean(goalFor)} onClose={() => { if (!busy) setGoalFor(null); }} title={t('هدف الكلمات الجديدة', 'Goal of the new words')}
        primary={{ label: t('جهّز التحديث', 'Prepare the update'), busy: Boolean(busy), disabledReason: goals.length ? undefined : t('اختر هدفًا واحدًا على الأقل.', 'Choose at least one goal.'),
          onClick: async () => { const f = goalFor; if (!f) return; setGoalFor(null); await make(f, goals); } }}
        secondary={{ label: t('إلغاء', 'Cancel'), onClick: () => setGoalFor(null), initialFocus: true }}>
        <p className="mct-note">{t('لا هدف محفوظًا لهذه المادة، فاختر ما تريده من الكلمات الجديدة.', 'This material has no saved goal; choose what the new words are for.')}</p>
        <MultiSelectField label={t('الأهداف *', 'Goals *')} value={goals} onChange={setGoals}
          options={POST_GOALS.map((g) => ({ value: g.key, label: ar ? g.label_ar : g.label_en }))} />
      </Overlay>
      {costDialog}
    </div>
  );
}
