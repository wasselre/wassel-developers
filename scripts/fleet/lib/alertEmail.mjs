const RESEND_URL = 'https://api.resend.com/emails';
const DEFAULT_FROM = 'Wassel AI <ai-alerts@wassel.re>';

/** Send one fleet alert through Resend. Dry run by default; credentials come only from env. */
export async function sendAlertEmail({
  subject,
  text,
  dryRun = true,
  env = process.env,
  fetchImpl = fetch,
  log = console.log,
} = {}) {
  const to = env.FLEET_ONCALL_EMAIL?.trim();
  const from = env.FLEET_ALERT_FROM_EMAIL?.trim() || DEFAULT_FROM;
  if (!to) throw new Error('FLEET_ONCALL_EMAIL is required for a fleet alert.');
  if (!subject?.trim() || !text?.trim()) throw new Error('A fleet alert needs a subject and report body.');
  if (dryRun) {
    log(`DRY RUN: would send one Resend email to ${to} with subject "${subject}"; pass --send to deliver it.`);
    return { sent: false, to, subject };
  }
  const apiKey = env.RESEND_API_KEY?.trim();
  if (!apiKey) throw new Error('RESEND_API_KEY is required to send a fleet alert.');
  const response = await fetchImpl(RESEND_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({ from, to: [to], subject, text }),
  });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`Resend returned HTTP ${response.status}; response body withheld.`);
  log(`Sent one fleet alert to ${to}${json.id ? ` (Resend ${json.id})` : ''}.`);
  return { sent: true, to, subject, id: json.id ?? null };
}
