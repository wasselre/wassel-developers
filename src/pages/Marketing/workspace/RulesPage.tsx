import { MarketingSaveBar, MarketingFieldControl } from '../StandardControls';
import { MarketingSelect, MarketingTick } from '../StandardControls';
import { MarketingButton } from '../StandardControls';
import { MarketingPageHead } from '../MarketingPageHead';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, BellRing, Play, Plus, Trash2 } from 'lucide-react';
import { ActionsMenu } from '@/components/ui/standard/ActionsMenu';
import { DataList, type DataColumn } from '@/components/ui/standard/DataList';
import { ShortList } from '@/components/ui/standard/ShortList';
import { LoadingShapes } from '@/components/ui/standard/States';
import { useHas } from '@/lib/access/useAccess';
import { useStudio, Status, dateText } from '../StudioWorkspace';
import { explain, needsReload, metricsOf, type RuleChange, type RuleMode, type Person, type Rule, type RuleCondition, type RuleDefinition, type RuleFile, type RuleLevel, type RuleList, type RuleOp, type RuleResult, type RuleRun } from './api';
import { useWorkspace } from './context';
import { METRIC_LABELS, MONEY_METRICS, conditionText, counted, metricValue, WORDS } from './facts';
import { createRequestOwner, type RequestTicket } from './requestIdentity';
import { displayNumber } from '../lib/displayNumber';
import { useMarketingClient } from '@/lib/marketingClients';
import './rulesPage.css';

const n = (_ar: boolean, v: unknown) => displayNumber(v, 2);
const LEVELS: [RuleLevel, string, string][] = [['app_campaign', 'حملاتنا على كل المنصات', 'Our campaigns on every platform'], ['campaign', 'حملات ميتا', 'Meta campaigns'], ['adset', 'المجموعات الإعلانية في ميتا', 'Meta ad sets'], ['ad', 'إعلانات ميتا', 'Meta ads']];
/** What a rule does when it matches (docs/marketing/campaigns.md). */
const MODES: [RuleMode, string, string, string, string][] = [
  ['alert', 'تنبيه', 'Alert', 'تنبّه من تختارهم فقط.', 'Only tells the people you choose.'],
  ['suggest', 'اقتراح', 'Suggest', 'تنبّه، وتضيف تغييرًا مقترحًا يقبله أو يرفضه صاحب الصلاحية في صفحة الحملة.', 'Tells people, and adds a suggested change that someone with the permission accepts or refuses on the campaign page.'],
  ['act', 'تنفيذ', 'Act', 'تنفّذ التغيير بنفسها، لكن فقط في حملة اعتُمدت ميزانيتها ووكيلها يعمل، وضمن الحدود المعتمدة. ما عدا ذلك يبقى اقتراحًا.', 'Makes the change itself, but only in a campaign whose budget is approved and whose agent is on, within the approved limits. Anything else stays a suggestion.'],
];
const ACTIONS: Record<string, [string, string]> = {
  pause: ['إيقاف الإعلان أو المجموعة أو الحملة في ميتا', 'Pause the ad, ad set or campaign at Meta'],
  stop_campaign: ['إيقاف الحملة', 'Stop the campaign'],
  raise_budget: ['طلب زيادة الميزانية (يحتاج اعتمادًا دائمًا)', 'Ask for more budget (always needs approval)'],
};
const actionsOf = (level: RuleLevel) => (level === 'app_campaign' ? ['stop_campaign', 'raise_budget'] : ['pause']);
const CHANGE_STATUS: Record<string, [string, string, 'good' | 'warning' | 'neutral' | 'info' | 'danger']> = {
  proposed: ['بانتظار القرار', 'Awaiting a decision', 'warning'], approved: ['مقبول', 'Accepted', 'info'], waiting: ['ينتظر', 'Waiting', 'info'],
  done: ['تم', 'Done', 'good'], failed: ['تعذّر', 'Failed', 'danger'], refused: ['مرفوض', 'Refused', 'neutral'], cancelled: ['أُلغي', 'Cancelled', 'neutral'],
};
const SKIP: Record<string, [string, string]> = {
  data_not_imported: ['لم يُفحص: أرقام ميتا لم تُستورد بعد. استورد أرقام ميتا («تحديث الآن» في الحملات) ثم افحص مرة أخرى.', 'Not checked: Meta’s numbers have never been imported. Import Meta’s numbers (Refresh now on Campaigns), then check again.'],
  data_partial: ['لم يُفحص: أرقام ميتا لا تغطي الفترة كلها. استورد أرقام ميتا («تحديث الآن» في الحملات) ثم افحص مرة أخرى.', 'Not checked: Meta’s numbers do not cover the whole window. Import Meta’s numbers (Refresh now on Campaigns), then check again.'],
  data_stale: ['لم يُفحص: آخر استيراد لأرقام ميتا قديم. استورد أرقام ميتا («تحديث الآن» في الحملات) ثم افحص مرة أخرى.', 'Not checked: Meta’s numbers were last imported too long ago. Import Meta’s numbers (Refresh now on Campaigns), then check again.'],
};
const REASON: Record<string, [string, string]> = {
  change_unresolved: ['تغيير في ميتا ينتظر التأكيد', 'A change at Meta awaits confirmation'], paused: ['موقوف', 'Paused'],
  paused_by_person: ['أوقفه شخص: يبقى موقوفًا ولا يُنبَّه عنه', 'Paused by a person: it stays paused and is not reported'],
  not_enough_data: ['بيانات غير كافية', 'Not enough data'], cooldown: ['نُبّه عنه مؤخرًا', 'Told about recently'], daily_limit: ['بلغ حد التنبيهات اليومي', 'Daily notice limit reached'],
  rule_off: ['القاعدة متوقفة: فحص تجريبي لم يُنبَّه فيه أحد', 'The rule is off: a trial check, nobody was told'],
  no_recipients: ['لا أحد يمكن تنبيهه', 'Nobody it may tell'],
};
const OUTCOME: Record<RuleResult['outcome'], [string, string, string]> = {
  matched: ['طابق', 'Matched', 'warning'], held: ['طابق ولم يُنبَّه', 'Matched, held back', 'info'], excluded: ['مستبعد', 'Excluded', 'neutral'], no_match: ['لا يطابق', 'No match', 'neutral'],
};

