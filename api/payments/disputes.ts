/**
 * POST /api/payments/disputes: dispute evidence kept with every card payment (docs/payments-disputes.md). Actions in
 * api/_lib/payments/disputesRoute.ts: add proof of delivery to a payment, or download its dispute pack (one ZIP file).
 * The page reads the payments through app_payment_disputes_read under the person's own token, not through here.
 *
 * Served only while its own switch is on (src/lib/isolation/paymentDisputes.ts `enabled`, OFF; otherwise the middleware
 * answers 503) and the deployment sets APP_PAYMENT_DISPUTES_ENABLED=true; the billing switches never open it. The only
 * outbound request is "capture again": one provider invoice read back through the existing billing read, which needs that
 * kind's card payments on. The pack is built from this company's own database and storage and returned to the person
 * who asked. The permission is checked here and again by the database for the person
 * behind the call; database writes go through service-role functions. No answer, log line or error carries a payer's
 * detail, a storage path or an id from the payment provider.
 */
import { randomUUID } from 'node:crypto';
import { withAuth, jsonError, jsonOk } from '../_lib/auth.js';
import { callerSupabase, requirePermission } from '../_lib/workspaceAccess.js';
import { makeServiceClient } from '../_lib/serviceClient.js';
import { isolatedHandler } from '../_lib/isolation.js';
import { nodeRoute } from '../_lib/whatsappCloud/nodeRoute.js';
import {
  DisputesDatabaseError, PAYMENT_EVIDENCE_BUCKET, runPaymentDisputes, type DisputesDb, type DisputesStorage, type ProviderInvoice,
} from '../_lib/payments/disputesRoute.js';
import type { PackData } from '../_lib/payments/disputePack.js';
import { SERVER_MAX_BODY_BYTES } from '../../src/lib/payments/fileRules.js';
import { paymentDisputesServerOn } from '../../src/lib/isolation/paymentDisputes.js';
import { billingCapability } from '../../src/lib/isolation/billing.js';
import { aiBillingCapability } from '../../src/lib/isolation/aiBilling.js';
import { assertMoyasarReady, fetchMoyasarInvoice } from '../_lib/moyasar.js';
import { providerEvidence, type PaymentKind } from '../../src/lib/payments/disputeEvidence.js';

/** Capture again: the card payment capability a kind was paid through. */
const capabilityOf = (kind: PaymentKind) => (kind === 'wallet_topup' ? billingCapability : aiBillingCapability);

/**
 * Capture again reads one invoice back through the existing read-only billing read (GET /v1/invoices/<id>, already
 * allowed by permitsBillingPayments / permitsAiBillingPayments). Null while neither kind's card payments are ready here;
 * a kind that is off refuses on its own.
 */
function readerFor(): ((kind: PaymentKind, invoiceId: string) => Promise<ProviderInvoice>) | null {
  const ready = (kind: PaymentKind) => {
    try { assertMoyasarReady(capabilityOf(kind)); return true; } catch { return false; }
  };
  if (!ready('wallet_topup') && !ready('ai_payment')) return null;
  return async (kind, invoiceId) => {
    if (kind === 'payment_link' || !ready(kind)) throw new Error('card payments off');
    return (await fetchMoyasarInvoice(invoiceId, capabilityOf(kind))) as unknown as ProviderInvoice;
  };
}

export const config = { runtime: 'nodejs', maxDuration: 60 };

async function handler(req: Request): Promise<Response> {
  if (req.method !== 'POST') return jsonError(405, `Method ${req.method} not allowed`);
  if (!paymentDisputesServerOn()) return jsonError(503, 'Card payment evidence is not switched on for this company.');
  return withAuth(req, async (user) => {
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return jsonError(400, 'invalid JSON body');
    }
    // Adding proof and the pack (which carries the payer's details whole) both need the edit key; checked again below.
    await requirePermission(req, [['technical', 'payments.disputes.edit']]);
    const caller = callerSupabase(req);
    const service = makeServiceClient('api:payments-disputes');
    const rpc = async <T>(fn: string, args: Record<string, unknown>): Promise<T> => {
      if (!service) throw new DisputesDatabaseError('');
      const { data, error } = await service.rpc(fn, { p_auth_uid: user.userId, ...args });
      if (error) throw new DisputesDatabaseError(error.code ?? '');
      return data as T;
    };
    const db: DisputesDb = {
      may: async (need) => {
        const { error } = await caller.rpc('app_payment_disputes_may', { p_need: need });
        if (error) throw new DisputesDatabaseError(error.code ?? '');
      },
      pack: (kind, paymentId) => rpc<PackData>('app_payment_evidence_pack', { p_kind: kind, p_payment_id: paymentId }),
      slot: (kind, paymentId) => rpc<string>('app_payment_evidence_slot', { p_kind: kind, p_payment_id: paymentId }),
      proofAdd: (kind, paymentId, proof) => rpc<string>('app_payment_evidence_proof_add', {
        p_kind: kind, p_payment_id: paymentId, p_note: proof.note, p_proof_id: proof.id ?? null, p_path: proof.path ?? null,
        p_name: proof.name ?? null, p_mime: proof.mime ?? null, p_size: proof.size ?? null,
      }),
      reread: (kind, paymentId) => rpc('app_payment_evidence_reread', { p_kind: kind, p_payment_id: paymentId }),
      capture: async (kind, paymentId, providerPayment, invoiceId) => {
        if (!service) throw new DisputesDatabaseError('');
        const { error } = await service.rpc('app_payment_evidence_capture', { p_kind: kind, p_payment_id: paymentId,
          p_provider: providerEvidence(providerPayment, invoiceId) });
        if (error) throw new DisputesDatabaseError(error.code ?? '');
      },
    };
    const bucket = () => {
      if (!service) throw new Error('storage unavailable');
      return service.storage.from(PAYMENT_EVIDENCE_BUCKET);
    };
    const storage: DisputesStorage = {
      put: async (path, bytes, mime) => {
        const { error } = await bucket().upload(path, bytes, { contentType: mime, upsert: false });
        if (error) throw new Error('storage upload failed');
      },
      get: async (path) => {
        const { data, error } = await bucket().download(path);
        if (error || !data) throw new Error('storage read failed');
        return new Uint8Array(await data.arrayBuffer());
      },
      remove: async (path) => { await bucket().remove([path]); },
    };
    const result = await runPaymentDisputes(body, { db, storage, newId: randomUUID, readInvoice: readerFor() });
    if (result.kind === 'json') return jsonOk(result.body, result.status);
    return new Response(result.bytes, {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${result.fileName}"`,
        'Cache-Control': 'no-store',
        'X-Evidence-Missing': String(result.missing),
        'X-Evidence-Left-Out': String(result.leftOut),
      },
    });
  });
}

// A proof file travels as base64 inside the JSON body, as the payment account documents do: read up to the app server's
// own limit, which refuses anything larger before the route runs (server/app.ts).
export default isolatedHandler(nodeRoute(handler, { maxBodyBytes: SERVER_MAX_BODY_BYTES }));
