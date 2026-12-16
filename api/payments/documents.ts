/**
 * POST /api/payments/documents: the payment account's papers (docs/payments-documents.md). Actions in
 * api/_lib/payments/documentsRoute.ts: save a paper's details and file, open a file, read the account back from the
 * payment provider, send the papers for review. The page reads its state through app_payment_documents_read under the
 * person's own token, not through here.
 *
 * Served only while src/lib/isolation/paymentDocuments.ts `enabled` is true (OFF; otherwise the middleware answers
 * 503). The provider is reached only where the deployment also sets APP_PAYMENT_DOCUMENTS_ENABLED=true, a reviewed host
 * in APP_MOYASAR_PLATFORM_ORIGIN and a `platform_` key in APP_MOYASAR_PLATFORM_KEY, and only through the egress guard's
 * permitsPaymentDocuments. The permission is checked here and again by the database for the person behind the call;
 * the database writes happen only through service-role functions. No answer, log line or error carries a paper's
 * details, a storage path, the provider's own words or the key.
 */
import { randomUUID } from 'node:crypto';
import { withAuth, jsonError, jsonOk } from '../_lib/auth.js';
import { callerSupabase, requirePermission } from '../_lib/workspaceAccess.js';
import { makeServiceClient } from '../_lib/serviceClient.js';
import { isolatedHandler } from '../_lib/isolation.js';
import { nodeRoute } from '../_lib/whatsappCloud/nodeRoute.js';
import {
  isPlatformKey, PAYMENT_DOCUMENTS_ENV, paymentDocumentsOrigin, paymentDocumentsServerOn,
} from '../../src/lib/isolation/paymentDocuments.js';
import { platformClient, type PlatformClient } from '../_lib/payments/platformClient.js';
import {
  DatabaseError, databaseRefusal, PAYMENT_DOCUMENTS_BUCKET, runPaymentDocuments, type DocumentsDb, type DocumentsStorage, type Lang, type ToSend,
} from '../_lib/payments/documentsRoute.js';
import { SERVER_MAX_BODY_BYTES } from '../../src/lib/payments/fileRules.js';

export const config = { runtime: 'nodejs', maxDuration: 60 };

/** The provider, when both switches are on and the host and key are set; otherwise null (nothing leaves the server). */
function provider(): PlatformClient | null {
  if (!paymentDocumentsServerOn()) return null;
  const origin = paymentDocumentsOrigin();
  const key = process.env[PAYMENT_DOCUMENTS_ENV.platformKey]?.trim();
  if (!origin || !isPlatformKey(key)) return null;
  return platformClient({ origin, key });
}

async function handler(req: Request): Promise<Response> {
  if (req.method !== 'POST') return jsonError(405, `Method ${req.method} not allowed`);
  return withAuth(req, async (user) => {
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return jsonError(400, 'invalid JSON body');
    }
    // Every action needs at least the view key; save and send need the edit key, checked again below.
    await requirePermission(req, [['technical', 'payments.documents.view']]);
    const lang: Lang = body.language === 'en' ? 'en' : 'ar';
    const caller = callerSupabase(req);
    const service = makeServiceClient('api:payments-documents');
    const rpc = async <T>(fn: string, args: Record<string, unknown>): Promise<T> => {
      if (!service) throw databaseRefusal(null, lang);
      const { data, error } = await service.rpc(fn, { p_auth_uid: user.userId, ...args });
      if (error) throw new DatabaseError(error.code ?? '');
      return data as T;
    };
    const db: DocumentsDb = {
      may: async (need) => {
        const { error } = await caller.rpc('app_payment_documents_may', { p_need: need });
        if (error) throw databaseRefusal(error, lang);
      },
      save: (type, index, details) => rpc<string>('app_payment_document_save', { p_type: type, p_index: index, p_details: details }),
      fileSet: (id, path, name, mime, size) => rpc<string | null>('app_payment_document_file_set',
        { p_document_id: id, p_path: path, p_name: name, p_mime: mime, p_size: size }),
      file: (id) => rpc('app_payment_document_file', { p_document_id: id }),
      merchant: () => rpc<string | null>('app_payment_account_merchant', {}),
      toSend: () => rpc<ToSend>('app_payment_documents_to_send', {}),
      sent: async (id, providerId, path) => { await rpc('app_payment_document_sent', { p_document_id: id, p_provider_document_id: providerId, p_path: path }); },
      signatory: async (type, count) => { await rpc('app_payment_signatory_save', { p_type: type, p_count: count }); },
      alert: async (problem) => (await rpc<boolean>('app_payment_documents_alert', { p_problem: problem })) === true,
      reading: async (reading, sentForReview) => { await rpc('app_payment_account_reading', { p_reading: reading, p_sent_for_review: sentForReview }); },
    };
    const bucket = () => {
      if (!service) throw databaseRefusal(null, lang);
      return service.storage.from(PAYMENT_DOCUMENTS_BUCKET);
    };
    const storage: DocumentsStorage = {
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
      sign: async (path, seconds) => {
        const { data, error } = await bucket().createSignedUrl(path, seconds);
        if (error || !data?.signedUrl) throw databaseRefusal(null, lang);
        return data.signedUrl;
      },
    };
    const result = await runPaymentDocuments(body, { db, storage, provider: provider(), newId: randomUUID });
    return jsonOk(result.body, result.status);
  });
}

// A paper's file travels as base64 inside the JSON body. nodeRoute's own default cap (2 MB) would refuse a 3 MB file, so
// this route reads up to the app server's limit, which refuses anything larger before the route runs (server/app.ts).
export default isolatedHandler(nodeRoute(handler, { maxBodyBytes: SERVER_MAX_BODY_BYTES }));
