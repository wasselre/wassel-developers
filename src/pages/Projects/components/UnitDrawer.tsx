import { useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowRight, ChevronDown, ExternalLink, FileText, Loader2, Check, Download, ListPlus, X } from 'lucide-react';
import { Overlay } from '@/components/ui/standard/Overlay';
import { Button as StandardButton, IconButton } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { statusTone } from '@/lib/inventory/commercial';
import { money, moneyRounded, number } from '@/components/ui/standard/format';
import { InventoryLegacyButton as Button } from '@/pages/ProjectsInventory/InventoryControls';
import { useAppStore } from '@/stores/appStore';
import { listTypePlans } from '@/lib/reader/data';
import CommercialPanel, { type CommercialEditorRequest } from '@/pages/ProjectsInventory/CommercialPanel';
import { signViewUrls } from '@/lib/files/client';
import { isFileIdValue } from '@/pages/Records/components/useFileRowMap';
import { modelByName, resolveProjectView, type ProjectView } from '@/lib/projects/projectView';
import { resolveUnitView, type UnitView } from '@/lib/projects/unitView';
import { getEntityFieldText } from '@/lib/recordTranslation/store';
import { buildUnitPdf, unitPdfFilename } from '@/lib/projects/unitsPdf';
import { resolveUnitPaymentPlans, type PaymentPlanRow } from '@/lib/projects/paymentPlans';
import { downloadPdf, type ChatPdfContext } from '@/lib/projects/sendPdfToChat';
import SendUnitsPdfModal from '@/pages/Chats/components/SendUnitsPdfModal';
import { resolveProjectLocationLink, buildLocationMessage } from '@/lib/projects/projectLocationLink';
import SendLocationButton from '@/components/chat/SendLocationButton';
import { UnitPartsStrip } from '@/components/units/UnitPartsStrip';

import { UnitPlaceContext } from './unitPlace';
import './unitCard.css';

interface UnitDrawerProps {
  unit: UnitView | null;
  projectName?: string | null;
  isAr: boolean;
  /** Project view for the PDF header (from the inventory). */
  project?: ProjectView | null;
  /** Set → the drawer offers "Send unit PDF" into that conversation. */
  chatPdf?: ChatPdfContext | null;
  /** Set (a client is in context) → the drawer offers "Save to client options"
   *  (saving the unit AND its parent project). The parent owns the write; the
   *  drawer just renders the button state. Absent → no save button. */
  onSaveToClient?: () => void;
  /** State of THIS unit's client-option: idle (offer save) / saving / saved
   *  (already an option) / eliminated (blocked — reactivate from the list).
   *  Undefined when no client is in context. */
  saveOptionState?: 'idle' | 'saving' | 'saved' | 'eliminated';
  saveOptionMessage?: string;
  /** Task inspection keeps only client-option saving, status, plan and facts. */
  taskView?: boolean;
  /** Set when the person may edit units (Projects & Inventory projects.edit): the drawer offers «تعديل الوحدة». */
  onEdit?: () => void;
  onCommercialEdit?: (request: CommercialEditorRequest) => void;
  onClose: () => void;
}

const SAR = (n: number, isAr: boolean) => money(n, isAr ? 'ar' : 'en');
const AED = (n: number, isAr: boolean) => `${number(n)} ${isAr ? 'د.إ' : 'AED'}`;
const DASH = '—';

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="inventory-unit-row flex justify-between gap-3 py-1.5 border-b border-sand/30 last:border-0">
      <span className="text-charcoal/50">{label}</span>
      <span className="text-charcoal font-medium text-end">{value}</span>
    </div>
  );
}

