import { useState } from 'react';
import { Check, UserRound } from 'lucide-react';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import Modal from '@/components/ui/Modal';
import type { AppUser, CallingAgent, CallingAgentsView } from './types';

interface Props {
  connection: CallingAgentsView;
  users: AppUser[];
  canMap: boolean;
  isAr: boolean;
  onMap: (agent: CallingAgent, userId: string, method: 'manual' | 'name_confirmed') => Promise<boolean>;
}

export default function StaffMapping({ connection, users, canMap, isAr, onMap }: Props) {
  const [selected, setSelected] = useState<CallingAgent | null>(null);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const userName = (id: string | null) => users.find(user => user.id === id);
  const filtered = users.filter(user => `${user.name_ar} ${user.name_en} ${user.email}`.toLowerCase().includes(query.toLowerCase()));
  const personName = (agent: CallingAgent) => agent.provider_name || agent.provider_email || (isAr ? 'موظف بلا اسم من المزود' : 'Provider staff member without a name');
  const map = async (agent: CallingAgent, userId: string, method: 'manual' | 'name_confirmed') => {
    setBusy(true); setFeedback('');
    const user = users.find(item => item.id === userId);
    try {
      const saved = await onMap(agent, userId, method);
      if (saved) {
        setSelected(null);
        setFeedback(isAr ? `رُبط ${personName(agent)} بـ ${user?.name_ar || user?.name_en || 'المستخدم المختار'}.` : `${personName(agent)} was linked to ${user?.name_en || user?.name_ar || 'the selected user'}.`);
      }
    } finally { setBusy(false); }
  };
  return (
    <section className="rounded-2xl border border-sand/30 bg-white p-5 md:p-6" aria-labelledby="calling-staff">
      <h2 id="calling-staff" className="text-xl font-bold text-chocolate">{isAr ? 'موظفو الهاتف ومستخدمو التطبيق' : 'Phone staff and app users'}</h2>
      <p className="text-sm text-chocolate mt-2">{isAr ? 'يطابق البريد الإلكتروني تلقائياً. تطابق الأسماء يحتاج تأكيدك، أو اختر المستخدم بنفسك. يمكن ربط المستخدمين غير النشطين.' : 'Email matches automatically. Name matches need your confirmation, or choose a user yourself. Inactive users can be linked.'}</p>
      <p className="text-sm text-chocolate mt-2">{canMap ? (isAr ? 'يمكن لحامل صلاحية «ربط موظفي الاتصال بالمستخدمين» في مساحة العمل التقنية تأكيد هذه الروابط.' : 'A Technical workspace role with “Link phone staff to users” can confirm these links.') : (isAr ? 'لتعديل الروابط، اطلب من مالك مساحة العمل منح الدور صلاحية «ربط موظفي الاتصال بالمستخدمين».' : 'To change links, ask the workspace owner to grant the role “Link phone staff to users”.')}</p>
      {feedback && <p role="status" className="mt-4 rounded-xl p-3 text-sm" style={{ color: '#2F5634', backgroundColor: '#E2ECDF' }}>{feedback}</p>}
      <div className="mt-5 space-y-3">
        {connection.agents.length === 0 && <p className="text-sm text-chocolate">{isAr ? 'سيظهر الموظفون بعد قراءتهم من المزود أو وصول أول مكالمة.' : 'Staff appear after a provider read or the first call.'}</p>}
        {connection.agents.map(agent => {
          const linked = userName(agent.user_id);
          const proposals = connection.name_proposals.filter(item => item.provider_user_id === agent.provider_user_id);
          return (
            <div key={agent.id} className="rounded-xl border border-sand/30 p-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-base font-bold text-charcoal break-words">{personName(agent)}</p>
                  <p className="text-sm text-chocolate mt-1 break-all">{agent.provider_email ? <bdi dir="ltr">{agent.provider_email}</bdi> : (isAr ? 'بلا بريد من المزود' : 'No provider email')}</p>
                  {linked && <p className="text-sm mt-2" style={{ color: '#2F5634' }}>{isAr ? 'مرتبط بـ' : 'Linked to'} {isAr ? linked.name_ar || linked.name_en : linked.name_en || linked.name_ar}{!linked.is_active ? (isAr ? ' (غير نشط)' : ' (inactive)') : ''}</p>}
                  {!linked && agent.mapped_by === null && <p className="text-sm text-chocolate mt-2">{isAr ? 'غير مرتبط' : 'Not linked'}</p>}
                </div>
                {canMap && <Button variant="secondary" className="min-h-11 shrink-0" onClick={() => { setSelected(agent); setQuery(''); }}><UserRound size={20} aria-hidden="true" />{agent.user_id ? (isAr ? 'تغيير الربط' : 'Change link') : (isAr ? 'اختيار مستخدم' : 'Choose user')}</Button>}
              </div>
              {canMap && proposals.map(proposal => (
                <div key={proposal.user_id} className="mt-3 rounded-xl bg-cream p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <p className="text-sm text-charcoal">{isAr ? `هل المقصود ${proposal.user_name}؟` : `Is this ${proposal.user_name}?`}{!proposal.user_active ? (isAr ? ' (غير نشط)' : ' (inactive)') : ''}</p>
                  <Button variant="secondary" className="min-h-11" disabled={busy} onClick={() => void map(agent, proposal.user_id, 'name_confirmed')}><Check size={20} aria-hidden="true" />{isAr ? 'تأكيد تطابق الاسم' : 'Confirm name match'}</Button>
                </div>
              ))}
            </div>
          );
        })}
      </div>
      <Modal open={selected !== null} onClose={() => { if (!busy) setSelected(null); }} title={isAr ? 'اختيار مستخدم التطبيق' : 'Choose an app user'} maxWidth="max-w-lg">
        {selected && <div>
          <p className="text-base text-charcoal mb-4">{isAr ? `ربط ${personName(selected)} يدوياً` : `Manually link ${personName(selected)}`}</p>
          <Input label={isAr ? 'بحث بالاسم أو البريد' : 'Search by name or email'} value={query} onChange={event => setQuery(event.target.value)} className="min-h-14 text-base" />
          <div className="mt-4 max-h-80 overflow-y-auto space-y-2">
            {filtered.map(user => <button type="button" key={user.id} disabled={busy} onClick={() => void map(selected, user.id, 'manual')} className="w-full min-h-11 rounded-xl border border-sand/30 p-3 text-start hover:bg-cream disabled:opacity-40">
              <span className="block text-base font-bold text-charcoal">{isAr ? user.name_ar || user.name_en : user.name_en || user.name_ar}</span>
              <span className="block text-sm text-chocolate"><bdi dir="ltr">{user.email}</bdi>{!user.is_active ? (isAr ? ' · غير نشط' : ' · inactive') : ''}</span>
            </button>)}
            {filtered.length === 0 && <p className="text-sm text-chocolate p-3">{isAr ? 'لا يوجد مستخدم بهذا الاسم.' : 'No user matches that search.'}</p>}
          </div>
        </div>}
      </Modal>
    </section>
  );
}
