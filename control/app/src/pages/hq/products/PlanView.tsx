// A plan or a document: short first (summary, what changed last, its parts), all of it in place with «عرض المزيد», and
// a full view. Lines can be chosen to comment on; the comment itself is always written in a discussion.
import { useMemo, useState, type ReactNode } from 'react';
import { Maximize2 } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import { Overlay } from '@/components/ui/standard/Overlay';
import { SearchBox } from '@/components/ui/standard/SearchBox';
import { LoadingShapes } from '@/components/ui/standard/States';
import { fileLink, plansOf, pr, type Doc, type DocDetail, type Mark, type PlanType, type StoredFile, type Version } from '../../../data/products';
import { blocks, plain, type Section } from './markdown';
import { DocForm, FormWindow, NO_PLAN, PlacePicker, planArg, planMissing, PlanPicker, StartForm, type Subject } from './forms';
import { Card, InlineText, LiveLinks, PageState, useArea, useBusy, useFail, useOne, useWords, whenWords } from './parts';
import { Rich, SectionNames, sections, type Picked } from './Rich';
import { EMPTY } from './Writer';
import { count, docTitle, fullName, docWords, viaWords, type T } from './words';
import type { PlanLabel, Talk } from '../../../data/products';

export const linesText = (body: string, lines: Picked) => body.split('\n').slice(lines.from - 1, lines.to).join('\n').trim();

export type PickedLines = { versionId: string; versionNo: number; docTitle: string; from: number; to: number; quote: string };
export type Held = { versionId?: string; messageId?: string; from: number; to: number; quote: string; title: string; body: string };
export type TalkDraft = { text: typeof EMPTY; comments: Held[]; needsReply: string[]; key: string };
export const newDraft = (): TalkDraft => ({ text: EMPTY, comments: [], needsReply: [], key: crypto.randomUUID() });
export const draftKey = (talkId: string) => `talk:${talkId}`;
/** Puts a chosen quote in a discussion's unsent message, so the person lands there with it ready to write under. */
function holdFor(personId: string, talkId: string, picked: PickedLines) {
  const name = `wassel-hq:pr:${personId}:${draftKey(talkId)}`;
  let draft = newDraft();
  try { const raw = window.localStorage.getItem(name); if (raw) draft = { ...draft, ...(JSON.parse(raw) as TalkDraft) }; } catch { /* start clean */ }
  draft.comments = [...draft.comments, { versionId: picked.versionId, from: picked.from, to: picked.to, quote: picked.quote, title: picked.docTitle, body: '' }];
  try { window.localStorage.setItem(name, JSON.stringify(draft)); } catch { /* the person picks the lines again there */ }
}

/** Lines chosen on a plan's own page: which discussion do they go to? */
export function CommentWhere({ picked, subject, planId, onClose }: { picked: PickedLines; subject: Subject; planId?: string; onClose: () => void }) {
  const { navigate, me } = useArea();
  const { t } = useWords();
  const [state, reload] = useOne<Talk[]>('discussions', subject.goalId ? { goalId: subject.goalId } : { productId: subject.productId });
  const [fresh, setFresh] = useState(false);
  const go = (id: string) => { holdFor(me.id, id, picked); onClose(); navigate({ name: 'discussion', id }); };
  if (fresh) return <StartForm subject={subject} planId={planId} onClose={onClose} onSaved={(id) => go(id)} />;
  return (
    <Overlay open onClose={onClose} title={t('في أي نقاش تعلّق؟', 'Which discussion is this for?')} primary={{ label: t('نقاش جديد', 'New discussion'), onClick: () => setFresh(true) }} secondary={{ label: t('إلغاء', 'Cancel'), onClick: onClose }}>
      <blockquote className="pr-quote m-0 mb-3 whitespace-pre-line text-base leading-7">{plain(picked.quote)}</blockquote>
      {state.kind !== 'ready' ? <PageState state={state} onRetry={reload} variant="list" /> : (
        <ul className="pr-rows m-0 list-none p-0">
          {state.data.filter((talk) => !talk.closedAt).map((talk) => <li key={talk.id}><button type="button" className="pr-row font-bold" onClick={() => go(talk.id)}><bdi>{talk.title}</bdi></button></li>)}
          {state.data.every((talk) => talk.closedAt) && <EmptyLine message={t('لا يوجد نقاش مفتوح', 'No open discussion')} />}
        </ul>
      )}
    </Overlay>
  );
}

