// The step editor beside the map: a step's words, choices and where each answer leads.
import { useId, type ReactNode } from 'react';
import { Flag, Plus, Trash2 } from 'lucide-react';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { TextField, Tick } from '@/components/ui/standard/Field';
import { SelectField, type SelectFieldOption } from '@/components/ui/standard/SelectField';
import { TimePicker } from '@/components/ui/standard/TimePicker';
import { BUILDER_TYPES, linksOf, setLink, type Slot } from '@/lib/whatsappFlows/edit';
import type { FlowChoice, FlowCondition, FlowGraph, FlowNode, FlowNodeType, NodeId } from '@/lib/whatsappFlows/types';
import { templateBody, type CloudTag, type CloudTemplate } from '@/lib/whatsappCloud/data';
import { NodeIcon } from './flowIcons';
import { WEEKDAYS, nodeLabel, nodeSummary, slotLabel } from './labels';

interface Props {
  node: FlowNode;
  graph: FlowGraph;
  tags: CloudTag[];
  templates: CloudTemplate[];
  ar: boolean;
  isStart: boolean;
  /** View only: every box shows its value and nothing changes. */
  readOnly?: boolean;
  onChange: (node: FlowNode) => void;
  onAddAfter: (slot: Slot, type: FlowNodeType) => void;
  onRemove: () => void;
  onMakeStart: () => void;
}

/** A labelled group of boxes inside the editor. */
function Group({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className="flow-side__section">
      <p id={id} className="flow-group__title">{title}</p>
      {children}
    </div>
  );
}

const numberOf = (value: string, min: number, max: number) => Math.min(max, Math.max(min, Math.round(Number(value.replace(/\D/g, '')) || min)));

