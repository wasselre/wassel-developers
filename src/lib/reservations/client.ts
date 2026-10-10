import type { JSONContent } from '@tiptap/core';
import { supabase } from '@/lib/supabase';
import { refreshInventory,useInventoryState,type InventoryDocument } from '@/lib/inventory/client';
import { preserveInventoryPdf } from '@/lib/inventory/documents';

export interface ReservationRequest {requestId:string;unitId:string;payload:Record<string,unknown>;template:JSONContent}
export class ReservationRequestRejected extends Error {}
export async function generateReservation(request: ReservationRequest): Promise<InventoryDocument> {
  if (!supabase) throw Error('Inventory backend is not configured.');
  const {data,error} = await supabase.rpc('alkhoyool_generate_reservation',{
    p_request:request.requestId,p_unit:request.unitId,p_payload:request.payload,p_template:request.template,
  });
  if (error) {
    if (error.code) throw new ReservationRequestRejected(error.message);
    throw Error(error.message);
  }
  await refreshInventory();
  const documentId=(data as {document_id:string}).document_id;
  let doc = useInventoryState.getState().documents.find(d=>d.id===documentId);
  if (!doc) {
    // An agent drafting for an own client may not read the whole inventory
    // snapshot; the generated document itself is readable (Level Zero phase 5).
    const read = await supabase.rpc('alkhoyool_reservation_document_read',{p_document:documentId});
    if (!read.error && read.data) doc = read.data as InventoryDocument;
  }
  if (!doc) throw Error('Reservation saved; reload inventory and retry this request to recover the document.');
  return doc;
}
export async function saveReservationPdf(doc: InventoryDocument): Promise<InventoryDocument> {
  await preserveInventoryPdf(doc);
  return useInventoryState.getState().documents.find(d=>d.id===doc.id) ?? doc;
}
