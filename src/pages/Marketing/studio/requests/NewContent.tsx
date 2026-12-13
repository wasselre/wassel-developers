/**
 * New content: one task in three groups (what, where, when and who) with the phone beside it. On Requests it takes the
 * page's place (P3.7); from a campaign's page it stays the pop-up that page already opens.
 */
import { useContext, useEffect, useId, useRef, useState, type SetStateAction } from 'react';
import { ChevronDown } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { DevicePreview } from '@/components/ui/standard/DevicePreview';
import { isPlatformKey } from '@/components/ui/standard/PlatformMark';
import { PostPreview, type PreviewFormat } from '@/components/ui/standard/PostPreview';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { TaskPage } from '@/components/ui/standard/TaskPage';
import { useHas } from '@/lib/access/useAccess';
import { marketingErrorText } from '@/lib/marketingOS/errors';
import { FORMAT_TYPE, formatProblem, normalizeSpec, type PostSpec } from '@/lib/marketingOS/formats';
import type { Placement } from '@/lib/marketingOS/planning';
import { MarketingReadFeedback, marketingSafeError, useMarketingApi, useMarketingDraft, useMarketingFence, useMarketingRead } from '../../MarketingFeedback';
import { PostSpecEditor } from '../../PlacementPicker';
import { MarketingTick } from '../../StandardControls';
import { draftObject, draftText, Field, MarketingFormApiContext, Modal } from '../../StudioForms';
import { ErrorNotice, useStudio } from '../../StudioWorkspace';
import { StudioCard, StudioColumns, useStudioAccount } from '../pieces';
import './requests.css';

const SHAPES: readonly string[] = ['4:5', '9:16', '1:1', '16:9', '1.91:1', '16:19'];

/** The phone, in the shape of the size chosen last. There is no picture to show yet, and it says so. */
function RequestPreview({ place, title, paid }: { place: Placement | undefined; title: string; paid: boolean }) {
  const s = useStudio(), { account } = useStudioAccount();
  const kind = place?.aspect !== '9:16' ? 'feed' : place.key.endsWith('_story') ? 'story' : 'reel';
  return (
    <div className="rq-preview">
      <DevicePreview label={s.text('شكل المنشور على الهاتف', 'The post on a phone')}>
        <PostPreview kind={kind} platform={place && isPlatformKey(place.platform) ? place.platform : undefined}
          format={place && SHAPES.includes(place.aspect) ? place.aspect as PreviewFormat : undefined}
          account={account} headline={title.trim() || undefined} sponsored={paid} />
      </DevicePreview>
      <p className="rq-preview__size">{place
        ? <>{s.ar ? place.name_ar : place.name_en} · <bdi dir="ltr">{place.aspect}</bdi></>
        : s.text('اختر منصة وموضعاً لترى شكله.', 'Pick a platform and a placement to see its shape.')}</p>
    </div>
  );
}

