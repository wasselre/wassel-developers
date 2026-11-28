import { MultiSelectField } from '@/components/ui/standard/SelectField';
import { MarketingTick } from './StandardControls';
import { Tick } from '@/components/ui/standard/Field';
import { canonicalPlacements, campaignPlacementOptions, placementName, togglePlacement, videoOnly } from '@/lib/marketingOS/campaignPlacements';
import { createContext, useContext, useRef } from 'react';
import { useHas } from '@/lib/access/useAccess';
import { useMarketingApi, useMarketingDraft, useMarketingRead, useMarketingFence, MarketingReadFeedback } from './MarketingFeedback';
import { marketingSafeError } from './MarketingFeedback';
import {
  isValidElement,
  useState,
  type ReactElement,
  type ReactNode,
  type SetStateAction,
} from "react";
import { Check, ChevronLeft, ChevronRight } from "lucide-react";
import { createPortal } from 'react-dom';
import { Overlay, useOverlayContext } from '@/components/ui/standard/Overlay';
import { MarketingFieldControl, standardMarketingFooter } from './StandardControls';
import { useNavigate } from "react-router-dom";
import { loadDefaultWorkflowSteps } from "@/lib/access/client";
import { createPlacedContent, loadPlacements, previewBatch, createBatch, loadBatches, undoBatch, type Placement } from "@/lib/marketingOS/planning";
import { marketingErrorText } from "@/lib/marketingOS/errors";
import { PostSpecEditor } from "./PlacementPicker";
import { FORMAT_TYPE, formatProblem, normalizeSpec, type PostSpec } from "@/lib/marketingOS/formats";
import {
  type CampaignSettings,
  type Preset,
} from "@/lib/marketingOS/app";
import { useStudio, ErrorNotice, Money, currencyLabel } from "./StudioWorkspace";

export interface MarketingFormApi { placements: typeof loadPlacements; steps: typeof loadDefaultWorkflowSteps; create: typeof createPlacedContent; previewBatch: typeof previewBatch; createBatch: typeof createBatch; batches: typeof loadBatches; undoBatch: typeof undoBatch }
export const MarketingFormApiContext = createContext<MarketingFormApi>({ placements: loadPlacements, steps: loadDefaultWorkflowSteps, create: createPlacedContent, previewBatch, createBatch, batches: loadBatches, undoBatch });
const draftText = (value: unknown, fallback = '') => typeof value === 'string' ? value : fallback;
const draftObject = (value: unknown): Record<string, unknown> => value && typeof value === 'object' ? value as Record<string, unknown> : {};
function campaignDraftSettings(value: unknown, initial: CampaignSettings): CampaignSettings {
  const row = draftObject(value), finite = (key: string, fallback: number) => typeof row[key] === 'number' && Number.isFinite(row[key]) ? row[key] as number : fallback;
  return { objective: draftText(row.objective, initial.objective), audience: draftText(row.audience, initial.audience), daily_budget: finite('daily_budget', initial.daily_budget),
    placements: Array.isArray(row.placements) ? canonicalPlacements(row.placements) : canonicalPlacements(initial.placements), destination: draftText(row.destination, initial.destination),
    ...(typeof row.lifetime_budget === 'number' && Number.isFinite(row.lifetime_budget) ? { lifetime_budget: row.lifetime_budget } : {}),
    ...(typeof row.destination_url === 'string' ? { destination_url: row.destination_url } : {}), ...(typeof row.creation_status === 'string' ? { creation_status: row.creation_status } : {}) };
}

/** A stored preset's settings with catalogue placement keys (an older preset may carry a retired key). */
const presetSettings = (settings: CampaignSettings): CampaignSettings => ({ ...settings, placements: canonicalPlacements(settings.placements) });

