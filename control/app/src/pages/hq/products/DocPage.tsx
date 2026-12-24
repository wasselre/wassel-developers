// A plan's or a document's own page: only the text. Its versions, what changed between them, who agreed, and small marks
// in the margin that open the discussion where a line is being talked about.
import { useMemo, useRef, useState } from 'react';
import { PageTop } from '@/components/ui/standard/PageTop';
import { RecordLayout } from '@/components/ui/standard/RecordLayout';
import { Button } from '@/components/ui/standard/Button';
import { FilterChip, StatusChip } from '@/components/ui/standard/Chips';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { TextField } from '@/components/ui/standard/Field';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { pr, BUILD, PLAN, type DocDetail } from '../../../data/products';
import type { HqRoute } from '../routes';
import { routeHref } from '../routes';
import { Card, LiveLinks, PageState, useArea, useMay, useOne, useWords, whenWords } from './parts';
import { DocForm, FormWindow, type Subject } from './forms';
import { CheckAgain, CommentWhere, FitsLine, FullReader, VersionLine, VersionRows, versionState, WithBody, type PickedLines } from './PlanView';
import { diff, sections } from './markdown';
import { RelationsList } from './Shared';
import { docTitle, docWords, fullName } from './words';

export default function DocPage({ route }: { route: Extract<HqRoute, { name: 'doc' }> }) {
  const { source, navigate, reloadTurn } = useArea();
  const { t, language } = useWords();
  const may = useMay();
  const phone = useNarrowScreen();
  const [state, reload, , refresh] = useOne<DocDetail>('doc', { id: route.id });
  const [chosen, setChosen] = useState<string | null>(route.version ?? null);
  const [marks, setMarks] = useState(true);
  // A version opened from a notice shows what it changed; an earlier one opens as it was.
  const [changes, setChanges] = useState<boolean | null>(null);
  const [picked, setPicked] = useState<PickedLines | null>(null);
  const [open, setOpen] = useState<'edit' | 'disagree' | 'archive' | null>(null);
  const [agreeing, setAgreeing] = useState(false);
  const text = useRef<HTMLDivElement>(null);
  if (state.kind !== 'ready') return <><PageTop title={t('الخطة', 'Plan')} phone={phone} /><PageState state={state} onRetry={reload} back={() => navigate({ name: 'products' })} /></>;
  const doc = state.data;
  const plan = doc.kind === 'plan';
  const known = (id: string | null) => [doc.current, doc.proposed, ...doc.all].find((v) => v && v.id === id) ?? null;
  const version = known(chosen) ?? doc.current ?? doc.proposed ?? doc.all[0] ?? null;
  const before = version ? known(version.baseId) ?? doc.all.find((v) => v.no < version.no && v.state !== 'refused') ?? null : null;
  const subject: Subject = doc.goalId ? { goalId: doc.goalId, label: doc.goalTitle ?? '' } : { productId: doc.productId, label: fullName(doc.product, language) };
  const up: HqRoute = doc.goalId ? { name: 'goal', id: doc.goalId } : { name: 'product', id: doc.productId! };
  const writes = may(PLAN) || may(BUILD);
  const title = docTitle(doc, language);
  const showChanges = changes ?? (Boolean(route.version) && version?.state !== 'old');
  const after = () => { refresh(); reloadTurn(); };
  const answering = version?.state === 'proposed' && doc.myAnswer;

  const main = !version ? <p className="m-0 text-base">{t('لا نص بعد.', 'No text yet.')}</p> : (
    <Card title={t(`النسخة ${version.no}`, `Version ${version.no}`)} actions={<StatusChip tone={version.state === 'current' ? 'success' : version.state === 'proposed' ? 'sand' : 'quiet'}>{versionState(version, t)}</StatusChip>}>
      <div className="flex flex-col gap-3">
        {version.state === 'old' && doc.current && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl bg-brand-cream px-3 py-2 text-base">
            <span className="min-w-0 flex-1">{t('هذه نسخة سابقة، محفوظة كما كانت.', 'This is an earlier version, kept as it was.')}</span>
            <Button tone="secondary" onClick={() => { setChosen(doc.current!.id); setChanges(false); }}>{t('فتح النسخة الحالية', 'Open the current version')}</Button>
          </div>
        )}
        {version.state === 'current' && <CheckAgain doc={doc} onChanged={after} />}
        <div><VersionLine version={version} /><FitsLine version={version} business={doc.business} /></div>
        {version.brief && <p className="m-0 whitespace-pre-line text-base font-bold leading-7" dir="auto">{version.brief}</p>}
        {version.change && <p className="m-0 rounded-xl bg-brand-cream px-3 py-2 text-base leading-7" dir="auto"><strong>{t('ما الذي تغيّر:', 'What changed:')}</strong> {version.change}</p>}
        {version.comment && <div><Button tone="quiet" onClick={() => navigate({ name: 'discussion', id: version.comment!.discussionId, message: version.comment!.messageId })}>{t('فتح التعليق الذي جاء منه', 'Open the comment it came from')}</Button></div>}
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          {before && <FilterChip pressed={showChanges} onChange={setChanges}>{t(`إظهار الفرق عن النسخة ${before.no}`, `Show what changed from version ${before.no}`)}</FilterChip>}
          {doc.marks.some((m) => m.versionId === version.id) && !showChanges && <FilterChip pressed={marks} onChange={setMarks}>{t('إظهار علامات التعليقات', 'Show comment marks')}</FilterChip>}
        </div>
        <WithBody version={version}>{(whole) => (before && showChanges
          ? <WithBody version={before}>{(old) => <Changes before={old.body ?? ''} after={whole.body ?? ''} />}</WithBody>
          : <FullReader key={whole.id} version={whole} docTitle={title} onPick={setPicked} marks={marks ? doc.marks : undefined} onMark={(m) => navigate({ name: 'discussion', id: m.discussionId, message: m.messageId })} />)}
        </WithBody>
      </div>
    </Card>
  );
  const side = (
    <>
      {version && (version.answers.length > 0 || version.waitingOn?.length) ? (
        <Card title={t('الموافقة', 'Agreement')}>
          <ul className="m-0 flex list-none flex-col gap-2 p-0 text-base leading-7">
            {version.answers.map((a) => <li key={`${a.by.id}${a.final}`}><strong><bdi>{a.by.name}</bdi></strong>: {a.agree ? t('موافقة', 'agrees') : t('عدم موافقة', 'does not agree')} · {whenWords(a.at, language)}{a.note && <p className="m-0 text-brand-earth" dir="auto">{a.note}</p>}</li>)}
            {version.waitingOn?.map((p) => <li key={p.id} className="text-brand-earth">{t('ننتظر', 'Waiting on')} <bdi>{p.name}</bdi></li>)}
          </ul>
        </Card>
      ) : null}
      <Card title={t('النسخ', 'Versions')}>
        <VersionRows all={doc.all} chosen={version?.id} onChoose={(v) => { setChosen(v.id); setChanges(false); text.current?.focus({ preventScroll: true }); window.scrollTo({ top: 0 }); }} />
      </Card>
      <Card title={t('الارتباطات', 'Relationships')}><RelationsList about={{ docId: doc.id }} /></Card>
    </>
  );
  return (
    <LiveLinks texts={[]}>
      <div className="mx-auto flex w-full max-w-[1500px] flex-col gap-4">
        <PageTop title={title} kind={plan ? undefined : t(...docWords[doc.type])} phone={phone} breadcrumb={[{ label: doc.goalTitle ?? fullName(doc.product, language), href: routeHref(up), onClick: () => navigate(up) }]}
          tags={doc.archivedAt ? [{ key: 'away', label: t('مؤرشف', 'Put away'), tone: 'quiet' }] : undefined}
          primary={answering ? { label: t('موافقة', 'Agree'), busy: agreeing, onClick: () => { setAgreeing(true); pr(source, 'plan.answer', { versionId: version.id, agree: true }).then(after, () => setOpen('disagree')).finally(() => setAgreeing(false)); } }
            : { label: plan ? t('اقتراح تعديل', 'Propose a change') : t('نسخة جديدة', 'New version'), onClick: () => setOpen('edit'), disabledReason: !writes ? t('تحتاج صلاحية كتابة الخطط', 'You need permission to write plans') : undefined }}
          secondaryButton={answering ? { label: t('عدم موافقة', 'Don’t agree'), onClick: () => setOpen('disagree') } : undefined}
          menu={[
            ...(answering ? [{ key: 'edit', label: t('اقتراح تعديل', 'Propose a change'), onClick: () => setOpen('edit') }] : []),
            ...(!plan ? [{ key: 'away', label: doc.archivedAt ? t('إعادته للقائمة', 'Bring back') : t('أرشفته', 'Put away'), onClick: () => setOpen('archive'), disabledReason: writes ? undefined : t('تحتاج صلاحية', 'You need permission') }] : []),
          ]} />
        <RecordLayout main={<div ref={text} tabIndex={-1} role="group" aria-label={t('النص المعروض', 'The text shown')} className="outline-none">{main}</div>} side={side} />
        {picked && <CommentWhere picked={picked} subject={subject} planId={plan ? doc.id : undefined} onClose={() => setPicked(null)} />}
        {open === 'edit' && <WithEdit doc={doc} subject={subject} onClose={() => setOpen(null)} onSaved={() => { setChosen(null); after(); }} />}
        {open === 'disagree' && version && <Disagree versionId={version.id} onClose={() => setOpen(null)} onSaved={after} />}
        <ConfirmAction open={open === 'archive'} onClose={() => setOpen(null)} title={doc.archivedAt ? t('إعادة المستند للقائمة؟', 'Bring the document back?') : t('أرشفة المستند؟', 'Put the document away?')}
          consequence={doc.archivedAt ? t('سيظهر من جديد في قائمة المستندات.', 'It will show in the list of documents again.') : t('يختفي من القائمة ويبقى محفوظاً بكل نسخه وروابطه.', 'It leaves the list and is kept with all its versions and links.')} actionLabel={doc.archivedAt ? t('إعادته', 'Bring back') : t('أرشفته', 'Put away')}
          onConfirm={async () => { await pr(source, 'doc.save', { id: doc.id, archived: !doc.archivedAt }); setOpen(null); refresh(); }} />
      </div>
    </LiveLinks>
  );
}

