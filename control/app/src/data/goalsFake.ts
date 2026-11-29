// Sample development goals for HQ's sample-data mode (devFake.ts): the real goals rules on the in-page PGlite.
// Synthetic examples only: no real person, company or date that matters.

type Db = {
  exec: (sql: string) => Promise<unknown>;
  query: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }>;
};

export async function seedGoals(db: Db, owner: string, developer: string, keys: readonly string[]) {
  // The sample owner writes the goals; a sample signed in without goal management keeps only what it was given.
  await db.query(`INSERT INTO public.fleet_operator_permissions(user_id, key) VALUES ($1, 'hq.goals.manage'), ($1, 'hq.dev.use') ON CONFLICT DO NOTHING`, [owner]);
  try {
    await seed(db, owner, developer);
  } finally {
    if (!keys.includes('hq.goals.manage')) await db.query(`DELETE FROM public.fleet_operator_permissions WHERE user_id = $1 AND key = 'hq.goals.manage'`, [owner]);
    if (!keys.includes('hq.dev.use')) await db.query(`DELETE FROM public.fleet_operator_permissions WHERE user_id = $1 AND key = 'hq.dev.use'`, [owner]);
  }
}

async function seed(db: Db, owner: string, developer: string) {
  const run = async (actor: string, op: string, args: Record<string, unknown>, via = 'app') =>
    (await db.query<{ r: any }>(`SELECT control_private.hq_goals_run($1, $2, $3, $4::jsonb) AS r`, [actor, via, op, JSON.stringify(args)])).rows[0]!.r; // eslint-disable-line @typescript-eslint/no-explicit-any
  const day = (offset: number) => (offset === 0 ? `control_private.hq_today()` : `control_private.hq_today() + ${offset}`);

  const whatsapp = await run(owner, 'goal.save', {
    title: 'واتساب عبر Meta API (مثال)',
    endGoal: 'شركة عميلة تربط رقم واتسابها في وصل بنفسها خلال 10 دقائق، والرسائل تصل إلى العملاء المحتملين، والردود تُرسل من داخل وصل.',
    ownerId: developer, checks: ['ربط رقم تجريبي', 'استقبال رسالة', 'إرسال قالب معتمد', 'موافقة Meta على التطبيق', 'أول عميل حقيقي يعمل'],
  });
  const marketing = await run(owner, 'goal.save', {
    title: 'ربط واجهات التسويق (مثال)',
    endGoal: 'العميل يربط حساباته الإعلانية (Meta، Google، TikTok، Snapchat، X) ويرى نتائج حملاته داخل وصل.',
    ownerId: developer, checks: ['ربط Meta', 'ربط Google', 'ربط TikTok', 'ربط Snapchat', 'ربط X'],
  });
  const map = await run(owner, 'goal.save', {
    title: 'خريطة عمليات إدارة الأملاك (مثال)',
    endGoal: 'كل عمليات إدارة الأملاك مرسومة على اللوحة كما تعمل اليوم، ومؤكدة من مدير أملاك حقيقي.',
    ownerId: owner, workspace: 'property', checks: ['رسم كل العمليات', 'مقابلة مديري أملاك', 'تأكيد كل عملية'],
  });
  await db.exec(`UPDATE public.hq_dev_goals SET start_on = ${day(-20)}, target_on = ${day(16)}, created_at = now() - interval '20 days' WHERE id = '${whatsapp.id}';
    UPDATE public.hq_dev_goals SET start_on = ${day(-30)}, target_on = ${day(-2)}, created_at = now() - interval '30 days' WHERE id = '${marketing.id}';
    UPDATE public.hq_dev_goals SET start_on = ${day(-10)}, target_on = ${day(21)}, created_at = now() - interval '10 days' WHERE id = '${map.id}';`);

  const checks = async (goalId: string, count: number) => {
    const goal = await run(owner, 'goal.get', { id: goalId });
    for (const check of goal.checkList.slice(0, count)) await run(developer, 'check.tick', { id: check.id, done: true });
  };
  await checks(whatsapp.id, 2);
  await checks(marketing.id, 3);
  await checks(map.id, 1);

  await run(developer, 'update.post', { goalId: whatsapp.id, happened: 'استقبلنا أول رسالة على الرقم التجريبي.', next: 'تجهيز القوالب.' });
  await run(developer, 'update.post', { goalId: whatsapp.id, happened: 'أرسلنا التطبيق لمراجعة Meta.', blocked: 'Meta تطلب توثيق النشاط التجاري.', next: 'رفع السجل التجاري.', status: 'stuck' }, 'connector');
  await run(developer, 'update.post', { goalId: marketing.id, happened: 'ربط X يعمل على بيئة الاختبار.', next: 'ربط Snapchat.' });
  await run(owner, 'update.post', { goalId: map.id, happened: 'رسمنا «طلب صيانة» و«تجديد عقد».', next: 'مقابلة مدير أملاك.' });
  await run(developer, 'update.post', { happened: 'أصلحنا مشكلة تسجيل دخول لعميل.' });
  // Spread the log over the week: the WhatsApp updates are from the last two days, marketing has gone quiet.
  await db.exec(`
    UPDATE public.hq_dev_goal_updates SET day = ${day(-2)}, created_at = now() - interval '2 days' WHERE goal_id = '${whatsapp.id}' AND happened LIKE 'استقبلنا%';
    UPDATE public.hq_dev_goal_updates SET day = ${day(-1)}, created_at = now() - interval '1 day' WHERE goal_id = '${whatsapp.id}' AND happened LIKE 'أرسلنا%';
    UPDATE public.hq_dev_goal_updates SET day = ${day(-5)}, created_at = now() - interval '5 days' WHERE goal_id = '${marketing.id}' AND kind = 'update';
    UPDATE public.hq_dev_goal_updates SET day = ${day(-1)}, created_at = now() - interval '1 day' WHERE goal_id IS NULL;`);

  await run(developer, 'ask.save', { title: 'تقرير شهري للمالك بالبريد', askedBy: 'عميل', whereFrom: 'meeting' });
  await run(owner, 'ask.save', { title: 'زر «اتصل الآن» في صفحة العميل', askedBy: 'العمليات', whereFrom: 'whatsapp' });
  await run(developer, 'ask.save', { title: 'ربط LinkedIn Ads', whereFrom: 'meeting' }, 'connector');
}
