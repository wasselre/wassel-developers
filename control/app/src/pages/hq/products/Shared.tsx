// What a product and a goal share: "Now", what they wait on, and the tabs for discussions, decisions, documents and
// relationships.
import { useState } from 'react';
import { Button } from '@/components/ui/standard/Button';
import { FilterChip, StatusChip } from '@/components/ui/standard/Chips';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { Tabs } from '@/components/ui/standard/Tabs';
import { pr, subjectArgs, DISCUSS, PLAN, BUILD, type Counts, type Decision, type Doc, type Now, type Relations, type Talk, type Wait } from '../../../data/products';
import { useUndoableAction } from '@/components/ui/standard/useUndoableAction';
import { DecisionForm, DocForm, NowForm, StartForm, WaitForm, type Subject } from './forms';
import { Card, Fold, InlineText, PageState, Row, Rows, stepTone, TalkPlace, useArea, useBusy, useFail, useMay, useOne, useWords, waitName, whenWords } from './parts';
import { Rich } from './Rich';
import { docName, docWords, fullName, messagesWords, sinceWords, stepWords, talkWords, viaWords } from './words';

export type SharedTab = 'discussions' | 'decisions' | 'documents' | 'relations';

/** `plain`: without a box of its own, at the top of the list it speaks about. */
export function NowCard({ now, subject, mine, waits, onChanged, plain = false }: { now: Now; subject: Subject; mine: boolean; waits: Wait[]; onChanged: () => void; plain?: boolean }) {
  const { source } = useArea();
  const { t, language } = useWords();
  const may = useMay();
  const { report, banner } = useFail();
  const { busy, run } = useBusy(report);
  const [open, setOpen] = useState<'now' | null>(null);
  const answer = (accept: boolean) => run(accept ? 'yes' : 'no', async () => { await pr(source, 'now.answer', { ...subjectArgs(subject), accept }); onChanged(); });
  const writes = may(PLAN) || may(BUILD);
  const Box = plain ? PlainSection : Card;
  const phone = useNarrowScreen();
  return (
    <Box title={t('الآن', 'Now')} actions={<><>{now?.old && <StatusChip tone="sand">{t('ربما لم يعد دقيقاً', 'Possibly out of date')}</StatusChip>}</><Button tone="secondary" onClick={() => setOpen('now')} disabledReason={writes ? undefined : t('تحتاج صلاحية', 'You need permission')}>{t('تحديث', 'Update')}</Button></>}>
      <div className="flex flex-col gap-3">
        {banner}
        {now?.body ? <div>{plain ? <Fold lines={phone ? 3 : 6}><Rich text={now.body} /></Fold> : <Rich text={now.body} />}<p className="m-0 text-sm text-brand-earth">{now.by?.name} {viaWords(now.via, t)} · {now.at ? whenWords(now.at, language) : ''}</p></div> : <EmptyLine message={t('لم يُكتب أين وصلنا بعد', 'Nobody has written where things stand yet')} />}
        {now?.draft && (
          <div className="rounded-xl bg-brand-cream p-3">
            <p className="m-0 text-sm font-bold text-brand-earth">{t('مسودة من', 'Draft from')} {now.draftBy?.name} {viaWords(now.draftVia, t)}</p>
            <Rich text={now.draft} />
            {mine && <div className="mt-2 flex flex-wrap gap-2"><Button tone="secondary" busy={busy === 'yes'} onClick={() => { void answer(true); }}>{t('اعتمادها', 'Approve it')}</Button><Button tone="quiet" busy={busy === 'no'} onClick={() => { void answer(false); }}>{t('تجاهلها', 'Drop it')}</Button></div>}
          </div>
        )}
        {waits.length > 0 && <ul className="m-0 flex list-none flex-col gap-1 p-0 text-base leading-7">{waits.map((w) => <li key={w.id}><strong>{t('ننتظر', 'Waiting on')}</strong> <bdi>{waitName(w, language)}</bdi>{w.contact && ` (${t('يتابعه', 'with')} ${w.contact.name})`} · {sinceWords(w.days, language)}</li>)}</ul>}
      </div>
      {open && <NowForm subject={subject} body={now?.draft && mine ? now.draft : now?.body ?? ''} mine={mine} onClose={() => setOpen(null)} onSaved={onChanged} />}
    </Box>
  );
}