function WithEdit({ doc, subject, onClose, onSaved }: { doc: DocDetail; subject: Subject; onClose: () => void; onSaved: () => void }) {
  // The writer's own waiting change opens to continue; everyone else starts from the current text.
  const { me } = useArea();
  const mine = doc.proposed && doc.proposed.by?.id === me.id ? doc.proposed : null;
  return <DocForm doc={doc} body={(mine ?? doc.current)?.body ?? ''} baseId={doc.current?.id ?? null} note={mine?.change} subject={subject} onClose={onClose} onSaved={onSaved} />;
}

function Disagree({ versionId, onClose, onSaved }: { versionId: string; onClose: () => void; onSaved: () => void }) {
  const { source } = useArea();
  const { t } = useWords();
  const [note, setNote] = useState('');
  return (
    <FormWindow title={t('عدم الموافقة على الخطة', 'Don’t agree to the plan')} saveLabel={t('إرسال', 'Send')} blocked={note.trim().length < 3 ? t('اكتب السبب', 'Write the reason') : undefined} onClose={onClose} save={async () => { await pr(source, 'plan.answer', { versionId, agree: false, note }); onSaved(); }}>
      <TextField label={t('ما الذي يجب أن يتغير؟', 'What should change?')} textarea rows={4} required autoFocus value={note} onChange={setNote} hint={t('ينتقل القرار إلى المالك، وكلمته هي الأخيرة.', 'The owner decides next, and that answer is final.')} />
    </FormWindow>
  );
}

