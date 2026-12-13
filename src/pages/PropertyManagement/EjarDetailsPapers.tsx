/**
 * Papers on a unit, a lease or a person (docs/ejar-details-forms.md; migration 20261124100000): the list of what is
 * attached to the row, an «Attach a paper» task, and the same task on Papers for any row the person can edit.
 * A file is uploaded with the existing private upload (PmFileBox), then linked with app_pm_record_paper_link, which
 * asks for the key that edits that row and refuses a file the person did not upload. A unit's paper can be marked as
 * its title deed scan and a person's as their proxy document (وكالة), for Ejar.
 *
 * Who may open a paper does not change here: it opens to whoever sees its row, and Papers lists it by the same rule.
 */
import { useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { DataList } from '@/components/ui/standard/DataList';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { FilePreview } from '@/components/ui/standard/FilePreview';
import { downloadFile, type StandardFile } from '@/components/ui/standard/files';
import { Overlay } from '@/components/ui/standard/Overlay';
import { SearchPicker, type SearchOption } from '@/components/ui/standard/SearchPicker';
import { ScreenState } from '@/components/ui/standard/States';
import { PmApiContext, type PmApi, type Row } from '@/lib/propertyManagement/api';
import { EjarApiContext, type EjarApi, type PaperEntity, type PaperRole, type RecordPaper, type RecordPapers as Papers } from '@/lib/propertyManagement/ejar';
import { PmFileBox, type PmUpload } from './PmFileBox';
import { PmPapersContext } from './papersDesign';
import { pmUnitOption } from './pmUnitChoices';
import { pmMoment, usePmText } from './standardPm';
import { PAPER_ROLES, formsError, word } from './EjarDetailsWords';

/** The roles a paper may have on each kind of row; the database refuses any other. */
export const ROLES_FOR: Record<PaperEntity, PaperRole[]> = { unit: ['title_deed'], building: [], party: ['proxy_document'], lease: [] };

const OTHER = 'other';

/** Who opens a paper once it is attached, said before attaching (files-access: a paper opens to whoever sees its row). */
const REACH: Record<PaperEntity, [string, string]> = {
  unit: ['يفتح الورقة كل من يرى هذه الوحدة، وتظهر في أوراقها.', 'Everyone who can see this unit can open the paper, and it shows among the unit’s papers.'],
  building: ['يفتح الورقة كل من يرى هذا المبنى، وتظهر في أوراقه.', 'Everyone who can see this building can open the paper, and it shows among the building’s papers.'],
  lease: ['يفتح الورقة كل من يرى هذا العقد، وتظهر في أوراقه.', 'Everyone who can see this lease can open the paper, and it shows among the lease’s papers.'],
  party: ['يفتح الورقة كل من يرى هذا الشخص، وتظهر في أوراقه.', 'Everyone who can see this person can open the paper, and it shows among the person’s papers.'],
};

const EMPTY: Record<PaperEntity, [string, string]> = {
  unit: ['لا توجد أوراق على هذه الوحدة. أرفق صورة الصك هنا ليجدها إرسال العقد إلى إيجار.', 'No papers on this unit yet. Attach the title deed scan here so sending the lease to Ejar finds it.'],
  building: ['لا توجد أوراق على هذا المبنى بعد. أرفق هنا مخططه أو رخصه أو صوره.', 'No papers on this building yet. Attach its plans, permits or photos here.'],
  lease: ['لا توجد أوراق على هذا العقد بعد.', 'No papers on this lease yet.'],
  party: ['لا توجد أوراق على هذا الشخص. إن كان يوقّع عن مالك أو مستأجر فأرفق وكالته هنا.', 'No papers on this person yet. If they sign for an owner or a tenant, attach their proxy document here.'],
};

/**
 * The empty line in a card that holds «Attach a paper» in its head (P13.S4.5: a few words, ending in the action), and the
 * guidance it leaves out, which that card shows behind its ⓘ: together they say what EMPTY says.
 */
const EMPTY_SHORT: Record<PaperEntity, [string, string]> = {
  unit: ['لا أوراق على هذه الوحدة.', 'No papers on this unit.'],
  building: ['لا أوراق على هذا المبنى بعد.', 'No papers on this building yet.'],
  lease: ['لا أوراق على هذا العقد بعد.', 'No papers on this lease yet.'],
  party: ['لا أوراق على هذا الشخص.', 'No papers on this person.'],
};
const EMPTY_HINT: Record<PaperEntity, [string, string] | null> = {
  unit: ['أرفق صورة الصك في أوراق الوحدة ليجدها إرسال العقد إلى إيجار.', 'Attach the title deed scan to the unit\'s papers so sending the lease to Ejar finds it.'],
  building: ['أرفق في أوراق المبنى مخططه أو رخصه أو صوره.', 'Attach the building\'s plans, permits or photos to its papers.'],
  lease: null,
  party: ['إن كان يوقّع عن مالك أو مستأجر فأرفق وكالته في أوراقه.', 'If they sign for an owner or a tenant, attach their proxy document to their papers.'],
};

const CANNOT: Record<PaperEntity, [string, string]> = {
  unit: ['يرفق الأوراق من يملك صلاحية تعديل الأملاك.', 'Someone who can edit properties attaches papers.'],
  building: ['يرفق الأوراق من يملك صلاحية تعديل الأملاك.', 'Someone who can edit properties attaches papers.'],
  lease: ['يرفق الأوراق من يملك صلاحية العمل على مسودات العقود.', 'Someone who can work on lease drafts attaches papers.'],
  party: ['يرفق الأوراق من يملك صلاحية تعديل الأشخاص.', 'Someone who can edit people attaches papers.'],
};

/**
 * Links an uploaded file to the row. Nothing is sent without an upload, or with a role the row does not take.
 * Exported for tests.
 */
export async function attachUploaded(api: Pick<EjarApi, 'attachPaper'>, args: { entity: PaperEntity; id: string; upload: PmUpload | null; role: string }) {
  if (!args.upload) throw new Error('file_required');
  const role = args.role === OTHER || !args.role ? null : (args.role as PaperRole);
  if (role && !ROLES_FOR[args.entity].includes(role)) throw new Error('ejar_field: role cannot be set here');
  return api.attachPaper({ entity: args.entity, entity_id: args.id, file_id: args.upload.id, ...(role ? { role } : {}) });
}

/**
 * What a card holding the papers draws (UI-SP-06, P13.S4.4/S4.5): «Attach a paper» for its head, null while the papers
 * are read and when there are none (the empty line then ends in it), and the body.
 */
export interface PapersParts { attach: ReactNode; body: ReactNode; /** What to attach here, for the card's ⓘ. */ hint: string | null }

/**
 * The papers on one row, with «Attach a paper» for whoever edits that row. With `frame` the caller's card draws the
 * parts: «Attach a paper» in its head beside its other actions, and an empty list as one quiet line ending in it.
 */
export function RecordPapers({ entity, id, frame }: { entity: PaperEntity; id: string; frame?: (parts: PapersParts) => ReactNode }) {
  const { isAr } = usePmText();
  const api = useContext(EjarApiContext);
  const files = useContext(PmPapersContext);
  const [data, setData] = useState<Papers | null>(null);
  const [error, setError] = useState<{ reason: unknown; attempt: number } | null>(null);
  const [attaching, setAttaching] = useState(false);
  const [open, setOpen] = useState<RecordPaper | null>(null);
  const load = useCallback(async () => {
    try { setData(await api.papers(entity, id)); setError(null); } catch (e) { setError((old) => ({ reason: e, attempt: (old?.attempt ?? 0) + 1 })); throw e; }
  }, [api, entity, id]);
  useEffect(() => { void load().catch(() => undefined); }, [load]);
  const file = (p: RecordPaper): StandardFile => ({ id: p.file_id, name: p.name, type: p.mime_type ?? undefined, status: 'done' });
  const inHead = Boolean(frame);
  const body = <div className="pm-standard__form">
    {data && error && <FailureBanner message={formsError(error.reason, isAr)} attempt={error.attempt} onRetry={load} onClose={() => setError(null)} />}
    <ScreenState status={data ? 'ready' : error ? 'failed' : 'loading'} loading={{ variant: 'list', rows: 2 }}
      failed={{ message: error ? formsError(error.reason, isAr) : '', attempt: error?.attempt, onRetry: load }}>
      {data && <PapersBody entity={entity} data={data} onOpen={setOpen} onAttach={() => setAttaching(true)} attachInHead={inHead} />}
    </ScreenState>
    {attaching && <AttachPaperSheet entity={entity} id={id} onClose={() => setAttaching(false)}
      onAttached={async () => { setAttaching(false); await load().catch(() => undefined); }} />}
    <FilePreview file={open ? file(open) : null} onClose={() => setOpen(null)}
      resolveUrl={async (f) => (await files.view(f.id)).url}
      download={async (f) => { downloadFile((await files.download(f.id)).url, f.name); }} />
  </div>;
  if (!frame) return body;
  const hint = EMPTY_HINT[entity];
  return <>{frame({ attach: data && data.papers.length > 0 ? <AttachButton entity={entity} data={data} onAttach={() => setAttaching(true)} /> : null, body, hint: hint ? (isAr ? hint[0] : hint[1]) : null })}</>;
}

/** «Attach a paper», greyed with its reason for whoever cannot edit the row (P13.S1.4). */
function AttachButton({ entity, data, onAttach }: { entity: PaperEntity; data: Papers; onAttach: () => void }) {
  const { t } = usePmText();
  return data.can.attach
    ? <Button tone="secondary" aria-haspopup="dialog" onClick={onAttach}>{t('إرفاق ورقة', 'Attach a paper')}</Button>
    : <Button tone="secondary" disabledReason={t(...CANNOT[entity])}>{t('إرفاق ورقة', 'Attach a paper')}</Button>;
}

/**
 * The list and «Attach a paper» for papers already read. With `attachInHead` the card's head holds «Attach a paper»
 * while there are papers, and no papers is one quiet line ending in it (P13.S4.5). Exported for render tests.
 */
export function PapersBody({ entity, data, onOpen, onAttach, attachInHead = false }: { entity: PaperEntity; data: Papers; onOpen: (p: RecordPaper) => void; onAttach: () => void; attachInHead?: boolean }) {
  const { t, isAr, language } = usePmText();
  const rows = data.papers.map((p) => ({ ...p, id: p.id }));
  if (attachInHead && rows.length === 0) {
    return <EmptyLine message={t(...EMPTY_SHORT[entity])} action={{ label: t('إرفاق ورقة', 'Attach a paper'), onClick: onAttach, disabledReason: data.can.attach ? undefined : t(...CANNOT[entity]) }} />;
  }
  return <>
    {rows.length === 0 ? <p>{t(...EMPTY[entity])}</p>
      : <DataList rows={rows} onOpen={onOpen} columns={[
        { key: 'name', label: t('الورقة', 'Paper'), kind: 'text', primary: true, phone: 'title', render: (p) => <bdi>{p.name}</bdi> },
        { key: 'role', label: t('ما هي', 'What it is'), kind: 'status', phone: 'chip',
          value: (p) => ({ label: p.role ? word(PAPER_ROLES, p.role, isAr) : t('ورقة أخرى', 'Other paper'), tone: p.role ? 'sand' : 'quiet' }) },
        { key: 'added_at', label: t('أُرفقت', 'Attached'), kind: 'date', phone: 'fact', render: (p) => pmMoment(p.added_at, language) },
        { key: 'added_by', label: t('بواسطة', 'By'), kind: 'text', phone: 'fact', value: (p) => p.added_by?.name ?? '—' },
      ]} />}
    {!attachInHead && <div className="pm-standard__actions pm-papers__attach"><AttachButton entity={entity} data={data} onAttach={onAttach} /></div>}
  </>;
}

/** Chooses what the paper is (where the row takes a role), uploads it, then attaches it. */
export function AttachPaperSheet({ entity, id, onClose, onAttached }: { entity: PaperEntity; id: string; onClose: () => void; onAttached: () => void | Promise<void> }) {
  const { t, isAr } = usePmText();
  const api = useContext(EjarApiContext);
  const [role, setRole] = useState<string>(ROLES_FOR[entity][0] ?? OTHER);
  const [upload, setUpload] = useState<PmUpload | null>(null);
  const [pending, setPending] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const attach = async () => {
    if (busy) return;
    setBusy(true);
    try { await attachUploaded(api, { entity, id, upload, role }); setFailure(null); await onAttached(); }
    catch (e) { setFailure((old) => ({ message: formsError(e, isAr), attempt: (old?.attempt ?? 0) + 1 })); }
    finally { setBusy(false); }
  };
  const reason = pending ? t('انتظر اكتمال رفع الملف.', 'Wait for the upload to finish.') : !upload ? t('اختر الملف أولاً.', 'Choose the file first.') : undefined;
  return <Overlay open onClose={onClose} title={t('إرفاق ورقة', 'Attach a paper')} closeBlocked={busy}
    primary={{ label: t('إرفاق الورقة', 'Attach the paper'), onClick: attach, busy, disabledReason: reason }}>
    <div className="pm-standard__form">
      <RoleChoice entity={entity} value={role} onChange={setRole} />
      <PmFileBox draftKey={`paper:${entity}:${id}`} label={t('الملف', 'The file')} value={upload} onChange={setUpload} onPending={setPending}
        accept="application/pdf,image/*" hint={t('ملف PDF أو صورة واضحة.', 'A PDF or a clear photo.')} />
      <p className="pm-standard__note">{t(...REACH[entity])}</p>
      {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onRetry={attach} onClose={() => setFailure(null)} />}
    </div>
  </Overlay>;
}

function RoleChoice({ entity, value, onChange }: { entity: PaperEntity; value: string; onChange: (v: string) => void }) {
  const { t, isAr } = usePmText();
  const roles = ROLES_FOR[entity];
  if (!roles.length) return null;
  return <div className="pm-standard__form">
    <span className="pm-standard__note">{t('ما هذه الورقة؟', 'What is this paper?')}</span>
    <ChoiceButtons label={t('ما هذه الورقة؟', 'What is this paper?')} value={value} onChange={onChange}
      options={[...roles.map((r) => ({ value: r, label: word(PAPER_ROLES, r, isAr) })), { value: OTHER, label: t('ورقة أخرى', 'Another paper') }]} />
  </div>;
}

// ---------------------------------------------------------------- from Papers: any row the person edits

const KIND_WORDS: Record<PaperEntity, [string, string]> = { unit: ['وحدة', 'A unit'], building: ['مبنى', 'A building'], lease: ['عقد إيجار', 'A lease'], party: ['شخص', 'A person'] };

type Choices = Partial<Record<PaperEntity, SearchOption[]>>;

const partyChoice = (x: Row, isAr: boolean): SearchOption => ({ value: String(x.id), label: String((isAr ? x.name : x.name_en) || x.name || x.name_en || '—'), description: x.phone ? String(x.phone) : undefined });

/** The rows of each kind this person may attach to: the lists they already read, kept only where they hold the edit key. */
export async function attachableRows(api: Pick<PmApi, 'portfolio' | 'leasing' | 'parties'>, isAr: boolean): Promise<Choices> {
  const out: Choices = {};
  await Promise.all([
    api.portfolio({}).then((p) => { if (p.can.manage) out.unit = p.units.map((u) => pmUnitOption(u, isAr)); }, () => undefined),
    api.leasing({}).then((l) => { if (l.can.manage) out.lease = l.leases.map((x) => ({ value: String(x.id), label: String(x.number), description: x.unit ? String(x.unit) : undefined })); }, () => undefined),
    api.parties({}).then((p) => { if (p.can.manage) out.party = p.parties.map((x) => partyChoice(x, isAr)); }, () => undefined),
  ]);
  return out;
}

/**
 * Those first reads hold at most 200 units or people (RV6-1): what is typed is searched on the server, so the 201st and
 * every one after it can be chosen too. Leases are not searched here; their read is not limited that way.
 */
export async function searchAttachable(api: Pick<PmApi, 'portfolio' | 'parties'>, kind: PaperEntity, query: string, isAr: boolean): Promise<SearchOption[] | null> {
  const q = query.trim();
  if (!q) return null;
  if (kind === 'unit') return (await api.portfolio({ q })).units.map((u) => pmUnitOption(u, isAr));
  if (kind === 'party') return (await api.parties({ q })).parties.map((x) => partyChoice(x, isAr));
  return null;
}

/** Papers' «Attach a paper»: choose the kind of row and the row, then the paper. */
export function AttachAnywhereSheet({ onClose, onAttached }: { onClose: () => void; onAttached: () => void | Promise<void> }) {
  const { t, isAr } = usePmText();
  const pm = useContext(PmApiContext);
  const api = useContext(EjarApiContext);
  const [choices, setChoices] = useState<Choices | null>(null);
  const [kind, setKind] = useState<PaperEntity | ''>('');
  const [row, setRow] = useState('');
  const [rowLabel, setRowLabel] = useState('');
  const [found, setFound] = useState<SearchOption[] | null>(null);
  const searched = useRef(0);
  const [role, setRole] = useState<string>(OTHER);
  const [upload, setUpload] = useState<PmUpload | null>(null);
  const [pending, setPending] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  useEffect(() => {
    let live = true;
    void attachableRows(pm, isAr).then((c) => {
      if (!live) return;
      setChoices(c);
      const first = (['unit', 'lease', 'party'] as const).find((k) => c[k]);
      if (first) { setKind(first); setRole(ROLES_FOR[first][0] ?? OTHER); }
    });
    return () => { live = false; };
  }, [pm, isAr]);
  const kinds = (['unit', 'lease', 'party'] as const).filter((k) => choices?.[k]);
  const rows = kind ? found ?? choices?.[kind] ?? [] : [];
  // The latest search answers; an earlier one that arrives late is dropped. A failed search reaches the picker, which says
  // so with a retry (UI-3) while the first read's list stays.
  const search = async (query: string) => {
    const ticket = ++searched.current;
    if (!kind) return;
    const answer = await searchAttachable(pm, kind, query, isAr);
    if (ticket === searched.current) setFound(answer);
  };
  const attach = async () => {
    if (busy || !kind) return;
    setBusy(true);
    try { await attachUploaded(api, { entity: kind, id: row, upload, role }); setFailure(null); await onAttached(); }
    catch (e) { setFailure((old) => ({ message: formsError(e, isAr), attempt: (old?.attempt ?? 0) + 1 })); }
    finally { setBusy(false); }
  };
  const reason = !kind ? t('لا تملك صلاحية إرفاق أوراق بوحدة أو عقد أو شخص.', 'You cannot attach papers to a unit, a lease or a person.')
    : !row ? t('اختر السجل أولاً.', 'Choose the record first.')
      : pending ? t('انتظر اكتمال رفع الملف.', 'Wait for the upload to finish.') : !upload ? t('اختر الملف أولاً.', 'Choose the file first.') : undefined;
  return <Overlay open onClose={onClose} title={t('إرفاق ورقة', 'Attach a paper')} closeBlocked={busy}
    primary={{ label: t('إرفاق الورقة', 'Attach the paper'), onClick: attach, busy, disabledReason: choices ? reason : t('جارٍ تحميل السجلات.', 'Loading the records.') }}>
    <div className="pm-standard__form">
      {/* Each list that fails to load only drops its kind (attachableRows), so this read itself never fails. */}
      <ScreenState status={choices ? (kinds.length ? 'ready' : 'empty') : 'loading'} loading={{ variant: 'form' }} failed={{ message: '', onRetry: () => undefined }}
        empty={{ message: t('لا توجد سجلات تستطيع إرفاق أوراق بها. يرفقها من يملك صلاحية تعديل الأملاك أو العقود أو الأشخاص.', 'There are no records you can attach papers to. Someone who can edit properties, leases or people attaches them.') }}>
        <div className="pm-standard__form">
          <span className="pm-standard__note">{t('تُرفق الورقة بـ', 'Attach the paper to')}</span>
          <ChoiceButtons label={t('تُرفق الورقة بـ', 'Attach the paper to')} value={kind}
            options={kinds.map((k) => ({ value: k, label: t(...KIND_WORDS[k]) }))}
            onChange={(v) => { const k = v as PaperEntity; setKind(k); setRow(''); setRowLabel(''); setFound(null); searched.current++; setRole(ROLES_FOR[k][0] ?? OTHER); }} />
          {kind && <SearchPicker key={kind} label={t('السجل', 'The record')} options={rows} value={row} noRecent onSearch={search}
            valueLabel={rowLabel} onChange={(v, option) => { setRow(v); setRowLabel(option.label); }} />}
          {kind && <RoleChoice entity={kind} value={role} onChange={setRole} />}
          {kind && row && <PmFileBox draftKey={`paper:${kind}:${row}`} label={t('الملف', 'The file')} value={upload} onChange={setUpload} onPending={setPending}
            accept="application/pdf,image/*" hint={t('ملف PDF أو صورة واضحة.', 'A PDF or a clear photo.')} />}
          {kind && <p className="pm-standard__note">{t(...REACH[kind])}</p>}
          {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onRetry={attach} onClose={() => setFailure(null)} />}
        </div>
      </ScreenState>
    </div>
  </Overlay>;
}