export function PlainSection({ title, actions, children }: { title: string; actions?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="py-3">
      <div className="flex min-h-10 flex-wrap items-center justify-between gap-2"><h2 className="m-0 text-lg font-bold leading-8">{title}</h2>{actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}</div>
      {children}
    </section>
  );
}

export function SharedTabs({ subject, counts, tab, onTab, canLead, first, onChanged }: {
  subject: Subject; counts: Counts; tab: string; onTab: (tab: string) => void; canLead: boolean; first?: { key: string; label: string; count?: number; content: React.ReactNode }[]; onChanged: () => void;
}) {
  const { t } = useWords();
  return (
    <Tabs label={t('أقسام الصفحة', 'Page sections')} selectedKey={tab} onChange={onTab} items={[
      ...(first ?? []),
      { key: 'discussions', label: t('النقاشات', 'Discussions'), count: counts.discussions, content: <TalkList subject={subject} /> },
      { key: 'decisions', label: t('القرارات', 'Decisions'), count: counts.decisions, content: <DecisionList subject={subject} canLead={canLead} onChanged={onChanged} /> },
      { key: 'documents', label: t('المستندات', 'Documents'), count: counts.documents, content: <DocList subject={subject} onChanged={onChanged} /> },
      { key: 'relations', label: t('الارتباطات', 'Relationships'), count: counts.relations, content: <RelationsList about={subject} onChanged={onChanged} canAdd /> },
    ]} />
  );
}

const unsaidPlan = (talk: Talk) => !talk.plan && !talk.noPlan;
export function TalkList({ subject }: { subject: Subject }) {
  const { navigate } = useArea();
  const { t, language } = useWords();
  const may = useMay();
  const [state, reload] = useOne<Talk[]>('discussions', subject.goalId ? subjectArgs(subject) : { ...subjectArgs(subject), inside: true });
  const [open, setOpen] = useState(false);
  const [closed, setClosed] = useState(false);
  const [loose, setLoose] = useState(false);
  const start = { label: t('نقاش جديد', 'New discussion'), onClick: () => setOpen(true), disabledReason: may(DISCUSS) ? undefined : t('تحتاج صلاحية النقاش', 'You need permission to discuss') };
  const list = state.kind === 'ready' ? state.data.filter((talk) => (closed || !talk.closedAt) && (!loose || unsaidPlan(talk))) : [];
  const unsaid = state.kind === 'ready' && state.data.some((talk) => !talk.closedAt && unsaidPlan(talk));
  return (
    <div className="flex flex-col gap-2 py-3">
      {state.kind !== 'ready' ? <PageState state={state} onRetry={reload} variant="list" /> : list.length === 0 && !loose ? <EmptyLine message={t('لا توجد نقاشات مفتوحة', 'No open discussions')} action={start} /> : (
        <>
          <div className="flex flex-wrap items-center gap-2"><Button tone="secondary" onClick={start.onClick} disabledReason={start.disabledReason}>{start.label}</Button>{(unsaid || loose) && <FilterChip pressed={loose} onChange={setLoose}>{t('خطتها لم تُحدد', 'Plan not chosen')}</FilterChip>}</div>
          <Rows label={t('النقاشات', 'Discussions')}>{list.map((talk) => (
            <li key={talk.id}><Row to={{ name: 'discussion', id: talk.id }} title={<bdi>{talk.title}</bdi>}
              note={<><TalkPlace talk={talk} /><span className="line-clamp-1"><bdi>{talk.last?.by?.name ?? talk.by?.name ?? ''}</bdi>: <bdi>{talk.last?.text ?? ''}</bdi></span><span className="block">{messagesWords(talk.messages, language)} · {whenWords(talk.lastAt, language, new Date(), true)}</span></>}
              end={<>{talk.unread > 0 && <StatusChip tone="sand">{t(`${talk.unread} جديدة`, `${talk.unread} new`)}</StatusChip>}{talk.kind !== 'discussion' && <StatusChip>{t(...talkWords[talk.kind])}</StatusChip>}{talk.waitingOn[0] && <StatusChip tone="sand">{`${t('ننتظر', 'Waiting on')} ${talk.waitingOn[0].name}`}</StatusChip>}{talk.closedAt && <StatusChip>{t('مغلق', 'Closed')}</StatusChip>}</>} /></li>
          ))}</Rows>
        </>
      )}
      {state.kind === 'ready' && state.data.some((talk) => talk.closedAt) && <div><FilterChip pressed={closed} onChange={setClosed}>{t('إظهار النقاشات المغلقة', 'Show closed discussions')}</FilterChip></div>}
      {open && <StartForm subject={subject} onClose={() => setOpen(false)} onSaved={(id) => navigate({ name: 'discussion', id })} />}
    </div>
  );
}

