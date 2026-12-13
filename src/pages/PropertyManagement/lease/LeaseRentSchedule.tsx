/**
 * Change 5: the lease's rent schedule on the lease page. Every period is in view; "Record payment" opens the Rent
 * section's own RentReceiptTask unchanged, so a payment is recorded and then verified by the accountant exactly as
 * before. The figures are the server's (app_pm_lease_schedule → app_pm_rent); this file computes no balance.
 */
import { useFromState, useReturnHref } from "./returnTo";
import { useContext, useState } from "react";
import { useNavigate } from "react-router-dom";
import { EmptyLine } from "@/components/ui/standard/EmptyLine";
import type { Row } from "@/lib/propertyManagement/api";
import { amountOnly } from "@/components/ui/standard/format";
import { Num } from "@/components/ui/standard/Num";
import type { KeyFigureItem } from "@/components/ui/standard/KeyFigure";
import {
  DUE_KIND,
  METHODS,
  RECEIPT_STATUS,
  word,
} from "@/lib/propertyManagement/labels";
import { Button } from "@/components/ui/standard/Button";
import { DataList } from "@/components/ui/standard/DataList";
import { ScreenState } from "@/components/ui/standard/States";
import { RevealedFailureBanner } from "@/components/ui/standard/FailureBanner";
import { captureTaskPageReturn } from "@/components/ui/standard/TaskPage";
import { lateWords } from "@/components/ui/standard/dates";
import { usePmLoad } from "../parts";
import { PmCard, usePmText } from "../standardPm";
import { RentReceiptTask, type RentReceiptResult } from "../RentReceiptTask";
import { LeasePagesApiContext } from "./leasePagesApi";
import { dueRefundState } from "../money/refundReviews";
import { rentLeaseHref } from "./links";

// A cancelled lease keeps its schedule in view: its paid dues wait for refund review (20261208670000).
const REGISTERED = ["approved", "active", "ended", "terminated", "cancelled"];
/** A short period for its column, so it fits on one line: the year is written once when both days share it. */
// A due day as day, month and year («1 ديسمبر 2026»). The period beside it then says no year of its own (P13.S2).
const dueDay = (value: unknown, language: "ar" | "en") => {
  const text = String(value ?? "").slice(0, 10),
    date = new Date(text + "T00:00:00Z");
  return Number.isNaN(date.getTime())
    ? text || "—"
    : new Intl.DateTimeFormat(
        language === "ar" ? "ar-SA-u-ca-gregory-nu-latn" : "en-GB",
        { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" },
      ).format(date);
};

// A due's period without a year: the due day in the next column carries it (P13.S2), and a shared month is said once
// («1–30 ديسمبر», «31 ديسمبر – 29 يناير»), so the row stays one line at TEST's width (P13.S5.1). A period over a year
// long keeps both years, which the due day alone could not tell.
const shortPeriod = (from: unknown, to: unknown, language: "ar" | "en") => {
  const day = (value: unknown) => {
    const text = String(value ?? "").slice(0, 10),
      date = new Date(text + "T00:00:00Z");
    return Number.isNaN(date.getTime()) ? null : date;
  };
  if (!from) return "—";
  const start = day(from),
    end = day(to),
    locale = language === "ar" ? "ar-SA-u-ca-gregory-nu-latn" : "en-GB",
    long = !!start && !!end && end.getTime() - start.getTime() > 366 * 86400000,
    format = new Intl.DateTimeFormat(locale, {
      day: "numeric",
      month: "short",
      ...(long ? { year: "numeric" } : {}),
      timeZone: "UTC",
    });
  if (!start) return String(from).slice(0, 10) || "—";
  if (!end) return format.format(start);
  // A range across a year end would bring both years back; without them it is two day-and-month dates.
  if (
    !long &&
    (start.getUTCFullYear() !== end.getUTCFullYear() ||
      start.getUTCMonth() !== end.getUTCMonth())
  )
    return `${format.format(start)} – ${format.format(end)}`;
  // formatRange is in every supported browser; this project's TypeScript library predates it.
  return (
    format as Intl.DateTimeFormat & {
      formatRange: (start: Date, end: Date) => string;
    }
  ).formatRange(start, end);
};

const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / 86400000);

