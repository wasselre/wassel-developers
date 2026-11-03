import { NavLink } from "react-router-dom";
import { AlertCircle, CheckCircle2, TriangleAlert } from "lucide-react";
import { useHas } from "@/lib/access/useAccess";
import type { DesignStep, DrawnPicture, ProfileStatus } from "@/lib/studioDesigner/client";
import type { Issue } from "@/lib/studioDesigner/core";
import { useStudio } from "../../StudioWorkspace";
import { StudioNav } from "../common";
import "./designer.css";

/** The designer's own views, under the Studio's. */
export function DesignerNav() {
  const s = useStudio();
  const canMake = useHas("marketing", "designer.make");
  const items: [string, string][] = [
    ["/m/studio/designer", s.text("التصاميم", "Designs")],
    ["/m/studio/designer/profiles", s.text("ملفات التصميم", "Design profiles")],
    ...(canMake ? [["/m/studio/designer/learn", s.text("تعلّم من تصاميمنا", "Learn from our designs")] as [string, string]] : []),
  ];
  return (
    <>
      <StudioNav />
      <nav className="sec-pills dz-nav" aria-label={s.text("أقسام المصمم", "Designer sections")}>
        {items.map(([to, label]) => <NavLink key={to} end to={to} className={({ isActive }) => (isActive ? "on" : "")}>{label}</NavLink>)}
      </nav>
    </>
  );
}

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

export const FORMAT_LABEL: Record<string, { ar: string; en: string }> = {
  "4x5": { ar: "منشور ٤:٥", en: "Post 4:5" },
  "9x16": { ar: "عمودي ٩:١٦", en: "Vertical 9:16" },
  "16x19": { ar: "إعلان ١٦:١٩", en: "Ad 16:19" },
};

/** One drawn picture with what the checks said about it. */
export function DrawnTile({ d, url, caption }: { d: DrawnPicture; url: string | undefined; caption?: string }) {
  const s = useStudio();
  const Icon = d.verdict === "fail" ? AlertCircle : d.verdict === "warn" ? TriangleAlert : CheckCircle2;
  const verdict = d.verdict === "fail" ? s.text("فيه خطأ", "Has an error") : d.verdict === "warn" ? s.text("فيه تنبيه", "Has a warning") : s.text("سليم", "Clean");
  return (
    <figure className={`dz-tile ${d.format === "9x16" ? "tall" : ""}`}>
      <div className="dz-frame" style={{ aspectRatio: `${d.width} / ${d.height}` }}>
        {url ? <img src={url} alt={caption ?? (s.ar ? FORMAT_LABEL[d.format]?.ar : FORMAT_LABEL[d.format]?.en)} loading="lazy" /> : <span className="app-muted">{s.text("تُحمَّل الصورة…", "Loading the picture…")}</span>}
      </div>
      <figcaption>
        <span className={`dz-verdict ${d.verdict}`}><Icon size={14} />{verdict}</span>
        <span className="app-muted">{s.ar ? FORMAT_LABEL[d.format]?.ar : FORMAT_LABEL[d.format]?.en}</span>
        {caption && <span>{caption}</span>}
      </figcaption>
      <IssueList issues={d.issues} />
      {d.repairs.length > 0 && (
        <details className="dz-repairs">
          <summary>{s.text(`أصلح المصمم ${d.repairs.length} أمور`, `The designer fixed ${d.repairs.length} things`)}</summary>
          <ul>{d.repairs.map((r, i) => <li key={i} dir="ltr">{r}</li>)}</ul>
        </details>
      )}
    </figure>
  );
}

export function IssueList({ issues }: { issues: Issue[] }) {
  const s = useStudio();
  const shown = issues;
  if (!shown.length) return null;
  return (
    <ul className="dz-issues">
      {shown.map((i, n) => <li key={`${i.code}-${n}`} className={i.severity}>{s.ar ? i.message_ar : i.message_en}</li>)}
    </ul>
  );
}
