/**
 * The one-line strip on every unit page (Inventory, Sales, Property Management): for sale, for rent, owner,
 * management, condition, marketing, read from the records by app_unit_parts. Each workspace's own detail follows
 * it. The owner's choice (for sale, for rent, both) and the buyer's management answer are the only actions here,
 * each behind its own permission, which the database checks again (docs/shared-unit.md).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { TextField, Tick } from '@/components/ui/standard/Field';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { Overlay } from '@/components/ui/standard/Overlay';
import { useDelayedFlag } from '@/components/ui/standard/useDelayedFlag';
import {
  conditionWords, managementWords, marketingWords, ownerWords, refusalWords, rentWords, saleWords,
  useUnitPartsApi, type UnitParts, type UnitView,
} from '@/lib/units/unitParts';
import './UnitPartsStrip.css';

type Offer = 'both' | 'sale' | 'rent' | 'none';
const offerOf = (p: UnitParts): Offer => p.offers.for_sale && p.offers.for_rent ? 'both' : p.offers.for_sale ? 'sale' : p.offers.for_rent ? 'rent' : 'none';

export function UnitPartsStrip({ unitId, pmUnitId, view, refreshKey, onChanged, onShown, omit }: {
  /** The inventory unit (records). Leave out on a unit that is only in Property Management, and pass pmUnitId. */
  unitId?: string | null;
  pmUnitId?: string | null;
  /**
   * The workspace whose permission opens the strip. A page shared by several (the unit window opens from Inventory and
   * from Sales) lists them in order: the next is tried when the person lacks the one before.
   */
  view: UnitView | UnitView[];
  /** Raise it when the page changed the unit (a reservation, a lease, a transfer), so the strip reads again. */
  refreshKey?: unknown;
  /** After a change made here, so the page can read its own detail again. */
  onChanged?: () => void;
  /** Whether the strip shows its parts, so the page leaves out the facts it would repeat (P13.S2.2). */
  onShown?: (shown: boolean) => void;
  /**
   * Parts the page already says, left out so nothing shows twice (P13.S2.2): the deal record names its own sale and,
   * once transferred, its buyer as the owner.
   */
  omit?: ReadonlyArray<'sale' | 'owner'>;
}) {
  const api = useUnitPartsApi();
  const language = useStandardLanguage();
  const t = (ar: string, en: string) => (language === 'ar' ? ar : en);
  const [parts, setParts] = useState<UnitParts | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed' | 'hidden'>('loading');
  const [attempt, setAttempt] = useState(0);
  const [offersOpen, setOffersOpen] = useState(false);
  const [answer, setAnswer] = useState<'yes' | 'no' | null>(null);
  const read = useRef(0);
  const showLoading = useDelayedFlag(state === 'loading');

  const views = (Array.isArray(view) ? view : [view]).join(',');
  const load = useCallback(async () => {
    const id = ++read.current;
    if (!unitId && !pmUnitId) { setState('hidden'); return; }
    const order = views.split(',') as UnitView[];
    for (let i = 0; i < order.length; i += 1) {
      try {
        const next = await api.parts({ unit: unitId, pmUnit: pmUnitId }, order[i] as UnitView);
        if (read.current !== id) return;
        setParts(next);
        setState('ready');
        return;
      } catch (error) {
        if (read.current !== id) return;
        // A part of the page the person may not see is left out, never shown as an error (the page has its own access).
        const message = error instanceof Error ? error.message : '';
        if (/^permission_required:/.test(message) && i < order.length - 1) continue;
        if (/^(permission_required|unit_not_found|sign_in_required):/.test(message)) { setState('hidden'); return; }
        setAttempt((n) => n + 1);
        setState('failed');
        throw error;
      }
    }
  }, [api, unitId, pmUnitId, views]);

  // A re-read of the same unit keeps its parts on screen, so the page does not jump; another unit starts afresh.
  const lastLoad = useRef(load);
  useEffect(() => {
    const same = lastLoad.current === load;
    lastLoad.current = load;
    setState((now) => (same && now === 'ready' ? now : 'loading'));
    load().catch(() => undefined);
  }, [load, refreshKey]);
  // Shown while it reads too, so the page's own fact does not flash before the strip arrives (review UI-P4-1); the
  // page gets it back only when the read failed or the strip left itself out.
  useEffect(() => { onShown?.(state === 'ready' || state === 'loading'); }, [state, onShown]);

  if (state === 'hidden') return null;
  if (state === 'loading') {
    return showLoading ? <div className="unit-parts unit-parts--loading" aria-busy="true" aria-label={t('نقرأ حال الوحدة', 'Reading the unit')}><span /><span /><span /></div> : null;
  }
  if (state === 'failed' || !parts) {
    return (
      <div className="unit-parts unit-parts--failed" dir={standardDirection(language)}>
        <FailureBanner placement="in-place" attempt={attempt}
          message={t('تعذّرت قراءة حال الوحدة الآن، وبقية الصفحة تعمل كالمعتاد.', 'We couldn’t load the unit’s status just now. The rest of the page works as usual.')}
          onRetry={load} />
      </div>
    );
  }

  const sale = saleWords(parts, language);
  const rent = rentWords(parts, language);
  const condition = conditionWords(parts, language);
  const management = managementWords(parts, language);
  const marketing = marketingWords(parts, language);
  const question = parts.management.buyer_question;
  const askBuyer = !!question && question.answer === null && parts.can.management_offer;
  const canChoose = parts.can.offers && !!parts.unit_id;
  // After the transfer the button stays, greyed, with the reason (owner UI rule 3).
  const transferred = parts.sale.state === 'transferred';

  const changed = async () => { await load().catch(() => undefined); onChanged?.(); };

  return (
    <section className="unit-parts" dir={standardDirection(language)} aria-label={t('حال الوحدة', 'The unit at a glance')}>
      <ul className="unit-parts__line">
        {parts.hold.blocked && (
          <li className="unit-parts__item">
            <StatusChip tone="danger">{parts.hold.reason ? t(`الوحدة موقوفة: ${parts.hold.reason}`, `Blocked: ${parts.hold.reason}`) : t('الوحدة موقوفة', 'Blocked')}</StatusChip>
          </li>
        )}
        {parts.unit_id && !omit?.includes('sale') && (
          <li className="unit-parts__item"><span className="unit-parts__label">{t('للبيع', 'Sale')}</span><StatusChip tone={sale.tone}>{sale.text}</StatusChip></li>
        )}
        <li className="unit-parts__item"><span className="unit-parts__label">{t('للإيجار', 'Rent')}</span><StatusChip tone={rent.tone}>{rent.text}</StatusChip></li>
        {!omit?.includes('owner') && <li className="unit-parts__item"><span className="unit-parts__label">{t('المالك', 'Owner')}</span><bdi className="unit-parts__value" title={ownerWords(parts, language)}>{ownerWords(parts, language)}</bdi></li>}
        {management && (
          <li className="unit-parts__item"><span className="unit-parts__label">{t('الإدارة', 'Management')}</span><StatusChip tone={management.tone}>{management.text}</StatusChip></li>
        )}
        <li className="unit-parts__item"><span className="unit-parts__label">{t('البناء', 'Building')}</span><StatusChip tone={condition.tone}>{condition.text}</StatusChip></li>
        {marketing && (
          <li className="unit-parts__item"><span className="unit-parts__label">{t('التسويق', 'Marketing')}</span><span className="unit-parts__value">{marketing}</span></li>
        )}
        {canChoose && (
          <li className="unit-parts__item unit-parts__action">
            <Button tone="secondary" onClick={() => setOffersOpen(true)}
              disabledReason={transferred ? refusalWords(new Error('unit_transferred:'), language) : undefined}>{t('غيّر عرض الوحدة', 'Change how it is offered')}</Button>
          </li>
        )}
      </ul>

      {askBuyer && question && (
        <div className="unit-parts__question" role="group" aria-labelledby="unit-parts-question">
          <p id="unit-parts-question" className="unit-parts__question-title">{t('هل يرغب المشتري أن ندير وحدته؟', 'Does the buyer want us to manage the unit?')}</p>
          <p className="unit-parts__question-why">{t(
            'اكتمل الإفراغ. إن وافق سجّلناه مالكاً في إدارة الأملاك وأعددنا له مسودة اتفاقية إدارة تعتمدها إدارة الأملاك.',
            'The transfer is complete. If yes, we add the buyer as an owner in Property Management and draft a management agreement for Property Management to approve.',
          )}</p>
          <div className="unit-parts__question-actions">
            <Button tone="main" onClick={() => setAnswer('yes')}>{t('نعم، جهّز اتفاقية الإدارة', 'Yes, draft the agreement')}</Button>
            <Button tone="secondary" onClick={() => setAnswer('no')}>{t('لا يرغب', 'No, the buyer declines')}</Button>
          </div>
        </div>
      )}

      {canChoose && (
        <OffersOverlay open={offersOpen} parts={parts} onClose={() => setOffersOpen(false)} onSaved={changed} />
      )}
      {question && (
        <ConfirmAction
          open={answer !== null}
          onClose={() => setAnswer(null)}
          title={answer === 'yes' ? t('إدارة وحدة المشتري', 'Manage the buyer’s unit') : t('المشتري لا يرغب في الإدارة', 'The buyer does not want management')}
          consequence={answer === 'yes'
            ? t('سنضيف المشتري مالكاً في إدارة الأملاك، ونجهّز مسودة اتفاقية إدارة، ونعرض الوحدة للإيجار، ولن يظهر هذا السؤال مرة أخرى.',
              'We add the buyer as an owner in Property Management, draft a management agreement and offer the unit for rent. The question is not asked again.')
            : t('سنسجّل أن المشتري لا يرغب في أن ندير وحدته، ولن يظهر هذا السؤال مرة أخرى.',
              'We record that the buyer does not want us to manage the unit. The question is not asked again.')}
          actionLabel={answer === 'yes' ? t('جهّز اتفاقية الإدارة', 'Draft the agreement') : t('سجّل أنه لا يرغب', 'Record the answer')}
          onConfirm={async () => {
            try { await api.answerManagement(question.transfer_id, answer ?? 'no'); }
            catch (error) { throw new Error(refusalWords(error, language)); }
            await changed();
          }}
        />
      )}
    </section>
  );
}

