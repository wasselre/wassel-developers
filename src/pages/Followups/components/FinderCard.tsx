import {
  MapPin, Wallet, Ruler, BedDouble, Bath, PackageCheck, AlertTriangle, Building2,
  ExternalLink, ShieldAlert, HelpCircle, ChevronDown, CheckSquare, Square, Send, LayoutGrid,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import ProjectUnitsModal from './ProjectUnitsModal';
import SuggestedUnits from './SuggestedUnits';
import type { FinderMatch, FinderBand, FinderMatchType, FinderSource, GeoStatus, OurFit } from '@/lib/matching/projectFinder';
import type { MatchRequirementsInput } from '@/lib/matching/requirements';
import { dealBadgeLabel, dealBadgeTone, type DealBadge } from '@/lib/market/dealBadge';
import { CLIENT_OPTION_STATUS_META, CLIENT_OPTION_STATUS_ORDER, type ClientOptionStatus } from '@/lib/matching/clientOptions';
import { resolveDeliveryStatus, deliveryLabel, formatHandoverMonth } from '@/lib/matching/deliveryStatus';
import type { ChatPdfContext } from '@/lib/projects/sendPdfToChat';
import { useSignedImage } from '@/lib/projects/useSignedImage';
import ContactAdvertiserButton from '@/components/market/ContactAdvertiserButton';
import QualityBadge from '@/components/market/QualityBadge';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip, type StatusTone } from '@/components/ui/standard/Chips';
import { riyalFirst, number as formatNumber } from '@/components/ui/standard/format';
import { Num } from '@/components/ui/standard/Num';
import { FuChoice, FuNotice, FuNoticeInView } from '../standard';
import '../followups.css';

/**
 * One project in the deterministic Project Finder (Phase 2), drawn on the design standard (P10.1 card, P11 chips).
 * Renders ONLY what /api/project-finder decided — score, band, match type, geography verification, distance, key
 * facts, data gaps, mismatch warnings. The card NEVER scores and writes nothing itself: the parent owns persistence.
 * Actions: the select (or «presented») toggle, Details, Show on map, Units, Send to client, and the option status.
 */

interface Props {
  item: FinderMatch;
  isAr: boolean;
  onOpenDetails: (item: FinderMatch) => void;
  /** Bulk-selection state for "Save selected to client options". */
  selected: boolean;
  onToggleSelect: (item: FinderMatch) => void;
  /** Single save of THIS card into the client's options. */
  onSaveOption: (item: FinderMatch) => void;
  onEliminate: (item: FinderMatch) => void;
  onReactivate: (item: FinderMatch) => void;
  saveState: 'idle' | 'saving' | 'saved';
  /** Status of an already-saved option for this source, or null if not saved yet. */
  existingStatus: ClientOptionStatus | null;
  /** Set/change this card's client-option status inline (main / presented / not
   *  interested / …). Ensures the option exists first. Omit → no status control. */
  onSetStatus?: (item: FinderMatch, status: ClientOptionStatus) => void;
  /** Send THIS project/listing to the connected client over WhatsApp — reuses
   *  the stored message if one exists, else starts the creation flow. The
   *  parent owns the flow modal. Omit → no send button. */
  onSendToClient?: (item: FinderMatch) => void;
  /** Jump to the MAP view and open/center THIS project's pin. Supplied only in
   *  list context (a map is available to switch to); omitted for the map's own
   *  selected-pin card and where the item has no coordinates. */
  onShowOnMap?: (item: FinderMatch) => void;
  /**
   * Standalone Project Finder (no client context): hide the select checkbox and
   * the save / eliminate / reactivate actions, leaving only "Details". Saving an
   * option requires a client to attach it to, which the standalone tool doesn't have.
   */
  hideClientActions?: boolean;
  /** When set (finder scoped to a client), the project's units popup lets the
   *  rep SEND the units-table + single-unit PDFs to the client, not just
   *  download them. Absent → download only. */
  chatPdf?: ChatPdfContext | null;
  /** The client the finder is scoped to. When set, the project's units popup
   *  gains a "Save to client options" action per unit (saving the unit + its
   *  parent project). Absent (standalone discovery) → no unit-save action. */
  clientId?: string | null;
  /** The requirements THIS search ran with. When present, the card ranks the
   *  project's units against them and shows the best 3 inline (catalog projects
   *  only). Absent → no suggested-units section. */
  requirements?: MatchRequirementsInput;
  /** The Quick Finder's slimmed card (2026-10-05, operator): only the two badges
   *  a rep needs — inside / outside the requested area, and ready / off-plan
   *  (with the handover date) — no source / geo-verification / confidence /
   *  distance / budget pills, no data gaps, no «Why this project?». */
  quick?: boolean;
  /** Replaces the «Suggested units» block (the Quick Finder passes the units
   *  that FULLY match the request, available only). */
  unitsSlot?: ReactNode;
  /** The follow-up finder (operator, 2026-10-05): the box at the top means «I
   *  presented this option» (ticked = the option exists with a presented-or-later
   *  status; the page saves it at once — no «Save options»), and once ticked a
   *  result menu beside it offers ONLY main focus / interested / not interested.
   *  The bottom status menu is hidden. */
  presentedMode?: boolean;
  /** What the last action on this card did, said inside the card and brought into view. */
  notice?: { text: string; tone: 'plain' | 'success' | 'danger'; id: number } | null;
}

