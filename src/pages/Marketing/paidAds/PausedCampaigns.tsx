import { CampaignControls } from './CampaignControls';
import type { LifecycleApi } from '@/lib/adRoutes/client';
import { Link } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import type { AdAccount, DraftCampaign, DraftState } from '@/lib/adRoutes/client';
import type { AdRoutePlatform } from '@/lib/adRoutes/errors';
import { Status, useStudio } from '../StudioWorkspace';
import { formats } from '../StudioMetaNumbers';
import { busyReason, chipTone } from './CampaignListParts';

/** Shared by "Your TikTok campaigns" and "Your Snapchat campaigns" (B14): paused drafts, no turn-on. */
const NAMES: Record<AdRoutePlatform, [string, string]> = { x:['X','X'],tiktok: ['تيك توك', 'TikTok'], snapchat: ['سناب شات', 'Snapchat'] };

export function turnOnReason(platform: AdRoutePlatform, ar: boolean): string {
  if (platform === 'x') return ar ? 'ينتظر التشغيل تفعيل X وترتيب الدفع. لا تبدأ الحملات المتوقفة أي إنفاق.' : 'Activation is waiting for X approval and billing setup. Paused campaigns start no spending.';
  if (platform === 'tiktok') return ar
    ? 'التشغيل غير متاح بعد: ينتظر رد تيك توك على طريقة دفع الإعلانات عبر وصل. تبقى الحملة متوقفة ولا يُصرف منها شيء.'
    : "Turning on is not available yet: it waits for TikTok's answer on how ads are paid through Wassel. The campaign stays paused and spends nothing.";
  return ar
    ? 'التشغيل غير متاح بعد: ينتظر رد سناب شات على طريقة الدفع وموافقتها على وصل. تبقى الحملة متوقفة ولا يُصرف منها شيء.'
    : "Turning on is not available yet: it waits for Snap's answer on payment and its approval of Wassel. The campaign stays paused and spends nothing.";
}

/** One quiet line under each disabled «تشغيل» / "Turn on" button. */
export function turnOnShort(platform: AdRoutePlatform, ar: boolean): string {
  if(platform==='x')return ar?'ينتظر تفعيل X':'Waiting for X';
  return platform === 'tiktok' ? (ar ? 'ينتظر رد تيك توك' : 'Waiting for TikTok') : (ar ? 'ينتظر رد سناب شات' : 'Waiting for Snapchat');
}

/**
 * An ad account as people read it: its name and currency, never the platform's raw id. When two accounts share a
 * name, the last four characters of the id tell them apart («…3456»).
 */
export function accountLabel(account: Pick<AdAccount, 'id' | 'name' | 'currency'>, all: Pick<AdAccount, 'id' | 'name'>[]): string {
  const twin = all.some(other => other.id !== account.id && other.name === account.name);
  return [account.name, account.currency, twin ? `…${account.id.slice(-4)}` : null].filter(Boolean).join(' · ');
}

export function draftStatus(state: DraftState, ar: boolean): { label: string; tone: string } {
  if (state === 'active') return {label: ar ? 'مفعلة' : 'On',tone:'good'};
  if (state === 'ending') return {label: ar ? 'جارٍ إنهاؤها' : 'Ending',tone:'attention'};
  if (state === 'ended') return {label: ar ? 'منتهية' : 'Ended',tone:'neutral'};
  if (state === 'paused') return { label: ar ? 'متوقفة' : 'Paused', tone: 'neutral' };
  if (state === 'refused') return { label: ar ? 'رُفض جزء منها' : 'Partly refused', tone: 'danger' };
  if (state === 'incomplete') return { label: ar ? 'غير مكتملة' : 'Incomplete', tone: 'attention' };
  return { label: ar ? 'تحتاج تحققاً' : 'Needs checking', tone: 'attention' };
}

function stateNote(platform: AdRoutePlatform, state: DraftState, ar: boolean): string | null {
  const [arName, enName] = NAMES[platform];
  if (state === 'refused') return ar
    ? `رفضت ${arName} جزءاً من الحملة. لن ترسله وصل مرة أخرى؛ راجعه في مدير إعلانات ${arName}.`
    : `${enName} refused part of this campaign. Wassel will not send it again; review it in ${enName}'s ads manager.`;
  if (state === 'needs_checking' || state === 'incomplete') return ar
    ? `لم تتأكد ${arName} من إنشاء كل الأجزاء متوقفة. تحقق منها في مدير إعلانات ${arName}؛ لن ترسل وصل طلباً مكرراً.`
    : `${enName} did not confirm every part was created paused. Check it in ${enName}'s ads manager; Wassel will not send a duplicate.`;
  return null;
}

/** Why «أنشئها متوقفة» / "Create paused" is off when the app has no campaign to attach the ad to. */
export function NoCampaignsReason() {
  const s = useStudio();
  return <span className="app-muted" role="note">{s.text('لا توجد حملة في وصل بعد. أنشئ حملة أولاً من «حملة جديدة» في هذه الصفحة.', 'There is no campaign in Wassel yet. Create one first with "New campaign" on this page.')}</span>;
}

