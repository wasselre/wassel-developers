// Above the composer in a conversation on an official line: whether free-form messages can
// still go (Meta's 24-hour window), approved templates for after it, the conversation's tags,
// and the flow running in it (docs/whatsapp/official-platform.md, step 2).
import { useEffect, useMemo, useState } from 'react';
import { Clock, FileText, Play, Plus, Square, Tag, X } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useHas } from '@/lib/access/useAccess';
import { cloudCapability, cloudDatabase } from '@/lib/whatsappCloud/client';
import {
  lastCustomerMessageAt, liveFlowRun, loadChatTags, loadFlows, loadOfficialLines, loadTags, loadTemplates, markRead, sendTemplate, setChatTag, startFlow, stopFlowRun, templateBody,
  type CloudFlow, type CloudTag, type CloudTemplate, type FlowRun, templateFileMissing, templateSendError } from '@/lib/whatsappCloud/data';
import Modal from '@/components/ui/Modal';
import { count } from './format';

export interface OfficialChat {
  recordId: string;
  chatWid: string;
  phone: string;
  deviceId: string;
}

const DAY = 24 * 3_600_000;
const readMarked = new Set<string>();

function useLastInbound(chat: OfficialChat, lastMessageAt: string | null): string | null {
  const [at, setAt] = useState<string | null>(null);
  useEffect(() => {
    if (!cloudDatabase()) return;
    let alive = true;
    void lastCustomerMessageAt(chat.chatWid, chat.deviceId)
      .then((last) => { if (alive) setAt(last); })
      .catch((err: unknown) => console.error('[official-chat] last customer message:', err));
    return () => { alive = false; };
  }, [chat.chatWid, chat.deviceId, lastMessageAt]);
  return at;
}

function useNow(everyMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const id = window.setInterval(() => setNow(Date.now()), everyMs); return () => window.clearInterval(id); }, [everyMs]);
  return now;
}

