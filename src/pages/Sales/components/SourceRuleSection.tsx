/**
 * Sales settings → Selling → «مصدر العميل»: whether «كيف عرفت عنا؟» is required when a client is added, and whether an
 * exhibition, billboard or ad answer also asks which campaign (docs/marketing/results.md). Changing it needs Sales
 * `clients.source_rule`; the database refuses anyone else. A client an ad made needs no answer: the ad is its source.
 */
import { useEffect, useState } from 'react';
import { Switch } from '@/components/ui/standard/Field';
import { FailedState, LoadingShapes } from '@/components/ui/standard/States';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { marketingResultsApi, type SourceSettings } from '@/lib/marketingResults';
import { forgetSourceRule } from './HeardAboutQuestion';

export function SourceRuleSection() {
  const ar = useStandardLanguage() === 'ar';
  const t = (a: string, e: string) => (ar ? a : e);
  const [settings, setSettings] = useState<SourceSettings | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let on = true;
    setFailed(false);
    marketingResultsApi.sourceSettings().then((s) => { if (on) setSettings(s); }, () => { if (on) setFailed(true); });
    return () => { on = false; };
  }, [tick]);
  if (failed) return <FailedState message={t('تعذّر تحميل إعداد مصدر العميل.', 'The client source setting could not be loaded.')} onRetry={() => setTick((n) => n + 1)} />;
  if (!settings) return <LoadingShapes variant="list" />;
  const save = async (patch: Partial<Pick<SourceSettings, 'required' | 'ask_campaign'>>) => {
    setBusy(true); setError('');
    try { setSettings(await marketingResultsApi.saveSourceSettings(patch)); forgetSourceRule(); }
    catch { setError(t('تعذّر الحفظ. حاول مرة أخرى.', 'It could not be saved. Try again.')); }
    finally { setBusy(false); }
  };
  const noChange = !settings.can_change;
  return (
    <div className="flex flex-col gap-3">
      <p className="settings-std__desc">{t(
        'السؤال «كيف عرفت عنا؟» يظهر عند إضافة عميل يدويًا أو من محادثة أو من زيارة. إجابته تبني تقارير المصادر في التسويق، فإن لم تُسجَّل ظهر المصدر «غير مسجّل».',
        'The question «How did you hear about us?» shows when a client is added by hand, from a chat or from a visit. Its answer builds the source reports in Marketing; without it the source shows as «Not recorded».')}</p>
      <Switch label={t('الإجابة مطلوبة', 'The answer is required')} checked={settings.required} disabled={busy || noChange}
        description={t('لا يُحفظ العميل الجديد حتى يُختار ما قاله.', 'A new client is not saved until what they said is chosen.')}
        onChange={(on) => void save({ required: on })} />
      <Switch label={t('اسأل عن الحملة', 'Ask which campaign')} checked={settings.ask_campaign} disabled={busy || noChange}
        description={t('إن قال معرضًا أو لوحة أو إعلانًا، يُسأل عن الحملة فتُحسب نتيجته لها.', 'For an exhibition, billboard or ad, the campaign is asked, so the client counts for it.')}
        onChange={(on) => void save({ ask_campaign: on })} />
      {noChange && <p className="settings-std__desc">{t('تغييره يحتاج صلاحية «تحديد ما إذا كان تسجيل مصدر العميل الجديد إلزاميًا» في أدوار المبيعات.', 'Changing it needs the Sales role permission «Choose whether a new client’s source must be recorded».')}</p>}
      {error && <p role="alert" className="lz-banner">{error}</p>}
    </div>
  );
}
