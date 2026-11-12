import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, AlertTriangle, Ban, History, Info, KeyRound, ExternalLink, Eye, EyeOff, Building2 } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import type { AppRecord } from '@/types';
import {
  loadPortalOptions,
  startPortalRegistration,
  submitPortalInput,
  cancelPortalRegistration,
  fetchPortalJob,
  subscribePortalJob,
  pickErrorLine,
  isRegisteredByUs,
  type ClientPortalStatus,
  type PortalOption,
  type PortalHistoryItem,
  type PortalJob,
} from '@/lib/portalRegistration/client';
import { Button } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { StatusChip, type StatusTone } from '@/components/ui/standard/Chips';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { Num } from '@/components/ui/standard/Num';
import { Overlay } from '@/components/ui/standard/Overlay';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { LoadingShapes } from '@/components/ui/standard/States';
import { latinDigits } from '@/components/ui/standard/format';
import { standardDirection } from '@/components/ui/standard/language';
import { whenText } from './chatFormat';
import { failureWords } from './failureWords';
import './chats.css';

/** Up to seven choices are buttons; more open a search picker (P4.1, P4.2). */
const MAX_BUTTONS = 7;

/** A failure in the person's words; the one refusal with its own words here is a second registration. */
function portalFailure(error: unknown, isAr: boolean): string {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  if (raw.includes('already_registered_by_us')) {
    return isAr ? 'هذا العميل مسجّل لدينا في هذه البوابة مسبقاً — لم تبدأ محاولة جديدة.' : 'This client is already registered by us in this portal — no new run was started.';
  }
  return failureWords(error, isAr);
}

/**
 * "Register in portal" — register this chat's client in the broker portal of
 * the developer / marketer / officer behind a project, with a Browserbase
 * browser driven by the Fly worker (the sibling of "Notify officer").
 *
 * Flow: pick the project → the server lists the portals covering it (and this
 * client's earlier registrations) → the portal's customer fields, prefilled
 * from the client record → Start. The run is a job row the modal follows via
 * Realtime (+ a poll fallback): phase labels, the live browser view, and —
 * when the portal asks for an OTP — an input box. The rep types the code, the
 * worker continues, the final screenshot is the proof.
 *
 * Drawn with the design standard: the standard pop-up (full screen on a phone) with one main button per state
 * («ابدأ التسجيل», «إرسال الرمز», «إغلاق»), the project in the search picker (P4.2), the portal fields in standard
 * boxes with choices as buttons (P7, P4.1), Latin digits (also when typed in Arabic-Indic, wave 2 lesson 5), statuses
 * as chips (P11.1) and failures in a banner inside the pop-up (P5.3) instead of a message over the screen.
 */
