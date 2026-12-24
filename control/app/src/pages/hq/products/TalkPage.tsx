// A discussion: the only place people talk. The plan (or a document, or an earlier message) can stand beside it; chosen
// lines become comments inside the next message, sent together. Long messages fold; the full view opens all of it.
import { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCheck, MessageSquareReply, PanelRightOpen } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { Overlay } from '@/components/ui/standard/Overlay';
import { PageTop } from '@/components/ui/standard/PageTop';
import { SearchBox } from '@/components/ui/standard/SearchBox';
import { SelectField } from '@/components/ui/standard/SelectField';
import { ViewSwitch } from '@/components/ui/standard/ViewSwitch';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import type { ActionsMenuItem } from '@/components/ui/standard/ActionsMenu';
import { pr, BUILD, DISCUSS, PLAN, type Comment, type DocDetail, type Message, type StoredFile, type TalkDetail, type Version } from '../../../data/products';
import type { HqRoute } from '../routes';
import { routeHref } from '../routes';
import { AskField, Attach, DecisionForm, DocForm, FormWindow, GoalForm, written, type Subject } from './forms';
import { plain, toStored } from './markdown';
import { Fold, LiveLinks, PageState, useArea, useBusy, useFail, useKept, useMay, useOne, TalkPlace, talkLevels, useWords, whenWords, Card } from './parts';
import { FileOpen, FullReader, MoveTalk, ShortReader, VersionLine, WithBody, draftKey, versionState, linesText, newDraft, type Held, type PickedLines, type TalkDraft } from './PlanView';
import { Rich } from './Rich';
import { EMPTY, Writer, type Written } from './Writer';
import { docName, docTitle, docWords, fullName, planName, talkWords, viaWords } from './words';

type Actions = {
  reply: (comment: Comment) => void; settle: (comment: Comment, settled: boolean) => void; apply: (comment: Comment) => void; quote: (message: Message, lines: { from: number; to: number }) => void;
  edit: (message: Message) => void; seen: (message: Message) => void; openQuote: (comment: Comment) => void; toggleTurn: string | null;
};

