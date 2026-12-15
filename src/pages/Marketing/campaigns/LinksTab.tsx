/**
 * «الروابط والرموز»: the counted links and QR codes a campaign prints on a billboard, a brochure or a stand. Each opens
 * the company's page, a WhatsApp chat whose first message carries the code, or a reviewed https address. A scan is
 * counted with nothing stored about the person.
 */
import { useMemo, useState } from 'react';
import { Copy, Download, Plus } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { ChoiceCards, Switch, TextField } from '@/components/ui/standard/Field';
import { HelpButton } from '@/components/ui/standard/HelpButton';
import { Overlay } from '@/components/ui/standard/Overlay';
import { SelectField } from '@/components/ui/standard/SelectField';
import { phone as phoneText } from '@/components/ui/standard/format';
import { OFFLINE_MEDIA, campaignLinkUrl, type CampaignLink, type OfflineMedium } from '@/lib/marketingCampaigns/api';
import { qrSvg } from '@/lib/website/qr';
import { dateText, useStudio } from '../StudioWorkspace';
import type { TabProps } from './CampaignPage';
import { MEDIUM_WORDS, errorText, isHttps, say } from './words';

const DEST: Record<CampaignLink['destination'], [string, string]> = {
  website: ['موقع الشركة', 'Company website'], whatsapp: ['واتساب', 'WhatsApp'], url: ['عنوان آخر', 'Another address'],
};

export function LinksTab({ data, api, f, reload }: TabProps) {
  const s = useStudio();
  const { ar, text: t } = s;
  const can = data.can.offline;
  const [adding, setAdding] = useState(false);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  async function toggle(link: CampaignLink) {
    try { await api.saveLink({ id: link.id, active: !link.active }); await reload(); } catch (e) {
      console.error('[campaigns] link', e);
      setFailure((x) => ({ message: errorText(e, ar), attempt: (x?.attempt ?? 0) + 1 }));
    }
  }
  async function copy(link: CampaignLink) {
    try { await navigator.clipboard.writeText(campaignLinkUrl(link.code)); setCopied(link.id); } catch {
      setFailure((x) => ({ message: t('تعذّر النسخ. انسخ الرابط من النص الظاهر.', 'Copying did not work. Copy the link from the text shown.'), attempt: (x?.attempt ?? 0) + 1 }));
    }
  }
  function download(link: CampaignLink) {
    const blob = new Blob([qrSvg(campaignLinkUrl(link.code))], { type: 'image/svg+xml' });
    const href = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = href; a.download = `qr-${link.code}.svg`; a.click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  }
  const head = (
    <div className="cmp-section-head">
      <h2>{t('الروابط والرموز', 'Links and codes')}</h2>
      <HelpButton topic={t('الروابط والرموز', 'Links and codes')}>
        <p>{t('لكل لوحة أو بروشور أو منصة في معرض رابط ورمز QR خاص بها، فتعرف أيّها جلب الناس. يُحسب كل مسح دون حفظ شيء عن صاحبه.', 'Each billboard, brochure or exhibition stand gets its own link and QR code, so you know which one brought people. Every scan is counted without storing anything about the person.')}</p>
        <p>{t('رمز واتساب يفتح محادثة برسالة أولى تحمل رمزاً مثل WSL-1A2B3C4D. وحين يطابق رقم المرسل عميلاً في وصل، يُنسب العميل إلى الحملة مرة واحدة.', 'A WhatsApp code opens a chat whose first message carries a code such as WSL-1A2B3C4D. When the sender’s number matches a client in Wassel, the client is credited to the campaign once.')}</p>
      </HelpButton>
      {can && <Button tone="secondary" icon={<Plus />} onClick={() => setAdding(true)}>{t('رابط جديد', 'New link')}</Button>}
    </div>
  );
  return (
    <section className="cmp-stack" aria-label={t('الروابط والرموز', 'Links and codes')}>
      {head}
      {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onClose={() => setFailure(null)} />}
      {data.links.length === 0 ? (
        <EmptyLine message={t('لا روابط بعد. أنشئ رابطاً لكل لوحة أو بروشور لتعرف ما جلبه كل منها.', 'No links yet. Make one for each billboard or brochure to see what each brought.')}
          action={can ? { label: t('رابط جديد', 'New link'), onClick: () => setAdding(true) } : undefined} />
      ) : (
        <ul className="cmp-links">
          {data.links.map((link) => <LinkCard key={link.id} link={link} f={f} can={can} copied={copied === link.id} onCopy={() => void copy(link)} onDownload={() => download(link)} onToggle={() => void toggle(link)} />)}
        </ul>
      )}
      {adding && <AddLink data={data} api={api} onClose={() => setAdding(false)} onSaved={reload} />}
    </section>
  );
}

