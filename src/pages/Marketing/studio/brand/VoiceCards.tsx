/** The brand board's words: the company, its house rules, the goals it writes for and its calls to action. */
import { useState, type CSSProperties } from 'react';
import { Building2, ChevronDown, MessageSquareQuote, MousePointerClick, Plus, Target, X } from 'lucide-react';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import { Switch, TextField } from '@/components/ui/standard/Field';
import { ShortList } from '@/components/ui/standard/ShortList';
import { POST_GOALS, type BrandCta, type BrandGoalChange, type BrandRule, type CompanyFacts } from '@/lib/studioWriter/core';
import { useStudio } from '../../StudioWorkspace';
import { StudioFacts } from '../pieces';
import { wordsInk } from '../pieces/wordsInk';
import { BrandCard, useNewRowFocus, type BrandEditProps, type BrandPartProps } from './BrandCard';

export function CompanyCard({ b, set, canEdit, changed, editing, onEdit, company }: BrandEditProps & { company: CompanyFacts | null }) {
  const s = useStudio();
  const rows = [
    { key: 'name_ar' as const, label: s.text('الاسم بالعربية', 'Name in Arabic'), dir: 'rtl' as const, profile: company?.display_name_ar },
    { key: 'name_en' as const, label: s.text('الاسم بالإنجليزية', 'Name in English'), dir: 'ltr' as const, profile: company?.display_name_en },
    { key: 'website' as const, label: s.text('الموقع', 'Website'), dir: 'ltr' as const, profile: company?.website, placeholder: 'https://' },
  ];
  const from = (value: string) => s.text(`من ملف الشركة: ${value}`, `From the company profile: ${value}`);
  return (
    <BrandCard className="br-half" title={s.text('الشركة', 'The company')} icon={<Building2 />} changed={changed} canEdit={canEdit} editing={editing} onEdit={onEdit}>
      {editing && canEdit ? (
        <div className="br-rows">
          {rows.map((row) => <TextField key={row.key} label={row.label} dir={row.dir} placeholder={row.placeholder} hint={row.profile ? from(row.profile) : undefined} value={b[row.key]} onChange={(value) => set({ [row.key]: value })} />)}
        </div>
      ) : (
        <StudioFacts className="br-facts" items={rows.map((row) => {
          const own = b[row.key].trim(), profile = row.profile?.trim(), shown = own || profile;
          // What is used now, then where it comes from; the same words are never written twice (P13.S2).
          const source = !profile ? '' : !own ? s.text('من ملف الشركة', 'From the company profile') : own === profile ? s.text('كما في ملف الشركة', 'Same as the company profile') : from(profile);
          return { label: row.label, value: <>
            {shown ? <bdi dir={row.dir}>{shown}</bdi> : <span className="br-unset">{s.text('لم يُكتب بعد', 'Not written yet')}</span>}
            {source && <span className="br-source">{source}</span>}
          </> };
        })} />
      )}
    </BrandCard>
  );
}

/** The same words in both languages, side by side. */
function Both({ pair }: { pair: BrandRule }) {
  const s = useStudio();
  const ar = pair.ar.trim(), en = pair.en.trim();
  return (
    <div className="br-both">
      {ar ? <p dir="rtl" lang="ar">{ar}</p> : <p className="br-unset">{s.text('لا نص بالعربية بعد', 'No Arabic yet')}</p>}
      {en ? <p dir="ltr" lang="en">{en}</p> : <p className="br-unset">{s.text('لا نص بالإنجليزية بعد', 'No English yet')}</p>}
    </div>
  );
}

export function RulesCard({ b, set, canEdit, changed, editing, onEdit, onRemove }: BrandEditProps & { onRemove: (index: number) => void }) {
  const s = useStudio();
  const { list, willAdd } = useNewRowFocus(b.house_rules.length);
  const change = (i: number, patch: Partial<BrandRule>) => set({ house_rules: b.house_rules.map((r, k) => (k === i ? { ...r, ...patch } : r)) });
  const add = () => { willAdd(); onEdit(true); set({ house_rules: [...b.house_rules, { ar: '', en: '' }] }); };
  const any = b.house_rules.length > 0, open = canEdit && editing && any, title = s.text('النبرة: قواعد الشركة', 'Voice: house rules');
  return (
    <BrandCard className="br-full" title={title} icon={<MessageSquareQuote />} changed={changed} canEdit={canEdit && any} editing={open} onEdit={onEdit}
      help={s.text('تُضاف إلى القواعد الثابتة التي يكتب بها كل ملف.', 'These are added to the fixed rules every profile writes under.')}
      foot={open && <Button tone="secondary" icon={<Plus />} onClick={add}>{s.text('قاعدة', 'Rule')}</Button>}>
      {open ? (
        <div className="br-rows" ref={list}>
          {b.house_rules.map((r, i) => (
            <div className="br-row br-words" key={i}>
              <TextField label={s.text('القاعدة بالعربية', 'Rule in Arabic')} dir="rtl" placeholder={s.text('بالعربية', 'In Arabic')} value={r.ar} onChange={(ar) => change(i, { ar })} />
              <TextField label={s.text('القاعدة بالإنجليزية', 'Rule in English')} dir="ltr" placeholder={s.text('بالإنجليزية', 'In English')} value={r.en} onChange={(en) => change(i, { en })} />
              <IconButton className="br-remove" label={s.text('حذف', 'Remove')} icon={<X />} onClick={() => onRemove(i)} />
            </div>
          ))}
        </div>
      ) : (
        <ShortList className="br-rules" label={title} items={b.house_rules.map((rule, index) => ({ rule, index }))} itemKey={(row) => String(row.index)} renderItem={(row) => <Both pair={row.rule} />}
          empty={<EmptyLine message={s.text('لا قواعد بعد', 'No house rules yet')} action={canEdit ? { label: s.text('إضافة قاعدة', 'Add a rule'), onClick: add } : undefined} />} />
      )}
    </BrandCard>
  );
}