export function DecisionList({ subject, canLead, onChanged }: { subject: Subject; canLead: boolean; onChanged: () => void }) {
  const { source, navigate, reloadTurn } = useArea();
  const { t, language } = useWords();
  const may = useMay();
  const { report, banner } = useFail();
  const { busy, run } = useBusy(report);
  const [state, reload, , refresh] = useOne<Decision[]>('decisions', subjectArgs(subject));
  const [open, setOpen] = useState(false);
  const [refusing, setRefusing] = useState<string | null>(null);
  const done = () => { refresh(); onChanged(); reloadTurn(); };
  const add = { label: t('حفظ قرار', 'Save a decision'), onClick: () => setOpen(true), disabledReason: may(DISCUSS) ? undefined : t('تحتاج صلاحية النقاش', 'You need permission to discuss') };
  const list = state.kind === 'ready' ? state.data.filter((d) => d.state !== 'withdrawn') : [];
  return (
    <div className="flex flex-col gap-3 py-3">
      {banner}
      {state.kind !== 'ready' ? <PageState state={state} onRetry={reload} variant="list" /> : list.length === 0 ? <EmptyLine message={t('لا توجد قرارات بعد', 'No decisions yet')} action={add} /> : (
        <>
          <div><Button tone="secondary" onClick={add.onClick} disabledReason={add.disabledReason}>{add.label}</Button></div>
          <ul className="pr-rows m-0 list-none p-0">{list.map((d) => (
            <li key={d.id} className="flex flex-wrap items-start justify-between gap-2 py-3">
              <div className="min-w-0 flex-1">
                <Rich text={d.body} />
                <p className="m-0 text-sm leading-6 text-brand-earth">{d.state === 'suggested' ? `${t('اقتراح من', 'Suggested by')} ${d.suggestedBy?.name ?? ''} · ${whenWords(d.at, language)}` : `${t('قرار', 'Decided by')} ${d.by?.name ?? ''} · ${whenWords(d.decidedAt ?? d.at, language)}`}{!subject.goalId && d.goalTitle ? ` · ${d.goalTitle}` : ''}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {d.state === 'suggested' && <StatusChip tone="sand">{t('ينتظر القرار', 'Waits to be decided')}</StatusChip>}
                {d.state === 'suggested' && canLead && <Button tone="secondary" busy={busy === d.id} onClick={() => { void run(d.id, async () => { await pr(source, 'decision.answer', { id: d.id, accept: true }); done(); }); }}>{t('اعتماد', 'Accept')}</Button>}
                {d.state === 'suggested' && canLead && <Button tone="quiet" onClick={() => setRefusing(d.id)}>{t('رفض', 'Decline')}</Button>}
                {d.discussionId && <Button tone="quiet" onClick={() => navigate({ name: 'discussion', id: d.discussionId! })}>{t('فتح النقاش', 'Open the discussion')}</Button>}
              </div>
            </li>
          ))}</ul>
        </>
      )}
      {open && <DecisionForm subject={subject} canLead={canLead} onClose={() => setOpen(false)} onSaved={done} />}
      <ConfirmAction open={refusing !== null} onClose={() => setRefusing(null)} title={t('رفض هذا الاقتراح؟', 'Decline this suggestion?')} consequence={t('لن يصير قراراً. يمكن اقتراحه من جديد.', 'It will not become a decision. It can be suggested again.')} actionLabel={t('رفض', 'Decline')}
        onConfirm={async () => { await pr(source, 'decision.answer', { id: refusing, accept: false }); setRefusing(null); done(); }} />
    </div>
  );
}