export default function UnitDrawer(props: UnitDrawerProps) {
  const actor = useAppStore((state) => `${state.currentUserId}:${state.authUid ?? ''}`);
  return props.unit ? <UnitDrawerForScope key={`${actor}:${props.unit.id}`} {...props} /> : null;
}
function UnitDrawerForScope({ unit, projectName, isAr, project, chatPdf, onSaveToClient, saveOptionState, saveOptionMessage, taskView = false, onEdit, onCommercialEdit, onClose }: UnitDrawerProps) {
  const place = useContext(UnitPlaceContext);
  const addToast = useAppStore((s) => s.addToast);
  const models = useAppStore((s) => s.models);
  const records = useAppStore((s) => s.records);

  // Re-resolve the project + unit in a REQUESTED language so the WhatsApp PDF
  // can be sent in English even while the app UI is Arabic (and vice-versa).
  // Same resolvers as the on-screen views: the project name comes from the
  // translation variant (else the source), geo names localize with an Arabic
  // fallback, and option labels are picked in the requested language. When the
  // requested language equals the current one we reuse the props unchanged.
  const projectByLang = (wantAr: boolean): ProjectView | null => {
    if (!project || wantAr === isAr) return project ?? null;
    const pm = modelByName(models, 'all_projects');
    const rec = pm ? (records[pm.id] ?? []).find((r) => r.id === project.id) : undefined;
    return rec ? resolveProjectView({ models, records }, rec, { isAr: wantAr, translate: getEntityFieldText }) : project;
  };
  const unitByLang = (wantAr: boolean): UnitView | null => {
    if (!unit || wantAr === isAr) return unit ?? null;
    const um = modelByName(models, 'units');
    const rec = um ? (records[um.id] ?? []).find((r) => r.id === unit.id) : undefined;
    return rec ? resolveUnitView({ models, records }, rec, { isAr: wantAr, translate: getEntityFieldText }) : unit;
  };
  const projectNameForLang = (wantAr: boolean): string =>
    projectByLang(wantAr)?.name ?? projectName ?? '';

  // Resolve the plan image: it's a files.id UUID (private wassel-files bucket) →
  // batch-sign a view URL; legacy http values are used directly.
  const [planUrl, setPlanUrl] = useState<string | null>(null);
  // A unit with no plan of its own shows its model's plan, chosen once on the project (P1).
  const [typePlan, setTypePlan] = useState<string | null>(null);
  const unitModelRaw = typeof unit?.raw.data.unit_model === 'string' ? unit.raw.data.unit_model.trim() : '';
  useEffect(() => {
    let alive = true;
    setTypePlan(null);
    if (!unit || unit.planImage || !unit.projectId || !unitModelRaw) return;
    listTypePlans(unit.projectId)
      .then((plans) => { if (alive) setTypePlan(plans.find((p) => p.unit_model === unitModelRaw)?.file_id ?? null); })
      .catch((e) => { console.error('[UnitDrawer] type plans not loaded', e); });
    return () => { alive = false; };
  }, [unit?.id, unit?.planImage, unit?.projectId, unitModelRaw]);
  const planValue = unit?.planImage ?? typePlan;
  useEffect(() => {
    let alive = true;
    setPlanUrl(null);
    if (!planValue) return;
    if (/^https?:\/\//i.test(planValue)) { setPlanUrl(planValue); return; }
    if (isFileIdValue(planValue)) {
      signViewUrls([planValue])
        .then((m) => { if (alive) setPlanUrl(m[planValue] ?? null); })
        .catch((e) => { console.error('[UnitDrawer] failed to sign plan image url', e); });
    }
    return () => { alive = false; };
  }, [planValue]);

  const [pdfOpen, setPdfOpen] = useState(false);
  // While the shared strip shows, its «للبيع» part says the sales state, so the card's own status chip is left out (P13.S2.2).
  const [stripShown, setStripShown] = useState(!taskView);
  const [downloading, setDownloading] = useState(false);
  // Reset the send/download modal when switching units.
  useEffect(() => { setPdfOpen(false); }, [unit?.id]);

  const downloadUnit = async () => {
    if (!unit || !project || downloading) return;
    setDownloading(true);
    try {
      downloadPdf(await buildUnitPdf({ project, unit, isAr }), unitPdfFilename(project, unit));
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setDownloading(false);
    }
  };

  if (!unit) return null;

  const lab = (o: { label_ar: string; label_en: string } | null) => (o ? (isAr ? o.label_ar : o.label_en) : DASH);
  // What the AI reader worked out rather than read is marked, never passing as printed (business review r1, BW-6).
  const calc = (flag: string): string => (unit.raw.data[flag] === true ? (isAr ? ' · محسوب' : ' · calculated') : '');
  const washrooms = ([['full_bathrooms', 'كاملة', 'full'], ['guest_toilets', 'ضيوف', 'guest'], ['maid_bathrooms', 'خادمة', 'maid']] as const)
    .filter(([k]) => typeof unit.raw.data[k] === 'number' && (unit.raw.data[k] as number) > 0)
    .map(([k, ar, en]) => `${unit.raw.data[k] as number} ${isAr ? ar : en}`)
    .join(isAr ? '، ' : ', ');

  // «إرسال الموقع» — the unit's own map link (location_url / coordinates on
  // the unit record), falling back to its parent project's link when the unit
  // carries none. Null → the button renders disabled with a tooltip.
  const locationLink =
    resolveProjectLocationLink((unit.raw.data ?? {}) as Record<string, unknown>)
    ?? (project ? resolveProjectLocationLink((project.raw.data ?? {}) as Record<string, unknown>) : null);
  const locationMessage = locationLink
    ? buildLocationMessage(project?.name ?? projectName ?? null, locationLink, isAr, unit.title)
    : '';
  const L = (ar: string, en: string) => (isAr ? ar : en);
  const codeLine = unit.developerLine && `${unit.developerLine}${calc('code_generated')}`;
  const fact = (label: string, value: React.ReactNode) => <div><dt>{label}</dt><dd>{value}</dd></div>;

  // Only what has a value: no line and no group of dashes.
  const size = (value: number | null) => (value !== null ? `${number(value)} ${L('م²', 'm²')}` : null);
  const groups: Array<{ title: string; rows: Array<[string, React.ReactNode]>; link?: string | null }> = [
    { title: L('الأسعار والرموز', 'Prices and codes'), rows: [
      [L('السعر شامل الضريبة', 'Price with tax'), typeof unit.raw.data.price_with_tax === 'number' ? `${SAR(unit.raw.data.price_with_tax, isAr)}${calc('price_with_tax_calculated')}` : null],
      [L('رمز المطور', 'Developer’s code'), !unit.developerLine && unit.developerCode && `${unit.developerCode}${calc('code_generated')}`],
      [L('الكود الداخلي', 'Internal code'), unit.code],
    ] },
    { title: L('التصميم', 'Layout'), rows: [
      [L('تفصيل دورات المياه', 'Bathroom breakdown'), washrooms],
      [L('المصعد', 'Elevator'), unit.elevator && lab(unit.elevator)],
      [L('المساحة الخاصة', 'Private area'), size(unit.privateArea)],
      [L('إجمالي المساحة', 'Total area'), size(unit.totalArea)],
      [L('مساحة الصك', 'Deed area'), size(unit.deedArea)],
    ] },
    { title: L('الموقع', 'Location'), link: unit.locationLink, rows: [
      [L('البلك', 'Block'), unit.block],
      [L('عرض الشارع', 'Street width'), unit.streetWidth],
    ] },
  ];
  const filled = groups.map((group) => ({ ...group, rows: group.rows.filter(([, value]) => value !== null && value !== undefined && value !== '') })).filter((group) => group.rows.length > 0 || group.link);
  const hasMore = filled.length > 0 || unit.components.length > 0 || Boolean(unit.notes) || (!taskView && Boolean(unit.unitBrochure || unit.projectBrochure));

  const body = (
    <div className="inventory-commercial inventory-unit-details unit-card">
      {/* The one-line strip every unit page shares (docs/shared-unit.md). The window opens from Inventory and from Sales,
          so the strip tries each view in turn. A follow-up task only inspects the unit, so it has none. */}
      {!taskView && <UnitPartsStrip unitId={unit.id} view={['inventory', 'sales']} refreshKey={unit.raw.updated_at} onShown={setStripShown} />}
      <div className={`unit-card__top${planUrl ? '' : ' unit-card__top--plain'}`}>
        {planUrl && <a className="unit-card__plan" href={planUrl} target="_blank" rel="noreferrer">
          <img src={planUrl} alt={L('مخطط الوحدة', 'Unit plan')} loading="lazy" />
        </a>}
        <div className="unit-card__main">
          {!place && projectName && <p className="unit-card__project">{projectName}</p>}
          {!place && codeLine && <p className="unit-card__project"><bdi>{codeLine}</bdi></p>}
          <div className="unit-card__chips">
            {!stripShown && <StatusChip tone={statusTone(unit.status?.value)}>{unit.status ? (isAr ? unit.status.label_ar : unit.status.label_en) : DASH}</StatusChip>}
            {unit.type && <StatusChip tone="quiet">{lab(unit.type)}</StatusChip>}
          </div>
          <p className="unit-card__price">{unit.totalPrice !== null ? <><bdi>{SAR(unit.totalPrice, isAr)}</bdi>{calc('total_price_calculated')}</> : L('لم يُحدد السعر', 'No price yet')}</p>
          <dl className="unit-card__facts">
            {unit.area !== null && fact(L('المساحة', 'Area'), <bdi>{`${number(unit.area)} ${L('م²', 'm²')}`}</bdi>)}
            {unit.bedrooms !== null && fact(L('الغرف', 'Bedrooms'), unit.bedrooms)}
            {unit.bathrooms !== null && fact(L('دورات المياه', 'Bathrooms'), unit.bathrooms)}
            {unit.floor && fact(L('الطابق', 'Floor'), lab(unit.floor))}
            {unit.building && !unit.titleHasBuilding && fact(L('المبنى', 'Building'), unit.building)}
            {unit.pricePerM2 !== null && fact(L('سعر المتر', 'Price / m²'), <bdi>{moneyRounded(unit.pricePerM2, isAr ? 'ar' : 'en')}</bdi>)}
          </dl>
          {!planUrl && <p className="unit-card__no-plan">{L('لا يوجد مخطط لهذه الوحدة بعد.', 'No floor plan yet for this unit.')}</p>}
          <div className="unit-card__actions">
          {/* Unit PDF — send this unit's one-pager to the client (in a chat) or
              download it. Needs the resolved project for the branded header. */}
          {!taskView && (project || chatPdf) && (
            <div className="flex flex-wrap items-center gap-2">
              {project && (chatPdf ? (
                <Button variant="primary" className="text-sm py-1.5!" onClick={() => setPdfOpen(true)}>
                  <FileText size={14} className="inline -mt-0.5 me-1" />
                  {isAr ? 'إرسال رابط الوحدة للعميل' : 'Send unit link'}
                </Button>
              ) : (
                <Button variant="secondary" className="text-sm py-1.5!" disabled={downloading} onClick={() => void downloadUnit()}>
                  {downloading ? <Loader2 size={14} className="inline -mt-0.5 me-1 animate-spin" /> : <Download size={14} className="inline -mt-0.5 me-1" />}
                  {isAr ? 'تنزيل PDF الوحدة' : 'Download unit PDF'}
                </Button>
              ))}
              {/* Same two-tap send-location control as the project card in the
                  Projects & Units browser — the unit's link, else the project's. */}
              {chatPdf && (
                <SendLocationButton
                  chatWid={chatPdf.chatWid}
                  clientName={chatPdf.clientName}
                  link={locationLink}
                  message={locationMessage}
                  isAr={isAr}
                  size="sm"
                  subjectKey={unit.id}
                />
              )}
            </div>
          )}
          {/* Save this unit (and its parent project) to the client's options —
              only when a client is in context (finder / chat / options tab). */}
          {onSaveToClient && saveOptionState && (
            saveOptionState === 'saved' ? (
              <div className="inline-flex items-center gap-1.5 rounded-lg border border-green-200 bg-green-50 px-3 py-1.5 text-sm font-bold text-green-700">
                <Check size={14} /> {isAr ? 'ضمن خيارات العميل' : 'In client’s options'}
              </div>
            ) : saveOptionState === 'eliminated' ? (
              <div className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-sm font-bold text-red-700">
                {isAr ? 'مستبعدة — أعِد تفعيلها من قائمة الخيارات' : 'Eliminated — reactivate from the options list'}
              </div>
            ) : (
              <Button variant="secondary" className="text-sm py-1.5!" disabled={saveOptionState === 'saving'} onClick={onSaveToClient}>
                {saveOptionState === 'saving'
                  ? <Loader2 size={14} className="inline -mt-0.5 me-1 animate-spin" />
                  : <ListPlus size={14} className="inline -mt-0.5 me-1" />}
                {isAr ? 'حفظ ضمن خيارات العميل' : 'Save to client options'}
              </Button>
            )
          )}

          {saveOptionMessage && <p role="status" className="text-xs text-charcoal/70">{saveOptionMessage}</p>}
            {onEdit && !taskView && <Button variant="secondary" className="text-sm min-h-11 whitespace-nowrap" onClick={onEdit}>{L('تعديل الوحدة', 'Edit unit')}</Button>}
          </div>
        </div>
      </div>

          {/* Payment plans — grouped by structure via the shared resolver
            * (`resolveUnitPaymentPlans`, also used by the Payment Plans tab and
            * the PDF); price shown per structure (range when the same structure
            * has several priced offers). The drawer deliberately uses the SHORT
            * split wording («إنشاء»/"constr.", «تسليم»/"handover") because its
            * column is narrow — built here from the shared row's numbers. */}
          {(() => {
            const plans = resolveUnitPaymentPlans(unit.raw, isAr);
            if (plans.length === 0) return null;
            const shortLabel = (p: PaymentPlanRow): string => {
              if (p.isCash) return isAr ? 'دفعة كاملة (كاش)' : 'Full payment (cash)';
              const parts: string[] = [];
              if (p.down > 0) parts.push(`${p.down}% ${isAr ? 'مقدم' : 'down'}`);
              if (p.during > 0) parts.push(`${p.during}% ${isAr ? 'إنشاء' : 'constr.'}`);
              if (p.onHandover > 0) parts.push(`${p.onHandover}% ${isAr ? 'تسليم' : 'handover'}`);
              if (p.postHandover > 0) parts.push(`${p.postHandover}% ${isAr ? 'بعد التسليم' : 'post'}`);
              return parts.join(' / ');
            };
            const priceLine = (min: number, max: number, fmt: (n: number, a: boolean) => string) =>
              min <= 0 && max <= 0 ? DASH : min === max ? fmt(min, isAr) : `${fmt(min, isAr)} — ${fmt(max, isAr)}`;
            return (
              <section className="unit-card__plans">
                <h3>
                  {isAr ? 'خطط السداد' : 'Payment Plans'}
                </h3>
                <div className="space-y-1.5">
                  {plans.map((p) => {
                    const label = shortLabel(p);
                    return (
                      <div key={p.key} className="rounded-lg border border-sand/40 bg-cream/20 px-2.5 py-1.5">
                        <div className="text-[13px] font-medium text-charcoal">{p.name || label}</div>
                        {p.name && <div className="text-[13px] text-charcoal/70">{label}</div>}
                        {p.schedule && (
                          <div className="text-[11px] text-charcoal/55 mt-0.5 leading-relaxed">{p.schedule}</div>
                        )}
                        {/* Plan-priced offers (Dubai cards) render AED. A card
                          * with no price of its own falls back to the unit's
                          * total price (SAR) — same as the Payment Plans tab. */}
                        {p.maxAed > 0 && (
                          <div className="text-xs text-charcoal/70 mt-0.5">{priceLine(p.minAed, p.maxAed, AED)}</div>
                        )}
                        {p.minSar > 0 && (
                          <div className="text-[13px] text-charcoal/70">{priceLine(p.minSar, p.maxSar, SAR)}</div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })()}
      {!taskView && <CommercialPanel unit={unit.raw} isAr={isAr} onRequestEditor={onCommercialEdit} />}

      {hasMore && <details className="unit-card__more">
        <summary>{L('المزيد من التفاصيل', 'More details')}<ChevronDown aria-hidden="true" /></summary>
        <div className="unit-card__details">
          {filled.map((group) => <section key={group.title}>
            <h3>{group.title}</h3>
            {group.rows.map(([label, value]) => <Row key={label} label={label} value={value} />)}
            {group.link && <a href={group.link} target="_blank" rel="noreferrer" className="text-copper standard-link text-sm inline-flex items-center gap-1 mt-1">
              <ExternalLink size={13} /> {L('فتح الموقع', 'Open location')}
            </a>}
          </section>)}
          {/* Components */}
          {unit.components.length > 0 && (
            <section>
              <h3>{isAr ? 'المكونات' : 'Components'}</h3>
              <div className="flex flex-wrap gap-1">
                {unit.components.map((c) => (
                  <span key={c.value} className="text-[11px] px-1.5 py-0.5 rounded-sm bg-cream text-charcoal/70 border border-sand/50">{lab(c)}</span>
                ))}
              </div>
            </section>
          )}
          {/* Documents */}
          {!taskView && (unit.unitBrochure || unit.projectBrochure) && (
            <section>
              <h3>{isAr ? 'المستندات' : 'Documents'}</h3>
              <div className="space-y-1">
                {unit.unitBrochure && (
                  <a href={unit.unitBrochure} target="_blank" rel="noreferrer" className="text-copper standard-link text-sm inline-flex items-center gap-1">
                    <FileText size={13} /> {isAr ? 'بروشور الوحدة' : 'Unit brochure'}
                  </a>
                )}
                {unit.projectBrochure && (
                  <a href={unit.projectBrochure} target="_blank" rel="noreferrer" className="text-copper standard-link text-sm flex items-center gap-1">
                    <FileText size={13} /> {isAr ? 'بروشور المشروع' : 'Project brochure'}
                  </a>
                )}
              </div>
            </section>
          )}
          {/* Notes */}
          {unit.notes && (
            <section>
              <h3>{isAr ? 'ملاحظات' : 'Notes'}</h3>
              <p className="text-sm text-charcoal/80 whitespace-pre-wrap">{unit.notes}</p>
            </section>
          )}
        </div>
      </details>}
    </div>
  );
  const pdfWindow = (<>
      {/* Send/Download this unit's PDF (chat context). */}
      {!taskView && pdfOpen && chatPdf && project && (
        <SendUnitsPdfModal
          open
          onClose={() => setPdfOpen(false)}
          chatWid={chatPdf.chatWid}
          clientName={chatPdf.clientName}
          clientPhone={chatPdf.clientPhone}
          titleFor={(a) => (unitByLang(a) ?? unit).title}
          subtitleFor={(a) => {
            const u = unitByLang(a) ?? unit;
            return [projectNameForLang(a), u.type ? (a ? u.type.label_ar : u.type.label_en) : null].filter(Boolean).join(' · ');
          }}
          filenameFor={() => unitPdfFilename(project, unit)}
          captionFor={(a) => `${a ? 'تفاصيل ' : ''}${(unitByLang(a) ?? unit).title} — ${projectNameForLang(a)}`}
          buildFor={(a) => buildUnitPdf({ project: projectByLang(a) ?? project, unit: unitByLang(a) ?? unit, isAr: a })}
          trackedLink={unit.projectId ? { projectId: unit.projectId, unitId: unit.id } : null}
        />
      )}
  </>);

  // Inside a window that gave its place: the unit replaces what the window shows, with Back to the list.
  if (place) return createPortal(
    <UnitPage title={unit.title} project={projectName ?? ''} code={codeLine} isAr={isAr} onBack={onClose} onCloseWindow={place.close}
      foot={place.choice && <UnitChoice chosen={place.choice.ids.includes(unit.id)} sold={place.choice.soldLocked && unit.status?.value === 'sold'} isAr={isAr} onChange={(chosen) => { place.choice?.set(unit.id, chosen); onClose(); }} />}>{body}{pdfWindow}</UnitPage>, place.element);
  return (
    <Overlay open title={unit.title} onClose={onClose} size="wide" phonePresentation="full-screen"
      // The sending window is an older one and would open behind this one; this one steps aside for it.
      suspend={pdfOpen && !!chatPdf && !!project}
      secondary={{ label: L('إغلاق', 'Close'), onClick: onClose }}>
      {body}
      {pdfWindow}
    </Overlay>
  );
}

/** Choosing from the card itself: it ticks the unit in the list and goes back there. */
function UnitChoice({ chosen, sold, isAr, onChange }: { chosen: boolean; sold: boolean; isAr: boolean; onChange: (chosen: boolean) => void }) {
  return chosen
    ? <><StatusChip tone="success">{isAr ? 'وحدة مختارة' : 'Chosen'}</StatusChip><StandardButton tone="secondary" onClick={() => onChange(false)}>{isAr ? 'إزالة من الاختيار' : 'Remove from the choice'}</StandardButton></>
    : <StandardButton icon={<Check aria-hidden="true" />} disabledReason={sold ? (isAr ? 'هذه الوحدة مباعة.' : 'This unit is sold.') : undefined} onClick={() => onChange(true)}>{isAr ? 'اختيار هذه الوحدة' : 'Choose this unit'}</StandardButton>;
}

/** The unit in the window's own place. Focus starts on Back, and Escape goes back to the list, not out of the window. */
function UnitPage({ title, project, code, isAr, onBack, onCloseWindow, foot, children }: { title: string; project: string; code: string | null; isAr: boolean; onBack: () => void; onCloseWindow: () => void; foot: React.ReactNode; children: React.ReactNode }) {
  const page = useRef<HTMLElement>(null), back = useRef(onBack);
  const opener = useRef<HTMLElement | null>(null);
  back.current = onBack;
  useEffect(() => {
    opener.current ??= document.activeElement instanceof HTMLElement ? document.activeElement : null;
    page.current?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      // A window opened from the unit (sending its PDF) keeps its own Escape.
      const top = document.activeElement?.closest('[role="dialog"], [role="alertdialog"]');
      if (top && !top.contains(page.current)) return;
      event.preventDefault(); event.stopImmediatePropagation();
      back.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      // The list is in sight again only after this page is gone from the window.
      requestAnimationFrame(() => requestAnimationFrame(() => { if (!page.current && opener.current?.isConnected) opener.current.focus({ preventScroll: true }); }));
    };
  }, []);
  const BackIcon = isAr ? ArrowRight : ArrowLeft;
  return (
    <section ref={page} className="unit-page" aria-label={title}>
      <header className="unit-page__head">
        <IconButton label={isAr ? 'رجوع إلى قائمة الوحدات' : 'Back to the units list'} icon={<BackIcon aria-hidden="true" />} onClick={onBack} />
        <div><h2>{title}</h2>{(code || project) && <p>{code && <bdi>{code}</bdi>}{code && project && ' · '}{project}</p>}</div>
        <IconButton className="unit-page__close" label={isAr ? 'إغلاق' : 'Close'} icon={<X aria-hidden="true" />} onClick={onCloseWindow} />
      </header>
      <div className="unit-page__body">{children}</div>
      {foot && <footer className="unit-page__foot">{foot}</footer>}
    </section>
  );
}
