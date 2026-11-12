/**
 * Formats and delivers bilingual fleet alerts; built to the published spec, not observed live.
 * A result describes sends that actually completed; missing senders and held alerts are never successes.
 */

const RULES = {
  monitor_unreachable: ['عنوان المراقبة لا يستجيب', 'The monitor address did not answer'],
  company_down: ['الشركة لا تستجيب', 'Company is down'],
  line_down: ['خط واتساب متوقف لأكثر من 30 دقيقة', 'A WhatsApp line has been down for more than 30 minutes'],
  release_stopped: ['الإصدار متوقف', 'A release is stopped'],
  backup_failed: ['فشل النسخ الاحتياطي', 'A backup failed'],
  wallet_empty: ['المحفظة فارغة', 'A wallet is empty'],
  margin_negative: ['الهامش سالب', 'Margin is negative'],
  role_check_failed: ['احتمال تسريب بيانات', 'A possible data leak'],
  blocked_items: ['توجد عناصر محظورة', 'There are blocked items'],
  disk_high: ['استخدام القرص مرتفع', 'Disk usage is high'],
  all_down: ['جميع الشركات النشطة متوقفة', 'All active companies are down'],
  weekly_summary: ['الملخص الأسبوعي', 'Weekly summary'],
};

const LEVELS = {
  urgent: ['عاجل', 'urgent'],
  today: ['اليوم', 'today'],
  weekly: ['أسبوعي', 'weekly'],
};

const fallbackRule = (rule) => String(rule ?? 'unknown').replaceAll('_', ' ');
const dateValue = (value) => value instanceof Date ? value : new Date(value ?? Date.now());

function riyadhParts(value) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Riyadh',
    year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(value);
  return Object.fromEntries(parts.map((entry) => [entry.type, entry.value]));
}

function riyadhTime(value) {
  const part = riyadhParts(value);
  return `${part.year}-${part.month}-${part.day} ${part.hour}:${part.minute}:${part.second}`;
}

export function todayDeliveryOpen(value) {
  const date = dateValue(value);
  if (!Number.isFinite(date.getTime())) throw new Error('delivery time is invalid');
  const part = riyadhParts(date);
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu'].indexOf(part.weekday);
  const minutes = Number(part.hour) * 60 + Number(part.minute);
  return day !== -1 && minutes >= 8 * 60 && minutes < 18 * 60;
}

