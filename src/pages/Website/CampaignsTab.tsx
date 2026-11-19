/**
 * Website → Campaigns: landing pages (a page per campaign, with no menu so the form is
 * the way on, and the campaign's name on every request it brings), and short links for
 * boards, brochures and print: /go/<code> on the company's domain opens any page of the
 * site with the campaign's tags, counts each opening, and can point elsewhere after
 * printing. Each link has a QR code to download. Needs website.campaigns.manage.
 */
import { useEffect, useMemo, useState } from 'react';
import { Copy, Download, Link2, Pencil, QrCode, Save, Trash2 } from 'lucide-react';
import type { LinkRef } from '@/lib/site/blocks';
import { Button, Field, Panel, inputClass } from '@/pages/Settings/Workspaces/ui';
import type { SiteLink, WebsiteApi } from '@/lib/website/client';
import { qrSvg } from '@/lib/website/qr';
import { errorText, formatWhen, Notice, tFor, useConfirm } from './parts';
import { Overlay } from '@/components/ui/standard/Overlay';
import { EmptyState, LoadingShapes } from '@/components/ui/standard/States';
import { PageList } from './PagesTab';
import type { WebsiteHandle } from './useWebsite';
import type { BuilderTarget } from './builder/Builder';
import { LinkEditor, type FieldContext } from './builder/fields';

const UTM = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content'] as const;
const blank = (): Pick<SiteLink, 'code' | 'label' | 'target' | 'utm' | 'active'> => ({ code: '', label: '', target: { type: 'system', page: 'home' }, utm: { utm_source: 'board', utm_medium: 'qr' }, active: true });

function download(name: string, href: string) {
  const a = document.createElement('a');
  a.href = href; a.download = name; document.body.appendChild(a); a.click(); a.remove();
}

/** The QR code as a PNG of 1200 px, for print. */
async function pngFrom(svg: string): Promise<string> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => { img.onload = () => resolve(); img.onerror = () => reject(new Error('image')); img.src = url; });
    const canvas = document.createElement('canvas');
    canvas.width = 1200; canvas.height = 1200;
    const g = canvas.getContext('2d');
    if (!g) throw new Error('This browser cannot draw images.');
    g.imageSmoothingEnabled = false;
    g.drawImage(img, 0, 0, 1200, 1200);
    return canvas.toDataURL('image/png');
  } finally { URL.revokeObjectURL(url); }
}

