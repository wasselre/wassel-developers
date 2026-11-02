import { companyProfileNow } from "@/lib/companyProfile/client";
import { fillCompanyInDocument } from "@/lib/companyProfile/format";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { AppRecord } from "@/types";
import { useAppStore } from "@/stores/appStore";
import {
  canEditRecord,
  getFieldPermission,
  hasPermission,
} from "@/lib/permissions";
import { modelByName, fieldByCandidates } from "@/lib/projects/projectView";
import {
  activeOffer,
  commercialStatus,
  linkedId,
  isOpenForSale,
} from "@/lib/inventory/commercial";
import {
  inventoryAction,
  refreshInventory,
  useInventoryState,
} from "@/lib/inventory/client";
import {
  openInventoryPdf,
  preserveInventoryPdf,
} from "@/lib/inventory/documents";
import {
  listTemplatesForModel,
  type DocumentTemplateBinding,
} from "@/lib/documents/templateRegistry";
import { RECORD_DOC_STARTERS } from "@/lib/documents/recordDocTemplates";
import { useApplyViewScope } from "@/hooks/usePermission";
import RecordFilesPanel from "@/pages/Records/components/RecordFilesPanel";
import ReservationTool from "@/components/ReservationTool";
import ReservationGates from "./ReservationGates";
import { useHas } from "@/lib/access/useAccess";
import { dealError } from "@/lib/deals/errors";

