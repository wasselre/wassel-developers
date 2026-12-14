/**
 * «تجهيز العقد لإيجار» (study job 12; plan pm-lease-ejar-ready-plan.md, 14 Dec 2026): one task page that fills in every
 * detail a lease still lacks for Ejar (its building, its unit, the owners' IBAN, people's identity and dates) and saves
 * them together. It opens from the lease's «إيجار» card and from Ejar's readiness list in Settings, with
 * pm.ejar.readiness (or pm.ejar.send). Each part stays behind its own key: a part this person cannot fill in shows who
 * can (W7) and is sent nothing. What the task does not fill in (the office, the lease's own stages, the unit's owner)
 * is listed with where it is done. The Ejar number itself stays on the lease page, its one place.
 */
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { requestKey } from '@/lib/propertyManagement/api';
import {
  EjarApiContext, readinessText, type EjarApi, type EjarBuildingRead, type EjarPartyRead, type EjarReadyRead, type EjarUnitRead, type LeaseReadiness,
} from '@/lib/propertyManagement/ejar';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { FormRow, StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { ScreenState, type ScreenStatus } from '@/components/ui/standard/States';
import { TaskPage } from '@/components/ui/standard/TaskPage';
import { riyadhToday } from '../parts';
import { PmCard, usePmText } from '../standardPm';
import { BuildingFields, PartyFields, UnitFields } from '../EjarDetailsTask';
import { buildingValues, partyValues, unitValues, type BuildingValues, type IbanValues, type PartyValues, type UnitValues } from '../EjarDetailsLogic';
import { formsError } from '../EjarDetailsWords';
import { EJAR_ID_TYPES, ID_TYPE_WORDS, elsewhereWords, readyGroups, readyPayload, type IdValues, type ReadyGroups } from './ejarReady';

export interface EjarReadyTaskProps {
  leaseId: string;
  onClose: () => void;
  /** After a save, so the opener reads the lease (and its readiness) again. */
  onSaved?: () => void;
}

interface Loaded {
  read: EjarReadyRead;
  groups: ReadyGroups;
  building: EjarBuildingRead | null;
  unit: EjarUnitRead | null;
  people: Record<string, EjarPartyRead>;
}

/** Reads the task and the details of each record it fills in. */
async function loadAll(api: EjarApi, leaseId: string): Promise<Loaded> {
  const read = await api.ready(leaseId);
  const groups = readyGroups(read);
  const [building, unit] = await Promise.all([
    groups.building ? api.details('building', groups.building) as Promise<EjarBuildingRead> : Promise.resolve(null),
    groups.unit ? api.details('unit', groups.unit) as Promise<EjarUnitRead> : Promise.resolve(null),
  ]);
  const ids = [...new Set([...groups.people.map((g) => g.person.id), ...groups.ibanOwners.map((o) => o.id)])];
  const reads = await Promise.all(ids.map((id) => api.details('party', id) as Promise<EjarPartyRead>));
  return { read, groups, building, unit, people: Object.fromEntries(reads.map((r) => [r.id, r])) };
}

export function EjarReadyTask({ leaseId, onClose, onSaved }: EjarReadyTaskProps) {
  const { t, isAr } = usePmText();
  const api = useContext(EjarApiContext);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<{ reason: unknown; attempt: number } | null>(null);
  const load = useCallback(async () => {
    try { const value = await loadAll(api, leaseId); setLoaded(value); setError(null); return value; }
    catch (e) { setError((old) => ({ reason: e, attempt: (old?.attempt ?? 0) + 1 })); throw e; }
  }, [api, leaseId]);
  useEffect(() => { void load().catch(() => undefined); }, [load]);
  const title = t('تجهيز العقد لإيجار', 'Make the lease Ejar-ready') + (loaded ? ` · ${loaded.read.lease.number}` : '');
  if (!loaded) {
    const code = error ? String(error.reason instanceof Error ? error.reason.message : error.reason).split(':')[0]?.trim() : '';
    const status: ScreenStatus = !error ? 'loading' : code === 'permission_required' ? 'no-access' : 'failed';
    return <TaskPage title={title} onClose={onClose}>
      <ScreenState status={status} loading={{ variant: 'form', label: t('جارٍ فحص العقد لإيجار', 'Checking the lease for Ejar') }}
        failed={{ message: error ? formsError(error.reason, isAr) : '', attempt: error?.attempt, onRetry: async () => { await load(); } }}
        noAccess={{ message: t('لا تملك صلاحية تجهيز العقود لإيجار.', 'You do not have access to make leases Ejar-ready.') }}>{null}</ScreenState>
    </TaskPage>;
  }
  return <EjarReadyForm key={loaded.read.readiness.checked_at} loaded={loaded} title={title} onClose={onClose}
    reload={load} onSaved={() => onSaved?.()} />;
}

const EMPTY_IBAN: IbanValues = { iban_number: '', alias_name: '', bank_name: '' };

/** The form for a lease already read. Exported for render tests. */
export function EjarReadyForm({ loaded, title, onClose, reload, onSaved, today = riyadhToday() }: {
  loaded: Loaded; title: string; onClose: () => void; reload: () => Promise<Loaded>; onSaved: () => void; today?: string;
}) {
  const { t, isAr } = usePmText();
  const api = useContext(EjarApiContext);
  const form = useStandardForm();
  const { read, groups } = loaded;
  const can = read.can;
  const [building, setBuilding] = useState<BuildingValues | null>(() => (loaded.building ? buildingValues(loaded.building) : null));
  const [unit, setUnit] = useState<UnitValues | null>(() => (loaded.unit ? unitValues(loaded.unit) : null));
  const [people, setPeople] = useState<Record<string, PartyValues>>(() =>
    Object.fromEntries(groups.people.map((g) => [g.person.id, partyValues(loaded.people[g.person.id]!)])));
  const [ids, setIds] = useState<Record<string, IdValues>>(() =>
    Object.fromEntries(groups.people.filter((g) => g.id).map((g) => [g.person.id, { id_type: '', id_number: '' }])));
  const [ibanOwner, setIbanOwner] = useState(groups.ibanOwners[0]?.id ?? '');
  const [iban, setIban] = useState<IbanValues>(EMPTY_IBAN);
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [unchanged, setUnchanged] = useState(false);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const [result, setResult] = useState<LeaseReadiness | null>(null);
  const key = useRef(requestKey());

  const fillable = !!(groups.building || groups.unit || groups.people.length || groups.ibanOwners.length);
  const mayBuilding = can.properties && !!loaded.building?.can.manage;
  const mayUnit = can.properties && !!loaded.unit?.can.manage;
  const mayIban = can.parties && can.identity;
  // A missing identity is added with pm.parties.manage; one already on file (an unsupported type) changes only with the identity key.
  const mayId = (codes: string[]) => can.parties && (can.identity || codes.includes('party_id_missing'));

  const save = async () => {
    if (busy || !form.check()) return;
    setUnchanged(false);
    const outcome = readyPayload(read.lease.id, key.current, {
      building: loaded.building && building && mayBuilding ? { read: loaded.building, values: building } : undefined,
      unit: loaded.unit && unit && mayUnit ? { read: loaded.unit, values: unit } : undefined,
      people: groups.people.filter(() => can.parties).map((g) => ({ read: loaded.people[g.person.id]!, values: people[g.person.id]!,
        id: g.id && mayId(g.codes) ? ids[g.person.id] : undefined })),
      iban: ibanOwner && mayIban ? { partyId: ibanOwner, values: iban } : undefined,
    }, isAr, today);
    if (outcome.kind === 'refused') { setProblems(outcome.problems); return; }
    setProblems({});
    if (outcome.kind === 'unchanged') { setUnchanged(true); return; }
    setBusy(true);
    try {
      const fresh = await api.readySave(outcome.payload);
      key.current = requestKey();
      setFailure(null); setSaved(true); setResult(fresh); onSaved();
      try { await reload(); } catch (e) { setFailure({ message: `${t('حُفظت البيانات، لكن تعذّرت قراءتها من جديد.', 'The details were saved, but could not be read again.')} ${formsError(e, isAr)}`, attempt: 1 }); }
    } catch (e) {
      setFailure((old) => ({ message: formsError(e, isAr), attempt: (old?.attempt ?? 0) + 1 }));
    } finally { setBusy(false); }
  };

  const readiness = result ?? read.readiness;
  const missing = readiness.items.filter((i) => i.level === 'error').length;
  const primary = fillable && (mayBuilding || mayUnit || can.parties) ? {
    label: t('حفظ وتجهيز العقد', 'Save and get the lease ready'), onClick: save, busy, result: saved ? 'saved' as const : undefined, onResultEnd: () => setSaved(false),
  } : undefined;
  const problemList = Object.values(problems);

  return <TaskPage title={title} onClose={onClose} primary={primary} closeBlocked={busy}>
    <div className="pm-standard">
      <p className="pm-standard__note" role="status">{readiness.ready
        ? t('العقد جاهز لإيجار. أدخل رقم إيجار في صفحة العقد بعد تسجيله هناك.', 'The lease is ready for Ejar. Type the Ejar number on the lease page once it is registered there.')
        : t(`ينقص العقد ${missing} من بيانات إيجار. تُحفظ كلها معاً هنا، ولا يُرسل شيء إلى إيجار.`, `The lease lacks ${missing} Ejar details. They are saved together here; nothing is sent to Ejar.`)}</p>
      {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onClose={() => setFailure(null)} onRetry={save} />}
      {unchanged && <p className="pm-standard__note" role="status">{t('لم يتغير شيء لحفظه.', 'Nothing changed to save.')}</p>}
      {problemList.length > 0 && <div role="alert" className="pm-standard__note">
        <p>{t('صحّح ما يلي ثم احفظ:', 'Correct the following, then save:')}</p>
        <ul>{problemList.map((p, n) => <li key={n}>{p}</li>)}</ul>
      </div>}
      <StandardForm form={form} onSubmit={() => void save()}>
        <div className="pm-standard">
          {loaded.building && building && <>
            <p className="pm-standard__note">{t('المبنى', 'The building')}{mayBuilding ? '' : ` · ${t('يكمله من يملك صلاحية تعديل الأملاك.', 'Someone who can edit properties completes it.')}`}</p>
            <BuildingFields values={building} onChange={setBuilding} disabled={!mayBuilding || busy} read={loaded.building} />
          </>}
          {loaded.unit && unit && <>
            {!mayUnit && <p className="pm-standard__note">{t('الوحدة يكملها من يملك صلاحية تعديل الأملاك.', 'Someone who can edit properties completes the unit.')}</p>}
            <UnitFields values={unit} onChange={setUnit} disabled={!mayUnit || busy} read={loaded.unit} />
          </>}
          {groups.ibanOwners.length > 0 && <PmCard title={t('آيبان المالك', 'The owner\'s IBAN')}>
            <p className="pm-standard__note">{t('حساب المالك الذي يستلم الإيجار في إيجار، مع اسم صاحب الحساب كما في البنك.', 'The owner\'s account that receives the rent on Ejar, with the account holder\'s name as the bank has it.')}</p>
            {!mayIban ? <p>{t('يضيفه من يملك صلاحية تعديل الأشخاص وبيانات الهوية.', 'Someone who can edit people and their identity details adds it.')}</p> : <>
              {groups.ibanOwners.length > 1 && <ChoiceButtons label={t('المالك', 'Owner')} value={ibanOwner}
                options={groups.ibanOwners.map((o) => ({ value: o.id, label: o.name }))} onChange={setIbanOwner} />}
              <FormRow>
                <TextField label={t('رقم الآيبان', 'IBAN')} value={iban.iban_number} onChange={(v) => setIban({ ...iban, iban_number: v })} dir="ltr"
                  maxLength={34} disabled={busy} hint={t('يبدأ بـ SA ويتبعه 22 رقماً.', 'SA followed by 22 digits.')} />
                <TextField label={t('اسم صاحب الحساب', 'Account holder\'s name')} value={iban.alias_name} onChange={(v) => setIban({ ...iban, alias_name: v })}
                  maxLength={160} disabled={busy} />
              </FormRow>
              <TextField label={t('البنك (اختياري)', 'Bank (optional)')} value={iban.bank_name} onChange={(v) => setIban({ ...iban, bank_name: v })} maxLength={120} disabled={busy} />
            </>}
          </PmCard>}
          {groups.people.map((g) => {
            const partyRead = loaded.people[g.person.id]!;
            const idv = ids[g.person.id];
            return <PmCard key={g.person.id} title={g.person.name}>
              <p className="pm-standard__note">{g.codes.map((c) => readinessText(c, isAr)).join(' ')}</p>
              {!can.parties && <p>{t('يكمله من يملك صلاحية تعديل الأشخاص.', 'Someone who can edit people completes it.')}</p>}
              {g.id && can.parties && !mayId(g.codes) && <p>{t('تغيير هوية مسجّلة يحتاج صلاحية بيانات الهوية.', 'Changing an identity on file needs the identity permission.')}</p>}
              {g.id && idv && mayId(g.codes) && <>
                <ChoiceButtons label={t('نوع الهوية', 'Identity type')} value={idv.id_type}
                  options={EJAR_ID_TYPES.map((v) => ({ value: v, label: ID_TYPE_WORDS[v][isAr ? 0 : 1] }))}
                  onChange={(v) => setIds({ ...ids, [g.person.id]: { ...idv, id_type: v } })} />
                <TextField label={t('رقم الهوية', 'Identity number')} value={idv.id_number} dir="ltr" inputMode="numeric" maxLength={40} disabled={busy}
                  onChange={(v) => setIds({ ...ids, [g.person.id]: { ...idv, id_number: v } })} />
              </>}
              {can.parties && g.dates && <PartyFields values={people[g.person.id]!} read={partyRead} today={today}
                organisation={g.person.kind === 'organisation'} onChange={(v) => setPeople({ ...people, [g.person.id]: v })} />}
            </PmCard>;
          })}
        </div>
      </StandardForm>
      {groups.elsewhere.length > 0 && <PmCard title={t('يُستكمل في مكان آخر', 'Completed elsewhere')}>
        <ul className="pm-standard__form">{groups.elsewhere.map((i, n) => <li key={`${i.code}-${n}`}>
          <StatusChip tone={i.level === 'error' ? 'danger' : 'sand'}>{i.level === 'error' ? t('ناقص', 'Missing') : t('تنبيه', 'Warning')}</StatusChip>{' '}
          {readinessText(i.code, isAr)} {t(...elsewhereWords(i))}
        </li>)}</ul>
      </PmCard>}
      {!fillable && groups.elsewhere.length === 0 && <div><Button tone="secondary" onClick={onClose}>{t('العودة إلى العقد', 'Back to the lease')}</Button></div>}
    </div>
  </TaskPage>;
}
