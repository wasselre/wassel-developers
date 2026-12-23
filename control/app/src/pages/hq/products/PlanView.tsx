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
import { fileLink, pr, type Doc, type DocDetail, type Mark, type StoredFile, type Version } from '../../../data/products';
import { blocks, plain, type Section } from './markdown';
import { DocForm, FormWindow, PlacePicker, StartForm, type Subject } from './forms';
import { InlineText, LiveLinks, PageState, useArea, useFail, useOne, useWords, whenWords } from './parts';
import { Rich, SectionNames, sections, type Picked } from './Rich';
import { EMPTY } from './Writer';
import { count, viaWords } from './words';
import type { Talk } from '../../../data/products';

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
export function CommentWhere({ picked, subject, onClose }: { picked: PickedLines; subject: Subject; onClose: () => void }) {
  const { navigate, me } = useArea();
  const { t } = useWords();
  const [state, reload] = useOne<Talk[]>('discussions', subject.goalId ? { goalId: subject.goalId } : { productId: subject.productId });
  const [fresh, setFresh] = useState(false);
  const go = (id: string) => { holdFor(me.id, id, picked); onClose(); navigate({ name: 'discussion', id }); };
  if (fresh) return <StartForm subject={subject} onClose={onClose} onSaved={(id) => go(id)} />;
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

/** The plan on a goal's or product's page. */
export function PlanCard({ plan, subject, canPlan, onChanged }: { plan: Doc | null; subject: Subject; canPlan: boolean; onChanged: () => void }) {
  const { t } = useWords();
  const { navigate } = useArea();
  const [writing, setWriting] = useState(false);
  if (!plan) {
    return (
      <>
        <EmptyLine message={t('لا توجد خطة بعد', 'No plan yet')} action={{ label: t('كتابة الخطة', 'Write the plan'), onClick: () => setWriting(true), disabledReason: canPlan ? undefined : t('تحتاج صلاحية كتابة الخطط', 'You need permission to write plans') }} />
        {writing && <DocForm kind="plan" subject={subject} onClose={() => setWriting(false)} onSaved={onChanged} />}
      </>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      {plan.proposed && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl bg-brand-cream px-3 py-2 text-base">
          <StatusChip tone="sand">{t('تعديل ينتظر الموافقة', 'A change waits to be agreed')}</StatusChip>
          <span className="min-w-0 flex-1 text-brand-earth">{plan.proposed.waitingOn?.length ? `${t('ننتظر', 'Waiting on')} ${plan.proposed.waitingOn.map((p) => p.name).join(t('، ', ', '))}` : ''}</span>
          <Button onClick={() => navigate({ name: 'doc', id: plan.id, version: plan.proposed!.id })}>{t('فتحه', 'Open it')}</Button>
        </div>
      )}
      {plan.current && <PlanBody id={plan.id} subject={subject} />}
    </div>
  );
}

function PlanBody({ id, subject }: { id: string; subject: Subject }) {
  const { t } = useWords();
  const { navigate } = useArea();
  const [state, reload] = useOne<DocDetail>('doc', { id });
  const [full, setFull] = useState(false);
  const [picked, setPicked] = useState<PickedLines | null>(null);
  if (state.kind !== 'ready') return state.kind === 'loading' ? <LoadingShapes variant="list" label={t('جارٍ التحميل', 'Loading')} /> : <PageState state={state} onRetry={reload} />;
  const version = state.data.current;
  if (!version) return null;
  return (
    <>
      <VersionLine version={version} />
      <ShortReader version={version} docTitle={state.data.title} onFull={() => setFull(true)} onPick={setPicked} />
      {full && (
        <Overlay open size="wide" title={state.data.title} onClose={() => setFull(false)} secondary={{ label: t('فتح صفحة الخطة', 'Open the plan’s page'), onClick: () => { setFull(false); navigate({ name: 'doc', id }); } }}>
          <FullReader version={version} docTitle={state.data.title} onPick={(next) => { setFull(false); setPicked(next); }} />
        </Overlay>
      )}
      {picked && <CommentWhere picked={picked} subject={subject} onClose={() => setPicked(null)} />}
    </>
  );
}

/** Moves a discussion under a product or a goal. */
export function MoveTalk({ talk, onClose, onSaved }: { talk: Talk; onClose: () => void; onSaved: () => void }) {
  const { source } = useArea();
  const { t } = useWords();
  const [place, setPlace] = useState<Subject>({});
  return (
    <FormWindow title={t('نقل النقاش', 'Move the discussion')} blocked={!place.goalId && !place.productId ? t('اختر المكان', 'Choose the place') : undefined} onClose={onClose}
      save={async () => { await pr(source, 'discussion.save', { id: talk.id, ...(place.goalId ? { goalId: place.goalId } : { productId: place.productId }) }); onSaved(); }}>
      <PlacePicker label={t('المنتج أو الهدف', 'Product or goal')} required value={place} onChange={setPlace} />
    </FormWindow>
  );
}