const EMPTY: RuleDefinition = {
  level: 'campaign', window_days: 7, conditions: [{ metric: 'cost_per_conversation', op: '>', value: 50 }], min_spend: 200,
  cooldown_hours: 24, max_notices_per_day: 5, cadence_minutes: 60, include_paused: false, recipients: [],
};
type StoredError = { cause: unknown };
const personName = (p: Person, ar: boolean) => (ar ? p.name_ar || p.name_en : p.name_en || p.name_ar) || p.email || '';

function RunLine({ run }: { run: RuleRun | null }) {
  const { text, ar } = useStudio();
  if (!run) return <span className="app-muted">{text('لم يُفحص بعد', 'Not checked yet')}</span>;
  const when = <span className="app-muted">{dateText(run.at, ar, true)}{run.automatic ? text(' · بعد استيراد', ' · after an import') : text(' · يدويًا', ' · by hand')}</span>;
  const version = text(` · الإصدار ${n(true, run.rule_version)}`, ` · version ${run.rule_version}`);
  if (run.status === 'skipped') return <span className="app-muted">{text(SKIP[run.reason ?? '']?.[0] ?? 'لم يُفحص', SKIP[run.reason ?? '']?.[1] ?? 'Not checked')}{version} · {when}</span>;
  const told = run.told ?? 0;
  const tellPart = run.notices > 0 && told > 0 ? text(` · نُبّه ${counted(true, told, WORDS.person)}`, ` · ${counted(false, told, WORDS.person)} told`)
    : run.matched > 0 && told === 0 ? text(' · لم يُنبَّه أحد', ' · nobody told') : '';
  return <span>{text(`فُحص ${n(true, run.checked)} · طابق ${n(true, run.matched)}`, `Checked ${run.checked} · matched ${run.matched}`)}{tellPart}{version} · {when}</span>;
}

/** /m/rules: notify-only rules over Meta's numbers. They never pause, turn on or change a budget. */
export function RulesPage() {
  const s = useStudio();
  const w = useWorkspace();
  const navigate = useNavigate();
  const canManage = useHas('marketing', 'rules.manage');
  const { clientId } = useMarketingClient();
  const [requests] = useState(() => createRequestOwner<string>());
  const [list, setList] = useState<RuleList | null>(null);
  const [readError, setReadError] = useState<StoredError | null>(null);
  const [actionError, setActionError] = useState<StoredError | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [pending, setPending] = useState<RequestTicket<string> | null>(null);
  const { text, ar } = s;
  const reading = pending !== null;
  const load = useCallback(async () => {
    const ticket = requests.begin('rules');
    if (!ticket) return;
    setPending(ticket); setList(null); setReadError(null);
    try {
      const outcome = await requests.run(ticket, () => w.api.view<RuleList>('rules', clientId ? { client: clientId } : {}));
      if (outcome.status === 'stale') return;
      if (outcome.status === 'error') { console.error('[marketing] rules', outcome.error); setReadError({ cause: outcome.error }); return; }
      setList(outcome.value); setReadError(null);
    } finally { setPending((current) => current === ticket ? null : current); }
  }, [requests, w.api, clientId]);
  useLayoutEffect(() => {
    requests.activate('rules');
    return () => requests.invalidate();
  }, [requests]);
  useEffect(() => { void load(); }, [load]);
  async function run(action: string, rule: Rule) {
    if (busy || reading || readError) return;
    const ticket = requests.begin('rules');
    if (!ticket) return;
    setBusy(rule.id); setActionError(null);
    try {
      const outcome = await requests.run(ticket, () => w.api.act(action, { id: rule.id, expected_version: rule.version }));
      if (outcome.status === 'stale') return;
      if (outcome.status === 'error') {
        console.error('[marketing] rule', action, outcome.error);
        setActionError({ cause: outcome.error }); if (needsReload(outcome.error)) await load();
        return;
      }
      await load();
    } finally { setBusy((current) => current === rule.id ? null : current); }
  }
  const rules = list?.rules ?? null;
  const unheard = (r: Rule) => r.definition.recipients.length === 0 || r.tellable === 0;
  const Forward = ar ? ArrowLeft : ArrowRight;
  const columns: DataColumn<Rule & Record<string, unknown>>[] = [
    { key: 'name', label: text('القاعدة', 'Rule'), kind: 'text', primary: true, phone: 'title', render: (r) => (
      <Link to={s.href(`/m/rules/${r.id}`)} className="rules-name standard-link"><bdi>{r.name}</bdi><Forward size={16} aria-hidden /></Link>) },
    { key: 'watches', label: text('تراقب', 'Watches'), kind: 'text', phone: 'fact', render: (r) => (
      <span className="rules-run">{text(LEVELS.find((l) => l[0] === r.definition.level)?.[1] ?? '', LEVELS.find((l) => l[0] === r.definition.level)?.[2] ?? '')}: {r.definition.conditions.map((c) => conditionText(c, r.definition.window_days, ar)).join(text(' و', ' and '))}</span>) },
    { key: 'enabled', label: text('الحالة', 'Status'), kind: 'status', phone: 'chip', value: (r) => (r.enabled ? text('مفعّلة', 'On') : text('متوقفة', 'Off')), render: (r) => (
      <span className="rules-state">
        <Status tone={r.enabled ? 'good' : 'neutral'}>{r.enabled ? text('مفعّلة', 'On') : text('متوقفة', 'Off')}</Status>
        {(r.definition.mode ?? 'alert') !== 'alert' && <Status tone="info">{text(MODES.find((m) => m[0] === r.definition.mode)?.[1] ?? '', MODES.find((m) => m[0] === r.definition.mode)?.[2] ?? '')}</Status>}
        {(r.actions_waiting ?? 0) > 0 && <Status tone="warning">{text(`${n(true, r.actions_waiting)} بانتظار القرار`, `${r.actions_waiting} awaiting a decision`)}</Status>}
        {r.definition.recipients.length === 0 && <Status tone="warning">{text('لا أحد يُنبَّه', 'Nobody to tell')}</Status>}
        {r.enabled && r.tellable === 0 && <span className="rules-warn">{text('لا أحد يُنبَّه: من اخترتهم لم يعودوا يستطيعون فتح القواعد', 'Nobody is told: the people chosen can no longer open the rules')}</span>}
      </span>) },
    { key: 'last_run', label: text('آخر فحص', 'Last check'), kind: 'text', phone: 'fact', render: (r) => <span className="rules-run"><RunLine run={r.last_run} /></span> },
  ];
  return (
    <div className="mw-page rules-page">
      <MarketingPageHead title={text('القواعد', 'Rules')}
        primary={canManage ? { label: text('قاعدة جديدة', 'New rule'), onClick: () => navigate(s.href('/m/rules/new')) } : undefined}
        help={<>
            <p>{text('القاعدة تخص العميل المختار وتغطي حملاته في كل مشاريعه: حملاتنا على كل المنصات، أو حملات ميتا ومجموعاتها وإعلاناتها.', 'A rule belongs to the chosen client and covers its campaigns in every project: our campaigns on every platform, or Meta’s campaigns, ad sets and ads.')}</p>
            <p>{text(
              'القاعدة تقرأ أرقام الحملات، وحين تكون مفعّلة تنبّه من تختارهم داخل التطبيق. القاعدة التي تقترح تضيف تغييرًا يقبله صاحب الصلاحية، والتي تنفّذ لا تعمل إلا في حملة اعتُمدت ميزانيتها ووكيلها يعمل. لا تشغّل قاعدةٌ إعلانًا ولا ترفع ميزانية بنفسها أبدًا. تُفحص القواعد المفعّلة بعد كل استيراد للأرقام. «افحص الآن» يجرّب القاعدة، ولا يُنبَّه أحد ما دامت متوقفة.',
              'A rule reads the campaigns’ numbers and, while it is on, tells the people you choose in the app. A rule that suggests adds a change someone with the permission accepts; one that acts works only in a campaign whose budget is approved and whose agent is on. No rule ever turns an ad on or raises a budget by itself. Rules that are on are checked after each import of the numbers. Check now tries a rule; nobody is told while it is off.')}</p>
        </>} />
      {list && !list.automatic && <p className="rules-note" role="note"><BellRing size={20} aria-hidden /> <span>{text(
        'تُفحص القواعد المفعّلة بعد كل استيراد لأرقام ميتا؛ الاستيراد عند شركتك يدوي، بالضغط على «تحديث الآن» في الحملات.',
        'Rules that are on are checked after each import of Meta’s numbers; your company imports by hand, with Refresh now on Campaigns.')}</span></p>}
      {actionError && <div className="app-notice danger" role="alert">{explain(actionError.cause, ar)}</div>}
      {readError && <div className="app-notice danger rules-alert" role="alert">
        <p>{explain(readError.cause, ar)}</p>
        <MarketingButton type="button" className="app-btn" disabled={busy !== null || reading} onClick={() => void load()} busy={Boolean(busy)}>{text('أعد المحاولة', 'Try again')}</MarketingButton>
      </div>}
      {reading && <LoadingShapes variant="list" rows={2} label={text('جارٍ تحميل القواعد…', 'Loading rules…')} />}
      {rules && rules.length === 0 && <div className="rules-card"><h2>{text('لا قواعد بعد', 'No rules yet')}</h2><p className="rules-quiet">{text('مثال: نبّهني إذا تجاوزت تكلفة المحادثة 50 ريالًا خلال أسبوع لحملة أنفقت 200\u00a0ر.س\u061c على الأقل.', 'Example: tell me when a campaign that spent at least SAR\u00a0200 pays more than SAR\u00a050 per conversation over a week.')}</p></div>}
      {rules && rules.length > 0 && (
        <div className="rules-list">
          <DataList rows={rules as Array<Rule & Record<string, unknown>>} columns={columns} totalShownElsewhere phoneFactColumns={1} rowActions={canManage ? (r) => [
            { key: 'check', text: r.enabled ? text('افحص الآن', 'Check now') : text('جرّب الآن', 'Try now'), label: text(`${r.enabled ? 'افحص' : 'جرّب'} الآن: ${r.name}`, `${r.enabled ? 'Check' : 'Try'} now: ${r.name}`), busy: busy !== null, onClick: () => void run('rule_check', r) },
            { key: 'switch', text: r.enabled ? text('أوقفها', 'Turn off') : text('فعّلها', 'Turn on'), label: `${r.enabled ? text('أوقفها', 'Turn off') : text('فعّلها', 'Turn on')}: ${r.name}`, busy: busy !== null, onClick: () => void run(r.enabled ? 'rule_disable' : 'rule_enable', r),
              disabledReason: !r.enabled && unheard(r) ? text('اختر من يُنبَّه واحفظ القاعدة أولًا', 'Choose who is told and save the rule first') : undefined },
          ] : undefined} />
        </div>
      )}
    </div>
  );
}

