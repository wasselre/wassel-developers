import { useCallback, useEffect, useState } from "react";
import { NavLink } from "react-router-dom";
import { useHas } from "@/lib/access/useAccess";
import { writerErrorText } from "@/lib/studioWriter/client";
import { useAppStore } from "@/stores/appStore";
import { useStudio } from "../StudioWorkspace";

/** The Studio's views. Each opens with what the person holds. */
export function StudioNav() {
  const s = useStudio();
  const canLibrary = useHas("marketing", "assets.library");
  const canDesigner = useHas("marketing", "designer.view");
  const canBrochureMake = useHas("marketing", "studio.brochure_make");
  const canBrochureRelease = useHas("marketing", "studio.brochure_release");
  const canBrochures = canBrochureMake || canBrochureRelease;
  const items: [string, string][] = [
    ["/m/studio", s.text("الكاتب", "Writer")],
    ["/m/studio/profiles", s.text("ملفات الكتابة", "Writing profiles")],
    ["/m/studio/brand", s.text("الهوية", "Brand")],
    ...(canDesigner ? [["/m/studio/designer", s.text("المصمم", "Designer")] as [string, string]] : []),
    ...(canBrochures ? [["/m/studio/brochures", s.text("البروشورات", "Brochures")] as [string, string]] : []),
  ];
  return (
    <nav className="sec-nav" aria-label={s.text("أقسام الاستوديو", "Studio sections")}>
      {items.map(([to, label]) => <NavLink key={to} end={to === "/m/studio"} to={to} className={({ isActive }) => (isActive ? "on" : "")}>{label}</NavLink>)}
      {canLibrary && <NavLink to="/m/library">{s.text("مواد تسويقية", "Marketing material")}</NavLink>}
    </nav>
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
