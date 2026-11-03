/**
 * The one paid picture edit the designer makes: fal's Bria Expand paints new sky
 * and sides around a kept picture (./skyRoom.ts). Every call is recorded in
 * ai_usage as one image, a failed one included; the price is the price book's
 * row for fal-ai/bria/expand. It runs only with the company's picture-edit switch
 * on and FAL_KEY set, and reaches only fal's queue and its picture host.
 */
import { setTimeout as sleep } from 'node:timers/promises';
import { recordAiUsage } from '../lib/aiUsage.js';

export const EXPAND_MODEL = 'fal-ai/bria/expand';
const QUEUE = 'https://queue.fal.run';

export interface ExpandRequest {
  /** The kept picture, as a data URI. */
  imageUrl: string;
  canvas: { w: number; h: number };
  at: { x: number; y: number; w: number; h: number };
  prompt: string;
  negativePrompt: string;
  /** The design or profile the edit is for, for the ledger. */
  entityKind: string;
  entityId: string;
}

const key = (): string => {
  const k = process.env.FAL_KEY?.trim();
  if (!k) throw new Error('picture edits need FAL_KEY on the designer worker');
  return k;
};

async function json<T>(res: Response, what: string): Promise<T> {
  if (!res.ok) throw new Error(`fal ${what} failed (${res.status}): ${(await res.text().catch(() => '')).slice(0, 300)}`);
  return (await res.json()) as T;
}

/** The painted canvas as bytes. Throws with fal's reason when it fails. */
export async function expandWithFal(r: ExpandRequest, fetchImpl: typeof fetch = fetch): Promise<Buffer> {
  const { canvas, at } = r;
  if (!(at.x >= 0 && at.y >= 0 && at.w > 0 && at.h > 0 && at.x + at.w <= canvas.w && at.y + at.h <= canvas.h)) {
    throw new Error(`the picture (${at.x},${at.y} ${at.w}x${at.h}) is not inside the ${canvas.w}x${canvas.h} canvas`);
  }
  const started = Date.now();
  let requestId: string | null = null;
  try {
    const auth = { Authorization: `Key ${key()}` };
    const start = await json<{ request_id?: string; status_url?: string; response_url?: string }>(await fetchImpl(`${QUEUE}/${EXPAND_MODEL}`, {
      method: 'POST', headers: { ...auth, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        image_url: r.imageUrl, canvas_size: [canvas.w, canvas.h], original_image_size: [at.w, at.h], original_image_location: [at.x, at.y],
        prompt: r.prompt, negative_prompt: r.negativePrompt,
      }),
    }), 'start');
    if (!start.request_id || !start.status_url || !start.response_url) throw new Error('fal start answered without a request');
    requestId = start.request_id;
    for (const deadline = Date.now() + 4 * 60_000; ;) {
      const st = await json<{ status?: string; error?: string }>(await fetchImpl(start.status_url, { headers: auth }), 'status');
      if (st.status === 'COMPLETED') break;
      if (st.status && !['IN_QUEUE', 'IN_PROGRESS'].includes(st.status)) throw new Error(`fal expand ${st.status}${st.error ? `: ${st.error}` : ''}`);
      if (Date.now() > deadline) throw new Error('fal expand timed out');
      await sleep(2500);
    }
    const out = await json<{ image?: { url?: string } }>(await fetchImpl(start.response_url, { headers: auth }), 'result');
    if (!out.image?.url) throw new Error('fal expand returned no picture');
    const got = await fetchImpl(out.image.url);
    if (!got.ok) throw new Error(`the painted picture could not be downloaded (${got.status})`);
    const bytes = Buffer.from(await got.arrayBuffer());
    await recordAiUsage({ area: 'marketing', callSite: 'worker/studioDesigner/sky', operation: 'expand', provider: 'fal', model: EXPAND_MODEL,
      units: 1, unitKind: 'image', latencyMs: Date.now() - started, entityKind: r.entityKind, entityId: r.entityId, requestId });
    return bytes;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    // A request fal accepted may still be billed: the failure is recorded with its request id.
    await recordAiUsage({ area: 'marketing', callSite: 'worker/studioDesigner/sky', operation: 'expand', provider: 'fal', model: EXPAND_MODEL,
      status: 'error', error: message.slice(0, 500), units: requestId ? 1 : 0, unitKind: 'image', latencyMs: Date.now() - started,
      entityKind: r.entityKind, entityId: r.entityId, requestId });
    throw e;
  }
}