/** Statuses that mean the option was shown to the client. */
const PRESENTED_STATUSES: ClientOptionStatus[] = ['presented', 'main_focus', 'interested', 'not_interested', 'reserved', 'closed'];
/** The outcomes a rep picks after presenting (presentedMode). */
const PRESENTATION_RESULTS: ClientOptionStatus[] = ['main_focus', 'interested', 'not_interested'];

const fmtNum = (n: number) => formatNumber(n, 0);

function fmtRange(v: unknown, unit: string): string | null {
  if (v == null) return null;
  if (typeof v === 'number' && Number.isFinite(v)) return `${fmtNum(v)} ${unit}`.trim();
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const min = typeof o.min === 'number' ? o.min : Number(o.min);
    const max = typeof o.max === 'number' ? o.max : Number(o.max);
    const hasMin = Number.isFinite(min);
    const hasMax = Number.isFinite(max);
    if (hasMin && hasMax) return min === max ? `${fmtNum(min)} ${unit}`.trim() : `${fmtNum(min)} – ${fmtNum(max)} ${unit}`.trim();
    if (hasMax) return `${fmtNum(max)} ${unit}`.trim();
    if (hasMin) return `${fmtNum(min)} ${unit}`.trim();
  }
  return null;
}

const UNIT_TYPE_AR: Record<string, string> = {
  apartment: 'شقة', apartments: 'شقة', flat: 'شقة', flats: 'شقة', penthouse: 'بنتهاوس',
  villa: 'فيلا', villas: 'فيلا', townhouse: 'تاون هاوس', townhouses: 'تاون هاوس',
  studio: 'استوديو', studios: 'استوديو', duplex: 'دوبلكس', duplexes: 'دوبلكس',
  floor: 'دور', floors: 'أدوار', land: 'أرض', lands: 'أرض', plot: 'أرض', plots: 'أرض',
};
const localizeUnitType = (v: string, isAr: boolean) => (isAr ? UNIT_TYPE_AR[v.trim().toLowerCase()] ?? v : v);

