import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Save } from 'lucide-react';
import { PlanDialog as Modal } from './planShared';
import { actionError, money, westernDigits } from './planFormat';
import { planApi, type AlertPerson, type AlertSettingsInput, type PlanApi } from './planApi';
import { MoneyField, Panel, PlanButton, PlanEmpty, ReadBoundary, TextField, usePlanLanguage, useRetainedRead } from './planShared';

import { useAppStore } from '@/stores/appStore';
import { draftStorageKey, readDraft, writeDraft, removeDraft } from '@/components/ui/standard/drafts';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { Tick } from '@/components/ui/standard/Field';

type WalletDraft = { low: string; alarm: string; floor: string; recipients: string[]; pauseAi: boolean };
type SaveState = 'clean' | 'dirty' | 'saving' | 'saved' | 'error';

function validAmount(value: string, optional: boolean): boolean {
  if (!value.trim()) return optional;
  if (!/^\d+(?:\.\d{1,2})?$/.test(value)) return false;
  const amount = Number(value);
  return Number.isFinite(amount) && Number.isSafeInteger(Math.round(amount * 100));
}

function SettingsEditor({ api = planApi }: { api?: PlanApi }) {
  const { isAr, t } = usePlanLanguage();
  const narrow = useNarrowScreen();
  const authUid = useAppStore((state) => state.authUid), draftKey = draftStorageKey(authUid, 'plan-alert-settings');
  const hydrated = useRef(false), mounted = useRef(true);
  const currentActor = () => mounted.current && useAppStore.getState().authUid === authUid;
  useEffect(() => () => { mounted.current = false; }, []);
  const load = useCallback(() => api.alertSettings(), [api]);
  const read = useRetainedRead('settings', load);
  const [low, setLow] = useState('');
  const [alarm, setAlarm] = useState('');
  const [floor, setFloor] = useState('');
  const [recipients, setRecipients] = useState<string[]>([]);
  const [pauseAi, setPauseAi] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>('clean');
  const [error, setError] = useState('');
  const [saveAttempt, setSaveAttempt] = useState(0);
  const [peopleOpen, setPeopleOpen] = useState(false);
  const [peopleQuery, setPeopleQuery] = useState('');
  const [showValidation, setShowValidation] = useState(false);

  useEffect(() => {
    if (!read.data || saveState === 'dirty' || saveState === 'saving' || saveState === 'error') return;
    const draft = !hydrated.current && authUid ? readDraft<WalletDraft>(draftKey, null)?.value : null;
    const valid = draft && ['low', 'alarm', 'floor'].every((key) => typeof draft[key as keyof WalletDraft] === 'string') && Array.isArray(draft.recipients) && draft.recipients.every((id) => typeof id === 'string') && typeof draft.pauseAi === 'boolean';
    hydrated.current = true;
    if (valid) { setLow(draft.low); setAlarm(draft.alarm); setFloor(draft.floor); setRecipients(draft.recipients); setPauseAi(draft.pauseAi); setSaveState('error'); return; }
    setLow(read.data.low_balance_sar === null ? '' : String(read.data.low_balance_sar));
    setAlarm(read.data.daily_alarm_sar === null ? '' : String(read.data.daily_alarm_sar));
    setFloor(String(read.data.floor_sar));
    setRecipients(read.data.recipients);
    setPauseAi(read.data.pause_ai_on_alarm);
  }, [read.data, saveState, authUid, draftKey]);

  useEffect(() => { if (authUid && hydrated.current && (saveState === 'dirty' || saveState === 'error')) writeDraft(draftKey, { low, alarm, floor, recipients, pauseAi }, null); }, [authUid, draftKey, low, alarm, floor, recipients, pauseAi, saveState]);

  const save = useCallback(async () => {
    if (saveState === 'saving' || !currentActor()) return false;
    if (!validAmount(low, true) || !validAmount(alarm, true) || !validAmount(floor, false)) {
      setSaveState('error');
      return false;
    }
    const input: AlertSettingsInput = { p_low: low.trim() ? Number(low) : null, p_alarm: alarm.trim() ? Number(alarm) : null, p_floor: Number(floor), p_recipients: recipients, p_pause_ai: pauseAi };
    setSaveState('saving'); setSaveAttempt((attempt) => attempt + 1);
    try {
      const saved = await api.saveAlertSettings(input);
      if (!currentActor()) return false;
      removeDraft(draftKey);
      read.accept(saved);
      setError(''); setSaveState('saved');
      return true;
    } catch (reason) {
      setSaveState('error');
      if (!currentActor()) return false;
      setError(actionError(reason, isAr));
      return false;
    }
  }, [alarm, api, floor, isAr, low, pauseAi, read, recipients, saveState, authUid, draftKey]);

  useEffect(() => {
    if (saveState !== 'dirty') return;
    const timer = setTimeout(() => void save(), 600);
    return () => clearTimeout(timer);
  }, [save, saveState]);
  useEffect(() => {
    if (saveState !== 'saved') return;
    const timer = setTimeout(() => setSaveState('clean'), 2000);
    return () => clearTimeout(timer);
  }, [saveState]);

  const changed = () => { setSaveState('dirty'); setShowValidation(false); };
  const togglePerson = (id: string) => {
    changed();
    setRecipients((current) => current.includes(id) ? current.filter((person) => person !== id) : [...current, id]);
  };
  const personName = (person: AlertPerson) => westernDigits(isAr ? person.name_ar || person.name_en : person.name_en || person.name_ar);
  const lowError = validAmount(low, true) ? undefined : t('Enter zero or more to the halala, or leave low balance empty for the automatic amount.', 'أدخل صفراً أو أكثر حتى الهللة، أو اترك انخفاض الرصيد فارغاً لاستخدام المبلغ التلقائي.');
  const alarmError = validAmount(alarm, true) ? undefined : t('Enter zero or more to the halala, or leave daily alarm empty for the automatic amount.', 'أدخل صفراً أو أكثر حتى الهللة، أو اترك التنبيه اليومي فارغاً لاستخدام المبلغ التلقائي.');
  const floorError = validAmount(floor, false) ? undefined : t('Enter zero or more to the halala; protected floor is required.', 'أدخل صفراً أو أكثر حتى الهللة؛ الحد الأدنى المحمي مطلوب.');
  const revealValidation = () => setShowValidation(true);

  return <ReadBoundary read={read} t={t} isAr={isAr} empty={t('Wallet alert settings will appear here after they are read.', 'ستظهر إعدادات تنبيهات المحفظة هنا بعد قراءتها.')}>
    {(data) => {
      const visiblePeople = data.people.filter((person) => `${personName(person)} ${personName({ ...person, name_ar: person.name_en, name_en: person.name_ar })}`.toLocaleLowerCase().includes(westernDigits(peopleQuery.trim().toLocaleLowerCase())));
      const personButton = (person: AlertPerson) => <button key={person.id} type="button" aria-pressed={recipients.includes(person.id)} disabled={saveState === 'saving'} onClick={() => togglePerson(person.id)}
        className={`min-h-11 rounded-full border px-4 py-2 text-base font-bold ${recipients.includes(person.id) ? 'border-brand-copper bg-brand-sand text-brand-shade' : 'border-brand-earth/20 bg-white text-brand-earth'}`}>{personName(person)}</button>;
      return <Panel title={t('Wallet alerts and limits', 'تنبيهات المحفظة وحدودها')} hint={t('Alerts appear in the app once the wallet is switched on for your company. Changes save automatically and do not change your plan.', 'تظهر التنبيهات داخل التطبيق بعد تفعيل المحفظة لشركتك. تُحفظ التغييرات تلقائياً ولا تغيّر باقتك.')}>
        {error && <FailureBanner message={error} attempt={saveAttempt} onClose={() => setError('')} onRetry={async () => { if (!await save()) throw new UserFacingError(error); }} />}
        <div className="grid gap-4 sm:grid-cols-2">
          <MoneyField label={t('Low-balance amount (SAR)', 'مبلغ تنبيه انخفاض الرصيد (ريال)')} ariaLabel={t('Low-balance amount', 'مبلغ انخفاض الرصيد')} value={low} isAr={isAr} disabled={saveState === 'saving'} hint={t('Leave empty for the automatic amount.', 'اتركه فارغاً لاستخدام المبلغ التلقائي.')} error={showValidation ? lowError : undefined} onBlur={revealValidation} onChange={(value) => { setLow(value); changed(); }} />
          <MoneyField label={t('Daily spending alarm (SAR)', 'تنبيه الإنفاق اليومي (ريال)')} ariaLabel={t('Daily spending alarm', 'تنبيه الإنفاق اليومي')} value={alarm} isAr={isAr} disabled={saveState === 'saving'} hint={t('Leave empty for the automatic amount.', 'اتركه فارغاً لاستخدام المبلغ التلقائي.')} error={showValidation ? alarmError : undefined} onBlur={revealValidation} onChange={(value) => { setAlarm(value); changed(); }} />
          <MoneyField label={t('Protected floor (SAR)', 'الحد الأدنى المحمي (ريال)')} ariaLabel={t('Protected floor', 'الحد الأدنى المحمي')} value={floor} isAr={isAr} disabled={saveState === 'saving'} hint={t('Required. Keeps a reserve in the wallet.', 'مطلوب. يحتفظ بمبلغ احتياطي في المحفظة.')} error={showValidation ? floorError : undefined} onBlur={revealValidation} onChange={(value) => { setFloor(value); changed(); }} />
        </div>
        <p className="mt-2 text-sm leading-6 text-brand-earth">{t('Automatic amounts now:', 'المبالغ التلقائية حالياً:')} <bdi>{money(data.effective_low_balance_sar, isAr)}</bdi> · <bdi>{money(data.effective_daily_alarm_sar, isAr)}</bdi></p>
        <fieldset className="mt-6"><legend className="text-base font-bold text-brand-earth">{t('Who receives wallet alerts', 'من يتلقى تنبيهات المحفظة')}</legend><p className="mb-2 text-sm leading-6 text-brand-earth">{t('Choose people to notify inside the app.', 'اختر الأشخاص الذين تريد تنبيههم داخل التطبيق.')}</p>
          {!data.people.length ? <PlanEmpty>{t('Active people available to receive alerts will appear here.', 'سيظهر هنا الأشخاص النشطون الذين يمكن تلقي التنبيهات.')}</PlanEmpty> : <>
            <div className="flex flex-wrap gap-2">{(data.people.length <= 7 ? data.people : data.people.filter((person) => recipients.includes(person.id))).map(personButton)}</div>
            {data.people.length > 7 && <div className="mt-3"><PlanButton tone="secondary" onClick={() => setPeopleOpen(true)}>{t('Choose people', 'اختر الأشخاص')}</PlanButton></div>}
          </>}
        </fieldset>
        <div className="mt-6"><Tick className="w-full [&_.standard-tick__description]:whitespace-normal [&_.standard-tick__description]:overflow-visible" disabled={saveState === 'saving'} checked={pauseAi} onChange={(value) => { setPauseAi(value); changed(); }} label={t('Pause AI work when daily spending reaches the alarm', 'إيقاف عمل الذكاء الاصطناعي عند بلوغ الإنفاق اليومي مبلغ التنبيه')} description={t('People can still do the work themselves. AI work resumes when the day changes or the alarm is changed.', 'يمكن للأشخاص متابعة العمل بأنفسهم. يستأنف الذكاء الاصطناعي العمل في اليوم التالي أو عند تغيير التنبيه.')} /></div>
        {narrow && <div aria-hidden style={{ height: 'calc(72px + var(--standard-phone-action-extra, 0px))' }} />}
        <div className={narrow ? 'standard-frame__bottom' : 'mt-6'}><div className={narrow ? 'standard-frame__phone-action' : undefined}>
          <PlanButton busy={saveState === 'saving'} disabled={saveState === 'clean' || saveState === 'saved'} disabledReason={saveState === 'clean' ? t('There are no changes to save.', 'لا توجد تغييرات للحفظ.') : undefined} onClick={() => { setShowValidation(true); void save(); }}>
            {saveState === 'saved' ? <Check size={20} aria-hidden="true" /> : <Save size={20} aria-hidden="true" />}
            {saveState === 'saving' ? t('Saving…', 'جارٍ الحفظ…') : saveState === 'saved' ? t('Saved', 'تم الحفظ') : t('Save now', 'حفظ الآن')}
          </PlanButton></div></div>
        <div>
          {(saveState === 'clean' || saveState === 'dirty') && <p className="mt-2 text-sm leading-6 text-brand-earth">{saveState === 'clean' ? t('There are no unsaved changes. New changes save automatically.', 'لا توجد تغييرات غير محفوظة. تُحفظ التغييرات الجديدة تلقائياً.') : t('Changes save automatically after you stop typing, or use Save now.', 'تُحفظ التغييرات تلقائياً بعد التوقف عن الكتابة، أو استخدم حفظ الآن.')}</p>}
        </div>
        <Modal open={peopleOpen} onClose={() => { setPeopleOpen(false); setPeopleQuery(''); }} title={t('Choose alert recipients', 'اختر متلقي التنبيهات')}>
          <div className="mb-4"><TextField label={t('Search people', 'ابحث عن الأشخاص')} value={peopleQuery} onChange={setPeopleQuery} type="search" inputMode="search" autoFocus /></div>
          {!visiblePeople.length ? <PlanEmpty action={<PlanButton onClick={() => setPeopleQuery('')}>{t('Clear search', 'مسح البحث')}</PlanButton>}>{t('No people match this search. Clear it to see everyone.', 'لا يوجد أشخاص يطابقون البحث. امسحه لعرض الجميع.')}</PlanEmpty> : <div className="flex flex-wrap gap-2">{visiblePeople.map(personButton)}</div>}
        </Modal>
      </Panel>;
    }}
  </ReadBoundary>;
}

export default function SettingsTab(props: Parameters<typeof SettingsEditor>[0] = {}) {
  const uid = useAppStore((state) => state.authUid);
  return <SettingsEditor key={uid ?? 'signed-out'} {...props} />;
}
