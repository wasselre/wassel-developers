import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useStudio, dateText } from '../StudioWorkspace';
import { platformName } from '../social/SocialPage';
import { explain, type Readiness } from './api';
import { useWorkspace } from './context';

/**
 * What can work for this company today, per provider and per action, never a row of logos.
 * "Set up per company" means the product has it and the company's own switch or connection
 * decides; the server answers at the moment of the action, so this page never guesses it is on.
 */
const num = (ar: boolean, v: number) => new Intl.NumberFormat(ar ? 'ar-SA' : 'en-SA').format(v);

export type Cell ='ready' | 'off' | 'company' | 'manual' | 'notify' | 'not_connected' | 'unsupported';
export const CELL: Record<Cell, [string, string, string]> = {
  ready: ['جاهز', 'Ready', 'good'], off: ['غير مفعّل', 'Off', 'neutral'], company: ['حسب إعداد الشركة', 'Set up per company', 'info'],
  manual: ['يدويًا خارج التطبيق', 'By hand, outside the app', 'warning'], notify: ['تنبيه فقط', 'Notify only', 'info'],
  not_connected: ['غير متصل', 'Not connected', 'warning'], unsupported: ['غير متاح', 'Not available', 'neutral'],
};
const ACTIONS: [string, string, string][] = [
  ['read', 'قراءة الأرقام', 'Read numbers'], ['prepare', 'التحضير', 'Prepare'], ['create', 'إنشاء موقوف', 'Create paused'],
  ['publish', 'النشر أو التشغيل', 'Post or turn on'], ['pause', 'الإيقاف والتسمية', 'Pause and rename'], ['budget', 'الميزانية', 'Budget'],
  ['targeting', 'الاستهداف', 'Targeting'], ['rules', 'القواعد', 'Rules'], ['lead_forms', 'نماذج العملاء', 'Lead forms'],
];

export function capabilityRows(r: Readiness, publishingOn: boolean): { provider: string; ar: string; en: string; cells: Record<string, Cell>; note: [string, string] }[] {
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
  return [
    { provider: 'meta', ar: 'إعلانات ميتا (إنستغرام)', en: 'Meta ads (Instagram)', note: ['الإعلانات تُنشأ موقوفة في مواضع إنستغرام فقط. نماذج العملاء تُصنع في مدير إعلانات ميتا.', 'Ads are created paused, in Instagram placements only. Lead forms are made in Meta’s Ads Manager.'],
      cells: { read: r.meta?.imported_at ? 'ready' : 'off', prepare: 'ready', create: 'company', publish: 'company', pause: 'company', budget: 'company',
        targeting: r.ad_settings?.saved_audience ? 'ready' : 'company', rules: 'notify', lead_forms: 'manual' } },
    { provider: 'instagram', ar: 'إنستغرام', en: 'Instagram', note: ['منشورات وكاروسيل وفيديو وستوري. الأرقام لأحدث ٢٥ منشورًا.', 'Posts, carousels, videos and stories. Numbers for the newest 25 posts.'], cells: social('instagram') },
    { provider: 'tiktok', ar: 'تيك توك', en: 'TikTok', note: ['فيديو واحد أو صور. لا إعلانات مدفوعة من التطبيق.', 'One video or photos. No paid ads from the app.'], cells: social('tiktok') },
    { provider: 'snapchat', ar: 'سناب شات', en: 'Snapchat', note: ['ملف واحد للستوري. لا إعلانات مدفوعة من التطبيق.', 'One file for a story. No paid ads from the app.'], cells: social('snapchat') },
  ];
}

