/**
 * POST /api/projects-reader — the project reader's AI step (Projects & Inventory V1).
 *
 * The browser reads every page code can read itself and sends here only what it cannot:
 *   { action: 'read_page',   projectId, image, mediaType }  a page picture to read
 *   { action: 'count_rooms', projectId, image, mediaType }  a one-home plan to count, by room kind
 *   { action: 'map_sheet',   projectId, preview }           a spreadsheet's first rows to map
 *   { action: 'read_project', images, text, choices }        a new project's own facts from its files (no project yet)
 *   { action: 'map_import',  preview }                       Property management: a messy import file's first rows to map
 * Every call needs Projects & Inventory `inventory.reader` (map_import: Property management `pm.import.ai`
 * instead), the company's reader switch (`app_reader_settings.is_enabled`, off by default) and the AI budget
 * for `document_reader`.
 * The answer is data for the review table; nothing is saved to units here. A project step may carry
 * `requestKey` (project, file, page and step): its answer is kept for a day, so the same step asked again
 * (a refresh while the call ran) reuses it or waits for it instead of paying twice (board B10).
 */
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import type { z } from 'zod';
import { withAuth, jsonError, jsonOk } from './_lib/auth.js';
import { callerSupabase, requirePermission } from './_lib/workspaceAccess.js';
import { isAiBudgetRefusal, trackedAnthropic } from './_lib/aiUsage.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { isolatedHandler } from './_lib/isolation.js';
import { PayloadTooLargeError, readNodeBodyLimited, sendPayloadTooLarge } from './_lib/httpBody.js';
import { projectReaderCapability } from '../src/lib/isolation/projectReader.js';
import { requestKeyOf, stepKey, stepOnce, type ClaimState, type StepStore } from './_lib/projectReader/stepOnce.js';
import { COUNT_SYSTEM, IMPORT_SYSTEM, ImportMapSchema, PageReadSchema, PROJECT_SYSTEM, ProjectReadSchema, READ_SYSTEM, RoomCountSchema, SHEET_SYSTEM, SheetMapSchema } from './_lib/projectReader/prompts.js';

export const config = { runtime: 'nodejs', maxDuration: 180, regions: ['bom1'] };

/** Vercel refuses request bodies over 4.5 MB; the browser sends pages as JPEG well under this. */
const MAX_IMAGE_BASE64 = 4_000_000;
const BODY_LIMIT = 4_300_000;
const MAX_PREVIEW_CHARS = 60_000;
/** A new project's facts: its first pages, three pictures that fit together under the body limit. */
const MAX_PROJECT_IMAGES = 3;
const MAX_PROJECT_IMAGE_BASE64 = 1_300_000;
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

type Action = 'read_page' | 'count_rooms' | 'map_sheet' | 'read_project' | 'map_import';
interface Body { action?: Action; projectId?: string; requestKey?: unknown; image?: string; mediaType?: string; preview?: string; images?: unknown; text?: string; choices?: unknown; language?: 'ar' | 'en' }

function plain(ar: boolean, arText: string, enText: string): string {
  return ar ? arText : enText;
}

async function ask<T>(client: Anthropic, model: string, system: string, schema: z.ZodType<T>, content: Anthropic.ContentBlockParam[], maxTokens: number): Promise<T> {
  const res = await client.messages.create({
    model,
    max_tokens: maxTokens,
    system,
    output_config: { effort: 'high', format: zodOutputFormat(schema as never) },
    messages: [{ role: 'user', content }],
  } as Anthropic.MessageCreateParamsNonStreaming);
  if (res.stop_reason === 'refusal') throw new Error('refused');
  if (res.stop_reason === 'max_tokens') throw new Error('cut_off');
  const text = res.content.find((b): b is Anthropic.TextBlock => b.type === 'text')?.text ?? '';
  return schema.parse(JSON.parse(text));
}

/** The step answers kept in the company's own database, under the caller's access (`inventory.reader`). */
function readerStepStore(req: Request, projectId: string): StepStore {
  const db = callerSupabase(req);
  return {
    async claim(key, action) {
      const { data, error } = await db.rpc('app_reader_step_claim', { p_project: projectId, p_key: key, p_action: action });
      if (error) throw new Error(error.message);
      const state = (data as ClaimState | null)?.state;
      if (state !== 'claimed' && state !== 'running' && state !== 'done') throw new Error('unexpected claim');
      return data as ClaimState;
    },
    async finish(key, result) {
      const { error } = await db.rpc('app_reader_step_finish', { p_project: projectId, p_key: key, p_result: result });
      if (error) throw new Error(error.message);
    },
  };
}

