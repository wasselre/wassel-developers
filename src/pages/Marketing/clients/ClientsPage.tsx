/**
 * /m/clients: the clients this person sees, and adding one (docs/marketing/clients.md). A client is added in one step
 * with its main identity, named as the client; the rest is filled in its file.
 */
import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Overlay } from '@/components/ui/standard/Overlay';
import { FormRow, TextField } from '@/components/ui/standard/Field';
import { EmptyState, FailedState, LoadingShapes } from '@/components/ui/standard/States';
import { useStandardLanguage } from '@/components/ui/standard/language';
import { MarketingPageHead } from '../MarketingPageHead';
import { clientName, identityName, marketingClientsApi, refusalText, useMarketingClients, type MarketingClient } from '@/lib/marketingClients';
import './clients.css';

const STATUS: Record<MarketingClient['status'], [string, string]> = {
  active: ['نشط', 'Active'], paused: ['موقوف', 'Paused'], archived: ['مؤرشف', 'Archived'],
};

export function ClientsPage() {
  const ar = useStandardLanguage() === 'ar';
  const t = (a: string, e: string) => (ar ? a : e);
  const { me, status, load } = useMarketingClients();
  const navigate = useNavigate();
  const location = useLocation();
  const [adding, setAdding] = useState(false);
  const [nameAr, setNameAr] = useState('');
  const [nameEn, setNameEn] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const Chevron = ar ? ChevronLeft : ChevronRight;

  const addReason = status === 'error' ? t('تعذّر تحميل العملاء، فأعد المحاولة أولًا.', 'The clients could not be loaded; try again first.')
    : !me ? t('جارٍ التحميل…', 'Loading…')
    : !me.can.manage ? t('إضافة العملاء تحتاج صلاحية «إدارة العملاء».', 'Adding clients needs the Manage clients permission.')
    : !me.agency_clients_open ? t('إضافة عملاء غير الشركة لم تُفتح لهذه الشركة بعد.', 'Adding clients besides the company is not open for this company yet.')
      : undefined;

  async function add() {
    if (!nameAr.trim() && !nameEn.trim()) { setError(t('اكتب اسم العميل.', 'Enter the client’s name.')); return; }
    setBusy(true); setError('');
    try {
      const saved = await marketingClientsApi.saveClient({ name_ar: nameAr, name_en: nameEn });
      await load(true);
      setAdding(false); setNameAr(''); setNameEn('');
      navigate(`/m/clients/${saved.id}${location.search}`);
    } catch (e) {
      setError(refusalText(e, ar, ['تعذّر حفظ العميل. حاول مرة أخرى.', 'The client could not be saved. Try again.']));
    } finally { setBusy(false); }
  }

  const head = (
    <MarketingPageHead title={t('العملاء', 'Clients')}
      help={t('كل عميل له هوياته وحساباته ومشاريعه وأعماله، ولا يختلط شيء منها بعميل آخر. الشركة نفسها أول عميل دائمًا.',
        'Each client has its own identities, accounts, projects and work, and none of it mixes with another client’s. The company itself is always the first client.')}
      primary={{ label: t('إضافة عميل', 'Add client'), onClick: () => setAdding(true), disabledReason: addReason }} />
  );

  if (status === 'error') return <div className="mw-page mc-page">{head}<FailedState message={t('تعذّر تحميل العملاء.', 'The clients could not be loaded.')} onRetry={() => load(true)} /></div>;
  if (!me) return <div className="mw-page mc-page">{head}<LoadingShapes variant="list" /></div>;

  return (
    <div className="mw-page mc-page">
      {head}
      {me.clients.length === 0
        ? <EmptyState message={t('لا عملاء مسندون إليك بعد.', 'No clients are assigned to you yet.')} />
        : (
          <ul className="mc-list" aria-label={t('العملاء', 'Clients')}>
            {me.clients.map((c) => {
              const main = c.identities.find((i) => i.is_main);
              return (
                <li key={c.id}>
                  <Link className="mc-row" to={`/m/clients/${c.id}${location.search}`}>
                    <span className="mc-row__main">
                      <span className="mc-row__title">{clientName(c, ar)}</span>
                      <span className="mc-row__sub">
                        {[
                          c.is_default ? t('الشركة نفسها', 'The company itself') : main && identityName(main, ar) !== clientName(c, ar) ? identityName(main, ar) : null,
                          identityCount(c.identities.length, ar),
                        ].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                    {c.status !== 'active' && <span className="mc-tag">{t(...STATUS[c.status])}</span>}
                    <Chevron className="mc-row__go" aria-hidden />
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      <Overlay open={adding} onClose={() => { if (!busy) { setAdding(false); setError(''); } }} title={t('عميل جديد', 'New client')}
        primary={{ label: t('إضافة', 'Add'), onClick: add, busy }}
        secondary={{ label: t('إلغاء', 'Cancel'), onClick: () => { setAdding(false); setError(''); }, initialFocus: true }}>
        <FormRow>
          <TextField label={t('الاسم بالعربية', 'Name in Arabic')} value={nameAr} onChange={setNameAr} dir="rtl" autoFocus />
          <TextField label={t('الاسم بالإنجليزية', 'Name in English')} value={nameEn} onChange={setNameEn} dir="ltr" optional />
        </FormRow>
        <p className="mc-note">{t('تُنشأ له هوية رئيسية باسمه، وتصبح من فريقه. تكمل الباقي من ملفه.', 'A main identity is made in its name and you are assigned to it. Fill in the rest from its file.')}</p>
        {error && <p className="mc-error" role="alert">{error}</p>}
      </Overlay>
    </div>
  );
}

/** «هوية واحدة»، «هويتان»، «3 هويات»، «11 هوية». */
function identityCount(n: number, ar: boolean): string {
  if (!ar) return `${n} ${n === 1 ? 'identity' : 'identities'}`;
  if (n === 1) return 'هوية واحدة';
  if (n === 2) return 'هويتان';
  if (n >= 3 && n <= 10) return `${n} هويات`;
  return `${n} هوية`;
}