/** Deal-quality badge (Market Intelligence). Decision-support only — never ranking. */
function DealPill({ deal, isAr }: { deal: DealBadge; isAr: boolean }) {
  if (deal.kind === 'no_benchmark') return null;
  const tones: Record<string, StatusTone> = { good: 'success', high: 'danger', warn: 'sand', neutral: 'quiet', unknown: 'quiet' };
  const pct = deal.vs_median_pct != null ? ` (${deal.vs_median_pct > 0 ? '+' : ''}${deal.vs_median_pct}%)` : '';
  const showPct = deal.kind === 'strong_value' || deal.kind === 'premium_price' || deal.kind === 'fair_market' || deal.kind === 'potential_value';
  return <StatusChip tone={tones[dealBadgeTone(deal.kind)] ?? 'quiet'}>{dealBadgeLabel(deal.kind, isAr)}{showPct ? <Num>{pct}</Num> : ''}{deal.asking_only ? (isAr ? ' · أسعار معروضة' : ' · asking prices') : ''}</StatusChip>;
}

/** Ready vs off-plan with the expected handover month (the words of the shared DeliveryPill, on the standard chip). */
function DeliveryChip({ facts, isMarketListing, isAr }: { facts: Record<string, unknown>; isMarketListing: boolean; isAr: boolean }) {
  const { kind, handoverDate } = resolveDeliveryStatus(facts);
  if (kind === 'unknown' && isMarketListing) return null;
  const L = (ar: string, en: string) => (isAr ? ar : en);
  const handover = kind === 'off_plan' ? formatHandoverMonth(handoverDate, isAr) : null;
  return (
    <StatusChip tone={kind === 'ready' ? 'success' : kind === 'off_plan' ? 'sand' : 'quiet'}>
      {kind === 'unknown' ? L('حالة التسليم غير محددة', 'Delivery status unknown') : deliveryLabel(kind, isAr)}
      {kind === 'off_plan' && (handover ? L(` · التسليم ${handover}`, ` · handover ${handover}`) : L(' · موعد التسليم يُحدَّد لاحقًا', ' · handover date TBD'))}
    </StatusChip>
  );
}

const asCoord = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) && n !== 0 ? n : null;
};