export function GoalsCard({ b, canEdit, changed, setGoal }: Omit<BrandPartProps, 'set'> & { setGoal: (key: BrandGoalChange['key'], patch: Partial<BrandGoalChange>) => void }) {
  const s = useStudio();
  const [open, setOpen] = useState<BrandGoalChange['key'][]>([]);
  return (
    <BrandCard className="br-full" title={s.text('الأهداف', 'Goals')} icon={<Target />} changed={changed}
      help={s.text('ما يختاره الفريق في الموجز. أوقف ما لا يناسب الشركة. وافتح الهدف لتسميه باسم من عندك.', 'What the team picks in a brief. Switch off what does not fit the company. Open a goal to give it your own name.')}>
      <ul className="br-goals">
        {POST_GOALS.map((g) => {
          const change = b.goals.find((x) => x.key === g.key), name = s.ar ? g.label_ar : g.label_en;
          const own = (s.ar ? change?.label_ar : change?.label_en)?.trim();
          const shown = open.includes(g.key), panel = `br-goal-${g.key}`;
          return (
            <li key={g.key} className="br-goal">
              <div className="br-goal__row">
                <Switch label={name} description={own ? s.text(`اسمه عندكم: ${own}`, `Your name: ${own}`) : ''} disabled={!canEdit} checked={change?.on !== false} onChange={(on) => setGoal(g.key, { on })} />
                <IconButton className="br-goal__open" label={s.text(`اسمكم لهدف: ${name}`, `Your own name for: ${name}`)} icon={<ChevronDown />} aria-expanded={shown} aria-controls={shown ? panel : undefined}
                  onClick={() => setOpen((keys) => (shown ? keys.filter((key) => key !== g.key) : [...keys, g.key]))} />
              </div>
              {shown && (
                <div id={panel} className="br-pair">
                  <TextField label={s.text('اسم بالعربية', 'Arabic label')} readOnly={!canEdit} dir="rtl" placeholder={g.label_ar} value={change?.label_ar ?? ''} onChange={(label_ar) => setGoal(g.key, { label_ar })} />
                  <TextField label={s.text('اسم بالإنجليزية', 'English label')} readOnly={!canEdit} dir="ltr" placeholder={g.label_en} value={change?.label_en ?? ''} onChange={(label_en) => setGoal(g.key, { label_en })} />
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </BrandCard>
  );
}

export function CtasCard({ b, set, canEdit, changed, editing, onEdit, ctas, color, onRemove }: BrandEditProps & {
  /** The company's own, or the product's ready-made ones while it has none. */
  ctas: BrandCta[];
  /** The first colour, for the samples. */
  color?: string;
  onRemove: (index: number) => void;
}) {
  const s = useStudio();
  const { list, willAdd } = useNewRowFocus(ctas.length);
  const change = (i: number, patch: Partial<BrandCta>) => set({ ctas: ctas.map((c, k) => (k === i ? { ...c, ...patch } : c)) });
  const add = () => { willAdd(); set({ ctas: [...ctas, { ar: '', en: '' }] }); };
  const open = canEdit && editing, title = s.text('الدعوات إلى الإجراء', 'Calls to action');
  const { ground, ink, plate } = wordsInk(color);
  const look = ground ? { '--br-cta': ground } as CSSProperties : undefined;
  return (
    <BrandCard className="br-full" title={title} icon={<MousePointerClick />} changed={changed} canEdit={canEdit} editing={editing} onEdit={onEdit}
      foot={open && <Button tone="secondary" icon={<Plus />} onClick={add}>{s.text('دعوة', 'Call to action')}</Button>}>
      {!b.ctas.length && <p className="br-quiet">{s.text('دعوات جاهزة، إلى أن تكتب الشركة دعواتها.', 'Ready-made ones, until the company writes its own.')}</p>}
      {open ? (
        <div className="br-rows" ref={list}>
          {ctas.map((c, i) => (
            <div className="br-row br-words" key={i}>
              <TextField label={s.text('بالعربية', 'In Arabic')} dir="rtl" maxLength={30} value={c.ar} onChange={(ar) => change(i, { ar })} />
              <TextField label={s.text('بالإنجليزية', 'In English')} dir="ltr" maxLength={30} value={c.en} onChange={(en) => change(i, { en })} />
              <IconButton className="br-remove" label={s.text('حذف', 'Remove')} icon={<X />} onClick={() => onRemove(i)} />
            </div>
          ))}
        </div>
      ) : (
        <ul className="br-ctas" aria-label={title}>
          {ctas.map((c, i) => {
            const ar = c.ar.trim(), en = c.en.trim();
            const first = (s.ar ? ar || en : en || ar) || s.text('بلا كلمات بعد', 'No words yet'), second = ar && en ? (s.ar ? en : ar) : '';
            return (
              <li key={i}>
                <span className="br-cta" style={look} data-ink={ground ? ink : undefined} data-plate={plate || undefined} dir="auto">{first}</span>
                {second && <span className="br-cta__other" dir="auto">{second}</span>}
              </li>
            );
          })}
        </ul>
      )}
    </BrandCard>
  );
}
