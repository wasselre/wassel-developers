import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { BellRing, Play, Plus, Trash2 } from 'lucide-react';
import { useHas } from '@/lib/access/useAccess';
import { useStudio, Status, dateText } from '../StudioWorkspace';
import { explain, RULE_METRICS, type Rule, type RuleCondition, type RuleDefinition, type RuleFile, type RuleLevel, type RuleOp, type RuleResult, type RuleRun } from './api';
import { useWorkspace } from './context';
import { METRIC_LABELS, conditionText } from './facts';

const n = (ar: boolean, v: number) => new Intl.NumberFormat(ar ? 'ar-SA' : 'en-SA', { maximumFractionDigits: 2 }).format(v);
const LEVELS: [RuleLevel, string, string][] = [['campaign', 'الحملات', 'Campaigns'], ['adset', 'المجموعات الإعلانية', 'Ad sets'], ['ad', 'الإعلانات', 'Ads']];
const SKIP: Record<string, [string, string]> = {
  data_not_imported: ['لم يُفحص: أرقام ميتا لم تُستورد بعد', 'Not checked: Meta’s numbers have never been imported'],
  data_partial: ['لم يُفحص: أرقام ميتا لا تغطي الفترة كلها', 'Not checked: Meta’s numbers do not cover the whole window'],
  data_stale: ['لم يُفحص: آخر استيراد لأرقام ميتا قديم', 'Not checked: Meta’s numbers were last imported too long ago'],
};
const REASON: Record<string, [string, string]> = {
  change_unresolved: ['تغيير في ميتا ينتظر التأكيد', 'A change at Meta awaits confirmation'], paused: ['موقوف', 'Paused'],
  not_enough_data: ['بيانات غير كافية', 'Not enough data'], cooldown: ['نُبّه عنه مؤخرًا', 'Notified recently'], daily_limit: ['بلغ حد التنبيهات اليومي', 'Daily notice limit reached'],
};
const OUTCOME: Record<RuleResult['outcome'], [string, string, string]> = {
  matched: ['نُبّه', 'Notified', 'warning'], held: ['طابق ولم يُنبَّه', 'Matched, held back', 'info'], excluded: ['مستبعد', 'Excluded', 'neutral'], no_match: ['لا يطابق', 'No match', 'neutral'],
};

const EMPTY: RuleDefinition = {
  level: 'campaign', window_days: 7, conditions: [{ metric: 'cost_per_conversation', op: '>', value: 50 }], min_spend: 200,
  cooldown_hours: 24, max_notices_per_day: 5, cadence_minutes: 60, include_paused: false, recipients: [],
};

function RunLine({ run }: { run: RuleRun | null }) {
  const { text, ar } = useStudio();
  if (!run) return <span className="app-muted">{text('لم يُفحص بعد', 'Not checked yet')}</span>;
  if (run.status === 'skipped') return <span className="app-muted">{text(SKIP[run.reason ?? '']?.[0] ?? 'لم يُفحص', SKIP[run.reason ?? '']?.[1] ?? 'Not checked')} · {dateText(run.at, ar, true)}</span>;
  return <span>{text(`فُحص ${n(true, run.checked)} · طابق ${n(true, run.matched)} · نُبّه ${n(true, run.notices)}`, `Checked ${run.checked} · matched ${run.matched} · notified ${run.notices}`)} · <span className="app-muted">{dateText(run.at, ar, true)}</span></span>;
}