export default function CommercialPanel({
  unit,
  isAr,
}: {
  unit: AppRecord;
  isAr: boolean;
}) {
  const store = useAppStore();
  const inventory = useInventoryState();
  const navigate = useNavigate();
  const [form, setForm] = useState<"offer" | "reservation" | null>(null);
  const [draftId, setDraftId] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Actions that need their reason or evidence first (docs/sales/lead-to-keys.md): cancelling,
  // approving a discount (a reason) and recording the sale (the deed or sale contract number).
  const [ask, setAsk] = useState<{ action: string; id: string; field: "reason" | "deed_number" } | null>(null);
  const [askValue, setAskValue] = useState("");
  const [templates, setTemplates] = useState<DocumentTemplateBinding[]>([]);
  const [values, setValues] = useState<Record<string, string>>({});
  const [reservationTool, setReservationTool] = useState(false);
  const om = modelByName(store.models, "offer_prices");
  const rm = modelByName(store.models, "reservations");
  const um = modelByName(store.models, "units");
  const cm = modelByName(store.models, "clients");
  const scopedOffers = useApplyViewScope(
    om,
    om ? (store.records[om.id] ?? []) : [],
  );
  const scopedReservations = useApplyViewScope(
    rm,
    rm ? (store.records[rm.id] ?? []) : [],
  );
  const clients = useApplyViewScope(cm, cm ? (store.records[cm.id] ?? []) : []);
  const offers = scopedOffers.filter(
    (r) => linkedId(r.data.unit_id) === unit.id,
  );
  const reservations = scopedReservations.filter(
    (r) => linkedId(r.data.unit_id) === unit.id,
  );
  const status = commercialStatus(unit);
  const txt = (ar: string, en: string) => (isAr ? ar : en);
  const can = (m: typeof om, action: "create" | "edit") =>
    !!store.currentUserId &&
    !!m &&
    hasPermission(
      store.currentUserId,
      store.users,
      store.profiles,
      m.id,
      action,
      store.previewProfileId,
    );
  const sf = fieldByCandidates(um, ["unit_status"]);
  const canUnit =
    !!store.currentUserId &&
    !!um &&
    !!sf &&
    canEditRecord(
      store.currentUserId,
      store.users,
      store.profiles,
      store.roles,
      um,
      unit,
      store.previewProfileId,
    ) &&
    getFieldPermission(
      store.currentUserId,
      store.users,
      store.profiles,
      um.id,
      sf,
      store.previewProfileId,
    ) === "editable";
  const open = isOpenForSale(unit);
  // Level Zero phase 4: confirming, discounts and refunds need reservations.confirm.
  const holdsConfirm = useHas("sales", "reservations.confirm");
  const visibleTransactions = new Set(
    [...offers, ...reservations].map((r) => r.id),
  );
  const docs = inventory.documents.filter(
    (d) => d.unit_id === unit.id && visibleTransactions.has(d.transaction_id),
  );
  const clientName = (id: unknown) =>
    clients.find((r) => r.id === linkedId(id))?.data.client_name ?? "—";
  const localInputDate = (value: unknown) => {
    const date = new Date(String(value));
    return Number.isNaN(date.getTime())
      ? ""
      : new Date(date.getTime() - date.getTimezoneOffset() * 60000)
          .toISOString()
          .slice(0, 16);
  };
  const label = (value: unknown) => {
    const labels: Record<string, [string, string]> = {
      available: ["متاحة", "Available"],
      under_offer: ["تحت العرض", "Under Offer"],
      requested_reservation: ["طلب حجز", "Requested reservation"],
      reserved: ["حجز مؤكد", "Confirmed reservation"],
      sold: ["مباعة", "Sold"],
      blocked: ["موقوفة", "Blocked"],
      draft: ["مسودة", "Draft"],
      sent: ["مرسل", "Sent"],
      pending_approval: ["بانتظار الاعتماد", "Pending approval"],
      accepted: ["مقبول", "Accepted"],
      signed: ["موقّع", "Signed"],
      rejected: ["مرفوض", "Rejected"],
      expired: ["منتهي", "Expired"],
      confirmed: ["مؤكد", "Confirmed"],
      cancelled: ["ملغى", "Cancelled"],
      pending: ["قيد الانتظار", "Pending"],
      paid: ["مدفوع", "Paid"],
      cheque_received: ["استلام شيك", "Cheque received"],
      draft_offer: ["حفظ مسودة عرض", "Save offer draft"],
      draft_reservation: ["حفظ مسودة حجز", "Save reservation draft"],
      generate_reservation_document: ["إنشاء مستند طلب الحجز", "Generate reservation document"],
      issue_offer: ["إصدار العرض", "Issue offer"],
      approve_offer: ["اعتماد العرض", "Approve offer"],
      accept_offer: ["قبول العرض", "Accept offer"],
      reject_offer: ["رفض العرض", "Reject offer"],
      confirm_reservation: ["تأكيد الحجز", "Confirm reservation"],
      cancel_reservation: ["إلغاء الحجز", "Cancel reservation"],
      mark_reservation_sent: ["إرسال نموذج الحجز", "Reservation form sent"],
      attach_reservation_file: ["إرفاق مستند الحجز", "Reservation document attached"],
      set_payment_method: ["تحديد طريقة الدفع", "Payment method set"],
      request_refund: ["طلب استرداد", "Refund requested"],
      approve_refund: ["اعتماد الاسترداد", "Refund approved"],
      mark_refund_paid: ["دفع الاسترداد", "Refund paid"],
      cash: ["نقداً", "Cash"],
      financing: ["تمويل", "Financing"],
      sell: ["تسجيل البيع", "Record sale"],
      block: ["إيقاف الوحدة", "Block unit"],
      unblock: ["إتاحة الوحدة", "Unblock unit"],
    };
    const l = labels[String(value)];
    return l ? txt(...l) : String(value ?? "—");
  };
  useEffect(() => {
    if (!inventory.ready && !inventory.loading) void refreshInventory();
  }, [unit.id]);
  useEffect(() => {
    const model = form === "offer" ? om : rm;
    setTemplates([]);
    if (form && model)
      void listTemplatesForModel(model.id)
        .then(setTemplates)
        .catch((e) => setError(String(e)));
  }, [form, om?.id, rm?.id]);
  const begin = (kind: "offer" | "reservation", draft?: AppRecord) => {
    setDraftId(draft?.id);
    setError(null);
    setForm(kind);
    const tomorrow = localInputDate(
      new Date(Date.now() + 7 * 86400000).toISOString(),
    );
    setValues(
      draft
        ? Object.fromEntries(
            Object.entries(draft.data).map(([k, v]) => [
              k,
              v == null ? "" : String(v),
            ]),
          )
        : {
            client_id: "",
            sales_rep: store.currentUserId ?? "",
            offer_amount: String(unit.data.total_price ?? ""),
            agreed_price: String(unit.data.total_price ?? ""),
            reservation_amount: "0",
            payment_status: "pending",
            valid_until: tomorrow,
            expires_at: tomorrow,
            terms: "",
            notes: "",
            offer_id: "",
            template_id: "",
            offer_date: localInputDate(new Date().toISOString()).slice(0, 10),
            reservation_date: localInputDate(new Date().toISOString()).slice(
              0,
              10,
            ),
          },
    );
    if (draft)
      setValues((v) => ({
        ...v,
        expected_version: String(draft.version),
        template_id: String(draft.data.document_template_id ?? ""),
        valid_until: localInputDate(draft.data.valid_until),
        expires_at: localInputDate(draft.data.expires_at),
        offer_date: String(draft.data.offer_date ?? "").slice(0, 10),
        reservation_date: String(draft.data.reservation_date ?? "").slice(
          0,
          10,
        ),
      }));
  };
  const run = async (
    action: string,
    id?: string,
    payload: Record<string, unknown> = {},
  ) => {
    setBusy(true);
    setError(null);
    try {
      const kind = ["issue_offer", "approve_offer"].includes(action)
        ? "offer_prices"
        : action === "confirm_reservation"
          ? "reservations"
          : null;
      const starter = kind ? RECORD_DOC_STARTERS.find((s) => s.modelName === kind)?.build(isAr) : undefined;
      const transactionId = await inventoryAction(action, unit.id, id, {
        ...payload,
        language: isAr ? "ar" : "en",
        template_id: form ? values.template_id || undefined : undefined,
        template_json: starter ? fillCompanyInDocument(starter, await companyProfileNow(), isAr ? "ar" : "en") : undefined,
      });
      // Transactions survive a PDF failure; the frozen document remains visible for retry.
      for (const doc of useInventoryState
        .getState()
        .documents.filter(
          (d) => d.transaction_id === transactionId && !d.file_id,
        ))
        await preserveInventoryPdf(doc);
      setForm(null);
      return true;
    } catch (e) {
      setError(dealError(e, isAr));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const input = (name: string, label: string, type = "text") => (
    <label className="block text-xs text-charcoal/70">
      {label}
      <input
        name={name}
        required={!["notes", "terms"].includes(name)}
        className="form-input w-full mt-1"
        aria-label={label}
        type={type}
        min={type === "number" ? 0 : undefined}
        step={type === "number" ? "0.01" : undefined}
        value={values[name] ?? ""}
        onChange={(e) => setValues((v) => ({ ...v, [name]: e.target.value }))}
      />
    </label>
  );
  const askBtn = (label: string, action: string, id: string, field: "reason" | "deed_number") => (
    <button
      type="button"
      disabled={busy || !inventory.ready}
      onClick={() => { setAsk({ action, id, field }); setAskValue(""); }}
      className="rounded-lg border border-sand px-2 py-1 text-xs text-copper disabled:opacity-40"
    >
      {label}
    </button>
  );
  const askForm = (id: string) =>
    ask && ask.id === id && (
      <form
        className="mt-2 flex flex-wrap items-end gap-2 text-xs"
        onSubmit={(e) => {
          e.preventDefault();
          const value = askValue.trim();
          // Closed only when it worked: a refusal stays beside what it refused.
          void run(ask.action, id, { [ask.field]: value, ...(ask.field === "reason" ? { notes: value } : {}) }).then((ok) => { if (ok) setAsk(null); });
        }}
      >
        <label className="grid flex-1 gap-1">
          {ask.field === "deed_number"
            ? txt("رقم الصك أو عقد البيع (يُسجَّل الإفراغ والبيع معاً)", "Deed or sale contract number (records the transfer and the sale together)")
            : ask.action === "approve_offer"
              ? txt("سبب اعتماد الخصم", "Why the discount is approved")
              : txt("سبب إلغاء الحجز", "Why the reservation is cancelled")}
          <input
            className="form-input w-full"
            dir={ask.field === "deed_number" ? "ltr" : undefined}
            value={askValue}
            onChange={(e) => setAskValue(e.target.value)}
            maxLength={ask.field === "deed_number" ? 60 : 500}
            required
            autoFocus
          />
        </label>
        <button type="submit" disabled={busy || !askValue.trim()} className="rounded-lg bg-copper px-2 py-1 text-white disabled:opacity-40">
          {txt("تأكيد", "Confirm")}
        </button>
        <button type="button" className="rounded-lg border border-sand px-2 py-1 text-copper" onClick={() => setAsk(null)}>
          {txt("تراجع", "Back")}
        </button>
      </form>
    );
  const btn = (
    label: string,
    action: string,
    id?: string,
    payload?: Record<string, unknown>,
  ) => (
    <button
      type="button"
      disabled={busy || !inventory.ready}
      onClick={() => void run(action, id, payload)}
      className="rounded-lg border border-sand px-2 py-1 text-xs text-copper disabled:opacity-40"
    >
      {label}
    </button>
  );
  return (
    <section
      className="space-y-4 border-t border-sand pt-4"
      aria-label={txt("الإجراءات التجارية", "Commercial actions")}
    >
      <h3 className="font-bold text-copper">
        {txt("الحجوزات", "Reservations")}
      </h3>
      {!!unit.data.unit_stage && <p className="text-xs text-charcoal/75">
        {txt("مرحلة الوحدة: ", "Unit stage: ")}
        {unit.data.unit_stage === "حجز" ? txt("حجز مؤكد", "Confirmed reservation") : unit.data.unit_stage === "طلب حجز" ? txt("طلب حجز", "Requested reservation") : String(unit.data.unit_stage)}
      </p>}
      {!inventory.ready && (
        <p className="text-xs text-amber-800">
          {txt(
            "الإجراءات غير متاحة حتى تجهيز قاعدة بيانات المخزون.",
            "Commercial actions are unavailable until the inventory backend is ready.",
          )}
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-red-700 whitespace-pre-wrap">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {open && can(rm, "create") && (
          <button
            disabled={!inventory.ready || busy}
            onClick={() => setReservationTool(true)}
            className="rounded-lg border border-sand bg-white px-3 py-2 text-copper hover:bg-cream disabled:opacity-40 text-xs"
          >
            {txt("إنشاء حجز", "Create Reservation")}
          </button>
        )}
      </div>
      {form && (
        <form
          className="rounded-xl border border-sand bg-cream p-3 space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            const payload = {
              ...values,
              ...Object.fromEntries(new FormData(e.currentTarget)),
            } as Record<string, string>;
            for (const key of ["valid_until", "expires_at"])
              if (payload[key])
                payload[key] = new Date(payload[key]).toISOString();
            void run(
              form === "offer" ? "draft_offer" : "draft_reservation",
              draftId,
              payload,
            );
          }}
        >
          <h4 className="font-bold text-sm">
            {form === "offer"
              ? txt("مسودة عرض سعر", "Price offer draft")
              : txt("مسودة حجز", "Reservation draft")}
          </h4>
          <label className="block text-xs">
            {txt("العميل", "Client")}
            <select
              name="client_id"
              required
              aria-label={txt("العميل", "Client")}
              className="form-input w-full mt-1"
              value={values.client_id}
              onChange={(e) =>
                setValues((v) => ({ ...v, client_id: e.target.value }))
              }
            >
              <option value="">{txt("اختر العميل", "Choose client")}</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {String(c.data.client_name ?? c.data.name ?? c.id)}
                </option>
              ))}
            </select>
          </label>
          {input(
            form === "offer" ? "offer_amount" : "agreed_price",
            form === "offer"
              ? txt("السعر المعروض (ر.س)", "Offered price (SAR)")
              : txt("سعر البيع المتفق عليه (ر.س)", "Agreed sale price (SAR)"),
            "number",
          )}
          <p className="text-xs text-charcoal/50">
            {txt("سعر القائمة", "List price")}:{" "}
            {String(unit.data.total_price ?? "—")} SAR ·{" "}
            {txt("حد الخصم دون اعتماد", "Discount approval threshold")}:{" "}
            {inventory.discountLimit}%
          </p>
          {form === "reservation" &&
            Number(values.agreed_price) > 0 &&
            Number(values.agreed_price) < Number(unit.data.total_price) && (
              <p className="text-xs text-amber-800">
                {txt(
                  "سعر أقل من سعر القائمة: اكتب سببه في الملاحظات، ويُحفظ مع من اعتمده ومتى.",
                  "A price below the list price: write its reason in Notes; it is kept with who approved it and when.",
                )}
              </p>
            )}
          {form === "reservation" && (
            <>
              {input(
                "reservation_amount",
                txt("مبلغ الحجز (ر.س)", "Reservation amount (SAR)"),
                "number",
              )}
              <label className="block text-xs">
                {txt("حالة الدفع", "Payment status")}
                <select
                  name="payment_status"
                  aria-label={txt("حالة الدفع", "Payment status")}
                  className="form-input w-full"
                  value={values.payment_status}
                  onChange={(e) =>
                    setValues((v) => ({ ...v, payment_status: e.target.value }))
                  }
                >
                  {[
                    ["pending", txt("قيد الانتظار", "Pending")],
                    ["paid", txt("مدفوع", "Paid")],
                    ["cheque_received", txt("استلام شيك", "Cheque received")],
                  ].map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs">
                {txt("العرض المرتبط", "Linked offer")}
                <select
                  name="offer_id"
                  aria-label={txt("العرض المرتبط", "Linked offer")}
                  className="form-input w-full"
                  value={values.offer_id}
                  onChange={(e) =>
                    setValues((v) => ({ ...v, offer_id: e.target.value }))
                  }
                >
                  <option value="">—</option>
                  {offers
                    .filter(
                      (o) =>
                        activeOffer(o) &&
                        linkedId(o.data.client_id) === values.client_id,
                    )
                    .map((o) => (
                      <option key={o.id} value={o.id}>
                        {String(o.data.offer_amount)} SAR
                      </option>
                    ))}
                </select>
              </label>
            </>
          )}
          {input(
            form === "offer" ? "offer_date" : "reservation_date",
            form === "offer"
              ? txt("تاريخ العرض", "Offer date")
              : txt("تاريخ بدء الحجز", "Reservation start date"),
            "date",
          )}
          {input(
            form === "offer" ? "valid_until" : "expires_at",
            txt("صالح حتى", "Valid until"),
            "datetime-local",
          )}
          <label className="block text-xs">
            {txt("ممثل المبيعات", "Sales representative")}
            <select
              name="sales_rep"
              required
              aria-label={txt("ممثل المبيعات", "Sales representative")}
              className="form-input w-full"
              value={values.sales_rep}
              onChange={(e) =>
                setValues((v) => ({ ...v, sales_rep: e.target.value }))
              }
            >
              {store.users
                .filter((u) => u.is_active)
                .map((u) => (
                  <option key={u.id} value={u.id}>
                    {isAr ? u.name_ar : u.name_en}
                  </option>
                ))}
            </select>
          </label>
          {input("terms", txt("الشروط", "Terms"))}
          {input("notes", txt("ملاحظات", "Notes"))}
          {templates.length > 0 && (
            <label className="block text-xs">
              {txt("قالب المستند", "Document template")}
              <select
                name="template_id"
                className="form-input w-full"
                value={values.template_id}
                onChange={(e) =>
                  setValues((v) => ({ ...v, template_id: e.target.value }))
                }
              >
                <option value="">
                  {txt("القالب الافتراضي", "Default template")}
                </option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {isAr ? t.label_ar : t.label_en}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="flex gap-2">
            <button
              disabled={busy}
              className="rounded-lg bg-copper text-white px-3 py-2 font-bold hover:bg-chocolate disabled:opacity-40 text-xs"
              type="submit"
            >
              {txt("حفظ المسودة", "Save Draft")}
            </button>
            <button
              type="button"
              onClick={() => setForm(null)}
              className="rounded-lg border border-sand bg-white px-3 py-2 text-copper hover:bg-cream disabled:opacity-40 text-xs"
            >
              {txt("إغلاق", "Close")}
            </button>
          </div>
        </form>
      )}
      <div className="space-y-2">
        {offers.map((o) => (
          <article
            key={o.id}
            className="border border-sand rounded-lg p-3 space-y-2 text-xs"
          >
            <div className="flex justify-between">
              <strong>
                {txt("عرض سعر", "Price Offer")} · {String(o.data.offer_amount)}{" "}
                SAR
              </strong>
              <span>{label(o.data.offer_status)}</span>
            </div>
            <div>
              {String(clientName(o.data.client_id))} ·{" "}
              {String(o.data.valid_until)}
            </div>
            {can(om, "edit") && (
              <div className="flex flex-wrap gap-1">
                {o.data.offer_status === "draft" && (
                  <>
                    <button
                      onClick={() => begin("offer", o)}
                      className="text-copper"
                    >
                      {txt("تعديل المسودة", "Edit draft")}
                    </button>
                    {btn(
                      txt("إصدار العرض", "Issue Offer"),
                      "issue_offer",
                      o.id,
                    )}
                  </>
                )}
                {o.data.offer_status === "pending_approval" &&
                  holdsConfirm &&
                  askBtn(
                    txt("اعتماد وإصدار", "Approve & Issue"),
                    "approve_offer",
                    o.id,
                    "reason",
                  )}
                {o.data.offer_status === "sent" &&
                  btn(
                    txt("تسجيل القبول", "Record acceptance"),
                    "accept_offer",
                    o.id,
                  )}
                {["draft", "sent", "accepted", "pending_approval"].includes(
                  String(o.data.offer_status),
                ) &&
                  btn(txt("رفض العرض", "Reject Offer"), "reject_offer", o.id)}
              </div>
            )}
            {askForm(o.id)}
            <button
              className="text-copper"
              onClick={() =>
                navigate(`/model/clients/${linkedId(o.data.client_id)}`)
              }
            >
              {txt("فتح العميل والمتابعة", "Open client & follow-ups")}
            </button>
          </article>
        ))}
      </div>
      <div className="space-y-2">
        {reservations.map((r) => (
          <article
            key={r.id}
            className="border border-sand rounded-lg p-3 space-y-2 text-xs"
          >
            <div className="flex justify-between">
              <strong>
                {txt("حجز", "Reservation")} ·{" "}
                {String(r.data.agreed_price ?? "—")} SAR
              </strong>
              <span>{label(r.data.reservation_status)}</span>
            </div>
            <button
              type="button"
              className="text-copper underline"
              onClick={() => navigate(`/sales-workspace/deals?deal=${r.id}`)}
            >
              {txt("فتح الصفقة", "Open the deal")}
            </button>
            <div>
              {String(clientName(r.data.client_id))} · {txt("انتهاء", "Expiry")}
              : {String(r.data.expires_at ?? "—")}
            </div>
            <div>
              {txt("المبلغ وحالة الدفع", "Amount & payment")}:{" "}
              {String(r.data.reservation_amount)} SAR ·{" "}
              {label(r.data.payment_status)}
            </div>
            {can(rm, "edit") && (
              <div className="flex flex-wrap gap-1">
                {r.data.reservation_status === "draft" && (
                  <>
                    {!docs.some(d => d.transaction_id === r.id) && (
                    <button
                      className="text-copper"
                      onClick={() => begin("reservation", r)}
                    >
                      {txt("تعديل المسودة", "Edit draft")}
                    </button>
                    )}
                  </>
                )}
                {["draft", "confirmed"].includes(
                  String(r.data.reservation_status),
                ) &&
                  canUnit &&
                  askBtn(
                    txt("إلغاء الحجز", "Cancel Reservation"),
                    "cancel_reservation",
                    r.id,
                    "reason",
                  )}
                {r.data.reservation_status === "confirmed" &&
                  canUnit &&
                  askBtn(txt("تسجيل البيع", "Mark as Sold"), "sell", r.id, "deed_number")}
              </div>
            )}
            {askForm(r.id)}
            <ReservationGates
              reservation={r}
              isAr={isAr}
              canAct={can(rm, "edit") && canUnit && inventory.ready}
              canConfirm={holdsConfirm}
              busy={busy}
              run={async (action, id, payload) => { await run(action, id, payload); }}
            />
            <RecordFilesPanel modelId={r.model_id} recordId={r.id} />
          </article>
        ))}
      </div>
      {canUnit && status !== "sold" && status !== "reserved" && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            void run(status === "blocked" ? "unblock" : "block", undefined, {
              notes: data.get("reason"),
            });
          }}
          className="flex gap-2"
        >
          <input
            required
            name="reason"
            aria-label={txt("سبب الإدارة", "Management reason")}
            placeholder={txt("سبب الإدارة", "Management reason")}
            className="form-input min-w-0 flex-1 text-xs"
          />
          <button
            disabled={busy || !inventory.ready}
            className="rounded-lg border border-sand bg-white px-3 py-2 text-copper hover:bg-cream disabled:opacity-40 text-xs"
          >
            {status === "blocked"
              ? txt("إتاحة الوحدة", "Unblock Unit")
              : txt("إيقاف الوحدة", "Block Unit")}
          </button>
        </form>
      )}
      <h4 className="text-sm font-bold">
        {txt("المستندات الصادرة", "Issued documents")}
      </h4>
      {docs.map((doc) => (
        <div key={doc.id} className="text-xs flex justify-between gap-2">
          <span>
            {doc.kind === "offer"
              ? txt("عرض سعر", "Price Offer")
              : txt("حجز", "Reservation")}{" "}
            · {doc.language.toUpperCase()}
          </span>
          <button
            className="text-copper"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              setError(null);
              void (
                doc.file_id
                  ? openInventoryPdf(doc.file_id)
                  : preserveInventoryPdf(doc)
              )
                .catch((e) => setError(String(e)))
                .finally(() => setBusy(false));
            }}
          >
            {doc.file_id
              ? txt("فتح PDF المحفوظ", "Open saved PDF")
              : txt("توليد وحفظ PDF", "Generate & preserve PDF")}
          </button>
        </div>
      ))}
      <RecordFilesPanel modelId={unit.model_id} recordId={unit.id} />
      <h4 className="text-sm font-bold">
        {txt("سجل الإجراءات", "Transaction history")}
      </h4>
      <ol className="space-y-2 text-xs">
        {inventory.events
          .filter(
            (e) =>
              e.unit_id === unit.id &&
              (!e.transaction_id || visibleTransactions.has(e.transaction_id)),
          )
          .map((e) => (
            <li key={e.id} className="border-s-2 border-sand ps-2">
              <div>
                {label(e.action)} · {label(e.before_status)} →{" "}
                {label(e.after_status)}
              </div>
              <div className="text-charcoal/50">
                {new Date(e.created_at).toLocaleString(
                  isAr ? "ar-SA" : "en-GB",
                )}{" "}
                ·{" "}
                {isAr
                  ? store.users.find((u) => u.id === e.actor_id)?.name_ar
                  : store.users.find((u) => u.id === e.actor_id)?.name_en}
              </div>
              {e.details.notes && <div>{e.details.notes}</div>}
            </li>
          ))}
      </ol>
      {reservationTool && <ReservationTool unitId={unit.id} onClose={() => setReservationTool(false)} />}
    </section>
  );
}
