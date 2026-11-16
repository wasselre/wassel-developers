/**
 * Official WhatsApp sign-up readiness (docs/whatsapp/official-platform.md, "Approval day").
 * Reports whether every approval-day prerequisite is in place. It names settings, never shows a
 * value: secrets are reported present or missing, and the exchange service proves it holds the
 * same signing key by accepting a signed request, not by showing it. Reads only; nothing changes.
 */
import { whatsappLineService } from '../../../config/runtimeBindings.js';
import { cloudSignupControlOrigin, whatsappCloudCapability, type CloudBinding } from '../../../src/lib/isolation/whatsappCloud.js';
import { deploymentOrigin } from '../../../src/lib/isolation/deployment.js';
import { checkCloudSignupHealth, type ControlHealth } from './signupControl.js';
import { subscriptionAnswer } from './webhook.js';
import type { Readiness, ReadinessItem, ReadinessState } from '../../../src/lib/whatsappCloud/readiness.js';

export const SIGNUP_MIGRATIONS = ['20261112700600_whatsapp_cloud_signup.sql', '20261112700700_whatsapp_cloud_bsuid_threads.sql'] as const;
/** The secrets the owner enters for sign-up on this deployment (the third, META_APP_SECRET, is wd-control's). */
export const COMPANY_SECRETS = ['APP_WA_CLOUD_APP_SECRET', 'APP_WA_CLOUD_VERIFY_TOKEN', 'APP_WHATSAPP_LINE_SERVICE_KEY'] as const;
export const COMPANY_SETTINGS = ['VITE_WA_CLOUD_APP_ID', 'VITE_WA_CLOUD_CONFIG_ID', 'APP_WHATSAPP_CONTROL_URL', 'APP_ORIGIN'] as const;

type ItemState = ReadinessState;

type Probe = (file: (typeof SIGNUP_MIGRATIONS)[number]) => Promise<boolean | null>;
export interface ReadinessDeps {
  env: (name: string) => string | undefined;
  health: () => Promise<ControlHealth>;
  /** true applied, false not applied, null not readable by this check. */
  migration: Probe;
  binding?: CloudBinding;
  serviceSignupEnabled?: boolean;
  now?: () => Date;
}

const present = (deps: ReadinessDeps, name: string) => (deps.env(name)?.trim() ?? '') !== '';

function settingsItem(deps: ReadinessDeps): ReadinessItem {
  const missing = COMPANY_SETTINGS.filter((name) => {
    if (name === 'APP_WHATSAPP_CONTROL_URL') return cloudSignupControlOrigin(deps.env(name)) === null;
    if (name === 'VITE_WA_CLOUD_APP_ID' || name === 'VITE_WA_CLOUD_CONFIG_ID') return !/^[0-9]{5,30}$/.test(deps.env(name)?.trim() ?? '');
    return !present(deps, name);
  });
  return { key: 'settings', state: missing.length ? 'missing' : 'ready', missing };
}

function exchangeItem(health: ControlHealth): ReadinessItem {
  // Only this company's own settings are missing: the settings rows name them; this row waits on them.
  if (health.state === 'not_configured') return { key: 'exchange', state: 'waiting', detail: { needs_settings: true } };
  if (health.state === 'unreachable') return { key: 'exchange', state: 'failed', detail: { reason: 'unreachable' } };
  if (health.state === 'key_refused') return { key: 'exchange', state: 'failed', detail: { reason: 'key_refused' } };
  const missing = [...(health.meta_app_id ? [] : ['META_APP_ID']), ...(health.meta_app_secret ? [] : ['META_APP_SECRET'])];
  if (missing.length) return { key: 'exchange', state: 'missing', missing, detail: { reachable: true, key: 'verified' } };
  return { key: 'exchange', state: health.exchange_enabled ? 'ready' : 'waiting', detail: { reachable: true, key: 'verified', exchange_enabled: health.exchange_enabled } };
}

