/** What the designer's pages share: their words, one head, one picture, one preview and what the checks said. */
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { AlertCircle, ArrowLeft, ArrowRight, CheckCircle2, ImageOff, TriangleAlert } from "lucide-react";
import { DevicePreview } from "@/components/ui/standard/DevicePreview";
import { PostPreview, type PreviewFormat } from "@/components/ui/standard/PostPreview";
import type { DesignStep, DrawnPicture, ProfileStatus } from "@/lib/studioDesigner/client";
import type { FormatKey, Issue } from "@/lib/studioDesigner/core";
import { MarketingPageHead, type MarketingPageHeadProps } from "../../MarketingPageHead";
import { useStudio } from "../../StudioWorkspace";
import { WordsArt, type StudioAccount } from "../pieces";
import "@/components/ui/standard/tokens.css";
import "./designer.css";

export const PROFILE_STATUS: Record<ProfileStatus, { ar: string; en: string; tone: string }> = {
  building: { ar: "يُبنى الآن", en: "Being drafted", tone: "purple" },
  draft: { ar: "ينتظر موافقتك", en: "Waiting for approval", tone: "attention" },
  approved: { ar: "معتمد", en: "Approved", tone: "success" },
  archived: { ar: "مؤرشف", en: "Archived", tone: "neutral" },
  failed: { ar: "تعثّر", en: "Failed", tone: "danger" },
};

export const DESIGN_STEP: Record<DesignStep, { ar: string; en: string; tone: string }> = {
  brief: { ar: "لم يُرسم بعد", en: "Not drawn yet", tone: "neutral" },
  drawing: { ar: "يُرسم الآن", en: "Being drawn", tone: "purple" },
  review: { ar: "ينتظر مراجعتك", en: "Waiting for review", tone: "attention" },
  approved: { ar: "معتمد", en: "Approved", tone: "success" },
};

/** The standard chip's tone for a status above. A neutral one is sand here: the quiet chip's cream can't be seen on the page's own. */
export const chipTone = (tone: string) => (tone === "success" ? "success" : tone === "danger" ? "danger" : "sand") as "success" | "danger" | "sand";

export const SIZES: FormatKey[] = ["4x5", "9x16", "16x19"];
export const FORMAT_LABEL: Record<string, { ar: string; en: string }> = {
  "4x5": { ar: "منشور 4:5", en: "Post 4:5" },
  "9x16": { ar: "عمودي 9:16", en: "Vertical 9:16" },
  // The size picker says why beside it: «منشور، ليس للإعلانات».
  "16x19": { ar: "منشور 16:19", en: "Post 16:19" },
};
export const formatLabel = (format: string, ar: boolean) => FORMAT_LABEL[format]?.[ar ? "ar" : "en"] ?? format.replace("x", ":");
export const SHAPE: Record<FormatKey, PreviewFormat> = { "4x5": "4:5", "9x16": "9:16", "16x19": "16:19" };
export const PURPOSE: Record<"paid" | "organic", { ar: string; en: string }> = {
  paid: { ar: "إعلان مدفوع", en: "Paid ad" },
  organic: { ar: "منشور عادي", en: "Organic post" },
};

/** The marketing page head, with the way back to the list on a record's page: a square arrow button, named for where it goes. */
export function DesignerHead({ back, ...head }: { back?: { to: string; label: string } } & Omit<MarketingPageHeadProps, "back">) {
  const s = useStudio();
  return (
    <div className="dz-head">
      <MarketingPageHead {...head} back={back && (
        <Link className="standard-button standard-button--secondary standard-icon-button" to={back.to} aria-label={back.label} title={back.label}>
          {s.ar ? <ArrowRight size={20} aria-hidden="true" /> : <ArrowLeft size={20} aria-hidden="true" />}
        </Link>
      )} />
    </div>
  );
}

/**
 * What an action answered, in a block of its own that is always there. Put straight into the page, the saved message is an
 * inline chip before the page's blocks: Chrome 159 then rebuilds them and leaves everything in a container query
 * (StudioColumns, a preview's screen) without a size, so the page goes blank after a press.
 */
export function Messages({ children }: { children: ReactNode }) {
  return <div className="dz-said">{children}</div>;
}