export function DocList({ subject, onChanged }: { subject: Subject; onChanged: () => void }) {
  const { navigate } = useArea();
  const { t, language } = useWords();
  const may = useMay();
  const [away, setAway] = useState(false);
  const [state, reload] = useOne<Doc[]>('docs', { ...subjectArgs(subject), archived: away });
  const [open, setOpen] = useState(false);
  const add = { label: t('مستند جديد', 'New document'), onClick: () => setOpen(true), disabledReason: may(PLAN) || may(BUILD) ? undefined : t('تحتاج صلاحية كتابة المستندات', 'You need permission to write documents') };
  return (
    <div className="flex flex-col gap-2 py-3">
      {state.kind !== 'ready' ? <PageState state={state} onRetry={reload} variant="list" /> : state.data.length === 0 ? <EmptyLine message={t('لا توجد مستندات بعد', 'No documents yet')} action={add} /> : (
        <>
          <div><Button tone="secondary" onClick={add.onClick} disabledReason={add.disabledReason}>{add.label}</Button></div>
          <Rows label={t('المستندات', 'Documents')}>{state.data.map((doc) => {
            const v = doc.current ?? doc.proposed;
            return <li key={doc.id}><Row to={{ name: 'doc', id: doc.id }} title={<bdi>{doc.title}</bdi>} note={v ? `${t(`النسخة ${v.no}`, `Version ${v.no}`)} · ${v.by?.name ?? ''} · ${whenWords(v.at, language, new Date(), true)}${v.file ? ` · ${v.file.name}` : ''}` : ''}
              end={<><StatusChip>{t(...docWords[doc.type])}</StatusChip>{doc.kind === 'plan' && doc.proposed && <StatusChip tone="sand">{t('ينتظر الموافقة', 'Waits to be agreed')}</StatusChip>}{doc.archivedAt && <StatusChip>{t('مؤرشف', 'Put away')}</StatusChip>}</>} /></li>;
          })}</Rows>
        </>
      )}
      <div><FilterChip pressed={away} onChange={setAway}>{t('إظهار المؤرشف', 'Show what was put away')}</FilterChip></div>
      {open && <DocForm subject={subject} onClose={() => setOpen(false)} onSaved={(doc) => { onChanged(); navigate({ name: 'doc', id: doc.id }); }} />}
    </div>
  );
}