export default function FinderCard({
  item, isAr, onOpenDetails, selected, onToggleSelect, saveState, existingStatus,
  onSetStatus, onSendToClient, onShowOnMap, hideClientActions, chatPdf, clientId, requirements, quick = false, unitsSlot,
  presentedMode = false, notice = null,
}: Props) {
  const L = (ar: string, en: string) => (isAr ? ar : en);
  const [showWhy, setShowWhy] = useState(false);
  const [showUnits, setShowUnits] = useState(false);
  const [imgError, setImgError] = useState(false);
  const f = item.facts;
  // Units belong to catalog projects (our_projects / all_projects); a market listing has none.
  const hasUnits = item.source !== 'market_listings';
  // "Show on map" only makes sense when the pin can actually be placed.
  const hasCoords = asCoord(f.latitude) != null && asCoord(f.longitude) != null;
  // Main image: raw URL (market listings) or files.id (projects) → a renderable URL.
  const imgUrl = useSignedImage(typeof f.image === 'string' && f.image ? f.image : null);

  const city = typeof f.city === 'string' ? f.city : '';
  const district = typeof f.district === 'string' ? f.district : '';
  const unitTypes = Array.isArray(f.unit_types)
    ? (f.unit_types as unknown[]).filter((x): x is string => typeof x === 'string').map((t) => localizeUnitType(t, isAr)).join('، ')
    : '';
  const cur = L('ر.س', 'SAR');
  const priceText = fmtRange(f.price_range, cur), price = priceText && riyalFirst(priceText);
  const area = fmtRange(f.area_range, L('م²', 'm²'));
  const beds = fmtRange(f.bedroom_range, '');
  const baths = fmtRange(f.bathroom_range, '');
  const avail = typeof f.available_units === 'number' ? f.available_units : null;
  // عمر العقار (years; 0 = new). Market listings carry the parsed Aqar age.
  const unitAge = typeof f.unit_age === 'number' && Number.isFinite(f.unit_age) ? f.unit_age : null;
  const unitAgeText = unitAge == null ? null
    : unitAge <= 0 ? L('جديد', 'New')
    : unitAge === 1 ? L('سنة', '1 yr')
    : unitAge === 2 ? L('سنتين', '2 yrs')
    : L(`${unitAge} سنوات`, `${unitAge} yrs`);
  // Aqar ad id — only market listings carry it.
  const adId = item.source === 'market_listings' && typeof f.external_id === 'string' && f.external_id ? f.external_id : null;
  const requiresVerify = item.source !== 'our_projects';
  const presented = !!existingStatus && PRESENTED_STATUSES.includes(existingStatus);

  return (
    <article className={`fu-project${presentedMode && presented ? ' fu-project--presented' : ''}`} data-project={item.project_id} aria-label={item.project_name}>
      {/* Main image (listing photo / project hero). Hidden if none or load fails. */}
      {imgUrl && !imgError && (
        <img src={imgUrl} alt={item.project_name} loading="lazy" onError={() => setImgError(true)} className="fu-project__image" />
      )}
      <div className="fu-project__body">
        <div className="fu-project__head">
          <div className="fu-stack fu-grow">
            <h3 className="fu-project__name">{item.project_name}</h3>
            <p className="fu-project__place"><MapPin aria-hidden="true" />{[district, city].filter(Boolean).join(isAr ? '، ' : ', ') || L('الموقع غير محدد', 'Location not set')}</p>
          </div>
          <BandBadge band={item.match_band} score={item.score} isAr={isAr} />
        </div>

        {requiresVerify && (
          <FuNotice tone="sand"><AlertTriangle aria-hidden="true" /><span>
            {item.source === 'market_listings'
              ? L('من إعلانات السوق الخارجية (غير موثّقة) — تحقّق قبل العرض.', 'From external market listings (unverified) — verify before offering.')
              : L('من قاعدة «كل المشاريع» (غير موثّقة) — تحقّق قبل العرض.', 'From the All Projects database (unverified) — verify before offering.')}
          </span></FuNotice>
        )}

        {/* The select / presented toggle: in the follow-up finder ticking means «I presented this option». */}
        {!hideClientActions && (presentedMode ? (
          <Button tone="secondary" fullWidth aria-pressed={presented} busy={saveState === 'saving'}
            icon={presented ? <CheckSquare aria-hidden="true" /> : <Square aria-hidden="true" />}
            title={presented ? L('عُرض على العميل — اضغط للإلغاء', 'Presented to the client — click to undo') : L('اضغط إذا عرضت هذا المشروع على العميل', 'Click once you have presented this project to the client')}
            onClick={() => onToggleSelect(item)}>
            {presented ? L('عُرض على العميل', 'Presented to the client') : L('عرضته على العميل', 'I presented it')}
          </Button>
        ) : (
          <Button tone="secondary" fullWidth aria-pressed={selected}
            icon={selected ? <CheckSquare aria-hidden="true" /> : <Square aria-hidden="true" />}
            title={L('تحديد للحفظ ضمن خيارات العميل', 'Select to save into client options')}
            onClick={() => onToggleSelect(item)}>
            {selected ? L('محدّد للحفظ', 'Selected to save') : L('تحديد للحفظ', 'Select to save')}
          </Button>
        ))}
        {/* presentedMode: once presented, the result of the presentation — right at the top. */}
        {presentedMode && !hideClientActions && onSetStatus && presented && existingStatus && (
          <FuChoice
            label={L('نتيجة العرض', 'Presentation result')}
            options={PRESENTATION_RESULTS.map((st) => ({ value: st, label: isAr ? CLIENT_OPTION_STATUS_META[st].ar : CLIENT_OPTION_STATUS_META[st].en }))}
            value={PRESENTATION_RESULTS.includes(existingStatus) ? existingStatus : ''}
            disabled={saveState === 'saving'}
            onChange={(value) => onSetStatus(item, value as ClientOptionStatus)}
          />
        )}

        {/* Match type + geography verification + distance */}
        {quick ? (
          <div className="fu-chips">
            <QuickLocationPill fit={item.our_fit ?? null} matchType={item.match_type} distanceKm={item.distance_km} isAr={isAr} />
            <DeliveryChip facts={f} isMarketListing={item.source === 'market_listings'} isAr={isAr} />
          </div>
        ) : (
          <div className="fu-chips">
            {/* Our portfolio is matched LOOSELY, so it shows an honest fit summary instead of the match-type pill. */}
            {item.source === 'our_projects' && item.our_fit
              ? <OurFitBadges fit={item.our_fit} isAr={isAr} />
              : <MatchTypePill type={item.match_type} isAr={isAr} />}
            <DeliveryChip facts={f} isMarketListing={item.source === 'market_listings'} isAr={isAr} />
            <SourcePill source={item.source} isAr={isAr} />
            {adId && <StatusChip tone="quiet">{L('رقم الإعلان ', 'Ad ')}<Num>{`@${adId}`}</Num></StatusChip>}
            {/* Listing quality (market listings only) — display + tiebreak, never part of the match score. */}
            {item.source === 'market_listings' && <QualityBadge grade={f.quality_grade} score={f.quality_score} isAr={isAr} />}
            {item.source === 'market_listings' && unitAgeText && <StatusChip tone="quiet">{L(`العمر: ${unitAgeText}`, `Age: ${unitAgeText}`)}</StatusChip>}
            {item.geo_status && <GeoStatusPill status={item.geo_status} isAr={isAr} />}
            {item.geo_confidence && <GeoConfidencePill confidence={item.geo_confidence} isAr={isAr} />}
            {item.distance_km != null && !(item.source === 'our_projects' && item.our_fit) && (
              <StatusChip tone="quiet">
                {item.nearest_ref_name
                  ? L(`~${item.distance_km} كم من ${item.nearest_ref_name}`, `~${item.distance_km} km from ${item.nearest_ref_name}`)
                  : L(`~${item.distance_km} كم`, `~${item.distance_km} km`)}
              </StatusChip>
            )}
            {item.deal && <DealPill deal={item.deal} isAr={isAr} />}
          </div>
        )}

        {/* Mismatch warnings */}
        {!quick && item.mismatch_warnings.length > 0 && (
          <div className="fu-stack">
            {item.mismatch_warnings.map((w, i) => <p key={i} className="fu-error"><ShieldAlert aria-hidden="true" />{w}</p>)}
          </div>
        )}

        {/* Specs */}
        <dl className="fu-facts">
          <Spec icon={<Wallet />} label={L('السعر', 'Price')} value={price} />
          <Spec icon={<PackageCheck />} label={L('وحدات متاحة', 'Available')} value={avail != null ? fmtNum(avail) : null} />
          <Spec icon={<Building2 />} label={L('النوع', 'Type')} value={unitTypes || null} />
          <Spec icon={<Ruler />} label={L('المساحة', 'Area')} value={area} />
          <Spec icon={<BedDouble />} label={L('الغرف', 'Bedrooms')} value={beds} />
          <Spec icon={<Bath />} label={L('دورات المياه', 'Bathrooms')} value={baths} />
        </dl>

        {/* Suggested units — the project's units fully matching this search (catalog projects only). */}
        {unitsSlot}
        {!unitsSlot && hasUnits && requirements && (
          <SuggestedUnits item={item} requirements={requirements} isAr={isAr} onSeeAll={() => setShowUnits(true)} />
        )}

        {/* Data gaps */}
        {!quick && item.data_gaps.length > 0 && (
          <div className="fu-chips">{item.data_gaps.map((g) => <StatusChip key={g} tone="sand">{gapLabel(g, isAr)}</StatusChip>)}</div>
        )}

        {/* Why (deterministic score breakdown) */}
        {!quick && (
          <div>
            <Button tone="quiet" icon={<HelpCircle aria-hidden="true" />} aria-expanded={showWhy} onClick={() => setShowWhy((v) => !v)}>
              {L('لماذا هذا المشروع؟', 'Why this project?')} <ChevronDown aria-hidden="true" className={`fu-small-icon${showWhy ? ' fu-rotate' : ''}`} />
            </Button>
          </div>
        )}
        {!quick && showWhy && (
          <dl className="fu-facts fu-quote">
            {Object.entries(item.score_breakdown).filter(([, v]) => v != null).map(([k, v]) => (
              <div key={k}><dt>{dimLabel(k, isAr)}</dt><dd><Num>{`${Math.round((v as number) * 100)}%`}</Num></dd></div>
            ))}
          </dl>
        )}

        {/* Actions — Details, Show on map, Units, Send to client, contact advertiser, and the option status. */}
        <div className="fu-project__actions">
          <Button tone="secondary" icon={<ExternalLink aria-hidden="true" />} onClick={() => onOpenDetails(item)}>{L('التفاصيل', 'Details')}</Button>
          {onShowOnMap && hasCoords && (
            <Button tone="secondary" icon={<MapPin aria-hidden="true" />} onClick={() => onShowOnMap(item)}>{L('عرض على الخريطة', 'Show on map')}</Button>
          )}
          {hasUnits && (
            <Button tone="secondary" icon={<LayoutGrid aria-hidden="true" />} aria-haspopup="dialog" onClick={() => setShowUnits(true)}>{L('الوحدات', 'Units')}</Button>
          )}
          {!hideClientActions && onSendToClient && (
            <Button tone="secondary" icon={<Send aria-hidden="true" />} onClick={() => onSendToClient(item)}>{L('إرسال للعميل', 'Send to client')}</Button>
          )}
          {/* Market listings only: contact the advertiser (needs no client). */}
          {item.source === 'market_listings' && <ContactAdvertiserButton listingId={item.project_id} isAr={isAr} />}
        </div>
        {!hideClientActions && onSetStatus && !presentedMode && (
          <FuChoice
            label={L('حالة الخيار لدى العميل', 'Client option status')}
            options={CLIENT_OPTION_STATUS_ORDER.map((st) => ({ value: st, label: isAr ? CLIENT_OPTION_STATUS_META[st].ar : CLIENT_OPTION_STATUS_META[st].en }))}
            value={existingStatus ?? ''}
            disabled={saveState === 'saving'}
            recentKey="finder-option-status"
            placeholder={L('أضِف كخيار…', 'Add as option…')}
            onChange={(value) => { if (value) onSetStatus(item, value as ClientOptionStatus); }}
          />
        )}
      </div>

      {notice && <div className="fu-project__notice"><FuNoticeInView key={notice.id} notice={notice} /></div>}
      {showUnits && <ProjectUnitsModal item={item} isAr={isAr} chatPdf={chatPdf} clientId={clientId} onClose={() => setShowUnits(false)} />}
    </article>
  );
}

