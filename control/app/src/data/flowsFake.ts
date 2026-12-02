// A sample flow of the Wassel map for HQ's sample-data mode (devFake.ts): the real flows rules on the in-page PGlite.
// Synthetic: no real company, person or amount.

type Db = {
  query: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }>;
};

export async function seedFlows(db: Db, actor: string) {
  const run = async (op: string, args: Record<string, unknown>) =>
    (await db.query<{ r: any }>(`SELECT control_private.hq_flows_run($1, 'app', $2, $3::jsonb) AS r`, [actor, op, JSON.stringify(args)])).rows[0]!.r; // eslint-disable-line @typescript-eslint/no-explicit-any
  const step = async (title: string) => (await db.query<{ id: string }>(`SELECT id FROM public.hq_dev_steps WHERE title = $1 LIMIT 1`, [title])).rows[0]?.id;
  const process = (await db.query<{ id: string }>(`SELECT id FROM public.hq_dev_processes WHERE title = 'تحصيل الإيجار' LIMIT 1`)).rows[0]?.id;
  const invoice = await step('إصدار فاتورة الإيجار');
  const payment = await step('تسجيل الدفعة');
  const owner = await step('إبلاغ المالك');
  if (!process || !invoice || !payment || !owner) return;

  const flow = await run('flow.save', {
    workspace: 'property', title: 'تحصيل الإيجار (مثال)', processIds: [process],
    summary: 'مثال تجريبي: من جدول الدفعات إلى إقفال الدفعة وإبلاغ المالك. كُتب من خريطة الأعمال وحدها.',
    starts: [{ text: 'عقد موثّق جديد', stepId: invoice }], ends: [{ text: 'إقفال رصيد الدفعة' }],
    handoffs: [{ text: 'المحصَّل إلى تسوية المالك', stepId: owner }],
    settings: [{ name: 'مدة المهلة بعد الاستحقاق', detail: 'شهر في الخريطة' }, { name: 'طرق السداد' }],
  });
  const schedule = await run('record.save', { flowId: flow.id, name: 'جدول الدفعات', itemName: 'الدفعة', states: [
    { name: 'قادمة', scope: 'item' },
    { name: 'مُطالب بها', scope: 'item', by: 'time', timeRule: 'قبل الاستحقاق بأسبوعين' },
    { name: 'مسدّدة', scope: 'item' },
    { name: 'متأخرة: في المهلة', scope: 'item', by: 'time', timeRule: 'يوم الاستحقاق', line: 'التأخر' },
    { name: 'رفع نزاع؟', scope: 'item', open: true, line: 'التأخر' },
  ] });
  const [, claimed, paid] = schedule.states as { id: string }[];
  await run('station.save', { flowId: flow.id, title: 'التذكير والمطالبة', executor: 'system', runsWhen: 'قبل استحقاق كل دفعة بأسبوعين',
    whatHappens: 'يرسل وصل المطالبة للمستأجر بهوية الشركة.', covers: [{ stepId: invoice }], thenStates: [claimed!.id],
    reads: [{ recordId: schedule.id, detail: 'المبلغ وتاريخ الاستحقاق' }] });
  const record = await run('station.save', { flowId: flow.id, title: 'تسجيل السداد', executor: 'user', role: 'موظف التحصيل', place: 'both',
    covers: [{ stepId: payment }], thenStates: [paid!.id], notify: 'المالك عند الإقفال',
    screenIdea: 'شاشة جوال تُفتح من المستأجر: وصل يملأ الدفعة والمبلغ والتاريخ، ويبقى للموظف طريقة السداد ومرجعه.',
    checks: [{ text: 'لا يُقبل مبلغ أقل من الدفعة على أنه سداد', source: 'map', stepId: payment }, { text: 'إيصال للمستأجر بعد التسجيل', source: 'proposal' }],
    fields: [
      { name: 'الدفعة', need: 'required', origin: 'wassel', originNote: 'أقدم دفعة غير مسدّدة، ويُغيَّر', reason: 'مطابقة السداد بالدفعة', reasonStepId: payment },
      { name: 'طريقة السداد', need: 'required', origin: 'picked', originNote: 'من قائمة الشركة', reason: 'المطابقة', reasonStepId: payment },
      { name: 'مرجع السداد', need: 'conditional', condition: 'للتحويل والشيك', origin: 'typed', reason: 'المطابقة' },
      { name: 'إثبات السداد', need: 'optional', origin: 'camera', proposal: true },
    ] });
  await run('station.save', { flowId: flow.id, title: 'إلى تسوية المالك', executor: 'system', runsWhen: 'عند كل سداد يُسجَّل',
    whatHappens: 'تدخل الدفعة المسدّدة في متحصلات فترة المالك.', covers: [{ stepId: owner, coverage: 'partial', part: 'إبلاغ المالك بالمحصَّل فقط' }] });
  await run('question.save', { flowId: flow.id, text: 'إذا دفع المستأجر جزءاً من الدفعة فعلاً، أين يُسجَّل المال المستلم؟', stationIds: [record.id] });
  await run('question.save', { flowId: flow.id, text: 'هل المطالبة فاتورة ضريبية للإيجار التجاري؟', outsideMap: true });
}