export default function OfficialChatBar({ chat, lastMessageAt }: { chat: OfficialChat; lastMessageAt: string | null }) {
  const ar = useAppStore((s) => s.language === 'ar');
  const addToast = useAppStore((s) => s.addToast);
  const t = (enText: string, arText: string) => (ar ? arText : enText);
  const canSend = useHas('sales', 'conversations.send');
  const canTag = useHas('sales', 'conversations.tag');
  const capability = cloudCapability();
  const lastInbound = useLastInbound(chat, lastMessageAt);
  const now = useNow(60_000);
  const left = lastInbound ? DAY - (now - Date.parse(lastInbound)) : -1;
  const open = left > 0;

  const [tags, setTags] = useState<CloudTag[]>([]);
  const [chatTags, setChatTags] = useState<string[]>([]);
  const [run, setRun] = useState<FlowRun | null>(null);
  const [flows, setFlows] = useState<CloudFlow[]>([]);
  const [picking, setPicking] = useState<'template' | 'tag' | 'flow' | null>(null);

  useEffect(() => {
    let alive = true;
    void loadTags().then((rows) => alive && setTags(rows)).catch((err: unknown) => console.error('[official-chat] tags:', err));
    void loadChatTags().then((byChat) => alive && setChatTags(byChat.get(chat.recordId) ?? [])).catch((err: unknown) => console.error('[official-chat] chat tags:', err));
    if (capability.flowsEnabled) {
      void liveFlowRun(chat.recordId).then((r) => alive && setRun(r)).catch((err: unknown) => console.error('[official-chat] flow run:', err));
      void loadFlows().then((rows) => alive && setFlows(rows)).catch((err: unknown) => console.error('[official-chat] flows:', err));
    }
    return () => { alive = false; };
  }, [chat.recordId, lastMessageAt, capability.flowsEnabled]);

  // Opening the conversation shows the customer the blue ticks, once per visit.
  useEffect(() => {
    const key = `${chat.deviceId}:${chat.chatWid}:${lastMessageAt ?? ''}`;
    if (!capability.sendingEnabled || !canSend || readMarked.has(key)) return;
    readMarked.add(key);
    void markRead(chat.deviceId, chat.phone).catch((err: unknown) => console.error('[official-chat] read receipt:', err));
  }, [chat.deviceId, chat.chatWid, chat.phone, lastMessageAt, capability.sendingEnabled, canSend]);

  const flowName = (id: string) => { const f = flows.find((x) => x.id === id); return f ? (ar ? f.name_ar || f.name_en : f.name_en || f.name_ar) : t('A flow', 'مسار'); };
  const manualFlows = flows.filter((f) => f.status === 'active' && (f.sessions.length === 0 || f.sessions.includes(chat.deviceId)) && f.triggers.some((tr) => tr.type === 'manual'));
  const fail = (err: unknown) => addToast(err instanceof Error ? err.message : String(err), 'error');
  const hours = Math.floor(Math.max(left, 0) / 3_600_000);
  const minutes = Math.floor((Math.max(left, 0) % 3_600_000) / 60_000);

  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-sand/30 bg-cream/40 px-3 py-2 text-xs md:rounded-t-2xl" dir={ar ? 'rtl' : 'ltr'}>
      <span className={`inline-flex items-center gap-1 rounded-full px-2 py-1 ${open ? 'bg-green-50 text-green-800' : 'bg-amber-50 text-amber-900'}`}>
        <Clock size={13} />
        {open
          ? t(`Free replies for ${hours} h ${minutes} min`, `الرد الحر متاح ${count(hours, true)} س ${count(minutes, true)} د`)
          : t('24 hours passed: templates only', 'مضت 24 ساعة: القوالب فقط')}
      </span>
      {canSend && capability.templateSendingEnabled && (
        <button type="button" onClick={() => setPicking('template')} className="inline-flex items-center gap-1 rounded-full border border-sand bg-white px-2 py-1 hover:bg-sand/20">
          <FileText size={13} />{t('Send a template', 'إرسال قالب')}
        </button>
      )}
      {chatTags.map((id) => {
        const tag = tags.find((x) => x.id === id);
        if (!tag) return null;
        return (
          <span key={id} className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-white" style={{ background: tag.color }}>
            {ar ? tag.label_ar : tag.label_en}
            {canTag && (
              <button type="button" aria-label={t('Remove tag', 'إزالة الوسم')} onClick={() => void setChatTag(chat.recordId, id, false).then(setChatTags).catch(fail)}><X size={12} /></button>
            )}
          </span>
        );
      })}
      {canTag && tags.length > 0 && (
        <button type="button" onClick={() => setPicking('tag')} className="inline-flex items-center gap-1 rounded-full border border-dashed border-sand px-2 py-1 hover:bg-sand/20">
          <Tag size={13} /><Plus size={11} />
        </button>
      )}
      {run && (
        <span className="inline-flex items-center gap-1 rounded-full bg-purple-50 px-2 py-1 text-purple-900">
          {flowName(run.flow_id)} · {run.status === 'waiting_reply' ? t('waiting for the customer', 'بانتظار العميل') : run.status === 'waiting_timer' ? t('waiting', 'ينتظر') : t('running', 'يعمل')}
          {canSend && (
            <button type="button" aria-label={t('Stop the flow', 'إيقاف المسار')} onClick={() => void stopFlowRun(run.id).then(() => setRun(null)).catch(fail)}><Square size={11} /></button>
          )}
        </span>
      )}
      {!run && canSend && capability.flowsEnabled && manualFlows.length > 0 && (
        <button type="button" onClick={() => setPicking('flow')} className="inline-flex items-center gap-1 rounded-full border border-sand bg-white px-2 py-1 hover:bg-sand/20">
          <Play size={13} />{t('Start a flow', 'تشغيل مسار')}
        </button>
      )}

      {picking === 'tag' && (
        <Modal open onClose={() => setPicking(null)} title={t('Tag this conversation', 'وسم هذه المحادثة')} maxWidth="max-w-sm">
          <div className="flex flex-wrap gap-2">
            {tags.filter((tag) => !chatTags.includes(tag.id)).map((tag) => (
              <button key={tag.id} type="button" className="rounded-full px-3 py-1.5 text-sm text-white" style={{ background: tag.color }}
                onClick={() => { setPicking(null); void setChatTag(chat.recordId, tag.id, true).then(setChatTags).catch(fail); }}>
                {ar ? tag.label_ar : tag.label_en}
              </button>
            ))}
          </div>
        </Modal>
      )}
      {picking === 'flow' && (
        <Modal open onClose={() => setPicking(null)} title={t('Start a flow', 'تشغيل مسار')} maxWidth="max-w-sm">
          <ul className="space-y-2">
            {manualFlows.map((f) => (
              <li key={f.id}>
                <button type="button" className="w-full rounded-xl border border-sand px-3 py-2 text-start hover:bg-sand/20"
                  onClick={() => { setPicking(null); void startFlow(f.id, chat.deviceId, chat.phone).then(() => liveFlowRun(chat.recordId)).then(setRun).catch(fail); }}>
                  {ar ? f.name_ar || f.name_en : f.name_en || f.name_ar}
                </button>
              </li>
            ))}
          </ul>
        </Modal>
      )}
      {picking === 'template' && <TemplateSender chat={chat} ar={ar} onClose={() => setPicking(null)} />}
    </div>
  );
}

