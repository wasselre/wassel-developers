/**
 * A new design as one task: the approved words, the design profile and the sizes, with the phone beside them. The phone
 * shows the chosen words and the profile's own samples, never a pretend result. Creating only opens the design; drawing is
 * its own press on the design's page, because it costs money.
 */
import { useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/standard/Button";
import { TextField } from "@/components/ui/standard/Field";
import { FormatPicker } from "@/components/ui/standard/FormatPicker";
import { standardLinkClassName } from "@/components/ui/standard/Link";
import { searchMatches } from "@/components/ui/standard/search";
import { TaskPage } from "@/components/ui/standard/TaskPage";
import { ViewSwitch, viewSwitchTabId } from "@/components/ui/standard/ViewSwitch";
import type { DesignProfileRow } from "@/lib/studioDesigner/client";
import type { FormatKey } from "@/lib/studioDesigner/core";
import type { WritingCard } from "@/lib/studioWriter/client";
import { MarketingReadFeedback, useMarketingDesignerApi, useMarketingSignedUrls } from "../../MarketingFeedback";
import { designerSizes } from "../../lib/sizeChoices";
import { useStudio } from "../../StudioWorkspace";
import { useLoad } from "../common";
import { StudioCard, StudioColumns, type StudioAccount } from "../pieces";
import { DesignPreview, formatLabel, PURPOSE, SignedPicture, SIZES } from "./common";
import { missingForDesign } from "./designState";

/** Choices shown before «show all», so the sizes stay near the top of the task. */
const FEW = 6;

export interface NewDesignDraft { cardId: string; profileId: string; formats: FormatKey[] }

export function NewDesign({ draft, onChange, cards, profiles, account, busy, onCreate, onClose, children }: {
  draft: NewDesignDraft;
  onChange: (next: NewDesignDraft) => void;
  /** Approved words and approved profiles only; null while they are being read. */
  cards: WritingCard[] | null;
  profiles: DesignProfileRow[] | null;
  account: StudioAccount;
  busy: boolean;
  onCreate: () => Promise<boolean>;
  onClose: () => void;
  /** The page's own messages: a failed read or a refused create. */
  children?: ReactNode;
}) {
  const s = useStudio();
  const api = useMarketingDesignerApi();
  const [size, setSize] = useState<FormatKey>(draft.formats[0] ?? "4x5");
  const card = cards?.find((c) => c.id === draft.cardId) ?? null;
  const profile = profiles?.find((p) => p.id === draft.profileId) ?? null;
  // A design is drawn with the approved version, so its samples are the ones to show, not a newer draft's.
  const key = (profiles ?? []).map((p) => `${p.id}:${p.approved_version ?? 0}`).join(",");
  const versions = useLoad(() => api.currentVersions((profiles ?? []).map((p) => ({ id: p.id, current_version: p.approved_version ?? 0 }))), [key]);
  const samplesOf = (id: string) => versions.data?.find((v) => v.profile_id === id)?.samples ?? [];
  const pics = useMarketingSignedUrls(useMemo(() => (versions.data ?? []).flatMap((v) => v.samples.slice(0, 3).map((x) => x.path)).slice(0, 60), [versions.data]));
  const missing = missingForDesign(draft.cardId, draft.profileId);
  const shownSize = draft.formats.includes(size) ? size : draft.formats[0]!;
  const purpose = card?.purpose ?? "paid";
  return (
    <TaskPage title={s.text("تصميم جديد", "A new design")} layout="form" onClose={onClose} closeBlocked={busy}
      secondary={{ label: s.text("كل التصاميم", "All designs"), onClick: onClose }}
      help={{ topic: s.text("تصميم جديد", "A new design"), content: s.text("اختر كلمات معتمدة وملف تصميم معتمدًا والمقاسات. يُفتح التصميم بعدها، والرسم ضغطة مستقلة في صفحته.", "Choose approved words, an approved design profile and the sizes. The design opens next; drawing is its own press on its page.") }}
      primary={{
        label: s.text("أنشئ التصميم", "Create the design"), busy, onClick: async () => { await onCreate(); },
        disabledReason: missing === "both" ? s.text("اختر الكلمات وملف التصميم أولًا.", "Choose the words and the design profile first.")
          : missing === "words" ? s.text("اختر الكلمات المعتمدة أولًا.", "Choose the approved words first.")
            : missing === "profile" ? s.text("اختر ملف التصميم أولًا.", "Choose the design profile first.") : undefined,
      }}>
      {children}
      <StudioColumns stickySide main={<>
        <StudioCard level={2} title={s.text("الكلمات المعتمدة", "The approved words")}>
          <Choices rows={cards} chosen={draft.cardId} label={s.text("الكلمات المعتمدة", "The approved words")} search={s.text("ابحث في الكلمات", "Search the words")}
            words={(c) => [c.draft?.headline, c.draft?.sub, ...(c.draft?.benefits ?? []), s.projectName(c.project_id)]} disabled={busy}
            empty={<>{s.text("لا كلمات معتمدة بعد.", "No approved words yet.")} <Link className={standardLinkClassName(undefined, true)} to="/m/studio">{s.text("افتح الكاتب", "Open the writer")}</Link></>}
            onChoose={(id) => onChange({ ...draft, cardId: id })}
            draw={(c) => <>
              <strong><bdi>{c.draft?.headline}</bdi></strong>
              {(c.draft?.sub || c.draft?.benefits.length) ? <span className="dz-choice__text"><bdi>{c.draft.sub || c.draft.benefits.join(" · ")}</bdi></span> : null}
              <span className="dz-choice__meta">{s.projectName(c.project_id)} · {s.ar ? PURPOSE[c.purpose].ar : PURPOSE[c.purpose].en}</span>
            </>} />
        </StudioCard>
        <StudioCard level={2} title={s.text("ملف التصميم", "The design profile")}>
          <Choices rows={profiles} chosen={draft.profileId} label={s.text("ملف التصميم", "The design profile")} search={s.text("ابحث في الملفات", "Search the profiles")}
            words={(p) => [p.name_ar, p.name_en, String(p.profile_no)]} disabled={busy} pictures
            empty={<>{s.text("لا ملفات معتمدة بعد.", "No approved profiles yet.")} <Link className={standardLinkClassName(undefined, true)} to="/m/studio/designer/profiles">{s.text("افتح ملفات التصميم", "Open the design profiles")}</Link></>}
            onChoose={(id) => onChange({ ...draft, profileId: id })}
            draw={(p) => {
              const first = samplesOf(p.id)[0];
              return <>
                <span className="dz-choice__pic">{first ? <SignedPicture url={pics.urls[first.path]} failed={Boolean(pics.error)} alt="" /> : <span className="dz-nopic">{versions.data ? s.text("بلا عينات", "No samples") : s.text("تُحمَّل الصورة…", "Loading the picture…")}</span>}</span>
                <strong><bdi>{p.profile_no}</bdi> · {s.ar ? p.name_ar : p.name_en}</strong>
              </>;
            }} />
        </StudioCard>
        <StudioCard level={2} title={s.text("المقاسات", "The sizes")}>
          <FormatPicker multiple hideLabel label={s.text("المقاسات", "The sizes")} options={designerSizes(SIZES, s.ar, purpose)} value={draft.formats} disabled={busy}
            keepOne={s.text("اختر مقاسًا واحدًا على الأقل.", "Choose at least one size.")}
            onChange={(next) => {
              const added = SIZES.find((f) => next.includes(f) && !draft.formats.includes(f));
              if (added) setSize(added);
              if (next.length) onChange({ ...draft, formats: SIZES.filter((f) => next.includes(f)) });
            }} />
        </StudioCard>
      </>} side={
        <StudioCard label={s.text("معاينة", "Preview")} className="dz-side">
          {draft.formats.length > 1 && (
            <ViewSwitch id="dz-new-size" panelId="dz-new-phone" className="dz-sizes" label={s.text("المقاس في المعاينة", "The size in the preview")} value={shownSize}
              onChange={(next) => setSize(next as FormatKey)} items={draft.formats.map((f) => ({ key: f, label: formatLabel(f, s.ar) }))} />
          )}
          <div id="dz-new-phone" role={draft.formats.length > 1 ? "tabpanel" : undefined} aria-labelledby={draft.formats.length > 1 ? viewSwitchTabId("dz-new-size", shownSize) : undefined}>
            <DesignPreview label={s.text("الكلمات المختارة في الهاتف", "The chosen words in the phone")} format={shownSize} purpose={purpose} account={account}
              words={card?.draft ?? null} caption={card?.draft?.caption} cta={card ? card.brief.cta || account.cta : undefined} emptyText={s.text("اختر الكلمات لتظهر هنا", "Choose words to see them here")} />
          </div>
          {profile && samplesOf(profile.id).length > 0 && (
            <div className="dz-own">
              <strong>{s.text("عينات هذا الملف", "This profile's samples")}</strong>
              <div className="dz-own__row">
                {samplesOf(profile.id).slice(0, 3).map((x) => <span key={x.path} className="dz-own__pic"><SignedPicture url={pics.urls[x.path]} failed={Boolean(pics.error)} alt={x.headline} /></span>)}
              </div>
              <p>{s.text("رُسمت بكلمات أخرى لترى الأسلوب. تصميمك يُرسم بعد إنشائه.", "Drawn with other words, to show the style. Yours is drawn after you create it.")}</p>
            </div>
          )}
          {versions.error && <MarketingReadFeedback reads={[versions]} />}
          {pics.error && !pics.denied && <MarketingReadFeedback reads={[pics]} />}
        </StudioCard>
      } />
    </TaskPage>
  );
}

/** Small cards to pick one from, with a search once there are many. */
function Choices<T extends { id: string }>({ rows, chosen, label, search, words, draw, empty, disabled, pictures, onChoose }: {
  rows: T[] | null; chosen: string; label: string; search: string; words: (row: T) => (string | null | undefined)[];
  draw: (row: T) => ReactNode; empty: ReactNode; disabled: boolean; pictures?: boolean; onChoose: (id: string) => void;
}) {
  const s = useStudio();
  const [query, setQuery] = useState("");
  const [all, setAll] = useState(false);
  if (!rows) return <p className="dz-quiet">{s.text("جارٍ التحميل…", "Loading…")}</p>;
  if (!rows.length) return <p className="dz-quiet">{empty}</p>;
  const found = rows.filter((row) => searchMatches(query, ...words(row).map((x) => x ?? undefined)));
  // The chosen one stays in sight even when it is not among the first.
  const shown = all ? found : found.filter((row, i) => i < FEW || row.id === chosen);
  return (
    <>
      {rows.length > FEW && <TextField type="search" label={search} value={query} onChange={setQuery} />}
      <div className={`dz-choices${pictures ? " dz-choices--pictures" : ""}`} role="group" aria-label={label}>
        {shown.map((row) => (
          <button key={row.id} type="button" className="dz-choice" aria-pressed={row.id === chosen} disabled={disabled} onClick={() => onChoose(row.id === chosen ? "" : row.id)}>{draw(row)}</button>
        ))}
      </div>
      {!found.length && <p className="dz-quiet">{s.text("لا نتائج. جرّب كلمة أخرى.", "Nothing found. Try another word.")}</p>}
      {shown.length < found.length && <Button tone="secondary" onClick={() => setAll(true)}>{s.text(`اعرض الكل (${found.length})`, `Show all (${found.length})`)}</Button>}
    </>
  );
}
