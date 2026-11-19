/**
 * Settings → Sales → «لوحة المدير» (board.settings.manage): every alarm rule's switch, threshold,
 * urgency and escalation time; exceptions and disputes; targets for the team, a role or a person.
 * Thresholds and targets live in the workspace, not in code. The database validates each save.
 */
import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { Button } from './ui';
import { useHas } from '@/lib/access/useAccess';
import { loadBoardSettings, saveBoardSettings, type AlarmRuleSetting, type BoardSettings } from '@/lib/salesBoard/client';
import { metricLabel, ruleTitle, URGENCIES, urgencyLabel } from '@/lib/salesBoard/labels';
import { WsSelect } from './WorkspaceStandard';

type Subject = { kind: 'team' } | { kind: 'role'; id: string } | { kind: 'person'; id: string };
const UNIT: Record<AlarmRuleSetting['unit'], [string, string]> = { minutes: ['minutes', 'دقيقة'], hours: ['hours', 'ساعة'], days: ['days', 'يوم'], times: ['times', 'مرات'] };

export default function ManagerBoardSection({ isAr }: { isAr: boolean }) {
  const t = (en: string, ar: string) => (isAr ? ar : en);
  const allowed = useHas('sales', 'board.settings.manage');
  const [s, setS] = useState<BoardSettings | null>(null);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [subject, setSubject] = useState<Subject>({ kind: 'team' });
  const load = useCallback(() => {
    setError('');
    void loadBoardSettings().then(setS).catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, []);
  useEffect(() => { if (allowed) load(); }, [allowed, load]);
  if (!allowed) return <p>{t('Your role cannot change these settings.', 'دورك لا يسمح بتغيير هذه الإعدادات.')}</p>;
  if (error && !s) return (
    <div>
      <p role="alert" className="lz-banner mb-2">{error}</p>
      <Button tone="secondary" onClick={load}><RefreshCw size={15} aria-hidden="true" />{t('Retry', 'إعادة المحاولة')}</Button>
    </div>
  );
  if (!s) return <p role="status" className="text-sm">{t('Loading…', 'جارٍ التحميل…')}</p>;
  const save = async (action: 'rule_save' | 'board_save' | 'target_save', payload: Record<string, unknown>) => {
    try { setS(await saveBoardSettings(action, payload)); setError(''); setSaved(t('Saved', 'تم الحفظ')); }
    catch (e) { setSaved(''); setError(e instanceof Error ? e.message : String(e)); }
  };
  const rule = (r: AlarmRuleSetting, patch: Partial<AlarmRuleSetting>) => void save('rule_save', { ...r, ...patch });
  const targetOf = (metric: string) => s.targets.find((x) => x.metric === metric && (subject.kind === 'team' ? x.subject === 'team'
    : subject.kind === 'role' ? x.subject === 'role' && x.role_id === subject.id : x.subject === 'person' && x.user_id === subject.id))?.value ?? null;
  const setTarget = (metric: string, raw: string) => void save('target_save', { metric, subject: subject.kind, role_id: subject.kind === 'role' ? subject.id : null,
    user_id: subject.kind === 'person' ? subject.id : null, value: raw.trim() === '' ? null : Number(raw) });
  const subjectValue = subject.kind === 'team' ? 'team' : `${subject.kind}:${subject.id}`;
  const metrics = s.metrics;
  return (
    <div className="grid gap-5" dir={isAr ? 'rtl' : 'ltr'}>
      {error && <p role="alert" className="lz-banner">{error}</p>}
      {saved && !error && <p role="status" className="text-sm text-(--standard-success)">{saved}</p>}
      <section className="grid gap-2">
        <h3 className="font-bold text-(--standard-earth)">{t('Alarm rules', 'قواعد التنبيهات')}</h3>
        <p className="text-lg text-(--standard-earth)">{t('Each rule opens an alarm when its problem passes the threshold, and closes it when the problem is fixed. An empty escalation never escalates.', 'تفتح كل قاعدة تنبيهاً حين تتجاوز المشكلة الحد، وتغلقه حين تُعالج. التصعيد الفارغ لا يُصعِّد أبداً.')}</p>
        <div className="overflow-x-auto"><table className="lz-table min-w-[640px]">
          <thead><tr><th>{t('On', 'مفعّلة')}</th><th>{t('Rule', 'القاعدة')}</th><th>{t('Threshold', 'الحد')}</th><th>{t('Urgency', 'الأولوية')}</th><th>{t('Escalate after (minutes)', 'التصعيد بعد (دقائق)')}</th></tr></thead>
          <tbody>{s.rules.map((r) => <tr key={r.rule}>
            <td><input type="checkbox" aria-label={ruleTitle(r.rule, isAr)} checked={r.enabled} onChange={(e) => rule(r, { enabled: e.target.checked })} /></td>
            <td>{ruleTitle(r.rule, isAr)}</td>
            <td><span className="inline-flex items-center gap-1"><input key={r.threshold} type="number" min={0} className="w-20" defaultValue={r.threshold} aria-label={t('Threshold', 'الحد')} onBlur={(e) => { const v = Number(e.target.value); if (v !== r.threshold) rule(r, { threshold: v }); }} />{UNIT[r.unit][isAr ? 1 : 0]}</span></td>
            <td><WsSelect value={r.urgency} label={t('Urgency', 'الأولوية')} onChange={(e) => rule(r, { urgency: e.target.value as AlarmRuleSetting['urgency'] })} hideLabel>{URGENCIES.map((u) => <option key={u} value={u}>{urgencyLabel(u, isAr)}</option>)}</WsSelect></td>
            <td><input key={String(r.escalate_after_minutes)} type="number" min={0} className="w-24" defaultValue={r.escalate_after_minutes ?? ''} aria-label={t('Escalate after', 'التصعيد بعد')} onBlur={(e) => { const v = e.target.value.trim() === '' ? null : Number(e.target.value); if (v !== r.escalate_after_minutes) rule(r, { escalate_after_minutes: v }); }} /></td>
          </tr>)}</tbody>
        </table></div>
      </section>
      <section className="grid gap-2">
        <h3 className="font-bold text-(--standard-earth)">{t('Answers to alarms', 'الرد على التنبيهات')}</h3>
        <label className="flex items-center gap-2 text-base"><input type="checkbox" checked={s.answers_enabled} onChange={(e) => void save('board_save', { answers_enabled: e.target.checked })} />{t('Let people give an exception or dispute an alarm', 'السماح بتقديم استثناء أو اعتراض على تنبيه')}</label>
        <label className="flex flex-wrap items-center gap-2 text-base">{t('Escalate a client’s alarm when they reach', 'صعّد تنبيه العميل عند بلوغ')}<input key={s.repeat_alarms} type="number" min={0} className="w-16" defaultValue={s.repeat_alarms} aria-label={t('Alarms', 'التنبيهات')} onBlur={(e) => void save('board_save', { repeat_alarms: Number(e.target.value) })} />{t('alarms in', 'تنبيهات خلال')}<input key={`d${s.repeat_days}`} type="number" min={1} className="w-16" defaultValue={s.repeat_days} aria-label={t('Days', 'أيام')} onBlur={(e) => void save('board_save', { repeat_days: Number(e.target.value) })} />{t('days (0 is off)', 'يوماً (٠ يعني إيقاف)')}</label>
      </section>
      <section className="grid gap-2">
        <h3 className="font-bold text-(--standard-earth)">{t('Targets', 'الأهداف')}</h3>
        <p className="text-lg text-(--standard-earth)">{t('A person’s target wins over their role’s, and a role’s over the team’s. Counts are per month. Clear a box to remove the target.', 'هدف الشخص يسبق هدف دوره، وهدف الدور يسبق هدف الفريق. الأعداد شهرية. امسح الخانة لإزالة الهدف.')}</p>
        <WsSelect value={subjectValue} label={t('Targets for', 'الأهداف لـ')} onChange={(e) => { const [k, id] = e.target.value.split(':'); setSubject(k === 'role' || k === 'person' ? { kind: k, id: id! } : { kind: 'team' }); }} hideLabel>
          <option value="team">{t('The whole team', 'الفريق كله')}</option>
          <optgroup label={t('Roles', 'الأدوار')}>{s.roles.map((r) => <option key={r.id} value={`role:${r.id}`}>{isAr ? r.ar : r.en}</option>)}</optgroup>
          <optgroup label={t('People', 'الأشخاص')}>{s.people.map((p) => <option key={p.id} value={`person:${p.id}`}>{isAr ? p.ar : p.en}</option>)}</optgroup>
        </WsSelect>
        <div className="grid gap-2 sm:grid-cols-2">{metrics.map((m) => <label key={`${subjectValue}${m.metric}`} className="flex items-center justify-between gap-2 text-base"><span>{metricLabel(m.metric, isAr)}</span>
          <span className="inline-flex items-center gap-1"><input type="number" min={0} className="w-24" defaultValue={targetOf(m.metric) ?? ''} placeholder={m.team_default !== null ? String(m.team_default) : ''} aria-label={metricLabel(m.metric, isAr)} onBlur={(e) => { if (e.target.value !== String(targetOf(m.metric) ?? '')) setTarget(m.metric, e.target.value); }} />{m.kind === 'pct' ? (isAr ? '٪' : '%') : t('a month', 'شهرياً')}</span></label>)}</div>
      </section>
    </div>
  );
}