export function FileOpen({ file }: { file: StoredFile }) {
  const { source } = useArea();
  const { t } = useWords();
  const { report, banner } = useFail();
  const open = async () => {
    // The window opens at once, so the browser does not block it while the link is made.
    const tab = window.open('', '_blank');
    try { const url = await fileLink(source, file.path); if (tab) { tab.opener = null; tab.location.href = url; } else window.location.href = url; } catch (error) { tab?.close(); report(error); }
  };
  return <>{banner}<Button tone="secondary" onClick={() => { void open(); }}>{t('فتح الملف', 'Open the file')}: <bdi className="break-all">{file.name}</bdi></Button></>;
}

/** An older version's text is read only when someone opens it. */
export function WithBody({ version, children }: { version: Version; children: (version: Version) => ReactNode }) {
  return version.body !== undefined ? <>{children(version)}</> : <ReadBody id={version.id}>{children}</ReadBody>;
}
function ReadBody({ id, children }: { id: string; children: (version: Version) => ReactNode }) {
  const [state, reload] = useOne<Version>('version', { id });
  return state.kind === 'ready' ? <>{children(state.data)}</> : <PageState state={state} onRetry={reload} variant="list" />;
}

export function VersionLine({ version }: { version: Version }) {
  const { t, language } = useWords();
  return (
    <p className="m-0 text-sm leading-6 text-brand-earth">
      {t(`النسخة ${version.no}`, `Version ${version.no}`)} · <bdi>{version.by?.name ?? ''}</bdi>{version.via !== 'app' && ` ${viaWords(version.via, t)}`} · {whenWords(version.agreedAt ?? version.at, language)}
    </p>
  );
}

export type ReaderProps = {
  version: Version; onPick?: (picked: PickedLines) => void; docTitle: string; marks?: readonly Mark[]; onMark?: (mark: Mark) => void; spot?: Picked | null; onFull?: () => void; openPart?: string;
};
/** The short form: what it says in three lines, what changed last, and its parts by name. */
export function ShortReader({ version, docTitle, onPick, marks, onMark, spot, onFull, openPart }: ReaderProps) {
  const { t } = useWords();
  const body = version.body ?? '';
  const list = useMemo(() => sections(body), [body]);
  const [all, setAll] = useState(false);
  const [part, setPart] = useState<string | null>(openPart ?? null);
  const spotPart = spot ? list.find((s) => s.from <= spot.to && s.to >= spot.from) : undefined;
  const shown = list.find((s) => s.title === (spotPart?.title ?? part));
  const pick = onPick && ((lines: Picked) => onPick({ versionId: version.id, versionNo: version.no, docTitle, ...lines, quote: linesText(body, lines) }));
  const start = plain(blocks(body).filter((b) => b.t === 'para' || b.t === 'item').slice(0, 3).map((b) => (b as { text: string }).text).join('\n')).slice(0, 420);
  const short = list.length > 1 || body.length > 900;
  const own = marks?.filter((m) => m.versionId === version.id);
  return (
    <LiveLinks texts={[body, version.brief]}>
      <div className="flex flex-col gap-3">
        {(version.brief || (!all && short)) && <p className="pr-rich m-0 whitespace-pre-line" dir="auto"><InlineText text={version.brief || start} /></p>}
        {version.change && <p className="m-0 rounded-xl bg-brand-cream px-3 py-2 text-base leading-7" dir="auto"><strong>{t('آخر تغيير:', 'Last change:')}</strong> <InlineText text={version.change} /></p>}
        {version.file && <div><FileOpen file={version.file} /></div>}
        {body && (all || !short || (spot && !spotPart)
          ? <Rich text={body} onPick={pick} marks={own} onMark={onMark} spot={spot} />
          : list.length > 1 && (
            <>
              <SectionNames list={list} current={shown?.title} onOpen={(section: Section) => setPart(part === section.title ? null : section.title)} />
              {shown && <div className="rounded-xl border border-brand-earth/20 p-3"><Rich text={body} only={shown} onPick={pick} marks={own} onMark={onMark} spot={spot} /></div>}
            </>
          ))}
        <div className="flex flex-wrap gap-2">
          {body && short && <Button tone="quiet" aria-expanded={all} onClick={() => setAll(!all)}>{all ? t('عرض أقل', 'Show less') : t('عرض المزيد', 'Show more')}</Button>}
          {onFull && <Button tone="quiet" icon={<Maximize2 aria-hidden="true" size={18} />} onClick={onFull}>{t('عرض كامل', 'Full view')}</Button>}
        </div>
      </div>
    </LiveLinks>
  );
}

