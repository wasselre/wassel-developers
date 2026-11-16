import { useCallback, useEffect, useState } from "react";
import { NavLink } from "react-router-dom";
import { FilterChip } from "@/components/ui/standard/Chips";
import { Num } from "@/components/ui/standard/Num";
import { useNarrowScreen } from "@/components/ui/standard/responsive";
import { useHas } from "@/lib/access/useAccess";
import { writerErrorText } from "@/lib/studioWriter/client";
import { useAppStore } from "@/stores/appStore";
import { useStudio } from "../StudioWorkspace";
import "@/components/ui/standard/tokens.css";
import "@/components/ui/standard/Tabs.css";
import "./studioViews.css";

/*
 * Studio's navigation is the workspace's section strip alone (workspace/nav.ts: الطلبات، الكاتب، المصمم،
 * البروشورات، الهوية، مواد تسويقية). Under it a page draws at most one tab-like row of its own: the writer's and
 * the designer's sub-view switch below. Status rows are filter chips, and record pages lead back with their own
 * link, so nothing repeats the strip (SPEC P6.4).
 */

export interface StudioView { to: string; label: string }

/**
 * A page's own views as the standard tabs, drawn as links (A2): a segmented control on a phone (P6.1), underline
 * tabs on a computer (P6.2). Each view is its own address, so a deep link opens it and Back returns to the last.
 */
export function StudioViews({ label, views }: { label: string; views: StudioView[] }) {
  const s = useStudio();
  const narrow = useNarrowScreen();
  if (views.length < 2) return null;
  return (
    <nav className={`standard-tabs studio-views ${narrow ? "standard-tabs--phone" : "standard-tabs--computer"}`} aria-label={label} dir={s.ar ? "rtl" : "ltr"}>
      <div className="standard-tabs__list">
        {views.map((v) => <NavLink key={v.to} end to={s.href(v.to)} className="standard-tabs__tab">{v.label}</NavLink>)}
      </div>
    </nav>
  );
}

/** The writer's two views: its cards, and the writing profiles they are written with. */
export function WriterViews() {
  const s = useStudio();
  return (
    <StudioViews label={s.text("أقسام الكاتب", "The writer's views")} views={[
      { to: "/m/studio", label: s.text("البطاقات", "Cards") },
      { to: "/m/studio/profiles", label: s.text("ملفات الكتابة", "Writing profiles") },
    ]} />
  );
}

/** The designer's views; learning from past designs is for people who may make designs. */
export function DesignerViews() {
  const s = useStudio();
  const canMake = useHas("marketing", "designer.make");
  return (
    <StudioViews label={s.text("أقسام المصمم", "The designer's views")} views={[
      { to: "/m/studio/designer", label: s.text("التصاميم", "Designs") },
      { to: "/m/studio/designer/profiles", label: s.text("ملفات التصميم", "Design profiles") },
      ...(canMake ? [{ to: "/m/studio/designer/learn", label: s.text("تعلّم من تصاميمنا", "Learn from our designs") }] : []),
    ]} />
  );
}

export interface StudioFilter<K extends string> { key: K; label: string; count: number }

/**
 * A list's status filter as the standard quick chips (P8.2, P11.3), each with its count, and how many rows show.
 * `onPress` decides what a press does: toggle a status in or out, or choose one of a few exclusive ones.
 */
export function StudioFilters<K extends string>({ label, filters, on, onPress, shown }: {
  label: string; filters: StudioFilter<K>[]; on: K[]; onPress: (key: K, pressed: boolean) => void; shown: string;
}) {
  const s = useStudio();
  return (
    <div className="studio-filters" role="group" aria-label={label} dir={s.ar ? "rtl" : "ltr"}>
      {filters.map((f) => (
        <FilterChip key={f.key} pressed={on.includes(f.key)} onChange={(pressed) => onPress(f.key, pressed)}>
          <span>{f.label}</span> <Num className="studio-filters__chip-count">{f.count}</Num>
        </FilterChip>
      ))}
      <span className="studio-filters__count" aria-live="polite">{shown}</span>
    </div>
  );
}

/** Loads something, re-reads it on demand, and keeps the last error in words. */
export function useLoad<T>(read: () => Promise<T>, keys: unknown[] = []) {
  const { ar } = useStudio();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const reload = useCallback(async () => {
    try { setData(await read()); setError(null); }
    catch (e) { setError(writerErrorText(e, ar)); }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ar, ...keys]);
  useEffect(() => { void reload(); }, [reload]);
  return { data, error, reload, setError };
}

/** Runs one action at a time, and says what went wrong in the reader's language. */
export function useAct() {
  const { ar } = useStudio();
  const addToast = useAppStore((x) => x.addToast);
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (work: () => Promise<unknown>, done?: string): Promise<boolean> => {
    setBusy(true);
    try {
      await work();
      if (done) addToast(done, "success");
      return true;
    } catch (e) {
      addToast(writerErrorText(e, ar), "error");
      return false;
    } finally { setBusy(false); }
  }, [addToast, ar]);
  return { busy, run };
}

export const usd = (v: number | null | undefined, ar: boolean) => (v == null ? "—" : ar ? `${(Math.round(v * 100) / 100).toLocaleString("ar-SA")} دولار` : `$${(Math.round(v * 100) / 100).toFixed(2)}`);
