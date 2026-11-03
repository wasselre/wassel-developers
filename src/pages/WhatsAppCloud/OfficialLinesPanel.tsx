// Settings → WhatsApp → Official lines: numbers on Meta's official platform. A line is saved
// with Meta's two ids, opened, then checked with Meta: only when Meta's number is the
// registered phone does it take part in messages (docs/whatsapp/official-platform.md).
import { useEffect, useState } from 'react';
import { BadgeCheck, Plus, RefreshCw, Save, ShieldAlert } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useHas } from '@/lib/access/useAccess';
import { setWhatsAppPairing } from '@/lib/whatsappSetup/client';
import { normalizeWhatsAppPhone, validOwnSession } from '@/lib/whatsappSetup/config';
import { checkCloudLine, cloudCapability, loadCloudLines, saveCloudLine, type CloudLineDraft } from '@/lib/whatsappCloud/client';
import { Button, Empty, Field, Panel, inputClass } from '@/pages/Settings/Workspaces/ui';
import { messagingLimitLabel, nameStatusLabel, qualityLabel } from './format';

function emptyLine(existing: CloudLineDraft[]): CloudLineDraft {
  const taken = new Set(existing.map((l) => l.session_name));
  let n = 1;
  while (taken.has(n === 1 ? 'app_official' : `app_official_${n}`)) n += 1;
  return {
    session_name: n === 1 ? 'app_official' : `app_official_${n}`,
    expected_phone: null, purpose: 'sales', label_ar: 'الخط الرسمي', label_en: 'Official line',
    pairing_enabled: false, inbound_enabled: false, version: 0, provider: 'meta_cloud',
    phone_number_id: '', waba_id: '', cloud: null,
  };
}