/** The whole text with its parts beside it and a search inside it. */
export function FullReader({ version, docTitle, onPick, marks, onMark }: ReaderProps) {
  const { t, language } = useWords();
  const body = version.body ?? '';
  const list = useMemo(() => sections(body), [body]);
  const [spot, setSpot] = useState<Picked | null>(null);
  const [query, setQuery] = useState('');
  const hits = useMemo(() => (query.trim().length < 2 ? [] : blocks(body).filter((b) => b.t !== 'rule' && (b.t === 'row' ? b.cells.join(' ') : b.text).toLowerCase().includes(query.trim().toLowerCase()))), [body, query]);
  const [at, setAt] = useState(0);
  const go = (next: number) => { const hit = hits[(next + hits.length) % hits.length]; if (hit) { setAt((next + hits.length) % hits.length); setSpot({ from: hit.from, to: hit.to }); } };
  return (
    <LiveLinks texts={[body]}>
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <SearchBox label={t('بحث في النص', 'Search the text')} placeholder={t('بحث في النص', 'Search the text')} value={query} onChange={(next) => { setQuery(next); setAt(-1); setSpot(null); }} className="min-w-0 flex-1" />
          {query.trim().length > 1 && <span className="text-base text-brand-earth" role="status">{hits.length === 0 ? t('لا نتائج', 'Nothing found') : count(hits.length, language, ['نتيجة واحدة', 'نتيجتان', 'نتائج', 'نتيجة'], ['found', 'found'])}</span>}
          {hits.length > 0 && <Button onClick={() => go(at + 1)}>{t('التالي', 'Next')}</Button>}
        </div>
        <div className={list.length > 1 ? 'grid gap-4 md:grid-cols-[220px_minmax(0,1fr)]' : ''}>
          {list.length > 1 && <aside className="max-h-48 overflow-y-auto md:sticky md:top-0 md:max-h-[70vh] md:self-start"><SectionNames list={list} onOpen={(section) => setSpot({ from: section.from, to: section.from })} /></aside>}
          <div className="min-w-0">
            {version.file && <div className="mb-3"><FileOpen file={version.file} /></div>}
            <Rich text={body} marks={marks?.filter((m) => m.versionId === version.id)} onMark={onMark} spot={spot}
              onPick={onPick && ((lines) => onPick({ versionId: version.id, versionNo: version.no, docTitle, ...lines, quote: linesText(body, lines) }))} />
          </div>
        </div>
      </div>
    </LiveLinks>
  );
}

/** What a version is now, in one word. */
export const versionState = (v: Version, t: T) => (v.state === 'current' ? t('الحالية', 'Current') : v.state === 'proposed' ? t('تنتظر الموافقة', 'Waiting to be agreed') : v.state === 'refused' ? t('لم يوافَق عليها', 'Not agreed') : t('سابقة', 'Earlier'));

