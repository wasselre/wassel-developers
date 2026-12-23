// On a client's support ticket: the goals that came from it, and making one. The ticket stays the client's
// conversation; only its title starts the goal, so what the client wrote is shared only when a person writes it.
import { useState } from 'react';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import { pr, type Step } from '../../../data/products';
import { HqLink } from '../routes';
import { useLoad } from '../ui';
import { GoalForm } from './forms';
import { Card, useArea, useMay, useWords } from './parts';
import { stepWords } from './words';

export function TicketGoals({ ticket }: { ticket: { id: string; title: string } }) {
  const { source, navigate } = useArea();
  const { t } = useWords();
  const may = useMay();
  const [state, reload] = useLoad(() => pr<{ id: string; title: string; step: Step }[]>(source, 'ticket.goals', { ticketId: ticket.id }), [source, ticket.id]);
  const [making, setMaking] = useState(false);
  if (state.kind === 'loading' || state.kind === 'denied') return null;
  return (
    <Card title={t('أهداف من هذه التذكرة', 'Goals from this ticket')}>
      {state.kind !== 'ready' ? <Button onClick={reload}>{t('تعذر التحميل، حاول مرة أخرى', 'Could not load, try again')}</Button> : state.data.length === 0 ? <EmptyLine message={t('لا أهداف بعد', 'No goals yet')} /> : (
        <ul className="divide-y divide-brand-earth/10">
          {state.data.map((goal) => (
            <li key={goal.id} className="flex items-center justify-between gap-2">
              <HqLink to={{ name: 'goal', id: goal.id }} navigate={navigate} className="flex min-h-11 min-w-0 items-center font-bold"><bdi>{goal.title}</bdi></HqLink>
              <span className="shrink-0 text-sm text-brand-earth">{t(...stepWords[goal.step])}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-3"><Button icon={<Plus aria-hidden size={20} />} disabledReason={may('hq.products.plan') ? undefined : t('ليست لديك صلاحية كتابة الأهداف', 'You do not have permission to write goals')} onClick={() => setMaking(true)}>{t('إنشاء هدف', 'Create a goal')}</Button></div>
      {making && <GoalForm from={{ title: ticket.title, supportTicketId: ticket.id }} onClose={() => setMaking(false)} onSaved={(goal) => { setMaking(false); navigate({ name: 'goal', id: goal.id }); }} />}
    </Card>
  );
}
