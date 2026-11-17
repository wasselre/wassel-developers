import { useCallback, useEffect, useState } from "react";
import { NavLink } from "react-router-dom";
import { FilterChip } from "@/components/ui/standard/Chips";
import { Num } from "@/components/ui/standard/Num";
import { displayNumber } from "../lib/displayNumber";
import { useNarrowScreen } from "@/components/ui/standard/responsive";
import { writerErrorText } from "@/lib/studioWriter/client";
import { useAppStore } from "@/stores/appStore";
import { useStudio } from "../StudioWorkspace";
import "@/components/ui/standard/tokens.css";
import "@/components/ui/standard/Tabs.css";
import "./studioViews.css";

/*
 * Studio's navigation is the workspace's section strip alone (workspace/nav.ts: الطلبات، الكاتب، المصمم،
 * البروشورات، الهوية، مواد تسويقية). Under it a page draws at most one tab-like row of its own: the writer's and
 * the designer's sub-view switch below (learning is a page under each one's profiles). Status rows are filter chips, and record pages lead back with their own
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

/** The writer's two views: its cards, and the writing profiles they are written with. Learning is a page of its own. */
export function WriterViews() {
  const s = useStudio();
  return (
    <StudioViews label={s.text("عروض الكاتب", "The writer's views")} views={[
      { to: "/m/studio", label: s.text("البطاقات", "Cards") },
      { to: "/m/studio/profiles", label: s.text("ملفات الكتابة", "Writing profiles") },
    ]} />
  );
}

/** The designer's two views, as the writer's; learning from past designs is opened from ملفات التصميم. */
export function DesignerViews() {
  const s = useStudio();
  return (
    <StudioViews label={s.text("عروض المصمم", "The designer's views")} views={[
      { to: "/m/studio/designer", label: s.text("التصاميم", "Designs") },
      { to: "/m/studio/designer/profiles", label: s.text("ملفات التصميم", "Design profiles") },
    ]} />
  );
}

/** A counted thing, in Arabic with its number agreement and in English. */
export interface CountNoun { one: string; two: string; plural: string; none: string; en: [string, string] }
export const CARDS: CountNoun = { one: "بطاقة واحدة", two: "بطاقتان", plural: "بطاقات", none: "لا بطاقات", en: ["card", "cards"] };
export const PROFILES: CountNoun = { one: "ملف واحد", two: "ملفان", plural: "ملفات", none: "لا ملفات", en: ["profile", "profiles"] };
export const DESIGNS: CountNoun = { one: "تصميم واحد", two: "تصميمان", plural: "تصاميم", none: "لا تصاميم", en: ["design", "designs"] };

/** «بطاقة واحدة», «بطاقتان», «3 بطاقات», «11 بطاقة» (the singular from 11 on, and for 100, 200…); "2 cards". */
export function countText(n: number, noun: CountNoun, ar: boolean): string {
  if (!ar) return `${n} ${n === 1 ? noun.en[0] : noun.en[1]}`;
  if (n === 0) return noun.none;
  if (n === 1) return noun.one;
  if (n === 2) return noun.two;
  const rest = n % 100;
  if (rest >= 3 && rest <= 10) return `${n} ${noun.plural}`;
  return `${n} ${noun.one.split(" ")[0]}`;
}

export interface StudioFilter<K extends string> { key: K; label: string; count: number }

/**
 * A list's status filter as the standard quick chips (P8.2, P11.3), each with its count; they toggle at once, and
 * the caller decides what none on shows. Beside them: how many rows show, and «مسح التصفية» while any chip is on.
 */
export function StudioFilters<K extends string>({ label, filters, on, onChange, shown, total, noun }: {
  label: string; filters: StudioFilter<K>[]; on: K[]; onChange: (on: K[]) => void; shown: number; total: number; noun: CountNoun;
}) {
  const s = useStudio();
  // «0 من 2» when nothing matches, never «لا بطاقات من 2».
  const part = shown === 0 ? "0" : countText(shown, noun, true);
  const count = shown === total ? countText(total, noun, s.ar) : s.text(`${part} من ${total}`, `${shown} of ${countText(total, noun, false)}`);
  return (
    <div className="studio-filters" role="group" aria-label={label} dir={s.ar ? "rtl" : "ltr"}>
      {filters.map((f) => (
        <FilterChip key={f.key} pressed={on.includes(f.key)} onChange={(pressed) => onChange(pressed ? [...on, f.key] : on.filter((k) => k !== f.key))}>
          <span>{f.label}</span> <Num className="studio-filters__chip-count">{f.count}</Num>
        </FilterChip>
      ))}
      <span className="studio-filters__count" aria-live="polite">{count}</span>
      {on.length > 0 && <button type="button" className="studio-filters__clear" onClick={() => onChange([])}>{s.text("مسح التصفية", "Clear the filter")}</button>}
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

export const usd = (v: number | null | undefined, ar: boolean) => (v == null ? "—" : ar ? `${displayNumber(Math.round(v * 100) / 100)} دولار` : `$${(Math.round(v * 100) / 100).toFixed(2)}`);
