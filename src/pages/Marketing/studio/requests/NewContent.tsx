import { MarketingTick } from '../../StandardControls';
import { useContext, useRef } from 'react';
import { useHas } from '@/lib/access/useAccess';
import { useMarketingApi, useMarketingDraft, useMarketingRead, useMarketingFence, MarketingReadFeedback } from '../../MarketingFeedback';
import { marketingSafeError } from '../../MarketingFeedback';
import { useState, type SetStateAction } from "react";
import { useNavigate } from "react-router-dom";
import { marketingErrorText } from "@/lib/marketingOS/errors";
import { PostSpecEditor } from "../../PlacementPicker";
import { FORMAT_TYPE, formatProblem, normalizeSpec, type PostSpec } from "@/lib/marketingOS/formats";
import { useStudio, ErrorNotice } from "../../StudioWorkspace";
import { Field, Modal, MarketingFormApiContext, draftObject, draftText } from '../../StudioForms';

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
  return (
    <Modal
      wide
      title={s.text("محتوى جديد", "New content")}
      onClose={cancel}
      busy={busy}
      footer={
        <>
          <button className="app-btn" onClick={cancel}>
            {s.text("إلغاء", "Cancel")}
          </button>
          <button
            className="app-btn primary"
            disabled={s.busy || busy || !canCreate || catalogRead.loading || stepsRead.loading || !catalogRead.data || !stepsRead.data}
            onClick={() => void submit()}
          >
            {s.text("إنشاء وجدولة المهام", "Create & schedule tasks")}
          </button>
        </>
      }
    >
      <MarketingReadFeedback reads={[catalogRead, stepsRead]} /><ErrorNotice error={error} onClose={() => setError(null)} onRetry={async () => { if (!await submit()) throw new Error('content_retry_refused'); }} />
      <fieldset className="marketing-form-fields" disabled={busy || s.busy || !canCreate || !catalogRead.data || !stepsRead.data}>
      <div className="app-fields">
        <Field label={s.text("عنوان المحتوى", "Content title")} full>
          <input value={title} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <Field label={s.text("المشروع", "Project")}>
          <select
            value={project}
            onChange={(e) => {
              setProject(e.target.value);
              setCampaign("");
            }}
          >
            <option value="">{s.text("بلا مشروع", "No project")}</option>
            {s.data.projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.project_name}
              </option>
            ))}
          </select>
        </Field>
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
            <option value="both">
              {s.text("مدفوع وعضوي", "Paid & organic")}
            </option>
          </select>
        </Field>
        {purpose !== "organic" && (
          <Field label={s.text("الحملة المدفوعة", "Paid campaign")}>
            <select
              value={campaign}
              onChange={(e) => {
                const chosen = s.data.campaigns.find((c) => c.id === e.target.value);
                setCampaign(e.target.value);
                setProject(chosen?.project_id ?? "");
                // Paid content may only use the campaign's placements.
                const allowed = chosen?.requirements.execution_settings?.placements;
                if (allowed?.length) setSpec((current) => normalizeSpec({ ...current, placements: current.placements.filter((k) => allowed.includes(k)) }, catalog));
              }}
            >
              <option value="">
                {s.text("اختر الحملة", "Select a campaign")}
              </option>
              {s.data.campaigns
                .filter((c) => !project || c.project_id === project)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </select>
          </Field>
        )}
        <Field label={s.text("الموجز", "Brief")} full>
          <textarea value={brief} onChange={(e) => setBrief(e.target.value)} />
        </Field>
        <Field label={s.text("الرسالة المقصودة", "Intended message")} full>
          <textarea
            value={message}
            onChange={(e) => setMessage(e.target.value)}
          />
        </Field>
        <Field label={s.text("موعد إنجاز المحتوى", "Content deadline")}>
          <input
            type="datetime-local"
            value={due}
            onChange={(e) => setDue(e.target.value)}
          />
        </Field>
        {purpose !== "paid" && (
          <>
            <Field
              label={s.text("موعد النشر المستهدف", "Target publication date")}
              hint={s.text(
                "للتخطيط؛ الجدولة الفعلية بعد الاعتماد.",
                "For planning; actual scheduling follows approval.",
              )}
            >
              <input
                type="datetime-local"
                value={target}
                onChange={(e) => setTarget(e.target.value)}
              />
            </Field>
            {!catalog.length && !catalogError && (
            <Field label={s.text("القنوات المقصودة", "Intended channels")} full>
              <div className="app-meta-row">
                {[
                  "instagram",
                  "facebook",
                  "tiktok",
                  "snapchat",
                  "youtube",
                  "linkedin",
                  "x",
                ].map((p) => (
                  <div className="app-check" key={p}>
                    <MarketingTick label={<>{p}</>} checked={channels.includes(p)} onChange={(e) =>
                        setChannels(
                          e.target.checked
                            ? [...channels, p]
                            : channels.filter((c) => c !== p),
                        )
                      } />

                  </div>
                ))}
              </div>
            </Field>
            )}
          </>
        )}
        {catalogError && (
          <Field full label={s.text("المنصات والمواضع", "Platforms & placements")}>
            <div className="app-notice danger" role="alert">
              <span>{s.text("تعذّر تحميل المنصات: ", "Platforms could not be loaded: ")}{catalogError}</span>{" "}
              <button type="button" className="app-btn" onClick={loadCatalog}>{s.text("أعد المحاولة", "Retry")}</button>
            </div>
          </Field>
        )}
        {catalog.length > 0 && (
          <Field full label={s.text("المنصات والمواضع", "Platforms & placements")} hint={campaignPlacements ? s.text("المدفوع يتبع مواضع قالب الحملة.", "Paid content follows the campaign preset's placements.") : undefined}>
            <PostSpecEditor ar={s.ar} catalog={catalog} value={spec} onChange={setSpec} allowed={campaignPlacements} />
          </Field>
        )}
      </div>
      <div className="app-divider" />
      <h3 className="app-panel-title">
        {s.text("مسؤوليات الإنتاج", "Production owners")}
      </h3>
      <p className="app-muted">
        {s.text(
          "المواعيد تُحسب رجوعاً من تاريخ النشر. اترك الاختيار تلقائياً ليُسند لصاحب أكبر طاقة متاحة.",
          "Deadlines are counted back from the posting date. Leave it on automatic to assign whoever has the most free capacity.",
        )}
      </p>
      <div className="app-fields">
        {workflowSteps.map((step) => (
          <Field label={`${s.ar ? step.name_ar : step.name_en}${step.role_name_en ? ` · ${s.ar ? step.role_name_ar : step.role_name_en}` : ""}`} key={step.key}>
            <select
              value={assignees[step.key] ?? ""}
              onChange={(e) =>
                setAssignees({ ...assignees, [step.key]: e.target.value })
              }
            >
              <option value="">
                {step.assignment === "pool"
                  ? s.text("قائمة مفتوحة", "Open pool")
                  : step.assignment === "specific"
                    ? s.text("حسب المسار", "As set in the workflow")
                    : s.text("تلقائي", "Automatic")}
              </option>
              {s.data.people.map((p) => (
                <option value={p.id} key={p.id}>
                  {s.personName(p.id)}
                </option>
              ))}
            </select>
          </Field>
        ))}
      </div>
      </fieldset>
    </Modal>
  );
}
