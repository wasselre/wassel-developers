// What starts a flow: a keyword, the first message, a default reply, an ad, a template's
// button, or a person in the inbox.
import { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { cloudDatabase } from '@/lib/whatsappCloud/client';
import type { FlowTrigger, FlowTriggerType } from '@/lib/whatsappFlows/types';
import { Button, Field, inputClass } from '@/pages/Settings/Workspaces/ui';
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

export default function TriggersEditor({ triggers, ar, onChange }: { triggers: FlowTrigger[]; ar: boolean; onChange: (next: FlowTrigger[]) => void }) {
  const t = (enText: string, arText: string) => (ar ? arText : enText);
  const ads = useKnownAds();
  const write = (i: number, trigger: FlowTrigger) => onChange(triggers.map((x, j) => (j === i ? trigger : x)));
  return (
    <div className="space-y-3">
      {triggers.map((trigger, i) => (
        <div key={i} className="space-y-2 rounded-xl border border-sand/60 p-3">
          <div className="flex items-center gap-2">
            <select className={inputClass} value={trigger.type} onChange={(e) => write(i, blank(e.target.value as FlowTriggerType))}>
              {TYPES.map((type) => <option key={type} value={type}>{triggerLabel(type, ar)}</option>)}
            </select>
            <Button tone="danger" label={t('Remove', 'حذف')} onClick={() => onChange(triggers.filter((_, j) => j !== i))}><Trash2 size={14} /></Button>
          </div>
          {trigger.type === 'keyword' && (
            <>
              <Field label={t('Words, separated by commas', 'الكلمات، مفصولة بفواصل')}>
                <input className={inputClass} defaultValue={trigger.keywords.join('، ')} onBlur={(e) => write(i, { ...trigger, keywords: split(e.target.value) })} />
              </Field>
              <Field label={t('Matches when the message', 'يطابق عندما تكون الرسالة')}>
                <select className={inputClass} value={trigger.match} onChange={(e) => write(i, { ...trigger, match: e.target.value as typeof trigger.match })}>
                  <option value="exact">{t('is exactly the word (also takes over a running flow)', 'هي الكلمة تماماً (وتوقف مساراً جارياً)')}</option>
                  <option value="starts">{t('starts with it', 'تبدأ بها')}</option>
                  <option value="contains">{t('contains it', 'تحتويها')}</option>
                </select>
              </Field>
            </>
          )}
          {trigger.type === 'any_message' && (
            <Field label={t('At most once per customer every (hours)', 'مرة واحدة لكل عميل كل (ساعة)')}>
              <input type="number" min={1} max={720} className={inputClass} value={trigger.cooldownHours} onChange={(e) => write(i, { ...trigger, cooldownHours: Math.max(1, Math.round(Number(e.target.value) || 1)) })} />
            </Field>
          )}
          {trigger.type === 'ad' && (
            <Field label={t('Ads (none chosen means any Click-to-WhatsApp ad)', 'الإعلانات (بدون اختيار = أي إعلان يفتح واتساب)')}>
              {ads.length > 0 ? (
                <select multiple className={`${inputClass} min-h-24`} value={trigger.adIds} onChange={(e) => write(i, { ...trigger, adIds: [...e.target.selectedOptions].map((o) => o.value) })}>
                  {ads.map((ad) => <option key={ad.id} value={ad.id}>{ad.name}</option>)}
                </select>
              ) : (
                <input dir="ltr" className={inputClass} placeholder="120200000000000" defaultValue={trigger.adIds.join(', ')} onBlur={(e) => write(i, { ...trigger, adIds: split(e.target.value) })} />
              )}
            </Field>
          )}
          {trigger.type === 'button' && (
            <Field label={t('Button texts on your templates, separated by commas', 'نصوص الأزرار في قوالبك، مفصولة بفواصل')}>
              <input className={inputClass} defaultValue={trigger.payloads.join('، ')} onBlur={(e) => write(i, { ...trigger, payloads: split(e.target.value) })} />
            </Field>
          )}
          {trigger.type === 'first_message' && <p className="text-xs text-charcoal/60">{t('Starts when a customer writes to this line for the first time.', 'يبدأ عندما يكتب العميل لهذا الخط أول مرة.')}</p>}
          {trigger.type === 'manual' && <p className="text-xs text-charcoal/60">{t('A person starts it from the conversation.', 'يبدأه موظف من المحادثة.')}</p>}
        </div>
      ))}
      <Button tone="secondary" onClick={() => onChange([...triggers, blank('keyword')])}><Plus size={14} />{t('Add a trigger', 'إضافة محفّز')}</Button>
    </div>
  );
}