/** A due's state in words, with the days late when it is overdue (the list's late edge reads the same fact). */
export function dueState(
  due: Row,
  today: string,
): {
  label: [string, string];
  tone: "success" | "danger" | "sand" | "quiet";
  late?: number;
} {
  if (due.cancelled) return { label: ["ملغى", "Cancelled"], tone: "quiet" };
  // UI-CD-4: a paid due of a cancelled lease waits for the office's refund decision, before its paid state.
  if (dueRefundState(due) === "waiting")
    return {
      label: ["بانتظار مراجعة الاسترداد", "Waiting for refund review"],
      tone: "sand",
    };
  const left = Number(due.left),
    amount = Number(due.amount);
  if (left <= 0) return { label: ["مسدد", "Paid"], tone: "success" };
  const late =
    today && String(due.due_on) < today
      ? daysBetween(String(due.due_on), today)
      : 0;
  if (late > 0)
    return {
      label:
        left < amount ? ["مسدد جزئياً", "Part paid"] : ["غير مسدد", "Unpaid"],
      tone: "danger",
      late,
    };
  if (left < amount)
    return { label: ["مسدد جزئياً", "Part paid"], tone: "sand" };
  return { label: ["قادم", "Upcoming"], tone: "quiet" };
}

/**
 * The schedule's read and the payment task's state, shared by the lease page: its key-figure boxes (P13.S3) and its
 * header's «تسجيل دفعة» read the same figures and open the same RentReceiptTask as the schedule card. `enabled` is the
 * schedule permission (pm.leases.schedule_view with pm.rent.view); without it nothing is read, as before.
 */
export function useLeaseSchedule(row: Row, enabled: boolean) {
  const { t } = usePmText(),
    pages = useContext(LeasePagesApiContext),
    lease = String(row.id),
    registered = REGISTERED.includes(String(row.status)),
    read = usePmLoad(
      () =>
        enabled && registered ? pages.schedule(lease) : Promise.resolve(null),
      [lease, registered, enabled],
    ),
    [recording, setRecording] = useState(false),
    [notice, setNotice] = useState("");
  const data = read.data,
    today = String(data?.today ?? ""),
    inRegister = ((data?.leases ?? []) as Row[]).find((l) => l.id === lease),
    balance = (inRegister?.balance ?? {}) as Row,
    dues = ((data?.dues ?? []) as Row[]).map((due) => ({
      ...due,
      id: String(due.id),
    })),
    receipts = ((data?.receipts ?? []) as Row[]).map((r) => ({
      ...r,
      id: String(r.id),
    })),
    can = (data?.can ?? {}) as Record<string, boolean>,
    off = /rent_off/.test(read.error) || /المحاسب|accountant/.test(read.error),
    oldestLate = Math.max(
      0,
      ...dues.map((due) => dueState(due, today).late ?? 0),
    );
  const recordWaits =
    String(row.status) === "cancelled"
      ? t("العقد ملغى.", "The lease is cancelled.")
      : !data
        ? t("ينتظر قراءة الجدول.", "Waits for the schedule to load.")
        : !can.record
          ? t(
              "يحتاج صلاحية تسجيل المقبوضات.",
              "Needs the permission to record payments.",
            )
          : !inRegister
            ? t(
                "العقد ليس في سجل الإيجارات بعد.",
                "The lease is not in the rent register yet.",
              )
            : undefined;
  const record = () => {
    if (recordWaits) return;
    captureTaskPageReturn();
    setNotice("");
    setRecording(true);
  };
  const saved = (result: RentReceiptResult) => {
    setRecording(false);
    setNotice(
      result.kind === "duplicate"
        ? t(
            "المقبوض موجود مسبقاً؛ لم يُضف مقبوض جديد.",
            "This receipt is already on file; no new receipt was added.",
          )
        : t(
            "سُجل المقبوض، وينتظر تحقق المحاسب.",
            "The payment is recorded and waits for the accountant to verify it.",
          ),
    );
    void read.reload();
  };
  return {
    lease,
    registered,
    enabled,
    read,
    data,
    today,
    balance,
    dues,
    receipts,
    can,
    off,
    oldestLate,
    recordWaits,
    record,
    recording,
    setRecording,
    notice,
    saved,
  };
}
export type LeaseSchedule = ReturnType<typeof useLeaseSchedule>;

/**
 * The lease page's four key-figure boxes (P13.S3): the schedule's own figures, moved out of the schedule card. Only the
 * figures it already read (P13.S3.5): while it loads or failed they show «—», never a false zero; the amount waiting for
 * the accountant is the paid box's hint, the oldest late due's days the late box's hint.
 */
