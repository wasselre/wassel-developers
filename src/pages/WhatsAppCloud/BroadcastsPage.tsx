// Sales → Broadcasts: one approved template to many customers on an official line, chosen by
// tags and recent contact. The audience is the conversations the sender can open, minus
// anyone who asked to stop; Meta's receipts fill in each recipient's status
// (docs/whatsapp/official-platform.md, step 5).
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Ban, FolderOpen, Megaphone, Plus, Save, Send, Users } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useHas } from '@/lib/access/useAccess';
import { cloudCapability } from '@/lib/whatsappCloud/client';
import {
  audienceCount, broadcastResults, cancelBroadcast, loadBroadcasts, loadOfficialLines, loadTags, loadTemplates, saveBroadcast, scheduleBroadcast, templateBody,
  type CloudBroadcast, type CloudTag, type CloudTemplate, type OfficialLine,
} from '@/lib/whatsappCloud/data';
import { Button, Empty, Field, Panel, inputClass } from '@/pages/Settings/Workspaces/ui';
import { count } from './format';

const STATUS: Record<CloudBroadcast['status'], [string, string]> = {
  draft: ['Draft', 'مسودة'], scheduled: ['Scheduled', 'مجدولة'], sending: ['Sending', 'قيد الإرسال'], done: ['Sent', 'أُرسلت'], cancelled: ['Cancelled', 'أُلغيت'],
};
const RESULT: Record<string, [string, string]> = {
  pending: ['waiting', 'بالانتظار'], sending: ['sending', 'قيد الإرسال'], sent: ['sent', 'أُرسلت'], delivered: ['delivered', 'وصلت'],
  read: ['read', 'قُرئت'], failed: ['failed', 'تعثرت'], skipped: ['skipped', 'تُخطيت'],
};

type Draft = Partial<CloudBroadcast> & { name: string; session_name: string; template_name: string; template_language: string; params: string[]; audience: CloudBroadcast['audience'] };

