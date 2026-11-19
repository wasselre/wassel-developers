import { MarketingSaveBar, MarketingFieldControl } from '../StandardControls';
import { MarketingSelect, MarketingTick } from '../StandardControls';
import { MarketingButton } from '../StandardControls';
import { MarketingPageTitle } from '../StandardControls';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { BellRing, Play, Plus, Trash2 } from 'lucide-react';
import { useHas } from '@/lib/access/useAccess';
import { useStudio, Status, dateText } from '../StudioWorkspace';
import { explain, needsReload, RULE_METRICS, type Person, type Rule, type RuleCondition, type RuleDefinition, type RuleFile, type RuleLevel, type RuleList, type RuleOp, type RuleResult, type RuleRun } from './api';
import { useWorkspace } from './context';
import { METRIC_LABELS, conditionText, counted, metricValue, WORDS } from './facts';
import { createRequestOwner, type RequestTicket } from './requestIdentity';
import { displayNumber } from '../lib/displayNumber';

const n = (_ar: boolean, v: unknown) => displayNumber(v, 2);
const LEVELS: [RuleLevel, string, string][] = [['campaign', 'الحملات', 'Campaigns'], ['adset', 'المجموعات الإعلانية', 'Ad sets'], ['ad', 'الإعلانات', 'Ads']];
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
  const canManage = useHas('marketing', 'rules.manage');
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
      const outcome = await requests.run(ticket, () => w.api.view<RuleList>('rules'));
      if (outcome.status === 'stale') return;
      if (outcome.status === 'error') { console.error('[marketing] rules', outcome.error); setReadError({ cause: outcome.error }); return; }
      setList(outcome.value); setReadError(null);
    } finally { setPending((current) => current === ticket ? null : current); }
  }, [requests, w.api]);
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
  return (
    <div className="mw-page">
      <div className="mw-section-head">
        <MarketingPageTitle>{text('القواعد', 'Rules')}</MarketingPageTitle>
        {canManage && <Link className="app-btn primary" to={s.href('/m/rules/new')}><Plus size={16} aria-hidden /> {text('قاعدة جديدة', 'New rule')}</Link>}
      </div>
      <p className="app-muted">{text('قاعدة على مستوى الشركة: يمكن أن تغطي الحملات والمجموعات الإعلانية والإعلانات في كل مشاريع الشركة.', 'Company-wide rule: it can cover campaigns, ad sets and ads in every company project.')}</p>
      <p className="app-notice" role="note"><BellRing size={16} aria-hidden /> {text(
        `القاعدة تقرأ أرقام ميتا، وحين تكون مفعّلة تنبّه من تختارهم داخل التطبيق. لا توقف إعلانًا ولا تشغّله ولا تغيّر ميزانية. تُفحص القواعد المفعّلة بعد كل استيراد لأرقام ميتا${list && !list.automatic ? '؛ الاستيراد عند شركتك يدوي، بالضغط على «تحديث الآن» في الحملات' : ''}. «افحص الآن» يجرّب القاعدة، ولا يُنبَّه أحد ما دامت متوقفة.`,
        `A rule reads Meta’s numbers and, while it is on, tells the people you choose in the app. It never pauses, turns on or changes a budget. Rules that are on are checked after each import of Meta’s numbers${list && !list.automatic ? '; your company imports by hand, with Refresh now on Campaigns' : ''}. Check now tries a rule; nobody is told while it is off.`)}</p>
      {actionError && <div className="app-notice danger" role="alert">{explain(actionError.cause, ar)}</div>}
      {readError && <div className="app-notice danger" role="alert">
        <p>{explain(readError.cause, ar)}</p>
        <MarketingButton type="button" className="app-btn" disabled={busy !== null || reading} onClick={() => void load()} busy={Boolean(busy)}>{text('أعد المحاولة', 'Try again')}</MarketingButton>
      </div>}
      {reading && <p className="app-muted" role="status">{text('جارٍ تحميل القواعد…', 'Loading rules…')}</p>}
      {rules && rules.length === 0 && <div className="app-empty"><h3>{text('لا قواعد بعد', 'No rules yet')}</h3><p>{text('مثال: نبّهني إذا تجاوزت تكلفة المحادثة 50 ريالًا خلال أسبوع لحملة أنفقت 200 ريال على الأقل.', 'Example: tell me when a campaign that spent at least SAR 200 pays more than SAR 50 per conversation over a week.')}</p></div>}
      {rules && rules.length > 0 && (
        <ul className="mw-rules">
          {rules.map((r) => {
            const nobody = r.definition.recipients.length === 0;
            return (
              <li key={r.id} className="mw-rule">
                <div>
                  <Link to={s.href(`/m/rules/${r.id}`)} className="mw-rule-name">{r.name}</Link>
                  <Status tone={r.enabled ? 'good' : 'neutral'}>{r.enabled ? text('مفعّلة', 'On') : text('متوقفة', 'Off')}</Status>
                  {nobody && <Status tone="warning">{text('لا أحد يُنبَّه', 'Nobody to tell')}</Status>}
                  {r.enabled && r.tellable === 0 && <Status tone="warning">{text('لا أحد يُنبَّه: من اخترتهم لم يعودوا يستطيعون فتح القواعد', 'Nobody is told: the people chosen can no longer open the rules')}</Status>}
                </div>
                <p>{text(LEVELS.find((l) => l[0] === r.definition.level)?.[1] ?? '', LEVELS.find((l) => l[0] === r.definition.level)?.[2] ?? '')}: {r.definition.conditions.map((c) => conditionText(c, r.definition.window_days, ar)).join(text(' و', ' and '))}</p>
                <RunLine run={r.last_run} />
                {canManage && (
                  <div className="mw-rule-actions">
                    <MarketingButton className="app-btn" disabled={busy !== null} onClick={() => void run('rule_check', r)} aria-label={text(`${r.enabled ? 'افحص' : 'جرّب'} الآن: ${r.name}`, `${r.enabled ? 'Check' : 'Try'} now: ${r.name}`)} busy={Boolean(busy)}><Play size={14} aria-hidden /> {r.enabled ? text('افحص الآن', 'Check now') : text('جرّب الآن', 'Try now')}</MarketingButton>
                    <MarketingButton className="app-btn" disabled={busy !== null || (!r.enabled && (nobody || r.tellable === 0))} title={!r.enabled && (nobody || r.tellable === 0) ? text('اختر من يُنبَّه واحفظ القاعدة أولًا', 'Choose who is told and save the rule first') : undefined}
                      onClick={() => void run(r.enabled ? 'rule_disable' : 'rule_enable', r)} aria-label={`${r.enabled ? text('أوقفها', 'Turn off') : text('فعّلها', 'Turn on')}: ${r.name}`} busy={Boolean(busy)}>{r.enabled ? text('أوقفها', 'Turn off') : text('فعّلها', 'Turn on')}</MarketingButton>
                    {!r.enabled && (nobody || r.tellable === 0) && <span className="app-muted">{text('اختر من يُنبَّه واحفظ القاعدة أولًا', 'Choose who is told and save the rule first')}</span>}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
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
          const list = await w.api.view<RuleList>('rules');
          return { kind: 'new' as const, people: list.people };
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
        setPeople(outcome.value.people);
        if (replaceDraft || !unsavedRef.current) { setFile(null); setName(''); setDef(EMPTY); setArchiving(false); }
      } else {
        const f = outcome.value.file;
        setPeople(f.people);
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
  }, [requests, w.api, ruleId, isNew, savedVersion]);
  useEffect(() => { setConflict(null); setMessage(null); void load(); }, [load]);
  useLayoutEffect(() => {
    requests.activate(ruleId);
    return () => requests.invalidate();
  }, [requests, ruleId]);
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
  const readOnly = !canManage;
  const formDisabled = readOnly || isBusy || reading || Boolean(readError) || (!isNew && !currentFile);
  const actionDisabled = isBusy || reading || Boolean(readError) || Boolean(conflict);
  const nobody = def.recipients.length === 0;
  const savedDefinition = currentFile ? { ...EMPTY, ...currentFile.rule.definition } : null;
  const unsaved = Boolean(currentFile && (name !== currentFile.rule.name || JSON.stringify(def) !== JSON.stringify(savedDefinition)));
  unsavedRef.current = unsaved;
  const savedNobody = Boolean(currentFile && (currentFile.rule.definition.recipients.length === 0 || currentFile.rule.tellable === 0));
  const money = (m: Record<string, unknown>, key: string, none: string) => {
    const v = m[key];
    if (v === null || v === undefined) return m[none] ? text(`لا نتيجة بعد · أنفق ${metricValue('spend', Number(m.spend ?? 0), true)}`, `None yet · spent ${metricValue('spend', Number(m.spend ?? 0), false)}`) : '—';
    return metricValue(key, Number(v), ar);
  };
  return (
    <div className="mw-page">
      <Link className="app-back" to={s.href('/m/rules')}>{text('→ القواعد', '← Rules')}</Link>
      <MarketingPageTitle>{isNew ? text('قاعدة جديدة', 'New rule') : currentFile?.rule.name ?? (readSettled ? text('القاعدة', 'Rule') : text('جارٍ تحميل القاعدة…', 'Loading rule…'))}</MarketingPageTitle>
      <p className="app-muted">{text('هذه قاعدة على مستوى الشركة: يمكن أن تغطي الحملات والمجموعات الإعلانية والإعلانات في كل مشاريع الشركة.', 'This is a company-wide rule: it can cover campaigns, ad sets and ads in every company project.')}</p>
      {isNew && <p className="app-muted">{text('تبدأ القاعدة الجديدة متوقفة: جرّبها ثم فعّلها.', 'A new rule starts off: try it, then turn it on.')}</p>}
      {currentFile?.rule.enabled && currentFile.rule.tellable === 0 && <p className="mw-warn">{text('لا أحد يُنبَّه: من اخترتهم لم يعودوا يستطيعون فتح القواعد', 'Nobody is told: the people chosen can no longer open the rules')}</p>}
      {error && <div className="app-notice danger" role="alert">{explain(error.cause, ar)}</div>}
      {readError && <div className="app-notice danger" role="alert">
        <p>{explain(readError.cause, ar)}</p>
        <MarketingButton type="button" className="app-btn" disabled={isBusy || reading} onClick={() => void load()}>{text('أعد المحاولة', 'Try again')}</MarketingButton>
      </div>}
      {reading && <p className="app-muted" role="status">{text('جارٍ التحميل…', 'Loading…')}</p>}
      {conflict && <div className="app-notice danger" role="alert">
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
      <section className="mw-section mw-rule-form" aria-label={text('القاعدة', 'The rule')}>
        <div className="app-field"><MarketingFieldControl label={<><span>{text('الاسم', 'Name')}</span></>} child={<input aria-label={text('الاسم', 'Name')} value={name} maxLength={120} disabled={formDisabled} onChange={(e) => setName(e.target.value)} />} /></div>
        <div className="mw-fields">
          <div className="app-field">
            <MarketingSelect label={<><span>{text('تراقب', 'Watches')}</span></>} value={def.level} disabled={formDisabled} onChange={(e) => setDef({ ...def, level: e.target.value as RuleLevel })}>{LEVELS.map(([v, a, e]) => <option key={v} value={v}>{text(a, e)}</option>)}</MarketingSelect></div>
          <div className="app-field">
            <MarketingFieldControl label={<><span>{text('الفترة (أيام)', 'Window (days)')}</span></>} child={<input aria-label={text('الفترة (أيام)', 'Window (days)')} type="number" min={1} max={90} value={def.window_days} disabled={formDisabled} onChange={(e) => setDef({ ...def, window_days: Number(e.target.value) })} />} /></div>
          <div className="app-field">
            <MarketingFieldControl label={<><span>{text('أقل إنفاق ليُحكم عليه (ر.س)', 'Least spend to judge (SAR)')}</span></>} child={<input aria-label={text('أقل إنفاق ليُحكم عليه (ر.س)', 'Least spend to judge (SAR)')} type="number" min={0} value={def.min_spend ?? ''} disabled={formDisabled} onChange={(e) => setDef({ ...def, min_spend: e.target.value === '' ? undefined : Number(e.target.value) })} />} /></div>
        </div>
        <fieldset className="mw-conditions" disabled={formDisabled}>
          <legend>{text('ينبّه عندما تتحقق كل هذه الشروط', 'Tells people when all of these hold')}</legend>
          {def.conditions.map((c, i) => (
            <div key={i} className="mw-condition">
              <MarketingSelect label={text(`المقياس ${n(true, i + 1)}`, `Metric ${i + 1}`)} value={c.metric} onChange={(e) => setCondition(i, { metric: e.target.value as RuleCondition['metric'] })}>{RULE_METRICS.map((m) => <option key={m} value={m}>{text(METRIC_LABELS[m][0], METRIC_LABELS[m][1])}</option>)}</MarketingSelect>
              <MarketingSelect label={text(`المقارنة ${n(true, i + 1)}`, `Comparison ${i + 1}`)} value={c.op} onChange={(e) => setCondition(i, { op: e.target.value as RuleOp })}><option value=">">{text('أكثر من', 'above')}</option><option value=">=">{text('لا يقل عن', 'at least')}</option><option value="<">{text('أقل من', 'below')}</option><option value="<=">{text('لا يزيد على', 'at most')}</option></MarketingSelect>
              <MarketingFieldControl label={text(`القيمة ${n(true, i + 1)}`, `Value ${i + 1}`)} child={<input type="number" min={0} value={c.value} aria-label={text(`القيمة ${n(true, i + 1)}`, `Value ${i + 1}`)} onChange={(e) => setCondition(i, { value: Number(e.target.value) })} />} />
              <span className="app-muted">{['spend', 'cost_per_conversation', 'cost_per_lead'].includes(c.metric) ? text('ر.س', 'SAR') : c.metric === 'ctr' ? '%' : ''}</span>
              {def.conditions.length > 1 && <button type="button" className="mw-icon-btn" onClick={() => setDef({ ...def, conditions: def.conditions.filter((_, j) => j !== i) })} aria-label={text(`احذف الشرط ${n(true, i + 1)}`, `Remove condition ${i + 1}`)}><Trash2 size={14} /></button>}
            </div>
          ))}
          {def.conditions.length < 5 && <MarketingButton type="button" className="app-btn" onClick={() => setDef({ ...def, conditions: [...def.conditions, { metric: 'spend', op: '>', value: 0 }] })}><Plus size={14} aria-hidden /> {text('شرط آخر', 'Another condition')}</MarketingButton>}
          <p className="app-muted">{text('حملة أنفقت ولم تأتِ بمحادثة بعد تُعدّ أغلى من الحد حين يتجاوز إنفاقها وحده الحد.', 'A campaign that spent and has no conversation yet counts as above the limit once its spend alone passes it.')}</p>
        </fieldset>
        <div className="mw-fields">
          <div className="app-field">
            <MarketingFieldControl label={<><span>{text('لا ينبّه عن نفس العنصر قبل (ساعات)', 'No repeat notice for the same item for (hours)')}</span></>} child={<input aria-label={text('لا ينبّه عن نفس العنصر قبل (ساعات)', 'No repeat notice for the same item for (hours)')} type="number" min={1} max={168} value={def.cooldown_hours} disabled={formDisabled} onChange={(e) => setDef({ ...def, cooldown_hours: Number(e.target.value) })} />} /></div>
          <div className="app-field">
            <MarketingFieldControl label={<><span>{text('أقصى تنبيهات في اليوم', 'Most notices a day')}</span></>} child={<input aria-label={text('أقصى تنبيهات في اليوم', 'Most notices a day')} type="number" min={1} max={50} value={def.max_notices_per_day} disabled={formDisabled} onChange={(e) => setDef({ ...def, max_notices_per_day: Number(e.target.value) })} />} /></div>
          <div className="app-check"><MarketingTick label={<>{text('يشمل ما أوقفته ميتا (ما أوقفه شخص يبقى مستبعدًا)', 'Include items paused by Meta (what a person paused stays out)')}</>} checked={def.include_paused} disabled={formDisabled} onChange={(e) => setDef({ ...def, include_paused: e.target.checked })} /> </div>
        </div>
        <fieldset className="mw-recipients" disabled={formDisabled}>
          <legend>{text('من يُنبَّه داخل التطبيق', 'Who is told, in the app')}</legend>
          {people.length === 0 && !readSettled && <p className="app-muted">{text('جارٍ تحميل من يمكن تنبيههم…', 'Loading recipients…')}</p>}
          {people.length === 0 && readSettled && !readError && <p className="app-muted">{text('لا أحد يستطيع فتح القواعد بعد. أعطِ دورًا صلاحية عرض القواعد.', 'Nobody can open the rules yet. Give a role the permission to see rules.')}</p>}
          {people.map((p) => (
            <div key={p.id} className="app-check">
              <MarketingTick label={<>{personName(p, ar)}</>} checked={def.recipients.includes(p.id)} onChange={(e) => setDef({ ...def, recipients: e.target.checked ? [...def.recipients, p.id].slice(0, 10) : def.recipients.filter((x) => x !== p.id) })} />

            </div>
          ))}
          {readSettled && !readError && nobody && <p className="mw-warn">{text('لم تختر أحدًا: تبقى القاعدة تجربة، ولا تُفعَّل قبل اختيار شخص واحد على الأقل.', 'Nobody is chosen: the rule stays a trial and cannot be turned on until you choose at least one person.')}</p>}
        </fieldset>
        {canManage && (
          <MarketingSaveBar>
            <MarketingButton className="app-btn primary" busy={isBusy} disabled={actionDisabled || !name.trim() || (!isNew && !currentFile)} onClick={() => void save()}>{isNew ? text('احفظ القاعدة', 'Save the rule') : text('احفظ التعديل', 'Save the change')}</MarketingButton>
            {currentFile && <MarketingButton className="app-btn" disabled={actionDisabled || unsaved} onClick={() => void act('rule_check')}><Play size={14} aria-hidden /> {currentFile.rule.enabled ? text('افحص الآن', 'Check now') : text('جرّب الآن', 'Try now')}</MarketingButton>}
            {currentFile && <MarketingButton className="app-btn" disabled={actionDisabled || unsaved || (!currentFile.rule.enabled && savedNobody)} onClick={() => void act(currentFile.rule.enabled ? 'rule_disable' : 'rule_enable')}>{currentFile.rule.enabled ? text('أوقفها', 'Turn off') : text('فعّلها', 'Turn on')}</MarketingButton>}
            {currentFile && (archiving ? (
              <span className="mw-confirm">
                <span>{text('تُؤرشف القاعدة ولا تُفحص بعدها. يبقى سجلها.', 'The rule is archived and never checked again. Its history stays.')}</span>
                <MarketingButton className="app-btn danger" disabled={actionDisabled || unsaved} onClick={() => void act('rule_archive')}>{text('نعم، أرشفها', 'Yes, archive it')}</MarketingButton>
                <MarketingButton className="app-btn" onClick={() => setArchiving(false)}>{text('تراجع', 'Keep it')}</MarketingButton>
              </span>
            ) : <MarketingButton className="app-btn danger" disabled={actionDisabled || unsaved} onClick={() => setArchiving(true)}>{text('أرشفها', 'Archive')}</MarketingButton>)}
            {unsaved && <span className="app-muted">{text('احفظ التعديل أولًا', 'Save your change first')}</span>}
            {currentFile && !currentFile.rule.enabled && savedNobody && !unsaved && <span className="app-muted">{text('اختر من يُنبَّه واحفظ القاعدة أولًا', 'Choose who is told and save the rule first')}</span>}
          </MarketingSaveBar>
        )}
        {currentFile && <p className="app-muted">{text(`الإصدار الحالي ${n(true, currentFile.rule.version)}. كل حفظ أو تفعيل يضيف إصدارًا.`, `Current version ${currentFile.rule.version}. Every save or switch adds a version.`)}</p>}
      </section>
      {currentFile && (
        <>
          <section className="mw-section" aria-labelledby="mw-last">
            <h2 id="mw-last">{text('آخر فحص', 'Last check')}</h2>
            <RunLine run={currentFile.runs[0] ?? null} />
            {currentFile.results.length > 0 && (
              <div className="app-table-wrap">
                <table className="app-table">
                  <thead><tr><th>{text('العنصر', 'Item')}</th><th>{text('النتيجة', 'Outcome')}</th><th>{text('السبب', 'Why')}</th><th>{text('الإنفاق', 'Spend')}</th><th>{text('تكلفة المحادثة', 'Cost per conversation')}</th><th>{text(METRIC_LABELS.cost_per_lead[0], METRIC_LABELS.cost_per_lead[1])}</th></tr></thead>
                  <tbody>{currentFile.results.map((r) => {
                    const o = OUTCOME[r.outcome]; const m = r.metrics as Record<string, unknown>;
                    const label = r.outcome === 'matched' && r.notified ? [text('نُبّه', 'Told'), 'warning'] as const : [text(o[0], o[1]), o[2]] as const;
                    return (
                      <tr key={r.meta_id}>
                        <th scope="row">{r.name ?? r.meta_id}</th>
                        <td><Status tone={label[1]}>{label[0]}</Status></td>
                        <td>{r.reason ? text(REASON[r.reason]?.[0] ?? r.reason, REASON[r.reason]?.[1] ?? r.reason) : '—'}</td>
                        <td>{m.spend == null ? '—' : metricValue('spend', Number(m.spend), ar)}</td>
                        <td>{money(m, 'cost_per_conversation', 'no_conversations')}</td>
                        <td>{money(m, 'cost_per_lead', 'no_leads')}</td>
                      </tr>
                    );
                  })}</tbody>
                </table>
              </div>
            )}
          </section>
          <details className="mw-history">
            <summary>{text(`الفحوص (${n(true, currentFile.runs.length)}) والإصدارات (${n(true, currentFile.versions.length)})`, `Checks (${currentFile.runs.length}) and versions (${currentFile.versions.length})`)}</summary>
            <ol>{currentFile.runs.map((r) => <li key={r.id}><RunLine run={r} /></li>)}</ol>
            <ol>{currentFile.versions.map((v) => <li key={v.version}>{text(`الإصدار ${n(true, v.version)}`, `Version ${v.version}`)} · {dateText(v.saved_at, ar, true)} · {s.personName(v.saved_by)} · {v.enabled ? text('مفعّلة', 'on') : text('متوقفة', 'off')}</li>)}</ol>
          </details>
        </>
      )}
    </div>
  );
}
