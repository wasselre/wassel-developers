// A message template's parts, read the same way when a template is written for Meta's review and when it is sent.
// Facts from Meta's developer documentation (message templates: components, media headers, URL / phone / copy-code /
// one-time-password buttons, authentication templates), read 15 Dec 2026.
//
// A sender fills a template's values in one list, in this order: the body's {{1}}…{{n}}, then the header's {{1}}, then
// each link button's ending, then the offer code. The body comes first so lists saved before the other parts existed
// still mean what they meant. An authentication template takes one value, the code, which fills its body and button.

export type HeaderMedia = 'IMAGE' | 'VIDEO' | 'DOCUMENT';
export type TemplateField = { kind: 'body' | 'header' | 'url' | 'coupon' | 'code'; index: number };

interface Part { type?: string; text?: string; format?: string; buttons?: Array<{ type?: string; text?: string; url?: string; otp_type?: string }> }

const VAR = /\{\{\s*(\d+)\s*\}\}/g;
const highest = (text: string | undefined) => Math.max(0, ...[...(text ?? '').matchAll(VAR)].map((m) => Number(m[1])));

export interface TemplateLayout {
  body: number;
  headerText: number;
  headerMedia: HeaderMedia | null;
  /** Index (among all buttons) of each link button whose address ends in {{1}}. */
  urlEndings: number[];
  /** Index of the offer-code button. */
  coupon: number | null;
  /** Index of the one-time-password button: an authentication template. */
  otp: number | null;
}

export function templateLayout(components: readonly Part[] | null | undefined): TemplateLayout {
  const part = (type: string) => (components ?? []).find((one) => (one.type ?? '').toUpperCase() === type);
  const header = part('HEADER');
  const format = (header?.format ?? '').toUpperCase();
  const buttons = part('BUTTONS')?.buttons ?? [];
  const kind = (b: { type?: string }) => (b.type ?? '').toUpperCase();
  // Meta stores a code button as a URL button to its own one-time-password address once the template is made, so a
  // refreshed verification-code template is read by that address too (review MJ-1).
  const isOtp = (b: { type?: string; url?: string; otp_type?: string }) => kind(b) === 'OTP' || Boolean(b.otp_type) || /^https:\/\/www\.whatsapp\.com\/otp\//.test(b.url ?? '');
  const otp = buttons.findIndex(isOtp);
  const coupon = buttons.findIndex((b) => kind(b) === 'COPY_CODE');
  return {
    body: highest(part('BODY')?.text),
    headerText: format === 'TEXT' || (!format && header?.text) ? Math.min(1, highest(header?.text)) : 0,
    headerMedia: format === 'IMAGE' || format === 'VIDEO' || format === 'DOCUMENT' ? format : null,
    urlEndings: otp >= 0 ? [] : buttons.flatMap((b, i) => (kind(b) === 'URL' && /\{\{\s*1\s*\}\}\s*$/.test(b.url ?? '') ? [i] : [])),
    coupon: coupon >= 0 ? coupon : null,
    otp: otp >= 0 ? otp : null,
  };
}

/** The values a sender fills, in order. */
export function templateFields(layout: TemplateLayout): TemplateField[] {
  if (layout.otp !== null) return [{ kind: 'code', index: 0 }];
  return [
    ...Array.from({ length: layout.body }, (_, i) => ({ kind: 'body' as const, index: i + 1 })),
    ...(layout.headerText ? [{ kind: 'header' as const, index: 1 }] : []),
    ...layout.urlEndings.map((index) => ({ kind: 'url' as const, index })),
    ...(layout.coupon !== null ? [{ kind: 'coupon' as const, index: layout.coupon }] : []),
  ];
}

/** A value's caption for the person filling it. `n` counts link buttons from 1. */
export function fieldLabel(field: TemplateField, ar: boolean, layout?: TemplateLayout): string {
  if (field.kind === 'body') return `{{${field.index}}}`;
  if (field.kind === 'header') return ar ? 'قيمة العنوان {{1}}' : 'Header {{1}}';
  if (field.kind === 'coupon') return ar ? 'رمز العرض' : 'Offer code';
  if (field.kind === 'code') return ar ? 'رمز التحقق' : 'Verification code';
  const n = (layout?.urlEndings.indexOf(field.index) ?? 0) + 1;
  return ar ? `نهاية رابط الزر ${n}` : `Link button ${n} ending`;
}