/** /m/rules/new and /m/rules/:ruleId: the rule, its versions, its checks and the last check's results. */
export function RulePage() {
  const { ruleId = 'new' } = useParams();
  const location = useLocation();
  const savedVersion = (location.state as { savedVersion?: unknown } | null)?.savedVersion;
  return <RuleDetail key={ruleId} ruleId={ruleId} savedVersion={typeof savedVersion === 'number' ? savedVersion : undefined} />;
}

function RuleDetail({ ruleId, savedVersion }: { ruleId: string; savedVersion?: number }) {
  const s = useStudio();
  const w = useWorkspace();
  const navigate = useNavigate();
  const canManage = useHas('marketing', 'rules.manage');
  const { text, ar } = s;
  const [requests] = useState(() => createRequestOwner<string>());
  const [file, setFile] = useState<RuleFile | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [name, setName] = useState('');
  const [def, setDef] = useState<RuleDefinition>(EMPTY);
  const [error, setError] = useState<StoredError | null>(null);
  const [readError, setReadError] = useState<StoredError | null>(null);
  const [readSettled, setReadSettled] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState<RequestTicket<string> | null>(null);
  const [pending, setPending] = useState<RequestTicket<string> | null>(null);
  const unsavedRef = useRef(false);
  const textRef = useRef(text); textRef.current = text;
  const savedNoticeShown = useRef(false);
  const [archiving, setArchiving] = useState(false);
  const [conflict, setConflict] = useState<{ latest: RuleFile | null } | null>(null);
  const isNew = ruleId === 'new';
  const { clientId } = useMarketingClient();
  const [campaigns, setCampaigns] = useState<{ id: string; name: string }[] | null>(null);
  const [canAct, setCanAct] = useState(false);
  const currentFile = !isNew && file?.rule.id === ruleId ? file : null;
  const reading = pending !== null;
  const isBusy = busy !== null;
  const load = useCallback(async (replaceDraft = false): Promise<boolean> => {
    const ticket = requests.begin(ruleId);
    if (!ticket) return false;
    setPending(ticket); setReadSettled(false); setReadError(null); setError(null);
    try {
      const outcome = await requests.run(ticket, async () => {
        if (isNew) {
          const list = await w.api.view<RuleList>('rules', clientId ? { client: clientId } : {});
          return { kind: 'new' as const, people: list.people, campaigns: list.campaigns ?? [], canAct: Boolean(list.can_act) };
        }
        return { kind: 'rule' as const, file: await w.api.view<RuleFile>('rule', { id: ruleId }) };
      });
      if (outcome.status === 'stale') return false;
      setReadSettled(true);
      if (outcome.status === 'error') {
        console.error('[marketing] rule', outcome.error);
        setReadError({ cause: outcome.error });
        return true;
      }
      if (outcome.value.kind === 'rule' && outcome.value.file.rule.id !== ruleId) {
        console.error('[marketing] rule response identity', new Error('The rule answer did not match the requested rule'));
        setReadError({ cause: new Error('rule_not_found') });
        return true;
      }
      if (outcome.value.kind === 'new') {
        setPeople(outcome.value.people); setCampaigns(outcome.value.campaigns); setCanAct(outcome.value.canAct);
        if (replaceDraft || !unsavedRef.current) { setFile(null); setName(''); setDef(EMPTY); setArchiving(false); }
      } else {
        const f = outcome.value.file;
        setPeople(f.people); setCanAct(Boolean(f.can_act));
        // A background refresh never moves the draft's base version from under its author.
        if (replaceDraft || !unsavedRef.current) {
          setFile(f); setName(f.rule.name); setDef({ ...EMPTY, ...f.rule.definition }); setArchiving(false);
        }
      }
      setReadError(null);
      if (!savedNoticeShown.current && typeof savedVersion === 'number') {
        savedNoticeShown.current = true;
        setMessage(textRef.current(`حُفظت · الإصدار ${n(true, savedVersion)} · متوقفة حتى تفعّلها`, `Saved · version ${savedVersion} · off until you turn it on`));
      }
      return true;
    } finally { setPending((current) => current === ticket ? null : current); }
  }, [requests, w.api, ruleId, isNew, savedVersion, clientId]);
  useEffect(() => { setConflict(null); setMessage(null); void load(); }, [load]);
  useLayoutEffect(() => {
    requests.activate(ruleId);
    return () => requests.invalidate();
  }, [requests, ruleId]);
  // A saved rule's file does not list the campaigns it may watch; they are read once the rule watches our campaigns.
  useEffect(() => {
    if (def.level !== 'app_campaign' || campaigns !== null || isNew) return;
    let live = true;
    void w.api.view<RuleList>('rules', clientId ? { client: clientId } : {}).then((l) => { if (live) setCampaigns(l.campaigns ?? []); }).catch((e) => { console.error('[marketing] rule campaigns', e); if (live) setCampaigns([]); });
    return () => { live = false; };
  }, [def.level, campaigns, isNew, w.api, clientId]);
  const setLevel = (level: RuleLevel) => setDef((d) => {
    const metrics = metricsOf(level);
    const action = d.mode && d.mode !== 'alert' ? { kind: actionsOf(level)[0] as 'pause' } : d.action;
    return { ...d, level, action, campaign_ids: level === 'app_campaign' ? d.campaign_ids : undefined,
      conditions: d.conditions.map((c) => (metrics.includes(c.metric) ? c : { ...c, metric: metrics[0]! })) };
  });
  const setMode = (mode: RuleMode) => setDef((d) => ({ ...d, mode, action: mode === 'alert' ? undefined : d.action && actionsOf(d.level).includes(d.action.kind) ? d.action : { kind: actionsOf(d.level)[0] as 'pause' } }));
  const changeColumns: DataColumn<RuleChange & Record<string, unknown>>[] = [
    { key: 'campaign', label: text('الحملة', 'Campaign'), kind: 'text', primary: true, phone: 'title', render: (a) => a.campaign_id
      ? <Link className="standard-link" to={s.href(`/m/campaigns/${a.campaign_id}?tab=agent`)}><bdi>{a.campaign ?? '—'}</bdi></Link> : <span>—</span> },
    { key: 'kind', label: text('التغيير', 'Change'), kind: 'text', phone: 'fact', render: (a) => <span>{text(a.reason_ar, a.reason_en)}</span> },
    { key: 'status', label: text('الحالة', 'Status'), kind: 'status', phone: 'chip', render: (a) => {
      const st = CHANGE_STATUS[a.status] ?? [a.status, a.status, 'neutral'];
      return <Status tone={st[2]}>{text(st[0], st[1])}</Status>;
    } },
    { key: 'created_at', label: text('متى', 'When'), kind: 'text', phone: 'fact', render: (a) => <span className="rules-run">{dateText(a.created_at, ar, true)}</span> },
  ];
  const setCondition = (i: number, patch: Partial<RuleCondition>) => setDef((d) => ({ ...d, conditions: d.conditions.map((c, j) => (j === i ? { ...c, ...patch } : c)) }));

  async function holdConflict(e: unknown): Promise<boolean> {
    if (isNew || !needsReload(e)) return false;
    const ticket = requests.begin(ruleId);
    if (!ticket) return true;
    setPending(ticket);
    try {
      const outcome = await requests.run(ticket, () => w.api.view<RuleFile>('rule', { id: ruleId }));
      if (outcome.status === 'stale') return true;
      let latest: RuleFile | null = null;
      if (outcome.status === 'error') console.error('[marketing] latest rule after conflict', outcome.error);
      else if (outcome.value.rule.id !== ruleId) console.error('[marketing] latest rule identity', new Error('The conflict answer did not match the requested rule'));
      else latest = outcome.value;
      // Read the newer file separately: the operator's name and definition stay exactly as typed.
      setConflict({ latest }); setReadError(null); setError(null); setMessage(null);
      return true;
    } finally { setPending((current) => current === ticket ? null : current); }
  }

  async function discardConflict() {
    if (isBusy || reading) return;
    const ticket = requests.begin(ruleId);
    if (!ticket) return;
    setBusy(ticket); setConflict(null); setError(null);
    setFile(null); setName(''); setDef(EMPTY); setArchiving(false); unsavedRef.current = false;
    try { await load(true); } finally { setBusy((current) => current === ticket ? null : current); }
  }

  async function save() {
    if (isBusy || reading || readError || conflict || !name.trim() || (!isNew && !currentFile)) return;
    const ticket = requests.begin(ruleId);
    if (!ticket) return;
    setBusy(ticket); setError(null); setMessage(null);
    try {
      const definition = { ...def, min_spend: def.min_spend === undefined || Number.isNaN(def.min_spend) ? undefined : def.min_spend };
      const outcome = await requests.run(ticket, () => w.api.act<{ id: string; version: number }>('rule_save', { id: isNew ? null : ruleId, name, definition, expected_version: currentFile?.rule.version }));
      if (outcome.status === 'stale') return;
      if (outcome.status === 'error') throw outcome.error;
      const r = outcome.value;
      setMessage(textRef.current(`حُفظت · الإصدار ${n(true, r.version)}`, `Saved · version ${r.version}`));
      setConflict(null);
      if (isNew) { navigate(s.href(`/m/rules/${r.id}`), { replace: true, state: { savedVersion: r.version } }); return; }
      await load(true);
    } catch (e) {
      console.error('[marketing] save rule', e);
      if (!await holdConflict(e) && requests.owns(ticket)) setError({ cause: e });
    } finally { setBusy((current) => current === ticket ? null : current); }
  }
  async function act(action: string) {
    if (!currentFile || unsaved || conflict || isBusy || reading || readError) return;
    const target = currentFile.rule;
    const ticket = requests.begin(ruleId);
    if (!ticket) return;
    setBusy(ticket); setError(null); setMessage(null);
    try {
      const outcome = await requests.run(ticket, () => w.api.act(action, { id: target.id, expected_version: target.version }));
      if (outcome.status === 'stale') return;
      if (outcome.status === 'error') throw outcome.error;
      if (action === 'rule_archive') { navigate(s.href('/m/rules')); return; }
      if (!unsavedRef.current && !await load()) return;
      setMessage(textRef.current(action === 'rule_check' ? 'فُحصت القاعدة: النتيجة أدناه.' : action === 'rule_enable' ? 'القاعدة مفعّلة.' : 'القاعدة متوقفة.',
        action === 'rule_check' ? 'The rule was checked: the outcome is below.' : action === 'rule_enable' ? 'The rule is on.' : 'The rule is off.'));
    } catch (e) {
      console.error('[marketing] rule', action, e);
      if (!await holdConflict(e) && requests.owns(ticket)) setError({ cause: e });
    } finally { setBusy((current) => current === ticket ? null : current); }
  }
  // Archive sits in the actions menu: its question takes the focus when it opens, and gives it back on «Keep it».
  const archiveRef = useRef<HTMLSpanElement>(null);
  useEffect(() => { if (archiving) archiveRef.current?.focus(); }, [archiving]);
  const keepRule = () => { setArchiving(false); document.querySelector<HTMLElement>('.rules-more button')?.focus(); };
  const readOnly = !canManage;
  const formDisabled = readOnly || isBusy || reading || Boolean(readError) || (!isNew && !currentFile);
  const actionDisabled = isBusy || reading || Boolean(readError) || Boolean(conflict);
  const nobody = def.recipients.length === 0;
  const savedDefinition = currentFile ? { ...EMPTY, ...currentFile.rule.definition } : null;
  const unsaved = Boolean(currentFile && (name !== currentFile.rule.name || JSON.stringify(def) !== JSON.stringify(savedDefinition)));
  unsavedRef.current = unsaved;
  const savedNobody = Boolean(currentFile && (currentFile.rule.definition.recipients.length === 0 || currentFile.rule.tellable === 0));
  // A greyed menu item says why (P1.5): the same states that closed the button before.
  const archiveReason = unsaved ? text('احفظ التعديل أولًا', 'Save your change first')
    : conflict ? text('اختر أولًا ما تفعله بالمحفوظ الأحدث', 'First choose what to do with the newer saved rule')
      : isBusy || reading ? text('جارٍ التحميل…', 'Loading…')
        : readError ? text('أعد تحميل القاعدة أولًا', 'Load the rule again first') : undefined;
  const money = (m: Record<string, unknown>, key: string, none: string) => {
    const v = m[key];
    if (v === null || v === undefined) return m[none] ? text(`لا نتيجة بعد · أنفق ${metricValue('spend', Number(m.spend ?? 0), true)}`, `None yet · spent ${metricValue('spend', Number(m.spend ?? 0), false)}`) : '—';
    return metricValue(key, Number(v), ar);
  };
  const Back = ar ? ArrowRight : ArrowLeft;
  const resultColumns: DataColumn<RuleResult & { id: string } & Record<string, unknown>>[] = [
    { key: 'name', label: text('العنصر', 'Item'), kind: 'text', primary: true, phone: 'title', render: (r) => <bdi>{r.name ?? r.meta_id}</bdi> },
    { key: 'outcome', label: text('النتيجة', 'Outcome'), kind: 'status', phone: 'chip', render: (r) => {
      const o = OUTCOME[r.outcome];
      const label = r.outcome === 'matched' && r.notified ? [text('نُبّه', 'Told'), 'warning'] as const : [text(o[0], o[1]), o[2]] as const;
      return <Status tone={label[1]}>{label[0]}</Status>;
    } },
    { key: 'reason', label: text('السبب', 'Why'), kind: 'text', phone: 'fact', render: (r) => <><span className="rules-cell-label">{text('السبب', 'Why')}</span>{r.reason ? text(REASON[r.reason]?.[0] ?? r.reason, REASON[r.reason]?.[1] ?? r.reason) : '—'}</> },
    { key: 'spend', label: text('الإنفاق', 'Spend'), kind: 'number', phone: 'number', value: (r) => r.metrics.spend, render: (r) => <><span className="rules-cell-label">{text('الإنفاق', 'Spend')}</span><span className="rules-figure">{r.metrics.spend == null ? '—' : metricValue('spend', Number(r.metrics.spend), ar)}</span></> },
    { key: 'cost_per_conversation', label: text('تكلفة المحادثة', 'Cost per conversation'), kind: 'number', phone: 'fact', value: (r) => r.metrics.cost_per_conversation, render: (r) => <><span className="rules-cell-label">{text('تكلفة المحادثة', 'Cost per conversation')}</span>{money(r.metrics, 'cost_per_conversation', 'no_conversations')}</> },
    { key: 'cost_per_lead', label: text(METRIC_LABELS.cost_per_lead[0], METRIC_LABELS.cost_per_lead[1]), kind: 'number', phone: 'fact', value: (r) => r.metrics.cost_per_lead, render: (r) => <><span className="rules-cell-label">{text(METRIC_LABELS.cost_per_lead[0], METRIC_LABELS.cost_per_lead[1])}</span>{money(r.metrics, 'cost_per_lead', 'no_leads')}</> },
  ];
  return (
    <div className="mw-page rules-page">
      <div className="rules-head">
      <Link className="app-btn rules-back" to={s.href('/m/rules')}><Back size={20} aria-hidden /> {text('القواعد', 'Rules')}</Link>
      <MarketingPageHead title={isNew ? text('قاعدة جديدة', 'New rule') : currentFile?.rule.name ?? (readSettled ? text('القاعدة', 'Rule') : text('جارٍ تحميل القاعدة…', 'Loading rule…'))}
        help={<p>{text('القاعدة تخص العميل المختار وتغطي حملاته في كل مشاريعه: حملاتنا على كل المنصات، أو حملات ميتا ومجموعاتها وإعلاناتها.', 'A rule belongs to the chosen client and covers its campaigns in every project: our campaigns on every platform, or Meta’s campaigns, ad sets and ads.')}</p>} />
      </div>
      {currentFile?.rule.enabled && currentFile.rule.tellable === 0 && <p className="rules-warn">{text('لا أحد يُنبَّه: من اخترتهم لم يعودوا يستطيعون فتح القواعد', 'Nobody is told: the people chosen can no longer open the rules')}</p>}
      {error && <div className="app-notice danger" role="alert">{explain(error.cause, ar)}</div>}
      {readError && <div className="app-notice danger rules-alert" role="alert">
        <p>{explain(readError.cause, ar)}</p>
        <MarketingButton type="button" className="app-btn" disabled={isBusy || reading} onClick={() => void load()}>{text('أعد المحاولة', 'Try again')}</MarketingButton>
      </div>}
      {reading && !currentFile && !isNew && <LoadingShapes variant="form" label={text('جارٍ التحميل…', 'Loading…')} />}
      {reading && (currentFile || isNew) && <p className="rules-quiet" role="status">{text('جارٍ التحميل…', 'Loading…')}</p>}
      {conflict && <div className="app-notice danger rules-alert" role="alert">
        <p>{conflict.latest
          ? text(`حفظ شخص آخر الإصدار ${n(true, conflict.latest.rule.version)} أثناء تعديلك. مسودتك، باسم القاعدة وإعداداتها، ما زالت هنا، ولم تُحفظ فوق تعديله. راجع تعديلك، ثم اختر بوضوح إن كنت تريد تركه وتحميل المحفوظ الأحدث.`,
            `Someone else saved version ${conflict.latest.rule.version} while you were editing. Your unsaved name and settings are still here; they were not saved over the newer work. Review your draft, then deliberately choose whether to discard it and load the latest saved rule.`)
          : text('حفظ شخص آخر هذه القاعدة أثناء تعديلك. مسودتك، باسم القاعدة وإعداداتها، ما زالت هنا، ولم تُحفظ فوق تعديله. تعذّرت قراءة المحفوظ الأحدث؛ يمكنك ترك تعديلك وإعادة المحاولة.',
            'Someone else saved this rule while you were editing. Your unsaved name and settings are still here; they were not saved over the newer work. The latest saved rule could not be read; you can discard your draft and try again.')}</p>
        <MarketingButton type="button" className="app-btn" disabled={isBusy || reading} onClick={() => void discardConflict()}>
          {text('اترك تعديلي وحمّل المحفوظ الأحدث', 'Discard my edits and load the latest saved rule')}
        </MarketingButton>
      </div>}
      <div role="status" aria-live="polite" className="mw-live">{message && <p className="app-notice">{message}</p>}</div>
      <div className={currentFile ? 'rules-columns' : undefined}>
      <section className={`rules-card rules-form${currentFile ? '' : ' rules-form--wide'}`} aria-label={text('القاعدة', 'The rule')}>
        <div className="rules-fields">
          <div><MarketingFieldControl label={<><span>{text('الاسم', 'Name')}</span></>} child={<input aria-label={text('الاسم', 'Name')} value={name} maxLength={120} disabled={formDisabled} onChange={(e) => setName(e.target.value)} />} /></div>
          <div>
            <MarketingSelect label={<><span>{text('تراقب', 'Watches')}</span></>} value={def.level} disabled={formDisabled} onChange={(e) => setLevel(e.target.value as RuleLevel)}>{LEVELS.map(([v, a, e]) => <option key={v} value={v}>{text(a, e)}</option>)}</MarketingSelect></div>
          <div>
            <MarketingFieldControl label={<><span>{text('الفترة (أيام)', 'Window (days)')}</span></>} child={<input aria-label={text('الفترة (أيام)', 'Window (days)')} type="number" min={1} max={90} value={def.window_days} disabled={formDisabled} onChange={(e) => setDef({ ...def, window_days: Number(e.target.value) })} />} /></div>
          <div>
            <MarketingFieldControl label={<><span>{text('أقل إنفاق ليُحكم عليه (ر.س)', 'Least spend to judge (SAR)')}</span></>} child={<input aria-label={text('أقل إنفاق ليُحكم عليه (ر.س)', 'Least spend to judge (SAR)')} type="number" min={0} value={def.min_spend ?? ''} disabled={formDisabled} onChange={(e) => setDef({ ...def, min_spend: e.target.value === '' ? undefined : Number(e.target.value) })} />} /></div>
        </div>
        <fieldset className="rules-group" disabled={formDisabled}>
          <legend>{text('ينبّه عندما تتحقق كل هذه الشروط', 'Tells people when all of these hold')}</legend>
          {def.conditions.map((c, i) => (
            <div key={i} className="rules-condition">
              <MarketingSelect label={text(`المقياس ${n(true, i + 1)}`, `Metric ${i + 1}`)} value={c.metric} onChange={(e) => setCondition(i, { metric: e.target.value as RuleCondition['metric'] })}>{metricsOf(def.level).map((m) => <option key={m} value={m}>{text(METRIC_LABELS[m][0], METRIC_LABELS[m][1])}</option>)}</MarketingSelect>
              <MarketingSelect label={text(`المقارنة ${n(true, i + 1)}`, `Comparison ${i + 1}`)} value={c.op} onChange={(e) => setCondition(i, { op: e.target.value as RuleOp })}><option value=">">{text('أكثر من', 'above')}</option><option value=">=">{text('لا يقل عن', 'at least')}</option><option value="<">{text('أقل من', 'below')}</option><option value="<=">{text('لا يزيد على', 'at most')}</option></MarketingSelect>
              <div className="rules-condition__value">
              <MarketingFieldControl label={text(`القيمة ${n(true, i + 1)}`, `Value ${i + 1}`)} child={<input type="number" min={0} value={c.value} aria-label={text(`القيمة ${n(true, i + 1)}`, `Value ${i + 1}`)} onChange={(e) => setCondition(i, { value: Number(e.target.value) })} />} />
              <span className={`rules-quiet${c.metric === 'ctr' ? '' : ' riyal-unit'}`}>{MONEY_METRICS.has(c.metric) ? text('ر.س', 'SAR') : ['ctr', 'budget_used_pct', 'pace_pct'].includes(c.metric) ? '%' : ''}</span>
              {def.conditions.length > 1 && <button type="button" className="rules-remove" onClick={() => setDef({ ...def, conditions: def.conditions.filter((_, j) => j !== i) })} aria-label={text(`احذف الشرط ${n(true, i + 1)}`, `Remove condition ${i + 1}`)}><Trash2 size={20} aria-hidden /></button>}
              </div>
            </div>
          ))}
          {def.conditions.length < 5 && <MarketingButton type="button" className="app-btn" onClick={() => setDef({ ...def, conditions: [...def.conditions, { metric: metricsOf(def.level).includes('spend') ? 'spend' : metricsOf(def.level)[0]!, op: '>', value: 0 }] })}><Plus size={14} aria-hidden /> {text('شرط آخر', 'Another condition')}</MarketingButton>}
          <p className="rules-quiet">{def.level === 'app_campaign'
            ? text('حملة أنفقت ولم تأتِ بزيارة أو حجز بعد تُعدّ أغلى من الحد حين يتجاوز إنفاقها وحده الحد. الإنفاق غير المعروف لا يُحسب صفرًا: الحملة لا تُفحص حتى يُعرف.', 'A campaign that spent and has no visit or booking yet counts as above the limit once its spend alone passes it. Unknown spend never counts as zero: the campaign is not judged until it is known.')
            : text('حملة أنفقت ولم تأتِ بمحادثة بعد تُعدّ أغلى من الحد حين يتجاوز إنفاقها وحده الحد.', 'A campaign that spent and has no conversation yet counts as above the limit once its spend alone passes it.')}</p>
        </fieldset>
        {def.level === 'app_campaign' && <fieldset className="rules-group" disabled={formDisabled}>
          <legend>{text('الحملات التي تراقبها', 'Campaigns it watches')}</legend>
          <p className="rules-quiet">{text('اترك الكل دون اختيار لتراقب كل الحملات الجارية لهذا العميل.', 'Leave all unticked to watch every running campaign of this client.')}</p>
          {campaigns === null && <p className="app-muted">{text('جارٍ تحميل الحملات…', 'Loading campaigns…')}</p>}
          {campaigns && campaigns.length === 0 && <p className="app-muted">{text('لا حملات جارية بعد.', 'No running campaigns yet.')}</p>}
          {campaigns && campaigns.length > 0 && <div className="rules-people">{campaigns.map((c) => (
            <div key={c.id}><MarketingTick label={<bdi>{c.name}</bdi>} checked={(def.campaign_ids ?? []).includes(c.id)}
              onChange={(e) => setDef({ ...def, campaign_ids: e.target.checked ? [...(def.campaign_ids ?? []), c.id] : (def.campaign_ids ?? []).filter((x) => x !== c.id) })} /></div>
          ))}</div>}
        </fieldset>}
        <fieldset className="rules-group" disabled={formDisabled}>
          <legend>{text('ما تفعله حين تتحقق الشروط', 'What it does when the conditions hold')}</legend>
          <div className="rules-fields">
            <div><MarketingSelect label={text('الطريقة', 'Mode')} value={def.mode ?? 'alert'} onChange={(e) => setMode(e.target.value as RuleMode)}>
              {MODES.map(([v, a, e]) => <option key={v} value={v} disabled={v !== 'alert' && !canAct && (def.mode ?? 'alert') !== v}>{text(a, e)}</option>)}</MarketingSelect></div>
            {(def.mode ?? 'alert') !== 'alert' && <div><MarketingSelect label={text('التغيير', 'Change')} value={def.action?.kind ?? actionsOf(def.level)[0]}
              onChange={(e) => setDef({ ...def, action: { kind: e.target.value as 'pause' } })}>
              {actionsOf(def.level).map((k) => <option key={k} value={k}>{text(ACTIONS[k]![0], ACTIONS[k]![1])}</option>)}</MarketingSelect></div>}
            {def.action?.kind === 'raise_budget' && (def.mode ?? 'alert') !== 'alert' && <div>
              <MarketingFieldControl label={text('مبلغ الزيادة (ر.س)', 'Increase (SAR)')} child={<input type="number" min={1} aria-label={text('مبلغ الزيادة (ر.س)', 'Increase (SAR)')} value={def.action.amount ?? ''}
                onChange={(e) => setDef({ ...def, action: { kind: 'raise_budget', amount: e.target.value === '' ? undefined : Number(e.target.value) } })} />} /></div>}
          </div>
          <p className="rules-quiet">{text(MODES.find((m) => m[0] === (def.mode ?? 'alert'))![3], MODES.find((m) => m[0] === (def.mode ?? 'alert'))![4])}</p>
          {!canAct && <p className="rules-quiet">{text('دورك يسمح بقواعد التنبيه فقط.', 'Your role allows alert rules only.')}</p>}
        </fieldset>
        <div className="rules-fields rules-fields--notices">
          <div>
            <MarketingFieldControl label={<><span>{text('لا ينبّه عن نفس العنصر قبل (ساعات)', 'No repeat notice for the same item for (hours)')}</span></>} child={<input aria-label={text('لا ينبّه عن نفس العنصر قبل (ساعات)', 'No repeat notice for the same item for (hours)')} type="number" min={1} max={168} value={def.cooldown_hours} disabled={formDisabled} onChange={(e) => setDef({ ...def, cooldown_hours: Number(e.target.value) })} />} /></div>
          <div>
            <MarketingFieldControl label={<><span>{text('أقصى تنبيهات في اليوم', 'Most notices a day')}</span></>} child={<input aria-label={text('أقصى تنبيهات في اليوم', 'Most notices a day')} type="number" min={1} max={50} value={def.max_notices_per_day} disabled={formDisabled} onChange={(e) => setDef({ ...def, max_notices_per_day: Number(e.target.value) })} />} /></div>
          <div className="rules-include"><MarketingTick label={<>{text('يشمل ما أوقفته ميتا (ما أوقفه شخص يبقى مستبعدًا)', 'Include items paused by Meta (what a person paused stays out)')}</>} checked={def.include_paused} disabled={formDisabled} onChange={(e) => setDef({ ...def, include_paused: e.target.checked })} /> </div>
        </div>
        <fieldset className="rules-group" disabled={formDisabled}>
          <legend>{text('من يُنبَّه داخل التطبيق', 'Who is told, in the app')}</legend>
          {people.length === 0 && !readSettled && <p className="app-muted">{text('جارٍ تحميل من يمكن تنبيههم…', 'Loading recipients…')}</p>}
          {people.length === 0 && readSettled && !readError && <p className="app-muted">{text('لا أحد يستطيع فتح القواعد بعد. أعطِ دورًا صلاحية عرض القواعد.', 'Nobody can open the rules yet. Give a role the permission to see rules.')}</p>}
          {people.length > 0 && <div className="rules-people">{people.map((p) => (
            <div key={p.id}>
              <MarketingTick label={<>{personName(p, ar)}</>} checked={def.recipients.includes(p.id)} onChange={(e) => setDef({ ...def, recipients: e.target.checked ? [...def.recipients, p.id].slice(0, 10) : def.recipients.filter((x) => x !== p.id) })} />
            </div>
          ))}</div>}
          {readSettled && !readError && nobody && <p className="rules-warn">{text('لم تختر أحدًا: تبقى القاعدة تجربة، ولا تُفعَّل قبل اختيار شخص واحد على الأقل.', 'Nobody is chosen: the rule stays a trial and cannot be turned on until you choose at least one person.')}</p>}
        </fieldset>
        {canManage && (
          <MarketingSaveBar>
            <MarketingButton className="app-btn primary" busy={isBusy} disabled={actionDisabled || !name.trim() || (!isNew && !currentFile)} onClick={() => void save()}>{isNew ? text('احفظ القاعدة', 'Save the rule') : text('احفظ التعديل', 'Save the change')}</MarketingButton>
            {currentFile && <MarketingButton className="app-btn" disabled={actionDisabled || unsaved} onClick={() => void act('rule_check')}><Play size={14} aria-hidden /> {currentFile.rule.enabled ? text('افحص الآن', 'Check now') : text('جرّب الآن', 'Try now')}</MarketingButton>}
            {currentFile && <MarketingButton className="app-btn" disabled={actionDisabled || unsaved || (!currentFile.rule.enabled && savedNobody)} onClick={() => void act(currentFile.rule.enabled ? 'rule_disable' : 'rule_enable')}>{currentFile.rule.enabled ? text('أوقفها', 'Turn off') : text('فعّلها', 'Turn on')}</MarketingButton>}
            {currentFile && <ActionsMenu className="rules-more" items={[{ key: 'archive', label: text('أرشفها', 'Archive'), onClick: () => setArchiving(true), disabledReason: archiveReason }]} />}
            {currentFile && archiving && (
              <span className="rules-confirm" role="group" aria-label={text('أرشفها', 'Archive')} tabIndex={-1} ref={archiveRef}>
                <span>{text('تُؤرشف القاعدة ولا تُفحص بعدها. يبقى سجلها.', 'The rule is archived and never checked again. Its history stays.')}</span>
                <MarketingButton className="app-btn danger" disabled={actionDisabled || unsaved} onClick={() => void act('rule_archive')}>{text('نعم، أرشفها', 'Yes, archive it')}</MarketingButton>
                <MarketingButton className="app-btn" onClick={keepRule}>{text('تراجع', 'Keep it')}</MarketingButton>
              </span>
            )}
            {isNew && <span className="rules-quiet rules-reason">{text('تبدأ القاعدة الجديدة متوقفة: جرّبها ثم فعّلها.', 'A new rule starts off: try it, then turn it on.')}</span>}
            {unsaved && <span className="rules-quiet rules-reason">{text('احفظ التعديل أولًا', 'Save your change first')}</span>}
            {currentFile && !currentFile.rule.enabled && savedNobody && !unsaved && <span className="rules-quiet rules-reason">{text('اختر من يُنبَّه واحفظ القاعدة أولًا', 'Choose who is told and save the rule first')}</span>}
          </MarketingSaveBar>
        )}
      </section>
      {currentFile && (
        <div className="rules-side">
          <section className="rules-card" aria-labelledby="mw-last">
            <h2 id="mw-last">{text('آخر فحص', 'Last check')}</h2>
            <p className="rules-run"><RunLine run={currentFile.runs[0] ?? null} /></p>
            {currentFile.runs.length > 1 && <>
              <h3>{text(`الفحوص السابقة (${n(true, currentFile.runs.length - 1)})`, `Earlier checks (${currentFile.runs.length - 1})`)}</h3>
              <ShortList label={text('الفحوص السابقة', 'Earlier checks')} limit={3} items={currentFile.runs.slice(1)} itemKey={(r) => r.id} renderItem={(r) => <span className="rules-run"><RunLine run={r} /></span>} />
            </>}
          </section>
          <section className="rules-card" aria-labelledby="rules-versions">
            <h2 id="rules-versions">{text(`الإصدارات (${n(true, currentFile.versions.length)})`, `Versions (${currentFile.versions.length})`)}</h2>
            <p className="rules-quiet">{text(`الإصدار الحالي ${n(true, currentFile.rule.version)}. كل حفظ أو تفعيل يضيف إصدارًا.`, `Current version ${currentFile.rule.version}. Every save or switch adds a version.`)}</p>
            <ShortList label={text('الإصدارات', 'Versions')} items={currentFile.versions} itemKey={(v) => String(v.version)} renderItem={(v) => <span className="rules-run">{text(`الإصدار ${n(true, v.version)}`, `Version ${v.version}`)} · {dateText(v.saved_at, ar, true)} · {s.personName(v.saved_by)} · {v.enabled ? text('مفعّلة', 'on') : text('متوقفة', 'off')}</span>} />
          </section>
        </div>
      )}
      </div>
      {currentFile && (currentFile.actions?.length ?? 0) > 0 && (
        <section className="rules-results" aria-labelledby="rules-changes">
          <h2 id="rules-changes">{text('ما اقترحته القاعدة أو نفّذته', 'What the rule suggested or did')}</h2>
          <DataList rows={currentFile.actions as Array<RuleChange & Record<string, unknown>>} columns={changeColumns} totalShownElsewhere phoneFactColumns={1} />
        </section>
      )}
      {currentFile && currentFile.results.length > 0 && (
        <section className="rules-results" aria-labelledby="rules-results">
          <h2 id="rules-results">{text('نتائج آخر فحص', 'Results of the last check')}</h2>
          <DataList rows={currentFile.results.map((r) => ({ ...r, id: r.meta_id }))} columns={resultColumns} totalShownElsewhere phoneFactColumns={1} />
        </section>
      )}
    </div>
  );
}
