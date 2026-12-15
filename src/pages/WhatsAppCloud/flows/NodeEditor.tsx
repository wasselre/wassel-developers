// The step editor beside the canvas: a step's words, choices and where each answer leads.
import type { ReactNode } from 'react';
import { Flag, Plus, Trash2 } from 'lucide-react';
import { BUILDER_TYPES, linksOf, setLink, type Slot } from '@/lib/whatsappFlows/edit';
import type { FlowChoice, FlowCondition, FlowGraph, FlowNode, FlowNodeType, NodeId } from '@/lib/whatsappFlows/types';
import { templateBody, type CloudTag, type CloudTemplate, templateFileMissing } from '@/lib/whatsappCloud/data';
import { shapeOf } from '@/lib/whatsappCloud/templateParts';
import { Button, Field, inputClass } from '@/pages/Settings/Workspaces/ui';
import { nodeLabel, nodeSummary, slotLabel } from './labels';

interface Props {
  node: FlowNode;
  graph: FlowGraph;
  tags: CloudTag[];
  templates: CloudTemplate[];
  ar: boolean;
  isStart: boolean;
  onChange: (node: FlowNode) => void;
  onAddAfter: (slot: Slot, type: FlowNodeType) => void;
  onRemove: () => void;
  onMakeStart: () => void;
}

const WEEKDAYS: Array<[string, string]> = [['Sun', 'الأحد'], ['Mon', 'الاثنين'], ['Tue', 'الثلاثاء'], ['Wed', 'الأربعاء'], ['Thu', 'الخميس'], ['Fri', 'الجمعة'], ['Sat', 'السبت']];

function Text({ label, value, onChange, max, rows = 3, ltr = false }: { label: string; value: string; onChange: (v: string) => void; max?: number; rows?: number; ltr?: boolean }) {
  return (
    <Field label={label}>
      {rows > 1
        ? <textarea className={`${inputClass} min-h-20`} rows={rows} maxLength={max} value={value} dir={ltr ? 'ltr' : 'auto'} onChange={(e) => onChange(e.target.value)} />
        : <input className={inputClass} maxLength={max} value={value} dir={ltr ? 'ltr' : 'auto'} onChange={(e) => onChange(e.target.value)} />}
    </Field>
  );
}

