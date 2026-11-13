import { describe, expect, it } from 'vitest';
import { SEED_MODELS } from '@/data/seedModels';
import { buildChatsFixture, id } from '@/dev/screens/chats/fixture';
import { appointmentFollowupId, otherOpenTasks } from './chatTasks';

const followupsId = SEED_MODELS.find((m) => m.name === 'followups')!.id;

describe('the conversation\'s open tasks', () => {
  const rows = buildChatsFixture().records[followupsId]!;
  const waTask = rows.find((r) => r.id === id(401))!;

  it('lists the client\'s other open tasks, most overdue first, without the bar\'s own (BW-W3A-9)', () => {
    const others = otherOpenTasks(rows, id(201), waTask.id);
    expect(others.map((r) => r.id)).toEqual([id(403)]);
    // Another client's task and a finished task are never in the list.
    const done = { ...rows.find((r) => r.id === id(403))!, data: { ...rows.find((r) => r.id === id(403))!.data, followup_status: 'completed' } };
    expect(otherOpenTasks([...rows.filter((r) => r.id !== id(403)), done], id(201), waTask.id)).toEqual([]);
    expect(otherOpenTasks(rows, id(201), null)).toEqual([]);
  });

  it('links an appointment booked from an older task\'s outcome to that task, not the WhatsApp task (BW-FCL-2)', () => {
    const [older] = otherOpenTasks(rows, id(201), waTask.id);
    // «تسجيل النتيجة» on the older task in the list, then «حجز موعد» from its outcome.
    expect(appointmentFollowupId(older!.id, waTask.id)).toBe(id(403));
    // Booking from the bar's own task links to it.
    expect(appointmentFollowupId(waTask.id, waTask.id)).toBe(id(401));
    // «حجز موعد» from the actions (no outcome) keeps the WhatsApp task, as before; none when there is none.
    expect(appointmentFollowupId(null, waTask.id)).toBe(id(401));
    expect(appointmentFollowupId(null, null)).toBeNull();
  });
});