export function leaseKeyFigures(
  schedule: LeaseSchedule,
  row: Row,
  t: (ar: string, en: string) => string,
  language: "ar" | "en",
): KeyFigureItem[] {
  const { data, balance, oldestLate } = schedule,
    current = (row.current ?? {}) as Row,
    amount = (value: unknown) =>
      data ? amountOnly(Number(value ?? 0)) : undefined;
  const overdue = Number(balance.overdue ?? 0),
    pending = Number(balance.pending_receipts ?? 0);
  return [
    {
      key: "rent",
      label: t("الإيجار السنوي (ر.س)", "Yearly rent (SAR)"),
      value:
        current.annual_rent != null
          ? amountOnly(Number(current.annual_rent))
          : undefined,
    },
    {
      key: "paid",
      label: t("المدفوع (ر.س)", "Paid (SAR)"),
      value: amount(data?.paid),
      hint:
        data && pending > 0 ? (
          <>
            {t("بانتظار المحاسب: ", "To verify: ")}
            <Num>{amountOnly(pending)}</Num>
          </>
        ) : undefined,
    },
    {
      key: "due",
      label: t("مستحق حتى اليوم (ر.س)", "Due to date (SAR)"),
      value: amount(balance.due_now),
    },
    {
      key: "late",
      label: t("متأخر (ر.س)", "Overdue (SAR)"),
      value: amount(balance.overdue),
      tone: overdue > 0 ? "danger" : "default",
      hint:
        data && oldestLate > 0 && overdue > 0
          ? lateWords(oldestLate * 86400000, language)
          : undefined,
    },
  ];
}

/**
 * The schedule card. `headerMain`: the page's header already holds «تسجيل دفعة» as its main button (a running lease),
 * so the card does not repeat it (P13.S2.2); otherwise the card's head keeps it as a secondary button, greyed with its
 * reason, as before.
 */