function Spec({ icon, label, value }: { icon: ReactNode; label: string; value: string | null }) {
  // Missing value → a quiet em-dash: with the label beside it the rep reads "no price" at once.
  return (
    <div>
      <dt className="fu-row"><span className="fu-icon" aria-hidden="true">{icon}</span>{label}</dt>
      <dd>{value ? <Num>{value}</Num> : <span aria-label={label}>—</span>}</dd>
    </div>
  );
}

function BandBadge({ band, score, isAr }: { band: FinderBand; score: number; isAr: boolean }) {
  const map: Record<FinderBand, { tone: StatusTone; ar: string; en: string }> = {
    strong: { tone: 'success', ar: 'قوية', en: 'Strong' },
    good: { tone: 'sand', ar: 'جيدة', en: 'Good' },
    partial: { tone: 'quiet', ar: 'جزئية', en: 'Partial' },
    weak: { tone: 'quiet', ar: 'ضعيفة', en: 'Weak' },
  };
  const e = map[band];
  return <StatusChip tone={e.tone} className="fu-band">{isAr ? e.ar : e.en} · <Num>{score}</Num></StatusChip>;
}

/** Slim card: inside or outside the requested area — nothing else. */
function QuickLocationPill({ fit, matchType, distanceKm, isAr }: { fit: OurFit | null; matchType: FinderMatchType; distanceKm: number | null; isAr: boolean }) {
  const inside = fit ? fit.location === 'in_area' : matchType === 'exact';
  const dist = fit ? fit.distance_km : distanceKm;
  const km = !inside && dist != null ? (isAr ? ` · ~${dist} كم` : ` · ~${dist} km`) : '';
  return (
    <StatusChip tone={inside ? 'success' : 'sand'}>
      {inside ? (isAr ? 'داخل المنطقة المطلوبة' : 'Inside the requested area') : (isAr ? 'خارج المنطقة المطلوبة' : 'Outside the requested area')}{km && <Num>{km}</Num>}
    </StatusChip>
  );
}

