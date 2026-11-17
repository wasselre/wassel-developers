/**
 * Reading a new project's own facts from its files, for the "Add project" flow: the first pages as
 * pictures (a brochure's cover and overview), the text code can read, and a spreadsheet's first rows go
 * to the AI once; its answer becomes the project form's starting values, each with the file and page it
 * came from, and the person checks the form before anything is saved.
 */
import type { AppModel, AppRecord, FieldOption } from '@/types';
import { pageJpeg, readerStep } from './api';
import { openPdf } from './core/pdf/open';
import { renderPage } from './core/pdf/render';
import { normalizeText } from './core/text/normalize';
import { loadSheets, sheetPreview } from './sheet';

export interface ProjectRead {
  project_name: string | null;
  developer_name: string | null;
  city: string | null;
  district: string | null;
  maps_url: string | null;
  project_status: string | null;
  construction_status: string | null;
  unit_types: string[];
  amenities: string[];
  unit_count: number | null;
  handover_date: string | null;
  payment_plan_summary: string | null;
  down_payment_percent: number | null;
  during_construction_percent: number | null;
  on_handover_percent: number | null;
  post_handover_months: number | null;
  offplan_license_number: string | null;
  ad_license_number: string | null;
  escrow_bank: string | null;
  project_consultant: string | null;
  evidence: { field: string; file: string; page: number | null; printed: string }[];
}

const PICTURES = 3;
const TEXT_PAGES = 8;
const TEXT_LIMIT = 58_000;

/** Choice fields the AI picks from, by the project model's own option labels. */
const CHOICE_FIELDS = { project_status: 'project_status', construction_status: 'construction_status', amenities: 'preferred_amenities' } as const;

const fieldOf = (model: AppModel, name: string) => model.schema.sections.flatMap((s) => s.fields).find((f) => f.name === name);
const labelOf = (o: FieldOption, ar: boolean): string => (ar ? o.label_ar : o.label_en) || o.label_ar || o.label_en;

export async function readProjectInfo(files: File[], projectModel: AppModel, ar: boolean, signal?: AbortSignal): Promise<ProjectRead> {
  const images: string[] = [];
  const texts: string[] = [];
  for (const file of files) {
    if (signal?.aborted) throw new DOMException('stopped', 'AbortError');
    if (/\.pdf$/i.test(file.name)) {
      const doc = await openPdf(new Uint8Array(await file.arrayBuffer()));
      try {
        for (let n = 1; n <= Math.min(doc.numPages, TEXT_PAGES); n++) {
          const page = await doc.getPage(n);
          const content = await page.getTextContent();
          const text = normalizeText(content.items.map((i) => ('str' in i ? i.str : '')).join(' '));
          if (text) texts.push(`File "${file.name}", page ${n}:\n${text}`);
          page.cleanup();
          if (images.length < PICTURES && n <= 2) {
            const rendered = await renderPage(doc, n, 1.5);
            images.push((await pageJpeg(await rendered.png(), 1600)).base64);
          }
        }
      } finally {
        void doc.loadingTask.destroy();
      }
    } else if (/\.(jpe?g|png|webp)$/i.test(file.name)) {
      if (images.length < PICTURES) images.push((await pageJpeg(file, 1600)).base64);
    } else if (/\.(xlsx|xls|csv)$/i.test(file.name)) {
      texts.push(sheetPreview(file.name, await loadSheets(file)));
    }
  }
  const choices: Record<string, string[]> = {};
  for (const [key, name] of Object.entries(CHOICE_FIELDS)) {
    const options = fieldOf(projectModel, name)?.options ?? [];
    if (options.length) choices[key] = options.map((o) => labelOf(o, ar));
  }
  return readerStep<ProjectRead>({ action: 'read_project', images, text: texts.join('\n\n').slice(0, TEXT_LIMIT), choices }, ar, signal);
}

export interface ProjectFound { field: string; label: string; value: string; source: string }

const norm = (s: string): string => normalizeText(s).toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** The one developer company whose name matches the printed one, or null when none or several do. */
export function matchDeveloper(printed: string | null, companies: readonly AppRecord[]): AppRecord | null {
  if (!printed) return null;
  const names = printed.split('/').map(norm).filter((n) => n.length >= 3);
  const hits = companies.filter((c) => {
    const name = norm(String(c.data.name ?? ''));
    return name.length >= 3 && names.some((n) => n === name || n.includes(name) || name.includes(n));
  });
  return hits.length === 1 ? hits[0]! : null;
}

