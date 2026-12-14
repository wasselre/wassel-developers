/**
 * P13.K4 (owner approved 7 Dec 2026): the approved step-by-step wizard keeps its steps as TaskPage's compact step row,
 * its main button in the save bar fixed at the bottom with «رجوع إلى: …» beside it, fields side by side, explanations
 * behind ⓘ (what decides the choice stays as one visible line), and a compact review with one «تغيير» per section.
 *
 * Create a lease in one task (owner, 6 Dec 2026): tenant, building, unit, details, review, then the lease exists. No
 * enquiry, viewing or application is needed (app_pm_lease_create, pm.leasing.create_lease). A person who also holds
 * pm.leases.approve gets the lease approved in the same save; anyone else sees it created and waiting for approval.
 * Opened from Leasing's «إنشاء عقد», or from a vacant unit with the building and unit already chosen. Once saved, the new
 * lease record opens: it shows whether the lease waits for approval and, when approved, its rent schedule.
 */
import { rentCeilingNote, startingRent, unitForStart } from "./startingRent";
import { rentHint } from "./rentHint";
import { useContext, useEffect, useRef, useState } from "react";
import type { Row } from "@/lib/propertyManagement/api";
import { PmApiContext } from "@/lib/propertyManagement/api";
import { CYCLES, word } from "@/lib/propertyManagement/labels";
import { money } from "@/components/ui/standard/format";
import { TaskPage } from "@/components/ui/standard/TaskPage";
import { Button } from "@/components/ui/standard/Button";
import { HelpButton } from "@/components/ui/standard/HelpButton";
import { ChoiceButtons } from "@/components/ui/standard/ChoiceButtons";
import { DatePicker } from "@/components/ui/standard/DatePicker";
import { SearchPicker, type SearchOption } from "@/components/ui/standard/SearchPicker";
import { StandardForm, TextField, useStandardForm } from "@/components/ui/standard/Field";
import { ScreenState } from "@/components/ui/standard/States";
import { RevealedFailureBanner } from "@/components/ui/standard/FailureBanner";
import { pmFailure, usePmMemoryDraft } from "../designScope";
import { riyadhToday, useAct, usePmLoad } from "../parts";
import { PmCard, pmDay, usePmText } from "../standardPm";
import { PmMoneyField } from "../PmMoneyField";
import { leaseMoneyValid, leaseVatValid } from "../leaseDesign";
import { LeasePagesApiContext } from "./leasePagesApi";
import { leaseEndDay } from "./VacantLeaseTask";
import { RecordLink } from "./RecordLink";
import { leaseHref, unitHref } from "./links";
import { pmNoAccess } from "./TenantPage";
import "./lease.css";

/** The building step's choice for units that belong to no building. */
export const NO_BUILDING = "none";
const PERIODS = ["6", "12", "24", "other"] as const;
const PER_YEAR: Record<string, number> = { monthly: 12, quarterly: 4, semiannual: 2, annual: 1 };

interface Draft {
  step: number;
  party: string;
  partyLabel: string;
  building: string;
  buildingLabel: string;
  unit: string;
  unitLabel: string;
  starts_on: string;
  period: string;
  ends_on: string;
  annual_rent: string;
  payment_cycle: string;
  deposit: string;
  more: boolean;
  number: string;
  service_charge: string;
  vat_percent: string;
  terms_note: string;
  ejar_number: string;
  prefilledFor: string;
  /** '' until the first send; then the person's own latest lease on the unit seen just before it ('none' if none). */ before: string;
  sent: Row | null;
  /** The unit whose free day set the start, and the unit and value of a rent taken from its last lease (UI-NT-01). */ startFrom?: string;
  startValue?: string;
  rentFrom?: string;
  rentValue?: string;
}

/** One payment for a yearly rent and cycle, in halalas rounded down as the schedule's first rows are; '' when either is unknown. */
export function perPayment(annual: string, cycle: string) {
  const n = PER_YEAR[cycle];
  if (!n || !leaseMoneyValid(annual, true)) return "";
  return (Math.floor(Math.round(Number(annual) * 100) / n) / 100).toFixed(2);
}

