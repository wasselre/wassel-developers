/**
 * Formats and delivers bilingual fleet alerts; built to the published spec, not observed live.
 * Email and WhatsApp are opt-in, and weekly alerts are only collected.
 */

const RULES = {
  company_down: ['الشركة لا تستجيب', 'Company is down'],
  line_down: ['خط واتساب متوقف لأكثر من ٣٠ دقيقة', 'A WhatsApp line has been down for more than 30 minutes'],
  release_stopped: ['الإصدار متوقف', 'A release is stopped'],
  backup_failed: ['فشل النسخ الاحتياطي', 'A backup failed'],
  wallet_empty: ['المحفظة فارغة', 'A wallet is empty'],
  role_check_failed: ['احتمال تسريب بيانات', 'A possible data leak'],
  blocked_items: ['توجد عناصر محظورة', 'There are blocked items'],
  disk_high: ['استخدام القرص مرتفع', 'Disk usage is high'],
  all_down: ['جميع الشركات النشطة متوقفة', 'All active companies are down'],
};

const LEVELS = {
  urgent: ['عاجل', 'urgent'],
  today: ['اليوم', 'today'],
  weekly: ['أسبوعي', 'weekly'],
};

const fallbackRule = (rule) => String(rule ?? 'unknown').replaceAll('_', ' ');

function riyadhTime(value) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Riyadh',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(value);
  const part = (type) => parts.find((entry) => entry.type === type)?.value;
  return `${part('year')}-${part('month')}-${part('day')} ${part('hour')}:${part('minute')}:${part('second')}`;
}

function partsFor(alert, now) {
  const supplied = typeof now === 'function' ? now() : now;
  const value = new Date(alert.at ?? supplied ?? Date.now());
  if (!Number.isFinite(value.getTime())) throw new Error('alert time is invalid');
  const [ruleAr, ruleEn] = RULES[alert.rule] ?? [fallbackRule(alert.rule), fallbackRule(alert.rule)];
  const [levelAr, levelEn] = LEVELS[alert.level] ?? [fallbackRule(alert.level), fallbackRule(alert.level)];
  return {
    slug: alert.slug ?? 'fleet', ruleAr, ruleEn, levelAr, levelEn,
    level: alert.level, time: riyadhTime(value),
  };
}

function arabicText(parts) {
  return [
    'تنبيه واصل لمراقبة الأسطول',
    `الشركة: ${parts.slug}`,
    `القاعدة: ${parts.ruleAr}`,
    `المستوى: ${parts.levelAr}`,
    `الوقت بتوقيت الرياض: ${parts.time}`,
  ].join('\n');
}

function englishText(parts) {
  return [
    'Wassel fleet monitor alert',
    `Company: ${parts.slug}`,
    `Rule: ${parts.ruleEn}`,
    `Level: ${parts.levelEn}`,
    `Time (Asia/Riyadh): ${parts.time}`,
  ].join('\n');
}

export function formatAlert(alert, { now } = {}) {
  const parts = partsFor(alert, now);
  return {
    subject: `تنبيه ${parts.levelAr}: ${parts.ruleAr} — ${parts.slug} | Fleet ${parts.level}: ${parts.ruleEn} — ${parts.slug}`,
    text: `${arabicText(parts)}\n\n${englishText(parts)}`,
  };
}

export function weeklySummary(alerts, { now } = {}) {
  const entries = (Array.isArray(alerts) ? alerts : []).map((alert) => partsFor(alert, now));
  if (!entries.length) return 'الملخص الأسبوعي لمراقبة الأسطول\nلا توجد تنبيهات أسبوعية.\n\nWeekly fleet monitor summary\nNo weekly alerts.';
  return [
    'الملخص الأسبوعي لمراقبة الأسطول',
    ...entries.map(arabicText),
    '',
    'Weekly fleet monitor summary',
    ...entries.map(englishText),
  ].join('\n\n');
}

export async function deliver(alert, {
  sendEmail = async () => {},
  sendWhatsApp = async () => {},
  settings = {},
  now,
} = {}) {
  if (alert.level === 'weekly') {
    return { sent: false, email: false, whatsApp: false, weekly: weeklySummary([alert], { now }) };
  }

  const message = formatAlert(alert, { now });
  const email = settings.alert_email_enabled === 'on';
  const whatsApp = alert.level === 'urgent' && settings.alert_whatsapp_enabled === 'on';
  const operations = [];

  if (email) {
    if (!settings.alert_email_from || !settings.alert_email_to) throw new Error('alert email addresses are not configured');
    operations.push(sendEmail({
      from: settings.alert_email_from,
      to: settings.alert_email_to,
      subject: message.subject,
      text: message.text,
    }));
  }
  if (whatsApp) {
    // The sender is injected by the WhatsApp integration, which owns line selection and sending.
    operations.push(sendWhatsApp({ ...message, slug: alert.slug, level: alert.level, rule: alert.rule }));
  }

  await Promise.all(operations);
  return { sent: operations.length > 0, email, whatsApp, weekly: null, ...message };
}

export function createResendSender({ fetchImpl = globalThis.fetch, apiKey } = {}) {
  return async ({ from, to, subject, text }) => {
    if (!apiKey) throw new Error('RESEND_API_KEY is not set.');
    const response = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'User-Agent': 'wassel-fleet/1.0',
      },
      body: JSON.stringify({ from, to, subject, text }),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new Error(`Resend email failed with HTTP ${response.status}.`);
    if (typeof data?.id !== 'string') throw new Error('Resend email response had no id.');
    return { id: data.id };
  };
}