function LinkCard({ link, f, can, copied, onCopy, onDownload, onToggle }: { link: CampaignLink; f: TabProps['f']; can: boolean; copied: boolean; onCopy: () => void; onDownload: () => void; onToggle: () => void }) {
  const s = useStudio();
  const { ar, text: t } = s;
  const url = campaignLinkUrl(link.code);
  const qr = useMemo(() => `data:image/svg+xml;utf8,${encodeURIComponent(qrSvg(url))}`, [url]);
  const where = link.destination === 'whatsapp' ? (link.whatsapp_phone ? phoneText(link.whatsapp_phone) : '—') : link.target_url ?? '—';
  return (
    <li className="cmp-link">
      <img className="cmp-link__qr" src={qr} alt={t(`رمز QR للرابط ${link.label || link.code}`, `QR code for ${link.label || link.code}`)} width={112} height={112} />
      <div className="cmp-link__body">
        <h3><bdi>{link.label || say(ar, MEDIUM_WORDS[link.placement as OfflineMedium], link.placement)}</bdi></h3>
        <p className="cmp-quiet">{say(ar, MEDIUM_WORDS[link.placement as OfflineMedium], link.placement)} · {say(ar, DEST[link.destination])}: <bdi dir="ltr">{where}</bdi></p>
        <p><bdi dir="ltr" className="cmp-link__url">{url}</bdi></p>
        <dl className="cmp-facts">
          <div><dt>{t('المسح والنقر', 'Scans and clicks')}</dt><dd><bdi>{f.n(link.hits)}</bdi></dd></div>
          <div><dt>{t('في الفترة', 'In the period')}</dt><dd><bdi>{f.n(link.hits_in_period)}</bdi></dd></div>
          <div><dt>{t('رسائل واتساب', 'WhatsApp messages')}</dt><dd><bdi>{f.n(link.messages)}</bdi></dd></div>
          <div><dt>{t('مهتمون', 'Interested')}</dt><dd><bdi>{f.n(link.interested)}</bdi></dd></div>
        </dl>
        {link.last_hit_at && <p className="cmp-quiet">{t('آخر مسح', 'Last scan')}: {dateText(link.last_hit_at, ar, true)}</p>}
        <div className="cmp-link__actions">
          <Button tone="quiet" icon={<Copy />} onClick={onCopy}>{copied ? t('نُسخ الرابط', 'Link copied') : t('انسخ الرابط', 'Copy the link')}</Button>
          <Button tone="quiet" icon={<Download />} onClick={onDownload}>{t('نزّل رمز QR', 'Download the QR code')}</Button>
        </div>
        <Switch label={t('الرابط يعمل', 'The link works')} checked={link.active} disabled={!can} onChange={onToggle}
          description={link.active ? t('المسح يفتح الوجهة ويُحسب.', 'A scan opens the destination and is counted.') : t('متوقف: من يمسحه يرى أن الرابط غير موجود.', 'Off: anyone who scans it is told the link does not exist.')} />
        {!can && <p className="cmp-reason">{t('تشغيل الرابط وإيقافه يحتاج صلاحية الحملات الميدانية.', 'Turning the link on or off needs the field campaigns permission.')}</p>}
      </div>
    </li>
  );
}