export default function NodeEditor({ node, graph, tags, templates, ar, isStart, onChange, onAddAfter, onRemove, onMakeStart }: Props) {
  const t = (enText: string, arText: string) => (ar ? arText : enText);
  const others = graph.nodes.filter((n) => n.id !== node.id);
  const linkPicker = (slot: Slot, target: NodeId | null) => (
    <Field key={slot} label={`${slotLabel(node, slot, ar)} →`}>
      <select className={inputClass} value={target ?? ''} onChange={(e) => {
        const v = e.target.value;
        if (v.startsWith('new:')) onAddAfter(slot, v.slice(4) as FlowNodeType);
        else onChange(setLink(node, slot, v || null));
      }}>
        <option value="">{slot === 'otherwise' && node.type !== 'condition' ? t('Ask again', 'إعادة السؤال') : t('The flow ends', 'ينتهي المسار')}</option>
        {others.map((n) => <option key={n.id} value={n.id}>{`${nodeLabel(n.type, ar)} · ${nodeSummary(n, ar).slice(0, 40) || n.id}`}</option>)}
        <optgroup label={t('New step', 'خطوة جديدة')}>
          {BUILDER_TYPES.map((type) => <option key={type} value={`new:${type}`}>{`+ ${nodeLabel(type, ar)}`}</option>)}
        </optgroup>
      </select>
    </Field>
  );
  const choices = (list: FlowChoice[], max: number, titleMax: number, withDescription: boolean, write: (next: FlowChoice[]) => void): ReactNode => (
    <div className="space-y-2">
      {list.map((c, i) => (
        <div key={c.id} className="flex gap-2">
          <input className={inputClass} maxLength={titleMax} placeholder={t('Title', 'العنوان')} value={c.title} onChange={(e) => write(list.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))} />
          {withDescription && <input className={inputClass} maxLength={72} placeholder={t('Description', 'الوصف')} value={c.description ?? ''} onChange={(e) => write(list.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))} />}
          <Button tone="danger" label={t('Remove', 'حذف')} disabled={list.length === 1} onClick={() => write(list.filter((_, j) => j !== i))}><Trash2 size={14} /></Button>
        </div>
      ))}
      {list.length < max && (
        <Button tone="secondary" onClick={() => {
          const taken = new Set(list.map((c) => c.id));
          let n = list.length + 1;
          while (taken.has(`${node.id}_${n}`)) n += 1;
          write([...list, { id: `${node.id}_${n}`, title: '', next: null }]);
        }}><Plus size={14} />{t('Add a choice', 'إضافة خيار')}</Button>
      )}
    </div>
  );
  const timeout = (value: { minutes: number; next: NodeId | null } | undefined, write: (v: { minutes: number; next: NodeId | null } | undefined) => void) => (
    <label className="flex items-center gap-2 text-xs font-semibold text-charcoal/70">
      <input type="checkbox" checked={!!value} onChange={(e) => write(e.target.checked ? { minutes: 60, next: null } : undefined)} />
      {t('If no reply within', 'إن لم يرد خلال')}
      <input type="number" min={1} max={10080} className={`${inputClass} w-24`} disabled={!value} value={value?.minutes ?? 60} onChange={(e) => value && write({ ...value, minutes: Math.max(1, Number(e.target.value) || 1) })} />
      {t('minutes', 'دقيقة')}
    </label>
  );

  let body: ReactNode = null;
  switch (node.type) {
    case 'text':
      body = <Text label={t('Message — {{name}} is the customer\'s name', 'الرسالة — {{name}} اسم العميل')} value={node.text} max={4096} onChange={(text) => onChange({ ...node, text })} />;
      break;
    case 'media':
      body = (
        <>
          <Field label={t('Kind', 'النوع')}>
            <select className={inputClass} value={node.kind} onChange={(e) => onChange({ ...node, kind: e.target.value as typeof node.kind })}>
              <option value="image">{t('Picture', 'صورة')}</option>
              <option value="video">{t('Video', 'فيديو')}</option>
              <option value="document">{t('Document', 'مستند')}</option>
              <option value="audio">{t('Audio', 'صوت')}</option>
            </select>
          </Field>
          <Text label={t('Link (https://)', 'الرابط (https://)')} value={node.link} rows={1} ltr onChange={(link) => onChange({ ...node, link })} />
          {node.kind !== 'audio' && <Text label={t('Caption', 'التعليق')} value={node.caption ?? ''} max={1024} onChange={(caption) => onChange({ ...node, caption })} />}
          {node.kind === 'document' && <Text label={t('File name', 'اسم الملف')} value={node.filename ?? ''} rows={1} onChange={(filename) => onChange({ ...node, filename })} />}
        </>
      );
      break;
    case 'buttons':
    case 'list':
      body = (
        <>
          <Text label={t('Message', 'الرسالة')} value={node.text} max={node.type === 'buttons' ? 1024 : 4096} onChange={(text) => onChange({ ...node, text })} />
          <Text label={t('Title (optional)', 'العنوان (اختياري)')} value={node.header ?? ''} rows={1} max={60} onChange={(header) => onChange({ ...node, header })} />
          <Text label={t('Footer (optional)', 'التذييل (اختياري)')} value={node.footer ?? ''} rows={1} max={60} onChange={(footer) => onChange({ ...node, footer })} />
          {node.type === 'list' && <Text label={t('Menu button', 'زر القائمة')} value={node.button} rows={1} max={20} onChange={(button) => onChange({ ...node, button })} />}
          <Field label={node.type === 'buttons' ? t('Buttons (up to 3, 20 characters)', 'الأزرار (حتى 3، 20 حرفاً)') : t('Rows (up to 10, 24 characters)', 'الخيارات (حتى 10، 24 حرفاً)')}>
            {node.type === 'buttons'
              ? choices(node.buttons, 3, 20, false, (buttons) => onChange({ ...node, buttons }))
              : choices(node.rows, 10, 24, true, (rows) => onChange({ ...node, rows }))}
          </Field>
          <Text label={t('Keep the answer as (optional)', 'حفظ الإجابة باسم (اختياري)')} value={node.saveAs ?? ''} rows={1} ltr onChange={(saveAs) => onChange({ ...node, saveAs: saveAs || undefined })} />
          {timeout(node.timeout, (v) => onChange({ ...node, timeout: v }))}
        </>
      );
      break;
    case 'question':
      body = (
        <>
          <Text label={t('Question', 'السؤال')} value={node.text} max={4096} onChange={(text) => onChange({ ...node, text })} />
          <Field label={t('Expected answer', 'الإجابة المتوقعة')}>
            <select className={inputClass} value={node.expect} onChange={(e) => onChange({ ...node, expect: e.target.value as typeof node.expect })}>
              <option value="text">{t('Any text', 'أي نص')}</option>
              <option value="number">{t('A number', 'رقم')}</option>
              <option value="phone">{t('A phone number', 'رقم هاتف')}</option>
              <option value="email">{t('An email', 'بريد إلكتروني')}</option>
            </select>
          </Field>
          <Text label={t('Keep the answer as', 'حفظ الإجابة باسم')} value={node.saveAs} rows={1} ltr onChange={(saveAs) => onChange({ ...node, saveAs })} />
          <Text label={t('When the answer doesn\'t fit (optional)', 'عند إجابة غير مناسبة (اختياري)')} value={node.retry ?? ''} onChange={(retry) => onChange({ ...node, retry })} />
          {timeout(node.timeout, (v) => onChange({ ...node, timeout: v }))}
        </>
      );
      break;
    case 'condition':
      body = (
        <div className="space-y-3">
          {node.rules.map((rule, i) => {
            const write = (when: FlowCondition) => onChange({ ...node, rules: node.rules.map((r, j) => (j === i ? { ...r, when } : r)) });
            const w = rule.when;
            return (
              <div key={i} className="space-y-2 rounded-xl border border-sand/60 p-2">
                <div className="flex gap-2">
                  <select className={inputClass} value={w.subject} onChange={(e) => {
                    const subject = e.target.value as FlowCondition['subject'];
                    write(subject === 'tag' ? { subject, tag: tags[0]?.key ?? '', op: 'has' } : subject === 'var' ? { subject, name: 'answer', op: 'equals', value: '' } : subject === 'hours' ? { subject, from: '09:00', to: '17:00' } : { subject, days: [0, 1, 2, 3, 4] });
                  }}>
                    <option value="tag">{t('Has a tag', 'لديه وسم')}</option>
                    <option value="var">{t('A saved answer', 'إجابة محفوظة')}</option>
                    <option value="hours">{t('Time of day (Riyadh)', 'الوقت (الرياض)')}</option>
                    <option value="weekday">{t('Day of the week', 'يوم الأسبوع')}</option>
                  </select>
                  <Button tone="danger" label={t('Remove', 'حذف')} disabled={node.rules.length === 1} onClick={() => onChange({ ...node, rules: node.rules.filter((_, j) => j !== i) })}><Trash2 size={14} /></Button>
                </div>
                {w.subject === 'tag' && (
                  <div className="flex gap-2">
                    <select className={inputClass} value={w.op} onChange={(e) => write({ ...w, op: e.target.value as 'has' | 'lacks' })}>
                      <option value="has">{t('has', 'لديه')}</option>
                      <option value="lacks">{t('lacks', 'ليس لديه')}</option>
                    </select>
                    <select className={inputClass} value={w.tag} onChange={(e) => write({ ...w, tag: e.target.value })}>
                      {tags.map((tag) => <option key={tag.id} value={tag.key}>{ar ? tag.label_ar : tag.label_en}</option>)}
                    </select>
                  </div>
                )}
                {w.subject === 'var' && (
                  <div className="grid grid-cols-3 gap-2">
                    <input dir="ltr" className={inputClass} value={w.name} onChange={(e) => write({ ...w, name: e.target.value })} />
                    <select className={inputClass} value={w.op} onChange={(e) => write({ ...w, op: e.target.value as typeof w.op })}>
                      <option value="equals">{t('is', 'يساوي')}</option>
                      <option value="contains">{t('contains', 'يحتوي')}</option>
                      <option value="filled">{t('is filled', 'غير فارغة')}</option>
                      <option value="empty">{t('is empty', 'فارغة')}</option>
                    </select>
                    <input className={inputClass} disabled={w.op === 'filled' || w.op === 'empty'} value={w.value ?? ''} onChange={(e) => write({ ...w, value: e.target.value })} />
                  </div>
                )}
                {w.subject === 'hours' && (
                  <div className="flex items-center gap-2 text-xs">
                    <input type="time" className={inputClass} value={w.from} onChange={(e) => write({ ...w, from: e.target.value })} />
                    <span>→</span>
                    <input type="time" className={inputClass} value={w.to} onChange={(e) => write({ ...w, to: e.target.value })} />
                  </div>
                )}
                {w.subject === 'weekday' && (
                  <div className="flex flex-wrap gap-1">
                    {WEEKDAYS.map((d, day) => (
                      <label key={day} className="flex items-center gap-1 rounded-lg border border-sand px-2 py-1 text-xs">
                        <input type="checkbox" checked={w.days.includes(day)} onChange={(e) => write({ ...w, days: e.target.checked ? [...w.days, day].sort() : w.days.filter((x) => x !== day) })} />
                        {ar ? d[1] : d[0]}
                      </label>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
          <Button tone="secondary" onClick={() => onChange({ ...node, rules: [...node.rules, { when: { subject: 'tag', tag: tags[0]?.key ?? '', op: 'has' }, next: null }] })}><Plus size={14} />{t('Add a rule', 'إضافة قاعدة')}</Button>
        </div>
      );
      break;
    case 'tag':
      body = (
        <div className="space-y-2">
          {tags.map((tag) => {
            const state = node.add.includes(tag.key) ? 'add' : node.remove.includes(tag.key) ? 'remove' : 'keep';
            return (
              <label key={tag.id} className="flex items-center gap-2 text-sm">
                <span className="h-3 w-3 rounded-full" style={{ background: tag.color }} />
                <span className="flex-1">{ar ? tag.label_ar : tag.label_en}</span>
                <select className={`${inputClass} w-36`} value={state} onChange={(e) => {
                  const add = node.add.filter((k) => k !== tag.key);
                  const remove = node.remove.filter((k) => k !== tag.key);
                  if (e.target.value === 'add') add.push(tag.key);
                  if (e.target.value === 'remove') remove.push(tag.key);
                  onChange({ ...node, add, remove });
                }}>
                  <option value="keep">{t('Leave', 'دون تغيير')}</option>
                  <option value="add">{t('Add', 'إضافة')}</option>
                  <option value="remove">{t('Remove', 'إزالة')}</option>
                </select>
              </label>
            );
          })}
          {tags.length === 0 && <p className="text-xs text-charcoal/60">{t('Create tags in Settings → WhatsApp → Tags first.', 'أنشئ الوسوم أولاً من الإعدادات ← واتساب ← الوسوم.')}</p>}
        </div>
      );
      break;
    case 'wait':
      body = (
        <Field label={t('Wait (minutes)', 'الانتظار (بالدقائق)')}>
          <input type="number" min={1} max={43200} className={inputClass} value={node.minutes} onChange={(e) => onChange({ ...node, minutes: Math.max(1, Math.round(Number(e.target.value) || 1)) })} />
        </Field>
      );
      break;
    case 'template': {
      const chosen = templates.find((tpl) => tpl.name === node.name && tpl.language === node.language);
      const count = chosen ? templateBody(chosen).params : 0;
      body = (
        <>
          <Field label={t('Approved template', 'قالب معتمد')}>
            <select className={inputClass} value={chosen ? `${chosen.name}|${chosen.language}` : ''} onChange={(e) => {
              const [name, language] = e.target.value.split('|');
              const tpl = templates.find((x) => x.name === name && x.language === language);
              const { shape: _old, ...rest } = node;
              void _old;
              onChange({ ...rest, name: name ?? '', language: language ?? 'ar', params: Array.from({ length: tpl ? templateBody(tpl).params : 0 }, (_, i) => node.params[i] ?? ''), ...(tpl ? { shape: shapeOf(tpl.components) } : {}) });
            }}>
              <option value="">—</option>
              {templates.filter((tpl) => tpl.status === 'APPROVED').map((tpl) => <option key={tpl.template_id} value={`${tpl.name}|${tpl.language}`} disabled={templateFileMissing(tpl)}>{`${tpl.name} (${tpl.language})${templateFileMissing(tpl) ? (ar ? ' · يحتاج ملف العنوان' : ' · header file needed') : ''}`}</option>)}
            </select>
          </Field>
          {chosen && <p className="whitespace-pre-wrap rounded-xl bg-green-50 p-2 text-xs" dir="auto">{templateBody(chosen).text}</p>}
          {chosen && node.shape && node.shape !== shapeOf(chosen.components) && (
            <div role="alert" className="grid gap-2 text-sm text-(--standard-danger)">
              <p>{t('The template now asks for different values. Check this step\'s values against the new template, then keep them; the step does not send until then.', 'تغيّرت القيم التي يحتاجها القالب. راجع قيم هذه الخطوة على القالب الجديد ثم اعتمدها، ولن تُرسَل الخطوة قبل ذلك.')}</p>
              <div><Button tone="secondary" onClick={() => onChange({ ...node, params: Array.from({ length: count }, (_, j) => node.params[j] ?? ''), shape: shapeOf(chosen.components) })}>{t('Keep these values', 'اعتماد هذه القيم')}</Button></div>
            </div>
          )}
          {Array.from({ length: count }, (_, i) => (
            <Text key={i} label={chosen ? templateBody(chosen).label(i, ar) : `{{${i + 1}}}`} rows={1} value={node.params[i] ?? ''} onChange={(v) => onChange({ ...node, params: Array.from({ length: count }, (_, j) => (j === i ? v : node.params[j] ?? '')), ...(chosen && node.shape === undefined ? { shape: shapeOf(chosen.components) } : {}) })} />
          ))}
        </>
      );
      break;
    }
    case 'set':
      body = (
        <>
          <Text label={t('Value name', 'اسم القيمة')} value={node.name} rows={1} ltr onChange={(name) => onChange({ ...node, name })} />
          <Text label={t('Value', 'القيمة')} value={node.value} rows={1} onChange={(value) => onChange({ ...node, value })} />
        </>
      );
      break;
    case 'handoff':
      body = <Text label={t('Note for the person (optional)', 'ملاحظة للموظف (اختيارية)')} value={node.note ?? ''} onChange={(note) => onChange({ ...node, note })} />;
      break;
    default:
      body = null;
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <h4 className="font-bold">{nodeLabel(node.type, ar)}</h4>
        {isStart && <span className="rounded-full bg-copper/10 px-2 py-0.5 text-xs text-copper">{t('First step', 'الخطوة الأولى')}</span>}
        <span className="ms-auto flex gap-2">
          {!isStart && <Button tone="secondary" onClick={onMakeStart}><Flag size={14} />{t('Make first', 'جعلها الأولى')}</Button>}
          <Button tone="danger" label={t('Delete step', 'حذف الخطوة')} onClick={onRemove}><Trash2 size={14} /></Button>
        </span>
      </div>
      {body}
      {linksOf(node).map((link) => linkPicker(link.slot, link.target))}
    </div>
  );
}