/** /m/rules: notify-only rules over Meta's numbers. They never pause, turn on or change a budget. */
export function RulesPage() {
  const s = useStudio();
  const w = useWorkspace();
  const canManage = useHas('marketing', 'rules.manage');
  const [rules, setRules] = useState<Rule[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const { text, ar } = s;
  const load = useCallback(async () => {
    try { setRules((await w.api.view<{ rules: Rule[] }>('rules')).rules); setError(null); }
    catch (e) { console.error('[marketing] rules', e); setError(explain(e, ar)); }
  }, [w.api, ar]);
  useEffect(() => { void load(); }, [load]);
  async function run(action: string, rule: Rule) {
    setBusy(rule.id); setError(null);
    try { await w.api.act(action, { id: rule.id, expected_version: rule.version }); await load(); }
    catch (e) { console.error('[marketing] rule', action, e); setError(explain(e, ar)); }
    finally { setBusy(null); }
  }
  return (
    <div className="mw-page">
      <div className="mw-section-head">
        <h1>{text('القواعد', 'Rules')}</h1>
        {canManage && <Link className="app-btn primary" to="/m/rules/new"><Plus size={16} aria-hidden /> {text('قاعدة جديدة', 'New rule')}</Link>}
      </div>
      <p className="app-notice" role="note"><BellRing size={16} aria-hidden /> {text(
        'القاعدة تقرأ أرقام ميتا وتنبّه من تختارهم. لا توقف إعلانًا ولا تشغّله ولا تغيّر ميزانية. تُفحص عند الضغط على «افحص الآن»؛ الفحص التلقائي يحتاج مؤقتًا غير مفعّل لشركتك.',
        'A rule reads Meta’s numbers and tells the people you choose. It never pauses, turns on or changes a budget. It is checked when someone presses Check now; automatic checks need a timer that is off for your company.')}</p>
      {error && <div className="app-notice danger" role="alert">{error}</div>}
      {!rules && !error && <p className="app-muted" role="status">{text('جارٍ التحميل…', 'Loading…')}</p>}
      {rules && rules.length === 0 && <div className="app-empty"><h3>{text('لا قواعد بعد', 'No rules yet')}</h3><p>{text('مثال: نبّهني إذا تجاوزت تكلفة المحادثة ٥٠ ريالًا خلال أسبوع لحملة أنفقت ٢٠٠ ريال على الأقل.', 'Example: tell me when a campaign that spent at least 200 pays more than 50 per conversation over a week.')}</p></div>}
      {rules && rules.length > 0 && (
        <ul className="mw-rules">
          {rules.map((r) => (
            <li key={r.id} className="mw-rule">
              <div>
                <Link to={`/m/rules/${r.id}`} className="mw-rule-name">{r.name}</Link>
                <Status tone={r.enabled ? 'good' : 'neutral'}>{r.enabled ? text('مفعّلة', 'On') : text('متوقفة', 'Off')}</Status>
              </div>
              <p>{text(LEVELS.find((l) => l[0] === r.definition.level)?.[1] ?? '', LEVELS.find((l) => l[0] === r.definition.level)?.[2] ?? '')}: {r.definition.conditions.map((c) => conditionText(c, r.definition.window_days, ar)).join(text(' و', ' and '))}</p>
              <RunLine run={r.last_run} />
              {canManage && (
                <div className="mw-rule-actions">
                  <button className="app-btn" disabled={busy === r.id} onClick={() => void run('rule_check', r)}><Play size={14} aria-hidden /> {text('افحص الآن', 'Check now')}</button>
                  <button className="app-btn" disabled={busy === r.id} onClick={() => void run(r.enabled ? 'rule_disable' : 'rule_enable', r)}>{r.enabled ? text('أوقفها', 'Turn off') : text('فعّلها', 'Turn on')}</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** /m/rules/new and /m/rules/:ruleId: the rule, its versions, its checks and the last check's results. */
export function RulePage() {
  const { ruleId = 'new' } = useParams();
  const s = useStudio();
  const w = useWorkspace();
  const navigate = useNavigate();
  const canManage = useHas('marketing', 'rules.manage');
  const { text, ar, data } = s;
  const [file, setFile] = useState<RuleFile | null>(null);
  const [name, setName] = useState('');
  const [def, setDef] = useState<RuleDefinition>(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const isNew = ruleId === 'new';
  const load = useCallback(async () => {
    if (isNew) return;
    try {
      const f = await w.api.view<RuleFile>('rule', { id: ruleId });
      setFile(f); setName(f.rule.name); setDef({ ...EMPTY, ...f.rule.definition }); setError(null);
    } catch (e) { console.error('[marketing] rule', e); setError(explain(e, ar)); }
  }, [w.api, ruleId, isNew, ar]);
  useEffect(() => { void load(); }, [load]);
  const setCondition = (i: number, patch: Partial<RuleCondition>) => setDef((d) => ({ ...d, conditions: d.conditions.map((c, j) => (j === i ? { ...c, ...patch } : c)) }));

  async function save() {
    setBusy(true); setError(null);
    try {
      const definition = { ...def, min_spend: def.min_spend === undefined || Number.isNaN(def.min_spend) ? undefined : def.min_spend };
      const r = await w.api.act<{ id: string; version: number }>('rule_save', { id: isNew ? null : ruleId, name, definition, expected_version: file?.rule.version });
      if (isNew) navigate(`/m/rules/${r.id}`, { replace: true }); else await load();
    } catch (e) { console.error('[marketing] save rule', e); setError(explain(e, ar)); }
    finally { setBusy(false); }
  }
  async function act(action: string) {
    if (!file) return;
    setBusy(true); setError(null);
    try { await w.api.act(action, { id: file.rule.id, expected_version: file.rule.version }); if (action === 'rule_archive') navigate('/m/rules'); else await load(); }
    catch (e) { console.error('[marketing] rule', action, e); setError(explain(e, ar)); }
    finally { setBusy(false); }
  }
  const readOnly = !canManage;
  return (
    <div className="mw-page">
      <Link className="app-back" to="/m/rules">{text('→ القواعد', '← Rules')}</Link>
      <h1>{isNew ? text('قاعدة جديدة', 'New rule') : name}</h1>
      {error && <div className="app-notice danger" role="alert">{error}</div>}
      <section className="mw-section mw-rule-form" aria-label={text('القاعدة', 'The rule')}>
        <label className="app-field"><span>{text('الاسم', 'Name')}</span><input value={name} maxLength={120} disabled={readOnly} onChange={(e) => setName(e.target.value)} /></label>
        <div className="mw-fields">
          <label className="app-field"><span>{text('تراقب', 'Watches')}</span>
            <select value={def.level} disabled={readOnly} onChange={(e) => setDef({ ...def, level: e.target.value as RuleLevel })}>
              {LEVELS.map(([v, a, e]) => <option key={v} value={v}>{text(a, e)}</option>)}
            </select></label>
          <label className="app-field"><span>{text('الفترة (أيام)', 'Window (days)')}</span>
            <input type="number" min={1} max={90} value={def.window_days} disabled={readOnly} onChange={(e) => setDef({ ...def, window_days: Number(e.target.value) })} /></label>
          <label className="app-field"><span>{text('أقل إنفاق ليُحكم عليه', 'Least spend to judge')}</span>
            <input type="number" min={0} value={def.min_spend ?? ''} disabled={readOnly} onChange={(e) => setDef({ ...def, min_spend: e.target.value === '' ? undefined : Number(e.target.value) })} /></label>
        </div>
        <fieldset className="mw-conditions" disabled={readOnly}>
          <legend>{text('ينبّه عندما تتحقق كل هذه الشروط', 'Notifies when all of these hold')}</legend>
          {def.conditions.map((c, i) => (
            <div key={i} className="mw-condition">
              <select value={c.metric} aria-label={text('المقياس', 'Metric')} onChange={(e) => setCondition(i, { metric: e.target.value as RuleCondition['metric'] })}>
                {RULE_METRICS.map((m) => <option key={m} value={m}>{text(METRIC_LABELS[m][0], METRIC_LABELS[m][1])}</option>)}
              </select>
              <select value={c.op} aria-label={text('المقارنة', 'Comparison')} onChange={(e) => setCondition(i, { op: e.target.value as RuleOp })}>
                <option value=">">{text('أكثر من', 'above')}</option><option value=">=">{text('لا يقل عن', 'at least')}</option>
                <option value="<">{text('أقل من', 'below')}</option><option value="<=">{text('لا يزيد على', 'at most')}</option>
              </select>
              <input type="number" min={0} value={c.value} aria-label={text('القيمة', 'Value')} onChange={(e) => setCondition(i, { value: Number(e.target.value) })} />
              {def.conditions.length > 1 && <button type="button" className="mw-icon-btn" onClick={() => setDef({ ...def, conditions: def.conditions.filter((_, j) => j !== i) })} aria-label={text('احذف الشرط', 'Remove the condition')}><Trash2 size={14} /></button>}
            </div>
          ))}
          {def.conditions.length < 5 && <button type="button" className="app-btn" onClick={() => setDef({ ...def, conditions: [...def.conditions, { metric: 'spend', op: '>', value: 0 }] })}><Plus size={14} aria-hidden /> {text('شرط آخر', 'Another condition')}</button>}
        </fieldset>
        <div className="mw-fields">
          <label className="app-field"><span>{text('لا ينبّه عن نفس الإعلان قبل (ساعات)', 'No repeat notice for the same item for (hours)')}</span>
            <input type="number" min={1} max={168} value={def.cooldown_hours} disabled={readOnly} onChange={(e) => setDef({ ...def, cooldown_hours: Number(e.target.value) })} /></label>
          <label className="app-field"><span>{text('أقصى تنبيهات في اليوم', 'Most notices a day')}</span>
            <input type="number" min={1} max={50} value={def.max_notices_per_day} disabled={readOnly} onChange={(e) => setDef({ ...def, max_notices_per_day: Number(e.target.value) })} /></label>
          <label className="app-check"><input type="checkbox" checked={def.include_paused} disabled={readOnly} onChange={(e) => setDef({ ...def, include_paused: e.target.checked })} /> {text('يشمل الموقوف (يبقى الإيقاف كما هو)', 'Include paused items (the pause stands)')}</label>
        </div>
        <fieldset className="mw-recipients" disabled={readOnly}>
          <legend>{text('من يُنبَّه', 'Who is told')}</legend>
          {data.people.map((p) => (
            <label key={p.id} className="app-check">
              <input type="checkbox" checked={def.recipients.includes(p.id)}
                onChange={(e) => setDef({ ...def, recipients: e.target.checked ? [...def.recipients, p.id].slice(0, 10) : def.recipients.filter((x) => x !== p.id) })} />
              {s.personName(p.id)}
            </label>
          ))}
        </fieldset>
        {canManage && (
          <div className="mw-rule-actions">
            <button className="app-btn primary" disabled={busy || !name.trim()} onClick={() => void save()}>{isNew ? text('احفظ القاعدة', 'Save the rule') : text(`احفظ الإصدار ${n(true, (file?.rule.version ?? 0) + 1)}`, `Save version ${(file?.rule.version ?? 0) + 1}`)}</button>
            {file && <button className="app-btn" disabled={busy} onClick={() => void act('rule_check')}><Play size={14} aria-hidden /> {text('افحص الآن', 'Check now')}</button>}
            {file && <button className="app-btn" disabled={busy} onClick={() => void act(file.rule.enabled ? 'rule_disable' : 'rule_enable')}>{file.rule.enabled ? text('أوقفها', 'Turn off') : text('فعّلها', 'Turn on')}</button>}
            {file && <button className="app-btn danger" disabled={busy} onClick={() => void act('rule_archive')}>{text('أرشفها', 'Archive')}</button>}
          </div>
        )}
      </section>
      {file && (
        <>
          <section className="mw-section" aria-labelledby="mw-last">
            <h2 id="mw-last">{text('آخر فحص', 'Last check')}</h2>
            <RunLine run={file.runs[0] ?? null} />
            {file.results.length > 0 && (
              <div className="app-table-wrap">
                <table className="app-table">
                  <thead><tr><th>{text('العنصر', 'Item')}</th><th>{text('النتيجة', 'Outcome')}</th><th>{text('السبب', 'Why')}</th><th>{text('الإنفاق', 'Spend')}</th><th>{text('تكلفة المحادثة', 'Cost per conversation')}</th><th>{text('تكلفة العميل', 'Cost per person')}</th></tr></thead>
                  <tbody>{file.results.map((r) => {
                    const o = OUTCOME[r.outcome]; const m = r.metrics as Record<string, number | null>;
                    return (
                      <tr key={r.meta_id}>
                        <th scope="row">{r.name ?? r.meta_id}</th>
                        <td><Status tone={o[2]}>{text(o[0], o[1])}</Status></td>
                        <td>{r.reason ? text(REASON[r.reason]?.[0] ?? r.reason, REASON[r.reason]?.[1] ?? r.reason) : '—'}{m.paused_by_person ? text(' · أوقفه شخص', ' · paused by a person') : ''}</td>
                        <td>{m.spend == null ? '—' : n(ar, Number(m.spend))}</td>
                        <td>{m.cost_per_conversation == null ? '—' : n(ar, Number(m.cost_per_conversation))}</td>
                        <td>{m.cost_per_lead == null ? '—' : n(ar, Number(m.cost_per_lead))}</td>
                      </tr>
                    );
                  })}</tbody>
                </table>
              </div>
            )}
          </section>
          <details className="mw-history">
            <summary>{text(`الفحوص (${n(true, file.runs.length)}) والإصدارات (${n(true, file.versions.length)})`, `Checks (${file.runs.length}) and versions (${file.versions.length})`)}</summary>
            <ol>{file.runs.map((r) => <li key={r.id}><RunLine run={r} /> · {text(`الإصدار ${n(true, r.rule_version)}`, `version ${r.rule_version}`)}</li>)}</ol>
            <ol>{file.versions.map((v) => <li key={v.version}>{text(`الإصدار ${n(true, v.version)}`, `Version ${v.version}`)} · {dateText(v.saved_at, ar, true)} · {s.personName(v.saved_by)} · {v.enabled ? text('مفعّلة', 'on') : text('متوقفة', 'off')}</li>)}</ol>
          </details>
        </>
      )}
    </div>
  );
}