export function RelationsList({ about, onChanged, canAdd }: { about: Subject & { docId?: string }; onChanged?: () => void; canAdd?: boolean }) {
  const { source } = useArea();
  const { t, language } = useWords();
  const may = useMay();
  const { report, banner } = useFail();
  const { run: runBusy } = useBusy(report);
  const { run } = useUndoableAction();
  const [state, reload, , refresh] = useOne<Relations>('relations', about.docId ? { docId: about.docId } : subjectArgs(about));
  const [open, setOpen] = useState(false);
  const changed = () => { refresh(); onChanged?.(); };
  if (state.kind !== 'ready') return <PageState state={state} onRetry={reload} variant="list" />;
  const { waiting, holding, mentioned } = state.data;
  const writes = may(PLAN) || may(BUILD);
  const end = (w: Wait) => runBusy(w.id, () => run({
    action: async () => { await pr(source, 'wait.end', { id: w.id }); changed(); },
    undo: async () => { await pr(source, 'wait.add', { ...subjectArgs(w), ...(w.onGoalId ? { onGoalId: w.onGoalId } : w.onProduct ? { onProductId: w.onProduct.id } : { outside: w.outside, contactId: w.contact?.id }), why: w.why }); changed(); },
    message: t('لم نعد ننتظره', 'No longer waiting'),
  }));
  return (
    <div className="flex flex-col gap-4 py-3">
      {banner}
      {canAdd && (
        <section>
          <div className="mb-1 flex flex-wrap items-center justify-between gap-2"><h3 className="m-0 text-lg font-bold">{t('ننتظر', 'Waiting on')}</h3><Button tone="secondary" onClick={() => setOpen(true)} disabledReason={writes ? undefined : t('تحتاج صلاحية', 'You need permission')}>{t('إضافة', 'Add')}</Button></div>
          {waiting.length === 0 ? <EmptyLine message={t('لا ننتظر شيئاً', 'Waiting on nothing')} /> : (
            <ul className="pr-rows m-0 list-none p-0">{waiting.map((w) => (
              <li key={w.id} className="flex items-center gap-2">
                <div className="min-w-0 flex-1"><Row to={w.onGoalId ? { name: 'goal', id: w.onGoalId } : w.onProduct ? { name: 'product', id: w.onProduct.id } : undefined} title={<bdi>{waitName(w, language)}</bdi>}
                  note={[w.why, w.contact && `${t('يتابعه', 'with')} ${w.contact.name}`, `${sinceWords(w.days, language)}`].filter(Boolean).join(' · ')} end={w.onStep && <StatusChip tone={stepTone(w.onStep)}>{t(...stepWords[w.onStep])}</StatusChip>} /></div>
                {writes && <Button tone="quiet" onClick={() => { void end(w); }}>{t('انتهى الانتظار', 'Waiting is over')}</Button>}
              </li>
            ))}</ul>
          )}
        </section>
      )}
      {canAdd && (
        <section>
          <h3 className="m-0 mb-1 text-lg font-bold">{t('ما ينتظره', 'Waiting on it')}</h3>
          {holding.length === 0 ? <EmptyLine message={t('لا شيء ينتظره', 'Nothing waits on it')} /> : <Rows label={t('ما ينتظره', 'Waiting on it')}>{holding.map((w) => <li key={w.id}><Row to={w.goalId ? { name: 'goal', id: w.goalId } : { name: 'product', id: w.productId! }} title={<bdi>{w.title ?? fullName(w.product, language)}</bdi>} note={[w.title && fullName(w.product, language), w.why, `${sinceWords(w.days, language)}`].filter(Boolean).join(' · ')} /></li>)}</Rows>}
        </section>
      )}
      <section>
        {canAdd && <h3 className="m-0 mb-1 text-lg font-bold">{t('مذكور في', 'Mentioned in')}</h3>}
        {mentioned.length === 0 ? <EmptyLine message={t('لم يُذكر في مكان آخر بعد', 'Not mentioned anywhere else yet')} /> : (
          <Rows label={t('مذكور في', 'Mentioned in')}>{mentioned.map((m) => (
            <li key={m.id}><Row to={m.discussionId ? { name: 'discussion', id: m.discussionId, message: m.messageId ?? undefined } : { name: 'doc', id: m.docId! }} title={<bdi>{docName(m.title, language)}</bdi>}
              note={<><span className="block" dir="auto">«<InlineText text={m.snippet.replace(/\]\(hq:[^)]*\)/g, '').replace(/\[/g, '')} />»</span><span>{m.by?.name} · {whenWords(m.at, language, new Date(), true)}{m.goalTitle ? ` · ${m.goalTitle}` : m.product ? ` · ${fullName(m.product, language)}` : ''}</span></>} /></li>
          ))}</Rows>
        )}
      </section>
      {open && <WaitForm subject={about} onClose={() => setOpen(false)} onSaved={changed} />}
    </div>
  );
}
