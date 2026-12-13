/**
 * The designs as picture cards, or as a list. A drawn design shows its own picture through the same signed links its page
 * uses; one not drawn yet shows its words, which say they are words only.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/standard/Button";
import { StatusChip } from "@/components/ui/standard/Chips";
import { DataList, type DataColumn } from "@/components/ui/standard/DataList";
import { useNarrowScreen } from "@/components/ui/standard/responsive";
import type { DesignRow } from "@/lib/studioDesigner/client";
import type { WritingCard } from "@/lib/studioWriter/client";
import { MarketingReadFeedback, useMarketingSignedUrls } from "../../MarketingFeedback";
import { Status, dateText, useStudio } from "../../StudioWorkspace";
import { StudioGrid, WordsArt, type GridList, type StudioAccount } from "../pieces";
import { chipTone, DESIGN_STEP, formatLabel, SHAPE, SignedPicture } from "./common";

/** One read of links signs up to 60 pictures, so the cards come in pages of fewer than that. */
const PAGE = 48;

export interface DesignCardsProps {
  designs: DesignRow[];
  cards: WritingCard[];
  account: StudioAccount;
  profileLabel: (id: string) => string;
}

export function DesignCards({ layout, label, ...rest }: DesignCardsProps & { layout: GridList; label: string }) {
  const s = useStudio();
  const [pages, setPages] = useState(1);
  const { designs } = rest;
  const shown = designs.slice(0, pages * PAGE);
  return (
    <div className="dz-cards">
      {Array.from({ length: Math.ceil(shown.length / PAGE) }, (_, i) => (
        <CardsPage key={i} {...rest} designs={shown.slice(i * PAGE, (i + 1) * PAGE)} layout={layout} label={label} />
      ))}
      {designs.length > shown.length && (
        <Button tone="secondary" onClick={() => setPages(pages + 1)}>{s.text(`اعرض المزيد (بقي ${designs.length - shown.length})`, `Show more (${designs.length - shown.length} left)`)}</Button>
      )}
    </div>
  );
}

function CardsPage({ designs, cards, account, profileLabel, layout, label }: DesignCardsProps & { layout: GridList; label: string }) {
  const s = useStudio();
  const pics = useMarketingSignedUrls(useMemo(() => designs.flatMap((d) => (d.renders[0] ? [d.renders[0].path] : [])), [designs]));
  const items = designs.map((d) => {
    const card = cards.find((c) => c.id === d.card_id);
    const words = d.words ?? card?.draft ?? null;
    return {
      id: d.id, d, words, headline: words?.headline || s.text("كلمات محذوفة", "Words removed"),
      to: `/m/studio/designer/designs/${d.id}`, // A size keeps its name and numbers on one line.
      sizes: d.formats.map((f) => formatLabel(f, s.ar).replace(/ /g, "\u00a0")).join("\u00a0· "),
    };
  });
  type Item = (typeof items)[number];
  const picture = ({ d, words, headline }: Item) => {
    const first = d.renders[0];
    if (first) return <SignedPicture url={pics.urls[first.path]} failed={Boolean(pics.error)} alt={headline} />;
    return <WordsArt format={SHAPE[d.formats[0] ?? "4x5"]} headline={words?.headline} subline={words?.sub} lines={words?.benefits} color={account.color} logoUrl={account.account.avatarUrl} />;
  };
  const refused = pics.error && !pics.denied ? <MarketingReadFeedback reads={[pics]} /> : null;
  if (layout === "list") return <>{refused}<DesignList items={items} profileLabel={profileLabel} thumb={(item) => picture(item as Item)} /></>;
  return (
    <>
      {refused}
      <StudioGrid min="small" label={label}>
        {items.map((item) => (
          <Link key={item.id} className="dz-card" to={item.to}>
            <span className="dz-card__pic">{picture(item)}</span>
            <span className="dz-card__top">
              <Status tone={DESIGN_STEP[item.d.step].tone}>{s.ar ? DESIGN_STEP[item.d.step].ar : DESIGN_STEP[item.d.step].en}</Status>
            </span>
            <strong className="dz-card__title"><bdi>{item.headline}</bdi></strong>
            {item.d.attention && <span className="dz-attention"><bdi>{item.d.attention}</bdi></span>}
            <span className="dz-card__line">{s.projectName(item.d.project_id)}</span>
            <span className="dz-card__line">{profileLabel(item.d.profile_id)} · <bdi>v{item.d.profile_version}</bdi></span>
            <span className="dz-card__foot"><span>{item.sizes}</span><span>{dateText(item.d.updated_at, s.ar, true)}</span></span>
          </Link>
        ))}
      </StudioGrid>
    </>
  );
}