/** Every version, newest first: its number, what changed, who wrote it and when. Choosing one opens its text. */
export function VersionRows({ all, chosen, onChoose }: { all: Version[]; chosen?: string; onChoose: (version: Version) => void }) {
  const { t, language } = useWords();
  return (
    <ul className="pr-rows m-0 list-none p-0">
      {all.map((v) => (
        <li key={v.id}><button type="button" className="pr-row" aria-current={v.id === chosen ? 'true' : undefined} onClick={() => onChoose(v)}>
          <span className="min-w-0 flex-1"><span className="block font-bold">{t(`النسخة ${v.no}`, `Version ${v.no}`)} · {versionState(v, t)}</span><span className="block text-sm leading-6 text-brand-earth" dir="auto">{v.change || t('النسخة الأولى', 'First version')}</span><span className="block text-sm text-brand-earth"><bdi>{v.by?.name}</bdi> · {whenWords(v.at, language)}</span></span>
        </button></li>
      ))}
    </ul>
  );
}

function VersionsWindow({ id, title, onClose }: { id: string; title: string; onClose: () => void }) {
  const { navigate } = useArea();
  const [state, reload] = useOne<DocDetail>('doc', { id });
  return (
    <Overlay open title={title} onClose={onClose}>
      {state.kind === 'ready' ? <VersionRows all={state.data.all} onChoose={(v) => { onClose(); navigate({ name: 'doc', id, version: v.id }); }} /> : <PageState state={state} onRetry={reload} variant="list" />}
    </Overlay>
  );
}

/** The business plan changed after the technical one was agreed: update it, or say that it still fits. */
export function CheckAgain({ doc, onChanged }: { doc: DocDetail; onChanged: () => void }) {
  const { source, navigate } = useArea();
  const { t } = useWords();
  const { report, banner } = useFail();
  const { busy, run } = useBusy(report);
  const { business } = doc;
  if (!doc.again || !business) return null;
  return (
    <div className="flex flex-col gap-2 rounded-xl bg-brand-cream px-3 py-2 text-base leading-7">
      {banner}
      <p className="m-0"><StatusChip tone="sand">{t('تحتاج مراجعة', 'Check again')}</StatusChip> {t(`اعتُمدت النسخة ${business.no} من خطة العمل بعد كتابة هذه الخطة. عدّلها، أو أكّد أنها ما زالت مناسبة.`, `Version ${business.no} of the business plan was agreed after this was written. Update this plan, or confirm it still fits.`)}</p>
      <div className="flex flex-wrap gap-2">
        <Button tone="secondary" onClick={() => navigate({ name: 'doc', id: business.docId, version: business.id })}>{t('فتح خطة العمل', 'Open the business plan')}</Button>
        <Button tone="secondary" busy={busy === 'fits'} disabledReason={doc.canFit ? undefined : t('هذا التأكيد للمسؤول التقني', 'Only the technical lead confirms this')} onClick={() => { void run('fits', async () => { await pr(source, 'plan.fits', { id: doc.id, businessVersionId: business.id }); onChanged(); }); }}>{t('ما زالت مناسبة', 'It still fits')}</Button>
      </div>
    </div>
  );
}

/** Which business plan version the technical plan answers. */
export function FitsLine({ version, business }: { version: Version; business?: DocDetail['business'] }) {
  const { t, language } = useWords();
  const { writtenFor, fits } = version;
  // Agreeing to a waiting technical plan: say when the business plan moved on since it was written.
  const late = version.state === 'proposed' && business && business.id !== (fits ?? writtenFor)?.id ? business : null;
  if (!writtenFor && !fits && !late) return null;
  return (
    <div className="text-sm leading-6 text-brand-earth">
      {writtenFor && <p className="m-0">{t(`مكتوبة على النسخة ${writtenFor.no} من خطة العمل`, `Written for version ${writtenFor.no} of the business plan`)}</p>}
      {fits && <p className="m-0">{t(`تناسب النسخة ${fits.no} من خطة العمل، أكّد ذلك`, `Fits version ${fits.no} of the business plan, confirmed by`)} <bdi>{fits.by?.name}</bdi>{fits.at && ` · ${whenWords(fits.at, language)}`}</p>}
      {late && <p className="m-0 mt-2 rounded-xl bg-brand-cream px-3 py-2 text-base leading-7 text-brand-dark">{t(`اعتُمدت النسخة ${late.no} من خطة العمل بعد كتابة هذه الخطة، فتأكد أنها ما زالت تناسبها.`, `Version ${late.no} of the business plan was agreed after this was written. Check that it still fits.`)}</p>}
    </div>
  );
}