export default function BroadcastsPage() {
  const ar = useAppStore((s) => s.language === 'ar');
  const t = (enText: string, arText: string) => (ar ? arText : enText);
  const canSend = useHas('sales', 'broadcasts.send');
  const live = cloudCapability().broadcastsEnabled;
  const [broadcasts, setBroadcasts] = useState<CloudBroadcast[]>([]);
  const [tags, setTags] = useState<CloudTag[]>([]);
  const [templates, setTemplates] = useState<CloudTemplate[]>([]);
  const [lines, setLines] = useState<OfficialLine[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [reach, setReach] = useState<number | null>(null);
  const [when, setWhen] = useState('');
  const [results, setResults] = useState<Record<string, Record<string, number>>>({});
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(() => loadBroadcasts().then(setBroadcasts).catch((err: unknown) => setMessage({ ok: false, text: err instanceof Error ? err.message : String(err) })), []);
  useEffect(() => {
    void reload();
    void loadTags().then(setTags).catch((err: unknown) => console.error('[broadcasts] tags:', err));
    void loadTemplates().then(setTemplates).catch((err: unknown) => console.error('[broadcasts] templates:', err));
    void loadOfficialLines().then(setLines).catch((err: unknown) => console.error('[broadcasts] lines:', err));
  }, [reload]);

  const lineWaba = lines.find((l) => l.session_name === draft?.session_name)?.waba_id;
  const usable = useMemo(() => templates.filter((tpl) => tpl.status === 'APPROVED' && tpl.waba_id === lineWaba), [templates, lineWaba]);
  const chosen = usable.find((tpl) => tpl.name === draft?.template_name && tpl.language === draft?.template_language);
  const paramCount = chosen ? templateBody(chosen).params : 0;

  // The audience's size, as this person can see it, while the draft changes.
  useEffect(() => {
    if (!draft) return;
    const a = draft.audience;
    if (a.include_tags.length === 0 && a.wrote_within_days === null) { setReach(null); return; }
    let alive = true;
    const timer = window.setTimeout(() => {
      void audienceCount(a).then((r) => alive && setReach(r.count)).catch((err: unknown) => console.error('[broadcasts] audience:', err));
    }, 400);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [draft?.audience]);

  const run = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true); setMessage(null);
    try { await work(); setMessage({ ok: true, text: done }); await reload(); }
    catch (err) { setMessage({ ok: false, text: err instanceof Error ? err.message : String(err) }); }
    finally { setBusy(false); }
  };
  const saveAndSchedule = (schedule: boolean) => {
    if (!draft) return;
    void run(async () => {
      const saved = await saveBroadcast({ ...draft, params: draft.params.slice(0, paramCount) });
      if (schedule) await scheduleBroadcast(saved.id, when ? new Date(when).toISOString() : null, saved.version);
      setDraft(null);
    }, schedule ? t('Scheduled. Messages go out from the time set.', 'جُدولت. تبدأ الرسائل من الموعد المحدد.') : t('Draft saved.', 'حُفظت المسودة.'));
  };
  // A new broadcast, or a saved draft reopened to finish and schedule.
  const edit = (next: Draft) => { setReach(null); setWhen(''); setMessage(null); setDraft(next); };
  const toggleTag = (list: 'include_tags' | 'exclude_tags', id: string) => draft && setDraft({
    ...draft, audience: { ...draft.audience, [list]: draft.audience[list].includes(id) ? draft.audience[list].filter((x) => x !== id) : [...draft.audience[list], id] },
  });

  return (
    <section className="max-w-6xl" dir={ar ? 'rtl' : 'ltr'} aria-label="WhatsApp broadcasts">
      <Panel
        title={t('Broadcasts', 'الرسائل الجماعية')}
        hint={t('Each customer gets the approved template on its own; a reply opens their conversation. Customers who wrote a stop word are never included.',
          'يصل القالب المعتمد لكل عميل وحده، ورده يفتح محادثته. من كتب كلمة الإيقاف لا يُضاف أبداً.')}
        actions={canSend ? <Button disabled={lines.length === 0} onClick={() => edit({ name: '', session_name: lines[0]?.session_name ?? '', template_name: '', template_language: 'ar', params: [], audience: { include_tags: [], exclude_tags: [], wrote_within_days: null } })}><Plus size={15} />{t('New broadcast', 'رسالة جماعية جديدة')}</Button> : undefined}
      >
        {!live && <p role="status" className="mb-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{t('Broadcasts are switched off in this deployment: they can be prepared and scheduled, and go out once switched on.', 'الرسائل الجماعية متوقفة في هذا النشر: يمكن تجهيزها وجدولتها، وتُرسل بعد التفعيل.')}</p>}
        {message && <p role={message.ok ? 'status' : 'alert'} className={`mb-3 rounded-xl p-3 text-sm ${message.ok ? 'bg-green-50 text-green-800' : 'bg-red-50 text-red-800'}`}>{message.text}</p>}

        {draft && (
          <div className="mb-5 space-y-3 rounded-2xl border border-sand/70 p-4">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <Field label={t('Name', 'الاسم')}><input className={inputClass} maxLength={120} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></Field>
              <Field label={t('Official line', 'الخط الرسمي')}>
                <select className={inputClass} value={draft.session_name} onChange={(e) => setDraft({ ...draft, session_name: e.target.value, template_name: '' })}>
                  {lines.map((l) => <option key={l.session_name} value={l.session_name}>{l.verified_name ?? l.session_name}</option>)}
                </select>
              </Field>
              <Field label={t('Approved template', 'القالب المعتمد')}>
                <select className={inputClass} value={chosen ? `${chosen.name}|${chosen.language}` : ''} onChange={(e) => {
                  const [name, language] = e.target.value.split('|');
                  setDraft({ ...draft, template_name: name ?? '', template_language: language ?? 'ar', params: [] });
                }}>
                  <option value="">—</option>
                  {usable.map((tpl) => <option key={tpl.template_id} value={`${tpl.name}|${tpl.language}`}>{`${tpl.name} (${tpl.language})`}</option>)}
                </select>
              </Field>
            </div>
            {chosen && <p className="whitespace-pre-wrap rounded-xl bg-green-50 p-3 text-sm" dir="auto">{templateBody(chosen).text}</p>}
            {paramCount > 0 && (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                {Array.from({ length: paramCount }, (_, i) => (
                  <Field key={i} label={t(`Value {{${i + 1}}}: write {{name|customer}} to put in each customer's name`, `القيمة {{${i + 1}}}: اكتب {{name|عميلنا}} ليظهر اسم كل عميل`)}>
                    <input className={inputClass} value={draft.params[i] ?? ''} onChange={(e) => { const params = [...draft.params]; params[i] = e.target.value; setDraft({ ...draft, params }); }} />
                  </Field>
                ))}
              </div>
            )}
            <TagRow label={t('Who receives it: conversations with any of these tags', 'من يستلمها: المحادثات التي لديها أي من هذه الوسوم')}>
              <div className="flex flex-wrap gap-1.5">
                {tags.map((tag) => (
                  <button key={tag.id} type="button" onClick={() => toggleTag('include_tags', tag.id)}
                    className={`rounded-full border px-2.5 py-1 text-xs ${draft.audience.include_tags.includes(tag.id) ? 'text-white' : 'bg-white'}`}
                    style={draft.audience.include_tags.includes(tag.id) ? { background: tag.color, borderColor: tag.color } : { borderColor: tag.color }}>
                    {ar ? tag.label_ar : tag.label_en}
                  </button>
                ))}
              </div>
            </TagRow>
            <TagRow label={t('Leave out conversations with these tags', 'استبعاد المحادثات التي لديها هذه الوسوم')}>
              <div className="flex flex-wrap gap-1.5">
                {tags.map((tag) => (
                  <button key={tag.id} type="button" onClick={() => toggleTag('exclude_tags', tag.id)}
                    className={`rounded-full border px-2.5 py-1 text-xs ${draft.audience.exclude_tags.includes(tag.id) ? 'bg-charcoal text-white' : 'bg-white'}`}>
                    {ar ? tag.label_ar : tag.label_en}
                  </button>
                ))}
              </div>
            </TagRow>
            <Field label={t('Only customers who wrote within (days, optional)', 'فقط من كتب خلال (أيام، اختياري)')}>
              <input type="number" min={1} max={365} className={`${inputClass} max-w-32`} value={draft.audience.wrote_within_days ?? ''}
                onChange={(e) => setDraft({ ...draft, audience: { ...draft.audience, wrote_within_days: e.target.value ? Math.max(1, Math.round(Number(e.target.value))) : null } })} />
            </Field>
            <p className="flex items-center gap-1.5 text-sm"><Users size={15} />{reach === null ? t('Choose a tag or a number of days.', 'اختر وسماً أو عدد أيام.') : t(`Customers: ${count(reach, false)}`, `العملاء: ${count(reach, true)}`)}</p>
            <div className="flex flex-wrap items-end gap-2">
              <Field label={t('Send at (empty means now)', 'وقت الإرسال (فارغ = الآن)')}><input type="datetime-local" className={inputClass} value={when} onChange={(e) => setWhen(e.target.value)} /></Field>
              <Button tone="secondary" disabled={busy || !draft.name.trim() || !chosen} onClick={() => saveAndSchedule(false)}><Save size={15} />{t('Save draft', 'حفظ المسودة')}</Button>
              <Button disabled={busy || !draft.name.trim() || !chosen || !reach || draft.params.slice(0, paramCount).filter((p) => p?.trim()).length < paramCount} onClick={() => {
                if (window.confirm(t(`Send "${chosen?.name}" to ${count(reach ?? 0, false)} customers?`, `إرسال «${chosen?.name}» إلى ${count(reach ?? 0, true)} من العملاء؟`))) saveAndSchedule(true);
              }}><Send size={15} />{t('Schedule', 'جدولة')}</Button>
              <Button tone="secondary" onClick={() => setDraft(null)}>{t('Cancel', 'إلغاء')}</Button>
            </div>
          </div>
        )}

        {broadcasts.length === 0 ? <Empty>{t('No broadcasts yet.', 'لا توجد رسائل جماعية بعد.')}</Empty> : (
          <ul className="divide-y divide-sand/60">
            {broadcasts.map((b) => (
              <li key={b.id} className="py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Megaphone size={16} className="text-charcoal/50" />
                  <span className="font-semibold">{b.name}</span>
                  <span dir="ltr" className="text-xs text-charcoal/60">{b.template_name}</span>
                  <span className="rounded-full bg-stone-100 px-2 py-0.5 text-xs">{ar ? STATUS[b.status][1] : STATUS[b.status][0]}</span>
                  {b.total > 0 && <span className="text-xs text-charcoal/70">{t(`Customers: ${count(b.total, false)}`, `العملاء: ${count(b.total, true)}`)}</span>}
                  {b.scheduled_at && <span className="text-xs text-charcoal/60">{new Date(b.scheduled_at).toLocaleString(ar ? 'ar-SA' : 'en-GB', { timeZone: 'Asia/Riyadh' })}</span>}
                  <span className="ms-auto flex gap-2">
                    {b.status !== 'draft' && <Button tone="secondary" onClick={() => void broadcastResults(b.id).then((r) => setResults((all) => ({ ...all, [b.id]: r }))).catch((err: unknown) => setMessage({ ok: false, text: err instanceof Error ? err.message : String(err) }))}>{t('Results', 'النتائج')}</Button>}
                    {canSend && b.status === 'draft' && <Button tone="secondary" disabled={busy} onClick={() => edit({ ...b })}><FolderOpen size={15} />{t('Open', 'فتح')}</Button>}
                    {canSend && b.status === 'draft' && (
                      <Button tone="danger" disabled={busy} onClick={() => { if (window.confirm(t('Cancel this draft?', 'إلغاء هذه المسودة؟'))) void run(() => cancelBroadcast(b.id), t('Draft cancelled.', 'أُلغيت المسودة.')); }}><Ban size={15} />{t('Cancel', 'إلغاء')}</Button>
                    )}
                    {canSend && ['scheduled', 'sending'].includes(b.status) && (
                      <Button tone="danger" disabled={busy} onClick={() => { if (window.confirm(t('Stop this broadcast? What was sent stays sent.', 'إيقاف هذه الرسالة الجماعية؟ ما أُرسل يبقى مرسلاً.'))) void run(() => cancelBroadcast(b.id), t('Stopped.', 'أُوقفت.')); }}><Ban size={15} />{t('Stop', 'إيقاف')}</Button>
                    )}
                  </span>
                </div>
                {results[b.id] && (
                  <p className="mt-1 text-xs text-charcoal/70">
                    {Object.entries(results[b.id] ?? {}).map(([status, n]) => `${count(n, ar)} ${ar ? RESULT[status]?.[1] ?? status : RESULT[status]?.[0] ?? status}`).join(' · ')}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </section>
  );
}

/** A caption over a row of tag buttons. Field's <label> would pass a click on the caption to the first tag. */
function TagRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="grid gap-1.5 text-xs font-semibold text-charcoal/70">
      <span aria-hidden="true">{label}</span>
      {children}
    </div>
  );
}