export default function NodeEditor({ node, graph, tags, templates, ar, isStart, readOnly = false, onChange, onAddAfter, onRemove, onMakeStart }: Props) {
  const t = (enText: string, arText: string) => (ar ? arText : enText);
  const write = (next: FlowNode) => { if (!readOnly) onChange(next); };
  const others = graph.nodes.filter((n) => n.id !== node.id);

  const text = (label: string, value: string, change: (value: string) => void, options: { max?: number; rows?: number; ltr?: boolean; hint?: string } = {}) => (
    <TextField label={label} value={value} maxLength={options.max} textarea={(options.rows ?? 3) > 1} rows={options.rows ?? 3}
      dir={options.ltr ? 'ltr' : 'auto'} readOnly={readOnly} hint={options.hint} onChange={(next) => change(next)} />
  );

  const linkPicker = (slot: Slot, target: NodeId | null) => {
    const ends = slot === 'otherwise' && node.type !== 'condition' ? t('Ask again', 'إعادة السؤال') : t('The flow ends', 'ينتهي المسار');
    const options: SelectFieldOption[] = [
      { value: '', label: ends },
      ...others.map((n) => ({ value: n.id, label: `${nodeLabel(n.type, ar)} · ${nodeSummary(n, ar).slice(0, 40) || n.id}` })),
      ...(readOnly ? [] : BUILDER_TYPES.map((type) => ({ value: `new:${type}`, label: `+ ${nodeLabel(type, ar)}`, group: t('New step', 'خطوة جديدة') }))),
    ];
    return (
      <SelectField key={slot} label={`${slotLabel(node, slot, ar)} ${ar ? '←' : '→'}`} value={target ?? ''} options={options} disabled={readOnly}
        onChange={(value) => {
          if (value.startsWith('new:')) onAddAfter(slot, value.slice(4) as FlowNodeType);
          else write(setLink(node, slot, value || null));
        }} />
    );
  };

  const choices = (list: FlowChoice[], max: number, titleMax: number, withDescription: boolean, kind: string, save: (next: FlowChoice[]) => void): ReactNode => (
    <div className="flow-side__section">
      {list.map((choice, index) => (
        <div key={choice.id} className="flow-choice">
          <div className="flow-choice__fields">
            <TextField label={`${kind} ${index + 1}`} value={choice.title} maxLength={titleMax} readOnly={readOnly} dir="auto"
              onChange={(title) => save(list.map((x, j) => (j === index ? { ...x, title } : x)))} />
            {withDescription && <TextField label={t(`Description ${index + 1} (optional)`, `وصف ${index + 1} (اختياري)`)} value={choice.description ?? ''} maxLength={72} readOnly={readOnly} dir="auto"
              onChange={(description) => save(list.map((x, j) => (j === index ? { ...x, description } : x)))} />}
          </div>
          {!readOnly && <IconButton label={t(`Remove ${kind} ${index + 1}`, `حذف ${kind} ${index + 1}`)} icon={<Trash2 />} disabled={list.length === 1}
            onClick={() => save(list.filter((_, j) => j !== index))} />}
        </div>
      ))}
      {!readOnly && list.length < max && (
        <Button tone="secondary" icon={<Plus />} onClick={() => {
          const taken = new Set(list.map((c) => c.id));
          let n = list.length + 1;
          while (taken.has(`${node.id}_${n}`)) n += 1;
          save([...list, { id: `${node.id}_${n}`, title: '', next: null }]);
        }}>{t('Add a choice', 'إضافة خيار')}</Button>
      )}
    </div>
  );

  const timeout = (value: { minutes: number; next: NodeId | null } | undefined, save: (v: { minutes: number; next: NodeId | null } | undefined) => void) => (
    <div className="flow-side__section">
      <Tick label={t('If the customer does not reply', 'إن لم يرد العميل')} description={t('Then the "No reply" link is taken.', 'يُتبع عندها رابط «بلا رد».')}
        checked={!!value} disabled={readOnly} onChange={(on) => save(on ? { minutes: 60, next: null } : undefined)} />
      {value && <TextField label={t('Wait this many minutes for a reply', 'مدة انتظار الرد بالدقائق')} value={String(value.minutes)} inputMode="numeric" dir="ltr" readOnly={readOnly}
        onChange={(v) => save({ ...value, minutes: numberOf(v, 1, 10080) })} />}
    </div>
  );

  let body: ReactNode = null;
  switch (node.type) {
    case 'text':
      body = text(t('Message', 'الرسالة'), node.text, (value) => write({ ...node, text: value }), { max: 4096, hint: t('{{name}} is replaced by the customer\'s name.', 'تُستبدل {{name}} باسم العميل.') });
      break;
    case 'media':
      body = (
        <>
          <SelectField label={t('Kind', 'النوع')} value={node.kind} disabled={readOnly}
            options={[{ value: 'image', label: t('Picture', 'صورة') }, { value: 'video', label: t('Video', 'فيديو') }, { value: 'document', label: t('Document', 'مستند') }, { value: 'audio', label: t('Audio', 'صوت') }]}
            onChange={(kind) => write({ ...node, kind: kind as typeof node.kind })} />
          {text(t('Link (https://)', 'الرابط (https://)'), node.link, (link) => write({ ...node, link }), { rows: 1, ltr: true })}
          {node.kind !== 'audio' && text(t('Caption', 'التعليق'), node.caption ?? '', (caption) => write({ ...node, caption }), { max: 1024 })}
          {node.kind === 'document' && text(t('File name', 'اسم الملف'), node.filename ?? '', (filename) => write({ ...node, filename }), { rows: 1 })}
        </>
      );
      break;
    case 'buttons':
    case 'list':
      body = (
        <>
          {text(t('Message', 'الرسالة'), node.text, (value) => write({ ...node, text: value }), { max: node.type === 'buttons' ? 1024 : 4096 })}
          {text(t('Title (optional)', 'العنوان (اختياري)'), node.header ?? '', (header) => write({ ...node, header }), { rows: 1, max: 60 })}
          {text(t('Footer (optional)', 'التذييل (اختياري)'), node.footer ?? '', (footer) => write({ ...node, footer }), { rows: 1, max: 60 })}
          {node.type === 'list' && text(t('Menu button', 'زر القائمة'), node.button, (button) => write({ ...node, button }), { rows: 1, max: 20 })}
          <Group title={node.type === 'buttons' ? t('Buttons (up to 3, 20 characters each)', 'الأزرار (حتى 3، 20 حرفاً لكل زر)') : t('Choices (up to 10, 24 characters each)', 'الخيارات (حتى 10، 24 حرفاً لكل خيار)')}>
            {node.type === 'buttons'
              ? choices(node.buttons, 3, 20, false, t('Button', 'الزر'), (buttons) => write({ ...node, buttons }))
              : choices(node.rows, 10, 24, true, t('Choice', 'الخيار'), (rows) => write({ ...node, rows }))}
          </Group>
          {text(t('Keep the answer as (optional)', 'حفظ الإجابة باسم (اختياري)'), node.saveAs ?? '', (saveAs) => write({ ...node, saveAs: saveAs || undefined }), { rows: 1, ltr: true })}
          {timeout(node.timeout, (v) => write({ ...node, timeout: v }))}
        </>
      );
      break;
    case 'question':
      body = (
        <>
          {text(t('Question', 'السؤال'), node.text, (value) => write({ ...node, text: value }), { max: 4096 })}
          <SelectField label={t('Expected answer', 'الإجابة المتوقعة')} value={node.expect} disabled={readOnly}
            options={[{ value: 'text', label: t('Any text', 'أي نص') }, { value: 'number', label: t('A number', 'رقم') }, { value: 'phone', label: t('A phone number', 'رقم هاتف') }, { value: 'email', label: t('An email', 'بريد إلكتروني') }]}
            onChange={(expect) => write({ ...node, expect: expect as typeof node.expect })} />
          {text(t('Keep the answer as', 'حفظ الإجابة باسم'), node.saveAs, (saveAs) => write({ ...node, saveAs }), { rows: 1, ltr: true })}
          {text(t('Reply to an answer that doesn\'t fit', 'الرد على إجابة غير مناسبة'), node.retry ?? '', (retry) => write({ ...node, retry }), { hint: t('Optional.', 'اختياري.') })}
          {timeout(node.timeout, (v) => write({ ...node, timeout: v }))}
        </>
      );
      break;
    case 'condition':
      body = (
        <div className="flow-side__section">
          {node.rules.map((rule, i) => {
            const save = (when: FlowCondition) => write({ ...node, rules: node.rules.map((r, j) => (j === i ? { ...r, when } : r)) });
            const w = rule.when;
            return (
              <div key={i} className="flow-rule">
                <div className="flow-bar__row">
                  <p className="flow-group__title flow-grow">{t(`Rule ${i + 1}`, `القاعدة ${i + 1}`)}</p>
                  {!readOnly && <IconButton label={t(`Remove rule ${i + 1}`, `حذف القاعدة ${i + 1}`)} icon={<Trash2 />} disabled={node.rules.length === 1}
                    onClick={() => write({ ...node, rules: node.rules.filter((_, j) => j !== i) })} />}
                </div>
                <SelectField label={t('Checks', 'يفحص')} value={w.subject} disabled={readOnly}
                  options={[{ value: 'tag', label: t('Has a tag', 'لديه وسم') }, { value: 'var', label: t('A saved answer', 'إجابة محفوظة') }, { value: 'hours', label: t('Time of day (Riyadh)', 'الوقت (الرياض)') }, { value: 'weekday', label: t('Day of the week', 'يوم الأسبوع') }]}
                  onChange={(value) => {
                    const subject = value as FlowCondition['subject'];
                    save(subject === 'tag' ? { subject, tag: tags[0]?.key ?? '', op: 'has' } : subject === 'var' ? { subject, name: 'answer', op: 'equals', value: '' } : subject === 'hours' ? { subject, from: '09:00', to: '17:00' } : { subject, days: [0, 1, 2, 3, 4] });
                  }} />
                {w.subject === 'tag' && (
                  <>
                    <SelectField label={t('The conversation', 'المحادثة')} value={w.op} disabled={readOnly}
                      options={[{ value: 'has', label: t('has the tag', 'لديها الوسم') }, { value: 'lacks', label: t('lacks the tag', 'ليس لديها الوسم') }]}
                      onChange={(op) => save({ ...w, op: op as 'has' | 'lacks' })} />
                    <SelectField label={t('Tag', 'الوسم')} value={w.tag} disabled={readOnly}
                      options={tags.map((tag) => ({ value: tag.key, label: ar ? tag.label_ar : tag.label_en }))}
                      onChange={(tag) => save({ ...w, tag })} />
                  </>
                )}
                {w.subject === 'var' && (
                  <>
                    <TextField label={t('Saved answer name', 'اسم الإجابة المحفوظة')} value={w.name} dir="ltr" readOnly={readOnly} onChange={(name) => save({ ...w, name })} />
                    <SelectField label={t('Its value', 'قيمتها')} value={w.op} disabled={readOnly}
                      options={[{ value: 'equals', label: t('is', 'يساوي') }, { value: 'contains', label: t('contains', 'يحتوي') }, { value: 'filled', label: t('is filled', 'غير فارغة') }, { value: 'empty', label: t('is empty', 'فارغة') }]}
                      onChange={(op) => save({ ...w, op: op as typeof w.op })} />
                    {(w.op === 'equals' || w.op === 'contains') && <TextField label={t('Value', 'القيمة')} value={w.value ?? ''} dir="auto" readOnly={readOnly} onChange={(value) => save({ ...w, value })} />}
                  </>
                )}
                {w.subject === 'hours' && (
                  <div className="flow-bar__names">
                    <TimePicker label={t('From', 'من')} value={w.from} from="00:00" to="23:45" step={15} allowPast disabled={readOnly} onChange={(from) => save({ ...w, from })} />
                    <TimePicker label={t('To', 'إلى')} value={w.to} from="00:00" to="23:45" step={15} allowPast disabled={readOnly} onChange={(to) => save({ ...w, to })} />
                  </div>
                )}
                {w.subject === 'weekday' && (
                  <Group title={t('Days', 'الأيام')}>
                    <ChoiceButtons multiple label={t('Days', 'الأيام')} value={w.days.map(String)}
                      options={WEEKDAYS.map((day, index) => ({ value: String(index), label: ar ? day[1] : day[0], disabled: readOnly }))}
                      onChange={(days) => save({ ...w, days: days.map(Number).sort((a, b) => a - b) })} />
                  </Group>
                )}
              </div>
            );
          })}
          {!readOnly && <Button tone="secondary" icon={<Plus />} onClick={() => write({ ...node, rules: [...node.rules, { when: { subject: 'tag', tag: tags[0]?.key ?? '', op: 'has' }, next: null }] })}>{t('Add a rule', 'إضافة قاعدة')}</Button>}
        </div>
      );
      break;
    case 'tag':
      body = (
        <div className="flow-side__section">
          {tags.map((tag) => {
            const state = node.add.includes(tag.key) ? 'add' : node.remove.includes(tag.key) ? 'remove' : 'keep';
            return (
              <SelectField key={tag.id} label={ar ? tag.label_ar : tag.label_en} value={state} disabled={readOnly}
                options={[{ value: 'keep', label: t('Leave', 'دون تغيير') }, { value: 'add', label: t('Add', 'إضافة') }, { value: 'remove', label: t('Remove', 'إزالة') }]}
                onChange={(value) => {
                  const add = node.add.filter((k) => k !== tag.key);
                  const remove = node.remove.filter((k) => k !== tag.key);
                  if (value === 'add') add.push(tag.key);
                  if (value === 'remove') remove.push(tag.key);
                  write({ ...node, add, remove });
                }} />
            );
          })}
          {tags.length === 0 && <p className="flow-side__hint">{t('Create tags in Settings → WhatsApp → Tags first.', 'أنشئ الوسوم أولاً من الإعدادات ← واتساب ← الوسوم.')}</p>}
        </div>
      );
      break;
    case 'wait':
      body = <TextField label={t('Wait (minutes)', 'الانتظار (بالدقائق)')} value={String(node.minutes)} inputMode="numeric" dir="ltr" readOnly={readOnly}
        onChange={(value) => write({ ...node, minutes: numberOf(value, 1, 43200) })} />;
      break;
    case 'template': {
      const chosen = templates.find((tpl) => tpl.name === node.name && tpl.language === node.language);
      const count = chosen ? templateBody(chosen).params : 0;
      body = (
        <>
          <SelectField label={t('Approved template', 'قالب معتمد')} value={chosen ? `${chosen.name}|${chosen.language}` : ''} disabled={readOnly}
            options={templates.filter((tpl) => tpl.status === 'APPROVED').map((tpl) => ({ value: `${tpl.name}|${tpl.language}`, label: `${tpl.name} (${tpl.language})` }))}
            onChange={(value) => {
              const [name, language] = value.split('|');
              const tpl = templates.find((x) => x.name === name && x.language === language);
              write({ ...node, name: name ?? '', language: language ?? 'ar', params: Array.from({ length: tpl ? templateBody(tpl).params : 0 }, (_, i) => node.params[i] ?? '') });
            }} />
          {chosen && <p className="flow-preview-bubble" dir="auto">{templateBody(chosen).text}</p>}
          {Array.from({ length: count }, (_, i) => (
            <TextField key={i} label={t(`Value {{${i + 1}}}`, `القيمة {{${i + 1}}}`)} value={node.params[i] ?? ''} dir="auto" readOnly={readOnly}
              onChange={(v) => write({ ...node, params: Array.from({ length: count }, (_, j) => (j === i ? v : node.params[j] ?? '')) })} />
          ))}
        </>
      );
      break;
    }
    case 'set':
      body = (
        <>
          {text(t('Value name', 'اسم القيمة'), node.name, (name) => write({ ...node, name }), { rows: 1, ltr: true })}
          {text(t('Value', 'القيمة'), node.value, (value) => write({ ...node, value }), { rows: 1 })}
        </>
      );
      break;
    case 'handoff':
      body = text(t('Note for the person (optional)', 'ملاحظة للموظف (اختيارية)'), node.note ?? '', (note) => write({ ...node, note }));
      break;
    default:
      body = null;
  }

  const links = linksOf(node);
  return (
    <div className="flow-side__section">
      <div className="flow-bar__row">
        <h3 className="flow-editor__title"><NodeIcon type={node.type} />{nodeLabel(node.type, ar)}</h3>
        {isStart && <span className="flow-step__badge"><Flag size={14} aria-hidden="true" />{t('Starts here', 'البداية')}</span>}
        {!readOnly && <IconButton label={t('Delete this step', 'حذف هذه الخطوة')} icon={<Trash2 />} onClick={onRemove} />}
      </div>
      {!readOnly && !isStart && <Button tone="secondary" icon={<Flag />} onClick={onMakeStart}>{t('Make it the first step', 'اجعلها الخطوة الأولى')}</Button>}
      {body}
      {links.length > 0 && (
        <Group title={t('Where each answer leads', 'إلى أين يؤدي كل رد')}>
          {links.map((link) => linkPicker(link.slot, link.target))}
        </Group>
      )}
    </div>
  );
}
