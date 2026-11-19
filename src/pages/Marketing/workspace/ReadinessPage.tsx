import { MarketingPageTitle } from '../StandardControls';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { MetaConnectionStatus } from '@/lib/metaConnection/types';
import { useStudio, dateText } from '../StudioWorkspace';
import { platformName } from '../social/SocialPage';
import { explain, type Readiness } from './api';
import { useCanOpen, useWorkspace } from './context';
import { displayNumber } from '../lib/displayNumber';

/**
 * What can work for this company today, per platform and per action, never a row of logos.
 * Meta's switches come from the company's connection when the person may read it; otherwise the
 * page says that it cannot tell, rather than guessing either way.
 */
const num = (_ar: boolean, v: unknown) => displayNumber(v);

export type Cell = 'ready' | 'off' | 'unknown' | 'manual' | 'notify' | 'not_connected' | 'unsupported';
export const CELL: Record<Cell, [string, string, string]> = {
  ready: ['جاهز', 'Ready', 'good'], off: ['غير مفعّل لشركتك', 'Off for your company', 'neutral'],
  unknown: ['يعرفه مدير التسويق', 'A marketing manager can see this', 'info'],
  manual: ['يدويًا خارج التطبيق', 'By hand, outside the app', 'warning'], notify: ['تنبيه فقط', 'Notify only', 'info'],
  not_connected: ['غير متصل', 'Not connected', 'warning'], unsupported: ['غير متاح', 'Not available', 'neutral'],
};
const ACTIONS: [string, string, string][] = [
  ['read', 'قراءة الأرقام', 'Read numbers'], ['prepare', 'التحضير', 'Prepare'], ['create', 'إنشاء موقوف', 'Create paused'],
  ['publish', 'النشر أو التشغيل', 'Post or turn on'], ['pause', 'الإيقاف والتسمية', 'Pause and rename'], ['budget', 'الميزانية', 'Budget'],
  ['targeting', 'الاستهداف', 'Targeting'], ['rules', 'القواعد', 'Rules'], ['lead_forms', 'نماذج العملاء', 'Lead forms'],
];

export function capabilityRows(r: Readiness, publishingOn: boolean, meta: MetaConnectionStatus | null = null): { provider: string; ar: string; en: string; cells: Record<string, Cell>; note: [string, string] }[] {
  const account = (p: string) => r.accounts.find((a) => a.platform === p);
  const social = (p: string): Record<string, Cell> => {
    const a = account(p);
    const connected = Boolean(a?.connected);
    return {
      read: connected ? 'ready' : 'not_connected', prepare: 'ready', create: 'unsupported',
      publish: !connected ? 'not_connected' : publishingOn ? 'ready' : 'off', pause: 'unsupported', budget: 'unsupported',
      targeting: 'unsupported', rules: 'unsupported', lead_forms: 'unsupported',
    };
  };
  // Meta's actions follow the company's connection and its two switches (changes, and spending).
  const metaCell = (on: boolean | undefined): Cell => (!meta ? 'unknown' : !meta.configured || !meta.connected ? 'not_connected' : on ? 'ready' : 'off');
  return [
    { provider: 'meta', ar: 'إعلانات ميتا (إنستغرام)', en: 'Meta ads (Instagram)', note: ['الإعلانات تُنشأ موقوفة في مواضع إنستغرام فقط. نماذج العملاء تُصنع في مدير إعلانات ميتا.', 'Ads are created paused, in Instagram placements only. Lead forms are made in Meta’s Ads Manager.'],
      cells: { read: r.meta?.imported_at ? 'ready' : 'off', prepare: 'ready', create: metaCell(meta?.workflow), publish: metaCell(meta ? meta.management && meta.spending : undefined),
        pause: metaCell(meta?.management), budget: metaCell(meta ? meta.management && meta.spending : undefined),
        targeting: r.ad_settings?.saved_audience ? 'ready' : 'off', rules: 'notify', lead_forms: 'manual' } },
    { provider: 'instagram', ar: 'إنستغرام', en: 'Instagram', note: ['منشورات وكاروسيل وفيديو وستوري. الأرقام لأحدث 25 منشورًا.', 'Posts, carousels, videos and stories. Numbers for the newest 25 posts.'], cells: social('instagram') },
    { provider: 'tiktok', ar: 'تيك توك', en: 'TikTok', note: ['فيديو واحد أو صور. لا إعلانات مدفوعة من التطبيق.', 'One video or photos. No paid ads from the app.'], cells: social('tiktok') },
    { provider: 'snapchat', ar: 'سناب شات', en: 'Snapchat', note: ['ملف واحد للستوري. لا إعلانات مدفوعة من التطبيق.', 'One file for a story. No paid ads from the app.'], cells: social('snapchat') },
  ];
}

