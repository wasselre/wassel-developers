// My account → Notifications: this device, then what reaches the person, when, and in which language.
import { useState } from 'react';
import { BellOff, BellRing } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import { Switch } from '@/components/ui/standard/Field';
import { TimePicker } from '@/components/ui/standard/TimePicker';
import type { HqSource } from '../../../data/hq';
import { pr, type Prefs } from '../../../data/products';
import { pushState, turnOffPush, turnOnPush } from '../../../data/push';
import { useLoad } from '../ui';
import { Card, PageState, useBusy, useFail, useWords, whenWords } from './parts';

export function NotificationSettings({ source }: { source: HqSource }) {
  const { t, language } = useWords();
  const [state, reload] = useLoad(() => pr<Prefs>(source, 'prefs'), [source]);
  const [changed, setChanged] = useState<Partial<Prefs>>({});
  const [device, setDevice] = useState(pushState);
  const { report, banner } = useFail();
  const { busy, run } = useBusy(report);
  if (state.kind !== 'ready') return <PageState state={state} onRetry={reload} variant="record" />;
  const prefs = { ...state.data, ...changed };
  // Each choice is saved as it is made; a refused one goes back to what it was.
  const save = (next: Partial<Prefs>) => {
    const before = changed;
    setChanged({ ...changed, ...next });
    void run('save', () => pr(source, 'prefs.save', next)).then((ok) => { if (!ok) setChanged(before); });
  };
  const here: Record<typeof device, string> = {
    on: t('هذا الجهاز يستقبل الإشعارات.', 'This device receives notifications.'),
    off: prefs.publicKey ? t('هذا الجهاز لا يستقبل الإشعارات بعد.', 'This device does not receive notifications yet.') : t('لم تُفعَّل إشعارات الجوال في المقر بعد. تصلك الإشعارات بالبريد حتى ذلك الحين.', 'Phone notifications are not switched on in HQ yet. Until then they reach you by email.'),
    install: t('على الآيفون: افتح المقر في Safari، ثم «مشاركة»، ثم «إضافة إلى الشاشة الرئيسية». افتحه من أيقونته وفعّل الإشعارات من هنا.', 'On iPhone: open HQ in Safari, tap Share, then Add to Home Screen. Open it from its icon and turn notifications on here.'),
    denied: t('الإشعارات ممنوعة من إعدادات هذا الجهاز. اسمح بها لمقر وصل من الإعدادات، ثم عد إلى هنا.', 'Notifications are blocked in this device’s settings. Allow them for Wassel HQ there, then come back.'),
    unsupported: t('هذا المتصفح لا يدعم الإشعارات. تصلك بالبريد.', 'This browser does not support notifications. They reach you by email.'),
  };
  return (
    <div className="flex flex-col gap-4">
      {banner}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card title={t('هذا الجهاز', 'This device')}>
          <div className="flex flex-col items-start gap-3">
            <p className="text-base leading-7" role="status">{here[device]}</p>
            {device === 'off' && <Button tone="main" icon={<BellRing aria-hidden size={20} />} busy={busy === 'device'} disabledReason={prefs.publicKey ? undefined : t('لم تُفعَّل إشعارات الجوال بعد', 'Phone notifications are not switched on yet')}
              onClick={() => void run('device', async () => { setDevice(await turnOnPush(source, prefs.publicKey!)); reload(); })}>{t('تفعيل الإشعارات', 'Turn on notifications')}</Button>}
            {device === 'on' && <Button icon={<BellOff aria-hidden size={20} />} busy={busy === 'device'} onClick={() => void run('device', async () => { await turnOffPush(source); setDevice(pushState()); reload(); })}>{t('إيقافها على هذا الجهاز', 'Turn off on this device')}</Button>}
          </div>
          <h3 className="mb-1 mt-5 text-base font-bold">{t('أجهزتك', 'Your devices')}</h3>
          {prefs.devices.length === 0 ? <EmptyLine message={t('لا أجهزة بعد', 'No devices yet')} /> : (
            <ul className="divide-y divide-brand-earth/10">
              {prefs.devices.map((item) => (
                <li key={item.id} className="flex items-center justify-between gap-3 py-2">
                  <span className="min-w-0"><bdi className="font-bold">{item.label || t('جهاز', 'Device')}</bdi> <span className="text-sm text-brand-earth">{whenWords(item.renewedAt, language)}</span></span>
                  <Button tone="quiet" busy={busy === item.id} onClick={() => void run(item.id, async () => { await pr(source, 'device.delete', { id: item.id }); reload(); })}>{t('إزالة', 'Remove')}</Button>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title={t('ما يصلك ومتى', 'What reaches you, and when')}>
          <div className="flex flex-col gap-4">
            <Switch label={t('إشعارات الجوال', 'Phone notifications')} description={t('حين يذكرك أحد، أو يُنتظر ردك أو قرارك أو فحصك، أو ينتهي ما تنتظره أو يتأجل', 'When someone mentions you, needs your answer, decision or check, or what you wait for is done or postponed')} checked={prefs.pushOn} onChange={(pushOn) => save({ pushOn })} />
            <Switch label={t('البريد', 'Email')} description={t('حين لا يستقبل جوالك الإشعارات، أو يبقى إشعار يوماً كاملاً دون أن تفتحه', 'When your phone does not receive notifications, or one stays unopened for a day')} checked={prefs.emailOn} onChange={(emailOn) => save({ emailOn })} />
            <Switch label={t('ملخص الصباح', 'Morning summary')} description={t('رسالة واحدة بما ينتظرك وما استجد', 'One message with what waits for you and what is new')} checked={prefs.morningOn} onChange={(morningOn) => save({ morningOn })} />
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <TimePicker label={t('وقت الملخص', 'Summary time')} value={prefs.morningAt} from="05:00" to="12:00" allowPast disabled={!prefs.morningOn} onChange={(morningAt) => save({ morningAt })} />
              <TimePicker label={t('إيقاف الإشعارات من', 'Quiet from')} value={prefs.quietFrom} from="00:00" to="23:30" allowPast onChange={(quietFrom) => save({ quietFrom })} />
              <TimePicker label={t('إيقاف الإشعارات إلى', 'Quiet until')} value={prefs.quietTo} from="00:00" to="23:30" allowPast onChange={(quietTo) => save({ quietTo })} />
            </div>
            <div>
              <p className="mb-2 text-sm font-bold" aria-hidden>{t('لغة الإشعارات', 'Notification language')}</p>
              <ChoiceButtons label={t('لغة الإشعارات', 'Notification language')} options={[{ value: 'ar', label: 'العربية' }, { value: 'en', label: 'English' }]} value={prefs.language} onChange={(next) => save({ language: next as Prefs['language'] })} />
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}