export default function RegisterLeadPortalModal({
  clientId,
  clientName,
  preferredProjectIds,
  onClose,
}: {
  clientId: string;
  clientName: string;
  preferredProjectIds?: string[];
  onClose: () => void;
}) {
  const isAr = useAppStore((s) => s.language === 'ar');
  const language = isAr ? 'ar' : 'en';
  const models = useAppStore((s) => s.models);
  const records = useAppStore((s) => s.records);
  const form = useStandardForm();
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const fail = useCallback((error: unknown) => setFailure((current) => ({ message: portalFailure(error, isAr), attempt: (current?.attempt ?? 0) + 1 })), [isAr]);

  const projectsModel = useMemo(() => models.find((m) => m.name === 'all_projects') ?? null, [models]);
  const projects = useMemo<AppRecord[]>(
    () => (projectsModel ? records[projectsModel.id] ?? [] : []),
    [projectsModel, records],
  );
  const projectName = useCallback((r: AppRecord | null | undefined): string => {
    if (!r) return '—';
    const d = r.data as Record<string, unknown>;
    return (typeof d.project_name === 'string' && d.project_name) || (typeof d.name === 'string' && d.name) || '—';
  }, []);

  // ── Step 1: project ────────────────────────────────────────────────────
  const [projectId, setProjectId] = useState<string | null>(null);
  useEffect(() => {
    if (projectId || !preferredProjectIds || preferredProjectIds.length !== 1) return;
    const p = projects.find((r) => r.id === preferredProjectIds[0]);
    if (p) setProjectId(p.id);
  }, [preferredProjectIds, projects, projectId]);
  const selectedProject = useMemo(() => projects.find((r) => r.id === projectId) ?? null, [projects, projectId]);
  const projectOptions = useMemo(() => projects.map((r) => ({ value: r.id, label: projectName(r) })), [projects, projectName]);

  // ── Step 2: portals covering the project ───────────────────────────────
  const [loadingPortals, setLoadingPortals] = useState(false);
  const [portals, setPortals] = useState<PortalOption[] | null>(null);
  const [history, setHistory] = useState<PortalHistoryItem[]>([]);
  const [registrations, setRegistrations] = useState<ClientPortalStatus[]>([]);
  const [portalId, setPortalId] = useState<string | null>(null);
  const [loadKey, setLoadKey] = useState(0);
  useEffect(() => {
    if (!projectId) {
      setPortals(null);
      setPortalId(null);
      return;
    }
    let cancelled = false;
    setLoadingPortals(true);
    setPortals(null);
    loadPortalOptions(clientId, projectId)
      .then(({ portals: list, history: hist, registrations: regs }) => {
        if (cancelled) return;
        setPortals(list);
        setHistory(hist);
        setRegistrations(regs);
        const blocked = new Set(regs.filter((r) => isRegisteredByUs(r.our_status)).map((r) => r.portal_record_id));
        const first = list.find((p) => p.recipe_ok && !blocked.has(p.id)) ?? list.find((p) => p.recipe_ok) ?? list[0] ?? null;
        setPortalId(first?.id ?? null);
      })
      .catch((err) => {
        if (cancelled) return;
        setPortals([]);
        fail(err);
      })
      .finally(() => {
        if (!cancelled) setLoadingPortals(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, clientId, fail, loadKey]);
  const portal = useMemo(() => portals?.find((p) => p.id === portalId) ?? null, [portals, portalId]);

  // ── Step 3: the customer fields the portal needs ───────────────────────
  const [lead, setLead] = useState<Record<string, string>>({});
  const [loginPhone, setLoginPhone] = useState('');
  useEffect(() => {
    if (!portal) return;
    setLead({ ...portal.prefill });
    setLoginPhone(portal.login_phone ?? '');
  }, [portal]);
  const missing = useMemo(
    () => (portal ? portal.fields.filter((f) => f.required !== false && !(lead[f.key] ?? '').trim()) : []),
    [portal, lead],
  );
  // Our own record says this client is already in this portal → no new run.
  // (The server refuses it too; this is so the rep sees why before pressing.)
  const registeredHere = useMemo(
    () => (portal ? registrations.find((r) => r.portal_record_id === portal.id && isRegisteredByUs(r.our_status)) ?? null : null),
    [portal, registrations],
  );
  const priorDone = useMemo(
    () => (portal ? history.find((h) => h.portal_record_id === portal.id && h.status === 'done') ?? null : null),
    [portal, history],
  );
  const priorTaken = useMemo(
    () => (portal ? history.find((h) => h.portal_record_id === portal.id && h.status === 'already_registered') ?? null : null),
    [portal, history],
  );
  const [showHistory, setShowHistory] = useState(false);

  // ── Step 4: the run ────────────────────────────────────────────────────
  const [starting, setStarting] = useState(false);
  const [job, setJob] = useState<PortalJob | null>(null);
  const jobIdRef = useRef<string | null>(null);
  const [otp, setOtp] = useState('');
  const [submittingInput, setSubmittingInput] = useState(false);
  const [inputSentFor, setInputSentFor] = useState<string | null>(null);
  const [showLive, setShowLive] = useState(true);
  const [cancelling, setCancelling] = useState(false);

  // Realtime on the job row + a 4 s poll as the backstop (the poll also brings
  // signed screenshot URLs, which Realtime rows don't carry).
  useEffect(() => {
    const id = jobIdRef.current;
    if (!id) return;
    let disposed = false;
    const apply = (row: PortalJob) => {
      if (disposed) return;
      setJob((cur) => (cur && cur.id === row.id ? { ...cur, ...row, screenshot_urls: row.screenshot_urls ?? cur.screenshot_urls } : row));
    };
    const unsub = subscribePortalJob(id, apply);
    const poll = async () => {
      try {
        apply(await fetchPortalJob(id));
      } catch (err) {
        console.error('[portal-registration] poll failed', err);
      }
    };
    void poll();
    const timer = window.setInterval(() => {
      void poll();
    }, 4000);
    return () => {
      disposed = true;
      unsub();
      window.clearInterval(timer);
    };
  }, [job?.id]);

  // Stop polling once the run is over (one last fetch for the final screenshots).
  const terminal = job ? ['done', 'failed', 'cancelled', 'already_registered'].includes(job.status) : false;
  useEffect(() => {
    if (!terminal || !job) return;
    void fetchPortalJob(job.id).then((row) => setJob((cur) => (cur ? { ...cur, ...row } : row))).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [terminal]);

  const start = async () => {
    if (!portal || !projectId || starting) return;
    setStarting(true);
    try {
      const { jobId } = await startPortalRegistration({
        portalId: portal.id,
        clientId,
        projectId,
        lead: { ...lead, project_name: projectName(selectedProject) },
        loginPhone: loginPhone.trim() || null,
      });
      setFailure(null);
      jobIdRef.current = jobId;
      setOtp('');
      setInputSentFor(null);
      setJob({
        id: jobId,
        portal_record_id: portal.id,
        client_record_id: clientId,
        project_record_id: projectId,
        status: 'queued',
        phase: null, phase_ar: null, phase_en: null,
        input_request: null, input_requested_at: null,
        live_view_url: null, screenshots: [], result: null, error_message: null,
        created_at: new Date().toISOString(), started_at: null, finished_at: null,
      });
    } catch (err) {
      fail(err);
    } finally {
      setStarting(false);
    }
  };

  const sendInput = async () => {
    if (!job || !otp.trim() || submittingInput) return;
    setSubmittingInput(true);
    try {
      await submitPortalInput(job.id, otp.trim());
      setFailure(null);
      setInputSentFor(job.input_request?.key ?? 'otp');
      setOtp('');
    } catch (err) {
      fail(err);
    } finally {
      setSubmittingInput(false);
    }
  };

  const cancel = async () => {
    if (!job || cancelling) return;
    setCancelling(true);
    try {
      await cancelPortalRegistration(job.id);
      setFailure(null);
    } catch (err) {
      fail(err);
    } finally {
      setCancelling(false);
    }
  };

  const retry = () => {
    jobIdRef.current = null;
    setJob(null);
    setOtp('');
    setInputSentFor(null);
    setFailure(null);
  };

  const coverageLabel = (c: PortalOption['coverage']) =>
    c === 'project' ? (isAr ? 'مرتبطة بالمشروع' : 'linked to project')
    : c === 'officer' ? (isAr ? 'عبر المسؤول' : 'via officer')
    : c === 'developer' ? (isAr ? 'عبر المطور' : 'via developer')
    : (isAr ? 'عبر المسوّق' : 'via marketer');

  const statusLabel = (s: PortalJob['status']) =>
    s === 'queued' ? (isAr ? 'في الانتظار' : 'Queued')
    : s === 'running' ? (isAr ? 'جارٍ التنفيذ' : 'Running')
    : s === 'awaiting_input' ? (isAr ? 'بانتظار الرمز' : 'Waiting for the code')
    : s === 'done' ? (isAr ? 'تم التسجيل' : 'Registered')
    : s === 'failed' ? (isAr ? 'فشل' : 'Failed')
    : s === 'already_registered' ? (isAr ? 'مسجّل لدى وسيط آخر' : 'Another broker’s client')
    : (isAr ? 'أُلغي' : 'Cancelled');

  const statusTone = (s: PortalJob['status']): StatusTone =>
    s === 'done' ? 'success' : s === 'failed' ? 'danger' : s === 'already_registered' || s === 'awaiting_input' ? 'sand' : 'quiet';

  const fmtDate = (iso: string) => whenText(iso, language) || iso;

  const awaiting = job?.status === 'awaiting_input' && !!job.input_request;
  const inputConsumed = awaiting && inputSentFor === job?.input_request?.key;

  const startReason = !portal ? (isAr ? 'اختر البوابة' : 'Choose the portal')
    : !portal.recipe_ok ? (isAr ? 'هذه البوابة بلا خطوات أتمتة بعد' : 'This portal has no runnable recipe yet')
      : registeredHere ? (isAr ? 'العميل مسجّل في هذه البوابة' : 'The client is already registered in this portal')
        : missing.length > 0
          ? `${missing.some((f) => f.hidden)
            ? (isAr ? 'ناقص في بطاقة العميل (أكمله هناك أولاً): ' : 'Missing on the client record (fill it there first): ')
            : (isAr ? 'أكمل الحقول المطلوبة: ' : 'Fill the required fields: ')}${missing.map((f) => (isAr ? f.label_ar : f.label_en)).join(isAr ? '، ' : ', ')}`
          : undefined;

  const setField = (key: string, value: string) => setLead((cur) => ({ ...cur, [key]: value }));

  const banner = failure && (
    <FailureBanner
      message={failure.message}
      attempt={failure.attempt}
      onClose={() => setFailure(null)}
      onRetry={!job && projectId && portals?.length === 0 ? async () => { setFailure(null); setLoadKey((k) => k + 1); } : undefined}
    />
  );

  const setupView = (
    <StandardForm form={form} className="chats-form" onSubmit={() => { void start(); }}>
      <div className="chats-form" dir={standardDirection(language)}>
        {banner}
        <p className="chats-form__note">
          {isAr
            ? `اختر المشروع، وسنعرض بوابات المطور/المسوّق/المسؤول المرتبطة به. يُسجَّل العميل${clientName ? ` (${clientName})` : ''} تلقائياً في متصفح آمن؛ إذا طلبت البوابة رمز تحقق ستكتبه هنا.`
            : `Pick the project — we list the developer/marketer/officer portals behind it. The client${clientName ? ` (${clientName})` : ''} is registered by an automated browser; if the portal asks for a code you type it here.`}
        </p>

        <SearchPicker
          label={isAr ? 'المشروع' : 'Project'}
          options={projectOptions}
          value={projectId ?? ''}
          onChange={(value) => { setFailure(null); setProjectId(value || null); }}
          recentKey="portal-registration-project"
          searchPlaceholder={isAr ? 'ابحث عن مشروع…' : 'Search a project…'}
        />

        {projectId && (
          loadingPortals ? (
            <LoadingShapes variant="list" rows={2} label={isAr ? 'جارٍ البحث عن البوابات…' : 'Finding portals…'} />
          ) : portals && portals.length === 0 && !failure ? (
            <p className="chats-note chats-note--sand">
              <Info aria-hidden="true" className="chats-note__icon" />
              <span>
                {isAr
                  ? 'لا توجد بوابة تسجيل مرتبطة بهذا المشروع أو بمطوّره/مسوّقه. أضِف بوابة في «بوابات تسجيل العملاء» (الإعدادات).'
                  : 'No lead portal is linked to this project or its developer/marketer. Add one under Settings → Lead portals.'}
              </span>
            </p>
          ) : portals && portals.length > 0 ? (
            <fieldset className="chats-radio-group">
              <legend className="chats-form__label">{isAr ? 'البوابة' : 'Portal'}</legend>
              {portals.map((p) => (
                <label key={p.id} className="chats-radio">
                  <input type="radio" name="portal" checked={portalId === p.id} onChange={() => setPortalId(p.id)} />
                  <span className="chats-radio__copy">
                    <span className="chats-radio__title">{p.name}</span>
                    <bdi className="chats-radio__meta" dir="ltr">{p.login_url.replace(/^https?:\/\//, '')}</bdi>
                    <span className="chats-radio__chips">
                      <StatusChip tone="sand">{coverageLabel(p.coverage)}</StatusChip>
                      {!p.recipe_ok && <StatusChip tone="quiet">{isAr ? 'بدون أتمتة' : 'no recipe'}</StatusChip>}
                    </span>
                  </span>
                </label>
              ))}
            </fieldset>
          ) : null
        )}

        {/* Already registered by us → blocked */}
        {registeredHere && portal && (
          <p className="chats-note chats-note--success">
            <CheckCircle2 aria-hidden="true" className="chats-note__icon" />
            <span>
              {registeredHere.our_status === 'registered'
                ? (isAr
                  ? `هذا العميل مسجّل لدينا في «${portal.name}»${registeredHere.registered_at ? ` منذ ${fmtDate(registeredHere.registered_at)}` : ''}${registeredHere.portal_status ? ` — حالته في البوابة: «${registeredHere.portal_status}»` : ''}. لن يُسجَّل مرة أخرى.`
                  : `This client is already registered by us in "${portal.name}"${registeredHere.registered_at ? ` since ${fmtDate(registeredHere.registered_at)}` : ''}${registeredHere.portal_status ? ` — portal status: "${registeredHere.portal_status}"` : ''}. It will not be registered again.`)
                : (isAr
                  ? `أفادت «${portal.name}» أن هذا العميل مسجّل لدى وسيط آخر. لن يُسجَّل مرة أخرى.`
                  : `"${portal.name}" said this client is already another broker's. It will not be registered again.`)}
              {' '}
              {isAr
                ? 'إن كانت هذه المعلومة خاطئة فعدّل «حالتنا» من تبويب «البوابات» في ملف العميل ثم أعد المحاولة.'
                : 'If this is wrong, change "our status" in the client’s Portals tab, then try again.'}
            </span>
          </p>
        )}

        {/* Prior registration warning */}
        {!registeredHere && priorTaken && !priorDone && (
          <p className="chats-note chats-note--sand">
            <Info aria-hidden="true" className="chats-note__icon" />
            <span>
              {isAr
                ? `أفادت «${priorTaken.portal_name}» بتاريخ ${fmtDate(priorTaken.finished_at ?? priorTaken.created_at)} أن هذا العميل مسجّل لدى وسيط آخر. المحاولة مرة أخرى ستُرفض غالباً.`
                : `On ${fmtDate(priorTaken.finished_at ?? priorTaken.created_at)} "${priorTaken.portal_name}" said this client is already another broker's. Trying again will most likely be refused.`}
            </span>
          </p>
        )}
        {!registeredHere && priorDone && (
          <p className="chats-note chats-note--sand">
            <History aria-hidden="true" className="chats-note__icon" />
            <span>
              {isAr
                ? `سبق تسجيل هذا العميل في «${priorDone.portal_name}» بتاريخ ${fmtDate(priorDone.finished_at ?? priorDone.created_at)}. التسجيل مرة أخرى قد يُرفض من البوابة.`
                : `This client was already registered in "${priorDone.portal_name}" on ${fmtDate(priorDone.finished_at ?? priorDone.created_at)}. Registering again may be rejected by the portal.`}
            </span>
          </p>
        )}

        {/* Customer fields */}
        {portal && (
          <section className="chats-card" aria-labelledby="portal-fields-title">
            <h3 id="portal-fields-title" className="chats-card__title">{isAr ? 'بيانات العميل المطلوبة' : 'Customer details the portal needs'}</h3>
            {!portal.recipe_ok && (
              <p className="chats-note chats-note--sand">
                <AlertTriangle aria-hidden="true" className="chats-note__icon" />
                <span>{isAr ? 'هذه البوابة بلا خطوات أتمتة صالحة بعد: ' : 'This portal has no runnable recipe yet: '}<bdi dir="ltr">{portal.recipe_error}</bdi></span>
              </p>
            )}
            <div className="chats-form">
              {portal.fields.filter((f) => !f.hidden).map((f) => {
                const label = isAr ? f.label_ar : f.label_en;
                const value = lead[f.key] ?? '';
                const required = f.required !== false;
                if (f.type === 'select' && f.options) {
                  const options = f.options.map((o) => ({ value: o.value, label: isAr ? o.label_ar : o.label_en }));
                  return options.length > MAX_BUTTONS ? (
                    // A customer's own details: no recent choices are kept (wave 2 lesson 4).
                    <SearchPicker key={f.key} label={`${label}${required ? ' *' : ''}`} options={options} value={value} onChange={(v) => setField(f.key, v)} noRecent />
                  ) : (
                    <div key={f.key} className="chats-form__group">
                      <span className="chats-form__label">{label}{required && <span aria-hidden="true"> *</span>}</span>
                      <ChoiceButtons label={label} options={options} value={value} onChange={(v) => setField(f.key, v)} />
                    </div>
                  );
                }
                const latin = f.type === 'number' || f.type === 'phone';
                return (
                  <TextField
                    key={f.key}
                    label={label}
                    value={value}
                    onChange={(v) => setField(f.key, latin ? latinDigits(v) : v)}
                    textarea={f.type === 'textarea'}
                    rows={3}
                    type={f.type === 'email' ? 'email' : f.type === 'phone' ? 'tel' : 'text'}
                    inputMode={f.type === 'number' ? 'decimal' : f.type === 'phone' ? 'tel' : undefined}
                    dir={f.type === 'phone' || f.type === 'email' || f.type === 'number' ? 'ltr' : undefined}
                    hint={f.placeholder}
                    required={required}
                  />
                );
              })}
              {/* Only portals that sign in by phone + OTP have a sign-in phone to confirm. */}
              {portal.login_phone && (
                <TextField
                  label={isAr ? 'رقم الدخول للبوابة (يصله رمز التحقق)' : 'Portal sign-in phone (receives the code)'}
                  value={loginPhone}
                  onChange={(v) => setLoginPhone(latinDigits(v))}
                  type="tel"
                  inputMode="tel"
                  dir="ltr"
                  hint="+9665XXXXXXXX"
                />
              )}
            </div>
            {portal.fields.some((f) => f.hidden) && (
              <p className="chats-form__note">
                {isAr
                  ? `يُرسل تلقائياً من بطاقة العميل: ${portal.fields.filter((f) => f.hidden && (lead[f.key] ?? '').trim()).map((f) => f.label_ar).join('، ')}`
                  : `Sent automatically from the client record: ${portal.fields.filter((f) => f.hidden && (lead[f.key] ?? '').trim()).map((f) => f.label_en).join(', ')}`}
              </p>
            )}
          </section>
        )}

        {/* History */}
        {history.length > 0 && (
          <div className="chats-form__group">
            <div>
              <Button tone="quiet" icon={<History />} aria-expanded={showHistory} onClick={() => setShowHistory((v) => !v)}>
                <Num>{isAr ? `تسجيلات سابقة لهذا العميل (${history.length})` : `Earlier registrations for this client (${history.length})`}</Num>
              </Button>
            </div>
            {showHistory && (
              <ul className="chats-history">
                {history.map((h) => (
                  <li key={h.id} className="chats-history__row" title={h.error_message ?? undefined}>
                    <StatusChip tone={statusTone(h.status)}>{statusLabel(h.status)}</StatusChip>
                    <span className="chats-history__name">{h.portal_name}</span>
                    {h.origin === 'auto' && <StatusChip tone="sand">{isAr ? 'تلقائي من الإعلان' : 'Auto from ad'}</StatusChip>}
                    <span className="chats-history__date"><Num>{fmtDate(h.finished_at ?? h.created_at)}</Num></span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </StandardForm>
  );

  const runView = job && (
    <StandardForm form={form} className="chats-form" onSubmit={() => { void sendInput(); }}>
      <div className="chats-form" dir={standardDirection(language)}>
        {banner}
        <div className="chats-run__head">
          <Building2 aria-hidden="true" className="chats-note__icon" />
          <span className="chats-run__title">{projectName(selectedProject)} · {portal?.name ?? '—'}</span>
          <StatusChip tone={statusTone(job.status)}>{statusLabel(job.status)}</StatusChip>
        </div>

        {/* Phase */}
        {!terminal && (
          <p className="chats-form__note" role="status">
            {job.status === 'queued'
              ? (isAr ? 'بانتظار العامل…' : 'Waiting for the worker…')
              : (isAr ? job.phase_ar : job.phase_en) || (isAr ? 'جارٍ العمل…' : 'Working…')}
          </p>
        )}

        {/* OTP / input request */}
        {awaiting && job.input_request && (
          <section className="chats-card" aria-labelledby="portal-code-title">
            <h3 id="portal-code-title" className="chats-card__title chats-card__title--icon">
              <KeyRound aria-hidden="true" className="chats-note__icon" />
              {isAr ? job.input_request.prompt_ar : job.input_request.prompt_en}
            </h3>
            {job.input_request.otp_channel && job.input_request.otp_channel !== 'none' && (
              <p className="chats-form__note">
                {isAr
                  ? `يصل الرمز عبر ${job.input_request.otp_channel === 'sms' ? 'رسالة نصية' : job.input_request.otp_channel === 'whatsapp' ? 'واتساب' : 'البريد الإلكتروني'} إلى رقم الدخول.`
                  : `The code arrives by ${job.input_request.otp_channel === 'sms' ? 'SMS' : job.input_request.otp_channel === 'whatsapp' ? 'WhatsApp' : 'email'} on the sign-in number.`}
              </p>
            )}
            {inputConsumed ? (
              <p className="chats-form__note" role="status">{isAr ? 'تم إرسال الرمز — جارٍ المتابعة…' : 'Code sent — continuing…'}</p>
            ) : (
              <TextField
                label={isAr ? 'الرمز' : 'Code'}
                value={otp}
                onChange={(v) => setOtp(latinDigits(v))}
                inputMode={job.input_request.kind === 'otp' ? 'numeric' : 'text'}
                dir="ltr"
                maxLength={job.input_request.kind === 'otp' ? (job.input_request.length ?? 8) : undefined}
                autoComplete="one-time-code"
              />
            )}
          </section>
        )}

        {/* Live browser view */}
        {job.live_view_url && !terminal && (
          <section className="chats-card" aria-labelledby="portal-live-title">
            <div className="chats-card__head">
              <h3 id="portal-live-title" className="chats-card__title chats-card__title--icon">
                <Eye aria-hidden="true" className="chats-note__icon" />
                {isAr ? 'المتصفح مباشرة — يمكنك التدخل إذا لزم' : 'Live browser — you can step in if needed'}
              </h3>
            </div>
            <div className="chats-card__actions">
              <a href={job.live_view_url} target="_blank" rel="noreferrer" className="standard-button standard-button--secondary chats-link-button">
                <ExternalLink aria-hidden="true" className="chats-link-button__icon" />
                {isAr ? 'فتح في نافذة' : 'Open in a window'}
              </a>
              <Button tone="quiet" icon={showLive ? <EyeOff /> : <Eye />} onClick={() => setShowLive((v) => !v)}>
                {showLive ? (isAr ? 'إخفاء' : 'Hide') : (isAr ? 'عرض' : 'Show')}
              </Button>
            </div>
            {showLive && (
              <div className="chats-live">
                <iframe
                  src={job.live_view_url}
                  title={isAr ? 'المتصفح مباشرة' : 'Live browser'}
                  sandbox="allow-same-origin allow-scripts allow-forms allow-pointer-lock allow-popups"
                  allow="clipboard-read; clipboard-write"
                />
              </div>
            )}
          </section>
        )}

        {/* Outcome */}
        {job.status === 'done' && (
          <p className="chats-note chats-note--success" role="status">
            <CheckCircle2 aria-hidden="true" className="chats-note__icon" />
            <span>
              {isAr
                ? `تم تسجيل العميل${clientName ? ` «${clientName}»` : ''} في بوابة «${portal?.name ?? ''}» بنجاح.`
                : `Client${clientName ? ` "${clientName}"` : ''} registered in "${portal?.name ?? ''}" successfully.`}
            </span>
          </p>
        )}
        {job.status === 'failed' && (
          <p className="chats-note chats-note--danger" role="alert">
            <AlertTriangle aria-hidden="true" className="chats-note__icon" />
            <span>{pickErrorLine(job.error_message, isAr) || (isAr ? 'فشل التسجيل.' : 'Registration failed.')}</span>
          </p>
        )}
        {job.status === 'already_registered' && (
          <p className="chats-note chats-note--sand" role="status">
            <Info aria-hidden="true" className="chats-note__icon" />
            <span>
              {isAr
                ? `أفادت بوابة «${portal?.name ?? ''}» أن العميل${clientName ? ` «${clientName}»` : ''} مسجّل مسبقاً لدى وسيط آخر. سُجّلت المعلومة في ملف العميل ولن تُعاد المحاولة تلقائياً.`
                : `"${portal?.name ?? ''}" says${clientName ? ` "${clientName}"` : ' this client'} is already registered by another broker. This is saved on the client and will not be retried automatically.`}
            </span>
          </p>
        )}
        {job.status === 'cancelled' && (
          <p className="chats-note chats-note--quiet" role="status">
            <Ban aria-hidden="true" className="chats-note__icon" />
            <span>{isAr ? 'أُلغي التسجيل وأُغلق المتصفح.' : 'The registration was cancelled and the browser closed.'}</span>
          </p>
        )}

        {/* Screenshots (evidence) */}
        {job.screenshot_urls && job.screenshot_urls.length > 0 && (
          <div className="chats-form__group">
            <span className="chats-form__label">{isAr ? 'لقطات من التسجيل' : 'Screenshots from the run'}</span>
            <div className="chats-shots">
              {job.screenshot_urls.map((s) => (
                <a key={s.url} href={s.url} target="_blank" rel="noreferrer" className="chats-shots__item" title={s.label}>
                  <img src={s.url} alt={s.label} />
                </a>
              ))}
            </div>
          </div>
        )}
      </div>
    </StandardForm>
  );

  // One main button per state: start; send the code; close once the run is over.
  const primary = !job
    ? (projectId ? { label: isAr ? 'ابدأ التسجيل' : 'Start registration', busy: starting, disabledReason: startReason, onClick: async () => { await start(); } } : undefined)
    : terminal
      ? { label: isAr ? 'إغلاق' : 'Close', onClick: onClose }
      : awaiting && !inputConsumed
        ? { label: isAr ? 'إرسال الرمز' : 'Send code', busy: submittingInput, disabledReason: otp.trim() ? undefined : (isAr ? 'اكتب الرمز' : 'Type the code'), onClick: async () => { await sendInput(); } }
        : undefined;
  const secondary = !job
    ? { label: isAr ? 'إلغاء' : 'Cancel', onClick: () => { if (!starting) onClose(); } }
    : !terminal
      ? { label: isAr ? 'إيقاف التسجيل' : 'Stop the registration', busy: cancelling, onClick: async () => { await cancel(); } }
      : job.status !== 'done' && job.status !== 'already_registered'
        ? { label: isAr ? 'حاول مرة أخرى' : 'Try again', onClick: retry }
        : undefined;

  return (
    <Overlay
      open
      onClose={onClose}
      title={isAr ? 'تسجيل العميل في بوابة الجهة' : 'Register the client in the partner portal'}
      phonePresentation="full-screen"
      primary={primary}
      secondary={secondary}
      // A run in progress is stopped with «إيقاف التسجيل», not by closing the pop-up (UI-C3).
      closeBlocked={starting || (!!job && !terminal)}
      closeDisabledReason={job && !terminal ? (isAr ? 'أوقف التسجيل أولاً' : 'Stop the registration first') : undefined}
    >
      {job ? runView : setupView}
    </Overlay>
  );
}