function OffersOverlay({ open, parts, onClose, onSaved }: { open: boolean; parts: UnitParts; onClose: () => void; onSaved: () => Promise<void> }) {
  const api = useUnitPartsApi();
  const language = useStandardLanguage();
  const t = (ar: string, en: string) => (language === 'ar' ? ar : en);
  const [offer, setOffer] = useState<Offer>(offerOf(parts));
  const [withTenant, setWithTenant] = useState(parts.offers.sale_with_tenant);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [failure, setFailure] = useState<{ attempt: number; message: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    setOffer(offerOf(parts)); setWithTenant(parts.offers.sale_with_tenant); setReason(''); setBusy(false); setSaved(false); setFailure(null);
  }, [open, parts]);

  const leased = parts.rent.state === 'leased' || parts.rent.state === 'lease_ending';
  const forSale = offer === 'both' || offer === 'sale';
  const unchanged = offer === offerOf(parts) && (!forSale || !leased || withTenant === parts.offers.sale_with_tenant);

  const save = async () => {
    setBusy(true);
    try {
      await api.setOffers(parts.unit_id as string, {
        for_sale: forSale, for_rent: offer === 'both' || offer === 'rent', sale_with_tenant: forSale && leased && withTenant,
        reason, version: parts.offers.version,
      });
      setBusy(false); setFailure(null); setSaved(true);
    } catch (error) {
      setBusy(false);
      setFailure((current) => ({ attempt: (current?.attempt ?? 0) + 1, message: refusalWords(error, language) }));
    }
  };

  return (
    <Overlay
      open={open}
      onClose={() => { if (!busy) onClose(); }}
      title={t('كيف تُعرض الوحدة؟', 'How is the unit offered?')}
      closeBlocked={busy}
      primary={{
        label: t('احفظ طريقة العرض', 'Save how it is offered'), onClick: save, busy,
        result: saved ? 'saved' : undefined,
        onResultEnd: () => { onClose(); void onSaved(); },
        disabledReason: unchanged ? t('اختر طريقة عرض مختلفة عن الحالية', 'Choose something different from now') : undefined,
      }}
      secondary={{ label: t('إلغاء', 'Cancel'), onClick: onClose, initialFocus: true }}
    >
      <div className="unit-parts__form">
        {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onClose={() => setFailure(null)} />}
        <ChoiceButtons
          label={t('يختار المالك', 'The owner chooses')}
          value={offer}
          onChange={(value) => setOffer(value as Offer)}
          options={[
            { value: 'both', label: t('للبيع والإيجار', 'Sale and rent') },
            { value: 'sale', label: t('للبيع فقط', 'Sale only') },
            { value: 'rent', label: t('للإيجار فقط', 'Rent only') },
            { value: 'none', label: t('لا تُعرض', 'Not offered') },
          ]}
        />
        <p className="unit-parts__hint">{t(
          'إذا ثبت أحد العرضين أُغلق الآخر: الحجز المدفوع يوقف التأجير، والعقد الموقّع يوقف البيع، ويعود التأجير إذا أُلغي الحجز.',
          'Once one offer is firm the other closes: a paid reservation stops renting, a signed lease stops the sale, and renting returns if the reservation is cancelled.',
        )}</p>
        {forSale && leased && (
          <div className="unit-parts__tenant">
            <Tick label={t('تُباع مع مستأجرها', 'Sell it with its tenant')} checked={withTenant} onChange={setWithTenant} />
            <p className="unit-parts__hint">{t(
              'يبقى العقد بعد البيع، ويذهب الإيجار من تاريخ الإفراغ إلى المالك الجديد.',
              'The lease carries on after the sale; rent from the transfer date goes to the new owner.',
            )}</p>
          </div>
        )}
        <TextField
          label={t('السبب (اختياري)', 'Reason (optional)')}
          value={reason}
          onChange={setReason}
          textarea
          rows={2}
          maxLength={500}
        />
      </div>
    </Overlay>
  );
}