/** What changed, line by line, with long unchanged parts folded to their section's name. */
function Changes({ before, after }: { before: string; after: string }) {
  const { t } = useWords();
  const lines = useMemo(() => diff(before, after), [before, after]);
  const near = lines.map((_, i) => lines.slice(Math.max(0, i - 2), i + 3).some((line) => line.t !== 'same'));
  const names = useMemo(() => sections(after), [after]);
  if (lines.every((line) => line.t === 'same')) return <p className="m-0 text-base text-brand-earth">{t('لم يتغير النص.', 'The text did not change.')}</p>;
  let no = 0; let hidden = 0; let said = '';
  return (
    <div className="pr-diff rounded-xl border border-brand-earth/20 p-2 text-base leading-7" dir="auto">
      {lines.map((line, i) => {
        if (line.t !== 'del') no += 1;
        if (!near[i]) { hidden += 1; return null; }
        const gap = hidden; hidden = 0;
        const name = names.find((s) => no >= s.from && no <= s.to)?.title ?? '';
        const head = name !== said && line.t !== 'del'; if (head) said = name;
        return (
          <div key={i} style={{ whiteSpace: 'normal' }}>
            {gap > 0 && <p className="m-0 py-1 text-sm text-brand-earth">{t(`… أسطر لم تتغير: ${gap}`, `… ${gap} unchanged lines`)}{head && name ? ` · ${name}` : ''}</p>}
            <div className={line.t === 'add' ? 'pr-add' : line.t === 'del' ? 'pr-del' : ''} style={{ whiteSpace: 'pre-wrap', padding: '1px 8px' }}><span className="standard-visually-hidden">{line.t === 'add' ? t('أُضيف: ', 'Added: ') : line.t === 'del' ? t('حُذف: ', 'Removed: ') : ''}</span>{line.text || ' '}</div>
          </div>
        );
      })}
    </div>
  );
}