function partsFor(alert, now) {
  const supplied = typeof now === 'function' ? now() : now;
  const value = dateValue(alert.at ?? supplied);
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
    'تنبيه وصل لمراقبة الأسطول',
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

const money = (value) => Number(value ?? 0).toFixed(2);
const dayCount = (at, now) => {
  const then = dateValue(at).getTime();
  const current = dateValue(now).getTime();
  return Number.isFinite(then) && Number.isFinite(current) ? Math.floor((current - then) / 86_400_000) : null;
};

export function weeklySummary(input, { now = new Date() } = {}) {
  const report = Array.isArray(input) ? { alerts: input } : (input ?? {});
  const alerts = Array.isArray(report.alerts) ? report.alerts : [];
  const costs = Array.isArray(report.costs) ? report.costs : [];
  const inventory = Array.isArray(report.unknownInventory) ? report.unknownInventory : [];
  const restores = Array.isArray(report.staleRestores) ? report.staleRestores : [];
  const entries = alerts.map((alert) => partsFor(alert, now));
  const current = typeof now === 'function' ? now() : now;
  const lines = ['الملخص الأسبوعي لمراقبة الأسطول من وصل'];

  if (!entries.length) lines.push('لا توجد تنبيهات أسبوعية مفتوحة.');
  else lines.push('التنبيهات الأسبوعية المفتوحة:', ...entries.map(arabicText));
  lines.push('تكاليف هذا الشهر لكل شركة بالدولار:');
  if (!costs.length) lines.push('لا توجد تكاليف مسجلة.');
  else for (const row of costs) lines.push(`${row.slug}: ${money(row.amountUsd ?? row.amount_usd)}`);
  lines.push('حسابات المزودين غير المعروفة للسجل:');
  if (!inventory.length) lines.push('لا توجد حسابات غير معروفة.');
  else for (const row of inventory) lines.push(`${row.provider} / ${row.kind} / ${row.name}`);
  lines.push('اختبارات الاستعادة الأقدم من 35 يوما:');
  if (!restores.length) lines.push('لا توجد اختبارات استعادة متأخرة.');
  else for (const row of restores) {
    const days = dayCount(row.lastAt ?? row.last_at, current);
    lines.push(`${row.slug}: ${row.lastAt ?? row.last_at} (${days ?? '?'} أيام)`);
  }

  lines.push('', 'Weekly fleet monitor summary from Wassel');
  if (!entries.length) lines.push('No open weekly alerts.');
  else lines.push('Open weekly alerts:', ...entries.map(englishText));
  lines.push('This month costs per company (USD):');
  if (!costs.length) lines.push('No recorded costs.');
  else for (const row of costs) lines.push(`${row.slug}: ${money(row.amountUsd ?? row.amount_usd)}`);
  lines.push('Provider accounts unknown to the registry:');
  if (!inventory.length) lines.push('No unknown accounts.');
  else for (const row of inventory) lines.push(`${row.provider} / ${row.kind} / ${row.name}`);
  lines.push('Restore tests older than 35 days:');
  if (!restores.length) lines.push('No overdue restore tests.');
  else for (const row of restores) {
    const days = dayCount(row.lastAt ?? row.last_at, current);
    lines.push(`${row.slug}: ${row.lastAt ?? row.last_at} (${days ?? '?'} days)`);
  }
  return lines.join('\n');
}

function weeklyMessage(alert, options) {
  return {
    subject: 'الملخص الأسبوعي لمراقبة الأسطول من وصل | Wassel weekly fleet monitor summary',
    text: weeklySummary(alert.report ?? alert.alerts ?? [], options),
  };
}

async function attemptChannel(channel, operation, log) {
  if (typeof operation !== 'function') {
    const message = channel === 'whatsApp' ? 'WhatsApp sender not available' : 'Email sender not available';
    log(message);
    return { channel, ok: false, error: message };
  }
  try {
    await operation();
    return { channel, ok: true };
  } catch {
    const message = channel === 'whatsApp' ? 'WhatsApp sender not available' : 'Email sender not available';
    log(message);
    return { channel, ok: false, error: message };
  }
}

export async function deliver(alert, {
  sendEmail = null,
  sendWhatsApp = null,
  settings = {},
  now,
  log = console.error,
} = {}) {
  const digest = alert.rule === 'weekly_summary';
  if (alert.level === 'weekly' && !digest) {
    return { sent: false, complete: false, held: false, email: false, whatsApp: false, weekly: weeklySummary([alert], { now }) };
  }

  const supplied = typeof now === 'function' ? now() : now;
  const deliveryAt = dateValue(supplied ?? alert.at);
  const message = digest ? weeklyMessage(alert, { now: supplied ?? alert.at }) : formatAlert(alert, { now });
  if (alert.level === 'today' && !todayDeliveryOpen(deliveryAt)) {
    return { sent: false, complete: false, held: true, email: false, whatsApp: false, weekly: null, ...message };
  }

  // deliver() runs only when control_private.alert_raise says a send is due: never sent yet, or the
  // last send is more than 4 hours old. Every due send goes to every requested channel, so an open
  // urgent alert's email repeats every 4 hours even while another channel keeps failing (BW2-16).
  // alert.detail.failedChannels stays a record of what failed last time; it no longer narrows a send.
  const emailRequested = settings.alert_email_enabled === 'on';
  const whatsAppRequested = !digest && alert.level === 'urgent' && settings.alert_whatsapp_enabled === 'on';
  const operations = [];

  if (emailRequested) {
    if (!settings.alert_email_from || !settings.alert_email_to) throw new Error('alert email addresses are not configured');
    operations.push(attemptChannel('email', sendEmail && (() => sendEmail({
      from: settings.alert_email_from,
      to: settings.alert_email_to,
      subject: message.subject,
      text: message.text,
    })), log));
  }
  if (whatsAppRequested) {
    operations.push(attemptChannel('whatsApp', sendWhatsApp && (() => sendWhatsApp({
      ...message, slug: alert.slug, level: alert.level, rule: alert.rule,
    })), log));
  }

  const results = await Promise.all(operations);
  const succeeded = (channel) => results.some((result) => result.channel === channel && result.ok);
  const errors = results.flatMap((result) => result.error ? [result.error] : []);
  const sent = results.some((result) => result.ok);
  return {
    sent,
    complete: operations.length > 0 && results.every((result) => result.ok),
    held: false,
    email: succeeded('email'),
    whatsApp: succeeded('whatsApp'),
    weekly: digest ? message.text : null,
    errors,
    failedChannels: results.filter((result) => !result.ok).map((result) => result.channel),
    ...(errors.length ? { error: errors[0] } : {}),
    ...message,
  };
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