async function handler(req: Request): Promise<Response> {
  if (req.method !== 'POST') return jsonError(405, `Method ${req.method} not allowed`);
  return withAuth(req, async (user) => {
    let body: Body;
    try {
      body = (await req.json()) as Body;
    } catch {
      return jsonError(400, 'invalid JSON body');
    }
    const ar = body.language !== 'en';
    const action = body.action;
    if (action !== 'read_page' && action !== 'count_rooms' && action !== 'map_sheet' && action !== 'read_project' && action !== 'map_import') return jsonError(400, 'unknown action');
    // Property management's import has its own key (pm.import.ai); every other step is Projects & Inventory's reader.
    const importMap = action === 'map_import';
    await requirePermission(req, importMap ? [['property', 'pm.import.ai']] : [['inventory', 'inventory.reader']]);
    // A new project's facts and an import file are read without a project; every other step belongs to a project.
    if (action !== 'read_project' && !importMap && (!body.projectId || !/^[0-9a-f-]{36}$/i.test(body.projectId))) return jsonError(400, 'projectId is required');

    // The company's own switch, read under the caller's access: off until an admin turns it on.
    const { data: on, error: switchError } = await callerSupabase(req).rpc(importMap ? 'app_pm_import_ai_enabled' : 'app_reader_enabled');
    if (switchError) return jsonError(503, plain(ar, 'تعذر التحقق من إعداد القارئ. حاول مرة أخرى.', 'The reader setting could not be checked. Try again.'));
    if (on !== true) {
      if (importMap) {
        return jsonError(409, plain(ar, 'قراءة الملفات بالذكاء الاصطناعي متوقفة في هذه الشركة، فطابِق الأعمدة بنفسك. يشغّلها المسؤول من «إعدادات القراءة» في قراءة الملفات بالمشاريع والمخزون.',
          'AI file reading is off for this company, so match the columns yourself. An admin turns it on in Reader settings, under file reading in Projects & Inventory.'));
      }
      return jsonError(409, plain(ar, 'قراءة الملفات بالذكاء الاصطناعي متوقفة في هذه الشركة. يشغّلها المسؤول من «إعدادات القراءة» في تبويب قراءة الملفات.',
        'AI file reading is off for this company. An admin turns it on in Reader settings on the file reading tab.'));
    }
    const apiKey = process.env[projectReaderCapability.credentialEnvironmentVariable];
    if (!apiKey) return jsonError(503, plain(ar, 'قراءة الملفات بالذكاء الاصطناعي غير مهيأة على هذا الخادم بعد. لم يُحفظ شيء، وصفحات PDF النصية تُقرأ بدونها. أبلغ مسؤول النظام.', 'AI file reading is not set up on this server yet. Nothing was saved, and text PDF pages are still read without it. Tell your system administrator.'));

    let content: Anthropic.ContentBlockParam[];
    if (action === 'read_project') {
      const images = Array.isArray(body.images) ? body.images : [];
      if (images.length > MAX_PROJECT_IMAGES || images.some((i) => typeof i !== 'string' || !i || i.length > MAX_PROJECT_IMAGE_BASE64)) {
        return jsonError(400, 'images must be at most 3 pictures under 1.3 MB each');
      }
      const text = typeof body.text === 'string' ? body.text : '';
      if (text.length > MAX_PREVIEW_CHARS) return jsonError(400, 'text must be under 60,000 characters');
      if (!images.length && !text.trim()) return jsonError(400, 'images or text is required');
      const choices = body.choices && typeof body.choices === 'object' ? body.choices as Record<string, unknown> : {};
      const lists = Object.entries(choices)
        .filter(([k, v]) => /^[a-z_]{1,40}$/.test(k) && Array.isArray(v))
        .map(([k, v]) => `${k}: ${(v as unknown[]).filter((x): x is string => typeof x === 'string').slice(0, 60).map((x) => x.slice(0, 60)).join(' | ')}`);
      content = [
        ...images.map((data) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: 'image/jpeg' as const, data: data as string } })),
        { type: 'text', text: `Option lists:\n${lists.join('\n') || '(none)'}\n\nText of the files:\n${text || '(none)'}\n\nRecord the project's facts.` },
      ];
    } else if (importMap) {
      if (typeof body.preview !== 'string' || !body.preview || body.preview.length > MAX_PREVIEW_CHARS) return jsonError(400, 'preview is required and must be under 60,000 characters');
      content = [{ type: 'text', text: `Language of the request: ${ar ? 'Arabic' : 'English'}\n\n${body.preview}` }];
    } else if (action === 'map_sheet') {
      if (typeof body.preview !== 'string' || !body.preview || body.preview.length > MAX_PREVIEW_CHARS) return jsonError(400, 'preview is required and must be under 60,000 characters');
      content = [{ type: 'text', text: body.preview }];
    } else {
      if (typeof body.image !== 'string' || !body.image || body.image.length > MAX_IMAGE_BASE64) return jsonError(400, 'image is required and must be under 3 MB');
      const mediaType = IMAGE_TYPES.has(body.mediaType ?? '') ? body.mediaType as 'image/jpeg' : 'image/jpeg';
      content = [
        { type: 'image', source: { type: 'base64', media_type: mediaType, data: body.image } },
        { type: 'text', text: action === 'read_page' ? 'Read this page.' : 'Count the rooms of this unit by kind.' },
      ];
    }
    const model = action === 'map_sheet' || importMap ? projectReaderCapability.sheetModel : projectReaderCapability.readModel;
    const entityId = action === 'read_project' || importMap ? null : body.projectId;
    const client = trackedAnthropic(new Anthropic({ apiKey, maxRetries: 1, timeout: 170_000 }), {
      area: 'internal', callSite: 'api/projects-reader', operation: action, feature: 'document_reader',
      entityKind: importMap ? 'pm_import' : 'project', entityId, userId: user.userId,
    });
    const call = (): Promise<unknown> => {
      if (action === 'read_page') return ask(client, model, READ_SYSTEM, PageReadSchema, content, 16_000);
      if (action === 'read_project') return ask(client, model, PROJECT_SYSTEM, ProjectReadSchema, content, 8_000);
      if (action === 'count_rooms') return ask(client, model, COUNT_SYSTEM, RoomCountSchema, content, 4_000);
      if (importMap) return ask(client, model, IMPORT_SYSTEM, ImportMapSchema, content, 4_000);
      return ask(client, model, SHEET_SYSTEM, SheetMapSchema, content, 8_000);
    };
    const requestKey = action === 'read_project' || importMap ? null : requestKeyOf(body.requestKey);
    try {
      if (!requestKey) return jsonOk({ result: await call() });
      const outcome = await stepOnce(readerStepStore(req, body.projectId!), stepKey(action, requestKey), action, call);
      if ('busy' in outcome) {
        return jsonError(504, plain(ar, 'ما زالت هذه الصفحة تُقرأ من طلب سابق. اضغط «متابعة» بعد قليل، ولن تُدفع مرة أخرى.',
          'This page is still being read by an earlier request. Press Continue in a moment; it will not be paid again.'));
      }
      return jsonOk({ result: outcome.result, reused: outcome.reused });
    } catch (err) {
      if (isAiBudgetRefusal(err)) {
        // The reason and retry time travel with the message, so the browser resumes at the real time (owner, 17 Nov).
        const refused = (message: string): Response => new Response(JSON.stringify({ error: message, reason: err.reason, retryAt: err.retryAt ?? null }), { status: 409, headers: { 'Content-Type': 'application/json' } });
        if (err.reason === 'feature_not_offered') return refused( plain(ar, 'قراءة المستندات ليست ضمن باقتك. تواصل مع وصل.', 'Document reading is not in your plan. Ask Wassel.'));
        // Each refusal says what actually stopped it (owner's TEST, 17 Nov: a rejected key showed as "monthly limit").
        const at = err.retryAt ? new Date(err.retryAt) : null;
        const time = at && !Number.isNaN(at.getTime()) ? at.toLocaleTimeString(ar ? 'ar-SA-u-nu-latn' : 'en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Riyadh' }) : null;
        if (err.reason === 'budget_reached') return refused( plain(ar, 'قراءة الملفات متوقفة لأن حد الذكاء الاصطناعي لهذا الشهر وصل. يرفعه المسؤول من إعدادات استخدام الذكاء الاصطناعي.',
          'File reading is paused: this month\'s AI limit is reached. An admin can raise it in Settings > AI use.'));
        if (err.reason === 'hourly_cap') return refused( plain(ar, `وصلت قراءة الملفات حدها لهذه الساعة. حاول مرة أخرى${time ? ` بعد ${time}` : ' بعد قليل'}.`,
          `File reading reached its limit for this hour. Try again${time ? ` after ${time}` : ' shortly'}.`));
        if (err.reason === 'feature_paused') return refused( plain(ar, `قراءة الملفات متوقفة مؤقتًا بعد أن رفض مزوّد الذكاء الاصطناعي الطلبات (مثل مفتاح غير صحيح)${time ? `، وتُعاد المحاولة بعد ${time}` : ''}. أبلغ مسؤول النظام.`,
          `File reading is paused after the AI provider refused calls (for example a wrong key)${time ? `; it tries again after ${time}` : ''}. Tell your system administrator.`));
        return jsonError(503, plain(ar, 'تعذر التحقق من رصيد الذكاء الاصطناعي الآن. حاول مرة أخرى بعد قليل.', 'The AI balance could not be checked just now. Try again shortly.'));
      }
      // The provider refused the key itself: every page would fail the same way, so the run stops with one message.
      if ((err as { status?: number })?.status === 401 || (err as { status?: number })?.status === 403) {
        console.error('[projects-reader]', action, 'provider refused the key');
        return jsonError(503, plain(ar, 'رفض مزوّد الذكاء الاصطناعي مفتاح هذا الخادم. لم يُحفظ شيء. أبلغ مسؤول النظام ليصحح المفتاح.',
          'The AI provider refused this server\'s key. Nothing was saved. Tell your system administrator to correct the key.'));
      }
      const message = err instanceof Error ? err.message : String(err);
      if (message === 'refused') return jsonError(422, plain(ar, 'لم يقرأ النموذج هذه الصفحة. أدخل قيمها يدويًا.', 'The model declined this page. Enter its values by hand.'));
      if (message === 'cut_off') return jsonError(422, plain(ar, 'الصفحة أطول من أن تُقرأ في مرة واحدة. قسّم الملف وحاول مرة أخرى.', 'This page is too long to read at once. Split the file and try again.'));
      console.error('[projects-reader]', action, message);
      if (importMap) return jsonError(502, plain(ar, 'تعذرت مطابقة أعمدة الملف بالذكاء الاصطناعي. طابِقها بنفسك أو حاول مرة أخرى.', 'The AI could not match the file’s columns. Match them yourself or try again.'));
      if (action === 'read_project') return jsonError(502, plain(ar, 'تعذرت قراءة بيانات المشروع من الملفات. حاول مرة أخرى.', 'The project info could not be read from the files. Try again.'));
      return jsonError(502, plain(ar, 'تعذرت قراءة الصفحة. حاول مرة أخرى.', 'The page could not be read. Try again.'));
    }
  });
}

