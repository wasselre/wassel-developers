/**
 * Development-only preview of Settings → File AI (Sales V1 S5) on sample data, answered in memory.
 *   ?lang=en          English
 *   ?access=view      may see but not change (files.ai_settings_view only)
 *   ?state=loading|failed|no-access   the page's own states
 *   ?save=fail        every save is refused, to show the failure banner
 *   ?plan=off         file reading is not in the plan
 *   ?empty=1          no use yet, no failures, no record types, no tags
 * Nothing reaches Supabase or any network.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { UndoProvider } from '@/components/ui/standard/UndoProvider';
import { useAppStore } from '@/stores/appStore';
import FileAiSettingsPage from '@/pages/Settings/FileAi/FileAiSettingsPage';
import { FileAiSettingsError, type FileAiApi, type FileAiPage } from '@/lib/fileAi/settings';
import '@/index.css';
import '@/lib/i18n';

if (!import.meta.env.DEV) throw new Error('The File AI settings preview is development-only.');

const params = new URLSearchParams(window.location.search);
const lang = params.get('lang') === 'en' ? 'en' : 'ar';
const empty = params.get('empty') === '1';
useAppStore.setState({ language: lang } as never);
document.documentElement.lang = lang;
document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';

const entry = (value: string, label_ar: string, label_en: string, active = true) => ({ value, label_ar, label_en, active });
let page: FileAiPage = {
  can_manage: params.get('access') !== 'view',
  in_plan: params.get('plan') !== 'off',
  settings: {
    is_enabled: true, auto_link_enabled: true, read_kinds: ['image', 'pdf', 'document'],
    fill_fields: ['description', 'title', 'primary_category', 'subjects', 'asset_nature', 'tags'],
    link_targets: empty ? [] : [{ model: 'all_projects', min_confidence: 0.9 }, { model: 'units', min_confidence: 1 }],
    output_language: 'ar', tag_list: empty ? [] : ['واجهة', 'مسبح', 'مخطط دور'], tags_from_list_only: false, version: 3, updated_at: '2026-11-15T09:00:00Z',
  },
  models: [
    { name: 'all_projects', label_ar: 'المشاريع', label_en: 'Projects' }, { name: 'units', label_ar: 'الوحدات', label_en: 'Units' },
    { name: 'clients', label_ar: 'العملاء', label_en: 'Clients' }, { name: 'developers', label_ar: 'الشركات', label_en: 'Companies' },
    { name: 'reservations', label_ar: 'الحجوزات', label_en: 'Reservations' },
  ],
  categories: [entry('raw_photo', 'صورة خام', 'Raw photo'), entry('design', 'تصميم', 'Design'), entry('unit_plan', 'مخطط وحدة', 'Unit plan'),
    entry('brochure', 'كتيب', 'Brochure'), entry('hero_image', 'صورة رئيسية', 'Hero image', false)],
  subjects: [entry('exterior', 'خارجي', 'Exterior'), entry('interior', 'داخلي', 'Interior'), entry('plan', 'مخطط', 'Plan'), entry('pool', 'مسبح', 'Pool', false)],
  queue: { queued: empty ? 0 : 4, waiting: empty ? 0 : 1, running: 0, oldest_queued_at: null, completed_30d: empty ? 0 : 128, failed_30d: empty ? 0 : 2 },
  failures: empty ? [] : [
    { file_id: 'f1', name: 'كتيب المشروع النهائي.pdf', error: 'The AI answer was cut off twice, so nothing was applied. Read it again from Settings → File AI. / انقطع رد الذكاء الاصطناعي مرتين فلم يُطبَّق شيء. أعد القراءة من الإعدادات ← قراءة الملفات.', at: '2026-11-15T10:00:00Z' },
    { file_id: 'f2', name: 'old-scan.tiff', error: 'download failed: timeout', at: '2026-11-14T08:00:00Z' },
  ],
  usage: empty ? null : { month: '2026-11-01', calls: 412, failed_calls: 3, sar: 18.4, months: [{ month: '2026-11-01', calls: 412, sar: 18.4 }, { month: '2026-10-01', calls: 960, sar: 41.25 }], state: 'on', paused_reason: null },
};

const state = params.get('state');
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const api: FileAiApi = {
  async read() {
    if (state === 'loading') return new Promise<FileAiPage>(() => undefined);
    await wait(50);
    if (state === 'failed') throw new FileAiSettingsError('failed', 'preview');
    if (state === 'no-access') throw new FileAiSettingsError('no_access', 'preview');
    return structuredClone(page);
  },
  async save(patch, version) {
    await wait(80);
    if (params.get('save') === 'fail') throw new FileAiSettingsError('failed', 'preview');
    if (version !== page.settings.version) throw new FileAiSettingsError('changed', 'preview');
    page = { ...page, settings: { ...page.settings, ...patch, version: version + 1 } };
    return { version: version + 1 };
  },
  async saveListEntry(list, value, labelAr, labelEn, active) {
    await wait(80);
    if (params.get('save') === 'fail') throw new FileAiSettingsError('failed', 'preview');
    const v = value ?? `c_${Math.random().toString(16).slice(2, 12)}`;
    const key = list === 'category' ? 'categories' : 'subjects';
    const rows = page[key];
    page = { ...page, [key]: rows.some((r) => r.value === v) ? rows.map((r) => (r.value === v ? { ...r, active } : r)) : [...rows, entry(v, labelAr, labelEn || labelAr, active)] };
    return { value: v };
  },
  async retryFailed() {
    await wait(80);
    const n = page.failures.length;
    page = { ...page, failures: [], queue: { ...page.queue, queued: page.queue.queued + n, failed_30d: 0 } };
    return n;
  },
};

createRoot(document.getElementById('root')!).render(
  <React.StrictMode><UndoProvider><FileAiSettingsPage api={api} /></UndoProvider></React.StrictMode>,
);
