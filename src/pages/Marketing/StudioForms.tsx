import {
  cloneElement,
  isValidElement,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { X, Check, ChevronLeft, ChevronRight } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { loadDefaultWorkflowSteps, type WorkflowStepSummary } from "@/lib/access/client";
import { createPlacedContent, loadPlacements, type Placement } from "@/lib/marketingOS/planning";
import { marketingErrorText } from "@/lib/marketingOS/errors";
import { PostSpecEditor } from "./PlacementPicker";
import { FORMAT_TYPE, formatProblem, normalizeSpec, type PostSpec } from "@/lib/marketingOS/formats";
import {
  type CampaignSettings,
  type Preset,
} from "@/lib/marketingOS/app";
import { useStudio, ErrorNotice, Money, currencyLabel } from "./StudioWorkspace";

export function Modal({
  title,
  children,
  footer,
  onClose,
  wide = false,
}: {
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  onClose: () => void;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const { text } = useStudio();
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const element = ref.current;
    const focusables = () =>
      Array.from(
        element?.querySelectorAll<HTMLElement>(
          'button:not(:disabled),a[href],input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex="0"]',
        ) ?? [],
      );
    focusables()[0]?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeRef.current();
      }
      if (e.key === "Tab") {
        const els = focusables(),
          first = els[0],
          last = els[els.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    };
    element?.addEventListener("keydown", key);
    const old = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      element?.removeEventListener("keydown", key);
      document.body.style.overflow = old;
      before?.focus();
    };
  }, []);
  return (
    <div className="app-modal-backdrop">
      <div
        ref={ref}
        className={`app-modal ${wide ? "wide" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="app-modal-header">
          <h3>{title}</h3>
          <button
            className="app-btn icon"
            onClick={onClose}
            aria-label={text("إغلاق", "Close")}
          >
            <X size={18} />
          </button>
        </div>
        <div className="app-modal-body">{children}</div>
        {footer && <div className="app-modal-footer">{footer}</div>}
      </div>
    </div>
  );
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
  const id = useId();
  const control =
    isValidElement(children) &&
    typeof children.type === "string" &&
    ["input", "select", "textarea"].includes(children.type);
  return (
    <div className={`app-field ${full ? "full" : ""}`}>
      <label htmlFor={control ? id : undefined}>{label}</label>
      {control
        ? cloneElement(children as ReactElement<{ id?: string; "aria-describedby"?: string }>, { id, ...(error ? { "aria-describedby": `${id}-error` } : {}) })
        : children}
      {hint && <small>{hint}</small>}
      {error && <small id={`${id}-error`} role="alert">{error}</small>}
    </div>
  );
}
export function SettingsFields({
  settings,
  setSettings,
}: {
  settings: CampaignSettings;
  setSettings: (v: CampaignSettings) => void;
}) {
  const { text, currency, ar } = useStudio();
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
      <Field label={text("المواضع", "Placements")} full>
        <div className="app-meta-row">
          {[
            "facebook_feed",
            "instagram_feed",
            "instagram_reels",
            "instagram_stories",
          ].map((p) => (
            <label className="app-check" key={p}>
              <input
                type="checkbox"
                checked={settings.placements.includes(p)}
                onChange={(e) =>
                  set(
                    "placements",
                    e.target.checked
                      ? [...settings.placements, p]
                      : settings.placements.filter((x) => x !== p),
                  )
                }
              />
              {p.replace(/_/g, " ")}
            </label>
          ))}
        </div>
      </Field>
    </div>
  );
}
export function NewCampaign({ onClose }: { onClose: () => void }) {
  const s = useStudio();
  const nav = useNavigate();
  const [stage, setStage] = useState(0);
  const [name, setName] = useState("");
  const [project, setProject] = useState(s.project);
  const [presetId, setPresetId] = useState(s.data.presets[0]?.id ?? "");
  const [settings, setSettings] = useState<CampaignSettings>({
    ...(s.data.presets[0]?.settings ?? {
      objective: "leads",
      audience: "",
      daily_budget: 100,
      placements: [],
      destination: "instant_form",
    }),
  });
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [id] = useState(() => crypto.randomUUID());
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
      onClose();
      nav(s.href(`/m/campaigns/${r.id}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }
  return (
    <Modal
      title={s.text("حملة جديدة", "New campaign")}
      onClose={onClose}
      footer={
        <>
          <button
            className="app-btn"
            disabled={s.busy}
            onClick={() => (stage ? setStage(stage - 1) : onClose())}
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
      <ErrorNotice error={error} />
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
                if (p) setSettings({ ...p.settings });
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
  const [ar, setAr] = useState(preset?.name_ar ?? "");
  const [en, setEn] = useState(preset?.name_en ?? "");
  const [settings, setSettings] = useState<CampaignSettings>(
    preset?.settings ?? {
      objective: "leads",
      audience: "",
      daily_budget: 100,
      placements: ["instagram_feed", "facebook_feed"],
      destination: "instant_form",
    },
  );
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal
      title={s.text("قالب الحملة", "Campaign preset")}
      onClose={onClose}
      footer={
        <button
          className="app-btn primary"
          disabled={s.busy || !ar.trim() || !en.trim()}
          onClick={async () => {
            try {
              await s.act("preset_save", {
                id: preset?.id,
                name_ar: ar,
                name_en: en,
                settings,
              });
              onClose();
            } catch (e) {
              setError(e instanceof Error ? e.message : String(e));
            }
          }}
        >
          {s.text("حفظ القالب", "Save preset")}
        </button>
      }
    >
      <ErrorNotice error={error} />
      <div className="app-fields">
        <Field label={s.text("الاسم بالعربية", "Arabic name")}>
          <input value={ar} onChange={(e) => setAr(e.target.value)} />
        </Field>
        <Field label={s.text("الاسم بالإنجليزية", "English name")}>
          <input value={en} onChange={(e) => setEn(e.target.value)} />
        </Field>
      </div>
      <div className="app-divider" />
      <SettingsFields settings={settings} setSettings={setSettings} />
    </Modal>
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
  const [title, setTitle] = useState("");
  const [type, setType] = useState(
    s.data.types.find((t) => t.key === "post")?.id ?? "",
  );
  const [project, setProject] = useState(linked?.project_id ?? s.project);
  const [purpose, setPurpose] = useState(campaignId ? "paid" : "organic");
  const [campaign, setCampaign] = useState(campaignId ?? "");
  const [brief, setBrief] = useState("");
  const [message, setMessage] = useState("");
  const [due, setDue] = useState("");
  const [target, setTarget] = useState("");
  const [channels, setChannels] = useState(["instagram", "facebook"]);
  // Empty = the step's own rule from the workspace workflow (automatic by
  // free capacity unless the workflow says otherwise). Keyed by step.
  const [assignees, setAssignees] = useState<Record<string, string>>({});
  const [workflowSteps, setWorkflowSteps] = useState<WorkflowStepSummary[]>([]);
  const [catalog, setCatalog] = useState<Placement[]>([]);
  // Platforms, then placements; the format follows (and with it the content type).
  const [spec, setSpec] = useState<PostSpec>({ placements: ["instagram_feed", "facebook_feed"], format: "image" });
  const placements = spec.placements;
  // A failed load must not fall back to creating content without placements
  // (that skips the size rules); it is shown, retried, and blocks creation.
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const loadCatalog = () => {
    setCatalogError(null);
    void loadPlacements().then(setCatalog).catch((e) => setCatalogError(marketingErrorText(e, s.ar)));
  };
  useEffect(() => {
    void loadDefaultWorkflowSteps("marketing").then(setWorkflowSteps).catch((e) =>
      setError(s.text("تعذّر تحميل مراحل العمل: ", "Could not load the workflow steps: ") + marketingErrorText(e, s.ar)));
    loadCatalog();
  }, []);
  const campaignPlacements =
    purpose !== "organic"
      ? s.data.campaigns.find((c) => c.id === campaign)?.requirements.execution_settings?.placements ?? null
      : null;
  const [error, setError] = useState<string | null>(null);
  const [id] = useState(() => crypto.randomUUID());
  // With placements the format decides the type; the type picker remains only for the channel-only fallback.
  const typeId = catalog.length ? s.data.types.find((t) => t.key === FORMAT_TYPE[spec.format ?? "image"])?.id ?? "" : type;
  const specProblem = catalog.length ? formatProblem(placements, catalog, spec.format, spec.slides) : null;
  async function submit() {
    setError(null);
    if (catalogError) {
      setError(s.text("تعذّر تحميل المنصات — أعد المحاولة قبل الإنشاء.", "Platforms could not be loaded — retry before creating."));
      return;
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
      return;
    }
    if (specProblem) {
      setError(marketingErrorText(`MARKETING:${specProblem.code} ${specProblem.detail ?? ""}`, s.ar));
      return;
    }
    try {
      // Placements decide the format, the required sizes and the publishing channels.
      const create = catalog.length
        ? (payload: Record<string, unknown>) => createPlacedContent({ ...payload, placements, format: spec.format, ...(spec.format === "carousel" ? { slides: spec.slides } : {}) })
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
      onClose();
      nav(s.href(`/m/content/${r.id}`));
    } catch (e) {
      setError(marketingErrorText(e, s.ar));
    }
  }
  return (
    <Modal
      wide
      title={s.text("محتوى جديد", "New content")}
      onClose={onClose}
      footer={
        <>
          <button className="app-btn" onClick={onClose}>
            {s.text("إلغاء", "Cancel")}
          </button>
          <button
            className="app-btn primary"
            disabled={s.busy}
            onClick={() => void submit()}
          >
            {s.text("إنشاء وجدولة المهام", "Create & schedule tasks")}
          </button>
        </>
      }
    >
      <ErrorNotice error={error} />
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
                  <label className="app-check" key={p}>
                    <input
                      type="checkbox"
                      checked={channels.includes(p)}
                      onChange={(e) =>
                        setChannels(
                          e.target.checked
                            ? [...channels, p]
                            : channels.filter((c) => c !== p),
                        )
                      }
                    />
                    {p}
                  </label>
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
    </Modal>
  );
}
