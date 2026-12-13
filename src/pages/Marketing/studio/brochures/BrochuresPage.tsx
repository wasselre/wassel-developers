import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { FileText } from 'lucide-react';
import { useHas } from '@/lib/access/useAccess';
import { uploadFile } from '@/lib/files/client';
import { brochureApi, type BrochureRow } from '@/lib/studioBrochures/client';
import { useAiCostConfirm } from '@/components/AiCostConfirm';
import ConfirmModal from '@/components/ui/ConfirmModal';
import { Button } from '@/components/ui/standard/Button';
import { StandardLink } from '@/components/ui/standard/Link';
import { Overlay } from '@/components/ui/standard/Overlay';
import { PageTop } from '@/components/ui/standard/PageTop';
import { LoadingShapes, NoAccessState } from '@/components/ui/standard/States';
import { captureTaskPageReturn, restoreTaskPageReturn, type TaskPageReturn } from '@/components/ui/standard/TaskPage';
import { ViewSwitch, viewSwitchTabId } from '@/components/ui/standard/ViewSwitch';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { NOT_IN_PLAN } from '@/lib/aiPlanText';
import { ErrorNotice, useStudio } from '../../StudioWorkspace';
import { useAct, useLoad } from '../common';
import { useGridList, useStudioAccount } from '../pieces';
import { BrochureBar, BrochureList, NothingWaiting, useBrochureFilter } from './BrochureList';
import { BrochurePages, type ReadPages } from './BrochurePages';
import { Note, useBrochureName, type Ask, type BrochureDesk } from './common';
import { FirstDay } from './FirstDay';
import { MakeBrochure, type BrochureChoices } from './MakeBrochure';
import { unlessOff } from './reasons';
import { firstOpen, listBrochures, mayDo } from './rows';
import { StyleLibrary, type LibraryActions } from './StyleLibrary';
import './brochures.css';

type View = 'brochures' | 'library';

/**
 * The brochure designer: printed project brochures in the company's own brand. A brochure is made from a
 * profile (or the standard one) and the project's verified facts and pictures; it stays internal until a
 * person holding «اعتماد البروشورات للإرسال» releases it. Profiles are learned from the company's library
 * of other brochures. Every AI job shows its likely cost first (docs/ai-billing.md).
 *
 * This file holds the reads, the permissions, the questions and the actions; its parts only draw them:
 * BrochureList (cards and rows), BrochurePages (one brochure page by page), MakeBrochure (the task), StyleLibrary and
 * FirstDay. What each person may do with a brochure is decided in rows.ts.
 */
