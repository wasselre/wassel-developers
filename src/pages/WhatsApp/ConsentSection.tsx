/**
 * «جهات الاتصال والموافقات» (study https://claude.ai/artifact/LybGj53kY5XXXxzPtQVuS5, owner decision 2;
 * docs/whatsapp/workspace.md "Consent"). Who agreed to marketing and how, whose agreement was withdrawn, who asked
 * to stop, who turned marketing off in WhatsApp, and the words that stop or start messages. Opens with
 * whatsapp.consent.view or .manage; a row's consent window records or withdraws with .manage. Lists show only the
 * conversations the person may open (the database reads as them).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BadgeCheck, MessageCircle } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { DataList, type DataRow } from '@/components/ui/standard/DataList';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { ListControls, type ListView } from '@/components/ui/standard/ListControls';
import { FailedState, LoadingShapes } from '@/components/ui/standard/States';
import { formatFull } from '@/components/ui/standard/dates';
import { useCanAccessPage, usePermission } from '@/hooks/usePermission';
import { useHas } from '@/lib/access/useAccess';
import { useAppStore } from '@/stores/appStore';
import MarketingConsent from '@/pages/Chats/components/MarketingConsent';
import { WordList } from '@/pages/Settings/WhatsAppAssistant/parts';
import { BUILT_IN_OPT_OUT_EXACT, DEFAULT_OPT_OUT_PHRASES } from '@/lib/whatsappAgent/rules';
import { OPT_BACK_WORDS } from '@/lib/whatsappAgent/builtInWords';
import { CONSENT_VIEWS, howLabel, loadConsentList, loadStopWords, saveStopWords, type ConsentRow, type ConsentView, type StopWords } from '@/lib/whatsappCloud/consent';
import '@/pages/Settings/WhatsAppAssistant/assistant.css';

const PAGE = 50;
type Row = ConsentRow & DataRow;

const VIEW_WORDS: Record<ConsentView, [string, string]> = {
  agreed: ['Agreed to marketing', 'وافقوا على التسويق'],
  withdrawn: ['Agreement withdrawn', 'سُحبت موافقتهم'],
  stopped: ['Asked to stop', 'طلبوا الإيقاف'],
  marketing_off: ['Turned marketing off in WhatsApp', 'أوقفوا التسويق من واتساب'],
};
const EMPTY: Record<ConsentView, [string, string]> = {
  agreed: ['No customer has agreed to marketing yet. Record an agreement from a conversation: «Marketing consent».', 'لم يوافق أي عميل على التسويق بعد. سجّل الموافقة من المحادثة: «الموافقة على التسويق».'],
  withdrawn: ['No agreement has been withdrawn.', 'لم تُسحب أي موافقة.'],
  stopped: ['No customer has asked to stop.', 'لم يطلب أي عميل إيقاف الرسائل.'],
  marketing_off: ['No customer has turned marketing off in WhatsApp.', 'لم يوقف أي عميل التسويق من واتساب.'],
};

const number = (wid: string) => (wid.endsWith('@c.us') ? `+${wid.slice(0, -5)}` : wid);

function StopWordsCard({ ar }: { ar: boolean }) {
  const t = (en: string, arText: string) => (ar ? arText : en);
  const canManage = useHas('whatsapp', 'whatsapp.consent.manage');
  const [words, setWords] = useState<StopWords | null>(null);
  const [draft, setDraft] = useState<{ phrases: string[]; exact: string[] } | null>(null);
  const [failed, setFailed] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [problem, setProblem] = useState<{ attempt: number; message: string } | null>(null);

  const load = useCallback(() => {
    loadStopWords().then((next) => { setWords(next); setDraft({ phrases: next.opt_out_phrases, exact: next.opt_out_exact }); setFailed(0); })
      .catch((error: unknown) => { console.error('[consent] words:', error); setFailed((value) => value + 1); });
  }, []);
  useEffect(load, [load]);

  const changed = !!words && !!draft && (JSON.stringify(draft.phrases) !== JSON.stringify(words.opt_out_phrases) || JSON.stringify(draft.exact) !== JSON.stringify(words.opt_out_exact));
  const save = async () => {
    if (!words || !draft || saving) return;
    setSaving(true); setSaved(false);
    try {
      const next = await saveStopWords(draft.phrases, draft.exact, words.version);
      setWords(next); setDraft({ phrases: next.opt_out_phrases, exact: next.opt_out_exact }); setProblem(null); setSaved(true);
    } catch (error) {
      const message = error instanceof Error && /version_mismatch/.test(error.message)
        ? t('Someone changed these words meanwhile. Nothing was saved. Reload them and add yours again.', 'غيّر أحد هذه الكلمات في الأثناء. لم يُحفظ شيء. أعد تحميلها ثم أضف كلماتك من جديد.')
        : t('The words were not saved. Try again.', 'لم تُحفظ الكلمات. أعد المحاولة.');
      setProblem((current) => ({ attempt: (current?.attempt ?? 0) + 1, message }));
    }
    setSaving(false);
  };

  const noManage = t('Changing the words needs its own permission, which you do not have.', 'تغيير الكلمات يحتاج صلاحية خاصة لا تملكها.');
  return <section className="settings-std__section" aria-labelledby="wa-consent-words">
    <h2 id="wa-consent-words" className="settings-std__title">{t('Start and stop words', 'كلمات البدء والإيقاف')}</h2>
    <p className="settings-std__desc">{t('A customer who sends a stop word gets no more automatic messages, and their agreement to marketing is withdrawn. Sending a start word brings messages back and records their agreement.',
      'العميل الذي يرسل كلمة إيقاف لا تصله الرسائل التلقائية بعدها، وتُسحب موافقته على التسويق. وإذا أرسل كلمة البدء عادت رسائله وسُجّلت موافقته.')}</p>
    <p className="settings-std__desc">{t('Start words (the whole message): ', 'كلمات البدء (الرسالة كلها): ')}{OPT_BACK_WORDS.map((word, i) => <span key={word}>{i > 0 ? '، ' : ''}«<bdi>{word}</bdi>»</span>)}</p>
    {failed > 0 && !words
      ? <FailedState message={t('The words could not be loaded. Nothing changed. Try again.', 'تعذّر تحميل الكلمات. لم يتغيّر شيء. أعد المحاولة.')} attempt={failed} onRetry={load} />
      : !draft ? <LoadingShapes variant="list" rows={2} delay={0} label={t('Loading the words', 'جارٍ تحميل الكلمات')} />
      : <>
        <WordList t={t} anywhere heading={t('Stop wherever these appear', 'إيقاف أينما وردت هذه')} label={t('Add a word', 'أضف كلمة')} words={draft.phrases}
          locked={DEFAULT_OPT_OUT_PHRASES} disabled={!canManage} disabledReason={noManage} onChange={(phrases) => { setSaved(false); setDraft({ ...draft, phrases }); }} />
        <WordList t={t} heading={t('Stop when the whole message is', 'إيقاف إذا كانت الرسالة كلها')} label={t('Add a word', 'أضف كلمة')} words={draft.exact}
          locked={BUILT_IN_OPT_OUT_EXACT} disabled={!canManage} disabledReason={noManage} onChange={(exact) => { setSaved(false); setDraft({ ...draft, exact }); }} />
        {canManage && <div className="flex gap-2">
          <Button tone="main" onClick={save} busy={saving} result={saved ? 'saved' : undefined} onResultEnd={() => setSaved(false)}
            disabledReason={changed ? undefined : t('Nothing to save: add or remove a word first.', 'لا شيء للحفظ: أضف كلمة أو احذفها أولاً.')}>{t('Save the words', 'حفظ الكلمات')}</Button>
        </div>}
        {problem && <FailureBanner message={problem.message} attempt={problem.attempt} onClose={() => setProblem(null)} />}
      </>}
  </section>;
}

export default function ConsentSection({ ar }: { ar: boolean }) {
  const t = (en: string, arText: string) => (ar ? arText : en);
  const chatsModelId = useAppStore((state) => state.models.find((model) => model.name === 'chats')?.id ?? '');
  const canViewChats = usePermission(chatsModelId, 'view');
  const opensChats = useCanAccessPage('whatsapp_inbox') && !!chatsModelId && canViewChats;

  const [view, setView] = useState<ConsentView>('agreed');
  const [search, setSearch] = useState('');
  const [words, setWords] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [counts, setCounts] = useState<Record<ConsentView, number> | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [attempt, setAttempt] = useState(0);
  const [moreFailed, setMoreFailed] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const asked = useRef(0);

  useEffect(() => {
    const timer = window.setTimeout(() => setWords(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  const load = useCallback(async () => {
    const mine = ++asked.current;
    setStatus('loading'); setRows([]); setMoreFailed(0);
    try {
      const first = await loadConsentList(view, words, 0, PAGE);
      if (mine !== asked.current) return;
      setRows(first.rows.map((row) => ({ ...row, id: row.chat_wid })));
      setCounts(first.counts);
      setLimit(PAGE);
      setStatus('ready');
    } catch (error) {
      if (mine !== asked.current) return;
      console.error('[consent] list:', error);
      setStatus('failed');
      setAttempt((value) => value + 1);
    }
  }, [view, words]);
  useEffect(() => { void load(); }, [load]);

  const total = counts?.[view] ?? 0;
  const more = async (next: number) => {
    setLimit(next);
    if (next <= rows.length || rows.length >= total) return;
    const mine = asked.current;
    setMoreFailed(0);
    try {
      const page = await loadConsentList(view, words, rows.length, Math.min(200, next - rows.length));
      if (mine !== asked.current) return;
      setRows((current) => {
        const seen = new Set(current.map((row) => row.id));
        return [...current, ...page.rows.filter((row) => !seen.has(row.chat_wid)).map((row) => ({ ...row, id: row.chat_wid }))];
      });
    } catch (error) {
      console.error('[consent] more:', error);
      if (mine === asked.current) setMoreFailed((value) => value + 1);
    }
  };

  const views: ListView[] = useMemo(() => CONSENT_VIEWS.map((key) => ({ key, label: ar ? VIEW_WORDS[key][1] : VIEW_WORDS[key][0], count: counts?.[key] })), [counts, ar]);
  const when = (value: string) => formatFull(new Date(value), new Date(), ar ? 'ar' : 'en');
  const name = (row: Row) => row.name ?? row.phone ?? number(row.chat_wid);

  return <div className="grid min-w-0 gap-6" dir={ar ? 'rtl' : 'ltr'} data-consent-section>
    <section className="settings-std__section" aria-labelledby="wa-consent-people">
      <h2 id="wa-consent-people" className="settings-std__title">{t('Customers and consent', 'العملاء والموافقات')}</h2>
      <p className="settings-std__desc">{t('Marketing messages reach only customers who agreed to them, with how and when recorded. Service messages reach everyone who has not asked to stop. Imported customers are not counted as agreed.',
        'الرسائل التسويقية تصل فقط لمن وافق عليها، مع تسجيل كيف ومتى وافق. ورسائل الخدمة تصل كل من لم يطلب الإيقاف. العملاء المستوردون لا يُعدّون موافقين.')}</p>
      <ListControls views={views} activeView={view} onViewChange={(key) => setView(key as ConsentView)} viewsLabel={t('Consent groups', 'مجموعات الموافقة')}
        search={search} onSearchChange={setSearch} searchLabel={t('Search customers', 'البحث في العملاء')} searchPlaceholder={t('Name or number', 'الاسم أو الرقم')}
        quickFilters={[]} activeFilters={[]} onActiveFiltersChange={() => undefined} resultCount={total} totalShownElsewhere
        onClearFilters={() => { setView('agreed'); setSearch(''); setWords(''); }} stacked />
      {status === 'failed' && <FailedState message={t('The list could not be loaded. Nothing changed. Try again.', 'تعذّر تحميل القائمة. لم يتغيّر شيء. أعد المحاولة.')} attempt={attempt} onRetry={() => { void load(); }} />}
      {status === 'loading' && rows.length === 0
        ? <LoadingShapes variant="list" rows={4} delay={0} label={t('Loading customers', 'جارٍ تحميل العملاء')} />
        : status !== 'failed' && <DataList<Row> rows={rows} total={total} pageSize={PAGE} limit={limit} onLimitChange={(next) => { void more(next); }}
          resetKey={`${view}|${words}`} filtered={!!words} totalShownElsewhere
          empty={{ text: words ? t('No customer matches this search.', 'لا عميل يطابق هذا البحث.') : t(...EMPTY[view]) }}
          rowActionsLabel={t('Actions', 'الإجراءات')}
          rowActions={(row) => [
            { key: 'consent', label: t(`Marketing consent of ${name(row)}`, `الموافقة على التسويق: ${name(row)}`), text: t('Consent', 'الموافقة'),
              icon: <BadgeCheck size={20} aria-hidden="true" />, onClick: () => setOpen(row.chat_wid) },
            ...(opensChats && row.chat_record_id ? [{ key: 'chat', label: t(`Open the conversation with ${name(row)}`, `فتح المحادثة مع ${name(row)}`),
              text: t('Conversation', 'المحادثة'), icon: <MessageCircle size={20} aria-hidden="true" />, href: `/whatsapp-workspace/inbox/${row.chat_record_id}` }] : []),
          ]}
          columns={[
            { key: 'name', primary: true, kind: 'text', phone: 'title', label: t('Customer', 'العميل'), value: name },
            { key: 'number', kind: 'text', phone: 'fact', label: t('Number', 'الرقم'), value: (row) => row.phone ?? number(row.chat_wid),
              render: (row) => <bdi dir="ltr">{row.phone ?? number(row.chat_wid)}</bdi> },
            { key: 'how', kind: 'text', phone: 'fact', label: view === 'agreed' ? t('How they agreed', 'كيف وافق') : t('How', 'كيف'), value: (row) => howLabel(row.how, ar, view) },
            { key: 'when', kind: 'text', phone: 'fact', label: t('When', 'متى'), value: (row) => row.at, render: (row) => when(row.at) },
            ...(view === 'agreed' || view === 'withdrawn' ? [{ key: 'wording', kind: 'text' as const, label: t('What they agreed to', 'على ماذا وافق'), value: (row: Row) => row.wording ?? '—' }] : []),
          ]} />}
      {moreFailed > 0 && <FailedState message={t('More customers could not be loaded. The ones shown stay. Try again.', 'تعذّر تحميل المزيد من العملاء. يبقى المعروض كما هو. أعد المحاولة.')}
        attempt={moreFailed} onRetry={() => { void more(limit); }} />}
    </section>
    <StopWordsCard ar={ar} />
    {open && <MarketingConsent open chatWid={open} onClose={() => { setOpen(null); void load(); }} />}
  </div>;
}
