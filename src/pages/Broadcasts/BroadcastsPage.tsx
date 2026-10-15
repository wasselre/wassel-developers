/**
 * Sales → Broadcasts (docs/manychat-broadcasts.md). A Sales manager picks the
 * audience with the Sales client filters; the app freezes the recipients and
 * adds one tag per broadcast in ManyChat. The team sends the broadcast in
 * ManyChat to that tag, and this page shows what each recipient did.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { Check, Copy, Loader2, Megaphone, Plus, Tag, Trash2, TriangleAlert, UserPlus, Users } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import AudienceFilters, { useSalesAudience, type AudienceFiltersProps, type AudienceState } from './AudienceFilters';
import BroadcastReport from './BroadcastReport';
import type { SalesClientFilters } from '@/pages/Sales/lib/salesClientFilters';
import { applyTagRules, clientTags, EMPTY_TAG_RULES, tagRulesActive, type TagRules } from '@/lib/broadcasts/tagRules';
import {
  broadcastError, broadcastsApi, missingReason, previewTagName, type MissingClient,
  type Broadcast, type BroadcastProgress, type BroadcastsApi,
} from '@/lib/broadcasts/client';

const pct = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 100) : 0);
const num = (n: number, isAr: boolean) => n.toLocaleString(isAr ? 'ar-SA' : 'en-US');
/** A share in the reader's digits and percent sign (٣٢٪ / 32%); "<1%" when small but not zero. */
const share = (n: number, of: number, isAr: boolean) => {
  const p = pct(n, of);
  if (p === 0 && n > 0) return isAr ? 'أقل من ١٪' : '<1%';
  return isAr ? `${num(p, isAr)}٪` : `${p}%`;
};
/** A count with its share on its own smaller line, so the two never read as one number. */
function Count({ n, of, isAr, big = false }: { n: number; of?: number; isAr: boolean; big?: boolean }) {
  return <span className="inline-flex flex-col items-start leading-tight">
    <span className={`tabular-nums ${big ? 'text-xl font-bold text-chocolate' : 'font-semibold'}`}>{num(n, isAr)}</span>
    {of != null && of > 0 && n > 0 && <span className="text-[11px] font-medium text-charcoal/50 tabular-nums">{share(n, of, isAr)}</span>}
  </span>;
}

function CopyTag({ tag, isAr }: { tag: string; isAr: boolean }) {
  const [done, setDone] = useState(false);
  return <span className="inline-flex items-center gap-1.5 rounded-lg bg-cream border border-sand px-2 py-1 text-xs font-mono" dir="ltr">
    <Tag size={12} className="text-copper" />{tag}
    <button type="button" className="text-copper" aria-label={isAr ? 'نسخ الوسم' : 'Copy tag'}
      onClick={() => { void navigator.clipboard?.writeText(tag); setDone(true); setTimeout(() => setDone(false), 1500); }}>
      {done ? <Check size={12} /> : <Copy size={12} />}</button>
  </span>;
}

function StatusChip({ b, isAr }: { b: Broadcast; isAr: boolean }) {
  const p = b.progress;
  const [label, cls] = b.status === 'tagged' ? [isAr ? 'الوسم مضاف' : 'Tagged', 'bg-emerald-100 text-emerald-800']
    : b.status === 'tagging' ? [isAr ? `جارٍ إضافة الوسم ${p.tagged}/${p.total}` : `Tagging ${p.tagged}/${p.total}`, 'bg-amber-100 text-amber-800']
      : [isAr ? 'جاهز — لم يُضف الوسم' : 'Ready — not tagged yet', 'bg-sand/40 text-charcoal/70'];
  return <span className={`text-[11px] font-bold rounded-full px-2 py-0.5 ${cls}`}>{label}</span>;
}

/** Adds the tag in ManyChat, one server run after another, until nothing remains. */
function useTagging(api: BroadcastsApi, onDone: () => void) {
  const [running, setRunning] = useState<string | null>(null);
  const [progress, setProgress] = useState<BroadcastProgress | null>(null);
  const [error, setError] = useState('');
  const stopped = useRef(false);
  useEffect(() => () => { stopped.current = true; }, []);
  const run = useCallback(async (id: string, isAr: boolean) => {
    setRunning(id); setError(''); stopped.current = false;
    try {
      for (let i = 0; i < 400 && !stopped.current; i++) {
        const p = await api.tag(id);
        setProgress(p);
        if (p.remaining === 0) break;
        if (p.last_error) { setError(p.last_error); break; }
      }
    } catch (e) { setError(broadcastError(e, isAr)); }
    finally { setRunning(null); onDone(); }
  }, [api, onDone]);
  return { running, progress, error, run };
}