export default function OfficialLinesPanel() {
  const ar = useAppStore((s) => s.language === 'ar');
  const canConnect = useHas('technical', 'connections.manage');
  const capability = cloudCapability();
  const live = capability.inboundEnabled || capability.sendingEnabled;
  const [lines, setLines] = useState<CloudLineDraft[]>([]);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void loadCloudLines()
      .then((rows) => { if (alive) { setLines(rows); setReady(true); } })
      .catch((err: unknown) => { if (alive) setError(err instanceof Error ? err.message : String(err)); });
    return () => { alive = false; };
  }, []);

  const change = (index: number, patch: Partial<CloudLineDraft>) => setLines((rows) => rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  const run = async (index: number, step: () => Promise<CloudLineDraft>, done: string) => {
    const line = lines[index];
    if (!line) return;
    setBusy(line.session_name); setError(null); setNotice(null);
    try {
      const saved = await step();
      setLines((rows) => rows.map((row, i) => (i === index ? { ...row, ...saved } : row)));
      setNotice(done);
      void useAppStore.getState().loadWhatsAppNumbers().catch((err: unknown) => console.error('[whatsapp-cloud] device list refresh failed:', err));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };
  const save = (index: number) => {
    const line = lines[index];
    if (!line) return;
    if (!validOwnSession(line.session_name)) { setError(ar ? 'اسم الخط يبدأ بـ app_ ثم حروف إنجليزية صغيرة أو أرقام.' : 'The line name starts with app_ then lowercase letters, digits or underscores.'); return; }
    let phone: string | null;
    try { phone = normalizeWhatsAppPhone(line.expected_phone ?? ''); } catch { phone = null; }
    if (!phone) { setError(ar ? 'أدخل رقم الخط مع رمز الدولة.' : 'Enter the line\'s number with its country code.'); return; }
    void run(index, () => saveCloudLine({ ...line, expected_phone: phone }), ar ? 'حُفظ الخط. افتحه ثم تحقق منه مع ميتا.' : 'Line saved. Open it, then check it with Meta.');
  };

  const t = (enText: string, arText: string) => (ar ? arText : enText);
  return (
    <section className="max-w-5xl space-y-4" dir={ar ? 'rtl' : 'ltr'} aria-label="Official WhatsApp lines">
      <Panel
        title={t('Official lines on Meta\'s platform', 'الخطوط الرسمية على منصة ميتا')}
        hint={t('A new number only. A number linked to the cloud phone today must never be added here: moving it unlinks the gateway.',
          'رقم جديد فقط. لا يضاف هنا أي رقم مربوط بالهاتف السحابي اليوم، فنقله يفصل البوابة.')}
      >
        {!live && (
          <p role="status" className="mb-4 flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
            <ShieldAlert size={16} className="mt-0.5 shrink-0" />
            {t('Official lines are switched off in this deployment. Lines can be prepared; checking with Meta, sending and receiving wait for the switch.',
              'الخطوط الرسمية متوقفة في هذا النشر. يمكن تجهيز الخطوط، ويبقى التحقق مع ميتا والإرسال والاستقبال بانتظار التفعيل.')}
          </p>
        )}
        {error && <p role="alert" className="mb-3 rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        {notice && <p role="status" className="mb-3 rounded-xl bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
        {ready && lines.length === 0 && <Empty>{t('No official line yet.', 'لا يوجد خط رسمي بعد.')}</Empty>}
        <div className="space-y-4">
          {lines.map((line, index) => {
            const locked = line.pairing_enabled;
            const status = line.inbound_enabled ? t('Active', 'مفعّل') : line.pairing_enabled ? t('Open, not checked', 'مفتوح وبانتظار التحقق') : t('Closed', 'مغلق');
            return (
              <div key={line.session_name + index} className="rounded-2xl border border-sand/70 p-4">
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  <h4 className="font-bold">{(ar ? line.label_ar : line.label_en) || line.session_name}</h4>
                  <span className={`rounded-full px-2 py-0.5 text-xs ${line.inbound_enabled ? 'bg-green-100 text-green-800' : 'bg-stone-100 text-charcoal/70'}`}>{status}</span>
                  {line.cloud?.verified_name && <span className="flex items-center gap-1 text-xs text-charcoal/70"><BadgeCheck size={14} />{line.cloud.verified_name}</span>}
                </div>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  <Field label={t('Line name', 'اسم الخط')}><input dir="ltr" className={inputClass} value={line.session_name} disabled={line.version > 0} onChange={(e) => change(index, { session_name: e.target.value })} /></Field>
                  <Field label={t('Phone number', 'رقم الهاتف')}><input dir="ltr" type="tel" className={inputClass} value={line.expected_phone ?? ''} disabled={locked} onChange={(e) => change(index, { expected_phone: e.target.value || null })} /></Field>
                  <Field label={t('Arabic label', 'الاسم بالعربية')}><input className={inputClass} maxLength={120} value={line.label_ar} disabled={locked} onChange={(e) => change(index, { label_ar: e.target.value })} /></Field>
                  <Field label={t('English label', 'الاسم بالإنجليزية')}><input className={inputClass} maxLength={120} value={line.label_en} disabled={locked} onChange={(e) => change(index, { label_en: e.target.value })} /></Field>
                  <Field label={t('Meta phone number id', 'معرّف الرقم لدى ميتا')}><input dir="ltr" inputMode="numeric" className={inputClass} value={line.phone_number_id} disabled={locked} onChange={(e) => change(index, { phone_number_id: e.target.value.replace(/\D/g, '') })} /></Field>
                  <Field label={t('WhatsApp account id', 'معرّف حساب واتساب')}><input dir="ltr" inputMode="numeric" className={inputClass} value={line.waba_id} disabled={locked} onChange={(e) => change(index, { waba_id: e.target.value.replace(/\D/g, '') })} /></Field>
                  <Field label={t('Used for', 'الاستخدام')}>
                    <select className={inputClass} value={line.purpose} disabled={locked} onChange={(e) => change(index, { purpose: e.target.value as CloudLineDraft['purpose'] })}>
                      <option value="sales">{t('Sales and customers', 'المبيعات والعملاء')}</option>
                      <option value="operations">{t('Internal operations', 'التواصل التشغيلي الداخلي')}</option>
                    </select>
                  </Field>
                </div>
                {line.cloud?.checked_at && (
                  <dl className="mt-3 grid grid-cols-2 gap-2 text-xs text-charcoal/70 md:grid-cols-4">
                    <div><dt className="font-semibold">{t('Name review', 'مراجعة الاسم')}</dt><dd>{nameStatusLabel(line.cloud.name_status, ar)}</dd></div>
                    <div><dt className="font-semibold">{t('Quality', 'الجودة')}</dt><dd>{qualityLabel(line.cloud.quality_rating, ar)}</dd></div>
                    <div><dt className="font-semibold">{t('Daily limit', 'الحد اليومي')}</dt><dd>{messagingLimitLabel(line.cloud.messaging_limit, ar)}</dd></div>
                    <div><dt className="font-semibold">{t('Checked', 'آخر تحقق')}</dt><dd>{new Date(line.cloud.checked_at).toLocaleString(ar ? 'ar-SA' : 'en-GB', { timeZone: 'Asia/Riyadh' })}</dd></div>
                  </dl>
                )}
                {canConnect && (
                  <div className="mt-4 flex flex-wrap gap-2">
                    {!locked && <Button disabled={!!busy} onClick={() => save(index)}><Save size={15} />{t('Save', 'حفظ')}</Button>}
                    {!locked && line.version > 0 && (
                      <Button tone="secondary" disabled={!!busy} onClick={() => void run(index, async () => ({ ...line, ...(await setWhatsAppPairing(line, true)) }), t('The line is open. Check it with Meta to activate it.', 'فُتح الخط. تحقق منه مع ميتا لتفعيله.'))}>
                        {t('Open the line', 'فتح الخط')}
                      </Button>
                    )}
                    {locked && (
                      <Button disabled={!!busy || !live} onClick={() => void run(index, () => checkCloudLine(line.session_name), t('Meta confirmed the number. The line is active.', 'أكدت ميتا الرقم، والخط مفعّل.'))}>
                        <RefreshCw size={15} />{line.inbound_enabled ? t('Check again with Meta', 'إعادة التحقق مع ميتا') : t('Check with Meta and activate', 'التحقق مع ميتا والتفعيل')}
                      </Button>
                    )}
                    {locked && (
                      <Button tone="secondary" disabled={!!busy} onClick={() => void run(index, async () => ({ ...line, ...(await setWhatsAppPairing(line, false)) }), t('The line is paused and out of messages. It can be edited now.', 'أوقف الخط وخرج من الرسائل. يمكن تعديله الآن.'))}>
                        {t('Pause the line', 'إيقاف الخط')}
                      </Button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        {canConnect && ready && (
          <div className="mt-4">
            <Button tone="secondary" disabled={lines.some((l) => l.version === 0)} onClick={() => setLines((rows) => [...rows, emptyLine(rows)])}><Plus size={15} />{t('Add an official line', 'إضافة خط رسمي')}</Button>
          </div>
        )}
      </Panel>
    </section>
  );
}