export default function CampaignsTab({ api, site, isAr, openBuilder }: { api: WebsiteApi; site: WebsiteHandle; isAr: boolean; openBuilder: (t: BuilderTarget) => void }) {
  const t = tFor(isAr);
  const state = site.state!;
  const can = state.can.campaigns;
  const host = state.settings.primary_domain || state.settings.domains[0] || '';
  const [links, setLinks] = useState<SiteLink[] | null>(null);
  const [editing, setEditing] = useState<{ link: ReturnType<typeof blank>; old?: string } | null>(null);
  const [qr, setQr] = useState<SiteLink | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const { confirm, dialog } = useConfirm();
  const load = async () => { try { setLinks((await api.links()).links); } catch (e) { setError(errorText(isAr, e)); } };
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const fieldCtx: FieldContext = {
    isAr, api, disabled: !can, pickMedia: async () => null,
    projects: state.projects.filter((p) => p.site).map((p) => ({ id: p.project_id, name: (isAr ? p.site?.name_ar : p.site?.name_en) || p.project_name })),
    pages: state.pages.filter((p) => p.kind !== 'post').map((p) => ({ id: p.id, name: (isAr ? p.title_ar : p.title_en) || p.title_ar || p.slug })),
    posts: state.pages.filter((p) => p.kind === 'post').map((p) => ({ id: p.id, name: (isAr ? p.title_ar : p.title_en) || p.slug })),
  };
  const shortUrl = (code: string) => (host ? `https://${host}/go/${code}` : `/go/${code}`);
  const save = async () => {
    if (!editing) return;
    setError(''); setNotice('');
    try {
      const utm = Object.fromEntries(Object.entries(editing.link.utm).filter(([, v]) => v));
      await api.linkSave({ ...editing.link, code: editing.link.code.toLowerCase(), utm }, editing.old);
      setEditing(null); setNotice(t('حُفظ الرابط.', 'The link is saved.')); await load();
    } catch (e) { setError(errorText(isAr, e)); }
  };
  const remove = (l: SiteLink) => {
    void confirm({ title: t('حذف الرابط؟', 'Delete the link?'), consequence: t('أي لوحة أو رمز مطبوع به سيفتح صفحة غير موجودة. الأفضل إيقافه أو توجيهه لصفحة أخرى.', 'Anything printed with it will open a missing page. Better to switch it off or point it elsewhere.'), action: t('حذف الرابط', 'Delete link') , run: async () => {
      try { await api.linkDelete(l.code); } catch (e) { throw new Error(errorText(isAr, e)); }
      await load();
    } });
  };
  const svg = useMemo(() => (qr ? qrSvg(shortUrl(qr.code)) : ''), [qr]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div>
      {dialog}{error && <Notice tone="error">{error}</Notice>}
      {notice && !error && <Notice tone="ok">{notice}</Notice>}
      <Panel title={t('صفحات الحملات', 'Landing pages')} hint={t('صفحة لكل حملة: بلا قائمة، والنموذج هو الطريق، واسم الحملة يُسجَّل مع كل طلب.', 'A page per campaign: no menu, the form is the way on, and the campaign\'s name is recorded on every request.')}>
        <PageList api={api} site={site} isAr={isAr} kinds={['landing']} canEdit={can} openBuilder={openBuilder} newLabel={t('صفحة حملة جديدة', 'New landing page')} empty={t('لا صفحات حملات بعد.', 'No landing pages yet.')} />
      </Panel>
      <Panel title={t('روابط مختصرة ورموز QR', 'Short links and QR codes')} hint={t('للوحات المواقع والمطبوعات: يفتح الرابط صفحة من الموقع بوسوم الحملة ويُحصى كل فتح، ويمكن تغيير وجهته بعد الطباعة.', 'For site boards and print: the link opens a page of the site with the campaign\'s tags, counts each opening, and its target can change after printing.')}
        actions={can ? <Button onClick={() => setEditing({ link: blank() })}><Link2 size={15} />{t('رابط جديد', 'New link')}</Button> : undefined}>
        {editing && <div className="grid gap-3 border border-copper/40 rounded-xl p-4 mb-4 bg-copper/5">
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label={t('اسم الرابط (للفريق)', 'Name (for your team)')}><input className={inputClass} maxLength={120} value={editing.link.label} onChange={(e) => setEditing({ ...editing, link: { ...editing.link, label: e.target.value } })} /></Field>
            <Field label={t('الرمز في الرابط', 'Code in the link')}><input className={inputClass} dir="ltr" maxLength={40} disabled={!!editing.old} value={editing.link.code}
              onChange={(e) => setEditing({ ...editing, link: { ...editing.link, code: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-') } })} placeholder="board-north-gate" /></Field>
          </div>
          {editing.old && <p className="text-sm text-(--standard-earth) -mt-1">{t('الرمز لا يتغير حتى يبقى المطبوع يعمل.', 'The code never changes, so what is printed keeps working.')}</p>}
          <Field label={t('يفتح', 'Opens')}><LinkEditor value={editing.link.target as LinkRef} ctx={fieldCtx} onChange={(v) => v && setEditing({ ...editing, link: { ...editing.link, target: v } })} /></Field>
          <div className="grid sm:grid-cols-4 gap-2">{UTM.map((k) => <Field key={k} label={k}><input className={inputClass} dir="ltr" maxLength={80} value={editing.link.utm[k] ?? ''}
            onChange={(e) => setEditing({ ...editing, link: { ...editing.link, utm: { ...editing.link.utm, [k]: e.target.value.replace(/[^A-Za-z0-9._~-]/g, '-') } } })} /></Field>)}</div>
          <label className="flex items-center gap-2 text-base font-bold"><input type="checkbox" className="w-4 h-4 accent-copper" checked={editing.link.active} onChange={(e) => setEditing({ ...editing, link: { ...editing.link, active: e.target.checked } })} />{t('يعمل', 'Active')}</label>
          <div className="flex gap-2"><Button onClick={() => void save()} disabled={!editing.link.code || !editing.link.label}><Save size={15} />{t('حفظ', 'Save')}</Button><Button tone="secondary" onClick={() => setEditing(null)}>{t('إلغاء', 'Cancel')}</Button></div>
        </div>}
        {links === null ? <LoadingShapes variant="list" label={t('جارٍ التحميل', 'Loading')} />
          : links.length ? <ul className="grid gap-2">{links.map((l) => <li key={l.code} className="flex flex-wrap items-center gap-3 border border-sand/60 rounded-xl px-4 py-3 bg-white">
            <div className="min-w-0 flex-1"><p className="font-bold">{l.label}{!l.active && <span className="ms-2 text-sm text-(--standard-earth)">({t('متوقف', 'off')})</span>}</p>
              <p className="text-sm text-(--standard-earth)" dir="ltr">{shortUrl(l.code)}</p></div>
            <span className="text-sm"><b>{l.hits}</b> <span className="text-sm text-(--standard-earth)">{t('فتح', 'opens')}</span></span>
            {l.last_hit_at && <span className="text-sm text-(--standard-earth)">{formatWhen(isAr, l.last_hit_at)}</span>}
            <Button tone="secondary" label={t('نسخ', 'Copy')} onClick={() => { void navigator.clipboard?.writeText(shortUrl(l.code)); setNotice(t('نُسخ الرابط.', 'Link copied.')); }}><Copy size={15} /></Button>
            <Button tone="secondary" onClick={() => setQr(l)}><QrCode size={15} />QR</Button>
            {can && <Button tone="secondary" label={t('تعديل', 'Edit')} onClick={() => setEditing({ link: { code: l.code, label: l.label, target: l.target, utm: l.utm, active: l.active }, old: l.code })}><Pencil size={15} /></Button>}
            {can && <Button tone="secondary" label={t('حذف', 'Delete')} onClick={() => void remove(l)}><Trash2 size={15} /></Button>}
          </li>)}</ul> : <EmptyState message={t('لا روابط بعد.', 'No links yet.')} />}
      </Panel>
      {/* P3: the QR code opens in the standard dialog (one at a time, Escape, focus back to the QR button). */}
      <Overlay open={!!qr} onClose={() => setQr(null)} title={qr?.label || t('رمز QR', 'QR code')}>
        {qr && <div className="grid gap-3">
          <div className="border border-sand rounded-xl p-3 bg-white" dangerouslySetInnerHTML={{ __html: svg }} />
          <p className="text-sm text-(--standard-earth) text-center" dir="ltr">{shortUrl(qr.code)}</p>
          {!host && <p className="text-sm text-brand-earth">{t('أضف نطاق الموقع أولًا حتى يحمل الرمز عنوانكم الكامل.', 'Add the site\'s domain first so the code carries your full address.')}</p>}
          <div className="flex gap-2 justify-center">
            <Button onClick={async () => download(`qr-${qr.code}.png`, await pngFrom(svg))}><Download size={15} />PNG</Button>
            <Button tone="secondary" onClick={() => download(`qr-${qr.code}.svg`, `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`)}><Download size={15} />SVG</Button>
          </div>
        </div>}
      </Overlay>
    </div>
  );
}