/** A private picture by its signed link. While the link is on its way, or when it could not open, it says so. */
export function SignedPicture({ url, alt, failed = false }: { url: string | undefined; alt: string; failed?: boolean }) {
  const s = useStudio();
  const [broken, setBroken] = useState<string | null>(null);
  if (url && broken !== url) return <img src={url} alt={alt} loading="lazy" decoding="async" onError={() => setBroken(url)} />;
  return (
    <span className="dz-nopic">
      {(failed || url) && <ImageOff aria-hidden="true" />}
      {failed || url ? s.text("تعذّر فتح الصورة", "The picture could not be opened") : s.text("تُحمَّل الصورة…", "Loading the picture…")}
    </span>
  );
}

/** A post in the phone: the drawn picture when there is one, else its words alone, which say so themselves. */
export function DesignPreview({ label, format, purpose, account, picture, words, caption, cta, emptyText, deviceCaption }: {
  label: string;
  format: FormatKey;
  purpose: "paid" | "organic";
  account: StudioAccount;
  picture?: { url: string; alt: string };
  words?: { headline?: string; sub?: string; benefits?: string[] } | null;
  caption?: string;
  cta?: string;
  /** Said where the picture will be when there are no words to show either. */
  emptyText?: string;
  deviceCaption?: string | null;
}) {
  const shape = SHAPE[format];
  // 16:19 is never an ad's size, so a paid design's 16:19 shows as the plain post it is.
  const paid = purpose === "paid" && format !== "16x19";
  return (
    <DevicePreview label={label} caption={deviceCaption}>
      <PostPreview platform="instagram" kind={paid ? "ad" : format === "9x16" ? "story" : "feed"} format={shape} sponsored={paid} account={account.account}
        media={picture ? [{ type: "image", url: picture.url, alt: picture.alt }] : undefined}
        mediaSlot={!picture && words ? (
          <WordsArt format={shape} headline={words.headline} subline={words.sub} lines={words.benefits} color={account.color} logoUrl={account.account.avatarUrl} />
        ) : undefined}
        caption={caption || undefined} cta={paid ? cta || undefined : undefined} emptyText={emptyText} />
    </DevicePreview>
  );
}

/** What the checks said about one drawn picture, in a word and an icon. */
export function Verdict({ verdict }: { verdict: DrawnPicture["verdict"] }) {
  const s = useStudio();
  const Icon = verdict === "fail" ? AlertCircle : verdict === "warn" ? TriangleAlert : CheckCircle2;
  return (
    <span className={`dz-verdict ${verdict}`}>
      <Icon aria-hidden="true" />
      {verdict === "fail" ? s.text("فيه خطأ", "Has an error") : verdict === "warn" ? s.text("فيه تنبيه", "Has a warning") : s.text("سليم", "Clean")}
    </span>
  );
}

export function IssueList({ issues }: { issues: Issue[] }) {
  const s = useStudio();
  if (!issues.length) return null;
  return (
    <ul className="dz-issues">
      {issues.map((i, n) => <li key={`${i.code}-${n}`} className={i.severity}>{s.ar ? i.message_ar : i.message_en}</li>)}
    </ul>
  );
}

export function Repairs({ repairs }: { repairs: string[] }) {
  const s = useStudio();
  if (!repairs.length) return null;
  return (
    <details className="dz-repairs">
      <summary>{repairs.length === 1 ? s.text("أصلح المصمم أمرًا واحدًا", "The designer fixed 1 thing") : repairs.length === 2 ? s.text("أصلح المصمم أمرين", "The designer fixed 2 things") : s.text(`أصلح المصمم ${repairs.length} أمور`, `The designer fixed ${repairs.length} things`)}</summary>
      <ul>{repairs.map((r, i) => <li key={i} dir="ltr">{r}</li>)}</ul>
    </details>
  );
}

/** One drawn picture with what the checks said about it. */
export function DrawnTile({ d, url, failed, caption }: { d: DrawnPicture; url: string | undefined; failed?: boolean; caption?: ReactNode }) {
  const s = useStudio();
  return (
    <figure className="dz-tile">
      <div className="dz-tile__pic"><SignedPicture url={url} failed={failed} alt={typeof caption === "string" ? caption : formatLabel(d.format, s.ar)} /></div>
      <figcaption>
        {caption && <strong><bdi>{caption}</bdi></strong>}
        <span className="dz-tile__line"><Verdict verdict={d.verdict} /><span>{formatLabel(d.format, s.ar)}</span></span>
      </figcaption>
      <IssueList issues={d.issues} />
      <Repairs repairs={d.repairs} />
    </figure>
  );
}
