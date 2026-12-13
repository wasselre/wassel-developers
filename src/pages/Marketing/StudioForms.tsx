import { MultiSelectField } from '@/components/ui/standard/SelectField';
import { Tick } from '@/components/ui/standard/Field';
import { canonicalPlacements, campaignPlacementOptions, placementName, togglePlacement, videoOnly } from '@/lib/marketingOS/campaignPlacements';
import { createContext, useContext } from 'react';
import { useHas } from '@/lib/access/useAccess';
import { useMarketingApi, useMarketingDraft, useMarketingRead, useMarketingFence, MarketingReadFeedback } from './MarketingFeedback';
import { marketingSafeError } from './MarketingFeedback';
import { isValidElement, useState, type ReactElement, type ReactNode } from "react";
import { Check, ChevronLeft, ChevronRight } from "lucide-react";
import { createPortal } from 'react-dom';
import { Overlay, useOverlayContext } from '@/components/ui/standard/Overlay';
import { MarketingFieldControl, standardMarketingFooter } from './StandardControls';
import { useNavigate } from "react-router-dom";
import { loadDefaultWorkflowSteps } from "@/lib/access/client";
import { createPlacedContent, loadPlacements, previewBatch, createBatch, loadBatches, undoBatch, type Placement } from "@/lib/marketingOS/planning";
import { type CampaignSettings, type Preset } from "@/lib/marketingOS/app";
import { useStudio, ErrorNotice, Money, currencyLabel } from "./StudioWorkspace";

export interface MarketingFormApi { placements: typeof loadPlacements; steps: typeof loadDefaultWorkflowSteps; create: typeof createPlacedContent; previewBatch: typeof previewBatch; createBatch: typeof createBatch; batches: typeof loadBatches; undoBatch: typeof undoBatch }
export const MarketingFormApiContext = createContext<MarketingFormApi>({ placements: loadPlacements, steps: loadDefaultWorkflowSteps, create: createPlacedContent, previewBatch, createBatch, batches: loadBatches, undoBatch });
export const draftText = (value: unknown, fallback = '') => typeof value === 'string' ? value : fallback;
export const draftObject = (value: unknown): Record<string, unknown> => value && typeof value === 'object' ? value as Record<string, unknown> : {};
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
