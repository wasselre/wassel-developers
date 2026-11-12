import { useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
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

/** A choice chip (design standard P11.3): filled shade when on. */
const chip = (on: boolean) => `min-h-11 rounded-full px-4 py-2 text-base font-bold disabled:opacity-40 ${on ? "bg-[#302820] text-[#F8F5E9]" : "bg-[#E8D9C0] text-[#302820]"}`;

export function TikTokPostingScreen({
  profile,
  bundleAccountName,
  loadCreator,
  auditPassed = tiktokAuditPassed(),
  onChange,
}: {
  profile?: TikTokProfileView;
  bundleAccountName?: string | null;
  loadCreator: (connectionId: string) => Promise<TikTokCreatorOptions>;
  auditPassed?: boolean;
  onChange?: (settings: TikTokPostSettings) => void;
}) {
  const s = useStudio();
  const [creator, setCreator] = useState<TikTokCreatorOptions | null>(null);
  const [settings, setSettings] = useState<TikTokPostSettings>(initialSettings);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const ticket = useRef(0);
  const privacy = auditPassed ? settings.privacyLevel : "SELF_ONLY";
  const update = (patch: Partial<TikTokPostSettings>) => setSettings(current => ({ ...current, ...patch }));
  useEffect(() => { onChange?.({ ...settings, privacyLevel: privacy }); }, [settings, privacy, onChange]);
  async function readCreator(connectionId = profile?.connectionId) {
    if (!connectionId) return;
    const mine = ++ticket.current;
    setBusy(true);
    setFailed(false);
    try {
      const result = await loadCreator(connectionId);
      if (ticket.current !== mine) return;
      setCreator(result);
      setSettings(current => ({ ...current, privacyLevel: auditPassed ? null : "SELF_ONLY" }));
    } catch {
      if (ticket.current !== mine) return;
      setCreator(null);
      setFailed(true);
    } finally { if (ticket.current === mine) setBusy(false); }
  }
  // The account's own options are read as soon as the screen opens; nothing is guessed meanwhile.
  useEffect(() => {
    setCreator(null);
    setSettings(initialSettings);
    setFailed(false);
    if (profile?.connectionId) void readCreator(profile.connectionId);
    return () => { ticket.current += 1; };
  }, [profile?.connectionId]);

  const options = creator?.privacyLevelOptions ?? [];
  const labels: Record<string, [string, string]> = {
    PUBLIC_TO_EVERYONE: ["الجميع", "Everyone"],
    FOLLOWER_OF_CREATOR: ["متابعو الحساب", "Followers"],
    MUTUAL_FOLLOW_FRIENDS: ["الأصدقاء المشتركون", "Mutual friends"],
    SELF_ONLY: ["أنا فقط", "Only me"],
  };
  const canUseForm = Boolean(creator);
  const brandedDisabled = !auditPassed || privacy === "SELF_ONLY";
  return (
    <section className="app-card" aria-labelledby="tiktok-posting-title">
      <div className="app-card-top">
        <div>
          <h2 id="tiktok-posting-title">{s.text("نشر فيديو تيك توك", "TikTok video posting")}</h2>
          <p className="app-muted">{s.text("الحساب:", "Account:")} {creator?.creatorNickname ?? profile?.displayName ?? bundleAccountName ?? s.text("لا يوجد حساب مباشر مرتبط", "No direct account connected")}</p>
        </div>
        <button type="button" className="app-btn" disabled={!profile || busy} onClick={() => void readCreator()}>
          <RefreshCw size={16} className={busy ? "app-spin" : ""} aria-hidden="true" />
          {s.text("إعادة قراءة خيارات النشر", "Read posting options again")}
        </button>
      </div>
      {!auditPassed && <div className="app-notice" role="status">{s.text("المنشورات خاصة حتى توافق TikTok على التدقيق", "Posts stay private until TikTok approves the audit")}</div>}
      {busy && !creator && <p className="app-muted" role="status">{s.text("جارٍ قراءة خيارات الحساب…", "Reading the account's options…")}</p>}
      {!profile && <p className="app-muted">{s.text("اربط حساب تيك توك مباشرة بصلاحية نشر الفيديو لقراءة خياراته. لن تُخمن التطبيقات خيارات الخصوصية.", "Connect a direct TikTok account with video publishing permission to read its options. Privacy options are never guessed.")}</p>}
      {failed && <div className="app-notice" role="alert">{s.text("تعذرت قراءة خيارات تيك توك. لم يُرسل أي منشور؛ أعد المحاولة.", "TikTok posting options could not be read. No post was sent; try again.")}</div>}
      {creator && <p className="app-muted">{s.text(`الحد الأقصى للفيديو ${creator.maxVideoPostDurationSec} ثانية. تستغرق المعالجة دقائق.`, `Maximum video duration: ${creator.maxVideoPostDurationSec} seconds. Processing takes several minutes.`)}</p>}
      <fieldset disabled={!canUseForm || !auditPassed}>
        <legend>{s.text("من يمكنه المشاهدة", "Who can watch")}</legend>
        <div className="app-toolbar">
          {options.map(option => (
            <button type="button" key={option} className={chip(privacy === option)} aria-pressed={privacy === option}
              disabled={option === "SELF_ONLY" && settings.brandContent}
              onClick={() => update({ privacyLevel: option })}>
              {s.text(labels[option]![0], labels[option]![1])}
            </button>
          ))}
        </div>
      </fieldset>
      {canUseForm && auditPassed && !settings.privacyLevel && <p className="app-muted">{s.text("اختر الجمهور؛ لا يوجد اختيار افتراضي.", "Choose an audience; there is no default.")}</p>}
      <div>
        <button type="button" role="switch" aria-checked={settings.commercialContent} className="app-btn" disabled={!canUseForm}
          onClick={() => update(settings.commercialContent ? { commercialContent: false, brandOrganic: false, brandContent: false, brandedPolicyConfirmed: false } : { commercialContent: true })}>
          {s.text("الإفصاح عن محتوى تجاري", "Disclose commercial content")}
          <span className={`app-status ${settings.commercialContent ? "success" : "neutral"}`} aria-hidden="true">
            {settings.commercialContent ? s.text("مفعّل", "On") : s.text("غير مفعّل", "Off")}
          </span>
        </button>
        {settings.commercialContent && <div className="app-toolbar">
          <button type="button" className={chip(settings.brandOrganic)} aria-pressed={settings.brandOrganic}
            onClick={() => update({ brandOrganic: !settings.brandOrganic })}>{s.text("علامتك — محتوى ترويجي", "Your brand — Promotional content")}</button>
          <button type="button" className={chip(settings.brandContent)} aria-pressed={settings.brandContent} disabled={brandedDisabled}
            onClick={() => update({ brandContent: !settings.brandContent, brandedPolicyConfirmed: false })}>{s.text("محتوى بمقابل — شراكة مدفوعة", "Branded content — Paid partnership")}</button>
        </div>}
        {settings.commercialContent && !settings.brandOrganic && !settings.brandContent && <p className="app-muted">{s.text("اختر نوع المحتوى التجاري قبل النشر.", "Choose a commercial content type before publishing.")}</p>}
        {brandedDisabled && <p className="app-muted">{s.text("المحتوى بمقابل لا يمكن أن يكون خاصًا.", "Branded content cannot be private.")}</p>}
      </div>
      <div className="app-fields">
        {([
          ["allowComment", "التعليقات", "Comments", creator?.commentDisabled],
          ["allowDuet", "الدويت", "Duet", creator?.duetDisabled],
          ["allowStitch", "الستيتش", "Stitch", creator?.stitchDisabled],
        ] as const).map(([key, ar, en, disabled]) => (
          <label key={key} className="app-check">
            <input type="checkbox" checked={settings[key]} disabled={!canUseForm || disabled} onChange={event => update({ [key]: event.target.checked })} />
            {s.text(ar, en)}{disabled ? ` — ${s.text("غير متاح من الحساب", "disabled by the account")}` : ""}
          </label>
        ))}
      </div>
      <label className="app-check"><input type="checkbox" checked={settings.musicConfirmed} disabled={!canUseForm} onChange={event => update({ musicConfirmed: event.target.checked })} />{s.text("أؤكد أن لدي حق استخدام الموسيقى في هذا الفيديو.", "I confirm that I have the right to use the music in this video.")}</label>
      {settings.brandContent && <label className="app-check"><input type="checkbox" checked={settings.brandedPolicyConfirmed} onChange={event => update({ brandedPolicyConfirmed: event.target.checked })} />{s.text("أوافق على سياسة المحتوى بمقابل من تيك توك.", "I agree to TikTok’s Branded Content Policy.")}</label>}
      {!creator && !busy && <p className="app-muted">{s.text("تظهر الخيارات بعد قراءتها من الحساب. هذه الشاشة لا ترسل ولا تجدول منشورًا بنفسها.", "The options appear once they are read from the account. This screen does not send or schedule a post by itself.")}</p>}
    </section>
  );
}
