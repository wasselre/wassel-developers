/**
 * Settings → Workspaces → Sales → Bot call tasks (docs/bot-call-tasks.md).
 * A client who opens the project's location, registers interest or asks to
 * book a visit in the ManyChat bot — or whom a salesperson tags «طلب اتصال» —
 * gets a call task at once. Here a Sales manager switches it on per event,
 * sets how recent an answered call must be to skip a task, enters the ManyChat
 * tag ID used by salespeople, and sees every request and what it did.
 * Saves go through alk_bot_calls_save, which re-checks the permission.
 */
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, RefreshCw, Save, Trash2 } from 'lucide-react';
import { scopeRank } from '@/lib/access/types';
import {
  BOT_CALL_EVENTS, botCallsApi, eventHint, eventLabel, outcomeLabel, outcomeMadeTask,
  type BotCalls, type BotCallsApi, type BotCallSettings, type BotCallOutcome,
} from '@/lib/botCalls/client';
import { Button, Empty, Field, Panel, inputClass, useIsAr, type SectionProps } from './ui';

const when = (iso: string | null, isAr: boolean) => (iso ? new Date(iso).toLocaleString(isAr ? 'ar-SA' : 'en-GB', {
  timeZone: 'Asia/Riyadh', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');

function Toggle({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)}
    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition disabled:opacity-50 ${on ? 'bg-copper' : 'bg-sand'}`}>
    <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition ${on ? 'translate-x-[1.375rem] rtl:-translate-x-[1.375rem]' : 'translate-x-0.5 rtl:-translate-x-0.5'}`} />
  </button>;
}

export default function BotCallsSection({ config, api = botCallsApi }: SectionProps & { api?: BotCallsApi }) {
  const isAr = useIsAr();
  const canSettings = scopeRank(config.my_permissions['workspace.settings.manage']) > 0;
  const [data, setData] = useState<BotCalls | null>(null);
  const [draft, setDraft] = useState<BotCallSettings | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [newPhone, setNewPhone] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const t = (en: string, ar: string) => (isAr ? ar : en);

  const load = useCallback(async () => {
    setError('');
    try { const d = await api.load(config.workspace.id); setData(d); setDraft(d.settings); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, [api, config.workspace.id]);
  useEffect(() => { void load(); }, [load]);

  const save = async () => {
    if (!draft) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const d = await api.save(config.workspace.id, { ...draft, call_request_tag_id: draft.call_request_tag_id?.trim() || null });
      setData(d); setDraft(d.settings); setNotice(t('Saved.', 'تم الحفظ.'));
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };

  const testNumber = async (action: 'add' | 'remove', phone: string, label?: string) => {
    setBusy(true); setError(''); setNotice('');
    try {
      const d = await api.testNumber(config.workspace.id, action, phone, label);
      setData(d); setDraft(d.settings);
      if (action === 'add') { setNewPhone(''); setNewLabel(''); }
      setNotice(action === 'add' ? t(`Added. ${d.cancelled} open task(s) cancelled.`, `أُضيف. أُلغيت ${d.cancelled} مهمة مفتوحة.`) : t('Removed.', 'أُزيل.'));
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      setError(/invalid_phone/.test(m) ? t('Enter a valid phone number.', 'اكتب رقم جوال صحيحاً.') : m);
    } finally { setBusy(false); }
  };

  if (!data || !draft) return <div className="text-sm text-charcoal/50">
    {error ? <><p role="alert" className="text-red-700 mb-2">{error}</p><Button tone="secondary" onClick={() => void load()}><RefreshCw size={15} />{t('Retry', 'إعادة المحاولة')}</Button></>
      : t('Loading…', 'جارٍ التحميل…')}
  </div>;

  const dirty = JSON.stringify(draft) !== JSON.stringify(data.settings);
  const counts = data.last_7_days;
  const made = (counts.task_created ?? 0) + (counts.task_updated ?? 0);
  const skipped = (['recently_called', 'has_appointment'] as BotCallOutcome[]).reduce((n, o) => n + (counts[o] ?? 0), 0);

  return <div>
    {error && <p role="alert" className="text-sm bg-red-50 border border-red-200 text-red-700 rounded-xl px-4 py-3 mb-4">{error}</p>}
    {notice && !error && <p role="status" className="text-sm text-copper mb-4">{notice}</p>}
    <Panel title={t('Call tasks from the WhatsApp bot', 'مهام الاتصال من بوت واتساب')}
      hint={t('When a client shows clear intent in the ManyChat bot, the person on new-lead calls gets a call task at once (owner first), due by the “new leads first call” rule. Tapping «بيانات المشروع» alone creates nothing; «التحدث مع المبيعات» keeps its WhatsApp reply task. One call task per client: an open one is brought forward and shows the strongest reason.',
        'عندما يُظهر العميل نية واضحة في بوت ManyChat، تُنشأ فوراً مهمة اتصال للمسؤول عن اتصال العملاء الجدد (صاحب العميل أولاً)، بمهلة قاعدة «الاتصال بالعملاء الجدد». الضغط على «بيانات المشروع» وحده لا ينشئ شيئاً، و«التحدث مع المبيعات» تبقى مهمة رد واتساب. مهمة اتصال واحدة لكل عميل: المفتوحة تُقدَّم ويظهر عليها السبب الأقوى.')}
      actions={canSettings ? <Button onClick={() => void save()} disabled={busy || !dirty}><Save size={15} />{t('Save', 'حفظ')}</Button> : undefined}>
      <div className="flex items-center justify-between gap-3 rounded-xl border border-sand/60 bg-cream/40 px-4 py-3 mb-3">
        <div><p className="font-bold text-sm text-chocolate">{t('Create call tasks from the bot', 'إنشاء مهام الاتصال من البوت')}</p>
          <p className="text-xs text-charcoal/55">{draft.enabled ? t('On.', 'مفعّل.') : t('Off: requests are only recorded below.', 'مطفأ: الطلبات تُسجَّل أدناه فقط.')}</p></div>
        <Toggle on={draft.enabled} disabled={!canSettings} label={t('Create call tasks from the bot', 'إنشاء مهام الاتصال من البوت')} onChange={(v) => setDraft({ ...draft, enabled: v })} />
      </div>
      {!data.capture_on && <p className="text-xs rounded-xl bg-amber-50 border border-amber-200 text-amber-800 px-3 py-2 mb-3">
        {t('Level Zero capture is off, so no task is created even when this is on.', 'التقاط المستوى صفر مطفأ، فلا تُنشأ مهام حتى لو كان هذا مفعّلاً.')}</p>}
      <ul className="divide-y divide-sand/30 mb-4">
        {BOT_CALL_EVENTS.map((e) => <li key={e} className="flex items-center justify-between gap-3 py-2.5">
          <div className="min-w-0"><p className="text-sm font-semibold text-charcoal/85">{eventLabel(e, isAr)}</p><p className="text-xs text-charcoal/50">{eventHint(e, isAr)}</p></div>
          <Toggle on={draft.events[e]} disabled={!canSettings} label={eventLabel(e, isAr)} onChange={(v) => setDraft({ ...draft, events: { ...draft.events, [e]: v } })} />
        </li>)}
      </ul>
      <div className="grid sm:grid-cols-2 gap-4">
        <Field label={t('No new task if a call was answered in the last … hours (0 = always create)', 'لا مهمة جديدة إذا رُدّ على مكالمة معه خلال آخر … ساعة (0 = دائماً)')}>
          <input type="number" min={0} max={168} className={inputClass} value={draft.handled_hours} disabled={!canSettings}
            onChange={(ev) => setDraft({ ...draft, handled_hours: Math.max(0, Math.min(168, Number(ev.target.value) || 0)) })} />
        </Field>
        <Field label={t('ManyChat tag ID of «طلب اتصال» (salespeople add it in Live Chat)', 'رقم وسم «طلب اتصال» في ManyChat (يضيفه الموظف في المحادثة)')}>
          <input inputMode="numeric" dir="ltr" className={inputClass} value={draft.call_request_tag_id ?? ''} disabled={!canSettings} placeholder="e.g. 98765432"
            onChange={(ev) => setDraft({ ...draft, call_request_tag_id: ev.target.value.replace(/[^0-9]/g, '') || null })} />
        </Field>
      </div>
      <p className="text-xs text-charcoal/50 mt-3">{t('A client with an upcoming appointment gets no new task either. A salesperson’s «طلب اتصال» always creates one.',
        'العميل الذي لديه موعد قادم لا تُنشأ له مهمة أيضاً. «طلب اتصال» من الموظف ينشئ مهمة دائماً.')}</p>
    </Panel>

    <Panel title={t('Test numbers — never get tasks', 'أرقام الاختبار — لا تُنشأ لها مهام')}
      hint={t('Staff who test the bot or the phones from their own numbers. A task for a client on one of these numbers (from the bot, calls, WhatsApp or by hand) is born cancelled and never notifies anyone. Adding a number cancels its open tasks.',
        'أرقام الموظفين الذين يجربون البوت أو الاتصال من أرقامهم. أي مهمة لعميل على أحد هذه الأرقام (من البوت أو المكالمات أو واتساب أو يدوياً) تُنشأ ملغاة ولا يُنبَّه بها أحد. إضافة رقم تلغي مهامه المفتوحة.')}>
      {!data.test_numbers.length ? <Empty>{t('No test numbers.', 'لا أرقام اختبار.')}</Empty> : (
        <ul className="divide-y divide-sand/30 mb-3">{data.test_numbers.map((x) => <li key={x.phone} className="flex items-center justify-between gap-3 py-2 text-sm">
          <span><b className="tabular-nums" dir="ltr">{x.phone.replace(/^966/, '0')}</b>{x.label && <span className="text-charcoal/55"> · {x.label}</span>}</span>
          {canSettings && <Button tone="danger" disabled={busy} label={t('Remove', 'إزالة')} onClick={() => void testNumber('remove', x.phone)}><Trash2 size={15} /></Button>}
        </li>)}</ul>
      )}
      {canSettings && <div className="flex flex-wrap items-end gap-2">
        <Field label={t('Phone', 'رقم الجوال')}><input dir="ltr" inputMode="tel" className={`${inputClass} w-44`} value={newPhone} placeholder="05XXXXXXXX" onChange={(ev) => setNewPhone(ev.target.value)} /></Field>
        <Field label={t('Who (optional)', 'لمن (اختياري)')}><input className={`${inputClass} w-56`} value={newLabel} onChange={(ev) => setNewLabel(ev.target.value)} /></Field>
        <Button disabled={busy || !newPhone.trim()} onClick={() => void testNumber('add', newPhone, newLabel)}><Plus size={15} />{t('Add', 'إضافة')}</Button>
      </div>}
    </Panel>

    <Panel title={t('Requests', 'الطلبات')}
      hint={t('Each request from ManyChat (seconds) and from the sync (backup, minutes later); the same event within 30 minutes counts once. Last 100.',
        'كل طلب من ManyChat (خلال ثوانٍ) ومن المزامنة (احتياط، بعد دقائق)؛ نفس الحدث خلال 30 دقيقة يُحسب مرة واحدة. آخر 100.')}
      actions={<Button tone="secondary" onClick={() => void load()}><RefreshCw size={15} />{t('Refresh', 'تحديث')}</Button>}>
      <div className="flex flex-wrap gap-2 mb-3 text-xs">
        <span className="rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 px-3 py-1">{t('Last 7 days — call tasks', 'آخر 7 أيام — مهام اتصال')}: <b>{made}</b></span>
        <span className="rounded-full bg-cream border border-sand px-3 py-1">{t('Already handled', 'تم التعامل معه')}: <b>{skipped}</b></span>
        {(counts.disabled ?? 0) > 0 && <span className="rounded-full bg-cream border border-sand px-3 py-1">{t('While off', 'أثناء الإيقاف')}: <b>{counts.disabled}</b></span>}
        {(counts.error ?? 0) + (counts.no_client ?? 0) > 0 && <span className="rounded-full bg-red-50 border border-red-200 text-red-700 px-3 py-1">{t('Problems', 'مشاكل')}: <b>{(counts.error ?? 0) + (counts.no_client ?? 0)}</b></span>}
      </div>
      {!data.recent.length ? <Empty>{t('No request yet.', 'لا طلبات بعد.')}</Empty> : (
        <div className="overflow-x-auto"><table className="w-full text-sm">
          <thead><tr className="text-xs text-charcoal/50 border-b border-sand/50">
            {[t('When', 'الوقت'), t('Client', 'العميل'), t('What', 'ماذا'), t('From', 'المصدر'), t('Result', 'النتيجة'), t('Task', 'المهمة')].map((h) => <th key={h} className="py-2 pe-3 text-start font-semibold">{h}</th>)}
          </tr></thead>
          <tbody className="divide-y divide-sand/30">{data.recent.map((r) => <tr key={r.id}>
            <td className="py-2 pe-3 text-xs text-charcoal/60 whitespace-nowrap">{when(r.event_at, isAr)}</td>
            <td className="py-2 pe-3">{r.client_id ? <Link className="text-copper hover:underline" to={`/model/clients/${r.client_id}`}>{r.client_name ?? r.contact_id}</Link> : <span dir="ltr">{r.client_name ?? r.contact_id}</span>}
              {r.broadcast_label && <span className="block text-[11px] text-charcoal/50">{t('Broadcast', 'بث')} {r.broadcast_label}</span>}</td>
            <td className="py-2 pe-3">{eventLabel(r.event, isAr)}{r.project_name && <span className="block text-[11px] text-charcoal/50">{r.project_name}</span>}</td>
            <td className="py-2 pe-3 text-xs text-charcoal/60">{r.source === 'manychat_request' ? 'ManyChat' : t('Sync', 'المزامنة')}</td>
            <td className={`py-2 pe-3 text-xs ${outcomeMadeTask(r.outcome) ? 'text-emerald-700 font-semibold' : r.outcome === 'error' || r.outcome === 'no_client' ? 'text-red-700' : 'text-charcoal/60'}`}>
              {outcomeLabel(r.outcome, isAr)}{r.detail && <span className="block text-[11px] text-charcoal/45">{r.detail}</span>}</td>
            <td className="py-2 pe-3 text-xs">{r.task_id ? <Link className="text-copper hover:underline" to={`/model/followups/${r.task_id}`}>
              {r.task_status === 'completed' ? t('Done', 'تمت') : r.task_status === 'cancelled' ? t('Cancelled', 'ملغاة') : t('Open', 'مفتوحة')}</Link> : '—'}
              {r.task_rep && <span className="block text-[11px] text-charcoal/50">{r.task_rep}</span>}</td>
          </tr>)}</tbody>
        </table></div>
      )}
    </Panel>
  </div>;
}