export function NewContent({
  onClose,
  campaignId,
}: {
  onClose: () => void;
  campaignId?: string;
}) {
  const s = useStudio();
  const nav = useNavigate();
  const linked = s.data.campaigns.find((c) => c.id === campaignId);
  const formApi = useMarketingApi(useContext(MarketingFormApiContext));
  const fence = useMarketingFence();
  const canCreate = useHas('marketing', 'content.plan');
  const catalogRead = useMarketingRead(() => formApi.placements());
  const stepsRead = useMarketingRead(() => formApi.steps('marketing'));
  const catalog = catalogRead.data ?? [], workflowSteps = stepsRead.data ?? [];
  const [initial] = useState(() => ({ title: '', type: s.data.types.find((item) => item.key === 'post')?.id ?? '', project: linked?.project_id ?? s.project, purpose: campaignId ? 'paid' : 'organic', campaign: campaignId ?? '', brief: '', message: '', due: '', target: '', channels: ['instagram', 'facebook'], assignees: {} as Record<string, string>, spec: { placements: ['instagram_feed', 'facebook_feed'], format: 'image' } as PostSpec, id: String(crypto.randomUUID()) }));
  const [draft, setDraft, clearDraft] = useMarketingDraft(`marketing-new-content:${campaignId ?? 'any'}`, initial, { ready: catalogRead.data !== null && stepsRead.data !== null, canEdit: canCreate, version: 'new-content', clean: (value) => {
    const row = draftObject(value), spec = draftObject(row.spec), assignees = draftObject(row.assignees);
    return { title: draftText(row.title), type: s.data.types.some((item) => item.id === row.type) ? String(row.type) : initial.type, project: s.data.projects.some((item) => item.id === row.project) ? String(row.project) : '', purpose: ['paid', 'organic', 'both'].includes(String(row.purpose)) ? String(row.purpose) : initial.purpose,
      campaign: s.data.campaigns.some((item) => item.id === row.campaign) ? String(row.campaign) : campaignId ?? '', brief: draftText(row.brief), message: draftText(row.message), due: draftText(row.due), target: draftText(row.target),
      channels: Array.isArray(row.channels) ? row.channels.filter((key): key is string => typeof key === 'string' && ['instagram', 'facebook', 'tiktok', 'snapchat', 'youtube', 'linkedin', 'x'].includes(key)) : initial.channels,
      assignees: Object.fromEntries(Object.entries(assignees).filter(([key, id]) => workflowSteps.some((step) => step.key === key) && typeof id === 'string' && s.data.people.some((person) => person.id === id))) as Record<string, string>,
      spec: { placements: Array.isArray(spec.placements) ? spec.placements.filter((key): key is string => typeof key === 'string' && catalog.some((item) => item.key === key)) : initial.spec.placements, format: ['image', 'video', 'carousel'].includes(String(spec.format)) ? spec.format as PostSpec['format'] : initial.spec.format, ...(typeof spec.slides === 'number' && Number.isFinite(spec.slides) ? { slides: spec.slides } : {}) }, id: typeof row.id === 'string' && /^[0-9a-f-]{36}$/i.test(row.id) ? row.id : initial.id };
  } });
  const { title, type, project, purpose, campaign, brief, message, due, target, channels, assignees, spec, id } = draft;
  const setTitle = (title: string) => setDraft((old) => ({ ...old, title }));
  const setType = (type: string) => setDraft((old) => ({ ...old, type }));
  const setProject = (project: string) => setDraft((old) => ({ ...old, project }));
  const setPurpose = (purpose: string) => setDraft((old) => ({ ...old, purpose }));
  const setCampaign = (campaign: string) => setDraft((old) => ({ ...old, campaign }));
  const setBrief = (brief: string) => setDraft((old) => ({ ...old, brief }));
  const setMessage = (message: string) => setDraft((old) => ({ ...old, message }));
  const setDue = (due: string) => setDraft((old) => ({ ...old, due }));
  const setTarget = (target: string) => setDraft((old) => ({ ...old, target }));
  const setChannels = (channels: string[]) => setDraft((old) => ({ ...old, channels }));
  const setAssignees = (assignees: Record<string, string>) => setDraft((old) => ({ ...old, assignees }));
  const setSpec = (next: SetStateAction<PostSpec>) => setDraft((old) => ({ ...old, spec: typeof next === 'function' ? next(old.spec) : next }));
  const [busy, setBusy] = useState(false), operation = useRef(false);
  const cancel = () => { if (!operation.current) { clearDraft(initial); onClose(); } };
  const placements = spec.placements;
  const catalogError = catalogRead.error;
  const loadCatalog = () => catalogRead.retry();
  const campaignPlacements =
    purpose !== "organic"
      ? s.data.campaigns.find((c) => c.id === campaign)?.requirements.execution_settings?.placements ?? null
      : null;
  const [error, setError] = useState<string | null>(null);
  // The phone follows the size chosen last, and falls back to the first one still chosen.
  const [looked, setLooked] = useState<string | null>(null);
  const chooseSpec = (next: PostSpec) => { const added = next.placements.find((key) => !placements.includes(key)); if (added) setLooked(added); setSpec(next); };
  const place = catalog.find((p) => p.key === looked && placements.includes(p.key)) ?? catalog.find((p) => placements.includes(p.key));
  const [owners, setOwners] = useState(false), ownersId = useId();
  // The button is in the bottom bar and the message above the form, so a refusal brings its message into view.
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => { if (error && !busy) top.current?.scrollIntoView?.({ block: 'center' }); }, [error, busy]);
  // With placements the format decides the type; the type picker remains only for the channel-only fallback.
  const typeId = catalog.length ? s.data.types.find((t) => t.key === FORMAT_TYPE[spec.format ?? "image"])?.id ?? "" : type;
  const specProblem = catalog.length ? formatProblem(placements, catalog, spec.format, spec.slides) : null;
  async function submit() {
    if (operation.current || !canCreate || !fence.current() || !catalogRead.data || !stepsRead.data) return false;
    setError(null);
    if (catalogError) {
      setError(s.text("تعذّر تحميل المنصات — أعد المحاولة قبل الإنشاء.", "Platforms could not be loaded — retry before creating."));
      return false;
    }
    if (
      !title.trim() ||
      !brief.trim() ||
      !typeId ||
      ((purpose === "paid" || purpose === "both") && !campaign) ||
      ((purpose === "organic" || purpose === "both") && !channels.length && !placements.length) ||
      (catalog.length > 0 && !placements.length)
    ) {
      setError(
        s.text(
          "أكمل العنوان والموجز والنوع والحملة أو قنوات النشر.",
          "Complete title, brief, type and campaign or publishing channels.",
        ),
      );
      return false;
    }
    if (specProblem) {
      setError(marketingErrorText(`MARKETING:${specProblem.code} ${specProblem.detail ?? ""}`, s.ar));
      return false;
    }
    operation.current = true; setBusy(true);
    try {
      // Placements decide the format, the required sizes and the publishing channels.
      const create = catalog.length
        ? (payload: Record<string, unknown>) => formApi.create({ ...payload, placements, format: spec.format, ...(spec.format === "carousel" ? { slides: spec.slides } : {}) })
        : (payload: Record<string, unknown>) => s.act("content_create", payload);
      const r = await create({
        id,
        title,
        content_type_id: typeId,
        project_id: project,
        campaign_id: campaign,
        purpose,
        brief,
        message,
        due_at: due ? new Date(due + ":00+03:00").toISOString() : null,
        target_publish_at: target
          ? new Date(target + ":00+03:00").toISOString()
          : null,
        channels: purpose === "paid" ? [] : channels,
        assignees,
      });
      fence.assert(); clearDraft(initial); await s.reload().catch(() => {}); fence.assert(); onClose();
      nav(s.href(`/m/content/${r.id}`)); return true;
    } catch (e) {
      if (fence.current()) setError(marketingSafeError(e, s.ar)); return false;
    } finally { operation.current = false; if (fence.current()) setBusy(false); }
  }
  const blocked = s.busy || busy || !canCreate || catalogRead.loading || stepsRead.loading || !catalogRead.data || !stepsRead.data;
  const heading = s.text("محتوى جديد", "New content"), cancelText = s.text("إلغاء", "Cancel"), createText = s.text("إنشاء وجدولة المهام", "Create & schedule tasks");
  const automatic = (assignment: string) => assignment === "pool" ? s.text("قائمة مفتوحة", "Open pool")
    : assignment === "specific" ? s.text("حسب المسار", "As set in the workflow") : s.text("تلقائي", "Automatic");
  // «Automatic for all 5 steps», or how many steps each way covers.
  const ways = new Map<string, number>();
  for (const step of workflowSteps) {
    const way = assignees[step.key] ? s.text("اخترته أنت", "Chosen by you") : automatic(step.assignment);
    ways.set(way, (ways.get(way) ?? 0) + 1);
  }
  const ownersLine = ways.size === 1
    ? s.text(`${[...ways.keys()][0]} لكل المراحل (${workflowSteps.length})`, `${[...ways.keys()][0]} for all ${workflowSteps.length} steps`)
    : [...ways].map(([way, n]) => `${way}: ${n}`).join(" · ");

  const form = (
    <div className="rq-new">
      <MarketingReadFeedback reads={[catalogRead, stepsRead]} /><div ref={top} className="rq-new__error"><ErrorNotice error={error} onClose={() => setError(null)} onRetry={async () => { if (!await submit()) throw new Error('content_retry_refused'); }} /></div>
      <fieldset className="marketing-form-fields" disabled={busy || s.busy || !canCreate || !catalogRead.data || !stepsRead.data}>
        <StudioColumns stickySide side={<RequestPreview place={place} title={title} paid={purpose === "paid"} />} main={<>
          <StudioCard level={2} title={s.text("ماذا", "What")}>
            <div className="rq-fields">
              <Field label={s.text("عنوان المحتوى", "Content title")} full>
                <input value={title} onChange={(e) => setTitle(e.target.value)} />
              </Field>
              <div className="rq-purpose full">
                <Field label={s.text("الغرض", "Purpose")}>
                  <select
                    value={purpose}
                    onChange={(e) => {
                      setPurpose(e.target.value);
                      if (e.target.value === "organic") setCampaign("");
                    }}
                  >
                    <option value="organic">{s.text("عضوي", "Organic")}</option>
                    <option value="paid">{s.text("إعلان مدفوع", "Paid")}</option>
                    <option value="both">{s.text("مدفوع وعضوي", "Paid & organic")}</option>
                  </select>
                </Field>
              </div>
              <SearchPicker label={s.text("المشروع", "Project")} noRecent value={project} placeholder={s.text("بلا مشروع", "No project")}
                options={[{ value: "", label: s.text("بلا مشروع", "No project") }, ...s.data.projects.map((p) => ({ value: p.id, label: p.project_name }))]}
                onChange={(next) => {
                  if (next === project) return;
                  setProject(next);
                  setCampaign("");
                }} />
              {purpose !== "organic" && (
                <SearchPicker label={s.text("الحملة المدفوعة", "Paid campaign")} noRecent value={campaign} placeholder={s.text("اختر الحملة", "Select a campaign")}
                  options={[{ value: "", label: s.text("اختر الحملة", "Select a campaign") }, ...s.data.campaigns.filter((c) => !project || c.project_id === project).map((c) => ({ value: c.id, label: c.name }))]}
                  onChange={(next) => {
                    if (next === campaign) return;
                    const chosen = s.data.campaigns.find((c) => c.id === next);
                    setCampaign(next);
                    setProject(chosen?.project_id ?? "");
                    // Paid content may only use the campaign's placements.
                    const allowed = chosen?.requirements.execution_settings?.placements;
                    if (allowed?.length) setSpec((current) => normalizeSpec({ ...current, placements: current.placements.filter((k) => allowed.includes(k)) }, catalog));
                  }} />
              )}
              <div className="rq-fields full">
                <Field label={s.text("الموجز", "Brief")}>
                  <textarea dir="auto" rows={3} value={brief} onChange={(e) => setBrief(e.target.value)} />
                </Field>
                <Field label={s.text("الرسالة المقصودة", "Intended message")}>
                  <textarea dir="auto" rows={3} value={message} onChange={(e) => setMessage(e.target.value)} />
                </Field>
              </div>
            </div>
          </StudioCard>
          <StudioCard level={2} title={s.text("أين", "Where")} label={s.text("المنصات والمواضع", "Platforms & placements")}>
            {campaignPlacements && catalog.length > 0 && <p className="rq-spec__line">{s.text("المدفوع يتبع مواضع قالب الحملة.", "Paid content follows the campaign preset's placements.")}</p>}
            {!catalog.length && !catalogError && (
              <Field label={s.text("نوع المحتوى", "Content type")}>
                <select value={type} onChange={(e) => setType(e.target.value)}>
                  {s.data.types.map((t) => (
                    <option key={t.id} value={t.id}>
                      {s.ar ? t.label_ar : t.label_en}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            {purpose !== "paid" && !catalog.length && !catalogError && (
              <Field label={s.text("القنوات المقصودة", "Intended channels")}>
                <div className="rq-channels">
                  {["instagram", "facebook", "tiktok", "snapchat", "youtube", "linkedin", "x"].map((p) => (
                    <MarketingTick key={p} label={<>{p}</>} checked={channels.includes(p)}
                      onChange={(e) => setChannels(e.target.checked ? [...channels, p] : channels.filter((c) => c !== p))} />
                  ))}
                </div>
              </Field>
            )}
            {catalogError && (
              <div className="app-notice danger" role="alert">
                <span>{s.text("تعذّر تحميل المنصات: ", "Platforms could not be loaded: ")}{catalogError}</span>{" "}
                <button type="button" className="app-btn" onClick={loadCatalog}>{s.text("أعد المحاولة", "Retry")}</button>
              </div>
            )}
            {catalog.length > 0 && <PostSpecEditor ar={s.ar} catalog={catalog} value={spec} onChange={chooseSpec} allowed={campaignPlacements} />}
          </StudioCard>
          <StudioCard level={2} title={s.text("متى ومن", "When and who")}>
            <div className="rq-fields">
              <Field label={s.text("موعد إنجاز المحتوى", "Content deadline")}>
                <input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />
              </Field>
              {purpose !== "paid" && (
                <Field label={s.text("موعد النشر المستهدف", "Target publication date")}
                  hint={s.text("للتخطيط؛ الجدولة الفعلية بعد الاعتماد.", "For planning; actual scheduling follows approval.")}>
                  <input type="datetime-local" value={target} onChange={(e) => setTarget(e.target.value)} />
                </Field>
              )}
            </div>
            <div className="rq-owners">
              <div className="rq-owners__line">
                <h3>{s.text("مسؤوليات الإنتاج", "Production owners")}</h3>
                {workflowSteps.length > 0 && <>
                  <span>{ownersLine}</span>
                  <button type="button" className="rq-owners__toggle" aria-expanded={owners} aria-controls={ownersId} onClick={() => setOwners(!owners)}>
                    {owners ? s.text("إخفاء", "Hide") : s.text("تغيير", "Change")}<ChevronDown aria-hidden="true" />
                  </button>
                </>}
              </div>
              <div id={ownersId} className="rq-owners__list" hidden={!owners && workflowSteps.length > 0}>
                <p className="rq-spec__line">
                  {s.text(
                    "المواعيد تُحسب رجوعاً من تاريخ النشر. اترك الاختيار تلقائياً ليُسند لصاحب أكبر طاقة متاحة.",
                    "Deadlines are counted back from the posting date. Leave it on automatic to assign whoever has the most free capacity.",
                  )}
                </p>
                <div className="rq-fields">
                  {workflowSteps.map((step) => (
                    <SearchPicker key={step.key} noRecent value={assignees[step.key] ?? ""} placeholder={automatic(step.assignment)}
                      label={`${s.ar ? step.name_ar : step.name_en}${step.role_name_en ? ` · ${s.ar ? step.role_name_ar : step.role_name_en}` : ""}`}
                      options={[{ value: "", label: automatic(step.assignment) }, ...s.data.people.map((p) => ({ value: p.id, label: s.personName(p.id) }))]}
                      onChange={(next) => setAssignees({ ...assignees, [step.key]: next })} />
                  ))}
                </div>
              </div>
            </div>
          </StudioCard>
        </>} />
      </fieldset>
    </div>
  );
  if (campaignId) return (
    <Modal wide title={heading} onClose={cancel} busy={busy} footer={<>
      <button className="app-btn" onClick={cancel}>{cancelText}</button>
      <button className="app-btn primary" disabled={blocked} onClick={() => void submit()}>{createText}</button>
    </>}>
      {form}
    </Modal>
  );
  const wait = s.text("انتظر حتى تكتمل العملية الحالية.", "Wait for the current operation to finish.");
  return (
    <TaskPage layout="form" title={heading} onClose={cancel} closeBlocked={busy || s.busy}
      primary={{
        label: createText, busy, onClick: () => { void submit(); },
        disabledReason: !blocked || busy ? undefined : s.text("أكمل الحقول المطلوبة قبل المتابعة.", "Complete the required fields before continuing."),
      }}
      secondaryButton={{ label: cancelText, onClick: cancel, disabledReason: busy || s.busy ? wait : undefined }}>
      {form}
    </TaskPage>
  );
}