function TemplateSender({ chat, ar, onClose }: { chat: OfficialChat; ar: boolean; onClose: () => void }) {
  const addToast = useAppStore((s) => s.addToast);
  const t = (enText: string, arText: string) => (ar ? arText : enText);
  const [templates, setTemplates] = useState<CloudTemplate[]>([]);
  const [chosen, setChosen] = useState<CloudTemplate | null>(null);
  const [params, setParams] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void Promise.all([loadTemplates(), loadOfficialLines()])
      .then(([all, lines]) => {
        const waba = lines.find((l) => l.session_name === chat.deviceId)?.waba_id;
        setTemplates(all.filter((tpl) => tpl.status === 'APPROVED' && tpl.waba_id === waba));
      })
      .catch((err: unknown) => addToast(err instanceof Error ? err.message : String(err), 'error'));
  }, [chat.deviceId, addToast]);

  const body = useMemo(() => (chosen ? templateBody(chosen) : null), [chosen]);
  const preview = body ? body.text.replace(/\{\{\s*(\d+)\s*\}\}/g, (_m, n: string) => params[Number(n) - 1] || `{{${n}}}`) : '';
  const send = async () => {
    if (!chosen || !body) return;
    if (params.slice(0, body.params).some((p) => !p?.trim()) || params.length < body.params) { addToast(t('Fill in every value.', 'املأ كل القيم.'), 'error'); return; }
    setBusy(true);
    try {
      await sendTemplate({ session: chat.deviceId, phone: chat.phone, name: chosen.name, language: chosen.language, params: params.slice(0, body.params), reference: crypto.randomUUID() });
      addToast(t('Template sent.', 'أُرسل القالب.'), 'success');
      onClose();
    } catch (err) {
      addToast(templateSendError(err, ar), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={t('Send an approved template', 'إرسال قالب معتمد')} maxWidth="max-w-lg"
      footer={chosen ? <button type="button" disabled={busy} onClick={() => void send()} className="rounded-xl bg-copper px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{t('Send', 'إرسال')}</button> : undefined}>
      {!chosen ? (
        templates.length === 0 ? <p className="text-sm text-charcoal/60">{t('No approved template for this line yet. Add one in WhatsApp workspace → Templates.', 'لا يوجد قالب معتمد لهذا الخط بعد. أضفه من مساحة واتساب ← القوالب.')}</p> : (
          <ul className="space-y-2">
            {templates.map((tpl) => (
              <li key={tpl.template_id}>
                <button type="button" disabled={templateFileMissing(tpl)} className="w-full rounded-xl border border-sand px-3 py-2 text-start hover:bg-sand/20 disabled:cursor-not-allowed disabled:opacity-60" onClick={() => { setChosen(tpl); setParams([]); }}>
                  <span dir="ltr" className="font-semibold">{tpl.name}</span> <span className="text-xs text-charcoal/60">{tpl.language}</span>
                  {templateFileMissing(tpl) && <span className="block text-xs text-charcoal/80">{t('Header file needed: add it in WhatsApp workspace → Templates.', 'يحتاج ملف العنوان: أضفه من مساحة واتساب ← القوالب.')}</span>}
                  <p className="mt-1 line-clamp-2 text-xs text-charcoal/70" dir="auto">{templateBody(tpl).text}</p>
                </button>
              </li>
            ))}
          </ul>
        )
      ) : (
        <div className="space-y-3">
          {Array.from({ length: body?.params ?? 0 }, (_, i) => (
            <label key={i} className="grid gap-1 text-xs font-semibold text-charcoal/70">
              {body?.label(i, ar) ?? `{{${i + 1}}}`}
              <input className="form-input" value={params[i] ?? ''} onChange={(e) => { const next = [...params]; next[i] = e.target.value; setParams(next); }} />
            </label>
          ))}
          <p className="whitespace-pre-wrap rounded-xl bg-green-50 p-3 text-sm" dir="auto">{preview}</p>
          <button type="button" className="text-xs standard-link" onClick={() => setChosen(null)}>{t('Choose another template', 'اختيار قالب آخر')}</button>
        </div>
      )}
    </Modal>
  );
}