/** /m/readiness */
export function ReadinessPage() {
  const s = useStudio();
  const w = useWorkspace();
  const [r, setR] = useState<Readiness | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { text, ar, instagram } = s;
  useEffect(() => {
    let active = true;
    w.api.view<Readiness>('readiness').then((x) => { if (active) setR(x); }).catch((e) => { console.error('[marketing] readiness', e); if (active) setError(explain(e, ar)); });
    return () => { active = false; };
  }, [w.api, ar]);
  if (error) return <div className="mw-page"><div className="app-notice danger" role="alert">{error}</div></div>;
  if (!r) return <div className="mw-page"><p className="app-muted" role="status">{text('جارٍ التحقق…', 'Checking…')}</p></div>;
  const rows = capabilityRows(r, Boolean(instagram.activated));
  return (
    <div className="mw-page">
      <Link className="app-back" to="/m">{text('→ الرئيسية', '← Home')}</Link>
      <div className="mw-section-head">
        <h1>{text('ما يعمل لشركتك اليوم', 'What works for your company today')}</h1>
        <p className="app-muted">{text('لكل منصة وكل فعل حالته. «حسب إعداد الشركة» يعني أن التطبيق يدعمه، والخادم يقرر عند التنفيذ إن كان مفعّلًا لشركتك.', 'Each platform and action has its own state. “Set up per company” means the app supports it, and the server decides at the moment of the action whether it is on for your company.')}</p>
      </div>
      <div className="app-table-wrap">
        <table className="app-table mw-matrix">
          <thead><tr><th>{text('المنصة', 'Platform')}</th>{ACTIONS.map(([k, a, e]) => <th key={k}>{text(a, e)}</th>)}</tr></thead>
          <tbody>{rows.map((row) => (
            <tr key={row.provider}>
              <th scope="row">{text(row.ar, row.en)}<span className="app-muted">{text(row.note[0], row.note[1])}</span></th>
              {ACTIONS.map(([k]) => { const c = CELL[row.cells[k] ?? 'unsupported']; return <td key={k}><span className={`app-status ${c[2]}`}>{text(c[0], c[1])}</span></td>; })}
            </tr>
          ))}</tbody>
        </table>
      </div>
      <section className="mw-section" aria-labelledby="mw-base">
        <h2 id="mw-base">{text('الأساس', 'The basics')}</h2>
        <ul className="mw-list">
          <li><span>{text('الهوية', 'Brand')}</span><span>{r.brand?.name ? text('الاسم محفوظ', 'Name set') : text('الاسم ناقص', 'Name missing')} · {r.brand?.logo ? text('الشعار محفوظ', 'Logo set') : text('الشعار ناقص', 'Logo missing')}</span><Link to="/m/studio/brand">{text('افتح', 'Open')}</Link></li>
          <li><span>{text('حقائق المشاريع', 'Project facts')}</span><span>{text(`معتمدة لـ ${num(true, r.projects.approved)} من ${num(true, r.projects.total)}`, `Approved for ${r.projects.approved} of ${r.projects.total}`)}</span><Link to="/m/projects">{text('افتح', 'Open')}</Link></li>
          <li><span>{text('أرقام ميتا', 'Meta numbers')}</span><span>{r.meta?.imported_at ? text(`آخر استيراد ${dateText(r.meta.imported_at, true, true)}`, `Last imported ${dateText(r.meta.imported_at, false, true)}`) : text('لم تُستورد بعد', 'Never imported')}</span><Link to="/m/campaigns">{text('افتح', 'Open')}</Link></li>
          {r.accounts.map((a) => <li key={a.platform}><span>{platformName(a.platform, ar)}</span><span>{a.connected ? text(`متصل${a.handle ? ` @${a.handle}` : ''}`, `Connected${a.handle ? ` @${a.handle}` : ''}`) : text('غير متصل', 'Not connected')}</span><Link to="/m/social">{text('افتح', 'Open')}</Link></li>)}
          <li><span>{text('الكاتب الآلي', 'AI writer')}</span><span>{r.writer?.enabled ? text('مفعّل', 'On') : text('غير مفعّل', 'Off')}</span><Link to="/m/studio">{text('افتح', 'Open')}</Link></li>
          <li><span>{text('القواعد', 'Rules')}</span><span>{text(`${num(true, r.rules.enabled)} مفعّلة من ${num(true, r.rules.total)} · الفحص يدوي`, `${r.rules.enabled} of ${r.rules.total} on · checked by hand`)}</span><Link to="/m/rules">{text('افتح', 'Open')}</Link></li>
        </ul>
      </section>
    </div>
  );
}
