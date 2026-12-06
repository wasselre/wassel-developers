// What starts a flow: a keyword, the first message, a default reply, an ad, a template's
// button, or a person in the inbox.
import { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { TextField } from '@/components/ui/standard/Field';
import { MultiSelectField, SelectField } from '@/components/ui/standard/SelectField';
import { cloudDatabase } from '@/lib/whatsappCloud/client';
import type { FlowTrigger, FlowTriggerType } from '@/lib/whatsappFlows/types';
import { triggerLabel } from './labels';

const TYPES: FlowTriggerType[] = ['keyword', 'first_message', 'any_message', 'ad', 'button', 'manual'];

function blank(type: FlowTriggerType): FlowTrigger {
  switch (type) {
    case 'keyword': return { type, keywords: [], match: 'contains' };
    case 'any_message': return { type, cooldownHours: 24 };
    case 'ad': return { type, adIds: [] };
    case 'button': return { type, payloads: [] };
    case 'first_message': return { type };
    case 'manual': return { type };
  }
}

const split = (value: string) => value.split(/[,،\n]/).map((v) => v.trim()).filter(Boolean);

/** The company's ads the app knows (Meta insights), so an ad can be picked by name. */
function useKnownAds(): Array<{ id: string; name: string }> {
  const [ads, setAds] = useState<Array<{ id: string; name: string }>>([]);
  useEffect(() => {
    const client = cloudDatabase();
    if (!client) return;
    void client.from('app_meta_objects').select('meta_id, name').eq('level', 'ad').order('name').limit(500)
      .then(({ data, error }) => {
        // No access or no ads yet: ids can still be typed.
        if (error) { console.warn('[flows] ads list unavailable:', error.message); return; }
        setAds((data as Array<{ meta_id: string; name: string | null }>).map((a) => ({ id: a.meta_id, name: a.name ?? a.meta_id })));
      });
  }, []);
  return ads;
}

/** A list typed with commas: kept as typed while the box has focus, saved as a list when it leaves. */
function ListField({ label, values, joiner, ltr = false, readOnly, hint, onCommit }: {
  label: string; values: string[]; joiner: string; ltr?: boolean; readOnly: boolean; hint?: string; onCommit: (values: string[]) => void;
}) {
  const [draft, setDraft] = useState(values.join(joiner));
  useEffect(() => { setDraft(values.join(joiner)); }, [values, joiner]);
  return <TextField label={label} value={draft} dir={ltr ? 'ltr' : 'auto'} readOnly={readOnly} hint={hint}
    onChange={(value) => setDraft(value)} onBlur={() => onCommit(split(draft))} />;
}

export default function TriggersEditor({ triggers, ar, readOnly = false, onChange }: { triggers: FlowTrigger[]; ar: boolean; readOnly?: boolean; onChange: (next: FlowTrigger[]) => void }) {
  const t = (enText: string, arText: string) => (ar ? arText : enText);
  const ads = useKnownAds();
  const write = (i: number, trigger: FlowTrigger) => { if (!readOnly) onChange(triggers.map((x, j) => (j === i ? trigger : x))); };
  return (
    <div className="flow-side__section">
      {triggers.length === 0 && <p className="flow-side__hint">{t('Nothing starts this flow yet. Add what starts it.', 'لا شيء يبدأ هذا المسار بعد. أضف ما يبدأه.')}</p>}
      {triggers.map((trigger, i) => (
        <div key={i} className="flow-rule">
          <div className="flow-bar__row">
            <p className="flow-group__title flow-grow">{t(`Trigger ${i + 1}`, `المحفّز ${i + 1}`)}</p>
            {!readOnly && <IconButton label={t(`Remove trigger ${i + 1}`, `حذف المحفّز ${i + 1}`)} icon={<Trash2 />} onClick={() => onChange(triggers.filter((_, j) => j !== i))} />}
          </div>
          <SelectField label={t('Starts on', 'يبدأ عند')} value={trigger.type} disabled={readOnly}
            options={TYPES.map((type) => ({ value: type, label: triggerLabel(type, ar) }))}
            onChange={(type) => write(i, blank(type as FlowTriggerType))} />
          {trigger.type === 'keyword' && (
            <>
              <ListField label={t('Words', 'الكلمات')} hint={t('Separate them with commas.', 'افصل بينها بفواصل.')} values={trigger.keywords} joiner={ar ? '، ' : ', '} readOnly={readOnly}
                onCommit={(keywords) => write(i, { ...trigger, keywords })} />
              <SelectField label={t('Matches when the message', 'يطابق عندما تكون الرسالة')} value={trigger.match} disabled={readOnly}
                options={[
                  { value: 'exact', label: t('is exactly the word (also takes over a running flow)', 'هي الكلمة تماماً (وتوقف مساراً جارياً)') },
                  { value: 'starts', label: t('starts with it', 'تبدأ بها') },
                  { value: 'contains', label: t('contains it', 'تحتويها') },
                ]}
                onChange={(match) => write(i, { ...trigger, match: match as typeof trigger.match })} />
            </>
          )}
          {trigger.type === 'any_message' && (
            <TextField label={t('Once per customer every (hours)', 'مرة لكل عميل كل (ساعة)')} value={String(trigger.cooldownHours)} inputMode="numeric" dir="ltr" readOnly={readOnly}
              onChange={(value) => write(i, { ...trigger, cooldownHours: Math.min(720, Math.max(1, Math.round(Number(value.replace(/\D/g, '')) || 1))) })} />
          )}
          {trigger.type === 'ad' && (ads.length > 0
            ? <MultiSelectField label={t('Ads (none chosen: any ad that opens WhatsApp)', 'الإعلانات (دون اختيار: أي إعلان يفتح واتساب)')} value={trigger.adIds} disabled={readOnly}
              options={ads.map((ad) => ({ value: ad.id, label: ad.name }))} onChange={(adIds) => write(i, { ...trigger, adIds })} />
            : <ListField label={t('Ad numbers', 'أرقام الإعلانات')} hint={t('Separate them with commas. Empty means any ad.', 'افصل بينها بفواصل. الفارغ يعني أي إعلان.')} values={trigger.adIds} joiner=", " ltr readOnly={readOnly}
              onCommit={(adIds) => write(i, { ...trigger, adIds })} />)}
          {trigger.type === 'button' && (
            <ListField label={t('Button texts', 'نصوص الأزرار')} hint={t('The reply buttons on your templates, separated by commas.', 'أزرار الرد في قوالبك، مفصولة بفواصل.')} values={trigger.payloads} joiner={ar ? '، ' : ', '} readOnly={readOnly}
              onCommit={(payloads) => write(i, { ...trigger, payloads })} />
          )}
          {trigger.type === 'first_message' && <p className="flow-side__hint">{t('Starts when a customer writes to this line for the first time.', 'يبدأ عندما يكتب العميل لهذا الخط أول مرة.')}</p>}
          {trigger.type === 'manual' && <p className="flow-side__hint">{t('A person starts it from the conversation.', 'يبدأه موظف من المحادثة.')}</p>}
        </div>
      ))}
      {!readOnly && <Button tone="secondary" icon={<Plus />} onClick={() => onChange([...triggers, blank('keyword')])}>{t('Add a trigger', 'إضافة محفّز')}</Button>}
    </div>
  );
}