function ModalContents({ children, footer, busy }: { children: ReactNode; footer?: ReactNode; busy: boolean }) {
  const overlay = useOverlayContext();
  const { text } = useStudio();
  return <>
    <fieldset className="app-marketing marketing-modal-content" disabled={busy}>{children}</fieldset>
    {footer && overlay?.actionsElement && !overlay.activeLayerId && createPortal(
      <div className="app-marketing marketing-modal-actions">{standardMarketingFooter(footer, busy, text('أكمل الحقول المطلوبة قبل المتابعة.', 'Complete the required fields before continuing.'))}</div>, overlay.actionsElement)}
  </>;
}
export function Modal({ title, children, footer, onClose, wide = false, busy: pending = false }: {
  title: string; children: ReactNode; footer?: ReactNode; onClose: () => void; wide?: boolean; busy?: boolean;
}) {
  const studio = useStudio(), busy = pending || studio.busy;
  return <Overlay open title={title} onClose={onClose} size={wide ? 'wide' : 'default'} phonePresentation={wide ? 'full-screen' : 'sheet'}
    closeBlocked={busy} closeDisabledReason={busy ? studio.text('انتظر حتى تكتمل العملية الحالية.', 'Wait for the current operation to finish.') : undefined}>
    <ModalContents footer={footer} busy={Boolean(busy)}>{children}</ModalContents>
  </Overlay>;
}
export function Field({
  label,
  children,
  full = false,
  hint,
  error,
}: {
  label: string;
  children: ReactNode;
  full?: boolean;
  hint?: string;
  error?: string;
}) {
  const standard = isValidElement(children) && children.type === MultiSelectField;
  const control = isValidElement(children) && typeof children.type === 'string' && ['input', 'select', 'textarea'].includes(children.type);
  return <div className={`marketing-standard-field${full ? ' full' : ''}`}>
    {control ? <MarketingFieldControl label={label} child={children as ReactElement} hint={hint} error={error} />
      : <>{!standard && <span className="marketing-standard-field__label">{label}</span>}{children}{hint && <p className="marketing-field-support">{hint}</p>}{error && <p className="marketing-field-support__error" role="alert">{error}</p>}</>}
  </div>;
}

