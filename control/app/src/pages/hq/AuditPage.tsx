// HQ change log: every HQ change, newest first, read-only.
import { History, RefreshCw } from 'lucide-react';
import { loadAudit, type HqAuditRow, type HqSource } from '../../data/hq';
import { formatDay, formatSar, hqMaybe, useHqText } from '../../hqI18n';
import { formatFleetDate, formatNumber, type Language } from '../../i18n';
import { HqLink, type Navigate } from './routes';
import { Empty, Loaded, PageTitle, card, clientName, quietButton, quietTextStyle, useLoad } from './ui';

export default function AuditPage({ source, navigate }: { source: HqSource; navigate: Navigate }) {
  const { t, language } = useHqText();
  const [state, reload] = useLoad(() => loadAudit(source), [source]);
  return (
    <>
      <PageTitle title={t('auditTitle')} hint={t('auditHint')} actions={<button type="button" className={quietButton} onClick={reload}><RefreshCw aria-hidden="true" className="text-brand-copper" size={20} strokeWidth={2} />{t('refresh')}</button>} />
      <div className="mt-6" aria-live="polite">
        <Loaded state={state} onRetry={reload}>
          {(rows) => rows.length === 0
            ? <Empty title={t('auditNone')} icon={<History aria-hidden="true" className="mx-auto text-brand-copper" size={24} strokeWidth={2} />} />
            : (
              <ol className={`${card} divide-y divide-brand-earth/10`}>
                {rows.map((row) => (
                  <li key={row.id} className="p-4">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <p className="text-base font-bold">{t(actionKey(row.action) ?? 'action.other')}</p>
                      <time dateTime={row.at} className="text-sm" style={quietTextStyle}><bdi>{formatFleetDate(row.at, language)}</bdi></time>
                    </div>
                    {describe(row, language) && <p className="mt-1 text-base leading-7">{describe(row, language)}</p>}
                    <p className="mt-1 text-sm" style={quietTextStyle}>
                      {row.slug && <><HqLink to={{ name: 'client', slug: row.slug }} navigate={navigate} className="inline-flex min-h-11 items-center underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-brand-earth">{clientName({ nameAr: row.clientNameAr, nameEn: row.clientNameEn, slug: row.slug }, language)}</HqLink> · </>}
                      {t('by')} <bdi dir="ltr">{row.actorEmail ?? (row.actor === 'service_role' || row.actor === 'system' ? t('actorSystem') : row.actor.replace(/^service:/, ''))}</bdi>
                    </p>
                  </li>
                ))}
              </ol>
            )}
        </Loaded>
      </div>
    </>
  );
}

function actionKey(action: string) {
  const known = ['hq_switch_set', 'hq_price_set', 'hq_ticket_open', 'hq_ticket_reply', 'hq_ticket_update', 'hq_switches_pushed', 'hq_wallet_prices_pushed', 'hq_catalogue_sync',
    'website_request_received', 'website_request_updated', 'website_request_deleted', 'website_requests_purged',
    'company_upsert', 'company_set_status', 'onboarding_run_start', 'onboarding_run_finish', 'onboarding_step_record', 'issuer_set',
    'setup_progress_write', 'operator_added', 'hq_user_add', 'hq_user_access', 'hq_user_password', 'hq_user_switched_off', 'hq_user_switched_on'] as const;
  return (known as readonly string[]).includes(action) ? (`action.${action}` as `action.${(typeof known)[number]}`) : null;
}