function webhookItem(deps: ReadinessDeps, binding: CloudBinding): ReadinessItem {
  const token = deps.env('APP_WA_CLOUD_VERIFY_TOKEN');
  const origin = deploymentOrigin();
  if (!token || !origin) return { key: 'webhook', state: 'missing', missing: [...(token ? [] : ['APP_WA_CLOUD_VERIFY_TOKEN']), ...(origin ? [] : ['APP_ORIGIN'])] };
  // Meta's own subscription check, run against this deployment's handler logic with a fresh challenge.
  const challenge = crypto.randomUUID();
  const answer = subscriptionAnswer(new URLSearchParams({ 'hub.mode': 'subscribe', 'hub.verify_token': token, 'hub.challenge': challenge }), token);
  const echoes = answer.status === 200 && answer.body === challenge;
  const callback = `${origin}/api/webhook/whatsapp-cloud`;
  // Meta's override_callback_uri is at most 200 characters (provider spec section 3).
  const ok = echoes && binding.inboundEnabled === true && callback.length <= 200;
  return { key: 'webhook', state: ok ? 'ready' : 'failed', detail: { verify_answers: echoes, inbound_on: binding.inboundEnabled === true, callback_fits: callback.length <= 200 } };
}

export async function officialReadiness(deps: ReadinessDeps): Promise<Readiness> {
  const binding = deps.binding ?? whatsappCloudCapability;
  const serviceSignup = deps.serviceSignupEnabled ?? whatsappLineService.officialSignupEnabled;
  const missingSecrets = COMPANY_SECRETS.filter((name) => !present(deps, name));
  const [health, ...files] = await Promise.all([
    deps.health().catch((): ControlHealth => ({ state: 'unreachable' })),
    ...SIGNUP_MIGRATIONS.map((file) => deps.migration(file).catch(() => null)),
  ]);
  const migrationFiles = SIGNUP_MIGRATIONS.map((file, index) => ({ file, applied: files[index] ?? null }));
  const migrationState: ItemState = migrationFiles.every((row) => row.applied === true) ? 'ready'
    : migrationFiles.some((row) => row.applied === false) ? 'missing' : 'failed';
  const signupOn = binding.signupEnabled === true && serviceSignup === true;
  const items: ReadinessItem[] = [
    { key: 'secrets', state: missingSecrets.length ? 'missing' : 'ready', missing: missingSecrets },
    settingsItem(deps),
    exchangeItem(health),
    webhookItem(deps, binding),
    { key: 'migrations', state: migrationState, detail: { files: migrationFiles } },
    {
      key: 'switches',
      state: signupOn ? 'ready' : 'waiting',
      detail: {
        signup: binding.signupEnabled === true,
        service_signup: serviceSignup === true,
        coexistence: binding.coexistenceEnabled === true,
        wallet_meta_billing: binding.walletMetaBillingEnabled === true,
      },
    },
  ];
  // Everything but the last switch: the sign-up switch itself is the final approval-day step.
  const ready = items.filter((item) => item.key !== 'switches').every((item) => item.state === 'ready');
  return { checked_at: (deps.now?.() ?? new Date()).toISOString(), ready_to_switch_on: ready, signup_on: signupOn, items };
}

type Client = { rpc: (name: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }> };
type Service = {
  from: (table: string) => { select: (columns: string, options: { head: true; count: 'exact' }) => { limit: (n: number) => PromiseLike<{ error: { message: string; code?: string } | null }> } };
};

/**
 * Was a sign-up migration applied? The database's own record (`app_health`, for a caller with
 * Technical `health.view`) says so by file name. Without it, the first file is checked by its
 * columns through the service role; the second changes only a function and a constraint, so it
 * stays "not readable" rather than being guessed.
 */
export function migrationProbe(caller: Client, service: Service): Probe {
  let record: Promise<string[] | null> | null = null;
  const recorded = () => (record ??= Promise.resolve(caller.rpc('app_health')).then(({ data, error }) => {
    if (error) return null;
    const files = (data as { migrations?: { files?: Array<{ file?: unknown }> } } | null)?.migrations?.files;
    return Array.isArray(files) ? files.map((row) => String(row.file ?? '')) : null;
  }, () => null));
  return async (file) => {
    const names = await recorded();
    if (names) return names.includes(file);
    if (file !== SIGNUP_MIGRATIONS[0]) return null;
    const { error } = await service.from('app_whatsapp_cloud_lines').select('id,token_secret_name,pin_secret_name,signup_state', { head: true, count: 'exact' }).limit(1);
    if (!error) return true;
    return /column|42703|PGRST204/i.test(`${error.code ?? ''} ${error.message}`) ? false : null;
  };
}

export function readinessFor(caller: Client, service: Service): Promise<Readiness> {
  return officialReadiness({
    env: (name) => process.env[name],
    health: () => checkCloudSignupHealth(),
    migration: migrationProbe(caller, service),
  });
}