function Composer({ api, isAr, onCreated, onCancel, Filters }: { api: BroadcastsApi; isAr: boolean; onCreated: (b: Broadcast) => void; onCancel: () => void; Filters: ComponentType<AudienceFiltersProps> }) {
  const models = useAppStore((s) => s.models);
  const records = useAppStore((s) => s.records);
  const projects = useMemo(() => {
    const m = models.find((x) => x.name === 'all_projects');
    return (m ? records[m.id] ?? [] : []).map((r) => ({ id: r.id, name: String((r.data as Record<string, unknown>).project_name ?? '') }))
      .filter((p) => p.name).sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  }, [models, records]);
  const [label, setLabel] = useState('');
  const [projectId, setProjectId] = useState('');
  const [note, setNote] = useState('');
  const [groupSize, setGroupSize] = useState('');
  const [maxText, setMaxText] = useState('');
  const [rules, setRules] = useState<TagRules>(EMPTY_TAG_RULES);
  const [audience, setAudience] = useState<AudienceState | null>(null);
  const [id] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const onAudience = useCallback((s: AudienceState) => setAudience(s), []);
  const t = (en: string, ar: string) => (isAr ? ar : en);
  // The clients' own tags (Sales → Clients), for the tag rules.
  const tagsById = useMemo(() => {
    const m = models.find((x) => x.name === 'clients');
    return new Map((m ? records[m.id] ?? [] : []).map((r) => [r.id, clientTags(r)]));
  }, [models, records]);
  const tagOptions = useMemo(() => {
    const counts = new Map<string, number>();
    tagsById.forEach((tags) => tags.forEach((tag) => counts.set(tag, (counts.get(tag) ?? 0) + 1)));
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [tagsById]);
  const rulesOn = tagRulesActive(rules);
  const baseIds = useMemo(() => (audience?.active ? audience.clientIds : rulesOn ? audience?.allIds ?? [] : []), [audience, rulesOn]);
  const clientIds = useMemo(() => applyTagRules(baseIds, tagsById, rules), [baseIds, tagsById, rules]);
  const count = clientIds.length;
  const toInt = (v: string) => (/^\d+$/.test(v.trim()) ? Number(v.trim()) : 0);
  const size = toInt(groupSize), max = toInt(maxText);
  const planned = max > 0 ? Math.min(count, max) : count;
  const groups = size > 0 && planned > size ? Math.ceil(planned / size) : 0;
  const canCreate = !busy && label.trim().length > 0 && count > 0 && (groupSize.trim() === '' || (size >= 1 && size <= 20000))
    && (maxText.trim() === '' || (max >= 1 && max <= 20000));
  const setRule = (tag: string, kind: 'has' | 'not' | null) => setRules((r) => ({ ...r,
    has: kind === 'has' ? [...r.has.filter((x) => x !== tag), tag] : r.has.filter((x) => x !== tag),
    not: kind === 'not' ? [...r.not.filter((x) => x !== tag), tag] : r.not.filter((x) => x !== tag) }));

  const create = async () => {
    setBusy(true); setError('');
    try {
      const filter = { ...(audience!.filter as object), ...(rulesOn ? { tagRules: rules } : {}) };
      const created = await api.create({ id, label, projectId: projectId || null, note, clientIds, filter, skipRecentDays: 0, maxRecipients: max || null });
      // Clients no ManyChat WhatsApp contact reaches are kept, so their contacts can be created later
      // (not with a cap: the cap already chose who gets this broadcast).
      if (created.unreachable_count > 0 && !max) await api.recordMissing(created.id, clientIds);
      // Groups: the prepared audience is split, each group with its own tag.
      if (size > 0 && created.recipient_count > size) await api.split(created.id, size);
      onCreated(created);
    } catch (e) { setError(broadcastError(e, isAr)); }
    finally { setBusy(false); }
  };

  return <section className="card p-5 space-y-4" aria-label={t('New broadcast', 'بث جديد')}>
    <div className="flex items-center justify-between gap-2">
      <h2 className="font-bold text-chocolate flex items-center gap-2"><Plus size={16} className="text-copper" />{t('New broadcast', 'بث جديد')}</h2>
      <button type="button" className="text-sm text-charcoal/60" onClick={onCancel}>{t('Cancel', 'إلغاء')}</button>
    </div>
    <div className="grid gap-3 md:grid-cols-3">
      <label className="grid gap-1.5 text-xs font-semibold text-charcoal/70">{t('Group name', 'اسم المجموعة')}
        <input className="form-input" maxLength={60} value={label} placeholder={t('e.g. Samma-OldCst', 'مثال: سما-عملاء-قدامى')} onChange={(e) => setLabel(e.target.value)} />
      </label>
      <label className="grid gap-1.5 text-xs font-semibold text-charcoal/70">{t('Project (optional)', 'المشروع (اختياري)')}
        <select className="form-input" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
          <option value="">{t('No project', 'بدون مشروع')}</option>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      <p className="text-xs text-charcoal/60 self-end pb-2">{t('A client never gets a second broadcast: anyone already in one (prepared or tagged) is left out automatically.',
        'لا يستلم أي عميل بثاً مرتين: من كان في بث سابق (مجهَّز أو أُضيف وسمه) يُستبعد تلقائياً.')}</p>
    </div>
    <div className="grid gap-3 md:grid-cols-3 items-end">
      <label className="grid gap-1.5 text-xs font-semibold text-charcoal/70">{t('Max recipients (optional)', 'الحد الأقصى للمستلمين (اختياري)')}
        <input className="form-input" inputMode="numeric" dir="ltr" value={maxText} placeholder={t('e.g. 800', 'مثال: 800')}
          onChange={(e) => setMaxText(e.target.value.replace(/[^\d٠-٩]/g, '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))))} />
      </label>
      <label className="grid gap-1.5 text-xs font-semibold text-charcoal/70">{t('Split into groups of (optional)', 'قسّم إلى مجموعات من (اختياري)')}
        <input className="form-input" inputMode="numeric" dir="ltr" value={groupSize} placeholder={t('e.g. 500', 'مثال: 500')}
          onChange={(e) => setGroupSize(e.target.value.replace(/[^\d٠-٩]/g, '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))))} />
      </label>
      <p className="text-xs text-charcoal/60 pb-2">{max > 0 && count > max ? t(`${num(max, isAr)} picked at random from ${num(count, isAr)}; the rest stay for the next broadcast. `, `يُختار ${num(max, isAr)} عشوائياً من ${num(count, isAr)}، والباقون لبث قادم. `) : ''}{groups
        ? t(`About ${num(groups, isAr)} groups of up to ${num(size, isAr)} people, each with its own tag (…-1, …-2). Send one group at a time.`,
            `حوالي ${num(groups, isAr)} مجموعات، كل مجموعة حتى ${num(size, isAr)} شخص ولها وسم خاص (…-1، …-2). أرسل كل مجموعة على حدة.`)
        : t('Leave empty to tag everyone with one tag.', 'اتركه فارغاً لإعطاء الجميع وسماً واحداً.')}</p>
    </div>
    <label className="grid gap-1.5 text-xs font-semibold text-charcoal/70">{t('Note (optional)', 'ملاحظة (اختياري)')}
      <input className="form-input" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('Which template and message', 'أي قالب ورسالة')} />
    </label>
    {label.trim() && <p className="text-xs text-charcoal/60 flex flex-wrap items-center gap-2">{t('ManyChat tag:', 'الوسم في ManyChat:')} <CopyTag tag={previewTagName(label) + (groups ? '-1' : '')} isAr={isAr} />{groups ? <span>{t(`… to -${groups}`, `… حتى -${groups}`)}</span> : null}</p>}

    <div className="rounded-xl border border-sand p-3 space-y-2">
      <p className="text-xs font-semibold text-charcoal/70 flex items-center gap-1.5"><Tag size={14} />{t('Client tags', 'وسوم العميل')}</p>
      <div className="grid gap-1.5">{tagOptions.map(([tag, n]) => {
        const state = rules.has.includes(tag) ? 'has' : rules.not.includes(tag) ? 'not' : null;
        const opt = (kind: 'has' | 'not' | null, text: string) => <button type="button" onClick={() => setRule(tag, kind)}
          className={`px-2.5 py-1 text-xs font-semibold ${state === kind ? (kind === 'not' ? 'bg-red-600 text-white' : kind === 'has' ? 'bg-copper text-white' : 'bg-sand/60 text-charcoal') : 'bg-white text-charcoal/60'}`}>{text}</button>;
        return <div key={tag} className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm">{tag} <span className="text-xs text-charcoal/45">({num(n, isAr)})</span></span>
          <span className="inline-flex rounded-lg border border-sand overflow-hidden">{opt(null, t('Any', 'أي'))}{opt('has', t('Has', 'يحمل'))}{opt('not', t('Not', 'لا يحمل'))}</span>
        </div>;
      })}</div>
      <label className="flex items-center gap-2 text-xs text-charcoal/70"><input type="checkbox" checked={rules.only} disabled={!rules.has.length}
        onChange={(e) => setRules((r) => ({ ...r, only: e.target.checked }))} />{t('Only these tags (no other tag)', 'هذه الوسوم فقط (بدون أي وسم آخر)')}</label>
    </div>

    <div className="rounded-xl border border-sand p-3 space-y-2">
      <p className="text-xs font-semibold text-charcoal/70 flex items-center gap-1.5"><Users size={14} />{t('Who gets it — the Sales client filters', 'من يستلم — فلاتر عملاء المبيعات')}</p>
      <Filters isAr={isAr} onChange={onAudience} />
      <p className="text-sm font-semibold text-chocolate" aria-live="polite">{!audience?.ready ? '' : audience.active || rulesOn
        ? t(`${num(count, isAr)} clients match`, `${num(count, isAr)} عميل مطابق`) : t('Set a tag rule or at least one filter.', 'اختر قاعدة وسوم أو فلتراً واحداً على الأقل.')}</p>
    </div>

    {error && <p role="alert" className="text-sm text-red-700 bg-red-50 rounded-xl px-3 py-2">{error}</p>}
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" disabled={!canCreate} onClick={() => void create()}
        className="rounded-xl px-4 py-2.5 bg-copper text-white font-semibold text-sm disabled:opacity-50 inline-flex items-center gap-2">
        {busy ? <Loader2 size={15} className="animate-spin" /> : <Users size={15} />}{t('Prepare the recipient list', 'تجهيز قائمة المستلمين')}</button>
      <span className="text-xs text-charcoal/55">{t('Nothing is sent and no tag is added yet.', 'لا يُرسل شيء ولا يُضاف وسم في هذه الخطوة.')}</span>
    </div>
  </section>;
}

/** Re-runs a broadcast's saved filters to find its clients (for audiences prepared before missing clients were recorded). */
function MatchSavedFilter({ filter, onIds }: { filter: unknown; onIds: (ids: string[]) => void }) {
  const { ready, match, models, records } = useSalesAudience();
  const done = useRef(false);
  useEffect(() => {
    if (!ready || done.current) return;
    done.current = true;
    const f = filter && typeof filter === 'object' ? filter as SalesClientFilters & { tagRules?: TagRules } : null;
    const m = models.find((x) => x.name === 'clients');
    const tagsById = new Map((m ? records[m.id] ?? [] : []).map((r) => [r.id, clientTags(r)]));
    onIds(f ? applyTagRules(match(f), tagsById, f.tagRules) : []);
  }, [ready, match, models, records, filter, onIds]);
  return null;
}

/** The clients this broadcast could not add to ManyChat, with the reason; retry after fixing their numbers. */
function MissingList({ id, api, isAr, onRetry }: { id: string; api: BroadcastsApi; isAr: boolean; onRetry: () => void }) {
  const t = (en: string, ar: string) => (isAr ? ar : en);
  const [rows, setRows] = useState<MissingClient[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { let live = true; api.missingList(id).then((r) => { if (live) setRows(r); }, (e) => { if (live) setError(broadcastError(e, isAr)); }); return () => { live = false; }; }, [api, id, isAr]);
  if (error) return <p role="alert" className="text-xs text-red-700">{error}</p>;
  if (!rows) return <p className="text-xs text-charcoal/60 flex items-center gap-1.5"><Loader2 size={13} className="animate-spin" />{t('Loading…', 'جارٍ التحميل…')}</p>;
  if (!rows.length) return <p className="text-xs text-charcoal/60">{t('Everyone was added.', 'أضيف الجميع.')}</p>;
  return <div className="space-y-2">
    <div className="overflow-x-auto rounded-lg border border-sand bg-white"><table className="w-full text-xs">
      <thead><tr className="text-charcoal/55">{[t('Client', 'العميل'), t('Phone on the client', 'رقم العميل'), t('Reason', 'السبب')].map((h) => <th key={h} className="text-start font-semibold py-1.5 px-2">{h}</th>)}</tr></thead>
      <tbody>{rows.map((r) => <tr key={r.client_id} className="border-t border-sand/40">
        <td className="py-1.5 px-2"><a className="text-copper hover:underline" href={`/model/clients/${r.client_id}`} target="_blank" rel="noopener noreferrer">{r.name ?? t('No name', 'بدون اسم')}</a></td>
        <td className="py-1.5 px-2 tabular-nums" dir="ltr">{r.phone || '—'}</td>
        <td className="py-1.5 px-2 text-charcoal/70">{r.status === 'pending' || r.status === 'creating' ? t('Waiting to be created', 'بانتظار الإنشاء') : missingReason(r.reason, isAr)}</td>
      </tr>)}</tbody>
    </table></div>
    <p className="text-[11px] text-charcoal/55">{t('Fix the phone number on the client (opens in a new tab), then retry.', 'صحّح رقم الجوال في ملف العميل (يفتح في تبويب جديد)، ثم أعد المحاولة.')}</p>
    <button type="button" className="rounded-xl px-3 py-1.5 border border-copper/40 text-copper font-semibold text-xs" onClick={onRetry}>{t('Retry with the current numbers', 'إعادة المحاولة بالأرقام الحالية')}</button>
  </div>;
}

/**
 * Clients of this audience with no ManyChat WhatsApp contact: the app can
 * create them in ManyChat (their WhatsApp number and name), link them, and add
 * them to this broadcast so they get its tag.
 */
function MissingContacts({ b, api, isAr, onChanged, onCreated }: { b: Broadcast; api: BroadcastsApi; isAr: boolean; onChanged: () => void; onCreated: () => void }) {
  const t = (en: string, ar: string) => (isAr ? ar : en);
  const m = b.missing ?? { recorded: 0, pending: 0, created: 0, failed: 0, no_phone: 0, last_error: null };
  const [step, setStep] = useState<'idle' | 'finding' | 'confirm' | 'creating'>('idle');
  const [error, setError] = useState('');
  const [summary, setSummary] = useState<Broadcast['missing'] | null>(null);
  const [showList, setShowList] = useState(false);
  const [listKey, setListKey] = useState(0);
  const shown = summary ?? m;
  const notAdded = (shown?.failed ?? 0) + (shown?.no_phone ?? 0);
  const retry = async () => {
    setError('');
    try {
      const s = await api.retryMissing(b.id);
      setSummary(s.missing ?? null); setListKey((k) => k + 1);
      if (s.missing?.pending) setStep('confirm'); else onChanged();
    } catch (e) { setError(broadcastError(e, isAr)); }
  };
  const onIds = useCallback(async (ids: string[]) => {
    try { const s = await api.recordMissing(b.id, ids); setSummary(s.missing ?? null); setStep('confirm'); }
    catch (e) { setError(broadcastError(e, isAr)); setStep('idle'); }
  }, [api, b.id, isAr]);
  const create = async () => {
    setStep('creating'); setError('');
    try {
      for (let i = 0; i < 200; i++) {
        const r = await api.createContacts(b.id);
        setSummary(r.broadcast.missing ?? null);
        if (r.stopped) { setError(r.stopped); break; }
        if (!r.broadcast.missing?.pending) break;
      }
      onCreated();
    } catch (e) { setError(broadcastError(e, isAr)); }
    finally { setStep('idle'); onChanged(); }
  };
  if (b.unreachable_count <= 0 && !m.recorded) return null;
  return <div className="rounded-xl border border-sand bg-cream/40 p-3 space-y-2 text-sm">
    {step === 'finding' && <MatchSavedFilter filter={b.filter} onIds={(ids) => void onIds(ids)} />}
    <p className="text-charcoal/70">{num(b.unreachable_count, isAr)} {t('matched clients have no ManyChat WhatsApp contact.', 'عميل مطابق ليس له جهة اتصال واتساب في ManyChat.')}</p>
    {(shown?.recorded ?? 0) > 0 && <p className="text-xs text-charcoal/60">{t(
      `Created ${shown!.created} · to create ${shown!.pending} · failed ${shown!.failed} · no usable phone ${shown!.no_phone}`,
      `أُنشئ ${num(shown!.created, isAr)} · بانتظار الإنشاء ${num(shown!.pending, isAr)} · تعذّر ${num(shown!.failed, isAr)} · بلا رقم صالح ${num(shown!.no_phone, isAr)}`)}</p>}
    {notAdded > 0 && <button type="button" className="text-xs font-semibold text-copper hover:underline" onClick={() => setShowList((v) => !v)}>
      {showList ? t('Hide the clients not added', 'إخفاء العملاء غير المضافين') : t(`Show the ${notAdded} clients not added`, `عرض العملاء غير المضافين (${num(notAdded, isAr)})`)}</button>}
    {showList && <MissingList key={listKey} id={b.id} api={api} isAr={isAr} onRetry={() => void retry()} />}
    {error && <p role="alert" className="text-xs text-red-700 flex gap-1.5"><TriangleAlert size={13} className="shrink-0 mt-0.5" />{error}</p>}
    {step === 'confirm' ? <div className="space-y-2">
      <p className="font-semibold">{t(`Create ${shown?.pending ?? 0} WhatsApp contacts in ManyChat and add them to this broadcast?`, `إنشاء ${num(shown?.pending ?? 0, isAr)} جهة اتصال واتساب في ManyChat وإضافتها لهذا البث؟`)}</p>
      <p className="text-xs text-amber-800 bg-amber-50 rounded-lg px-2 py-1.5">{t('Only for clients who agreed to be contacted on WhatsApp. Marketing templates to people who never messaged us can lower the number’s quality rating.',
        'فقط للعملاء الذين وافقوا على التواصل عبر واتساب. إرسال قوالب تسويقية لمن لم يراسلنا قد يخفض تقييم جودة الرقم.')}</p>
      <div className="flex gap-2">
        <button type="button" disabled={!shown?.pending} className="rounded-xl px-4 py-2 bg-copper text-white font-semibold text-sm disabled:opacity-50" onClick={() => void create()}>{t('Yes, create', 'نعم، أنشئ')}</button>
        <button type="button" className="rounded-xl px-3 py-2 border border-sand bg-white text-sm" onClick={() => setStep('idle')}>{t('Cancel', 'إلغاء')}</button>
      </div>
    </div> : step === 'creating' || step === 'finding'
      ? <span className="text-charcoal/70 inline-flex items-center gap-2"><Loader2 size={15} className="animate-spin" />{step === 'finding' ? t('Finding these clients…', 'جارٍ تحديد هؤلاء العملاء…') : t('Creating contacts in ManyChat… keep this page open.', 'جارٍ إنشاء جهات الاتصال في ManyChat… أبقِ الصفحة مفتوحة.')}</span>
      : (m.recorded === 0 || (shown?.pending ?? 0) > 0) && <button type="button" className="rounded-xl px-3 py-2 border border-copper/40 text-copper font-semibold text-sm inline-flex items-center gap-2"
        onClick={() => { setError(''); if (m.recorded === 0) setStep('finding'); else setStep('confirm'); }}><UserPlus size={15} />{t('Create contacts in ManyChat', 'إنشاء جهات الاتصال في ManyChat')}</button>}
  </div>;
}

function ReadyCard({ b, api, isAr, onChanged }: { b: Broadcast; api: BroadcastsApi; isAr: boolean; onChanged: () => void }) {
  const t = (en: string, ar: string) => (isAr ? ar : en);
  const tagging = useTagging(api, onChanged);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');
  const p = tagging.progress?.status ? tagging.progress : b.progress;
  const remove = async () => {
    setDeleting(true);
    try { await api.remove(b.id); onChanged(); } catch (e) { setError(broadcastError(e, isAr)); } finally { setDeleting(false); }
  };
  return <section className="card p-5 space-y-3 border-2 border-copper/30">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-bold text-chocolate">{b.label}{b.project_name ? ` · ${b.project_name}` : ''}
        {b.series_count ? <span className="ms-2 text-[11px] font-bold rounded-full px-2 py-0.5 bg-copper/10 text-copper">{t(`Group ${b.series_index} of ${b.series_count}`, `المجموعة ${num(b.series_index ?? 0, isAr)} من ${num(b.series_count, isAr)}`)}</span> : null}</h3>
      <StatusChip b={{ ...b, status: p.status, progress: p }} isAr={isAr} />
    </div>
    <CopyTag tag={b.tag_name} isAr={isAr} />
    <ul className="text-sm grid gap-1">
      <li><b>{num(b.recipient_count, isAr)}</b> {t('recipients on WhatsApp in ManyChat', 'مستلم على واتساب في ManyChat')}</li>
      {(b.capped_out ?? 0) > 0 && <li className="text-charcoal/60">{t(`${num(b.capped_out!, isAr)} more qualified but were left for a later broadcast (max ${num(b.cap_limit ?? 0, isAr)}).`, `${num(b.capped_out!, isAr)} آخرون مطابقون تُركوا لبث قادم (الحد ${num(b.cap_limit ?? 0, isAr)}).`)}</li>}
      {b.skipped_recent > 0 && <li className="text-charcoal/60">{num(b.skipped_recent, isAr)} {t('left out: already in an earlier broadcast', 'استُبعدوا: في بث سابق')}</li>}
    </ul>
    <MissingContacts b={b} api={api} isAr={isAr} onChanged={onChanged} onCreated={() => { if (p.status !== 'ready') void tagging.run(b.id, isAr); }} />
    {p.status !== 'ready' && <div>
      <div className="h-2 rounded-full bg-sand/40 overflow-hidden"><div className="h-full bg-copper transition-all" style={{ width: `${pct(p.tagged + p.failed, p.total)}%` }} /></div>
      <p className="text-xs text-charcoal/60 mt-1">{t(`${p.tagged} tagged · ${p.failed} failed · ${p.remaining} left`, `أضيف ${num(p.tagged, isAr)} · تعذّر ${num(p.failed, isAr)} · متبقٍ ${num(p.remaining, isAr)}`)}</p>
    </div>}
    {(tagging.error || error) && <p role="alert" className="text-sm text-red-700 bg-red-50 rounded-xl px-3 py-2 flex gap-2"><TriangleAlert size={15} className="shrink-0 mt-0.5" />{tagging.error || error}</p>}
    {p.status === 'tagged'
      ? <p className="text-sm text-emerald-800 bg-emerald-50 rounded-xl px-3 py-2">{t('Done. In ManyChat, send the broadcast to this tag.', 'تم. أرسل البث من ManyChat إلى هذا الوسم.')}</p>
      : <div className="flex flex-wrap items-center gap-2">
        {tagging.running ? <span className="text-sm text-charcoal/70 inline-flex items-center gap-2"><Loader2 size={15} className="animate-spin" />{t('Adding the tag in ManyChat… keep this page open.', 'جارٍ إضافة الوسم في ManyChat… أبقِ الصفحة مفتوحة.')}</span>
          : !confirming ? <button type="button" className="rounded-xl px-4 py-2.5 bg-copper text-white font-semibold text-sm inline-flex items-center gap-2" onClick={() => setConfirming(true)}>
            <Tag size={15} />{p.status === 'tagging' ? t('Continue adding the tag', 'متابعة إضافة الوسم') : t(`Add the tag to ${num(b.recipient_count, isAr)} contacts in ManyChat`, `إضافة الوسم لـ ${num(b.recipient_count, isAr)} جهة اتصال في ManyChat`)}</button>
            : <>
              <span className="text-sm">{t('Add this tag in ManyChat now?', 'إضافة هذا الوسم في ManyChat الآن؟')}</span>
              <button type="button" className="rounded-xl px-4 py-2.5 bg-copper text-white font-semibold text-sm" onClick={() => { setConfirming(false); void tagging.run(b.id, isAr); }}>{t('Yes, add', 'نعم، أضف')}</button>
              <button type="button" className="rounded-xl px-3 py-2.5 border border-sand bg-white text-sm" onClick={() => setConfirming(false)}>{t('Cancel', 'إلغاء')}</button>
            </>}
        {p.status === 'ready' && !tagging.running && <button type="button" disabled={deleting} className="ms-auto text-xs text-red-700 inline-flex items-center gap-1" onClick={() => void remove()}>
          <Trash2 size={13} />{t('Delete', 'حذف')}</button>}
      </div>}
  </section>;
}

export default function BroadcastsPage({ api = broadcastsApi, Filters = AudienceFilters }: { api?: BroadcastsApi; Filters?: ComponentType<AudienceFiltersProps> }) {
  const isAr = useAppStore((s) => s.language) === 'ar';
  const [list, setList] = useState<Broadcast[] | null>(null);
  const [error, setError] = useState('');
  const [composing, setComposing] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const t = (en: string, ar: string) => (isAr ? ar : en);
  const load = useCallback(() => { api.list().then(setList, (e) => setError(broadcastError(e, isAr))); }, [api, isAr]);
  useEffect(() => { load(); }, [load]);

  if (openId) return <BroadcastReport id={openId} api={api} isAr={isAr} onBack={() => { setOpenId(null); load(); }} />;
  // A tagged broadcast stays on top (with its tag to copy) until its ManyChat broadcast is found or seen, for up to 2 days.
  const awaitingSend = (b: Broadcast) => b.status === 'tagged' && !b.manychat?.posts?.length && !b.totals?.seen_sent && !!b.tagged_at
    && Date.now() - Date.parse(b.tagged_at) < 2 * 86_400_000;
  const pending = (list ?? []).filter((b) => b.status !== 'tagged' || awaitingSend(b));
  const done = (list ?? []).filter((b) => b.status === 'tagged');
  return <div className="space-y-4">
    <section className="card p-5 flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 className="font-bold text-chocolate flex items-center gap-2"><Megaphone size={18} className="text-copper" />{t('Broadcasts', 'البث')}</h2>
        <p className="text-sm text-charcoal/65 mt-1 max-w-2xl">{t('Choose who gets a broadcast here. The app adds one tag to them in ManyChat; send the broadcast in ManyChat to that tag, then follow the results here.',
          'اختر من يستلم البث هنا، ويضيف النظام لهم وسماً واحداً في ManyChat. أرسل البث من ManyChat إلى هذا الوسم، ثم تابع النتائج هنا.')}</p>
      </div>
      {!composing && <button type="button" className="rounded-xl px-4 py-2.5 bg-copper text-white font-semibold text-sm inline-flex items-center gap-2" onClick={() => setComposing(true)}><Plus size={15} />{t('New broadcast', 'بث جديد')}</button>}
    </section>
    {error && <p role="alert" className="text-sm text-red-700 bg-red-50 rounded-xl px-3 py-2">{error}</p>}
    {composing && <Composer api={api} isAr={isAr} onCancel={() => setComposing(false)} onCreated={() => { setComposing(false); load(); }} Filters={Filters} />}
    {pending.map((b) => <ReadyCard key={b.id} b={b} api={api} isAr={isAr} onChanged={load} />)}
    {list === null && !error && <p className="text-sm text-charcoal/60 flex items-center gap-2"><Loader2 size={15} className="animate-spin" />{t('Loading…', 'جارٍ التحميل…')}</p>}
    {list && !list.length && !composing && <p className="text-sm text-charcoal/60">{t('No broadcasts yet.', 'لا يوجد بث بعد.')}</p>}
    {done.length > 0 && <section className="card p-0 overflow-x-auto">
      <table className="w-full text-sm">
        <thead><tr className="text-xs text-charcoal/55">{[t('Broadcast', 'البث'), t('Targeted', 'المستهدفون'), t('Delivered', 'سُلّم'), t('Responded', 'تفاعل'), t('Tapped', 'ضغط'), t('Wrote', 'كتب'),
          t('Asked for Sales', 'طلب المبيعات'), t('Reached by call', 'تم الوصول'), t('Booked', 'حجز موعد')]
          .map((h) => <th key={h} className="text-start font-semibold py-2 px-3 whitespace-nowrap">{h}</th>)}</tr></thead>
        <tbody>{done.map((b) => { const x = b.totals; return <tr key={b.id} className="border-t border-sand/40 hover:bg-cream cursor-pointer" onClick={() => setOpenId(b.id)}>
          <td className="py-2 px-3 min-w-56"><span className="font-semibold text-chocolate block">{b.label}{b.project_name ? ` · ${b.project_name}` : ''}</span><span className="text-[11px] text-charcoal/50 whitespace-nowrap" dir="ltr">{b.tag_name}</span></td>
          {x ? [x.recipients, x.status_known ? x.delivered ?? 0 : null, x.responded ?? x.reacted, x.tapped, x.typed, x.sales_requests, x.reached ?? 0, x.booked ?? x.appointments].map((n, i) =>
            <td key={i} className="py-2 px-3">{n === null ? <span className="text-xs text-charcoal/40">{t('pending', 'قيد الجمع')}</span> : <Count n={n} of={i > 0 ? x.recipients : undefined} isAr={isAr} />}</td>) : <td colSpan={8} />}
        </tr>; })}</tbody>
      </table>
    </section>}
  </div>;
}