/** PREFERENTIAL-FIT chips for an our_projects card: on target, a stretch worth showing, or neutral. */
function OurFitBadges({ fit, isAr }: { fit: OurFit; isAr: boolean }) {
  const L = (ar: string, en: string) => (isAr ? ar : en);
  const km = fit.distance_km != null ? L(`~${fit.distance_km} كم`, `~${fit.distance_km} km`) : '';
  const out: ReactNode[] = [];
  const chip = (tone: StatusTone, text: string, key: string) => <StatusChip key={key} tone={tone}>{text}</StatusChip>;
  if (fit.location === 'in_area') out.push(chip('success', L('ضمن المنطقة المطلوبة', 'In requested area'), 'loc'));
  else if (fit.location === 'nearby') out.push(chip('sand', [L('قريب', 'Nearby'), km].filter(Boolean).join(' · '), 'loc'));
  else if (fit.location === 'same_city') out.push(chip('sand', [L('نفس المدينة · خارج المنطقة', 'Same city · outside area'), km].filter(Boolean).join(' · '), 'loc'));
  else out.push(chip('quiet', [L('خارج المنطقة', 'Outside area'), km].filter(Boolean).join(' · '), 'loc'));
  if (fit.budget === 'within') out.push(chip('success', L('ضمن الميزانية', 'Within budget'), 'bud'));
  else if (fit.budget === 'over') {
    const p = fit.budget_over_pct;
    out.push(chip(p != null && p > 15 ? 'danger' : 'sand', p != null ? L(`أعلى من الميزانية +${p}%`, `Over budget +${p}%`) : L('أعلى من الميزانية', 'Over budget'), 'bud'));
  } else if (fit.budget === 'under') out.push(chip('quiet', L('أقل من الميزانية', 'Under budget'), 'bud'));
  if (fit.area === 'match') out.push(chip('success', L('المساحة مطابقة', 'Size matches'), 'area'));
  else if (fit.area === 'smaller') out.push(chip('sand', fit.area_gap_pct != null ? L(`المساحة أصغر −${fit.area_gap_pct}%`, `Smaller −${fit.area_gap_pct}%`) : L('المساحة أصغر', 'Smaller'), 'area'));
  else if (fit.area === 'larger') out.push(chip('sand', fit.area_gap_pct != null ? L(`المساحة أكبر +${fit.area_gap_pct}%`, `Larger +${fit.area_gap_pct}%`) : L('المساحة أكبر', 'Larger'), 'area'));
  return <>{out}</>;
}