/** The two plans on a goal's or product's page: what we imagine and why, then how we build it. */
export function PlanCards({ plans, subject, canPlan, onChanged }: { plans: ReturnType<typeof plansOf>; subject: Subject; canPlan: boolean; onChanged: () => void }) {
  return <>{(['business', 'technical'] as const).filter((type) => plans[type] !== undefined).map((type) => <PlanCard key={type} type={type} plan={plans[type] ?? null} business={plans.business ?? null} subject={subject} canPlan={canPlan} onChanged={onChanged} />)}</>;
}

function PlanCard({ type, plan, business, subject, canPlan, onChanged }: { type: PlanType; plan: Doc | null; business: Doc | null; subject: Subject; canPlan: boolean; onChanged: () => void }) {
  const { t } = useWords();
  const { navigate } = useArea();
  const [open, setOpen] = useState<'write' | 'versions' | null>(null);
  const isBusiness = type === 'business';
  const none = isBusiness
    ? (subject.goalId ? t('لا توجد خطة عمل. يمكن للهدف الصغير أن يكتفي بالخطة التقنية.', 'No business plan. A small goal can do with the technical plan alone.') : t('لا توجد خطة عمل بعد', 'No business plan yet'))
    : business && !business.current && business.proposed ? t('لا توجد خطة تقنية بعد. الأفضل أن تُكتب بعد اعتماد خطة العمل.', 'No technical plan yet. It is best written after the business plan is agreed.') : t('لا توجد خطة تقنية بعد', 'No technical plan yet');
  const waits = plan?.proposed;
  return (
    <Card title={t(...docWords[type])} help={isBusiness
      ? t('ما الذي نتخيله ولماذا. يكتبها مدير المنتج ويوافق عليها المسؤول التقني، وإن كتبها محلل الأعمال وافق عليها الاثنان.', 'What we imagine, and why. The product manager writes it and the technical lead agrees it. When a business analyst writes it, both agree it.')
      : t('كيف نبنيه. يكتبها المسؤول التقني، ويوافق عليها مدير المنتج.', 'How we will build it. The technical lead writes it, and the product manager agrees it.')}
      actions={plan && plan.versions > 1 ? <Button tone="secondary" onClick={() => setOpen('versions')}>{t(`النسخ (${plan.versions})`, `Versions (${plan.versions})`)}</Button> : undefined}>
      {!plan ? <EmptyLine message={none} action={{ label: isBusiness ? t('كتابة خطة العمل', 'Write the business plan') : t('كتابة الخطة التقنية', 'Write the technical plan'), onClick: () => setOpen('write'), disabledReason: canPlan ? undefined : t('تحتاج صلاحية كتابة الخطط', 'You need permission to write plans') }} /> : (
        <div className="flex flex-col gap-3">
          {waits ? (
            <div className="flex flex-wrap items-center gap-2 rounded-xl bg-brand-cream px-3 py-2 text-base">
              <StatusChip tone="sand">{plan.current ? t('تعديل ينتظر الموافقة', 'A change waits to be agreed') : t('تنتظر الموافقة', 'Waiting to be agreed')}</StatusChip>
              <span className="min-w-0 flex-1 text-brand-earth">{waits.waitingOn?.length ? `${t('ننتظر', 'Waiting on')} ${waits.waitingOn.map((p) => p.name).join(t('، ', ', '))}` : ''}</span>
              <Button onClick={() => navigate({ name: 'doc', id: plan.id, version: waits.id })}>{t('فتحها', 'Open it')}</Button>
            </div>
          ) : !plan.current && (
            <div className="flex flex-wrap items-center gap-2 text-base">
              <span className="min-w-0 flex-1">{t('لم يوافَق على آخر نسخة.', 'The last version was not agreed.')}</span>
              <Button onClick={() => navigate({ name: 'doc', id: plan.id })}>{t('فتحها', 'Open it')}</Button>
            </div>
          )}
          {/* Read again when the business plan beside it changes, or it was looked at. */}
          {(plan.current ?? waits) && <PlanBody key={`${(plan.current ?? waits)!.id}:${business?.current?.id ?? ''}:${plan.again ?? ''}`} id={plan.id} subject={subject} onChanged={onChanged} />}
        </div>
      )}
      {open === 'write' && <DocForm kind="plan" planType={type} subject={subject} onClose={() => setOpen(null)} onSaved={onChanged} />}
      {open === 'versions' && plan && <VersionsWindow id={plan.id} title={isBusiness ? t('نسخ خطة العمل', 'Versions of the business plan') : t('نسخ الخطة التقنية', 'Versions of the technical plan')} onClose={() => setOpen(null)} />}
    </Card>
  );
}