interface ListItem { id: string; d: DesignRow; headline: string; to: string; sizes: string; [key: string]: unknown }

/** Room the list needs for a column of each fact. With less, on a tablet or beside an open menu, two columns hold them all. */
const ALL_COLUMNS = 940;

function DesignList({ items, profileLabel, thumb }: { items: ListItem[]; profileLabel: (id: string) => string; thumb: (item: ListItem) => JSX.Element }) {
  const s = useStudio();
  const navigate = useNavigate();
  const phone = useNarrowScreen();
  const box = useRef<HTMLDivElement>(null);
  const [tight, setTight] = useState(false);
  useEffect(() => {
    const node = box.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(() => setTight(node.clientWidth < ALL_COLUMNS));
    watch.observe(node);
    return () => watch.disconnect();
  }, []);
  const step = (x: ListItem) => ({ label: s.ar ? DESIGN_STEP[x.d.step].ar : DESIGN_STEP[x.d.step].en, tone: chipTone(DESIGN_STEP[x.d.step].tone) });
  const shapes = (x: ListItem) => <bdi>{x.d.formats.map((f) => SHAPE[f]).join(" · ")}</bdi>;
  const compact: DataColumn<ListItem>[] = [
    {
      key: "headline", label: s.text("التصميم", "Design"), kind: "text", primary: true,
      render: (x) => (
        <span className="dz-list__name">
          <span className="dz-list__pic" aria-hidden="true">{thumb(x)}</span>
          <span className="dz-list__facts">
            <span><bdi>{x.headline}</bdi></span>
            <small className="dz-list__pair"><span>{s.projectName(x.d.project_id)}</span>{shapes(x)}</small>
            <small>{profileLabel(x.d.profile_id)} · <bdi>v{x.d.profile_version}</bdi></small>
          </span>
        </span>
      ),
    },
    { key: "step", label: s.text("الحالة", "Status"), kind: "status", value: step, render: (x) => <span className="dz-list__facts"><span><StatusChip tone={step(x).tone}>{step(x).label}</StatusChip></span><small>{dateText(x.d.updated_at, s.ar)}</small></span> },
  ];
  const columns: DataColumn<ListItem>[] = [
    { key: "headline", label: s.text("التصميم", "Design"), kind: "text", primary: true, phone: "title", render: (x) => <span className="dz-list__name"><span className="dz-list__pic" aria-hidden="true">{thumb(x)}</span><span><bdi>{x.headline}</bdi></span></span> },
    { key: "project", label: s.text("المشروع", "Project"), kind: "text", phone: "fact", value: (x) => s.projectName(x.d.project_id) },
    { key: "profile", label: s.text("ملف التصميم", "Design profile"), kind: "text", phone: false, value: (x) => `${profileLabel(x.d.profile_id)} · v${x.d.profile_version}`, render: (x) => <span className="dz-list__one" title={`${profileLabel(x.d.profile_id)} · v${x.d.profile_version}`}>{profileLabel(x.d.profile_id)} · <bdi>v{x.d.profile_version}</bdi></span> },
    { key: "sizes", label: s.text("المقاسات", "Sizes"), kind: "text", phone: "fact", render: (x) => <span className="dz-list__one">{shapes(x)}</span> },
    { key: "step", label: s.text("الحالة", "Status"), kind: "status", phone: "chip", value: step },
    { key: "updated", label: s.text("آخر تغيير", "Last change"), kind: "date", phone: false, value: (x) => x.d.updated_at, render: (x) => <span className="dz-list__one" title={dateText(x.d.updated_at, s.ar, true)}>{dateText(x.d.updated_at, s.ar)}</span> },
  ];
  return (
    <div ref={box} className="dz-list" data-tight={(tight && !phone) || undefined}>
      <DataList rows={items} columns={tight && !phone ? compact : columns} pageSize={PAGE} openCue totalShownElsewhere lateReason={(x) => x.d.attention ?? undefined} onOpen={(x) => navigate(x.to)} />
    </div>
  );
}