function MatchTypePill({ type, isAr }: { type: FinderMatchType; isAr: boolean }) {
  const map: Record<FinderMatchType, { ar: string; en: string }> = {
    exact: { ar: 'مطابقة تامة', en: 'Exact' },
    nearby: { ar: 'قريب', en: 'Nearby' },
    same_city: { ar: 'نفس المدينة', en: 'Same city' },
    fallback: { ar: 'بديل', en: 'Fallback' },
  };
  return <StatusChip tone="sand">{isAr ? map[type].ar : map[type].en}</StatusChip>;
}

function SourcePill({ source, isAr }: { source: FinderSource; isAr: boolean }) {
  const map: Record<FinderSource, { tone: StatusTone; ar: string; en: string }> = {
    our_projects: { tone: 'success', ar: 'مشاريعنا', en: 'Our Projects' },
    all_projects: { tone: 'quiet', ar: 'كل المشاريع', en: 'Listings DB' },
    market_listings: { tone: 'quiet', ar: 'إعلانات السوق', en: 'Market' },
  };
  return <StatusChip tone={map[source].tone}>{isAr ? map[source].ar : map[source].en}</StatusChip>;
}

/** Geography boundary-verification status (the Phase-1 correctness signal). */
function GeoStatusPill({ status, isAr }: { status: GeoStatus; isAr: boolean }) {
  const map: Record<GeoStatus, { tone: StatusTone; ar: string; en: string }> = {
    verified_match: { tone: 'success', ar: 'موقع موثّق بالإحداثيات', en: 'Coordinate-verified' },
    verified_derived: { tone: 'success', ar: 'حي مشتق من الإحداثيات', en: 'District from coords' },
    mismatch: { tone: 'danger', ar: 'تعارض حي مخزّن', en: 'District mismatch' },
    outside_known_districts: { tone: 'sand', ar: 'خارج الحدود المعروفة', en: 'Outside boundaries' },
    unverified_no_coords: { tone: 'sand', ar: 'بدون إحداثيات', en: 'No coordinates' },
    no_geography: { tone: 'quiet', ar: 'لا بيانات جغرافية', en: 'No geography' },
  };
  return <StatusChip tone={map[status].tone}>{isAr ? map[status].ar : map[status].en}</StatusChip>;
}