/**
 * The project form's starting values from what was read, and the list the person sees of what came
 * from the files. A choice the model's options do not have is left out; nothing is invented.
 */
export function projectPrefill(read: ProjectRead, projectModel: AppModel, companies: readonly AppRecord[], ar: boolean, fileNames: string[]): {
  prefill: Record<string, unknown>;
  found: ProjectFound[];
  developerUnmatched: string | null;
} {
  const prefill: Record<string, unknown> = {};
  const found: ProjectFound[] = [];
  const sourceOf = (key: string): string => {
    const e = read.evidence.find((x) => x.field === key);
    if (!e) return '';
    return `${e.file}${e.page ? ` · ${ar ? 'صفحة' : 'page'} ${e.page}` : ''}${e.printed ? ` · «${e.printed.slice(0, 80)}»` : ''}`;
  };
  const put = (key: string, field: string, value: unknown, shown: string): void => {
    if (value === null || value === undefined || value === '' || (Array.isArray(value) && !value.length)) return;
    const def = fieldOf(projectModel, field);
    if (!def) return;
    prefill[field] = value;
    found.push({ field, label: ar ? def.label_ar : def.label_en, value: shown, source: sourceOf(key) });
  };
  const option = (field: string, label: string | null): FieldOption | null => {
    if (!label) return null;
    return (fieldOf(projectModel, field)?.options ?? []).find((o) => norm(labelOf(o, ar)) === norm(label) || norm(o.label_ar) === norm(label) || norm(o.label_en) === norm(label)) ?? null;
  };
  put('project_name', 'project_name', read.project_name?.trim(), read.project_name ?? '');
  const developer = matchDeveloper(read.developer_name, companies);
  if (developer) put('developer_name', 'developer', developer.id, String(developer.data.name ?? ''));
  for (const key of ['project_status', 'construction_status'] as const) {
    const o = option(key, read[key]);
    if (o) put(key, key, o.value, labelOf(o, ar));
  }
  const amenities = read.amenities.map((a) => option('preferred_amenities', a)).filter((o): o is FieldOption => !!o);
  put('amenities', 'preferred_amenities', amenities.map((o) => o.value), amenities.map((o) => labelOf(o, ar)).join('، '));
  if (read.maps_url && /^https:\/\/\S+$/.test(read.maps_url)) put('maps_url', 'project_location', read.maps_url, read.maps_url);
  if (read.handover_date && /^\d{4}-\d{2}-\d{2}$/.test(read.handover_date)) put('handover_date', 'handover_date', read.handover_date, read.handover_date);
  const percent = (n: number | null): number | null => (n !== null && n >= 0 && n <= 100 ? n : null);
  put('down_payment_percent', 'down_payment_percent', percent(read.down_payment_percent), `${read.down_payment_percent}%`);
  put('during_construction_percent', 'during_construction_percent', percent(read.during_construction_percent), `${read.during_construction_percent}%`);
  put('on_handover_percent', 'on_handover_percent', percent(read.on_handover_percent), `${read.on_handover_percent}%`);
  put('post_handover_months', 'post_handover_months', read.post_handover_months !== null && read.post_handover_months >= 0 ? read.post_handover_months : null, String(read.post_handover_months));
  put('payment_plan_summary', 'payment_plan_summary', read.payment_plan_summary?.trim(), read.payment_plan_summary ?? '');
  put('unit_count', 'unit_count', read.unit_count !== null && read.unit_count > 0 ? read.unit_count : null, String(read.unit_count));
  for (const key of ['offplan_license_number', 'ad_license_number', 'escrow_bank', 'project_consultant'] as const) put(key, key, read[key]?.trim(), read[key] ?? '');
  // Where the facts came from stays on the project: the files read and the place printed (city, district),
  // which the location field does not take as text.
  const place = [read.district, read.city].filter(Boolean).join('، ');
  const notes = [
    `${ar ? 'قُرئت بيانات المشروع بالذكاء الاصطناعي من' : 'Project facts read by AI from'}: ${fileNames.join('، ')}`,
    place ? `${ar ? 'الموقع كما في الملف' : 'Location as printed'}: ${place}` : '',
    read.developer_name && !developer ? `${ar ? 'المطور كما في الملف' : 'Developer as printed'}: ${read.developer_name}` : '',
  ].filter(Boolean).join('\n');
  if (fieldOf(projectModel, 'source_notes')) prefill.source_notes = notes;
  return { prefill, found, developerUnmatched: read.developer_name && !developer ? read.developer_name : null };
}
