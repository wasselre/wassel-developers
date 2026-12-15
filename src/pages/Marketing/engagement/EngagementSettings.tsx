import { useState } from 'react';
import { useHas } from '@/lib/access/useAccess';
import { StatusChip } from '@/components/ui/standard/Chips';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { Switch } from '@/components/ui/standard/Field';
import { FailedState, LoadingShapes } from '@/components/ui/standard/States';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { marketingEngagementCapability, type EngagementAction } from '@/lib/isolation/marketingEngagement';
import { counted, ENGAGEMENT_PLATFORMS, platformCan, platformWord, reasonText, unsupported } from '@/lib/marketingEngagement/words';
import { useEngagementApi, useEngagementMe, useRead } from './shared';
import './engagement.css';

const ACTIONS: EngagementAction[] = ['comments', 'messages', 'reply', 'hide'];

/**
 * Engagement's settings in the Marketing gear (P13.K5): the company's switch for reading opinions with AI and for
 * reading each comment as it arrives, and, for every platform, what Wassel does there today. The platform switches
 * are the deployment's (src/lib/isolation/marketingEngagement.ts) and are read here, never changed.
 */
export function EngagementSettings() {
  const language = useStandardLanguage();
  const text = (ar: string, en: string) => (language === 'ar' ? ar : en);
  const api = useEngagementApi();
  const me = useEngagementMe();
  // Asked only while the timer is switched on in the code; otherwise there is nothing to ask.
  const timerSwitch = marketingEngagementCapability.enabled && marketingEngagementCapability.tickEnabled;
  const timerReady = useRead(() => api.timerReady(), 'timer-ready', timerSwitch);
  const [timerHidden, setTimerHidden] = useState(false);
  const [timerAttempt, setTimerAttempt] = useState(1);
  const [syncHidden, setSyncHidden] = useState(false);
  const canConnect = useHas('marketing', 'marketing.connections_manage');
  const [syncAttempt, setSyncAttempt] = useState(1);
  const syncStatus = useRead(() => api.syncStatus(), 'sync-status', timerSwitch);
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);

  if (me.error && !me.data) return <FailedState message={reasonText(me.error, language)} onRetry={() => void me.reload()} />;
  if (!me.data) return <LoadingShapes variant="form" label={text('جارٍ تحميل إعدادات التفاعل', 'Loading Engagement settings')} />;
  const { settings, can } = me.data;
  const save = async (key: 'analysis_enabled' | 'analysis_on_arrival', value: boolean) => {
    setBusy(key); setFailure(null);
    try {
      const next = await api.saveSettings({ [key]: value });
      me.set({ ...me.data!, settings: next });
    } catch (e) {
      setFailure((b) => ({ message: reasonText(e, language), attempt: (b?.attempt ?? 0) + 1 }));
    } finally { setBusy(null); }
  };
  // The timer's switch in the code, and the timer answering for this company within 2 hours (its bearer and vault
  // secret are set): until both hold, reading on arrival would not run, so the switch stays shut and shows off.
  const timerOn = timerSwitch && timerReady.data === true;
  const unmatched = Object.entries(syncStatus.data?.platforms ?? {}).filter(([, r]) => (r.no_account ?? 0) > 0);
  const unread = Object.entries(syncStatus.data?.platforms ?? {}).filter(([, r]) => Boolean(r.error)).map(([p]) => p);
  const arrives = settings.analysis_on_arrival && settings.analysis_enabled && timerOn;
  const ask = text('يغيّره من يملك صلاحية «تعديل إعدادات التفاعل».', 'Someone with the "Change Engagement settings" permission changes this.');
  const actionName: Record<EngagementAction, [string, string]> = {
    comments: ['استقبال التعليقات', 'Receive comments'], messages: ['الرسائل الخاصة', 'Private messages'],
    reply: ['الرد على التعليقات', 'Reply to comments'], hide: ['إخفاء التعليقات', 'Hide comments'],
  };
  const state = (p: string, a: EngagementAction) => unsupported(p, a)
    ? <StatusChip tone="quiet">{text('لا تتيحه المنصة', 'Not offered by the platform')}</StatusChip>
    : platformCan(p, a) ? <StatusChip tone="success">{text('مفعّل', 'On')}</StatusChip> : <StatusChip tone="sand">{text('لم يُفعَّل بعد', 'Not on yet')}</StatusChip>;

  return (
    <div className="eng-settings">
      {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onClose={() => setFailure(null)} />}
      <section className="eng-card" aria-labelledby="eng-set-ai">
        <h2 id="eng-set-ai" className="eng-card__title">{text('قراءة الآراء', 'Reading opinions')}</h2>
        <Switch label={text('قراءة الآراء بالذكاء الاصطناعي', 'Read opinions with AI')} checked={settings.analysis_enabled} disabled={!can.settings || busy !== null}
          description={can.settings ? text('يقرأ كل تعليق ورسالة ليعرف الرأي والموضوع والأسئلة والاهتمام بالشراء، ويُخصم من رصيد الذكاء الاصطناعي لشركتك.',
            'Reads each comment and message for its opinion, topic, questions and buying interest, using your company\'s AI budget.') : ask}
          onChange={(v) => void save('analysis_enabled', v)} />
        <Switch label={text('قراءة التعليقات والرسائل فور وصولها', 'Read comments and messages as they arrive')} checked={arrives}
          disabled={!timerOn || !can.settings || !settings.analysis_enabled || busy !== null}
          description={timerSwitch && timerReady.loading && timerReady.data === null
            ? text('جارٍ التحقق من جاهزية القراءة الفورية…', 'Checking whether reading on arrival is ready…')
            : timerSwitch && timerReady.error ? text('تعذّر التحقق من جاهزية القراءة الفورية.', 'Could not check whether reading on arrival is ready.')
            : !timerOn
            ? text('لم يُفعَّل لشركتك بعد: يفعّله فريق وصل. وحتى ذلك الحين تُقرأ الآراء حين يطلبها أحد من صفحة تحليل الآراء.',
              'Not on for your company yet: the Wassel team switches it on. Until then, opinions are read when someone asks on the opinion analysis page.')
            : !can.settings ? ask
              : !settings.analysis_enabled ? text('شغّل قراءة الآراء بالذكاء الاصطناعي أولًا.', 'Turn on reading opinions with AI first.')
                : text('تُقرأ التعليقات والرسائل الجديدة خلال دقائق من وصولها، ويُخصم ذلك من رصيد الذكاء الاصطناعي لشركتك. وإن أوقفته تُقرأ حين يطلبها أحد من صفحة تحليل الآراء.',
                  'New comments and messages are read within minutes of arriving, using your company\'s AI budget. When off, they are read when someone asks on the opinion analysis page.')}
          onChange={(v) => void save('analysis_on_arrival', v)} />
        {timerSwitch && Boolean(timerReady.error) && (!timerHidden || !timerOn) && (
          <FailureBanner message={reasonText(timerReady.error, language)} attempt={timerAttempt}
            onRetry={() => { setTimerHidden(false); setTimerAttempt((n) => n + 1); void timerReady.reload(); }} onClose={() => setTimerHidden(true)} />)}
      </section>
      <section className="eng-card eng-card--wide" aria-labelledby="eng-set-platforms">
        <h2 id="eng-set-platforms" className="eng-card__title">{text('المنصات', 'Platforms')}</h2>
        <p className="eng-line">{text('ما يعمل في كل منصة. يفعّله فريق وصل لشركتك بعد موافقة المنصة.', 'What works on each platform. The Wassel team switches it on for your company once the platform approves.')}</p>
        <div className="eng-table-frame" tabIndex={0} role="region" aria-label={text('ما يعمل في كل منصة', 'What works on each platform')}>
          <table className="app-table eng-platforms">
            <caption className="standard-visually-hidden">{text('ما يعمل في كل منصة', 'What works on each platform')}</caption>
            <thead><tr><th scope="col">{text('المنصة', 'Platform')}</th>{ACTIONS.map((a) => <th key={a} scope="col">{text(...actionName[a])}</th>)}</tr></thead>
            <tbody>{ENGAGEMENT_PLATFORMS.map((p) => (
              <tr key={p}><th scope="row">{platformWord(p, language)}</th>{ACTIONS.map((a) => <td key={a}>{state(p, a)}</td>)}</tr>))}</tbody>
          </table>
        </div>
        {timerSwitch && Boolean(syncStatus.error) && !syncHidden && (
          <FailureBanner message={text(`تعذّر تحميل نتيجة آخر قراءة للمنصات. ${reasonText(syncStatus.error, language)}`, `The last platform read could not be loaded. ${reasonText(syncStatus.error, language)}`)}
            attempt={syncAttempt} onRetry={() => { setSyncAttempt((n) => n + 1); void syncStatus.reload(); }} onClose={() => setSyncHidden(true)} />)}
        {unmatched.map(([p, r]) => (
          <p key={p} className="eng-line">{text(
            `${platformWord(p, 'ar')}: لم تُقرأ في آخر قراءة تعليقات ${counted(r.no_account ?? 0, ['منشور واحد', 'منشورين', 'منشورات', 'منشورًا'], ['', ''], 'ar')} لأنها نُشرت من حساب غير مربوط. ${canConnect ? 'اربط الحساب الذي نُشرت منه من «حسابات النشر».' : 'اطلب ربط الحساب ممن يدير حسابات النشر.'}`,
            `${platformWord(p, 'en')}: ${r.no_account} ${r.no_account === 1 ? 'post was' : 'posts were'} not matched to a connected account, so their comments were not read on the last read. ${canConnect ? 'Connect the account they were posted from in Publishing accounts.' : 'Ask whoever manages publishing accounts to connect it.'}`)}</p>))}
        {unread.map((p) => (
          <p key={`x-${p}`} className="eng-line">{text(`${platformWord(p, 'ar')}: تعذّرت قراءة تعليقاتها في آخر قراءة، وتُعاد المحاولة تلقائيًا.`,
            `${platformWord(p, 'en')}: its comments could not be read on the last read; it tries again by itself.`)}</p>))}
      </section>
    </div>
  );
}
