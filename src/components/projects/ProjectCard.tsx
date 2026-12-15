/**
 * One project as a card (Sales review, point 14; Saad's picture of the previous system's card, without its match score):
 * photo, name and place, whether it is inside the requested area, handover, six facts, the units that match the client,
 * and the next steps. The same card in the list, beside a map pin and at the top of the opened project. It decides
 * nothing: the caller gives what is known, and what is not known is a dash.
 */
import { useState, type ReactNode } from 'react';
import { Bath, BedDouble, Building2, ExternalLink, Layers, MapPin, PackageCheck, Ruler, Send, Wallet } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { money, number } from '@/components/ui/standard/format';
import { Num } from '@/components/ui/standard/Num';
import type { LocationFit } from '@/lib/matching/bookingGeography';
import { formatRange, type NumericRange, type ProjectView } from '@/lib/projects/projectView';
import type { UnitView } from '@/lib/projects/unitView';
import { UnitName } from './UnitName';
import { useSignedImage } from '@/lib/projects/useSignedImage';
import '@/pages/Followups/followups.css';
import './projectCard.css';

export interface ProjectCardFacts { price: NumericRange | null; area: NumericRange | null; bedrooms: NumericRange | null; bathrooms: NumericRange | null; /** The units' types, for a project that does not carry its own. */ types?: string[];
  /** No unit of the project is open for sale: the card says so, and its unit facts stay empty. */ empty?: boolean }
/** null onSend with a reason: the button stays, grey, and says why (owner UI rule 3). */
export interface ProjectCardSend { onSend: (() => void) | null; reason?: string }

const FIRST_UNITS = 3;