/**
 * Vercel's Node runtime calls a route with Node's request and response (Web Request/Response is the edge
 * runtime's). The handler above is written against Web Request/Response, so this adapter carries the call
 * across, as /api/marketing-studio does (api/_lib/studio/http.ts). The shared nodeRoute caps bodies at 2 MB;
 * a page picture may be larger, so this one allows 4.3 MB, under Vercel's 4.5 MB.
 */
async function nodeHandler(req: IncomingMessage & { body?: unknown }, res: ServerResponse): Promise<void> {
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) if (value) headers.set(key, Array.isArray(value) ? value.join(',') : value);
  let body: string | undefined;
  if (req.method === 'POST') {
    try {
      body = req.body !== undefined ? (typeof req.body === 'string' ? req.body : JSON.stringify(req.body)) : (await readNodeBodyLimited(req, BODY_LIMIT)).toString('utf8');
    } catch (e) {
      if (e instanceof PayloadTooLargeError) return sendPayloadTooLarge(res, e.limitBytes);
      throw e;
    }
    if (Buffer.byteLength(body) > BODY_LIMIT) return sendPayloadTooLarge(res, BODY_LIMIT);
  }
  const response = await handler(new Request(new URL(req.url ?? '/api/projects-reader', 'https://app.invalid'), { method: req.method, headers, body }));
  res.statusCode = response.status;
  response.headers.forEach((value, key) => res.setHeader(key, value));
  res.end(await response.text());
}

export default isolatedHandler(nodeHandler);