/** /m/readiness */
export function ReadinessPage() {
  const s = useStudio();
  const w = useWorkspace();
  const canOpen = useCanOpen();
  const [r, setR] = useState<Readiness | null>(null);
  const [meta, setMeta] = useState<MetaConnectionStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { text, ar, instagram } = s;
  useEffect(() => {
    let active = true;
    w.api.view<Readiness>('readiness').then((x) => { if (active) setR(x); }).catch((e) => { console.error('[marketing] readiness', e); if (active) setError(explain(e, ar)); });
    // Only a marketing administrator may read the connection; for others Meta's switches stay "unknown".
    w.metaConnection().then((m) => { if (active) setMeta(m); }).catch((e) => console.error('[marketing] readiness: Meta connection not readable', e));
    return () => { active = false; };
  }, [w.api, w.metaConnection, ar]);
  if (error) return <div className="mw-page"><div className="app-notice danger" role="alert">{error}</div></div>;
  if (!r) return <div className="mw-page"><p className="app-muted" role="status">{text('جارٍ التحقق…', 'Checking…')}</p></div>;
  const rows = capabilityRows(r, Boolean(instagram.activated), meta);
  const link = (to: string) => (canOpen(to) ? <Link to={to}>{text('افتح', 'Open')}</Link> : null);
  return (
    <div className="mw-page">
      <Link className="app-back" to="/m">{text('→ الرئيسية', '← Home')}</Link>
      <div className="mw-section-head">
        <MarketingPageTitle>{text('ما يعمل لشركتك اليوم', 'What works for your company today')}</MarketingPageTitle>
        <p className="app-muted">{text('لكل منصة وكل فعل حالته اليوم. «غير مفعّل لشركتك» يعني أن التطبيق يدعمه ولم يُشغَّل بعد لشركتك.', 'Each platform and action has its state today. “Off for your company” means the app can do it and it has not been switched on for your company yet.')}</p>
      </div>
      <div className="mw-cap-grid">
        {rows.map((row) => (
          <section key={row.provider} className="mw-section mw-cap" aria-labelledby={`mw-cap-${row.provider}`}>
            <h2 id={`mw-cap-${row.provider}`}>{text(row.ar, row.en)}</h2>
            <p className="app-muted">{text(row.note[0], row.note[1])}</p>
            <dl>
              {ACTIONS.filter(([k]) => row.cells[k] !== 'unsupported').map(([k, a, e]) => {
                const c = CELL[row.cells[k] ?? 'unsupported'];
                return <div key={k}><dt>{text(a, e)}</dt><dd><span className={`app-status ${c[2]}`}>{text(c[0], c[1])}</span></dd></div>;
              })}
            </dl>
            {ACTIONS.some(([k]) => row.cells[k] === 'unsupported') && (
              <p className="app-muted">{text('غير متاح هنا: ', 'Not available here: ')}{ACTIONS.filter(([k]) => row.cells[k] === 'unsupported').map(([, a, e]) => text(a, e)).join(text('، ', ', '))}</p>
            )}
          </section>
        ))}
      </div>
      <section className="mw-section" aria-labelledby="mw-base">
        <h2 id="mw-base">{text('الأساس', 'The basics')}</h2>
        <ul className="mw-list">
          <li><span>{text('الهوية', 'Brand')}</span><span>{r.brand?.name ? text('الاسم محفوظ', 'Name set') : text('الاسم ناقص', 'Name missing')} · {r.brand?.logo ? text('الشعار محفوظ', 'Logo set') : text('الشعار ناقص', 'Logo missing')}</span>{link('/m/studio/brand')}</li>
          <li><span>{text('حقائق المشاريع', 'Project facts')}</span><span>{text(`معتمدة وحالية لـ ${num(true, r.projects.approved)} من ${num(true, r.projects.total)}`, `Approved and current for ${r.projects.approved} of ${r.projects.total}`)}
            {(r.projects.outdated ?? 0) > 0 ? text(` · ابتعد المخزون عن ${num(true, r.projects.outdated ?? 0)}`, ` · inventory moved for ${r.projects.outdated}`) : ''}
            {(r.projects.never ?? 0) > 0 ? text(` · لم تُعتمد لـ ${num(true, r.projects.never ?? 0)}`, ` · never approved for ${r.projects.never}`) : ''}</span>{link('/m/projects')}</li>
          <li><span>{text('أرقام ميتا', 'Meta numbers')}</span><span>{r.meta?.imported_at ? text(`آخر استيراد ${dateText(r.meta.imported_at, true, true)}`, `Last imported ${dateText(r.meta.imported_at, false, true)}`) : text('لم تُستورد بعد', 'Never imported')}</span>{link('/m/campaigns')}</li>
          {r.accounts.map((a) => <li key={a.platform}><span>{platformName(a.platform, ar)}</span><span>{a.connected ? text(`متصل${a.handle ? ` @${a.handle}` : ''}`, `Connected${a.handle ? ` @${a.handle}` : ''}`) : text('غير متصل', 'Not connected')}</span>{link('/m/social')}</li>)}
          <li><span>{text('الكاتب الآلي', 'AI writer')}</span><span>{r.writer?.enabled ? text('مفعّل', 'On') : text('غير مفعّل', 'Off')}</span>{link('/m/studio')}</li>
          <li><span>{text('القواعد', 'Rules')}</span><span>{text(`${num(true, r.rules.enabled)} مفعّلة من ${num(true, r.rules.total)}`, `${r.rules.enabled} of ${r.rules.total} on`)}
            {' · '}{r.automatic_rule_checks ? text('تُفحص بعد كل استيراد تلقائي', 'checked after each automatic import') : text('تُفحص بعد كل استيراد، والاستيراد يدوي', 'checked after each import; imports are by hand')}
            {(r.rules.unheard ?? 0) > 0 ? text(` · ${num(true, r.rules.unheard ?? 0)} بلا أحد يُنبَّه`, ` · ${r.rules.unheard} with nobody to tell`) : ''}</span>{link('/m/rules')}</li>
        </ul>
      </section>
    </div>
  );
}