function GeoConfidencePill({ confidence, isAr }: { confidence: string; isAr: boolean }) {
  const map: Record<string, { tone: StatusTone; ar: string; en: string }> = {
    high: { tone: 'success', ar: 'ثقة عالية', en: 'High geo' },
    medium: { tone: 'sand', ar: 'ثقة متوسطة', en: 'Med geo' },
    low: { tone: 'quiet', ar: 'ثقة منخفضة', en: 'Low geo' },
  };
  const e = map[confidence] ?? map.low!;
  return <StatusChip tone={e.tone}>{isAr ? e.ar : e.en}</StatusChip>;
}

function gapLabel(code: string, isAr: boolean): string {
  const map: Record<string, { ar: string; en: string }> = {
    missing_project_coordinates: { ar: 'لا إحداثيات', en: 'No coordinates' },
    district_mismatch: { ar: 'تعارض حي', en: 'District mismatch' },
    coordinates_outside_known_districts: { ar: 'خارج الحدود', en: 'Outside boundaries' },
    missing_geography: { ar: 'لا جغرافيا', en: 'No geography' },
    'no price data': { ar: 'لا سعر', en: 'No price' },
    'no unit type data': { ar: 'لا نوع وحدة', en: 'No unit type' },
    'no area data': { ar: 'لا مساحة', en: 'No area' },
    'no bedroom data': { ar: 'لا غرف', en: 'No bedrooms' },
    'no bathroom data': { ar: 'لا دورات مياه', en: 'No bathrooms' },
    'no availability data': { ar: 'لا مخزون', en: 'No inventory' },
  };
  return map[code] ? (isAr ? map[code]!.ar : map[code]!.en) : code;
}

function dimLabel(key: string, isAr: boolean): string {
  const map: Record<string, { ar: string; en: string }> = {
    location: { ar: 'الموقع', en: 'Location' },
    budget: { ar: 'الميزانية', en: 'Budget' },
    type: { ar: 'النوع', en: 'Type' },
    area: { ar: 'المساحة', en: 'Area' },
    bedrooms: { ar: 'الغرف', en: 'Bedrooms' },
    bathrooms: { ar: 'دورات المياه', en: 'Bathrooms' },
    availability: { ar: 'التوفّر', en: 'Availability' },
    amenities: { ar: 'المرافق', en: 'Amenities' },
  };
  return map[key] ? (isAr ? map[key]!.ar : map[key]!.en) : key;
}
