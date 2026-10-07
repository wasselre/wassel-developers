import type { JSONContent } from "@tiptap/core";
import { supabase } from "@/lib/supabase";
import { useAppStore } from "@/stores/appStore";
import { renderDocumentHtml } from "@/lib/documents/render";
import { RECORD_DOC_STARTERS } from "@/lib/documents/recordDocTemplates";
import { rasterizeSectionsToPdf } from "@/lib/projects/unitsPdf";
import { signDownloadUrl, uploadFile } from "@/lib/files/client";
import { refreshInventory, type InventoryDocument } from "./client";
import { isPhotoReservationTemplate } from "@/lib/reservations/template";
import { buildPhotoReservationPdf } from "@/lib/reservations/pdf";

function fillTemplate(
  node: JSONContent,
  values: Record<string, unknown>,
): JSONContent {
  if (node.type === "image") return { type: "paragraph" }; // Assets are added by the trusted branded shell.
  return {
    ...node,
    text: node.text?.replace(/\{\{\s*([\w]+)\s*\}\}/g, (_, key: string) => {
      const v = values[key];
        return v == null || v === ""
        ? "—"
        : typeof v === "object"
          ? JSON.stringify(v)
          : String(v);
    }),
    content: node.content?.map((child) => fillTemplate(child, values)),
  };
}
export async function preserveInventoryPdf(
  doc: InventoryDocument,
): Promise<void> {
  if (doc.file_id) return;
  if (!supabase) throw new Error("Inventory backend is not configured.");
  const isAr = doc.language === "ar";
  const modelName = doc.kind === "offer" ? "offer_prices" : "reservations";
  const model = useAppStore.getState().models.find((m) => m.name === modelName);
  if (!model) throw new Error("Transaction model unavailable.");
  const starter = RECORD_DOC_STARTERS.find((s) => s.modelName === modelName)!;
  const template =
    (doc.template_json as JSONContent | null) ?? starter.build(isAr);
  const values = { ...doc.snapshot };
  const labels: Record<string, [string, string]> = {
    sent: ["مرسل", "Sent"],
    confirmed: ["مؤكد", "Confirmed"],
    pending: ["قيد الانتظار", "Pending"],
    paid: ["مدفوع", "Paid"],
    cheque_received: ["استلام شيك", "Cheque received"],
  };
  for (const key of ["offer_status", "reservation_status", "payment_status"]) {
    const localized = labels[String(values[key])];
    if (localized) values[key] = localized[isAr ? 0 : 1];
  }
  for (const key of [
    "offer_amount",
    "agreed_price",
    "reservation_amount",
    "total_price",
  ])
    if (values[key] != null)
      values[key] =
        `${Number(values[key]).toLocaleString(isAr ? "ar-SA" : "en-US")} ${isAr ? "ر.س" : "SAR"}`;
  for (const key of [
    "offer_date",
    "reservation_date",
    "valid_until",
    "expires_at",
  ])
    if (values[key]) {
      const date = new Date(String(values[key]));
      if (!Number.isNaN(date.getTime()))
        values[key] = date.toLocaleString(isAr ? "ar-SA" : "en-GB", {
          timeZone: "Asia/Riyadh",
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
          ...(key === "valid_until" || key === "expires_at"
            ? { hour: "2-digit", minute: "2-digit" }
            : {}),
        });
    }
  const unitType = values.unit_type_labels as {
    label_ar?: string;
    label_en?: string;
  } | null;
  values.unit_type =
    (isAr ? unitType?.label_ar : unitType?.label_en) ?? values.unit_type;
  values.sales_rep =
    (isAr ? values.sales_rep_ar : values.sales_rep_en) ?? values.sales_rep;
  const content = renderDocumentHtml(fillTemplate(template, values));
  const title = isAr
    ? doc.kind === "offer"
      ? "عرض سعر"
      : "حجز وحدة"
    : doc.kind === "offer"
      ? "Price Offer"
      : "Unit Reservation";
  const pdf = doc.kind === 'reservation' && (isPhotoReservationTemplate(template) || doc.snapshot.generation_request_id)
    ? await buildPhotoReservationPdf(template, doc.snapshot)
    : await rasterizeSectionsToPdf(
    [
      `<div dir="${isAr ? "rtl" : "ltr"}" style="width:794px;padding:36px;box-sizing:border-box;font-family:'Alkhoyool Arabic',Arial,sans-serif;background:white;color:#3a2d57"><style>table{width:100%;border-collapse:collapse}td,th{border:1px solid #e3ccb8;padding:6px;text-align:inherit;font-size:13px;overflow-wrap:anywhere}td p,th p{margin:0;line-height:1.4}h1{font-size:24px;margin:14px 0 6px}h2{font-size:18px;margin:14px 0 6px}h1,h2{color:#4c3c70}p{font-size:13px;margin:5px 0;line-height:1.5}ul{font-size:12px;line-height:1.5;margin:8px 0}hr{border:0;border-top:1px solid #e3ccb8;margin:10px 0}</style><header style="display:flex;align-items:center;justify-content:space-between;border-bottom:3px solid #c2a285;padding-bottom:16px"><img src="/assets/alkhoyool-logo.png" style="height:48px;max-width:340px;object-fit:contain"/><span>${title}</span></header>${content}<footer style="margin-top:24px;font-size:10px">Alkhoyool · ${doc.transaction_id} · ${doc.created_at}</footer></div>`,
    ],
    "portrait",
  );
  const file = await uploadFile(
    new File(
      [pdf],
      `alkhoyool-${doc.kind}-${doc.transaction_id}-${doc.language}.pdf`,
      { type: "application/pdf" },
    ),
    { modelId: model.id, recordId: doc.transaction_id },
  );
  const { error } = await supabase.rpc("alkhoyool_inventory_attach_document", {
    p_document: doc.id,
    p_file: file.id,
  });
  if (error) throw new Error(error.message);
  await refreshInventory();
}
export async function openInventoryPdf(fileId: string): Promise<void> {
  const { url } = await signDownloadUrl(fileId);
  window.open(url, "_blank", "noopener,noreferrer");
}
