/**
 * /m/styles: «الأنماط». Each marketing client is written, designed and laid out in its own styles: a style is learned
 * from that client's examples and shows a sample before it is approved (the writer's, designer's and brochure
 * designer's own pages). Here each client's default style of each kind is chosen; a package, a writing card and a
 * brochure for that client start from it (docs/marketing/content.md).
 */
import { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useHas } from '@/lib/access/useAccess';
import { clientName, useMarketingClient, useMarketingClients } from '@/lib/marketingClients';
import { contentApi, type ClientStyles, type StyleKind, type StyleRow, type StylesOverview } from '@/lib/marketingContent/api';
import { failureText } from '@/lib/marketingContent/words';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { SelectField } from '@/components/ui/standard/SelectField';
import { EmptyState, FailedState, LoadingShapes, NoAccessState } from '@/components/ui/standard/States';
import { StandardLink } from '@/components/ui/standard/Link';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { MarketingPageHead } from '../MarketingPageHead';
import { useLoad } from '../studio/common';
import './content.css';

const KINDS: { kind: StyleKind; ar: string; en: string; hintAr: string; hintEn: string; learn: string; page: string }[] = [
  { kind: 'writing', ar: 'الكتابة', en: 'Writing', hintAr: 'كيف تُكتب منشورات العميل وإعلاناته.', hintEn: 'How the client’s posts and ads are written.', learn: '/m/studio/learn', page: '/m/studio/profiles' },
  { kind: 'design', ar: 'التصميم', en: 'Design', hintAr: 'كيف تُرسم تصاميم العميل.', hintEn: 'How the client’s designs are drawn.', learn: '/m/studio/designer/learn', page: '/m/studio/designer/profiles' },
  { kind: 'brochure', ar: 'البروشور', en: 'Brochure', hintAr: 'كيف تُخرج بروشورات العميل.', hintEn: 'How the client’s brochures are laid out.', learn: '/m/studio/brochures?view=library', page: '/m/studio/brochures?view=library' },
];
const NONE = '__none__';

export function StylesPage() {
  const lang = useStandardLanguage();
  const ar = lang === 'ar';
  const t = (a: string, e: string) => (ar ? a : e);
  const location = useLocation();
  const { clientId } = useMarketingClient();
  const { me } = useMarketingClients();
  const canView = useHas('marketing', 'content.styles_view');
  const canSet = useHas('marketing', 'content.styles_default');
  const read = useLoad(() => (canView ? contentApi.styles(clientId) : Promise.resolve(null)), [canView, clientId]);
  const [saving, setSaving] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);

  const head = (
    <MarketingPageHead title={t('الأنماط', 'Styles')}
      help={t('لكل عميل أنماطه في الكتابة والتصميم والبروشور. يُتعلَّم النمط من أمثلة العميل، ويُعرض عليك نموذج منه قبل اعتماده. النمط المعتاد هنا هو ما تبدأ منه كل حزمة وكل عمل جديد لهذا العميل.',
        'Each client has its own writing, design and brochure styles. A style is learned from the client’s own examples and shows you a sample before it is approved. The default here is what every package and new piece of work for the client starts from.')}
      refresh={{ onClick: () => void read.reload(), busy: read.loading }} />
  );
  if (!canView) return <div className="mw-page mct-page">{head}<NoAccessState message={t('عرض الأنماط يحتاج صلاحية «عرض الأنماط».', 'Viewing styles needs the View styles permission.')} /></div>;

  async function choose(client: ClientStyles, kind: StyleKind, value: string) {
    const key = `${client.id}:${kind}`;
    setSaving(key); setSaved(null);
    try {
      await contentApi.setDefaultStyle(client.id, kind, value === NONE ? null : value);
      setFailure(null); await read.reload(); setSaved(key);
    } catch (e) {
      setFailure((old) => ({ message: failureText(e, lang, ['لم يُحفظ النمط المعتاد. أعد المحاولة.', 'The default style was not saved. Try again.']), attempt: (old?.attempt ?? 0) + 1 }));
    } finally { setSaving(null); }
  }

  const data = read.data;
  return (
    <div className="mw-page mct-page">
      {head}
      {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onClose={() => setFailure(null)} />}
      {read.error && !data ? <FailedState message={t('تعذّر تحميل الأنماط.', 'The styles could not be loaded.')} onRetry={read.retry} attempt={read.attempt} />
        : !data ? <LoadingShapes variant="cards" />
          : data.clients.length === 0 ? <EmptyState message={t('لا عملاء مسندون إليك بعد.', 'No clients are assigned to you yet.')} />
            : (
              <div className="mct-styles">
                {data.clients.map((c) => {
                  const client = me?.clients.find((x) => x.id === c.id);
                  return (
                    <section key={c.id} className="mct-card" aria-labelledby={`mct-style-${c.id}`}>
                      <h2 id={`mct-style-${c.id}`}>{client ? clientName(client, ar) : c.is_default ? t('الشركة نفسها', 'The company itself') : t('عميل', 'Client')}</h2>
                      {KINDS.map((k) => (
                        <StyleRowView key={k.kind} k={k} client={c} data={data} canSet={canSet} search={location.search}
                          busy={saving === `${c.id}:${k.kind}`} saved={saved === `${c.id}:${k.kind}`} onChoose={(v) => choose(c, k.kind, v)} />
                      ))}
                    </section>
                  );
                })}
              </div>
            )}
    </div>
  );
}