export function SettingsFields({
  settings,
  setSettings,
}: {
  settings: CampaignSettings;
  setSettings: (v: CampaignSettings) => void;
}) {
  const { text, currency, ar } = useStudio();
  const formApi = useMarketingApi(useContext(MarketingFormApiContext));
  const catalogRead = useMarketingRead(() => formApi.placements());
  const set = (key: keyof CampaignSettings, value: unknown) =>
    setSettings({ ...settings, [key]: value });
  return (
    <div className="app-fields">
      <Field label={text("الهدف", "Objective")}>
        <select
          value={settings.objective}
          onChange={(e) => set("objective", e.target.value)}
        >
          {[
            ["leads", "عملاء محتملون", "Leads"],
            ["awareness", "وعي", "Awareness"],
            ["traffic", "زيارات", "Traffic"],
            ["sales", "مبيعات", "Sales"],
          ].map(([v, a, en]) => (
            <option key={v} value={v}>
              {text(a!, en!)}
            </option>
          ))}
        </select>
      </Field>
      <Field label={`${text("الميزانية اليومية", "Daily budget")} (${currencyLabel(currency, ar)})`}>
        <input
          type="number"
          min="1"
          required
          value={settings.daily_budget}
          onChange={(e) => set("daily_budget", Number(e.target.value))}
        />
      </Field>
      <Field
        label={text("الجمهور", "Audience")}
        full
        hint={text(
          "حدد الموقع والاهتمامات أو الجمهور المحفوظ.",
          "Describe location, interests or your saved audience.",
        )}
      >
        <textarea
          value={settings.audience}
          onChange={(e) => set("audience", e.target.value)}
        />
      </Field>
      <Field label={text("وجهة الإعلان", "Destination")}>
        <select
          value={settings.destination}
          onChange={(e) => set("destination", e.target.value)}
        >
          <option value="instant_form">
            {text("نموذج فوري", "Instant form")}
          </option>
          <option value="website">{text("الموقع", "Website")}</option>
          <option value="profile">{text("الحساب", "Profile")}</option>
          <option value="whatsapp">WhatsApp</option>
        </select>
      </Field>
      <Field label={text("رابط الوجهة", "Destination URL")}>
        <input
          type="url"
          value={settings.destination_url ?? ""}
          onChange={(e) => set("destination_url", e.target.value)}
          placeholder="https://"
        />
      </Field>
      <Field label={text("المواضع", "Placements")} full
        hint={text("محتوى الحملة المدفوع يستخدم هذه المواضع فقط.", "The campaign's paid content can use only these placements.")}>
        <MarketingReadFeedback reads={[catalogRead]} />
        {catalogRead.data && <CampaignPlacementTicks catalog={catalogRead.data} value={settings.placements} ar={ar}
          onChange={(placements) => set("placements", placements)} />}
      </Field>
    </div>
  );
}
/** The catalogue's Instagram and Facebook placements as ticks, named in the person's language. */
export function CampaignPlacementTicks({ catalog, value, onChange, ar }: {
  catalog: readonly Placement[]; value: readonly string[]; onChange: (next: string[]) => void; ar: boolean;
}) {
  return (
    <div className="app-meta-row">
      {campaignPlacementOptions(catalog, value).map((p) => (
        <div className="app-check" key={p.key}>
          <Tick className="marketing-standard-tick" label={placementName(p, ar)} description={videoOnly(p) ? (ar ? "فيديو فقط" : "Video only") : undefined}
            checked={value.includes(p.key)} onChange={(on) => onChange(togglePlacement(value, p.key, on))} />
        </div>
      ))}
    </div>
  );
}
export function NewCampaign({ onClose }: { onClose: () => void }) {
  const s = useStudio();
  const nav = useNavigate(), fence = useMarketingFence();
  const [stage, setStage] = useState(0);
  const canCreate = useHas('marketing', 'campaigns.manage');
  const [initial] = useState(() => ({ name: '', project: s.project, presetId: s.data.presets[0]?.id ?? '', settings: presetSettings(s.data.presets[0]?.settings ?? { objective: 'leads', audience: '', daily_budget: 100, placements: [], destination: 'instant_form' }), start: '', end: '', id: String(crypto.randomUUID()) }));
  const [draft, setDraft, clearDraft] = useMarketingDraft('marketing-new-campaign', initial, { ready: true, canEdit: canCreate, version: 'new-campaign', clean: (value) => {
    const row = draftObject(value); return { name: draftText(row.name), project: s.data.projects.some((item) => item.id === row.project) ? String(row.project) : '', presetId: s.data.presets.some((item) => item.id === row.presetId) ? String(row.presetId) : '', settings: campaignDraftSettings(row.settings, initial.settings), start: draftText(row.start), end: draftText(row.end), id: typeof row.id === 'string' && /^[0-9a-f-]{36}$/i.test(row.id) ? row.id : initial.id };
  } });
  const { name, project, presetId, settings, start, end, id } = draft;
  const setName = (name: string) => setDraft((old) => ({ ...old, name }));
  const setProject = (project: string) => setDraft((old) => ({ ...old, project }));
  const setPresetId = (presetId: string) => setDraft((old) => ({ ...old, presetId }));
  const setSettings = (settings: CampaignSettings) => setDraft((old) => ({ ...old, settings }));
  const setStart = (start: string) => setDraft((old) => ({ ...old, start }));
  const setEnd = (end: string) => setDraft((old) => ({ ...old, end }));
  const [error, setError] = useState<string | null>(null);
  const [saveFailure, setSaveFailure] = useState<string | null>(null);
  const cancel = () => { clearDraft(initial); onClose(); };
  const next = () => {
    setError(null);
    if (stage === 0 && (!project || !presetId)) {
      setError(
        s.text(
          "اختر المشروع والقالب أولاً.",
          "Choose a project and preset first.",
        ),
      );
      return;
    }
    if (
      stage === 1 &&
      (!name.trim() ||
        settings.daily_budget <= 0 ||
        !settings.placements.length ||
        (start && end && end < start) ||
        (settings.destination === "website" && !settings.destination_url))
    ) {
      setError(
        s.text(
          "أكمل الاسم والميزانية والمواضع، وتحقق من التاريخ ورابط الوجهة.",
          "Complete the name, budget and placements, and check dates and destination URL.",
        ),
      );
      return;
    }
    setStage(stage + 1);
  };
  async function submit() {
    if (!fence.current() || !canCreate || s.busy) return false;
    if (!s.data.projects.some((item) => item.id === project) || !s.data.presets.some((item) => item.id === presetId) || !name.trim() || !Number.isFinite(settings.daily_budget) || settings.daily_budget <= 0 || !settings.placements.length || (start && end && end < start) || (settings.destination === 'website' && !settings.destination_url)) {
      setError(s.text('راجع المشروع والقالب والحقول المطلوبة قبل الإنشاء.', 'Review the project, preset and required fields before creating.')); return false;
    }
    setError(null);
    try {
      const r = await s.act("campaign_create", {
        id,
        name,
        project_id: project,
        preset_id: presetId,
        settings,
        starts_on: start,
        ends_on: end,
        confirmed: true,
      });
      fence.assert(); clearDraft(initial); onClose();
      nav(s.href(`/m/campaigns/${r.id}`)); return true;
    } catch (e) {
      if (fence.current()) setSaveFailure(marketingSafeError(e, s.ar)); return false;
    }
  }
  return (
    <Modal
      title={s.text("حملة جديدة", "New campaign")}
      onClose={cancel}
      footer={
        <>
          <button
            className="app-btn"
            disabled={s.busy}
            onClick={() => (stage ? setStage(stage - 1) : cancel())}
          >
            {stage ? s.text("السابق", "Back") : s.text("إلغاء", "Cancel")}
          </button>
          {stage < 2 ? (
            <button className="app-btn primary" onClick={next}>
              {s.text("التالي", "Continue")}
              {s.ar ? <ChevronLeft size={16} /> : <ChevronRight size={16} />}
            </button>
          ) : (
            <button
              className="app-btn primary"
              disabled={s.busy}
              onClick={() => void submit()}
            >
              <Check size={16} />
              {s.busy
                ? s.text("جارٍ الحفظ…", "Saving…")
                : s.text("تأكيد وإنشاء الحملة", "Confirm & create campaign")}
            </button>
          )}
        </>
      }
    >
      <div className="app-stage-track">
        {[
          s.text("المشروع والقالب", "Project & preset"),
          s.text("الإعدادات", "Settings"),
          s.text("مراجعة وتأكيد", "Review & confirm"),
        ].map((x, i) => (
          <div
            key={x}
            className={i === stage ? "active" : i < stage ? "done" : ""}
          >
            {x}
          </div>
        ))}
      </div>
      <ErrorNotice error={error} onClose={() => setError(null)} />
      <ErrorNotice error={saveFailure} onClose={() => setSaveFailure(null)} onRetry={stage === 2 ? async () => { if (!await submit()) throw new Error('campaign_retry_refused'); } : undefined} />
      {stage === 0 ? (
        <div className="app-fields">
          <Field label={s.text("المشروع", "Project")} full>
            <select
              value={project}
              onChange={(e) => setProject(e.target.value)}
            >
              <option value="">
                {s.text("اختر مشروعاً", "Select a project")}
              </option>
              {s.data.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.project_name}
                </option>
              ))}
            </select>
          </Field>
          {!s.data.projects.length && (
            <div className="app-notice">
              {s.text(
                "أضف مشروع الشركة في قسم المشاريع أولاً، ثم يمكنك ربط الحملة به.",
                "Add your company project in Projects first, then link its campaign here.",
              )}
            </div>
          )}
          <Field label={s.text("القالب المحفوظ", "Saved preset")} full>
            <select
              value={presetId}
              onChange={(e) => {
                setPresetId(e.target.value);
                const p = s.data.presets.find((x) => x.id === e.target.value);
                if (p) setSettings(presetSettings(p.settings));
              }}
            >
              {s.data.presets.map((p) => (
                <option value={p.id} key={p.id}>
                  {s.ar ? p.name_ar : p.name_en}
                </option>
              ))}
            </select>
          </Field>
          <p className="app-sidebar-note">
            {s.text(
              "القالب نقطة بداية؛ يمكنك تعديل إعدادات هذه الحملة قبل التأكيد.",
              "A preset is your starting point. Adjust this campaign before confirming.",
            )}
          </p>
        </div>
      ) : stage === 1 ? (
        <>
          <div className="app-fields">
            <Field label={s.text("اسم الحملة", "Campaign name")} full>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
            <Field label={s.text("تاريخ البداية", "Start date")}>
              <input
                type="date"
                value={start}
                onChange={(e) => setStart(e.target.value)}
              />
            </Field>
            <Field label={s.text("تاريخ النهاية", "End date")}>
              <input
                type="date"
                value={end}
                min={start}
                onChange={(e) => setEnd(e.target.value)}
              />
            </Field>
          </div>
          <div className="app-divider" />
          <SettingsFields settings={settings} setSettings={setSettings} />
        </>
      ) : (
        <div className="app-stack">
          <h3>{name}</h3>
          <dl className="app-details">
            <div>
              <dt>{s.text("المشروع", "Project")}</dt>
              <dd>{s.projectName(project)}</dd>
            </div>
            <div>
              <dt>{s.text("الميزانية اليومية", "Daily budget")}</dt>
              <dd>
                <Money value={settings.daily_budget} />
              </dd>
            </div>
            <div>
              <dt>{s.text("الهدف", "Objective")}</dt>
              <dd>{settings.objective}</dd>
            </div>
            <div>
              <dt>{s.text("التواريخ", "Dates")}</dt>
              <dd>
                {start || "—"} → {end || "—"}
              </dd>
            </div>
          </dl>
          <div className="app-notice">
            {s.text(
                "ستُحفظ الحملة محلياً. بعد الحفظ يمكنك فتحها وإنشاء حملة متوقفة في Meta بشكل مستقل. لن تُرسل الميزانية أو تُنشأ مجموعات إعلانات أو إعلانات، ولن يبدأ إنفاق.",
                "This saves the campaign locally. Open it afterward to explicitly create a paused campaign in Meta. Budgets, ad sets and ads are not sent or created, and spending does not begin.",
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
export function PresetEditor({
  preset,
  onClose,
}: {
  preset?: Preset;
  onClose: () => void;
}) {
  const s = useStudio();
  const canEdit = useHas('marketing', 'campaigns.manage');
  const fence = useMarketingFence();
  const currentPreset = preset ? s.data.presets.find((item) => item.id === preset.id) : undefined;
  const initial = { ar: currentPreset?.name_ar ?? '', en: currentPreset?.name_en ?? '', settings: currentPreset ? presetSettings(currentPreset.settings) : { objective: 'leads', audience: '', daily_budget: 100, placements: ['instagram_feed', 'facebook_feed'], destination: 'instant_form' } };
  const [draft, setDraft, clearDraft] = useMarketingDraft(`marketing-preset:${preset?.id ?? 'new'}`, initial, { ready: !preset || Boolean(currentPreset), canEdit, version: JSON.stringify(initial), clean: (value) => {
    const row = draftObject(value); return { ar: draftText(row.ar), en: draftText(row.en), settings: campaignDraftSettings(row.settings, initial.settings) };
  } });
  const [error, setError] = useState<string | null>(null);
  const cancel = () => { clearDraft(initial); onClose(); };
  const submit = async () => {
    if (!fence.current() || !canEdit || s.busy || !draft.ar.trim() || !draft.en.trim() || (preset && !currentPreset)) return false;
    setError(null);
    try {
      await s.act('preset_save', { id: preset?.id, name_ar: draft.ar, name_en: draft.en, settings: draft.settings });
      fence.assert(); clearDraft(initial); onClose(); return true;
    } catch (reason) { if (fence.current()) setError(marketingSafeError(reason, s.ar)); return false; }
  };
  return <Modal title={s.text('قالب الحملة', 'Campaign preset')} onClose={cancel}
    footer={<><button className="app-btn" onClick={cancel}>{s.text('إلغاء', 'Cancel')}</button><button className="app-btn primary" disabled={s.busy || !canEdit || !draft.ar.trim() || !draft.en.trim() || Boolean(preset && !currentPreset)} onClick={() => void submit()}>{s.text('حفظ القالب', 'Save preset')}</button></>}>
    <ErrorNotice error={error} onClose={() => setError(null)} onRetry={async () => { if (!await submit()) throw new Error('preset_retry_refused'); }} />
    <fieldset className="marketing-form-fields" disabled={!canEdit || Boolean(preset && !currentPreset)}>
      <div className="app-fields">
        <Field label={s.text('الاسم بالعربية', 'Arabic name')}><input value={draft.ar} onChange={(e) => setDraft((old) => ({ ...old, ar: e.target.value }))} /></Field>
        <Field label={s.text('الاسم بالإنجليزية', 'English name')}><input value={draft.en} onChange={(e) => setDraft((old) => ({ ...old, en: e.target.value }))} /></Field>
      </div><div className="app-divider" /><SettingsFields settings={draft.settings} setSettings={(settings) => setDraft((old) => ({ ...old, settings }))} />
    </fieldset>
  </Modal>;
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
