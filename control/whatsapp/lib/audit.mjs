import { redact } from './security.mjs';

export async function writeProviderAudit({ db, provider, action, request, result = null, actor, at }) {
  if (!db?.query) throw new Error('An audit database client is required');
  const entry = {
    provider,
    action,
    request_summary: redact(request ?? {}),
    result: redact(result),
    actor: actor || 'control-service',
  };
  await db.query(
    `INSERT INTO public.wa_provider_audit(provider, action, request_summary, result, actor, at)
     VALUES ($1, $2, $3::text::jsonb, $4::text::jsonb, $5, coalesce($6::timestamptz, now()))`,
    [provider, action, JSON.stringify(entry.request_summary), JSON.stringify(entry.result), entry.actor, at ?? null],
  );
  return entry;
}

export function priceGuard({ apply, estimatedPriceUsd, priceCeilingUsd, settings, action }) {
  if (apply !== true) return { dryRun: true };
  const configured = settings?.priceCeilingsUsd?.[action] ?? settings?.priceCeilingUsd;
  if (!Number.isFinite(configured) || configured <= 0) throw new Error(`A positive ${action} price ceiling must be configured`);
  if (!Number.isFinite(priceCeilingUsd) || priceCeilingUsd <= 0 || priceCeilingUsd > configured) {
    throw new Error('The requested price ceiling is missing or exceeds the control-plane setting');
  }
  if (!Number.isFinite(estimatedPriceUsd) || estimatedPriceUsd < 0 || estimatedPriceUsd > priceCeilingUsd) {
    throw new Error('The estimated price exceeds the approved ceiling');
  }
  return { dryRun: false, estimatedPriceUsd, priceCeilingUsd, configuredCeilingUsd: configured };
}