/** A platform with no campaigns yet, in one line beside its title. */
export function noCampaignsLine(platform: AdRoutePlatform, ar: boolean): string {
  return ar ? `لا توجد حملات ${NAMES[platform][0]} بعد. أنشئ حملة متوقفة. لا يبدأ أي إنفاق عند الإنشاء.`
    : `No ${NAMES[platform][1]} campaigns yet. Create a paused campaign. Creation starts no spending.`;
}

export function AccountLines({ accounts, platform }: { accounts: AdAccount[]; platform: AdRoutePlatform }) {
  const s = useStudio();
  if (!accounts.length) return null;
  return <ul className="app-list" aria-label={s.text(`حسابات إعلانات ${NAMES[platform][0]}`, `${NAMES[platform][1]} ad accounts`)}>
    {accounts.map(account => <li key={account.id}>
      <strong><bdi>{accountLabel(account, accounts)}</bdi></strong>{' '}
      <Status tone={account.connected ? 'good' : 'attention'}>{account.connected ? s.text('متصل', 'Connected') : s.text('يحتاج إعادة ربط', 'Needs reconnecting')}</Status>
      {account.test_account && <>{' '}<Status tone="neutral">{s.text('حساب تجريبي لا يعرض إعلانات أبداً', 'Test account: never serves ads')}</Status></>}
    </li>)}
  </ul>;
}

export function PausedCampaignsTable({ platform, campaigns, accounts, busy, canSync, onSync, available=false, onChanged=()=>undefined, api }: {
  available?:boolean;
  onChanged?:()=>void;
  api?:LifecycleApi;
  platform: AdRoutePlatform;
  campaigns: DraftCampaign[];
  accounts: AdAccount[];
  busy: string;
  canSync: boolean;
  onSync: (externalId: string) => void;
}) {
  const s = useStudio();
  const [arName, enName] = NAMES[platform];
  // The block's head says it in one line (noCampaignsLine).
  if (!campaigns.length) return null;
  const clicksLabel = platform === 'snapchat' ? s.text('السحبات', 'Swipes') : s.text('النقرات', 'Clicks');
  const headers = [
    s.text('الاسم', 'Name'), s.text('حساب الإعلانات', 'Ad account'), s.text('الحالة', 'Status'), s.text('الميزانية الكاملة', 'Lifetime budget'),
    s.text(`إنفاق ${arName} (30 يوماً)`, `${enName} spend (30 days)`), clicksLabel, s.text('مرات الظهور', 'Impressions'), s.text('الإجراء', 'Action'),
  ];
  return <div className="app-table-wrap pa-table-wrap cl-table-wrap">
    <table className="app-table pa-table cl-table">
      <thead><tr>{headers.map(label => <th key={label}>{label}</th>)}</tr></thead>
      <tbody>{campaigns.map(row => {
        const f = formats(s.ar, row.currency);
        const status = draftStatus(row.state, s.ar);
        const note = stateNote(platform, row.state, s.ar);
        const account = accounts.find(item => item.id === row.account_id);
        return <tr key={row.campaign_id}>
          <td className="app-title-cell" data-label={headers[0]}><Link to={s.href(`/m/campaigns/${row.campaign_id}`)}><bdi>{row.name}</bdi></Link></td>
          <td data-label={headers[1]}><bdi>{account ? accountLabel(account, accounts) : '—'}</bdi>
            {account?.test_account && <>{' '}<Status tone="neutral">{s.text('حساب تجريبي', 'Test account')}</Status></>}</td>
          <td className="cl-status" data-label={headers[2]}><Status tone={chipTone(status.tone)}>{status.label}</Status>{note && <span className="cl-note">{note}</span>}</td>
          <td data-label={headers[3]}><bdi>{f.money(row.lifetime_budget)}</bdi></td>
          <td data-label={headers[4]}><bdi>{row.days_read ? f.money(row.spend) : '—'}</bdi></td>
          <td data-label={headers[5]}>{row.days_read ? f.n(row.clicks) : '—'}</td>
          <td data-label={headers[6]}>{row.days_read ? f.n(row.impressions) : '—'}</td>
          <td className="cl-actions" data-label={headers[7]}><div className="pa-actions">
            <CampaignControls platform={platform} row={row} account={account} available={available} disabled={Boolean(busy)} onChanged={onChanged} api={api}
              more={row.external_id && canSync ? [{ key: 'sync', label: s.text('تحديث الأرقام', 'Update numbers'), onClick: () => onSync(row.external_id!), disabledReason: busyReason(Boolean(busy), s.ar) }] : []}/>
            {row.external_id && busy === `sync:${row.external_id}` && <span className="cl-busy" role="status"><RefreshCw size={14} aria-hidden="true" className="app-spin" />{s.text('جارٍ التحديث…', 'Updating…')}</span>}
          </div></td>
        </tr>;
      })}</tbody>
    </table>
  </div>;
}
