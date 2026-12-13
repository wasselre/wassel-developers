/**
 * A profile's settings: eight groups in compact cards, two columns on a computer, with the profile's samples beside them.
 * The samples are the saved version's; a change shows on them only after a save has drawn new ones, and the panel says so.
 */
import { useMemo, useState, type ReactNode } from "react";
import { ChoiceButtons } from "@/components/ui/standard/ChoiceButtons";
import { Switch } from "@/components/ui/standard/Field";
import { RangeField } from "@/components/ui/standard/RangeField";
import { MultiSelectField } from "@/components/ui/standard/SelectField";
import type { DesignProfileVersion } from "@/lib/studioDesigner/client";
import { cleanDesignSettings, type DesignSettings } from "@/lib/studioDesigner/core";
import { displayNumber } from "../../lib/displayNumber";
import { useMarketingDraft } from "../../MarketingFeedback";
import { MarketingButton, MarketingSaveBar } from "../../StandardControls";
import { useStudio } from "../../StudioWorkspace";
import { StudioCard, StudioColumns, type StudioAccount } from "../pieces";
import { DesignPreview, formatLabel } from "./common";
import { getAt, GROUPS, setAt, type FieldDef, type L } from "./settingsGroups";

/** Reading order down each column: the words and where they may land, then everything around them. Both end about level. */
const COLUMNS = [[0, 1, 2, 7], [3, 4, 5, 6]].map((column) => column.map((i) => GROUPS[i]!));
/** Short controls share a row where the card has room for two; choices keep the whole width. */
const HALF: FieldDef["kind"][] = ["bool", "pct", "px"];

export function SettingsEditor({ v, canEdit, busy, account, urls, failed, onDraft, onSave }: {
  v: DesignProfileVersion; canEdit: boolean; busy: boolean; account: StudioAccount; urls: Record<string, string>; failed: boolean;
  onDraft: (s: DesignSettings) => void; onSave: () => Promise<boolean>;
}) {
  const st = useStudio();
  const base = useMemo(() => cleanDesignSettings(v.settings), [v.settings]);
  const [s, setS, clearDraft] = useMarketingDraft<DesignSettings>(`design-profile-settings:${v.profile_id}`, base, { ready: true, canEdit, version: `${v.profile_id}:${v.version}`, clean: cleanDesignSettings });
  onDraft(s);
  const dirty = JSON.stringify(s) !== JSON.stringify(base);
  const ro = !canEdit || busy;
  const put = (path: string, val: unknown) => setS((cur) => cleanDesignSettings(setAt(cur, path, val)));
  const label = (o: L) => (st.ar ? o.ar : o.en);
  const n = (x: number) => displayNumber(x);
  const pct = (x: number) => `${n(Math.round(x * 100))}%`;
  const range = (name: string, x: number, min: number, max: number, step: number, text: (x: number) => string, onChange: (x: number) => void) => (
    <div className="dz-range">
      <RangeField label={name} value={x} min={min} max={max} step={step} valueText={text(x)} minText={text(min)} maxText={text(max)} disabled={ro} onChange={onChange} />
      <b aria-hidden="true"><bdi>{text(x)}</bdi></b>
    </div>
  );
  const named = (f: FieldDef, control: ReactNode) => (
    <><span className="dz-field__label">{label(f)}{f.hint && <small> · {label(f.hint)}</small>}</span>{control}</>
  );
  const control = (f: FieldDef): ReactNode => {
    const val = getAt(s, f.path);
    if (f.kind === "choice") {
      return named(f, <ChoiceButtons label={label(f)} value={String(val ?? "")} onChange={(v) => put(f.path, v)}
        options={f.options.map((o) => ({ value: o.v, label: label(o), disabled: ro }))} />);
    }
    if (f.kind === "multi") {
      const list = Array.isArray(val) ? (val as string[]) : [];
      const options = f.options.map((option) => ({ value: option.v, label: label(option) }));
      // Few choices say themselves which are on; only a longer list, whose order counts, also lists them in order.
      if (options.length <= 7) return named(f, <ChoiceButtons multiple label={label(f)} value={list} onChange={(next) => put(f.path, next)} options={options.map((o) => ({ ...o, disabled: ro }))} />);
      return <MultiSelectField label={label(f)} value={list} disabled={ro} options={options} onChange={(next) => put(f.path, next)} />;
    }
    if (f.kind === "bool") {
      return <Switch label={label(f)} description={f.hint ? label(f.hint) : val === true ? st.text("نعم", "Yes") : st.text("لا", "No")} checked={val === true} disabled={ro} onChange={(on) => put(f.path, on)} />;
    }
    if (f.kind === "pct" || f.kind === "px") {
      const name = f.hint ? `${label(f)} · ${label(f.hint)}` : label(f);
      return range(name, typeof val === "number" ? val : f.min, f.min, f.max, f.kind === "pct" ? 0.01 : 1, f.kind === "pct" ? pct : n, (x) => put(f.path, x));
    }
    const z = Array.isArray(val) ? (val as [number, number]) : null;
    return named(f, <>
      <ChoiceButtons label={label(f)} value={z ? "set" : "falls"} onChange={(v) => put(f.path, v === "set" ? (z ?? [0.45, 0.85]) : null)}
        options={[{ value: "falls", label: st.text("كما يقع", "As it falls"), disabled: ro }, { value: "set", label: st.text("حدّد مكانه", "Set its place"), disabled: ro }]} />
      {z && ([st.text("أعلاه", "Top"), st.text("قاعدته", "Base")]).map((name, i) => (
        <div key={name}>{range(name, z[i]!, 0.06, 0.97, 0.01, pct, (x) => { const next = [...z] as [number, number]; next[i] = x; put(f.path, next); })}</div>
      ))}
    </>);
  };
  return (
    <div className="dz-settings">
      <StudioColumns stickySide main={
        <div className="dz-groups">
          {COLUMNS.map((groups, i) => (
            <div key={i} className="dz-groups__col">
              {groups.map((g) => (
                // What costs money stays in sight; the other groups' explanations sit behind their ⓘ (P13.S7.4).
                <StudioCard key={g.en} title={label(g)} help={g.paid ? undefined : { topic: label(g), text: label(g.note) }}>
                  {g.paid && <p className="dz-note">{label(g.note)}</p>}
                  <div className="dz-fields">
                    {g.fields.map((f) => <div key={f.path} className={`dz-field${HALF.includes(f.kind) ? " dz-field--half" : ""}`}>{control(f)}</div>)}
                  </div>
                </StudioCard>
              ))}
            </div>
          ))}
        </div>
      } side={<SamplePanel v={v} account={account} urls={urls} failed={failed} changed={dirty} />} />
      {canEdit && (
        <div className="dz-savebar">
          <p role="status">{dirty
            ? st.text("الحفظ ينشئ نسخة جديدة ويرسم عيناتها. النسخة المعتمدة الآن تبقى حتى تعتمد الجديدة.", "Saving makes a new version and draws its samples. The approved version stays until you approve the new one.")
            : st.text("لا تغييرات.", "No changes.")}</p>
          <MarketingSaveBar>
            <MarketingButton type="button" className="app-btn" disabled={!dirty || busy} onClick={() => clearDraft(base)} busy={Boolean(busy)}>{st.text("تراجع", "Undo")}</MarketingButton>
            <MarketingButton type="button" className="app-btn primary" disabled={!dirty || busy} onClick={async () => { if (await onSave()) clearDraft(s); }} busy={Boolean(busy)}>{st.text("احفظ وارسم العينات", "Save and draw samples")}</MarketingButton>
          </MarketingSaveBar>
        </div>
      )}
    </div>
  );
}

