import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { Check, ChevronDown, RefreshCw } from "lucide-react";
import { Tick } from "@/components/ui/standard/Field";
import { PickerPanel, PickerTrigger } from "@/components/ui/standard/PickerPanel";
import "@/components/ui/standard/SearchPicker.css";
import { tiktokAuditPassed } from "@/lib/isolation/adPlatforms";
import type { TikTokCreatorOptions, TikTokProfileView } from "@/lib/marketingOS/instagram";
import { useStudio } from "../StudioWorkspace";

export interface TikTokPostSettings {
  privacyLevel: string | null;
  commercialContent: boolean;
  brandOrganic: boolean;
  brandContent: boolean;
  allowComment: boolean;
  allowDuet: boolean;
  allowStitch: boolean;
  musicConfirmed: boolean;
  brandedPolicyConfirmed: boolean;
}

const initialSettings: TikTokPostSettings = {
  privacyLevel: null, commercialContent: false, brandOrganic: false, brandContent: false,
  allowComment: false, allowDuet: false, allowStitch: false, musicConfirmed: false, brandedPolicyConfirmed: false,
};

const privacyLabels = {
  PUBLIC_TO_EVERYONE: ["الجميع", "Everyone"],
  FOLLOWER_OF_CREATOR: ["متابعو الحساب", "Followers"],
  MUTUAL_FOLLOW_FRIENDS: ["الأصدقاء المشتركون", "Mutual friends"],
  SELF_ONLY: ["أنا فقط", "Only me"],
} as const;

function allowsPaidPartnership(privacy: string | null) {
  return privacy === "PUBLIC_TO_EVERYONE" || privacy === "MUTUAL_FOLLOW_FRIENDS";
}

const musicPolicy = "https://www.tiktok.com/legal/page/global/music-usage-confirmation/en";
const brandedPolicy = "https://www.tiktok.com/legal/page/global/bc-policy/en";

type PrivacyOption = { value: string; label: string; disabled: boolean };