export default function TalkPage({ route }: { route: Extract<HqRoute, { name: 'discussion' }> }) {
  const { source, navigate, reloadTurn, me } = useArea();
  const { t, language } = useWords();
  const may = useMay();
  const phone = useNarrowScreen();
  const [state, reload, replace, refresh] = useOne<TalkDetail>('discussion', { id: route.id });
  const { report, banner, clear } = useFail();
  const { busy, run } = useBusy(report);
  const [draft, setDraft, clearDraft] = useKept<TalkDraft>(draftKey(route.id), useMemo(newDraft, [route.id]));
  const [files, setFiles] = useState<StoredFile[]>([]);
  const [beside, setBeside] = useState<string | null>(null);
  const [besideVersion, setBesideVersion] = useState<{ id: string; from?: number; to?: number } | null>(null);
  const [full, setFull] = useState<'talk' | 'plan' | null>(null);
  const [window_, setWindow] = useState<'decision' | 'goal' | 'move' | 'close' | 'rename' | null>(null);
  const [applying, setApplying] = useState<Comment | null>(null);
  const [replying, setReplying] = useState<Comment | null>(null);
  const [editing, setEditing] = useState<Message | null>(null);
  const [attaching, setAttaching] = useState(false);
  const talk = state.kind === 'ready' ? state.data : null;

  // Opening a discussion reads it: what is new stops counting, and named people see it left their list once they answer.
  const unread = talk?.unread ?? 0;
  useEffect(() => { if (unread > 0) pr(source, 'read', { discussionId: route.id }).then(reloadTurn).catch(() => { /* it stays unread */ }); }, [unread, route.id, source, reloadTurn]);
  // New messages arrive by themselves; a lost connection leaves what is on screen as it is.
  useEffect(() => {
    let open = true;
    const timer = setInterval(() => { if (document.visibilityState === 'visible') pr<TalkDetail>(source, 'discussion', { id: route.id }).then((next) => { if (open) replace(next); }).catch(() => { /* next time */ }); }, 20_000);
    return () => { open = false; clearInterval(timer); };
  }, [source, route.id, replace]);

  const back = () => navigate(talk?.goalId ? { name: 'goal', id: talk.goalId } : talk?.productId ? { name: 'product', id: talk.productId } : { name: 'turn' });
  if (!talk) return <><PageTop title={t('النقاش', 'Discussion')} phone={phone} /><PageState state={state} onRetry={reload} back={() => navigate({ name: 'turn' })} /></>;

  const can = may(DISCUSS);
  const place: Subject = talk.goalId ? { goalId: talk.goalId, label: talk.goalTitle ?? '' } : talk.productId ? { productId: talk.productId, label: fullName(talk.product, language) } : {};
  const text = toStored(draft.text.text, draft.text.tokens).trim();
  const ready = (text !== '' || draft.comments.some((c) => c.body.trim())) && draft.comments.every((c) => c.body.trim());
  const send = () => ready && run('send', async () => {
    clear();
    await pr(source, 'message.post', {
      discussionId: talk.id, body: text, needsReply: draft.needsReply, files: files.map((f) => f.id), clientKey: draft.key,
      comments: draft.comments.map((c) => ({ ...(c.versionId ? { versionId: c.versionId } : { messageId: c.messageId }), from: c.from, to: c.to, body: c.body.trim() })),
    });
    clearDraft(); setDraft(newDraft()); setFiles([]); setAttaching(false); refresh(); reloadTurn();
  });
  const hold = (held: Held) => { setDraft((now) => ({ ...now, comments: [...now.comments, held] })); setFull((open) => (open === 'plan' ? 'talk' : open)); };
  const pickPlan = (picked: PickedLines) => hold({ versionId: picked.versionId, from: picked.from, to: picked.to, quote: picked.quote, title: picked.docTitle, body: '' });
  const actions: Actions = {
    toggleTurn: busy, reply: setReplying, apply: setApplying, edit: setEditing,
    settle: (comment, settled) => { void run(`settle:${comment.id}`, async () => { await pr(source, 'comment.settle', { id: comment.id, settled }); refresh(); }); },
    quote: (message, lines) => hold({ messageId: message.id, ...lines, quote: linesText(message.body, lines), title: t(`رسالة ${message.by?.name ?? ''}`, `${message.by?.name ?? ''}’s message`), body: '' }),
    seen: (message) => { void run(`seen:${message.id}`, async () => { await pr(source, 'seen', { id: message.myTurn }); refresh(); reloadTurn(); }); },
    openQuote: (comment) => {
      if (comment.docId) { setBeside(comment.docId); setBesideVersion(comment.versionId && comment.from && comment.to ? { id: comment.versionId, from: comment.from, to: comment.to } : null); setFull(null); }
      else if (comment.onMessageId) document.getElementById(`m-${comment.onMessageId}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    },
  };
  const composer = can && !talk.closedAt ? (
    <Composer draft={draft} setDraft={setDraft} files={files} setFiles={setFiles} attaching={attaching} setAttaching={setAttaching} send={send} busy={busy === 'send'} ready={ready} />
  ) : <p className="m-0 text-base text-brand-earth">{talk.closedAt ? t('هذا النقاش مغلق. افتحه من جديد لتكتب فيه.', 'This discussion is closed. Open it again to write.') : t('يمكنك قراءة هذا النقاش فقط، والكتابة فيه تحتاج إلى صلاحية.', 'You can read this discussion. Writing needs permission.')}</p>;
  const planId = beside ?? talk.planId;
  const levels = talkLevels(talk, language);
  const closer = talk.mine || talk.canLead;
  const notCloser = t('لمن بدأ النقاش أو مدير المنتج', 'For whoever started it or the product manager');
  const menu: ActionsMenuItem[] = [
    ...(planId ? [{ key: 'plan', label: beside ? t('إخفاء الخطة', 'Hide the plan') : talk.plan ? t('عرض الخطة بجانب النقاش', 'Plan beside it') : t('عرض خطة بجانب النقاش', 'Show a plan beside it'), onClick: () => { setBeside(beside ? null : planId); setBesideVersion(null); } }] : []),
    { key: 'full', label: t('عرض كامل', 'Full view'), onClick: () => setFull('talk') },
    ...(!talk.goalId ? [{ key: 'goal', label: t('تحويله إلى هدف', 'Turn into a goal'), onClick: () => setWindow('goal'), disabledReason: may(PLAN) ? undefined : t('تحتاج صلاحية التخطيط', 'You need permission to plan') }] : []),
    { key: 'move', label: t('تغيير المنتج أو الهدف أو الخطة', 'Change its product, goal or plan'), onClick: () => setWindow('move'), disabledReason: closer ? undefined : notCloser },
    { key: 'rename', label: t('تغيير العنوان', 'Change the title'), onClick: () => setWindow('rename'), disabledReason: closer ? undefined : notCloser },
    talk.closedAt
      ? { key: 'open', label: t('فتحه من جديد', 'Open again'), onClick: () => { void run('open', async () => { await pr(source, 'discussion.save', { id: talk.id, closed: false }); refresh(); }); }, disabledReason: closer ? undefined : notCloser }
      : { key: 'close', label: t('إغلاق النقاش', 'Close the discussion'), onClick: () => setWindow('close'), disabledReason: closer ? undefined : notCloser },
  ];
  const thread = (every: boolean) => <Thread talk={talk} every={every} actions={actions} jump={route.message} can={can} />;

  return (
    <LiveLinks texts={talk.list.flatMap((m) => [m.body, ...m.comments.map((c) => c.body)])}>
      <div className="mx-auto flex w-full max-w-[1500px] flex-col gap-4">
        <PageTop title={talk.title} kind={t(...talkWords[talk.kind])} phone={phone}
          breadcrumb={levels.length ? levels.map((level) => ({ label: level.name, href: routeHref(level.to), onClick: () => navigate(level.to) })) : [{ label: t('المطلوب مني', 'My turn'), onClick: back, href: routeHref({ name: 'turn' }) }]}
          tags={[...(talk.closedAt ? [{ key: 'closed', label: t('مغلق', 'Closed'), tone: 'quiet' as const }] : []), ...(talk.waitingOn.length ? [{ key: 'wait', label: `${t('ننتظر', 'Waiting on')} ${talk.waitingOn.map((p) => (p.id === me.id ? t('ردك', 'you') : p.name)).join(t('، ', ', '))}`, tone: 'sand' as const }] : [])]}
          secondaryButton={can ? { label: t('حفظ قرار', 'Save a decision'), onClick: () => setWindow('decision') } : undefined} menu={menu} />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-base leading-7"><TalkPlace talk={talk} links path={phone} />{!talk.plan && !talk.noPlan && closer && talk.docs.some((doc) => doc.kind === 'plan') && <Button tone="secondary" onClick={() => setWindow('move')}>{t('ربطه بخطة', 'Link it to a plan')}</Button>}</div>
        {banner}
        {talk.closedNote && <p className="m-0 text-base leading-7"><strong>{t('أُغلق:', 'Closed:')}</strong> <bdi>{talk.closedNote}</bdi></p>}
        <Decisions talk={talk} onChanged={() => { refresh(); reloadTurn(); }} report={report} />
        <div className={`pr-side-by-side ${beside ? 'pr-side-by-side--two' : ''}`}>
          {beside && (
            <Beside docs={talk.docs} id={beside} version={besideVersion} onChoose={(id) => { setBeside(id); setBesideVersion(null); }} onVersion={(id) => setBesideVersion({ id })} onPick={can ? pickPlan : undefined} onFull={() => setFull('plan')} onClose={() => setBeside(null)} />
          )}
          <section aria-label={t('الرسائل', 'Messages')} className="flex min-w-0 flex-col gap-3">
            {thread(false)}
            {composer}
          </section>
        </div>
        {full && (
          <Overlay open size="wide" title={talk.title} onClose={() => setFull(null)}>
            <div className="flex flex-col gap-3">
              {planId && <ViewSwitch id="talk-full" panelId="talk-full-panel" label={t('ما يُعرض', 'What is shown')} value={full} onChange={(key) => setFull(key as 'talk' | 'plan')} items={[{ key: 'talk', label: t('النقاش', 'Discussion') }, { key: 'plan', label: t('الخطة', 'Plan') }]} />}
              <div id="talk-full-panel" role={planId ? 'tabpanel' : undefined}>
                {full === 'plan' && planId ? <FullDoc docs={talk.docs} id={planId} version={besideVersion?.id ?? null} onChoose={(id) => { setBeside(id); setBesideVersion(null); }} onVersion={(id) => { setBeside(planId); setBesideVersion({ id }); }} onPick={can ? pickPlan : undefined} /> : (
                  <>
                    <FullTalk talk={talk} actions={actions} can={can} />
                    <div className="sticky bottom-0 -mx-1 mt-3 bg-white px-1 pt-2">{composer}</div>
                  </>
                )}
              </div>
            </div>
          </Overlay>
        )}
        {window_ === 'decision' && <DecisionForm subject={place} discussionId={talk.id} canLead={talk.canLead} onClose={() => setWindow(null)} onSaved={() => { refresh(); reloadTurn(); }} />}
        {window_ === 'goal' && <GoalForm place={{ productId: talk.productId, label: fullName(talk.product, language) }} from={{ title: talk.title, want: talk.list[0]?.body, discussionId: talk.id }} onClose={() => setWindow(null)} onSaved={(goal) => navigate({ name: 'goal', id: goal.id })} />}
        {window_ === 'move' && <MoveTalk talk={talk} onClose={() => setWindow(null)} onSaved={refresh} />}
        {window_ === 'close' && <CloseForm id={talk.id} onClose={() => setWindow(null)} onSaved={() => { refresh(); reloadTurn(); }} />}
        {window_ === 'rename' && <RenameForm talk={talk} onClose={() => setWindow(null)} onSaved={refresh} />}
        {applying && <ApplyForm comment={applying} place={place} mayPlan={may(PLAN) || may(BUILD)} onClose={() => setApplying(null)} onSaved={refresh} />}
        {replying && <ReplyForm talkId={talk.id} comment={replying} onClose={() => setReplying(null)} onSaved={() => { refresh(); reloadTurn(); }} />}
        {editing && <EditForm message={editing} onClose={() => setEditing(null)} onSaved={refresh} />}
      </div>
    </LiveLinks>
  );
}

// The messages ---------------------------------------------------------------------------------------------------------

function Thread({ talk, every, actions, jump, can }: { talk: TalkDetail; every: boolean; actions: Actions; jump?: string; can: boolean }) {
  const { t } = useWords();
  const [all, setAll] = useState(every);
  // What was unread when the page opened stays shown, though reading it marks it read.
  const readAt = useRef(talk.readAt);
  const last = talk.list.length - 1;
  const isShown = (m: Message, i: number) => all || i === 0 || i >= last - 1 || m.id === jump || m.myTurn !== null || (!m.mine && (!readAt.current || m.at > readAt.current));
  const hidden = talk.list.filter((m, i) => !isShown(m, i)).length;
  useEffect(() => { if (jump) document.getElementById(`m-${jump}`)?.scrollIntoView({ block: 'center' }); }, [jump]);
  let told = false;
  return (
    <ol className="m-0 flex list-none flex-col gap-3 p-0">
      {talk.list.map((message, i) => {
        if (!isShown(message, i)) {
          if (told) return null;
          told = true;
          return <li key="more"><Button tone="quiet" onClick={() => setAll(true)}>{t(`رسائل سابقة: ${hidden}`, `${hidden} earlier message${hidden === 1 ? '' : 's'}`)}</Button></li>;
        }
        return <MessageCard key={message.id} message={message} actions={actions} jump={message.id === jump} can={can && !talk.closedAt} />;
      })}
    </ol>
  );
}

function FullTalk({ talk, actions, can }: { talk: TalkDetail; actions: Actions; can: boolean }) {
  const { t } = useWords();
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const list = q.length < 2 ? talk.list : talk.list.filter((m) => [m.body, m.by?.name ?? '', ...m.comments.map((c) => `${c.body} ${c.quote}`)].join(' ').toLowerCase().includes(q));
  return (
    <div className="flex flex-col gap-3">
      <SearchBox label={t('بحث في النقاش', 'Search the discussion')} placeholder={t('بحث في النقاش', 'Search the discussion')} value={query} onChange={setQuery} />
      {list.length === 0 && <p className="m-0 text-base text-brand-earth">{t('لا نتائج. جرّب كلمة أخرى.', 'Nothing found. Try another word.')}</p>}
      <ol className="m-0 flex list-none flex-col gap-3 p-0">{list.map((m) => <MessageCard key={m.id} message={m} actions={actions} can={can && !talk.closedAt} open inFull />)}</ol>
    </div>
  );
}

function MessageCard({ message, actions, jump, can, open, inFull }: { message: Message; actions: Actions; jump?: boolean; can: boolean; open?: boolean; inFull?: boolean }) {
  const { t, language } = useWords();
  const [picking, setPicking] = useState(false);
  const top = message.comments.filter((c) => !c.replyTo || !message.comments.some((x) => x.id === c.replyTo));
  return (
    <li id={inFull ? undefined : `m-${message.id}`} className={`rounded-2xl border bg-white p-4 ${message.myTurn ? 'border-brand-copper' : 'border-brand-earth/15'} ${jump ? 'pr-spot' : ''}`}>
      <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm leading-6 text-brand-earth">
        <strong className="text-base text-brand-shade"><bdi>{message.by?.name ?? t('عضو سابق', 'Someone who left')}</bdi></strong>
        {message.broughtAt ? <span>{t('من البريد', 'From email')}</span> : message.via !== 'app' && <span>{viaWords(message.via, t)}</span>}
        <span>{whenWords(message.at, language)}</span>
        {message.editedAt && <span>({t('عُدّلت', 'edited')})</span>}
        {message.asks.map((p) => <StatusChip key={p.id} tone={p.answered ? 'success' : 'sand'}>{p.answered ? t(`ردّ ${p.name}`, `${p.name} answered`) : t(`ينتظر رد ${p.name}`, `Waits for ${p.name}`)}</StatusChip>)}
      </div>
      {message.body && <Fold open={open || picking || jump}><Rich text={message.body} onPick={picking ? (lines) => { actions.quote(message, lines); setPicking(false); } : undefined} /></Fold>}
      {picking && <p className="m-0 text-sm text-brand-earth">{t('اختر السطور التي تعلّق عليها.', 'Choose the lines you want to comment on.')}</p>}
      {message.files.length > 0 && <div className="mt-2 flex flex-wrap gap-2">{message.files.map((file) => <FileOpen key={file.id} file={file} />)}</div>}
      {top.length > 0 && <ul className="m-0 mt-3 flex list-none flex-col gap-3 p-0">{top.map((c) => <CommentCard key={c.id} comment={c} actions={actions} can={can} open={open} />)}</ul>}
      {can && (
        <div className="mt-2 flex flex-wrap gap-1">
          {message.myTurn && <Button tone="secondary" icon={<CheckCheck aria-hidden="true" size={18} />} busy={actions.toggleTurn === `seen:${message.id}`} onClick={() => actions.seen(message)}>{t('اطّلعت', 'Seen')}</Button>}
          {message.body && <Button tone="quiet" aria-pressed={picking} onClick={() => setPicking(!picking)}>{picking ? t('إلغاء', 'Cancel') : t('التعليق على جزء', 'Comment on a part')}</Button>}
          {message.mine && message.body && <Button tone="quiet" onClick={() => actions.edit(message)}>{t('تعديل', 'Edit')}</Button>}
        </div>
      )}
    </li>
  );
}

function CommentCard({ comment, actions, can, open }: { comment: Comment; actions: Actions; can: boolean; open?: boolean }) {
  const { t, language } = useWords();
  return (
    <li className={`rounded-xl bg-brand-cream p-3 ${comment.settledAt ? 'opacity-80' : ''}`}>
      {comment.replyTo ? <p className="m-0 mb-1 text-sm font-bold text-brand-earth">{t('رداً على تعليق', 'Answer to a comment')} <bdi>{comment.toBy?.name ?? ''}</bdi></p> : (
        <div className="mb-1 flex flex-wrap items-center gap-2 text-sm text-brand-earth">
          <button type="button" className="min-h-11 rounded-lg px-1 text-start font-bold text-brand-earth hover:bg-brand-sand/60 focus-visible:outline-2 focus-visible:outline-brand-copper" onClick={() => actions.openQuote(comment)}>
            <bdi>{comment.docTitle ? docName(comment.docTitle, language) : t('رسالة سابقة', 'An earlier message')}</bdi>{comment.versionNo && ` · ${t(`النسخة ${comment.versionNo}`, `version ${comment.versionNo}`)}`}
          </button>
          {comment.changed && <StatusChip tone="sand">{t('تغيّر النص بعد التعليق', 'Changed since')}</StatusChip>}
          {comment.appliedNo ? <StatusChip tone="success">{t(`أُدرج في النسخة ${comment.appliedNo}`, `In version ${comment.appliedNo}`)}</StatusChip> : comment.settledAt && <StatusChip tone="success">{t('حُسم', 'Settled')}</StatusChip>}
        </div>
      )}
      {comment.quote && <blockquote className="pr-quote m-0 mb-2 whitespace-pre-line text-base leading-7" dir="auto">{plain(comment.quote)}</blockquote>}
      <Fold open={open} surface="var(--color-brand-cream)"><Rich text={comment.body} /></Fold>
      {can && (
        <div className="mt-1 flex flex-wrap gap-1">
          <Button tone="quiet" icon={<MessageSquareReply aria-hidden="true" size={18} />} onClick={() => actions.reply(comment)}>{t('رد', 'Answer')}</Button>
          {!comment.replyTo && <Button tone="quiet" busy={actions.toggleTurn === `settle:${comment.id}`} onClick={() => actions.settle(comment, !comment.settledAt)}>{comment.settledAt ? t('إعادة فتحه', 'Open again') : t('اعتباره محسوماً', 'Settle')}</Button>}
          {!comment.replyTo && comment.docId && !comment.appliedId && <Button tone="quiet" onClick={() => actions.apply(comment)}>{t('تعديل الخطة بناءً عليه', 'Update the plan')}</Button>}
        </div>
      )}
    </li>
  );
}

// Writing ----------------------------------------------------------------------------------------------------------------

function Composer({ draft, setDraft, files, setFiles, attaching, setAttaching, send, busy, ready }: {
  draft: TalkDraft; setDraft: (next: (now: TalkDraft) => TalkDraft) => void; files: StoredFile[]; setFiles: (files: StoredFile[]) => void; attaching: boolean; setAttaching: (on: boolean) => void; send: () => void; busy: boolean; ready: boolean;
}) {
  const { t } = useWords();
  const setComment = (index: number, next: Partial<Held> | null) => setDraft((now) => ({ ...now, comments: next === null ? now.comments.filter((_, i) => i !== index) : now.comments.map((c, i) => (i === index ? { ...c, ...next } : c)) }));
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-brand-earth/25 bg-white p-3">
      <Writer label={t('رسالتك', 'Your message')} hideLabel placeholder={t('اكتب رسالتك…', 'Write your message…')} rows={3} value={draft.text} onChange={(text) => setDraft((now) => ({ ...now, text }))} onSend={send} />
      {draft.comments.map((comment, index) => (
        <HeldComment key={`${comment.versionId ?? comment.messageId}:${comment.from}:${index}`} comment={comment} onChange={(body) => setComment(index, { body })} onRemove={() => setComment(index, null)} />
      ))}
      <AskField value={draft.needsReply} onChange={(needsReply) => setDraft((now) => ({ ...now, needsReply }))} />
      {(attaching || files.length > 0) && <Attach files={files} onChange={setFiles} use="message" />}
      <div className="flex flex-wrap items-center gap-2">
        <Button tone="main" busy={busy} onClick={send} disabledReason={ready ? undefined : draft.comments.some((c) => !c.body.trim()) ? t('اكتب تحت كل اقتباس أو أزله', 'Write under each quote or remove it') : t('اكتب رسالة أولاً', 'Write a message first')}>{t('إرسال', 'Send')}</Button>
        {!attaching && files.length === 0 && <Button tone="quiet" onClick={() => setAttaching(true)}>{t('إرفاق ملف', 'Attach a file')}</Button>}
      </div>
    </div>
  );
}

function HeldComment({ comment, onChange, onRemove }: { comment: Held; onChange: (body: string) => void; onRemove: () => void }) {
  const { t } = useWords();
  const [text, setText] = useState<Written>(() => written(comment.body));
  return (
    <div className="rounded-xl bg-brand-cream p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0"><p className="m-0 text-sm font-bold text-brand-earth"><bdi>{comment.title}</bdi></p><blockquote className="pr-quote m-0 mb-2 max-h-32 overflow-y-auto whitespace-pre-line text-base leading-7" dir="auto">{plain(comment.quote)}</blockquote></div>
        <Button tone="quiet" onClick={onRemove}>{t('إزالة', 'Remove')}</Button>
      </div>
      <Writer label={t('تعليقك على هذا الجزء', 'Your comment on this part')} rows={2} value={text} autoFocus={!comment.body} onChange={(next) => { setText(next); onChange(toStored(next.text, next.tokens)); }} />
    </div>
  );
}

function ReplyForm({ talkId, comment, onClose, onSaved }: { talkId: string; comment: Comment; onClose: () => void; onSaved: () => void }) {
  const { source } = useArea();
  const { t } = useWords();
  const [form, setForm, clear] = useKept(`answer:${comment.id}`, { text: EMPTY, key: crypto.randomUUID() });
  const body = toStored(form.text.text, form.text.tokens).trim();
  return (
    <FormWindow title={t('رد على التعليق', 'Answer the comment')} saveLabel={t('إرسال', 'Send')} blocked={body ? undefined : t('اكتب ردك', 'Write your answer')} onClose={onClose}
      save={async () => { await pr(source, 'message.post', { discussionId: talkId, body: '', comments: [{ replyTo: comment.replyTo ?? comment.id, body }], clientKey: form.key }); clear(); onSaved(); }}>
      <blockquote className="pr-quote m-0 whitespace-pre-line text-base leading-7" dir="auto">{plain(comment.body)}</blockquote>
      <Writer label={t('ردك', 'Your answer')} required autoFocus value={form.text} onChange={(text) => setForm((now) => ({ ...now, text }))} />
    </FormWindow>
  );
}

function EditForm({ message, onClose, onSaved }: { message: Message; onClose: () => void; onSaved: () => void }) {
  const { source } = useArea();
  const { t } = useWords();
  const [text, setText] = useState(() => written(message.body));
  const body = toStored(text.text, text.tokens).trim();
  return (
    <FormWindow title={t('تعديل رسالتك', 'Edit your message')} blocked={body ? undefined : t('اكتب الرسالة', 'Write the message')} onClose={onClose} save={async () => { await pr(source, 'message.edit', { id: message.id, body }); onSaved(); }}>
      <Writer label={t('الرسالة', 'Message')} rows={8} required autoFocus value={text} onChange={setText} />
    </FormWindow>
  );
}

function CloseForm({ id, onClose, onSaved }: { id: string; onClose: () => void; onSaved: () => void }) {
  const { source } = useArea();
  const { t } = useWords();
  const [note, setNote] = useState<Written>(EMPTY);
  return (
    <FormWindow title={t('إغلاق النقاش', 'Close the discussion')} saveLabel={t('إغلاق', 'Close')} onClose={onClose} save={async () => { await pr(source, 'discussion.save', { id, closed: true, note: toStored(note.text, note.tokens) }); onSaved(); }}>
      <Writer label={t('إلى ماذا انتهى؟', 'How did it end?')} optional autoFocus value={note} onChange={setNote} hint={t('يبقى النقاش محفوظاً، ويمكن فتحه من جديد.', 'The discussion is kept and can be opened again.')} />
    </FormWindow>
  );
}

function RenameForm({ talk, onClose, onSaved }: { talk: TalkDetail; onClose: () => void; onSaved: () => void }) {
  const { source } = useArea();
  const { t } = useWords();
  const [title, setTitle] = useState<Written>({ text: talk.title, tokens: [] });
  return (
    <FormWindow title={t('عنوان النقاش', 'The discussion’s title')} blocked={title.text.trim().length < 2 ? t('اكتب العنوان', 'Write the title') : undefined} onClose={onClose} save={async () => { await pr(source, 'discussion.save', { id: talk.id, title: title.text.trim() }); onSaved(); }}>
      <Writer label={t('العنوان', 'Title')} rows={2} maxLength={200} autoFocus value={title} onChange={setTitle} />
    </FormWindow>
  );
}

/** A comment that changes the plan: the plan's current text opens to edit, and the new version links back here. */
function ApplyForm({ comment, place, mayPlan, onClose, onSaved }: { comment: Comment; place: Subject; mayPlan: boolean; onClose: () => void; onSaved: () => void }) {
  const { t } = useWords();
  const [state, reload] = useOne<DocDetail>('doc', { id: comment.docId });
  if (state.kind !== 'ready' || !mayPlan) {
    return <Overlay open onClose={onClose} title={t('تعديل الخطة', 'Update the plan')} secondary={{ label: t('إغلاق', 'Close'), onClick: onClose }}>{mayPlan ? <PageState state={state} onRetry={reload} variant="list" /> : <p className="m-0 text-base">{t('كتابة الخطط تحتاج صلاحية.', 'Writing plans needs permission.')}</p>}</Overlay>;
  }
  return <DocForm doc={state.data} body={state.data.current?.body} baseId={state.data.current?.id} subject={place} commentId={comment.id} note={plain(comment.body).slice(0, 500)} onClose={onClose} onSaved={onSaved} />;
}

// Decisions and the plan beside -------------------------------------------------------------------------------------------

function Decisions({ talk, onChanged, report }: { talk: TalkDetail; onChanged: () => void; report: (error: unknown) => void }) {
  const { source, me } = useArea();
  const { t, language } = useWords();
  const { busy, run } = useBusy(report);
  const [refusing, setRefusing] = useState<string | null>(null);
  const list = talk.decisions.filter((d) => d.state !== 'withdrawn');
  if (list.length === 0) return null;
  return (
    <Card title={t('القرارات', 'Decisions')}>
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {list.map((d) => (
          <li key={d.id} className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0 flex-1"><Rich text={d.body} /><p className="m-0 text-sm text-brand-earth">{d.state === 'suggested' ? `${t('اقتراح من', 'Suggested by')} ${d.suggestedBy?.name ?? ''}` : `${d.by?.name ?? ''} · ${whenWords(d.decidedAt ?? d.at, language)}`}</p></div>
            {d.state === 'suggested' && <div className="flex flex-wrap items-center gap-2">
              <StatusChip tone="sand">{t('ينتظر القرار', 'Waits to be decided')}</StatusChip>
              {talk.canLead && <Button tone="secondary" busy={busy === d.id} onClick={() => { void run(d.id, async () => { await pr(source, 'decision.answer', { id: d.id, accept: true }); onChanged(); }); }}>{t('اعتماد', 'Accept')}</Button>}
              {(talk.canLead || d.suggestedBy?.id === me.id) && <Button tone="quiet" onClick={() => setRefusing(d.id)}>{talk.canLead ? t('رفض', 'Decline') : t('سحب', 'Withdraw')}</Button>}
            </div>}
          </li>
        ))}
      </ul>
      <ConfirmAction open={refusing !== null} onClose={() => setRefusing(null)} title={talk.canLead ? t('رفض هذا الاقتراح؟', 'Decline this suggestion?') : t('سحب هذا الاقتراح؟', 'Withdraw this suggestion?')} consequence={t('لن يصير قراراً. يمكن اقتراحه من جديد.', 'It will not become a decision. It can be suggested again.')} actionLabel={talk.canLead ? t('رفض الاقتراح', 'Decline it') : t('سحب الاقتراح', 'Withdraw it')}
        onConfirm={async () => { await pr(source, 'decision.answer', { id: refusing, accept: false }); setRefusing(null); onChanged(); }} />
    </Card>
  );
}

type Shown = { docs: TalkDetail['docs']; id: string; onChoose: (id: string) => void; onVersion: (id: string) => void; onPick?: (picked: PickedLines) => void };

/** Which plan or document, and which of its versions: the current one unless another is chosen. */
function DocPick({ docs, id, all, version, onChoose, onVersion }: Omit<Shown, 'onPick'> & { all: Version[]; version?: Version }) {
  const { t, language } = useWords();
  return (
    <div className="flex flex-col gap-3">
      {docs.length > 1 && <SelectField label={t('المستند المعروض', 'Shown')} value={id} options={docs.map((d) => ({ value: d.id, label: d.plan ? planName(d.plan, t, language) : d.kind === 'plan' ? t(...docWords[d.type ?? 'plan']) : d.title }))} onChange={onChoose} />}
      {all.length > 1 && version && <SelectField label={t('النسخ', 'Versions')} value={version.id} options={all.map((v) => ({ value: v.id, label: `${t('النسخة', 'Version')} ${v.no} · ${versionState(v, t)}` }))} onChange={onVersion} />}
    </div>
  );
}
const shownVersion = (doc: DocDetail, id: string | null) => [doc.current, doc.proposed, ...doc.all].find((v) => v && (id === null || v.id === id)) ?? undefined;

function Beside({ docs, id, version, onChoose, onVersion, onPick, onFull, onClose }: Shown & { version: { id: string; from?: number; to?: number } | null; onFull: () => void; onClose: () => void }) {
  const { t, language } = useWords();
  const [state, reload] = useOne<DocDetail>('doc', { id });
  const doc = state.kind === 'ready' ? state.data : null;
  const shown = doc ? shownVersion(doc, version?.id ?? null) : undefined;
  const spot = version?.from && version.to ? { from: version.from, to: version.to } : null;
  const waiting = doc?.current && doc.proposed && shown?.id === doc.current.id ? doc.proposed : null;
  return (
    <section aria-label={t('الخطة', 'The plan')} className="min-w-0 rounded-2xl border border-brand-earth/15 bg-white p-4">
      <div className="mb-3 flex items-start justify-between gap-2">
        <h2 className="m-0 min-w-0 flex-1 text-xl font-bold leading-8">{!doc ? t('الخطة', 'The plan') : <bdi>{docTitle(doc, language)}</bdi>}</h2>
        <Button tone="quiet" icon={<PanelRightOpen aria-hidden="true" size={18} />} onClick={onClose}>{t('إخفاء', 'Hide')}</Button>
      </div>
      <div className="mb-3 empty:hidden"><DocPick docs={docs} id={id} all={doc?.all ?? []} version={shown} onChoose={onChoose} onVersion={onVersion} /></div>
      {!doc ? <PageState state={state as Exclude<typeof state, { kind: 'ready' }>} onRetry={reload} variant="list" /> : !shown ? <p className="m-0 text-base text-brand-earth">{t('لا نص بعد.', 'No text yet.')}</p> : (
        <div className="flex flex-col gap-2">
          <VersionLine version={shown} />
          {waiting && <div className="flex flex-wrap items-center gap-2 rounded-xl bg-brand-cream px-3 py-2 text-base"><span className="min-w-0 flex-1">{t(`النسخة ${waiting.no} تنتظر الموافقة.`, `Version ${waiting.no} waits to be agreed.`)}</span><Button tone="secondary" onClick={() => onVersion(waiting.id)}>{t('عرضها', 'Show it')}</Button></div>}
          {shown.state === 'old' && <p className="m-0 text-base text-brand-earth">{spot ? t('هذه نسخة سابقة، وهي التي كُتب عليها التعليق.', 'This is an earlier version, the one the comment was written on.') : t('هذه نسخة سابقة، محفوظة كما كانت.', 'This is an earlier version, kept as it was.')}</p>}
          {onPick && <p className="m-0 text-sm text-brand-earth">{t('اختر سطوراً لتعلّق عليها في رسالتك.', 'Choose lines to comment on them in your message.')}</p>}
          <WithBody key={shown.id} version={shown}>{(whole) => <ShortReader key={`${shown.id}:${spot?.from ?? ''}`} version={whole} docTitle={docTitle(doc, language)} onPick={onPick} spot={spot} onFull={onFull} />}</WithBody>
        </div>
      )}
    </section>
  );
}

function FullDoc({ docs, id, version, onChoose, onVersion, onPick }: Shown & { version: string | null }) {
  const [state, reload] = useOne<DocDetail>('doc', { id });
  const { t, language } = useWords();
  if (state.kind !== 'ready') return <PageState state={state} onRetry={reload} variant="list" />;
  const shown = shownVersion(state.data, version);
  return (
    <div className="flex flex-col gap-3">
      <DocPick docs={docs} id={id} all={state.data.all} version={shown} onChoose={onChoose} onVersion={onVersion} />
      {shown ? <WithBody key={shown.id} version={shown}>{(whole) => <FullReader version={whole} docTitle={docTitle(state.data, language)} onPick={onPick} />}</WithBody> : <p className="m-0 text-base">{t('لا نص بعد.', 'No text yet.')}</p>}
    </div>
  );
}