/** The saved version's samples in the phone, one at a time. */
function SamplePanel({ v, account, urls, failed, changed }: { v: DesignProfileVersion; account: StudioAccount; urls: Record<string, string>; failed: boolean; changed: boolean }) {
  const s = useStudio();
  const [at, setPlace] = useState(0);
  const sample = v.samples[Math.min(at, v.samples.length - 1)];
  return (
    <StudioCard title={s.text("عينة من الملف", "A sample of the profile")} className="dz-side">
      {sample ? (
        <>
          <DesignPreview label={s.text("عينة من الملف في الهاتف", "A sample of the profile in the phone")} deviceCaption={s.text(`عينة · النسخة ${v.version}`, `Sample · version ${v.version}`)} format={sample.format} purpose="organic" account={account}
            picture={urls[sample.path] ? { url: urls[sample.path]!, alt: sample.headline } : undefined}
            emptyText={failed ? s.text("تعذّر فتح الصورة", "The picture could not be opened") : s.text("تُحمَّل الصورة…", "Loading the picture…")} />
          {v.samples.length > 1 && (
            <div className="dz-picks" role="group" aria-label={s.text("العينات", "Samples")}>
              {v.samples.map((x, i) => (
                <button key={x.path} type="button" className="dz-pick" aria-pressed={x === sample} aria-label={`${s.text("العينة", "Sample")} ${i + 1} · ${formatLabel(x.format, s.ar)} · ${x.headline}`} onClick={() => setPlace(i)}>
                  {urls[x.path] ? <img src={urls[x.path]} alt="" loading="lazy" /> : <bdi>{i + 1}</bdi>}
                </button>
              ))}
            </div>
          )}
        </>
      ) : <p className="dz-quiet">{s.text("لا عينات لهذه النسخة بعد. تُرسم حين تحفظ.", "This version has no samples yet. They are drawn when you save.")}</p>}
      {changed && sample && <p className="dz-note">{s.text("تغييراتك لا تظهر هنا حتى تحفظ وتُرسم عينات جديدة.", "Your changes don't show here until you save and new samples are drawn.")}</p>}
    </StudioCard>
  );
}