/** A short sentence for each action, with names (never raw keys) and arrows that read in the page's direction. */
function describe(row: HqAuditRow, language: Language): string {
  const d = row.detail as Record<string, unknown>;
  const ar = language === 'ar';
  const arrow = ar ? '←' : '→';
  const name = (typeof (ar ? d.nameAr : d.nameEn) === 'string' ? (ar ? d.nameAr : d.nameEn) : null) as string | null;
  const item = name ?? hqMaybe(language, 'unknown');
  const onOff = (value: unknown) => hqMaybe(language, value === true ? 'on' : value === false ? 'off' : 'notChosen');
  const sar = (value: unknown) => value === null || value === undefined ? hqMaybe(language, 'notSet') : formatSar(Number(value), language);
  if (row.action === 'hq_switch_set') {
    return `${item}: ${onOff(d.before)} ${arrow} ${onOff(d.after)}${d.reason ? ` · ${String(d.reason)}` : ''}`;
  }
  if (row.action === 'hq_price_set') {
    const from = typeof d.from === 'string' ? formatDay(d.from, language) : '';
    return `${item} (${hqMaybe(language, `period.${String(d.period)}`)}): ${sar(d.before)} ${arrow} ${sar(d.after)}${from ? ` · ${hqMaybe(language, 'fromDate')} ${from}` : ''}`;
  }
  if (row.action === 'hq_ticket_update') {
    const before = (d.before ?? {}) as Record<string, unknown>;
    const after = (d.after ?? {}) as Record<string, unknown>;
    const parts: string[] = [];
    if (before.status !== after.status) parts.push(`${hqMaybe(language, `ticketStatus.${String(before.status)}`)} ${arrow} ${hqMaybe(language, `ticketStatus.${String(after.status)}`)}`);
    if (before.priority !== after.priority) parts.push(`${hqMaybe(language, `priority.${String(before.priority)}`)} ${arrow} ${hqMaybe(language, `priority.${String(after.priority)}`)}`);
    return parts.join(' · ');
  }
  if (row.action === 'hq_wallet_prices_pushed') {
    const replaced = Number(d.replaced ?? 0);
    return `${hqMaybe(language, 'pricesWritten')}: ${formatNumber(Number(d.written ?? 0), language)} · ${hqMaybe(language, 'pricesKept')}: ${formatNumber(Number(d.kept ?? 0), language)}`
      + (replaced > 0 ? ` · ${hqMaybe(language, 'pricesReplaced')}: ${formatNumber(replaced, language)}` : '');
  }
  if (row.action === 'hq_ticket_open') return `${hqMaybe(language, 'priority')}: ${hqMaybe(language, `priority.${String(d.priority ?? 'normal')}`)}`;
  if (row.action === 'hq_ticket_reply') return hqMaybe(language, d.internal ? 'internalNote' : d.fromClient ? 'replyFromClient' : 'replyToClient');
  if (row.action === 'website_request_received') return `#${formatNumber(Number(d.number), language)} · ${hqMaybe(language, `requestLanguage.${String(d.lang)}`)}`;
  if (row.action === 'website_request_updated') return `#${formatNumber(Number(d.number), language)}: ${hqMaybe(language, `requestStatus.${String(d.before)}`)} ${arrow} ${hqMaybe(language, `requestStatus.${String(d.after)}`)}`;
  if (row.action === 'website_request_deleted') return `#${formatNumber(Number(d.number), language)} · ${hqMaybe(language, `requestDeleteReason.${String(d.reason)}`)}`;
  if (row.action.startsWith('hq_user_')) {
    const who = typeof d.email === 'string' ? d.email : hqMaybe(language, 'unknown');
    // Permission names as the log stored them ({key, en, ar}); never the raw key unless no name was known.
    const names = (value: unknown) => (Array.isArray(value) ? value : []).map((entry) => {
      const named = entry as { key?: string; en?: string | null; ar?: string | null };
      return (ar ? named.ar || named.en : named.en || named.ar) || hqMaybe(language, 'unknown');
    }).join(ar ? '، ' : ', ');
    if (row.action === 'hq_user_add') return `${who} · ${hqMaybe(language, 'userKeys')}: ${names(d.keys) || '—'}`;
    if (row.action === 'hq_user_access') {
      const parts = [names(d.added) && `${hqMaybe(language, 'userAdded')}: ${names(d.added)}`, names(d.removed) && `${hqMaybe(language, 'userRemoved')}: ${names(d.removed)}`].filter(Boolean);
      return [who, ...parts].join(' · ');
    }
    if (row.action === 'hq_user_password') return `${who}${d.own ? ` · ${hqMaybe(language, 'ownPassword')}` : ''}`;
    return who;
  }
  if (row.action === 'website_requests_purged') return `${hqMaybe(language, 'requestResults')}: ${formatNumber(Number(d.count ?? 0), language)}`;
  return '';
}
