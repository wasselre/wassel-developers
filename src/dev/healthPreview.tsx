/**
 * Local preview of Company health (src/pages/Health/HealthPage.tsx): the real page on a synthetic
 * report, through the page's preview seam. DEV only, no backend; nothing is read or changed.
 * Buttons switch language and between a company in order and one with problems.
 */
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { useAppStore } from '@/stores/appStore';
import { buildFacts, installHealthPreview, installVersionPreview, type HealthReport } from '@/lib/health/report';
import HealthPage from '@/pages/Health/HealthPage';
import '@/index.css';
import '@/lib/i18n';

if (!import.meta.env.DEV) throw new Error('Synthetic preview is development-only');
type Mode = 'fine' | 'trouble';
let mode: Mode = 'fine';
const ago = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
const sha = (seed: string, prefix: string) => (prefix + seed.repeat(64)).slice(0, 64);

function report(): HealthReport {
  const facts = buildFacts();
  const files = facts.migrations.map(([file, prefix], i) => ({ file, sha256: sha(String(i % 10), prefix), applied_at: ago(48 - i / 10) }));
  const trouble = mode === 'trouble';
  return {
    generated_at: ago(0),
    migrations: {
      recorded: trouble ? files.length - 2 : files.length, last_applied_at: ago(2),
      files: trouble ? [...files.slice(0, -3), { ...files[files.length - 3]!, sha256: 'f'.repeat(64) }, { file: '20261103999999_from_another_branch.sql', sha256: 'e'.repeat(64), applied_at: ago(1) }] : files,
    },
    last_release: { id: '20261103T080000Z-b5c0a2d1f50b', sha: 'b5c0a2d1f50bee5c8a077886355ab817c6b5903d', result: trouble ? 'failed' : 'applied', started_at: ago(3), finished_at: ago(2.9), files: [], schema_digest: 'ab'.repeat(32) },
    switches: [
      { key: 'capture', on: true, label_en: 'Contact capture: calls and WhatsApp messages counted for the manager board', label_ar: 'التقاط التواصل: احتساب المكالمات ورسائل واتساب للوحة المدير' },
      { key: 'escalation', on: false, value: 'log_only', label_en: 'Manager board alarms tell people (not only logged)', label_ar: 'تنبيهات لوحة المدير تُبلغ الأشخاص (وليست سجلاً فقط)' },
      { key: 'assistant', on: false, value: 'off', label_en: 'WhatsApp assistant replies (its mode in Sales settings)', label_ar: 'ردود مساعد واتساب (وضعه في إعدادات المبيعات)' },
      { key: 'maqsam_incoming', on: null, label_en: 'Maqsam incoming call alerts', label_ar: 'تنبيهات المكالمات الواردة من مقسم' },
      { key: 'file_ai', on: false, label_en: 'File reading by AI', label_ar: 'قراءة الملفات بالذكاء الاصطناعي' },
      { key: 'flag:record_cache', on: false, label_en: 'record_cache', label_ar: 'record_cache' },
    ],
    lines: [{ session_name: 'app_sales', purpose: 'sales', provider: 'waha', label_ar: 'خط المبيعات · نموذج', label_en: 'Sales line · sample', phone_end: '1234',
      pairing_enabled: true, inbound_enabled: true, status: trouble ? 'FAILED' : 'WORKING', down_since: trouble ? ago(5) : null, last_good_at: trouble ? ago(5) : ago(0.1) }],
    channels: [{ channel_key: 'whatsapp', label_en: 'WhatsApp line', label_ar: 'خط واتساب', enabled: true, status: trouble ? 'down' : 'ok', last_ok_at: ago(trouble ? 5 : 0.1), error: trouble ? 'gateway did not answer' : null }],
    jobs: [
      { name: 'app-capture-drain', schedule: '15 seconds', active: true, last_started_at: ago(0.01), last_finished_at: ago(0.01), last_status: 'succeeded', last_message: '1 row', runs_24h: 5755, failures_24h: 0 },
      { name: 'app-ops-tick', schedule: '* * * * *', active: true, last_started_at: ago(0.02), last_finished_at: ago(0.02), last_status: trouble ? 'failed' : 'succeeded', last_message: trouble ? 'ERROR: canceling statement due to statement timeout' : '1 row', runs_24h: 1440, failures_24h: trouble ? 3 : 0 },
      { name: 'app-sales-board-sweep', schedule: '*/5 * * * *', active: true, last_started_at: ago(0.05), last_finished_at: ago(0.05), last_status: 'succeeded', last_message: '1 row', runs_24h: 288, failures_24h: 0 },
    ],
    blocked: trouble ? [
      { key: 'line_down', subject: 'app_sales', since: ago(5), label_en: 'WhatsApp line is down: its automatic messages wait', label_ar: 'خط واتساب متوقف: رسائله الآلية تنتظر' },
      { key: 'job_failed', subject: 'app-ops-tick', since: ago(0.02), label_en: 'Scheduled job failed on its last run', label_ar: 'فشلت المهمة المجدولة في آخر تشغيل' },
      { key: 'release', subject: '20261103T080000Z-b5c0a2d1f50b', since: ago(3), label_en: 'The last release did not finish on this database (failed)', label_ar: 'آخر إصدار لم يكتمل على قاعدة البيانات هذه (failed)' },
    ] : [],
  };
}
installHealthPreview(async () => report());
installVersionPreview(async () => ({ sha: mode === 'trouble' ? 'aaaaaaaaaaaa' : String(__BUILD_VERSION__), deployedAt: ago(3) }));

function Preview() {
  const language = useAppStore((s) => s.language);
  const [, rerender] = useState(0);
  const [key, setKey] = useState(0);
  const flip = (next: Mode) => { mode = next; setKey((k) => k + 1); };
  return (
    <div className="min-h-screen bg-cream">
      <div className="flex gap-2 p-2 text-xs border-b border-sand bg-white">
        <button className="px-2 py-1 border border-sand rounded" onClick={() => { useAppStore.setState({ language: language === 'ar' ? 'en' : 'ar' }); rerender((n) => n + 1); }}>{language === 'ar' ? 'English' : 'العربية'}</button>
        <button className="px-2 py-1 border border-sand rounded" onClick={() => flip('fine')}>{language === 'ar' ? 'شركة سليمة' : 'All in order'}</button>
        <button className="px-2 py-1 border border-sand rounded" onClick={() => flip('trouble')}>{language === 'ar' ? 'شركة فيها مشاكل' : 'With problems'}</button>
      </div>
      <MemoryRouter><HealthPage key={key} /></MemoryRouter>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Preview />);