function PlanBody({ id, subject, onChanged }: { id: string; subject: Subject; onChanged: () => void }) {
  const { t, language } = useWords();
  const { navigate } = useArea();
  const [state, reload, , refresh] = useOne<DocDetail>('doc', { id });
  const [full, setFull] = useState(false);
  const [picked, setPicked] = useState<PickedLines | null>(null);
  if (state.kind !== 'ready') return state.kind === 'loading' ? <LoadingShapes variant="list" label={t('جارٍ التحميل', 'Loading')} /> : <PageState state={state} onRetry={reload} />;
  const version = state.data.current ?? state.data.proposed;
  if (!version) return null;
  const title = docTitle(state.data, language);
  return (
    <>
      <CheckAgain doc={state.data} onChanged={() => { refresh(); onChanged(); }} />
      <div><VersionLine version={version} /><FitsLine version={version} /></div>
      <ShortReader version={version} docTitle={title} onFull={() => setFull(true)} onPick={setPicked} />
      {full && (
        <Overlay open size="wide" title={title} onClose={() => setFull(false)} secondary={{ label: t('فتح صفحة الخطة', 'Open the plan’s page'), onClick: () => { setFull(false); navigate({ name: 'doc', id }); } }}>
          <FullReader version={version} docTitle={title} onPick={(next) => { setFull(false); setPicked(next); }} />
        </Overlay>
      )}
      {picked && <CommentWhere picked={picked} subject={subject} planId={id} onClose={() => setPicked(null)} />}
    </>
  );
}

/** Where a discussion belongs: its product or goal, and the plan it is about. */
export function MoveTalk({ talk, onClose, onSaved }: { talk: Talk; onClose: () => void; onSaved: () => void }) {
  const { source } = useArea();
  const { t, language } = useWords();
  const [place, setPlace] = useState<Subject>(talk.goalId ? { goalId: talk.goalId, label: talk.goalTitle ?? '' } : talk.productId ? { productId: talk.productId, label: fullName(talk.product, language) } : {});
  const [plan, setPlan] = useState(talk.plan?.id ?? (talk.noPlan ? NO_PLAN : ''));
  const [plans, setPlans] = useState<PlanLabel[] | null>(null);
  return (
    <FormWindow title={t('ربط النقاش', 'Link the discussion')} blocked={!place.goalId && !place.productId ? t('اختر المنتج أو الهدف', 'Choose the product or goal') : planMissing(plans, plan, t)} onClose={onClose}
      save={async () => { await pr(source, 'discussion.save', { id: talk.id, ...(place.goalId ? { goalId: place.goalId } : { productId: place.productId }), ...planArg(plans, plan) }); onSaved(); }}>
      <PlacePicker label={t('المنتج أو المنتج الفرعي أو الهدف', 'Product, subproduct or goal')} required value={place} onChange={(next) => { setPlace(next); setPlan(''); }} />
      <PlanPicker place={place} value={plan} onChange={setPlan} onPlans={setPlans} />
    </FormWindow>
  );
}