export function LeaseRentSchedule({
  schedule,
  headerMain = false,
}: {
  schedule: LeaseSchedule;
  headerMain?: boolean;
}) {
  const back = useReturnHref(),
    navigate = useNavigate(),
    from = useFromState(),
    { t, isAr, language } = usePmText(),
    {
      lease,
      registered,
      read,
      data,
      today,
      dues,
      receipts,
      off,
      recordWaits,
      record,
      recording,
      setRecording,
      notice,
      saved,
    } = schedule,
    [receiptLimit, setReceiptLimit] = useState(20);
  // P13.S4.5: nothing to show yet is one quiet line, not a card.
  if (!registered)
    return (
      <EmptyLine
        message={t(
          "جدول الدفعات: يظهر بعد اعتماد العقد.",
          "Rent schedule: it appears once the lease is approved.",
        )}
      />
    );
  // The wrapper keeps a wide table inside the card (P10.3, F7); in the record's main column every period shows (P13.S5.1).
  return (
    <div className="pm-lease__schedule">
      <PmCard
        title={t("جدول الدفعات", "Rent schedule")}
        actions={
          data && !headerMain ? (
            <Button
              tone="secondary"
              disabledReason={recordWaits}
              onClick={record}
            >
              {t("تسجيل دفعة", "Record payment")}
            </Button>
          ) : undefined
        }
      >
        {notice && (
          <p role="status" className="pm-standard__note">
            {notice}
          </p>
        )}
        {read.error && data && (
          <RevealedFailureBanner
            placement="in-place"
            message={
              read.error + t(" آخر قراءة ظاهرة.", " The last read is shown.")
            }
            attempt={1}
            onRetry={read.retry}
          />
        )}
        {off && !data ? (
          <p className="pm-standard__note">
            {t(
              "الإيجارات غير مفعلة لهذه المساحة، فلا يظهر جدول.",
              "Rent is not switched on for this workspace, so there is no schedule.",
            )}
          </p>
        ) : (
          <ScreenState
            status={data ? "ready" : read.error ? "failed" : "loading"}
            loading={{ variant: "list" }}
            failed={{ message: read.error, onRetry: read.retry }}
          >
            <DataList<Row & { id: string }>
              rows={dues}
              limit={Math.max(dues.length, 1)}
              quietRow={(due) => !!due.cancelled || Number(due.left) <= 0}
              empty={{
                text: t(
                  "لا يوجد جدول بعد. يُنشأ عند اعتماد العقد إذا كان الإيجار مفعّلاً؛ لعقد اعتُمد قبل ذلك أنشئه من قسم الإيجار.",
                  "No schedule yet. It is made when the lease is approved, if rent is switched on; for a lease approved before that, make it from Rent.",
                ),
              }}
              rowActionsLabel={t("إجراءات", "Actions")}
              // UI-P13-2: while recording waits, the card head's «تسجيل دفعة» carries its one reason (P13.S7.2); the rows do not
              // repeat it, so each period stays one line (P13.S5.1).
              rowActions={(due) =>
                !recordWaits && !due.cancelled && Number(due.left) > 0
                  ? [
                      {
                        key: "record",
                        label: t("تسجيل دفعة", "Record payment"),
                        opensDialog: true,
                        disabledReason: recordWaits,
                        onClick: record,
                      },
                    ]
                  : []
              }
              columns={[
                // Owner decision 8 Dec ("Full width below"): the schedule runs across the full width under the two
                // columns, so each period is one line (P13.S5.1). The due day and kind share the first cell, the period
                // its own, and Paid is Amount less Left (RV-QC-02): every fact stays, on one line at TEST's width.
                {
                  key: "period_from",
                  label: t("النوع والفترة", "Kind and period"),
                  kind: "text",
                  primary: true,
                  phone: "title",
                  value: (due) => due.period_from,
                  render: (due) => (
                    <span className="pm-lease__one-line">
                      {word(DUE_KIND, String(due.kind), isAr) +
                        (due.period_from
                          ? " · " +
                            shortPeriod(
                              due.period_from,
                              due.period_to,
                              language,
                            )
                          : "")}
                    </span>
                  ),
                },
                {
                  key: "due_on",
                  label: t("الاستحقاق", "Due"),
                  kind: "date",
                  phone: "fact",
                  render: (due) => (
                    <span className="pm-lease__one-line">
                      <Num>{dueDay(due.due_on, language)}</Num>
                    </span>
                  ),
                },
                {
                  key: "amount",
                  label: t("المبلغ (ر.س)", "Amount (SAR)"),
                  kind: "number",
                  phone: "number",
                  // In the app's room at 1366 (about 972 px) the schedule has no space for a column of its own for what is
                  // left: a part-paid due says it beside its amount, on the same line. A paid due says «مسدد» and an unpaid
                  // or upcoming one has all of it left, so nothing is dropped (P13.S8, P13.S5.1).
                  render: (due) => {
                    const amount = Number(due.amount),
                      left = Number(due.left),
                      part = !due.cancelled && left > 0 && left < amount;
                    return (
                      <span className="pm-lease__one-line">
                        <Num>
                          {Number.isFinite(amount) ? amountOnly(amount) : "—"}
                        </Num>
                        {part && (
                          <span className="pm-lease__left">
                            {" · " + t("المتبقي ", "Left ")}
                            <Num>{amountOnly(left)}</Num>
                          </span>
                        )}
                      </span>
                    );
                  },
                },
                {
                  key: "state",
                  label: t("الحالة", "Status"),
                  kind: "status",
                  phone: "chip",
                  value: (due) => {
                    const s = dueState(due, today);
                    return {
                      label: t(...s.label),
                      tone: s.tone,
                      late: s.late ? s.late * 86400000 : undefined,
                    };
                  },
                },
              ]}
            />
            <h3 className="pm-lease__subhead">
              {t("الدفعات المسجلة", "Recorded payments")}
            </h3>
            <DataList<Row & { id: string }>
              rows={receipts}
              limit={receiptLimit}
              onLimitChange={setReceiptLimit}
              getHref={(r) => back(rentLeaseHref(lease, r.id))}
              empty={{
                text: t("لم تُسجل دفعات بعد.", "No payments recorded yet."),
              }}
              columns={[
                {
                  key: "received_on",
                  label: t("الاستلام", "Received"),
                  kind: "date",
                  primary: true,
                  phone: "title",
                },
                {
                  key: "amount",
                  label: t("المبلغ (ر.س)", "Amount (SAR)"),
                  kind: "number",
                  phone: "number",
                },
                {
                  key: "method",
                  label: t("الطريقة", "Method"),
                  kind: "text",
                  phone: "fact",
                  render: (r) => word(METHODS, String(r.method), isAr),
                },
                {
                  key: "status",
                  label: t("التحقق", "Verification"),
                  kind: "status",
                  phone: "chip",
                  value: (r) => ({
                    label: word(RECEIPT_STATUS, String(r.status), isAr),
                    tone:
                      r.status === "verified"
                        ? "success"
                        : r.status === "pending"
                          ? "sand"
                          : "quiet",
                  }),
                },
              ]}
            />
            {/* Owner rule 8: a real (quiet) button, returning here on Close as the link did. */}
            <div className="pm-lease__open-rent">
              <Button
                tone="quiet"
                onClick={() => navigate(rentLeaseHref(lease), { state: from })}
              >
                {t("فتح العقد في الإيجارات", "Open the lease in Rent")}
              </Button>
            </div>
          </ScreenState>
        )}
        {recording && data && (
          <RentReceiptTask
            lease={lease}
            draftId="lease-page"
            data={data}
            current={(value) => read.setData({ ...data, ...value })}
            retire={() => {
              setRecording(false);
              void read.reload();
            }}
            onClose={() => setRecording(false)}
            onSaved={saved}
          />
        )}
      </PmCard>
    </div>
  );
}
