/**
 * Company health (Settings → Company health, permission health.view): what runs in this company.
 * The version this screen was built from, the one the server serves and the database's last
 * release; the database's record of its migrations against the ones this build expects; every
 * on/off switch in the code and in the database; the WhatsApp lines, the channels and the
 * scheduled jobs with their last runs; and anything blocked. Read-only: nothing here changes a
 * setting. The database checks the permission (public.app_health); the route guard only hides.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, RefreshCw, ArrowLeft } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useSettingsEmbedded } from '@/pages/Settings/components/settingsEmbed';
import { useAppStore } from '@/stores/appStore';
import { deploymentProjectRef } from '@/lib/isolation/deployment';
import {
  buildFacts, compareMigrations, loadHealth, loadServedVersion, switchesByFile,
  type HealthReport, type ServedVersion,
} from '@/lib/health/report';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { DataList } from '@/components/ui/standard/DataList';
import { PageTop } from '@/components/ui/standard/PageTop';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { LoadingShapes } from '@/components/ui/standard/States';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { formatFull } from '@/components/ui/standard/dates';

const BUILD = typeof __BUILD_VERSION__ === 'string' ? __BUILD_VERSION__ : 'unknown';

function Card({ title, children, tone = 'plain' }: { title: string; children: ReactNode; tone?: 'plain' | 'warn' }) {
  return (
    <section className={`rounded-xl border bg-white p-4 ${tone === 'warn' ? 'border-(--standard-danger-surface)' : 'border-sand'}`}>
      <h2 className="text-xl font-bold text-charcoal mb-3">{title}</h2>
      {children}
    </section>
  );
}

function State({ on, labels }: { on: boolean | null; labels: { on: string; off: string; none: string } }) {
  return <StatusChip tone={on ? 'sand' : 'quiet'}>{on === null ? labels.none : on ? labels.on : labels.off}</StatusChip>;
}

export default function HealthPage() {
  const { language } = useAppStore();
  const navigate = useNavigate();
  const embedded = useSettingsEmbedded();
  const isAr = language === 'ar';
  const narrow = useNarrowScreen();
  const t = useCallback((ar: string, en: string) => (isAr ? ar : en), [isAr]);
  const when = useCallback((iso: string | null | undefined) => {
    if (!iso) return '—';
    const at = new Date(iso);
    return Number.isNaN(at.getTime()) ? '—' : formatFull(at, new Date(), isAr ? 'ar' : 'en');
  }, [isAr]);
  const labels = { on: t('مفعّل', 'On'), off: t('متوقف', 'Off'), none: t('غير موجود هنا', 'Not here') };

  const [report, setReport] = useState<HealthReport | null>(null);
  const [served, setServed] = useState<ServedVersion | null>(null);
  const [servedError, setServedError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [showFiles, setShowFiles] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    setAttempt((n) => n + 1);
    setError(null);
    const [health, version] = await Promise.allSettled([loadHealth(), loadServedVersion()]);
    if (health.status === 'fulfilled') setReport(health.value);
    else {
      setError(t('تعذّر قراءة حالة النظام. أعد المحاولة؛ لا تتغير أي إعدادات من هذه الصفحة.', 'Could not read company health. Try again; this page changes no settings.'));
    }
    if (version.status === 'fulfilled') { setServed(version.value); setServedError(null); }
    else setServedError(t('تعذّر قراءة إصدار الخادم. حدّث الصفحة للمحاولة مرة أخرى.', 'Could not read the server version. Refresh to try again.'));
    setLoading(false);
    return health.status === 'fulfilled';
  }, [t]);
  useEffect(() => { void load(); }, [load]);

  const facts = useMemo(() => buildFacts(), []);
  const migrations = useMemo(() => (report ? compareMigrations(report, facts, deploymentProjectRef() ?? '') : null), [report, facts]);
  const codeSwitches = useMemo(() => switchesByFile(facts.switches), [facts]);

  return (
    <div className="max-w-5xl mx-auto p-4 sm:p-6 space-y-4" dir={isAr ? 'rtl' : 'ltr'}>
      {!embedded && <Button tone="quiet" icon={<ArrowLeft aria-hidden className="rtl:rotate-180" size={18} />} onClick={() => navigate('/settings')}>{t('الإعدادات', 'Settings')}</Button>}
      <PageTop phone={narrow} title={t('حالة النظام', 'Company health')} subtitle={t('ما يعمل في هذه الشركة الآن. للقراءة فقط.', 'What runs in this company now. Read-only.')} />
      <div className="flex justify-end"><IconButton label={t('تحديث', 'Refresh')} icon={<RefreshCw aria-hidden size={18} />} disabled={loading} onClick={() => { void load(); }} /></div>
      {error && <FailureBanner message={error} attempt={attempt} {...(report ? { onClose: () => setError(null) } : { placement: 'in-place' as const })}
        onRetry={async () => { if (!await load()) throw new UserFacingError(t('تعذّر قراءة الحالة. حاول مرة أخرى.', 'Could not read company health. Try again.')); }} />}
      {loading && !report && <LoadingShapes variant="cards" rows={3} label={t('جارٍ قراءة حالة النظام', 'Reading company health')} />}

      {report && migrations && (
        <>
          <Card title={t('ما يحتاج انتباهاً', 'Needs attention')} tone={report.blocked.length ? 'warn' : 'plain'}>
            {report.blocked.length === 0
              ? <p className="flex items-center gap-2 text-lg text-(--standard-success)"><CheckCircle2 size={16} />{t('لا شيء متوقف.', 'Nothing is blocked.')}</p>
              : (
                <ul className="space-y-2">
                  {report.blocked.map((item, i) => (
                    <li key={`${item.key}-${item.subject}-${i}`} className="flex items-start gap-2 text-base">
                      <AlertTriangle size={16} className="text-(--standard-earth) mt-0.5 shrink-0" />
                      <span>
                        <span className="text-charcoal">{isAr ? item.label_ar : item.label_en}</span>
                        {item.subject && <span className="[font-family:var(--standard-font-family)] text-sm text-(--standard-earth)"> · {item.subject}</span>}
                        {item.since && <span className="text-sm text-(--standard-earth)"> · {t('منذ', 'since')} {when(item.since)}</span>}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
          </Card>

          <Card title={t('الإصدار', 'Version')}>
            <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-base">
              <div><dt className="text-base text-(--standard-earth)">{t('هذه الشاشة بُنيت من', 'This screen was built from')}</dt><dd className="[font-family:var(--standard-font-family)]">{BUILD}</dd></div>
              <div>
                <dt className="text-base text-(--standard-earth)">{t('الخادم يقدّم الآن', 'The server serves now')}</dt>
                <dd className="[font-family:var(--standard-font-family)]">{served?.sha ?? '—'}{served && served.sha !== BUILD && <span className="ms-2 text-sm text-(--standard-earth) [font-family:var(--standard-font-family)]">{t('يختلف: أعد التحميل', 'differs: reload')}</span>}</dd>
                {servedError && <dd className="text-lg text-(--standard-danger)">{servedError}</dd>}
              </div>
              <div>
                <dt className="text-base text-(--standard-earth)">{t('آخر إصدار على قاعدة البيانات', 'Last release on the database')}</dt>
                <dd className="[font-family:var(--standard-font-family)]">{report.last_release?.sha?.slice(0, 12) ?? '—'}</dd>
                {report.last_release && <dd className="text-sm text-(--standard-earth)">{report.last_release.result} · {when(report.last_release.finished_at ?? report.last_release.started_at)}</dd>}
              </div>
            </dl>
          </Card>

          <Card title={t('تحديثات قاعدة البيانات', 'Database updates')} tone={migrations.missing.length || migrations.unknown.length || migrations.changed.some((c) => !c.reviewed) ? 'warn' : 'plain'}>
            <p className="text-lg text-charcoal">
              {migrations.recorded === null
                ? t('قاعدة البيانات لا تحتفظ بسجل لتحديثاتها.', 'The database keeps no record of its updates.')
                : t(`${migrations.matching} من ${migrations.expected} مطبّقة كما يتوقع هذا الإصدار`, `${migrations.matching} of ${migrations.expected} applied as this build expects`)}
              {report.migrations.last_applied_at && <span className="text-sm text-(--standard-earth)"> · {t('آخر تطبيق', 'last applied')} {when(report.migrations.last_applied_at)}</span>}
            </p>
            {migrations.missing.length > 0 && <FileList title={t('ينتظر التطبيق', 'Not applied yet')} files={migrations.missing} tone="warn" />}
            {migrations.unknown.length > 0 && <FileList title={t('مطبّق لكن هذا الإصدار لا يعرفه', 'Applied, but this build does not have it')} files={migrations.unknown} tone="warn" />}
            {migrations.changed.length > 0 && (
              <FileList title={t('طُبّق بصيغة مختلفة عن ملف اليوم', 'Applied in another form than today\'s file')} tone="warn"
                files={migrations.changed.map((c) => (c.reviewed ? `${c.file} · ${t('مراجَع', 'reviewed')}` : c.file))} />
            )}
            <Button tone="quiet" onClick={() => setShowFiles((v) => !v)} className="mt-3">
              {showFiles ? t('إخفاء كل الملفات', 'Hide every file') : t('عرض كل الملفات', 'Show every file')}
            </Button>
            {showFiles && <FileList title={t('السجل', 'The record')} files={report.migrations.files.map((m) => `${m.file} · ${m.sha256.slice(0, 12)} · ${when(m.applied_at)}`)} />}
          </Card>

          <Card title={t('المفاتيح في قاعدة البيانات', 'Switches in the database')}>
            <ul className="divide-y divide-sand/60">
              {report.switches.map((s) => (
                <li key={s.key} className="flex items-center justify-between gap-3 py-1.5 text-base">
                  <span className="text-charcoal">{isAr ? s.label_ar : s.label_en}{s.value && <span className="ms-2 [font-family:var(--standard-font-family)] text-sm text-(--standard-earth)">{s.value}</span>}</span>
                  <State on={s.on} labels={labels} />
                </li>
              ))}
            </ul>
          </Card>

          <Card title={t('المفاتيح في الكود (هذا الإصدار)', 'Switches in the code (this build)')}>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {codeSwitches.map(([file, entries]) => (
                <div key={file}>
                  <h3 className="[font-family:var(--standard-font-family)] text-sm text-(--standard-earth) mb-1">config/{file}.json</h3>
                  <ul className="space-y-1">
                    {entries.map(([key, on]) => (
                      <li key={key} className="flex items-center justify-between gap-2 text-base"><span className="[font-family:var(--standard-font-family)] text-(--standard-earth) break-all">{key}</span><State on={on} labels={labels} /></li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
            <p className="mt-3 text-lg text-(--standard-earth)">{t('مفاتيح بيئة الخادم لا تظهر هنا.', 'Switches set in the server\'s environment do not show here.')}</p>
          </Card>

          <Card title={t('خطوط واتساب', 'WhatsApp lines')}>
            {report.lines.length === 0
              ? <p className="text-lg text-(--standard-earth)">{t('لا توجد خطوط في هذه الشركة.', 'This company has no lines.')}</p>
              : (
                <DataList rows={report.lines.map((line) => ({ ...line, id: line.session_name }))} columns={[
                  { key: 'line', label: t('الخط', 'Line'), kind: 'text', primary: true, phone: 'title',
                    value: (line) => (isAr ? line.label_ar : line.label_en) || line.session_name,
                    render: (line) => <span>{(isAr ? line.label_ar : line.label_en) || line.session_name}<span className="block text-(--standard-earth)">{line.purpose ?? '—'}{line.phone_end && <bdi dir="ltr"> · …{line.phone_end}</bdi>}</span></span> },
                  { key: 'status', label: t('الحالة', 'State'), kind: 'text', phone: 'fact',
                    render: (line) => line.down_since ? <span className="text-(--standard-danger)">{t('متوقف منذ', 'Down since')} {when(line.down_since)}</span> : line.status ?? t('لم تُرصد بعد', 'Not seen yet') },
                  { key: 'inbound_enabled', label: t('الاستقبال', 'Inbound'), kind: 'text', phone: 'fact', render: (line) => <State on={line.inbound_enabled} labels={labels} /> },
                  { key: 'last_good_at', label: t('آخر عمل سليم', 'Last working'), kind: 'text', phone: 'fact', render: (line) => when(line.last_good_at) },
                ]} />
              )}
            {report.channels.length > 0 && (
              <ul className="mt-3 space-y-1">
                {report.channels.map((c) => (
                  <li key={c.channel_key} className="flex items-center justify-between gap-2 text-base">
                    <span>{isAr ? c.label_ar : c.label_en}{c.error && <span className="text-(--standard-danger)"> · {c.error}</span>}</span>
                    <span className="[font-family:var(--standard-font-family)] text-(--standard-earth)">{c.enabled ? (c.status ?? '—') : labels.off} · {when(c.last_ok_at)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title={t('المهام المجدولة', 'Scheduled jobs')}>
            {report.jobs === null
              ? <p className="text-lg text-(--standard-earth)">{t('لا يوجد مُجدول في قاعدة البيانات هذه.', 'This database has no scheduler.')}</p>
              : report.jobs.length === 0
                ? <p className="text-lg text-(--standard-earth)">{t('لا توجد مهام مجدولة.', 'No scheduled jobs.')}</p>
                : (
                  <DataList rows={report.jobs.map((job) => ({ ...job, id: job.name }))} columns={[
                    { key: 'name', label: t('المهمة', 'Job'), kind: 'text', primary: true, phone: 'title', render: (job) => <bdi dir="ltr" className="break-all">{job.name}</bdi> },
                    { key: 'schedule', label: t('الجدول', 'Schedule'), kind: 'text', phone: 'fact', render: (job) => <bdi dir="ltr">{job.schedule}</bdi> },
                    { key: 'active', label: t('الحالة', 'State'), kind: 'text', phone: 'fact', render: (job) => <State on={job.active} labels={labels} /> },
                    { key: 'last_started_at', label: t('آخر تشغيل', 'Last run'), kind: 'text', phone: 'fact', render: (job) => <span>
                      <span className={job.last_status === 'failed' ? 'text-(--standard-danger)' : 'text-(--standard-earth)'}>{job.last_status ?? t('لا تشغيل حديث', 'No recent run')}</span>
                      {' · '}{when(job.last_started_at)}{job.last_status === 'failed' && job.last_message && <span className="block break-all text-(--standard-danger)">{job.last_message}</span>}
                    </span> },
                    { key: 'runs_24h', label: t('آخر 24 ساعة', 'Last 24 hours'), kind: 'number', phone: 'number', render: (job) => t(`${job.runs_24h} تشغيل · ${job.failures_24h} فشل`, `${job.runs_24h} runs · ${job.failures_24h} failed`) },
                  ]} />
                )}
          </Card>
          <p className="text-lg text-(--standard-earth)">{t('قُرئ في', 'Read at')} {when(report.generated_at)}</p>
        </>
      )}
    </div>
  );
}

function FileList({ title, files, tone = 'plain' }: { title: string; files: string[]; tone?: 'plain' | 'warn' }) {
  return (
    <div className="mt-3">
      <h3 className={`text-base font-bold mb-1 ${tone === 'warn' ? 'text-(--standard-earth)' : 'text-(--standard-earth)'}`}>{title} ({files.length})</h3>
      <ul className="max-h-64 overflow-y-auto rounded-lg border border-sand/60 bg-cream/60 p-2 space-y-0.5">
        {files.map((file) => <li key={file} className="[font-family:var(--standard-font-family)] text-sm text-(--standard-earth) break-all">{file}</li>)}
      </ul>
    </div>
  );
}