export default function ProjectCard({ v, facts, units = null, unitTotal = 0, place = null, isAr, onOpen, onShowOnMap, send, actions, variant = 'list' }: {
  v: ProjectView; facts: ProjectCardFacts; isAr: boolean;
  /** Free units that match the client, best first; null when there is no client or no wish to match on. */
  units?: UnitView[] | null; unitTotal?: number;
  /** Where the project sits against the requested area; null when no area was asked for. */
  place?: LocationFit | null;
  onOpen?: () => void; onShowOnMap?: () => void; send?: ProjectCardSend;
  /** The opened project's other actions, as the window has them. */
  actions?: ReactNode;
  variant?: 'list' | 'map' | 'open';
}) {
  const L = (ar: string, en: string) => (isAr ? ar : en);
  const [broken, setBroken] = useState(false);
  const image = useSignedImage(v.imageRef);
  const lang = isAr ? 'ar' : 'en';
  const riyals = facts.price && (facts.price.min === facts.price.max ? money(facts.price.min, lang) : isAr ? `${number(facts.price.min)} – ${money(facts.price.max, lang)}` : `${money(facts.price.min, lang)} – ${number(facts.price.max)}`);
  const types = (v.unitTypes.length ? v.unitTypes.map((type) => (isAr ? type.label_ar : type.label_en)) : facts.types ?? []).join(isAr ? '، ' : ', ') || null;
  const { kind, handoverLabel } = v.delivery;
  // A chip keeps one line: above a pin the month is short in English, and the word "handover" is left to the list.
  const brief = variant === 'map';
  const handover = handoverLabel ? (brief ? L(handoverLabel.ar, handoverLabel.en.replace(/^([A-Z][a-z]{2})[a-z]+(?= )/, '$1')) : L(`التسليم ${handoverLabel.ar}`, `handover ${handoverLabel.en}`))
    : brief ? L('الموعد لاحقاً', 'date to be set') : L('موعد التسليم يُحدَّد لاحقاً', 'handover date to be set');
  const fact = (icon: ReactNode, label: string, value: string | null) => <div>
    <dt className="fu-row"><span className="fu-icon" aria-hidden="true">{icon}</span>{label}</dt>
    <dd>{value ? <Num>{value}</Num> : <><span aria-hidden="true">—</span><span className="standard-visually-hidden">{L('غير معروف', 'Not known')}</span></>}</dd></div>;

  const name = v.name ?? L('مشروع بلا اسم', 'Unnamed project');
  const sendButton = send && <Button tone={variant === 'map' ? 'main' : 'secondary'} icon={<Send aria-hidden="true" />} aria-haspopup="dialog" disabledReason={send.onSend ? undefined : send.reason} onClick={() => send.onSend?.()}>{L('إرسال للعميل', 'Send to client')}</Button>;

  // The photo and the name open the project too, for the mouse and a finger. "Details" is the one button for the keyboard
  // and a screen reader, so the card does not say the same step three times.
  const opens = onOpen && variant !== 'open' ? { onClick: onOpen, 'data-opens': '' } : {};

  // Above a pin: short and wide, the photo at the side, every fact of the card in view, and the two steps in one row.
  if (variant === 'map') {
    const small = (label: string, value: string | null, wide = false) => <div className={wide ? 'project-pin-card__wide' : undefined}>
      <dt>{label}</dt><dd>{value ? <Num>{value}</Num> : <><span aria-hidden="true">—</span><span className="standard-visually-hidden">{L('غير معروف', 'Not known')}</span></>}</dd></div>;
    return (
      <article className="project-pin-card" data-project={v.id} aria-label={name}>
        {image && !broken && <img src={image} alt="" onError={() => setBroken(true)} className="project-pin-card__photo" {...opens} />}
        <div className="project-pin-card__body">
          <div className="project-pin-card__head">
            <h3 title={name}><span {...opens}>{name}</span></h3>
            <p>{[v.district, v.city].filter(Boolean).join(isAr ? '، ' : ', ') || L('الموقع غير محدد', 'Location not set')}</p>
          </div>
          {(place || kind !== 'unknown') && <div className="fu-chips">
            {place && <StatusChip tone={place === 'matched' ? 'success' : place === 'excluded' ? 'sand' : 'quiet'}>{place === 'matched' ? L('داخل المنطقة', 'In the area')
              : place === 'excluded' ? L('خارج المنطقة', 'Outside the area') : L('الموقع يحتاج تأكيداً', 'Location to confirm')}</StatusChip>}
            {kind === 'ready' && <StatusChip tone="success">{L('جاهز', 'Ready')}</StatusChip>}
            {kind === 'off_plan' && <StatusChip tone="sand">{L('على الخارطة', 'Off-plan')} · {handover}</StatusChip>}
          </div>}
          <dl className="project-pin-card__facts">
            {small(L('السعر', 'Price'), riyals, true)}
            {small(L('وحدات متاحة', 'Free units'), v.availableUnits === null ? null : number(v.availableUnits), !units)}
            {units && <div data-matching-units={units.length}><dt>{L('تناسب العميل', 'Suit the client')}</dt><dd><Num>{units.length}</Num></dd></div>}
            {small(L('المساحة', 'Area'), formatRange(facts.area, L('م²', 'm²')))}
            {small(L('الغرف', 'Bedrooms'), formatRange(facts.bedrooms, ''))}
            {small(L('دورات المياه', 'Bathrooms'), formatRange(facts.bathrooms, ''))}
            {small(L('النوع', 'Type'), types)}
          </dl>
        </div>
        <div className="project-pin-card__actions">
          {sendButton}
          {onOpen && <Button tone="secondary" icon={<ExternalLink aria-hidden="true" />} onClick={onOpen}>{L('التفاصيل', 'Details')}</Button>}
        </div>
      </article>
    );
  }

  return (
    <article className={`fu-project project-card project-card--${variant}`} data-project={v.id} aria-label={v.name ?? L('مشروع بلا اسم', 'Unnamed project')}>
      {image && !broken && <img src={image} alt="" loading="lazy" onError={() => setBroken(true)} className="fu-project__image" {...opens} />}
      <div className="fu-project__body">
        {variant !== 'open' && <div className="project-card__head">
          <h3 className="fu-project__name"><span {...opens}>{name}</span></h3>
          <p className="fu-project__place"><MapPin aria-hidden="true" />{[v.district, v.city].filter(Boolean).join(isAr ? '، ' : ', ') || L('الموقع غير محدد', 'Location not set')}</p>
        </div>}
        {(place || kind !== 'unknown') && <div className="fu-chips">
          {place && <StatusChip tone={place === 'matched' ? 'success' : place === 'excluded' ? 'sand' : 'quiet'}>{place === 'matched' ? L('داخل المنطقة المطلوبة', 'Inside the requested area')
            : place === 'excluded' ? L('خارج المنطقة المطلوبة', 'Outside the requested area') : L('الموقع يحتاج تأكيداً', 'Location to confirm')}</StatusChip>}
          {kind === 'ready' && <StatusChip tone="success">{L('جاهز', 'Ready')}</StatusChip>}
          {kind === 'off_plan' && <StatusChip tone="sand">{L('على الخارطة', 'Off-plan')} · {handover}</StatusChip>}
        </div>}
        <dl className="fu-facts">
          {fact(<Wallet />, L('السعر', 'Price'), riyals)}
          {fact(<PackageCheck />, L('وحدات متاحة', 'Available units'), v.availableUnits === null ? null : number(v.availableUnits))}
          {fact(<Ruler />, L('المساحة', 'Area'), formatRange(facts.area, L('م²', 'm²')))}
          {fact(<BedDouble />, L('الغرف', 'Bedrooms'), formatRange(facts.bedrooms, ''))}
          {fact(<Building2 />, L('النوع', 'Type'), types)}
          {fact(<Bath />, L('دورات المياه', 'Bathrooms'), formatRange(facts.bathrooms, ''))}
        </dl>
        {facts.empty && <p className="text-sm text-charcoal/60" data-no-open-units="">{L('لا وحدات معروضة حاليًا', 'No units on offer right now')}</p>}
        {variant === 'list' && units && <div className="fu-project__units" data-matching-units={units.length}>
          <p className="fu-text fu-strong">{L('وحدات تناسب العميل', 'Units that suit the client')}: <Num>{units.length}</Num></p>
          {units.length === 0 && <p className="fu-text">{L('لا توجد وحدة متاحة تطابق كل طلبات العميل.', 'No available unit meets all the client’s wishes.')}</p>}
          {units.slice(0, FIRST_UNITS).map((unit) => <div key={unit.id} className="fu-unit">
            <span className="fu-unit__code"><UnitName text={unit.title} /></span>
            {unit.bedrooms !== null && <span className="fu-unit__fact"><BedDouble aria-hidden="true" /><Num>{unit.bedrooms}</Num><span className="standard-visually-hidden">{L(' غرف', ' bedrooms')}</span></span>}
            {unit.area !== null && <span className="fu-unit__fact"><Ruler aria-hidden="true" /><Num>{`${number(unit.area)} ${L('م²', 'm²')}`}</Num></span>}
            {unit.floor && <span className="fu-unit__fact"><Layers aria-hidden="true" />{isAr ? unit.floor.label_ar : unit.floor.label_en}</span>}
            {unit.totalPrice !== null && <span className="fu-unit__price"><Num>{money(unit.totalPrice, lang)}</Num></span>}
          </div>)}
        </div>}
        <div className="fu-project__actions">
          {onOpen && <Button tone="secondary" icon={<ExternalLink aria-hidden="true" />} onClick={onOpen}>{unitTotal > 0 ? <>{L('التفاصيل والوحدات', 'Details & units')} (<Num>{number(unitTotal)}</Num>)</> : L('التفاصيل', 'Details')}</Button>}
          {onShowOnMap && <Button tone="secondary" icon={<MapPin aria-hidden="true" />} onClick={onShowOnMap}>{L('عرض على الخريطة', 'Show on map')}</Button>}
          {sendButton}
          {actions}
        </div>
      </div>
    </article>
  );
}
