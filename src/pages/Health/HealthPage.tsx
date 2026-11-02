/**
 * Company health (Settings → Company health, permission health.view): what runs in this company.
 * The version this screen was built from, the one the server serves and the database's last
 * release; the database's record of its migrations against the ones this build expects; every
 * on/off switch in the code and in the database; the WhatsApp lines, the channels and the
 * scheduled jobs with their last runs; and anything blocked. Read-only: nothing here changes a
 * setting. The database checks the permission (public.app_health); the route guard only hides.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Activity, AlertTriangle, CheckCircle2, Loader2, RefreshCw } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { deploymentProjectRef } from '@/lib/isolation/deployment';
import {
  buildFacts, compareMigrations, loadHealth, loadServedVersion, switchesByFile,
  type HealthReport, type ServedVersion,
} from '@/lib/health/report';
import BackToSettings from '@/pages/Settings/components/BackToSettings';

const LOCALE = (isAr: boolean) => (isAr ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB');
const BUILD = typeof __BUILD_VERSION__ === 'string' ? __BUILD_VERSION__ : 'unknown';

function Card({ title, children, tone = 'plain' }: { title: string; children: ReactNode; tone?: 'plain' | 'warn' }) {
  return (
    <section className={`rounded-xl border bg-white p-4 ${tone === 'warn' ? 'border-amber-300' : 'border-sand'}`}>
      <h2 className="text-sm font-semibold text-charcoal mb-3">{title}</h2>
      {children}
    </section>
  );
}

function State({ on, labels }: { on: boolean | null; labels: { on: string; off: string; none: string } }) {
  if (on === null) return <span className="text-[11px] px-2 py-0.5 rounded-full border border-dashed border-sand text-charcoal/50">{labels.none}</span>;
  return on
    ? <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">{labels.on}</span>
    : <span className="text-[11px] px-2 py-0.5 rounded-full bg-charcoal/5 text-charcoal/60 border border-sand">{labels.off}</span>;
}

export default function HealthPage() {
  const { language, addToast } = useAppStore();
  const isAr = language === 'ar';
  const t = useCallback((ar: string, en: string) => (isAr ? ar : en), [isAr]);
  const when = useCallback((iso: string | null | undefined) => {
    if (!iso) return '—';
    const at = new Date(iso);
    return Number.isNaN(at.getTime()) ? iso : at.toLocaleString(LOCALE(isAr), { timeZone: 'Asia/Riyadh', dateStyle: 'medium', timeStyle: 'short' });
  }, [isAr]);
  const labels = { on: t('مفعّل', 'On'), off: t('متوقف', 'Off'), none: t('غير موجود هنا', 'Not here') };

  const [report, setReport] = useState<HealthReport | null>(null);
  const [served, setServed] = useState<ServedVersion | null>(null);
  const [servedError, setServedError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [showFiles, setShowFiles] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [health, version] = await Promise.allSettled([loadHealth(), loadServedVersion()]);
    if (health.status === 'fulfilled') setReport(health.value);
    else {
      const message = health.reason instanceof Error ? health.reason.message : String(health.reason);
      setError(message);
      addToast(message, 'error');
    }
    if (version.status === 'fulfilled') { setServed(version.value); setServedError(null); }
    else setServedError(version.reason instanceof Error ? version.reason.message : String(version.reason));
    setLoading(false);
  }, [addToast]);
  useEffect(() => { void load(); }, [load]);

  const facts = useMemo(() => buildFacts(), []);
  const migrations = useMemo(() => (report ? compareMigrations(report, facts, deploymentProjectRef() ?? '') : null), [report, facts]);
  const codeSwitches = useMemo(() => switchesByFile(facts.switches), [facts]);

  return (
    <div className="max-w-5xl mx-auto p-4 sm:p-6 space-y-4" dir={isAr ? 'rtl' : 'ltr'}>
      <BackToSettings />
      <header className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Activity size={20} className="text-copper" />
          <div>
            <h1 className="text-lg font-semibold text-charcoal">{t('حالة النظام', 'Company health')}</h1>
            <p className="text-xs text-charcoal/50">{t('ما يعمل في هذه الشركة الآن. للقراءة فقط.', 'What runs in this company now. Read-only.')}</p>
          </div>
        </div>
        <button onClick={() => void load()} disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-sand bg-white text-xs text-charcoal hover:border-copper disabled:opacity-50">
          {loading ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
          <span>{t('تحديث', 'Refresh')}</span>
        </button>
      </header>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800" role="alert">
          {t('تعذّر قراءة حالة النظام: ', 'Could not read company health: ')}{error}
        </div>
      )}
      {loading && !report && <div className="flex items-center gap-2 text-sm text-charcoal/60"><Loader2 size={16} className="animate-spin" />{t('جارٍ القراءة…', 'Reading…')}</div>}

      {report && migrations && (
        <>
          <Card title={t('ما يحتاج انتباهاً', 'Needs attention')} tone={report.blocked.length ? 'warn' : 'plain'}>
            {report.blocked.length === 0
              ? <p className="flex items-center gap-2 text-sm text-emerald-700"><CheckCircle2 size={16} />{t('لا شيء متوقف.', 'Nothing is blocked.')}</p>
              : (
                <ul className="space-y-2">
                  {report.blocked.map((item, i) => (
                    <li key={`${item.key}-${item.subject}-${i}`} className="flex items-start gap-2 text-sm">
                      <AlertTriangle size={16} className="text-amber-600 mt-0.5 shrink-0" />
                      <span>
                        <span className="text-charcoal">{isAr ? item.label_ar : item.label_en}</span>
                        {item.subject && <span className="font-mono text-xs text-charcoal/60"> · {item.subject}</span>}
                        {item.since && <span className="text-xs text-charcoal/50"> · {t('منذ', 'since')} {when(item.since)}</span>}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
          </Card>

          <Card title={t('الإصدار', 'Version')}>
            <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
              <div><dt className="text-xs text-charcoal/50">{t('هذه الشاشة بُنيت من', 'This screen was built from')}</dt><dd className="font-mono">{BUILD}</dd></div>
              <div>
                <dt className="text-xs text-charcoal/50">{t('الخادم يقدّم الآن', 'The server serves now')}</dt>
                <dd className="font-mono">{served?.sha ?? '—'}{served && served.sha !== BUILD && <span className="ms-2 text-xs text-amber-700 font-sans">{t('يختلف: أعد التحميل', 'differs: reload')}</span>}</dd>
                {servedError && <dd className="text-xs text-rose-700">{servedError}</dd>}
              </div>
              <div>
                <dt className="text-xs text-charcoal/50">{t('آخر إصدار على قاعدة البيانات', 'Last release on the database')}</dt>
                <dd className="font-mono">{report.last_release?.sha?.slice(0, 12) ?? '—'}</dd>
                {report.last_release && <dd className="text-xs text-charcoal/60">{report.last_release.result} · {when(report.last_release.finished_at ?? report.last_release.started_at)}</dd>}
              </div>
            </dl>
          </Card>

          <Card title={t('تحديثات قاعدة البيانات', 'Database updates')} tone={migrations.missing.length || migrations.unknown.length || migrations.changed.some((c) => !c.reviewed) ? 'warn' : 'plain'}>
            <p className="text-sm text-charcoal">
              {migrations.recorded === null
                ? t('قاعدة البيانات لا تحتفظ بسجل لتحديثاتها.', 'The database keeps no record of its updates.')
                : t(`${migrations.matching} من ${migrations.expected} مطبّقة كما يتوقع هذا الإصدار`, `${migrations.matching} of ${migrations.expected} applied as this build expects`)}
              {report.migrations.last_applied_at && <span className="text-xs text-charcoal/50"> · {t('آخر تطبيق', 'last applied')} {when(report.migrations.last_applied_at)}</span>}
            </p>
            {migrations.missing.length > 0 && <FileList title={t('ينتظر التطبيق', 'Not applied yet')} files={migrations.missing} tone="warn" />}
            {migrations.unknown.length > 0 && <FileList title={t('مطبّق لكن هذا الإصدار لا يعرفه', 'Applied, but this build does not have it')} files={migrations.unknown} tone="warn" />}
            {migrations.changed.length > 0 && (
              <FileList title={t('طُبّق بصيغة مختلفة عن ملف اليوم', 'Applied in another form than today\'s file')} tone="warn"
                files={migrations.changed.map((c) => (c.reviewed ? `${c.file} · ${t('مراجَع', 'reviewed')}` : c.file))} />
            )}
            <button onClick={() => setShowFiles((v) => !v)} className="mt-3 text-xs text-copper hover:underline">
              {showFiles ? t('إخفاء كل الملفات', 'Hide every file') : t('عرض كل الملفات', 'Show every file')}
            </button>
            {showFiles && <FileList title={t('السجل', 'The record')} files={report.migrations.files.map((m) => `${m.file} · ${m.sha256.slice(0, 12)} · ${when(m.applied_at)}`)} />}
          </Card>

          <Card title={t('المفاتيح في قاعدة البيانات', 'Switches in the database')}>
            <ul className="divide-y divide-sand/60">
              {report.switches.map((s) => (
                <li key={s.key} className="flex items-center justify-between gap-3 py-1.5 text-sm">
                  <span className="text-charcoal">{isAr ? s.label_ar : s.label_en}{s.value && <span className="ms-2 font-mono text-xs text-charcoal/50">{s.value}</span>}</span>
                  <State on={s.on} labels={labels} />
                </li>
              ))}
            </ul>
          </Card>

          <Card title={t('المفاتيح في الكود (هذا الإصدار)', 'Switches in the code (this build)')}>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {codeSwitches.map(([file, entries]) => (
                <div key={file}>
                  <h3 className="font-mono text-xs text-charcoal/60 mb-1">config/{file}.json</h3>
                  <ul className="space-y-1">
                    {entries.map(([key, on]) => (
                      <li key={key} className="flex items-center justify-between gap-2 text-xs"><span className="font-mono text-charcoal/80 break-all">{key}</span><State on={on} labels={labels} /></li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
            <p className="mt-3 text-xs text-charcoal/50">{t('مفاتيح بيئة الخادم لا تظهر هنا.', 'Switches set in the server\'s environment do not show here.')}</p>
          </Card>

          <Card title={t('خطوط واتساب', 'WhatsApp lines')}>
            {report.lines.length === 0
              ? <p className="text-sm text-charcoal/60">{t('لا توجد خطوط في هذه الشركة.', 'This company has no lines.')}</p>
              : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead><tr className="text-xs text-charcoal/50 text-start">
                      <th className="py-1 text-start font-normal">{t('الخط', 'Line')}</th><th className="py-1 text-start font-normal">{t('الحالة', 'State')}</th>
                      <th className="py-1 text-start font-normal">{t('الاستقبال', 'Inbound')}</th><th className="py-1 text-start font-normal">{t('آخر عمل سليم', 'Last working')}</th>
                    </tr></thead>
                    <tbody>
                      {report.lines.map((line) => (
                        <tr key={line.session_name} className="border-t border-sand/60">
                          <td className="py-1.5">{(isAr ? line.label_ar : line.label_en) || line.session_name}<span className="font-mono text-xs text-charcoal/50"> · {line.purpose ?? '—'}{line.phone_end && ` · …${line.phone_end}`}</span></td>
                          <td className="py-1.5">
                            {line.down_since
                              ? <span className="text-rose-700">{t('متوقف منذ', 'Down since')} {when(line.down_since)}</span>
                              : <span className="font-mono text-xs">{line.status ?? t('لم تُرصد بعد', 'Not seen yet')}</span>}
                          </td>
                          <td className="py-1.5"><State on={line.inbound_enabled} labels={labels} /></td>
                          <td className="py-1.5 text-xs text-charcoal/60">{when(line.last_good_at)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            {report.channels.length > 0 && (
              <ul className="mt-3 space-y-1">
                {report.channels.map((c) => (
                  <li key={c.channel_key} className="flex items-center justify-between gap-2 text-xs">
                    <span>{isAr ? c.label_ar : c.label_en}{c.error && <span className="text-rose-700"> · {c.error}</span>}</span>
                    <span className="font-mono text-charcoal/60">{c.enabled ? (c.status ?? '—') : labels.off} · {when(c.last_ok_at)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title={t('المهام المجدولة', 'Scheduled jobs')}>
            {report.jobs === null
              ? <p className="text-sm text-charcoal/60">{t('لا يوجد مُجدول في قاعدة البيانات هذه.', 'This database has no scheduler.')}</p>
              : report.jobs.length === 0
                ? <p className="text-sm text-charcoal/60">{t('لا توجد مهام مجدولة.', 'No scheduled jobs.')}</p>
                : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead><tr className="text-xs text-charcoal/50">
                        <th className="py-1 text-start font-normal">{t('المهمة', 'Job')}</th><th className="py-1 text-start font-normal">{t('الجدول', 'Schedule')}</th>
                        <th className="py-1 text-start font-normal">{t('الحالة', 'State')}</th><th className="py-1 text-start font-normal">{t('آخر تشغيل', 'Last run')}</th>
                        <th className="py-1 text-start font-normal">{t('آخر ٢٤ ساعة', 'Last 24 hours')}</th>
                      </tr></thead>
                      <tbody>
                        {report.jobs.map((job) => (
                          <tr key={job.name} className="border-t border-sand/60">
                            <td className="py-1.5 font-mono text-xs">{job.name}</td>
                            <td className="py-1.5 font-mono text-xs text-charcoal/60">{job.schedule}</td>
                            <td className="py-1.5"><State on={job.active} labels={labels} /></td>
                            <td className="py-1.5 text-xs">
                              <span className={job.last_status === 'failed' ? 'text-rose-700' : 'text-charcoal/70'}>{job.last_status ?? t('لا تشغيل حديث', 'no recent run')}</span>
                              <span className="text-charcoal/50"> · {when(job.last_started_at)}</span>
                              {job.last_status === 'failed' && job.last_message && <div className="text-rose-700 break-all">{job.last_message}</div>}
                            </td>
                            <td className="py-1.5 text-xs text-charcoal/60">{t(`${job.runs_24h} تشغيل · ${job.failures_24h} فشل`, `${job.runs_24h} runs · ${job.failures_24h} failed`)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
          </Card>
          <p className="text-xs text-charcoal/40">{t('قُرئ في', 'Read at')} {when(report.generated_at)}</p>
        </>
      )}
    </div>
  );
}

function FileList({ title, files, tone = 'plain' }: { title: string; files: string[]; tone?: 'plain' | 'warn' }) {
  return (
    <div className="mt-3">
      <h3 className={`text-xs mb-1 ${tone === 'warn' ? 'text-amber-700' : 'text-charcoal/60'}`}>{title} ({files.length})</h3>
      <ul className="max-h-64 overflow-y-auto rounded-lg border border-sand/60 bg-cream/60 p-2 space-y-0.5">
        {files.map((file) => <li key={file} className="font-mono text-[11px] text-charcoal/80 break-all">{file}</li>)}
      </ul>
    </div>
  );
}