/** TikTok requires a dropdown even when the account offers only one audience. */
function AudiencePicker({ label, placeholder, clearLabel, options, value, restriction, onChange }: {
  label: string;
  placeholder: string;
  clearLabel: string;
  options: PrivacyOption[];
  value: string | null;
  restriction: string;
  onChange: (value: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [focused, setFocused] = useState<string>();
  const listId = useId();
  const restrictionId = `${listId}-restriction`;
  const container = useRef<HTMLDivElement>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const enabled = options.filter(option => !option.disabled);
  const chosen = enabled.find(option => option.value === value);
  const first = chosen ?? enabled[0];
  const active = enabled.find(option => option.value === focused) ?? first;

  function toggle() {
    setFocused(first?.value);
    setOpen(!open);
  }

  function moveFocus(event: KeyboardEvent<HTMLButtonElement>, option: PrivacyOption) {
    const current = enabled.indexOf(option);
    const last = enabled.length - 1;
    const next = event.key === "Home" ? 0 : event.key === "End" ? last
      : event.key === "ArrowUp" ? Math.max(0, current - 1)
        : event.key === "ArrowDown" ? Math.min(last, current + 1) : null;
    if (next === null) return;
    event.preventDefault();
    const nextOption = enabled[next];
    if (nextOption) buttons.current.get(nextOption.value)?.focus();
  }

  return (
    <div className="standard-picker" ref={container}>
      <PickerTrigger label={label} value={chosen?.label ?? ""} placeholder={placeholder} icon={<ChevronDown />}
        ariaControls={open ? listId : undefined} open={open} onClick={toggle}
        onClear={chosen ? () => onChange(null) : undefined} clearLabel={clearLabel}
        onKeyDown={event => {
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          if (!open) toggle();
        }} />
      <PickerPanel title={label} open={open} onClose={() => setOpen(false)} containerRef={container} phonePresentation="full-screen">
        <div id={listId} role="listbox" aria-label={label}>
          {options.map(option => (
            <button key={option.value} type="button" role="option" className="standard-search-picker__option"
              ref={node => { if (node) buttons.current.set(option.value, node); else buttons.current.delete(option.value); }}
              disabled={option.disabled} aria-selected={option.value === value} tabIndex={active === option ? 0 : -1}
              aria-describedby={option.disabled ? restrictionId : undefined} title={option.disabled ? restriction : undefined}
              data-picker-initial-focus={first === option || undefined} data-overlay-initial-focus={first === option || undefined}
              onFocus={() => setFocused(option.value)} onKeyDown={event => moveFocus(event, option)}
              onClick={() => { if (!option.disabled) { onChange(option.value); setOpen(false); } }}>
              <span className="standard-search-picker__option-text">{option.label}</span>
              {option.value === value && <Check aria-hidden="true" />}
            </button>
          ))}
        </div>
        {options.some(option => option.disabled) && <p className="app-muted" id={restrictionId}>{restriction}</p>}
      </PickerPanel>
    </div>
  );
}

interface TikTokPostingScreenProps {
  profile?: TikTokProfileView;
  bundleAccountName?: string | null;
  loadCreator: (connectionId: string) => Promise<TikTokCreatorOptions>;
  auditPassed?: boolean;
  onChange?: (settings: TikTokPostSettings) => void;
}

export function TikTokPostingScreen({ auditPassed = tiktokAuditPassed(), ...props }: TikTokPostingScreenProps) {
  // Changing the account or audit mode invalidates every choice and consent, even before the new read completes.
  return <CreatorPostingPanel key={`${props.profile?.connectionId ?? ""}:${auditPassed}`} {...props} auditPassed={auditPassed} />;
}

function CreatorPostingPanel({ profile, bundleAccountName, loadCreator, auditPassed, onChange }: TikTokPostingScreenProps & { auditPassed: boolean }) {
  const s = useStudio();
  const titleId = useId();
  const declarationId = useId();
  const connectionId = profile?.connectionId;
  const [creator, setCreator] = useState<TikTokCreatorOptions | null>(null);
  const [settings, setSettings] = useState<TikTokPostSettings>(initialSettings);
  const [busy, setBusy] = useState(Boolean(connectionId));
  const [failed, setFailed] = useState(false);
  const ticket = useRef(0);

  const readCreator = useCallback(async () => {
    if (!connectionId) return;
    const mine = ++ticket.current;
    setBusy(true);
    setFailed(false);
    setCreator(null);
    setSettings(initialSettings);
    try {
      const result = await loadCreator(connectionId);
      if (ticket.current === mine) setCreator(result);
    } catch {
      if (ticket.current === mine) setFailed(true);
    } finally {
      if (ticket.current === mine) setBusy(false);
    }
  }, [connectionId, loadCreator]);

  useEffect(() => {
    void readCreator();
    return () => { ticket.current += 1; };
  }, [readCreator]);

  const options: PrivacyOption[] = (creator?.privacyLevelOptions ?? [])
    .filter(option => auditPassed || option === "SELF_ONLY")
    .map(option => {
      const [ar, en] = privacyLabels[option];
      return { value: option, label: s.text(ar, en), disabled: settings.brandContent && !allowsPaidPartnership(option) };
    });
  const canUseForm = !busy && !failed && options.some(option => !option.disabled);
  const brandedDisabled = !options.some(option => allowsPaidPartnership(option.value))
    || (settings.privacyLevel !== null && !allowsPaidPartnership(settings.privacyLevel));
  const brandedAudienceHelp = s.text("الشراكة المدفوعة متاحة للجميع أو للأصدقاء المشتركين فقط.", "Paid partnerships are available to everyone or mutual friends only.");
  const readyForConsent = canUseForm && Boolean(settings.privacyLevel) && (!settings.commercialContent || settings.brandOrganic || settings.brandContent);

  useLayoutEffect(() => {
    onChange?.(canUseForm ? settings : initialSettings);
  }, [canUseForm, onChange, settings]);

  function update(patch: Partial<TikTokPostSettings>) {
    if (canUseForm) setSettings(current => ({ ...current, ...patch, musicConfirmed: false, brandedPolicyConfirmed: false }));
  }

  return (
    <section className="app-card shadow-none" aria-labelledby={titleId}>
      <div className="app-card-top flex-wrap">
        <div>
          <h2 id={titleId}>{s.text("نشر فيديو تيك توك", "TikTok video posting")}</h2>
          <p className="app-muted">{s.text("الحساب:", "Account:")} <bdi>{creator?.creatorNickname ?? profile?.displayName ?? bundleAccountName ?? s.text("لا يوجد حساب مباشر مرتبط", "No direct account connected")}</bdi></p>
        </div>
        {connectionId && <button type="button" className="app-btn" disabled={busy} onClick={() => void readCreator()}>
          <RefreshCw size={20} className={busy ? "app-spin" : ""} aria-hidden="true" />
          {failed ? s.text("أعد قراءة الخيارات", "Retry loading options") : s.text("حدّث خيارات النشر", "Refresh posting options")}
        </button>}
      </div>
      {!auditPassed && <p className="app-notice">{s.text("المنشورات خاصة حتى توافق TikTok على التدقيق", "Posts stay private until TikTok approves the audit")}</p>}
      {busy && <p className="app-muted" role="status">{s.text("جارٍ قراءة خيارات الحساب…", "Reading the account's options…")}</p>}
      {!connectionId && <p className="app-muted">{s.text("اربط حساب تيك توك من صفحة الحسابات المتصلة لقراءة خيارات النشر.", "Connect a TikTok account in Connections to load its posting options.")}</p>}
      {failed && <div className="app-notice danger" role="alert">{s.text("تعذرت قراءة خيارات تيك توك. لم يُرسل أي منشور. أعد قراءة الخيارات.", "TikTok posting options could not be read. No post was sent. Retry loading options.")}</div>}
      {creator && !canUseForm && <p className="app-notice danger" role="alert">{s.text("لا يتيح حساب تيك توك جمهورًا مناسبًا للنشر الآن. راجع إعداداته وحدّث الخيارات.", "This TikTok account currently offers no eligible audience. Check the account settings, then refresh posting options.")}</p>}
      {canUseForm && creator && <div className="grid gap-4">
        <p className="app-muted">{s.text("الحد الأقصى للفيديو", "Maximum video duration:")} <bdi>{creator.maxVideoPostDurationSec}</bdi> {s.text("ثانية. قد تستغرق المعالجة بضع دقائق.", "seconds. Processing can take a few minutes.")}</p>
        <AudiencePicker label={s.text("من يمكنه المشاهدة", "Who can watch")} placeholder={s.text("اختر الجمهور", "Choose an audience")}
          clearLabel={s.text("امسح اختيار الجمهور", "Clear audience selection")} value={settings.privacyLevel} options={options}
          restriction={brandedAudienceHelp} onChange={privacyLevel => update({ privacyLevel })} />
        <div>
          <button type="button" role="switch" aria-checked={settings.commercialContent} className="app-btn"
            onClick={() => update(settings.commercialContent ? { commercialContent: false, brandOrganic: false, brandContent: false } : { commercialContent: true })}>
            {s.text("الإفصاح عن محتوى تجاري", "Disclose commercial content")}
            <span className={`app-status ${settings.commercialContent ? "success" : "neutral"}`} aria-hidden="true">
              {settings.commercialContent ? s.text("مفعّل", "On") : s.text("غير مفعّل", "Off")}
            </span>
          </button>
          {settings.commercialContent && <div className="mt-2 grid">
            <Tick className="marketing-standard-tick" label={s.text("علامتك", "Your brand")} checked={settings.brandOrganic} onChange={brandOrganic => update({ brandOrganic })} />
            <Tick className="marketing-standard-tick" label={s.text("محتوى بمقابل", "Branded content")} checked={settings.brandContent} disabled={brandedDisabled}
              description={brandedDisabled ? brandedAudienceHelp : undefined}
              onChange={brandContent => { if (!brandedDisabled) update({ brandContent }); }} />
            {settings.brandContent ? <p className="app-muted">{s.text("سيظهر على الفيديو تصنيف «شراكة مدفوعة».", "TikTok will label this video ‘Paid partnership’.")}</p>
              : settings.brandOrganic ? <p className="app-muted">{s.text("سيظهر على الفيديو تصنيف «محتوى ترويجي».", "TikTok will label this video ‘Promotional content’.")}</p>
                : <p className="app-muted">{s.text("اختر ما إذا كان الفيديو يروّج لعلامتك أو لطرف آخر أو لكليهما.", "Choose whether the video promotes your business, a third party, or both.")}</p>}
          </div>}
        </div>
        <div className="publish-tiktok__ticks">
          {([
            ["allowComment", "التعليقات", "Comments", creator.commentDisabled],
            ["allowDuet", "الدويت", "Duet", creator.duetDisabled],
            ["allowStitch", "الستيتش", "Stitch", creator.stitchDisabled],
          ] as const).map(([key, ar, en, disabled]) => (
            <Tick key={key} className="marketing-standard-tick" label={s.text(ar, en)} checked={settings[key]} disabled={disabled}
              description={disabled ? s.text("غير متاح في إعدادات حساب تيك توك", "Unavailable in this TikTok account's settings") : undefined}
              onChange={checked => { if (!disabled) update({ [key]: checked }); }} />
          ))}
        </div>
        <div role="group" aria-labelledby={declarationId}>
          <p className="app-muted" id={declarationId}>
            {s.text("بالنشر، فإنك توافق على", "By posting, you agree to TikTok’s")} {settings.brandContent && <>
              <a className="inline-flex min-h-11 items-center standard-link" href={brandedPolicy} target="_blank" rel="noopener noreferrer">{s.text("سياسة المحتوى بمقابل", "Branded Content Policy")}</a> {s.text("و", "and")}{" "}
            </>}
            <a className="inline-flex min-h-11 items-center standard-link" href={musicPolicy} target="_blank" rel="noopener noreferrer">{s.text("إقرار استخدام الموسيقى", "Music Usage Confirmation")}</a>{s.text(" من تيك توك.", ".")}
          </p>
          <Tick className="marketing-standard-tick" label={s.text("أوافق وأسمح بإرسال هذا الفيديو إلى تيك توك", "I agree and authorize sending this video to TikTok")}
            checked={settings.musicConfirmed} disabled={!readyForConsent}
            onChange={checked => {
              if (readyForConsent) setSettings(current => ({ ...current, musicConfirmed: checked, brandedPolicyConfirmed: checked && current.brandContent }));
            }} />
        </div>
      </div>}
    </section>
  );
}