function StyleRowView({ k, client, data, canSet, search, busy, saved, onChoose }: {
  k: (typeof KINDS)[number]; client: ClientStyles; data: StylesOverview; canSet: boolean; search: string; busy: boolean; saved: boolean;
  onChoose: (value: string) => void;
}) {
  const ar = useStandardLanguage() === 'ar';
  const t = (a: string, e: string) => (ar ? a : e);
  const own = data[k.kind].filter((s) => s.client_id === client.id);
  const approved = own.filter((s) => s.status === 'approved');
  const waiting = own.filter((s) => s.status === 'draft' || s.status === 'building').length;
  const current = client[k.kind];
  const name = (s: StyleRow | undefined) => (s ? (ar ? s.name_ar : s.name_en) || s.name_ar : '');
  const currentName = current ? name(own.find((s) => s.id === current)) || t('نمط غير معتمد', 'A style not approved') : t('النمط القياسي', 'The standard style');
  const join = (path: string) => `${path}${path.includes('?') ? (search ? `&${search.slice(1)}` : '') : search}`;
  return (
    <div className="mct-style">
      <div className="mct-style__head">
        <h3>{t(k.ar, k.en)}</h3>
        {saved && <span className="mct-note" role="status">{t('حُفظ', 'Saved')}</span>}
      </div>
      <p className="mct-note">{t(k.hintAr, k.hintEn)}</p>
      {canSet && approved.length > 0
        ? <SelectField label={t(`نمط ${k.ar} المعتاد`, `Default ${k.en.toLowerCase()} style`)} value={current ?? NONE} disabled={busy}
          options={[{ value: NONE, label: t('النمط القياسي', 'The standard style') }, ...approved.map((s) => ({ value: s.id, label: name(s) }))]}
          onChange={onChoose} />
        : <span className="mct-style__value">{currentName}</span>}
      <p className="mct-note">
        {approved.length === 0
          ? t('لا نمط معتمد لهذا العميل بعد؛ يُستخدم النمط القياسي.', 'No approved style for this client yet; the standard style is used.')
          : t(`${approved.length === 1 ? 'نمط معتمد واحد' : approved.length === 2 ? 'نمطان معتمدان' : `${approved.length} أنماط معتمدة`}`, `${approved.length} approved`)}
        {waiting > 0 && t(` · ${waiting === 1 ? 'نمط بانتظار' : waiting === 2 ? 'نمطان بانتظار' : `${waiting} أنماط بانتظار`} اعتماد النموذج`, ` · ${waiting} waiting for their sample to be approved`)}
      </p>
      <div className="mct-actions">
        <StandardLink to={join(k.learn)} tap>{t('تعلّم نمطًا جديدًا', 'Learn a new style')}</StandardLink>
        {own.length > 0 && <StandardLink to={join(k.page)} tap>{t('كل الأنماط', 'All styles')}</StandardLink>}
      </div>
    </div>
  );
}