function AddLink({ data, api, onClose, onSaved }: { data: TabProps['data']; api: TabProps['api']; onClose: () => void; onSaved: () => Promise<void> }) {
  const s = useStudio();
  const { ar, text: t } = s;
  const c = data.campaign;
  const [label, setLabel] = useState('');
  const [placement, setPlacement] = useState<string>(c.offline_medium ?? 'other');
  const [destination, setDestination] = useState<CampaignLink['destination']>(data.whatsapp_lines.length ? 'whatsapp' : 'website');
  const [target, setTarget] = useState(c.destination_url ?? '');
  const [line, setLine] = useState(data.whatsapp_lines[0] ?? '');
  const [opening, setOpening] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const reason = !label.trim() ? t('اكتب اسماً يدلك على مكان الرابط، مثل «لوحة طريق الملك فهد».', 'Name where the link is placed, such as “King Fahd Road billboard”.')
    : destination === 'whatsapp' ? (line ? undefined : t('لا يوجد رقم واتساب مربوط لهذه الشركة. اربط رقماً أولاً أو اختر وجهة أخرى.', 'No WhatsApp number is connected for this company. Connect one first or choose another destination.'))
      : isHttps(target) ? undefined : t('اكتب عنواناً يبدأ بـ https://', 'Enter an address that starts with https://');
  async function save() {
    if (reason) return;
    setBusy(true);
    try {
      await api.saveLink({ campaign_id: c.id, label: label.trim(), placement, destination,
        ...(destination === 'whatsapp' ? { whatsapp_phone: line, whatsapp_text: opening.trim() || null } : { target_url: target.trim() }) });
      await onSaved();
      onClose();
    } catch (e) {
      console.error('[campaigns] new link', e);
      setFailure((x) => ({ message: errorText(e, ar, ['لم يُنشأ الرابط. ما كتبته ما زال هنا.', 'The link was not made. What you entered is still here.']), attempt: (x?.attempt ?? 0) + 1 }));
    } finally { setBusy(false); }
  }
  return (
    <Overlay open onClose={onClose} title={t('رابط ورمز جديد', 'New link and code')} closeBlocked={busy}
      primary={{ label: t('أنشئ الرابط', 'Make the link'), busy, disabledReason: reason, onClick: save }} secondary={{ label: t('إلغاء', 'Cancel'), onClick: onClose }}>
      <div className="cmp-form">
        {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onClose={() => setFailure(null)} />}
        <TextField label={t('مكان الرابط', 'Where it is placed')} required value={label} onChange={setLabel} placeholder={t('مثال: لوحة طريق الملك فهد', 'For example: King Fahd Road billboard')} />
        <SelectField label={t('الوسيلة', 'Medium')} value={placement} onChange={setPlacement} options={OFFLINE_MEDIA.map((m) => ({ value: m, label: say(ar, MEDIUM_WORDS[m]) }))} />
        <ChoiceCards label={t('أين يذهب من يمسحه؟', 'Where does a scan go?')} value={destination} onChange={(v) => setDestination(v as CampaignLink['destination'])}
          options={(['whatsapp', 'website', 'url'] as const).map((d) => ({ value: d, label: say(ar, DEST[d]),
            description: d === 'whatsapp' ? t('محادثة برسالة أولى تحمل رمز الحملة', 'A chat whose first message carries the campaign code') : d === 'website' ? t('صفحة في موقعكم مع وسم الحملة', 'A page on your site, tagged with the campaign') : t('أي عنوان آمن يبدأ بـ https', 'Any safe address starting with https') }))} />
        {destination === 'whatsapp' ? (
          <>
            {data.whatsapp_lines.length > 0
              ? <SelectField label={t('رقم واتساب', 'WhatsApp number')} value={line} onChange={setLine} options={data.whatsapp_lines.map((n) => ({ value: n, label: phoneText(n) }))} />
              : <p className="cmp-line" role="note">{t('لا يوجد رقم واتساب مربوط لهذه الشركة.', 'No WhatsApp number is connected for this company.')}</p>}
            <TextField label={t('نص الرسالة الأولى', 'First message text')} optional value={opening} onChange={setOpening} placeholder={t('مثال: أرغب بمعرفة المزيد عن المشروع', 'For example: I would like to know more about the project')}
              hint={t('يُضاف رمز الحملة إلى آخر الرسالة.', 'The campaign code is added to the end of the message.')} />
          </>
        ) : (
          <TextField label={t('العنوان', 'Address')} required type="url" dir="ltr" value={target} onChange={setTarget} placeholder="https://" />
        )}
      </div>
    </Overlay>
  );
}