const clip = (text: string, max: number) => (text.trim() === '' ? '-' : text.slice(0, max));

/** Meta's send components for a template, from the sender's values and the header's file, if it has one. */
export function templateSendComponents(layout: TemplateLayout, values: readonly string[], media: { link: string; filename?: string } | null): unknown[] {
  const fields = templateFields(layout);
  // Fewer values than the template now takes: it changed since the broadcast or flow step was saved. Sending would put
  // «-» in a link or an offer code, so it is refused with a reason the person can act on (review BW-2).
  if (layout.headerMedia && !media) throw new TemplateFileMissing();
  if (values.length < fields.length) throw new TemplateValuesChanged();
  const value = (i: number) => values[i] ?? '';
  // A link's ending, an offer code, a header value or a verification code left empty would reach the customer as «-».
  if (fields.some((field, i) => field.kind !== 'body' && !value(i).trim())) throw new TemplateValuesChanged();
  if (layout.otp !== null) {
    const code = clip(value(0), 15);
    return [
      { type: 'body', parameters: [{ type: 'text', text: code }] },
      { type: 'button', sub_type: 'url', index: String(layout.otp), parameters: [{ type: 'text', text: code }] },
    ];
  }
  const components: unknown[] = [];
  if (layout.headerMedia) {
    if (!media) throw new TemplateFileMissing();
    const kind = layout.headerMedia.toLowerCase();
    components.push({ type: 'header', parameters: [{ type: kind, [kind]: { link: media.link, ...(kind === 'document' && media.filename ? { filename: media.filename } : {}) } }] });
  }
  const at = (kind: TemplateField['kind'], index?: number) => fields.findIndex((f) => f.kind === kind && (index === undefined || f.index === index));
  if (layout.headerText) components.push({ type: 'header', parameters: [{ type: 'text', text: clip(value(at('header')), 60) }] });
  if (layout.body > 0) components.push({ type: 'body', parameters: Array.from({ length: layout.body }, (_, i) => ({ type: 'text', text: clip(value(i), 1024) })) });
  for (const index of layout.urlEndings) {
    components.push({ type: 'button', sub_type: 'url', index: String(index), parameters: [{ type: 'text', text: clip(value(at('url', index)), 2000) }] });
  }
  if (layout.coupon !== null) {
    components.push({ type: 'button', sub_type: 'copy_code', index: String(layout.coupon), parameters: [{ type: 'coupon_code', coupon_code: clip(value(at('coupon')), 15) }] });
  }
  return components;
}

/** The template's header is a file, and none is kept for it: Meta keeps only the sample it reviewed. */
export class TemplateFileMissing extends Error {
  constructor() { super('This template starts with a file, and no file is kept for it. Add one in Templates.'); }
}

/**
 * What the template asks a sender to fill, as kinds and counts: body values, a header value, link endings, an offer
 * code, a verification code. Values saved for one shape do not fit another even when their number matches (a body value
 * added and a link ending removed). The wording, the header's file and the buttons' order may change freely.
 */
export function templateShape(layout: TemplateLayout): string {
  if (layout.otp !== null) return 'code';
  return `b${Math.min(layout.body, 999)}h${layout.headerText ? 1 : 0}u${Math.min(layout.urlEndings.length, 9)}c${layout.coupon !== null ? 1 : 0}`;
}

/** The shape of a template's parts as stored (`components`). */
export const shapeOf = (components: unknown) => templateShape(templateLayout(Array.isArray(components) ? components as never : []));

/** The template takes more values than were saved with the broadcast, flow step or message. */
export class TemplateValuesChanged extends Error {
  constructor() { super('The template changed since its values were filled in. Open the broadcast or flow step and fill its values again.'); }
}

/** Which file types each media header takes. */
export const HEADER_FILE_TYPES: Record<HeaderMedia, readonly string[]> = { IMAGE: ['image/jpeg', 'image/png'], VIDEO: ['video/mp4'], DOCUMENT: ['application/pdf'] };

/** Meta's limits on a template's buttons. */
export const BUTTON_LIMITS = { total: 10, url: 2, phone: 1, coupon: 1 } as const;