export function CreateLeaseTask({
  unit: presetUnit = "",
  onClose,
  onOpenLease,
}: {
  /** A vacant unit already chosen (from the unit page). */ unit?: string;
  onClose: () => void;
  /** Opens the created lease (Leasing's own record). */ onOpenLease?: (id: string) => void;
}) {
  const { t, isAr, language } = usePmText(),
    pages = useContext(LeasePagesApiContext),
    api = useContext(PmApiContext),
    form = useStandardForm(),
    send = useAct(),
    once = useRef(false);
  const [f, set, clear] = usePmMemoryDraft<Draft>("lease-create:" + (presetUnit || "new"), () => ({
    step: 0,
    party: "",
    partyLabel: "",
    building: "",
    buildingLabel: "",
    unit: presetUnit,
    unitLabel: "",
    starts_on: riyadhToday(),
    period: "12",
    ends_on: "",
    annual_rent: "",
    payment_cycle: "quarterly",
    deposit: "",
    more: false,
    number: "",
    service_charge: "",
    vat_percent: "",
    terms_note: "",
    ejar_number: "",
    prefilledFor: "",
    before: "",
    sent: null,
  }));
  // The lost-reply marker belongs to one unit and tenant: choosing another clears it.
  const change = (patch: Partial<Draft>) =>
    set((old) => ({
      ...old,
      ...patch,
      ...(("unit" in patch && patch.unit !== old.unit) ||
      ("party" in patch && patch.party !== old.party) ||
      ("building" in patch && patch.building !== old.building)
        ? { before: "" }
        : {}),
    }));
  // Another unit: a start set from the old unit's free day, and a rent taken from its last lease and left unchanged, go
  // back to their defaults, so nothing of the old unit stays without its reason (UI-NT-01). A freeing unit sets its day.
  const chooseUnit = (unit: string, unitLabel: string, row?: Row) =>
    set((old) => {
      if (unit === old.unit) return { ...old, unitLabel };
      const next: Draft = { ...old, unit, unitLabel, prefilledFor: "", before: "" };
      if (old.startFrom && old.startFrom !== unit) {
        if (old.starts_on === old.startValue) next.starts_on = riyadhToday();
        next.startFrom = "";
        next.startValue = "";
      }
      if (old.rentFrom && old.rentFrom !== unit && old.annual_rent === old.rentValue) {
        next.annual_rent = "";
        next.rentFrom = "";
        next.rentValue = "";
      }
      if (row?.free_from && next.starts_on < String(row.free_from)) {
        next.starts_on = String(row.free_from);
        next.startFrom = unit;
        next.startValue = String(row.free_from);
      }
      return next;
    });
  // Buildings with counts and `can`; the units of the chosen building; the chosen unit's facts and last rent.
  const base = usePmLoad(() => pages.createOptions({}), []),
    units = usePmLoad(
      () =>
        f.building && !presetUnit
          ? pages.createOptions(f.building === NO_BUILDING ? { unbuilt: true } : { building: f.building })
          : Promise.resolve(null),
      [f.building, presetUnit],
    ),
    chosen = usePmLoad(() => (f.unit ? pages.createOptions({ unit: f.unit }) : Promise.resolve(null)), [f.unit]);
  const [query, setQuery] = useState(""),
    people = usePmLoad(
      (client) =>
        query.trim().length >= 2 ? client.parties({ q: query.trim() }) : Promise.resolve({ total: 0, parties: [] as Row[], can: {} }),
      [query],
    );
  const can = (base.data?.can ?? {}) as Row,
    unitRow = chosen.data?.unit as Row | null | undefined,
    unitName = String(unitRow?.label ?? f.unitLabel),
    buildingName = unitRow ? String((isAr ? unitRow.building : unitRow.building_en) ?? "") : f.buildingLabel;
  // A field still being typed («120000a») is shown as typed, never formatted: money() throws on a non-number (pm-rules BW).
  const finite = (raw: unknown) => String(raw ?? "").trim() !== "" && Number.isFinite(Number(raw)),
    amount = (raw: unknown) => (finite(raw) ? money(Number(raw), language) : String(raw ?? "").trim() || "—");
  // The rent rule refuses this rent at approval: the save creates the lease and it waits, so the review and the button say so (RV-T10-1).
  const ruled = unitForStart(unitRow, f.starts_on) as Row | null | undefined,
    ruleNote = rentCeilingNote(ruled, f.annual_rent, language),
    ruleRefuses = !!ruleNote && (ruled?.rent_ceiling as Row | null | undefined)?.refuses === true,
    approvesNow = can.approve && !ruleRefuses;
  // The rent rule's line (migration 20261208620000): above the unit's last lease rent where the rule applies.
  // The unit's asking rent, else its last lease's rent, and its last cycle are a starting value the person can change,
  // taken once per unit; a unit still let (the next tenant) also moves the start to the day it is free.
  useEffect(() => {
    if (unitRow && f.prefilledFor !== f.unit && String(unitRow.id) === f.unit)
      set((old) => {
        if (old.prefilledFor === old.unit) return old;
        const rent = old.annual_rent ? null : startingRent(unitRow);
        return {
          ...old,
          prefilledFor: old.unit,
          annual_rent: rent ?? old.annual_rent,
          ...(rent != null ? { rentFrom: old.unit, rentValue: rent } : {}),
          payment_cycle: unitRow.last_cycle ? String(unitRow.last_cycle) : old.payment_cycle,
          ...(unitRow.free_from && old.starts_on < String(unitRow.free_from)
            ? { starts_on: String(unitRow.free_from), startFrom: old.unit, startValue: String(unitRow.free_from) }
            : {}),
        };
      });
  }, [unitRow, f.prefilledFor, f.unit, set]);
  const steps: readonly (readonly [string, string, string])[] = presetUnit
    ? [
        ["tenant", "المستأجر", "Tenant"],
        ["details", "التفاصيل", "Details"],
        ["review", "المراجعة", "Review"],
      ]
    : [
        ["tenant", "المستأجر", "Tenant"],
        ["building", "المبنى", "Building"],
        ["unit", "الوحدة", "Unit"],
        ["details", "التفاصيل", "Details"],
        ["review", "المراجعة", "Review"],
      ];
  const at = steps[Math.min(f.step, steps.length - 1)]?.[0] ?? "tenant",
    ends = f.period === "other" ? f.ends_on : leaseEndDay(f.starts_on, f.period),
    each = perPayment(f.annual_rent, f.payment_cycle),
    showEjar = !!can.approve && !!can.ejar;
  const windowDays = Number(base.data?.next_tenant_days ?? 90),
    freeFrom = unitRow?.free_from && String(unitRow.id) === f.unit ? String(unitRow.free_from) : "";
  const unitBlocked =
    presetUnit && unitRow && !unitRow.available
      ? t(
          `هذه الوحدة لا تقبل عقداً جديداً الآن: ليست شاغرة ولا يفرغ عقدها خلال ${windowDays} يوماً، أو عليها عقد قيد الإعداد.`,
          `This unit cannot take a new lease now: it is not vacant, its lease does not end within ${windowDays} days, or a lease is being prepared.`,
        )
      : undefined;
  const buildingCounts = (b: Row) => {
    const parts = [t(`${b.units} وحدة`, `${b.units} units`)];
    if (Number(b.available)) parts.push(t(`${b.available} متاحة`, `${b.available} available`));
    if (Number(b.soon)) parts.push(t(`${b.soon} تفرغ قريباً`, `${b.soon} freeing soon`));
    if (parts.length === 1) parts.push(t("لا وحدة متاحة", "none available"));
    return parts.join(" · ");
  };
  const waits = (name: string): string | undefined => {
    if (unitBlocked) return unitBlocked;
    if (name === "tenant" && !f.party) return t("اختر المستأجر.", "Choose the tenant.");
    if (name === "building" && !f.building) return t("اختر المبنى.", "Choose the building.");
    if (name === "unit") {
      if (!f.unit) return t("اختر الوحدة.", "Choose the unit.");
    }
    if (name === "details") {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(f.starts_on)) return t("اختر تاريخ البداية.", "Choose the start date.");
      if (freeFrom && f.starts_on < freeFrom)
        return t(
          `يبدأ العقد في ${pmDay(freeFrom, language)} أو بعده، يوم تفرغ الوحدة.`,
          `The lease starts on ${pmDay(freeFrom, language)} or later, the day the unit is free.`,
        );
      if (!/^\d{4}-\d{2}-\d{2}$/.test(ends)) return t("اختر تاريخ النهاية.", "Choose the end date.");
      if (ends <= f.starts_on) return t("تاريخ النهاية قبل البداية.", "The end comes before the start.");
      if (!leaseMoneyValid(f.annual_rent, true))
        return t("اكتب إيجاراً سنوياً موجباً بدقة هللة.", "Write a positive yearly rent with halala precision.");
      if (!leaseMoneyValid(f.deposit) || !leaseMoneyValid(f.service_charge))
        return t("اكتب المبالغ بدقة هللة.", "Write amounts with halala precision.");
      if (f.vat_percent.trim() && !leaseVatValid(f.vat_percent))
        return t("الضريبة نسبة من 0 إلى 100.", "VAT is a percentage from 0 to 100.");
    }
    return undefined;
  };
  const firstWaiting = steps.map(([name]) => name).find((name) => name !== "review" && waits(name)),
    reviewWaits = firstWaiting ? waits(firstWaiting) : undefined;
  const body = () => ({
    pm_unit_id: f.unit,
    party_id: f.party,
    starts_on: f.starts_on,
    ends_on: ends,
    annual_rent: f.annual_rent.trim(),
    payment_cycle: f.payment_cycle,
    deposit: f.deposit.trim() || null,
    service_charge: f.service_charge.trim() || null,
    vat_percent: f.vat_percent.trim() || null,
    terms_note: f.terms_note.trim() || null,
    number: f.number.trim() || null,
    ejar_number: showEjar && f.ejar_number.trim() ? f.ejar_number.trim() : null,
  });
  // A dropped reply is checked against the person's own latest lease on the unit before anything is sent again: the
  // earlier save landed when that lease is now a different one, for this tenant's unit.
  const latestMine = async () => {
    const fresh = await pages.createOptions({ unit: f.unit });
    chosen.setData(fresh);
    return (fresh.unit as Row | null)?.my_latest_lease as Row | null;
  };
  const landed = async (before: string) => {
    const mine = await latestMine().catch(() => null);
    return mine && String(mine.id) !== before && String(mine.party_id ?? "") === f.party
      ? { ok: true, id: mine.id, number: mine.number, status: mine.status === "approved" ? "approved" : "submitted", confirmed: true }
      : null;
  };
  const submit = async () => {
    if (once.current || f.sent || reviewWaits) return;
    once.current = true;
    try {
      let before = f.before;
      if (before) {
        const earlier = await landed(before);
        if (earlier) {
          if (onOpenLease) {
            clear();
            onOpenLease(String(earlier.id));
          } else change({ sent: earlier });
          return;
        }
      } else {
        const mine = await latestMine().catch(() => (unitRow?.my_latest_lease as Row | null) ?? null);
        before = String(mine?.id ?? "none");
        set((old) => ({ ...old, before }));
      }
      await send.act(
        async () => {
          try {
            return await pages.createLease(body());
          } catch (reason) {
            const earlier = await landed(before);
            if (earlier) return earlier;
            throw reason;
          }
        },
        (value) => {
          const row = value as Row,
            ejarDropped = !!body().ejar_number && row?.ejar_recorded === false;
          if (onOpenLease && row?.id && !row.not_approved && !ejarDropped) {
            clear();
            onOpenLease(String(row.id));
            return;
          }
          set((old) => ({ ...old, sent: { ...row, ejar_dropped: ejarDropped } }));
        },
      );
    } finally {
      once.current = false;
    }
  };
  const addPerson = async (name: string): Promise<SearchOption> => {
    const clean = name.trim(),
      arabic = /[؀-ۿ]/.test(clean),
      row = await api.partyAction("save", { kind: "person", [arabic ? "name_ar" : "name_en"]: clean });
    return { value: String(row.id), label: clean };
  };
  const title = t("إنشاء عقد", "Create a lease"),
    finish = () => {
      clear();
      onClose();
    };

  if (f.sent) {
    const ok = f.sent.status === "approved",
      reason = f.sent.not_approved ? pmFailure(new Error(String(f.sent.not_approved) + ":"), isAr) : "",
      id = String(f.sent.id ?? "");
    return (
      <TaskPage
        title={title}
        onClose={finish}
        primary={{
          label: t("فتح العقد", "Open the lease"),
          onClick: () => {
            clear();
            if (onOpenLease) onOpenLease(id);
            else onClose();
          },
        }}
      >
        <div className="pm-standard">
          <PmCard
            title={
              ok
                ? t("أُنشئ العقد واعتُمد", "The lease is created and approved")
                : t("أُنشئ العقد وينتظر الاعتماد", "The lease is created and waits for approval")
            }
          >
            <p role="status">
              <bdi>{String(f.sent.number ?? "")}</bdi> · <bdi>{unitName}</bdi> · <bdi>{f.partyLabel}</bdi>
            </p>
            {ok ? (
              <p>
                {f.sent.ejar_recorded
                  ? t(
                      "سُجّل رقم إيجار. الخطوة التالية من صفحة العقد: التسليم وفحص الدخول.",
                      "The Ejar number is recorded. Next, from the lease page: handover and the move-in inspection.",
                    )
                  : t("الخطوة التالية من صفحة العقد: رقم إيجار ثم التسليم.", "Next, from the lease page: the Ejar number, then handover.")}
              </p>
            ) : (
              <p>
                {reason
                  ? t("لم يُعتمد في نفس الحفظ: ", "It was not approved in the same save: ") + reason
                  : t(
                      "يعتمده من يملك صلاحية اعتماد العقود من صفحة العقد.",
                      "Someone who can approve leases approves it from the lease page.",
                    )}
              </p>
            )}
            {!!f.sent.ejar_dropped && (
              <p className="pm-standard__note" role="status">
                {t(
                  "لم يُسجَّل رقم إيجار لأن العقد لم يُعتمد بعد؛ اكتبه من صفحة العقد بعد اعتماده.",
                  "The Ejar number was not recorded because the lease is not approved yet; type it on the lease page after approval.",
                )}
              </p>
            )}
            {!!f.sent.confirmed && (
              <p className="pm-standard__note">
                {t("انقطع الرد، وتأكدنا أن العقد حُفظ مرة واحدة.", "The reply was lost; we confirmed the lease was saved once.")}
              </p>
            )}
            <p>
              <RecordLink to={leaseHref(id)}>{t("صفحة العقد", "The lease page")}</RecordLink> ·{" "}
              <RecordLink to={unitHref(f.unit)}>{t("الوحدة", "The unit")}</RecordLink>
            </p>
          </PmCard>
        </div>
      </TaskPage>
    );
  }

  const last = at === "review",
    stepWait = last ? reviewWaits : waits(at),
    loading = !base.data;
  const stepName = (index: number) => {
    const step = steps[index];
    return step ? t(step[1], step[2]) : "";
  };
  const goTo = (name: string) => {
    const index = steps.findIndex(([step]) => step === name);
    if (index >= 0) change({ step: index });
  };
  // P13.S2.1: a task opened from a unit names that unit once, as the first line of the step's card.
  const presetLine = presetUnit ? (
    <p className="pm-lease-create__context">
      <bdi>{buildingName || t("بلا مبنى", "No building")}</bdi> · <RecordLink to={unitHref(presetUnit)}>{unitName || "…"}</RecordLink>
    </p>
  ) : null;
  // What decides which units are offered stays visible as one line (P13.S7.4); the rest of the explanation is behind ⓘ.
  const windowLine = (
    <p className="pm-lease-create__line">
      {t(
        `«تفرغ قريباً»: ينتهي عقدها خلال ${windowDays} يوماً، فيبدأ العقد الجديد يوم تفرغ أو بعده.`,
        `Freeing soon: the lease ends within ${windowDays} days, so the new lease starts the day it is free or later.`,
      )}
    </p>
  );
  type Fact = [string, string];
  const reviewSections: { key: string; title: string; to: string | null; facts: Fact[] }[] = [
    { key: "tenant", title: t("المستأجر", "Tenant"), to: "tenant", facts: [[t("المستأجر", "Tenant"), f.partyLabel || "—"]] },
    {
      key: "unit",
      title: t("الوحدة", "Unit"),
      // From a unit the building and unit are fixed: there is no step to go back to.
      to: steps.some(([name]) => name === "unit") ? "unit" : null,
      facts: [
        [t("المبنى", "Building"), buildingName || t("بلا مبنى", "No building")],
        [t("الوحدة", "Unit"), unitName || "—"],
      ],
    },
    {
      key: "details",
      title: t("الشروط", "Terms"),
      to: "details",
      facts: [
        [t("يبدأ", "Starts"), pmDay(f.starts_on, language)],
        [t("ينتهي", "Ends"), ends ? pmDay(ends, language) : "—"],
        [t("الإيجار السنوي", "Yearly rent"), amount(f.annual_rent)],
        [t("يُدفع الإيجار", "Rent is paid"), word(CYCLES, f.payment_cycle, isAr) + (each && finite(each) ? " · " + amount(each) : "")],
        [t("التأمين", "Deposit"), amount(f.deposit)],
        ...(f.number.trim() ? [[t("رقم العقد", "Lease number"), f.number.trim()] as Fact] : []),
        ...(f.service_charge.trim() ? [[t("رسوم الخدمات", "Service charge"), amount(f.service_charge)] as Fact] : []),
        ...(f.vat_percent.trim() ? [[t("الضريبة", "VAT"), f.vat_percent.trim() + "%"] as Fact] : []),
        ...(showEjar && f.ejar_number.trim() ? [[t("رقم إيجار", "Ejar number"), f.ejar_number.trim().toUpperCase()] as Fact] : []),
      ],
    },
  ];
  return (
    <TaskPage
      title={title}
      onClose={onClose}
      closeBlocked={send.busy}
      layout="form"
      steps={{ label: t("خطوات العقد", "Lease steps"), names: steps.map(([, ar, en]) => t(ar, en)), current: Math.min(f.step, steps.length - 1) }}
      // A step back keeps everything chosen (UI-R1-01); the header's Close still leaves the task (pm-rules UI-2/BW-1).
      secondaryButton={
        !loading && f.step > 0
          ? {
              label: t("رجوع إلى: ", "Back to: ") + stepName(f.step - 1),
              disabledReason: send.busy ? t("انتظر اكتمال الحفظ.", "Wait for saving to finish.") : undefined,
              onClick: () => change({ step: f.step - 1 }),
            }
          : undefined
      }
      primary={
        loading
          ? undefined
          : {
              label: last
                ? approvesNow
                  ? t("إنشاء العقد واعتماده", "Create and approve the lease")
                  : t("إنشاء العقد", "Create the lease")
                : t("التالي", "Next"),
              busy: send.busy,
              disabledReason: stepWait,
              onClick: async () => {
                if (!form.check()) return;
                if (last) await submit();
                else change({ step: f.step + 1 });
              },
            }
      }
    >
      <div className="pm-standard pm-lease-create">
        <ScreenState
          status={base.data ? "ready" : base.error ? (pmNoAccess(base.error) ? "no-access" : "failed") : "loading"}
          loading={{ variant: "record-body" }}
          noAccess={{
            message: t(
              "تحتاج صلاحية «إنشاء عقد مباشرة»، ويمنحها مسؤول مساحة العمل من إعدادات الأدوار.",
              "You need the “Create a lease directly” permission; a workspace administrator grants it in Roles settings.",
            ),
          }}
          failed={{ message: base.error, onRetry: base.retry }}
        >
          {send.error && <RevealedFailureBanner message={send.error} attempt={send.attempt} onClose={send.clear} onRetry={submit} />}
          {unitBlocked && (
            <p className="pm-lease-create__line pm-lease-create__line--alert" role="alert">
              {unitBlocked} <RecordLink to={unitHref(presetUnit)}>{t("العودة إلى الوحدة", "Back to the unit")}</RecordLink>
            </p>
          )}
          <StandardForm form={form} className="pm-standard__form" onSubmit={() => undefined}>
            <fieldset className="pm-standard__form" disabled={send.busy}>
              {at === "tenant" && (
                <PmCard
                  title={t("المستأجر", "Tenant")}
                  actions={
                    <HelpButton topic={t("المستأجر", "Tenant")}>
                      <p>
                        {can.add_person
                          ? t(
                              "لم تجده؟ اكتب اسمه واختر «إضافة» ليُضاف إلى سجل الأشخاص، وأكمل بياناته لاحقاً.",
                              "Not listed? Type the name and choose Add: they join People, and you complete their details later.",
                            )
                          : t("المستأجر شخص في سجل الأشخاص.", "The tenant is a person in People.")}
                      </p>
                    </HelpButton>
                  }
                >
                  {presetLine}
                  <div className="pm-lease-create__grid">
                    <SearchPicker
                      noRecent
                      label={t("المستأجر", "Tenant")}
                      value={f.party}
                      valueLabel={f.partyLabel}
                      onSearch={setQuery}
                      onChange={(party, option) => change({ party, partyLabel: option.label })}
                      onCreate={can.add_person ? addPerson : undefined}
                      options={((people.data?.parties ?? []) as Row[]).map((row) => ({
                        value: String(row.id),
                        label: String(row.name ?? ""),
                        description: row.phone ? String(row.phone) : undefined,
                      }))}
                      placeholder={t("ابحث بالاسم أو الجوال", "Search by name or phone")}
                      searchPlaceholder={t("حرفان على الأقل", "At least two characters")}
                    />
                  </div>
                  {people.error && <RevealedFailureBanner placement="in-place" message={people.error} attempt={1} onRetry={people.retry} />}
                </PmCard>
              )}
              {at === "building" && (
                <PmCard
                  title={t("المبنى", "Building")}
                  actions={
                    <HelpButton topic={t("المبنى", "Building")}>
                      <p>
                        {t(
                          `المتاحة: وحدات شاغرة ليس عليها عقد. «تفرغ قريباً»: وحدات ينتهي عقدها خلال ${windowDays} يوماً، لعقد المستأجر التالي. مبنى ليس فيه وحدة متاحة ولا تفرغ قريباً يظهر ولا يُختار.`,
                          `Available: vacant units with no lease. Freeing soon: units whose lease ends within ${windowDays} days, for the next tenant. A building with neither is listed but cannot be chosen.`,
                        )}
                      </p>
                    </HelpButton>
                  }
                >
                  <div className="pm-lease-create__grid">
                    <SearchPicker
                      noRecent
                      label={t("المبنى", "Building")}
                      value={f.building}
                      valueLabel={f.buildingLabel}
                      onChange={(building, option) => {
                        if (building === f.building) return;
                        chooseUnit("", "");
                        change({ building, buildingLabel: option.label });
                      }}
                      options={[
                        ...((base.data?.buildings ?? []) as Row[]).map((b) => ({
                          value: String(b.id),
                          label: String((isAr ? b.name : b.name_en) ?? ""),
                          keywords: [b.name, b.name_en, b.district].filter(Boolean).join(" "),
                          description: buildingCounts(b),
                          disabled: !Number(b.available) && !Number(b.soon),
                        })),
                        ...(Number(base.data?.unbuilt) > 0
                          ? [
                              {
                                value: NO_BUILDING,
                                label: t("وحدات بلا مبنى", "Units without a building"),
                                description: t(
                                  `${base.data?.unbuilt} متاحة أو تفرغ قريباً`,
                                  `${base.data?.unbuilt} available or freeing soon`,
                                ),
                              },
                            ]
                          : []),
                      ]}
                      placeholder={t("اختر المبنى", "Choose the building")}
                    />
                  </div>
                  {windowLine}
                </PmCard>
              )}
              {at === "unit" && (
                <PmCard
                  title={t("الوحدة", "Unit")}
                  actions={
                    <HelpButton topic={t("الوحدة", "Unit")}>
                      <p>
                        {t(
                          `تظهر الوحدات الشاغرة التي ليس عليها عقد، والوحدات التي ينتهي عقدها خلال ${windowDays} يوماً (يبدأ العقد الجديد يوم تفرغ الوحدة أو بعده).`,
                          `Listed: vacant units with no lease, and units whose lease ends within ${windowDays} days (the new lease starts the day it is free or later).`,
                        )}
                      </p>
                    </HelpButton>
                  }
                >
                  <div className="pm-lease-create__grid">
                    {/* The building chosen in the step before, beside the unit picker (the step row already names the step). */}
                    <dl className="pm-lease-create__fact">
                      <dt>{t("المبنى", "Building")}</dt>
                      <dd>
                        <bdi>{f.buildingLabel}</bdi>
                      </dd>
                    </dl>
                    {units.error ? (
                      <RevealedFailureBanner placement="in-place" message={units.error} attempt={1} onRetry={units.retry} />
                    ) : !units.data ? (
                      <p role="status">{t("جارٍ قراءة الوحدات…", "Reading the units…")}</p>
                    ) : ((units.data.units ?? []) as Row[]).length ? (
                      <SearchPicker
                        noRecent
                        label={t("الوحدة", "Unit")}
                        value={f.unit}
                        valueLabel={f.unitLabel}
                        onChange={(unit, option) =>
                          chooseUnit(
                            unit,
                            option.label,
                            ((units.data?.units ?? []) as Row[]).find((u) => String(u.id) === unit),
                          )
                        }
                        options={((units.data.units ?? []) as Row[]).map((u) => ({
                          value: String(u.id),
                          label: String(u.label ?? ""),
                          description: u.free_from
                            ? t(`تفرغ في ${pmDay(String(u.free_from), language)}`, `Free on ${pmDay(String(u.free_from), language)}`)
                            : undefined,
                        }))}
                        placeholder={t("اختر الوحدة", "Choose the unit")}
                      />
                    ) : (
                      <p className="pm-lease-create__line" role="status">
                        {t(
                          "لا توجد وحدة متاحة في هذا المبنى الآن. اختر مبنى آخر.",
                          "No unit in this building is available now. Choose another building.",
                        )}
                      </p>
                    )}
                  </div>
                  {windowLine}
                </PmCard>
              )}
              {at === "details" && (
                <PmCard title={t("التفاصيل", "Details")}>
                  {presetLine}
                  {chosen.error && <RevealedFailureBanner placement="in-place" message={chosen.error} attempt={1} onRetry={chosen.retry} />}
                  {freeFrom && (
                    <p className="pm-lease-create__line" role="note">
                      {t(
                        `عقد المستأجر التالي: الوحدة تفرغ في ${pmDay(freeFrom, language)}، فيبدأ العقد في ذلك اليوم أو بعده.`,
                        `Next tenant: the unit is free on ${pmDay(freeFrom, language)}, so the lease starts on that day or later.`,
                      )}
                    </p>
                  )}
                  <div className="pm-lease-create__grid pm-lease-create__grid--four">
                    <DatePicker
                      label={t("يبدأ", "Starts")}
                      value={f.starts_on}
                      onChange={(starts_on) => change({ starts_on })}
                      allowPast
                      min={freeFrom || undefined}
                    />
                    {f.period === "other" ? (
                      <DatePicker
                        label={t("ينتهي", "Ends")}
                        value={f.ends_on}
                        onChange={(ends_on) => change({ ends_on })}
                        allowPast
                        min={f.starts_on}
                      />
                    ) : (
                      <p className="pm-lease-create__ends">
                        {t("ينتهي", "Ends")}: <bdi>{ends ? pmDay(ends, language) : "—"}</bdi>
                      </p>
                    )}
                    <PmMoneyField
                      label={t("الإيجار السنوي", "Yearly rent")}
                      value={f.annual_rent}
                      onChange={(annual_rent) => change({ annual_rent })}
                      required
                      hint={rentHint(unitForStart(unitRow, f.starts_on), f.annual_rent, language)}
                      validate={(value) =>
                        leaseMoneyValid(value, true)
                          ? undefined
                          : t("اكتب إيجاراً سنوياً موجباً بدقة هللة.", "Write a positive yearly rent with halala precision.")
                      }
                    />
                    <PmMoneyField
                      label={t("التأمين (اختياري)", "Deposit (optional)")}
                      value={f.deposit}
                      onChange={(deposit) => change({ deposit })}
                      validate={(value) =>
                        leaseMoneyValid(value) ? undefined : t("اكتب المبلغ بدقة هللة.", "Write the amount with halala precision.")
                      }
                    />
                  </div>
                  <div className="pm-lease-create__grid">
                    <div className="pm-lease-create__choice">
                      <p className="pm-lease-create__label" aria-hidden="true">
                        {t("المدة", "Period")}
                      </p>
                      <ChoiceButtons
                        label={t("المدة", "Period")}
                        value={f.period}
                        onChange={(period) => change({ period, ends_on: period === "other" ? f.ends_on || ends : f.ends_on })}
                        options={PERIODS.map((value) => ({
                          value,
                          label:
                            value === "6"
                              ? t("6 أشهر", "6 months")
                              : value === "12"
                                ? t("سنة", "1 year")
                                : value === "24"
                                  ? t("سنتان", "2 years")
                                  : t("تاريخ آخر", "Other date"),
                        }))}
                      />
                    </div>
                    <div className="pm-lease-create__choice">
                      <p className="pm-lease-create__label" aria-hidden="true">
                        {t("يُدفع الإيجار", "Rent is paid")}
                      </p>
                      <ChoiceButtons
                        label={t("يُدفع الإيجار", "Rent is paid")}
                        value={f.payment_cycle}
                        onChange={(payment_cycle) => change({ payment_cycle })}
                        options={Object.keys(CYCLES).map((value) => ({ value, label: word(CYCLES, value, isAr) }))}
                      />
                      {each && (
                        <p className="pm-lease-create__line" role="status">
                          {t("كل دفعة", "Each payment")}: <bdi>{amount(String(each))}</bdi> ·{" "}
                          {t(`${PER_YEAR[f.payment_cycle]} دفعات في السنة`, `${PER_YEAR[f.payment_cycle]} payments a year`)}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="pm-lease-create__more">
                    <Button tone="quiet" onClick={() => change({ more: !f.more })} aria-expanded={f.more}>
                      {f.more ? t("إخفاء التفاصيل الإضافية", "Hide more details") : t("تفاصيل إضافية (اختياري)", "More details (optional)")}
                    </Button>
                  </div>
                  {f.more && (
                    <>
                      <div className="pm-lease-create__grid pm-lease-create__grid--four">
                        <TextField
                          label={t("رقم العقد (اختياري)", "Lease number (optional)")}
                          value={f.number}
                          onChange={(number) => change({ number })}
                          maxLength={40}
                          hint={t("يُرقَّم تلقائياً إن تركته فارغاً.", "Numbered automatically if left empty.")}
                        />
                        {showEjar && (
                          <TextField
                            label={t("رقم إيجار (اختياري)", "Ejar number (optional)")}
                            value={f.ejar_number}
                            onChange={(ejar_number) => change({ ejar_number })}
                            maxLength={30}
                            hint={t("يُسجّل عند اعتماد العقد في نفس الحفظ.", "Recorded when the lease is approved in the same save.")}
                          />
                        )}
                        <PmMoneyField
                          label={t("رسوم الخدمات السنوية (اختياري)", "Yearly service charge (optional)")}
                          value={f.service_charge}
                          onChange={(service_charge) => change({ service_charge })}
                          validate={(value) =>
                            leaseMoneyValid(value) ? undefined : t("اكتب المبلغ بدقة هللة.", "Write the amount with halala precision.")
                          }
                        />
                        <TextField
                          label={t("الضريبة % (اختياري)", "VAT % (optional)")}
                          value={f.vat_percent}
                          onChange={(vat_percent) => change({ vat_percent })}
                          inputMode="decimal"
                        />
                      </div>
                      <TextField
                        label={t("ملاحظة على الشروط (اختياري)", "Note on the terms (optional)")}
                        value={f.terms_note}
                        onChange={(terms_note) => change({ terms_note })}
                        textarea
                        maxLength={2000}
                      />
                    </>
                  )}
                </PmCard>
              )}
              {at === "review" && (
                <PmCard title={t("المراجعة", "Review")}>
                  {reviewWaits && (
                    <p className="pm-lease-create__line pm-lease-create__line--alert" role="alert">
                      {reviewWaits}
                    </p>
                  )}
                  {/* What the save does stays visible: it decides whether the lease is approved now (P13.S7.4). */}
                  {ruleRefuses && (
                    <p className="pm-lease-create__line pm-lease-ceiling pm-lease-ceiling--refuse" data-rent-rule="">
                      {ruleNote}
                    </p>
                  )}
                  <p className="pm-lease-create__line">
                    {ruleRefuses
                      ? t("يُنشأ العقد وينتظر الاعتماد حتى يُعدّل الإيجار.", "The lease is created and waits for approval until the rent is changed.")
                      : can.approve
                      ? t(
                          "يُنشأ العقد ويُعتمد في نفس الحفظ. إن لم تسمح اتفاقية الإدارة بالتوقيع لهذه الوحدة، يُنشأ وينتظر الاعتماد.",
                          "The lease is created and approved in the same save. If the management agreement does not let the office sign for this unit, it is created and waits for approval.",
                        )
                      : t("يُنشأ العقد وينتظر اعتماد من يملك صلاحية اعتماد العقود.", "The lease is created and waits for someone who can approve leases.")}
                  </p>
                  <div className="pm-lease-create__review">
                    {reviewSections.map((section) => (
                      <section key={section.key} className="pm-lease-create__section" aria-label={section.title}>
                        <div className="pm-lease-create__section-head">
                          <h3>{section.title}</h3>
                          {section.to && (
                            <Button
                              tone="quiet"
                              aria-label={t("تغيير: ", "Change: ") + section.title}
                              onClick={() => goTo(section.to!)}
                            >
                              {t("تغيير", "Change")}
                            </Button>
                          )}
                        </div>
                        <dl className="pm-lease-create__facts">
                          {section.facts.map(([label, value]) => (
                            <div key={label}>
                              <dt>{label}</dt>
                              <dd>
                                <bdi>{value}</bdi>
                              </dd>
                            </div>
                          ))}
                        </dl>
                        {section.key === "details" && !!f.terms_note.trim() && <p className="pm-standard__text">{f.terms_note}</p>}
                      </section>
                    ))}
                  </div>
                </PmCard>
              )}
            </fieldset>
          </StandardForm>
        </ScreenState>
      </div>
    </TaskPage>
  );
}