export function BrochuresPage() {
  const s = useStudio();
  const narrow = useNarrowScreen();
  const { name } = useBrochureName();
  const canMake = useHas('marketing', 'studio.brochure_make');
  const canRelease = useHas('marketing', 'studio.brochure_release');
  // ST-BW-7: a read refused because the designer is not switched on («brochures_off», 409) is not a failure to show in
  // red: the sand note below says it once.
  const [offRefused, setOffRefused] = useState(false);
  const quiet = <T,>(read: Promise<T>, instead: T) => unlessOff(read, instead, () => setOffRefused(true));
  const overview = useLoad(() => (canMake ? quiet(brochureApi.overview(), null) : Promise.resolve(null)), [canMake]);
  // Everyone who opens the page learns whether the designer is on and in the plan.
  const status = useLoad(() => (!canMake && canRelease ? quiet(brochureApi.status(), null) : Promise.resolve(null)), [canMake, canRelease]);
  const waiting = useLoad(() => (canRelease ? quiet(brochureApi.waiting(), { brochures: [], covers: {} }) : Promise.resolve(null)), [canRelease]);
  const { busy, run: act } = useAct();
  const { confirmCost, costDialog } = useAiCostConfirm();
  const company = useStudioAccount();
  const account = company.named ? company.account : undefined;

  const [params, setParams] = useSearchParams();
  const [layout, setLayout] = useGridList();
  const [choices, setChoices] = useState<BrochureChoices>({ project: s.project || '', profile: 'standard', language: 'ar', orientation: 'portrait', note: '' });
  const patch = (next: Partial<BrochureChoices>) => setChoices((cur) => ({ ...cur, ...next }));
  const { project, profile } = choices;
  const [making, setMaking] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [budget, setBudget] = useState('50');
  const [label, setLabel] = useState('');
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [sheet, setSheet] = useState(false);
  const [releasing, setReleasing] = useState<BrochureRow | null>(null);
  const [released, setReleased] = useState<BrochureRow | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const back = useRef<TaskPageReturn | null>(null);
  const reloadRef = useRef(() => { void overview.reload(); void waiting.reload(); });
  reloadRef.current = () => { void overview.reload(); void waiting.reload(); };
  useEffect(() => brochureApi.subscribe(() => reloadRef.current()), []);

  const o = overview.data;
  const sw = o ?? status.data;
  const latestRun = o?.runs[0] ?? null;
  const run = useLoad(() => (latestRun?.status === 'types_ready' ? quiet(brochureApi.run(latestRun.id), null) : Promise.resolve(null)), [latestRun?.id, latestRun?.status]);
  const off = offRefused || (sw ? !sw.enabled || !sw.switched_on : false);
  const notOffered = sw?.in_plan === false;
  const offText = s.text('مصمم البروشورات غير مفعّل لهذه الشركة بعد.', 'The brochure designer is not switched on for this company yet.');
  const blockedText = notOffered ? s.text(NOT_IN_PLAN.ar, NOT_IN_PLAN.en) : off ? offText : undefined;
  const noContactText = o && !o.has_contact
    ? s.text('أضف هاتف الشركة أو بريدها أو عنوانها في «ملف الشركة» أولًا؛ فالغلاف الأخير للبروشور يطبعها، ولا يُرسل بروشور بدونها.',
      "Add the company's phone, email or address in the Company profile first: a brochure's back cover prints them, and none is sent without them.")
    : undefined;
  // Both lists are read before either shows, so the cards never jump and one brochure's pages are asked for, not two.
  const loading = !offRefused && ((canMake && !o && !overview.error) || (canRelease && !waiting.data && !waiting.error) || (!canMake && canRelease && !status.data && !status.error));
  const profiles = (o?.profiles ?? []).filter((p) => p.status === 'draft' || p.status === 'approved');

  const makeReason = blockedText ?? noContactText ?? (!project ? s.text('اختر مشروعًا أولًا.', 'Choose a project first.') : undefined);
  const readReason = blockedText ?? (picked.length < 2 ? s.text('اختر بروشورين جاهزين على الأقل من المكتبة.', 'Choose at least two ready brochures from the library.') : undefined);
  // The sample's project is chosen beside the types now, so the reason no longer sends the person to the other form.
  const draftReason = blockedText ?? noContactText ?? (!project ? s.text('اختر مشروع العينة أولًا.', "Choose the sample's project first.") : undefined);

  const list = useMemo(() => listBrochures(o, waiting.data), [o, waiting.data]);
  const filter = useBrochureFilter(list, canRelease);
  // The one open beside the list. On a phone a brochure opens over the page instead, and only when it is pressed.
  const open = filter.shown.find((x) => x.row.id === chosenId) ?? firstOpen(filter.shown);
  const pressed = sheet ? list.find((x) => x.row.id === chosenId) : undefined;
  const view: View = o && params.get('view') === 'library' ? 'library' : 'brochures';
  const firstDay = canMake && Boolean(o) && !loading && list.length === 0 && view === 'brochures';
  const setView = (next: string) => setParams((old) => {
    const changed = new URLSearchParams(old);
    if (next === 'library') changed.set('view', 'library'); else changed.delete('view');
    return changed;
  });

  const openMake = () => { back.current = captureTaskPageReturn(); setSheet(false); setMaking(true); };
  const closeMake = () => setMaking(false);
  useEffect(() => {
    if (making || !back.current) return;
    const position = back.current;
    back.current = null;
    requestAnimationFrame(() => restoreTaskPageReturn(position));
  }, [making]);

  /** "Make again" with the brochure's own choices, at the form. */
  const makeAgain = (b: BrochureRow) => {
    setChoices({
      project: b.project_id, profile: b.profile_id && profiles.some((p) => p.id === b.profile_id) ? b.profile_id : 'standard',
      language: b.language, orientation: b.orientation, note: b.note ?? '',
    });
    openMake();
  };
  const openPdf = (b: BrochureRow, review: boolean) => void act(async () => {
    const r = await brochureApi.brochure(b.id, review);
    if (!r.pdf_url) throw new Error(s.text('ملف البروشور غير متاح.', "The brochure's PDF is not available."));
    window.open(r.pdf_url, '_blank', 'noopener');
  });
  const readPages: ReadPages = (item) => quiet(brochureApi.brochure(item.row.id, item.waiting), null);

  const desk: BrochureDesk = {
    canMake, canRelease, busy, overview: o, ask: setAsk,
    run: (key, item) => {
      const b = item.row;
      if (!mayDo(b, key, { canMake, canRelease })) return;
      if (key === 'release') setReleasing(b);
      else if (key === 'again') makeAgain(b);
      else if (key === 'pdf') openPdf(b, item.waiting);
      else if (key === 'cancel') void act(async () => { await brochureApi.act('brochure_cancel', { brochure_id: b.id }); await overview.reload(); });
      else {
        setAsk({
          title: s.text('إيقاف إرسال البروشور', 'Stop sending the brochure'),
          message: s.text(`يعود ${name(b)} داخليًا فلا يُرسل للعملاء حتى يُعتمد من جديد.`, `${name(b)} goes back to internal only: it is not sent to customers until it is released again.`),
          label: s.text('أوقف الإرسال', 'Stop sending'),
          run: () => void act(async () => { await brochureApi.act('brochure_unrelease', { brochure_id: b.id }); reloadRef.current(); }, s.text('أُوقف إرسال البروشور.', 'The brochure is no longer sent.')),
        });
      }
    },
  };

  const make = () => void (async () => {
    // One writing call, one numbers check and the project's pictures read once.
    if (!(await confirmCost({ feature: 'brochure_design', units: 1, what: { ar: `صنع بروشور لمشروع ${s.projectName(project)}.`, en: `Making a brochure for ${s.projectName(project)}.` } }))) return;
    await act(async () => {
      await brochureApi.act('brochure_make', { project_id: project, profile_id: profile === 'standard' ? null : profile, language: choices.language, orientation: choices.orientation, note: choices.note || null });
      patch({ note: '' });
      closeMake();
      await overview.reload();
    }, s.text('بدأ صنع البروشور. يظهر هنا حين يكتمل.', 'The brochure is being made. It shows here when it is done.'));
  })();

  const library: LibraryActions = {
    upload: (files) => {
      const pdfs = [...(files ?? [])].filter((f) => f.type === 'application/pdf');
      if (!pdfs.length) return;
      void act(async () => {
        const ids: string[] = [];
        for (const f of pdfs) ids.push((await uploadFile(f)).id);
        await brochureApi.act('brochure_library_add', { file_ids: ids, company_label: label || null });
        await overview.reload();
      }, s.text('أُضيفت البروشورات إلى المكتبة.', 'The brochures were added to the library.'));
    },
    read: () => void (async () => {
      // One reading call a page, a digest a brochure and two calls to find the types.
      const pages = (o?.sources ?? []).filter((x) => picked.includes(x.id)).reduce((n, x) => n + Math.min(30, x.pages), 0);
      if (!(await confirmCost({ feature: 'brochure_design', units: pages + picked.length + 2, what: { ar: 'قراءة البروشورات المختارة وإيجاد أنواعها.', en: 'Reading the chosen brochures and finding their types.' } }))) return;
      await act(async () => { await brochureApi.act('brochure_run_start', { source_ids: picked, budget_sar: Number(budget) }); setPicked([]); await overview.reload(); }, s.text('بدأت القراءة.', 'The reading started.'));
    })(),
    removeSource: (id) => void act(async () => { await brochureApi.act('brochure_library_archive', { id }); setPicked((cur) => cur.filter((y) => y !== id)); await overview.reload(); }),
    cancelRun: (id) => void act(async () => { await brochureApi.act('brochure_run_cancel', { run_id: id }); await overview.reload(); }),
    draftProfile: (from, type) => void (async () => {
      if (!(await confirmCost({ feature: 'brochure_design', units: 2, what: { ar: 'إنشاء ملف بروشور من هذا النوع وصنع عينة له.', en: 'Drafting a brochure profile of this type and making its sample.' } }))) return;
      await act(async () => { await brochureApi.act('brochure_profile_build', { run_id: from.id, writing_type_id: type.id, project_id: project }); await overview.reload(); }, s.text('بدأ بناء الملف.', 'The profile is being drafted.'));
    })(),
    approveProfile: (id) => void act(async () => { await brochureApi.act('brochure_profile_approve', { profile_id: id }); await overview.reload(); }, s.text('اعتُمد الملف.', 'The profile is approved.')),
    archiveProfile: (id) => void act(async () => { await brochureApi.act('brochure_profile_archive', { profile_id: id }); if (profile === id) patch({ profile: 'standard' }); await overview.reload(); }),
  };

  const questions = (
    <>
      {releasing && (
        <ConfirmModal
          open
          danger={false}
          title={s.text(`اعتماد ${name(releasing)} للإرسال`, `Release ${name(releasing)} to send`)}
          message={
            <>
              <p>{s.text(`بعد الاعتماد يمكن إرسال ${name(releasing)} للعملاء ووضعه ضمن ملفات ${s.projectName(releasing.project_id)}. راجع صفحاته أولًا.`, `Once released, ${name(releasing)} can be sent to customers and put into ${s.projectName(releasing.project_id)}'s files. Review its pages first.`)}</p>
              <Button tone="secondary" className="br-in-question" disabled={busy} icon={<FileText aria-hidden="true" />} onClick={() => openPdf(releasing, true)}>{s.text('افتح الملف', 'Open the PDF')}</Button>
            </>
          }
          confirmLabel={s.text('اعتمد للإرسال', 'Release to send')}
          cancelLabel={s.text('رجوع', 'Back')}
          onClose={() => setReleasing(null)}
          onConfirm={() => {
            const b = releasing;
            setReleasing(null);
            void act(async () => { await brochureApi.act('brochure_release', { brochure_id: b.id }); setReleased(b); setSheet(false); reloadRef.current(); }, s.text('اعتُمد البروشور للإرسال.', 'The brochure is released to send.'));
          }}
        />
      )}
      {ask && (
        <ConfirmModal
          open
          danger={false}
          title={ask.title}
          message={ask.message}
          confirmLabel={ask.label}
          cancelLabel={s.text('رجوع', 'Back')}
          onClose={() => setAsk(null)}
          onConfirm={() => { const a = ask; setAsk(null); a.run(); }}
        />
      )}
      {costDialog}
    </>
  );

  if (making && canMake && o) {
    return (
      <>
        <MakeBrochure value={choices} onChange={patch} profiles={profiles} list={list} account={account} reason={makeReason} busy={busy} onMake={make} onClose={closeMake} />
        {questions}
      </>
    );
  }
  const failed = [overview, status, waiting, run].find((r) => r.error);
  return (
    <div className="br-page">
      {/* The page head, in one place for the kit's MarketingPageHead to take over. */}
      <div className="app-section-head br-head">
        <PageTop title={s.text('البروشورات', 'Brochures')} phone={narrow}
          help={{ topic: s.text('البروشورات', 'Brochures'), content: <p>{s.text('بروشورات مطبوعة لمشاريع الشركة بهويتها، من معلومات المشروع الموثّقة وصوره. لا يُرسل بروشور حتى يعتمده من يملك صلاحية «اعتماد البروشورات للإرسال».', "Printed brochures for the company's projects in its own brand, from the project's verified facts and pictures. No brochure is sent until someone who may release brochures for sending releases it.")}</p> }}
          views={canMake && o ? (
            <ViewSwitch id="br-view" panelId="br-view-panel" label={s.text('عروض البروشورات', 'The views of Brochures')} value={view} onChange={setView}
              items={[{ key: 'brochures', label: s.text('البروشورات', 'Brochures') }, { key: 'library', label: s.text('مكتبة الأساليب', 'Style library') }]} />
          ) : undefined}
          primary={canMake && o && !firstDay ? { label: s.text('اصنع بروشورًا', 'Make a brochure'), onClick: openMake } : undefined} />
      </div>
      <ErrorNotice error={failed?.error ?? null} attempt={failed?.attempt} onRetry={failed?.retry} />
      {blockedText && <Note>{blockedText}</Note>}
      {!blockedText && noContactText && !firstDay && (
        <Note>{noContactText} <StandardLink tap to="/settings/company">{s.text('افتح ملف الشركة', 'Open the Company profile')}</StandardLink></Note>
      )}
      {released && (
        <Note>{s.text(`اعتُمد ${name(released)}، وصار ضمن ملفات المشروع. `, `${name(released)} is released and now in the project's files. `)}<StandardLink tap to={`/model/all_projects/${released.project_id}`}>{s.text('افتح ملفات المشروع', "Open the project's files")}</StandardLink></Note>
      )}
      {!canMake && !canRelease && <NoAccessState />}
      {loading && <LoadingShapes variant="cards" label={s.text('يُحمَّل', 'Loading')} />}

      <div {...(canMake && o ? { id: 'br-view-panel', role: 'tabpanel', 'aria-labelledby': viewSwitchTabId('br-view', view) } : {})}>
        {view === 'library' && o ? (
          <StyleLibrary overview={o} types={run.data?.types ?? []} list={list} desk={desk} act={library} blockedText={blockedText} readReason={readReason} draftReason={draftReason}
            state={{ label, setLabel, picked, setPicked, budget, setBudget, project, setProject: (id) => patch({ project: id }) }} />
        ) : loading ? null : list.length > 0 ? (
          <div className="br-desk" data-layout={layout}>
            <BrochureBar list={list} filter={filter} desk={desk} layout={layout} onLayout={setLayout} />
            <div className="br-desk__grid">
              <div className="br-desk__list">
                <BrochureList layout={layout} shown={filter.shown} desk={desk} chosen={narrow ? undefined : open?.row.id} onChoose={(item) => { setChosenId(item.row.id); setSheet(narrow); }} />
              </div>
              {!narrow && open && <div className="br-desk__open"><BrochurePages key={open.row.id} item={open} desk={desk} account={account} readPages={readPages} /></div>}
            </div>
          </div>
        ) : (
          <>
            {firstDay && <FirstDay hasContact={o!.has_contact} noContactText={noContactText} account={account} onMake={openMake} />}
            {canRelease && waiting.data && (!canMake || firstDay) && <NothingWaiting />}
          </>
        )}
      </div>

      {narrow && pressed && (
        <Overlay open title={name(pressed.row)} phonePresentation="full-screen" onClose={() => setSheet(false)} suspend={Boolean(releasing || ask)}>
          <BrochurePages key={pressed.row.id} item={pressed} desk={desk} account={account} readPages={readPages} heading={false} />
        </Overlay>
      )}
      {questions}
    </div>
  );
}
