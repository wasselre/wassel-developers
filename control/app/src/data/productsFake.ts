// Sample products, goals, plans and discussions for HQ's sample-data mode (devFake.ts): the real rules of
// 20261223200000_hq_products.sql on the in-page PGlite. Synthetic only: no real person, client, price or date.

type Db = {
  exec: (sql: string) => Promise<unknown>;
  query: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }>;
};
const ALL = ['view', 'discuss', 'plan', 'build', 'check', 'dashboard', 'manage'].map((name) => `hq.products.${name}`);
const LEAD = ALL.filter((key) => key !== 'hq.products.manage');

export async function seedProducts(db: Db, owner: string, lead: string, keys: readonly string[]) {
  const manager = '00000000-0000-4000-8000-000000000996';
  await db.query(`INSERT INTO auth.users VALUES ($1)`, [manager]);
  await db.query(`INSERT INTO public.fleet_operators(user_id, email, full_name) VALUES ($1, 'manager@example.test', 'مدير المنتج (مثال)')`, [manager]);
  await db.query(`UPDATE public.fleet_operators SET full_name = CASE user_id WHEN $1 THEN 'المالك (مثال)' ELSE 'المسؤول التقني (مثال)' END WHERE user_id IN ($1, $2)`, [owner, lead]);
  for (const [user, list] of [[owner, ALL], [lead, LEAD], [manager, LEAD]] as const) await db.query(`INSERT INTO public.fleet_operator_permissions(user_id, key) SELECT $1, unnest($2::text[]) ON CONFLICT DO NOTHING`, [user, list]);
  try {
    await seed(db, owner, lead, manager);
  } finally {
    // The sample is written with every permission; the signed-in sample person keeps only what it was given.
    await db.query(`DELETE FROM public.fleet_operator_permissions WHERE user_id = $1 AND key LIKE 'hq.products.%' AND NOT key = ANY($2::text[])`, [owner, [...keys]]);
  }
}

const PLAN_ONE = `## ماذا يرى العميل
العميل يرسل قائمة أسعاره كما هي، ملف PDF أو صورة أو جدول، ويظهر له كل ما فهمناه منها قبل الحفظ.

- الوحدات الجديدة في جدول واحد مع مساحاتها وأسعارها
- ما لم نفهمه يظهر أولاً، ومعه السؤال
- لا يُحفظ شيء قبل موافقة شخص

## كيف نقرأ الملف
1. نفتح الملف على جهاز العميل ونستخرج النص منه.
2. الصفحات المصورة فقط تُقرأ بالذكاء الاصطناعي.
3. نطابق كل وحدة مع الوحدات الموجودة برقمها ومبناها.

## ما لن نفعله الآن
- قراءة الملفات المكتوبة بخط اليد
- تعديل الأسعار تلقائياً من دون موافقة

## الفحص
| الحالة | العدد |
| --- | --- |
| قوائم أسعار واضحة | 40 |
| ملفات مصورة | 25 |
| جداول إكسل | 35 |`;

async function seed(db: Db, owner: string, lead: string, manager: string) {
  const run = async (actor: string, op: string, args: Record<string, unknown>, via = 'app') =>
    (await db.query<{ r: any }>(`SELECT control_private.hq_pr_run($1, $2, $3, $4::jsonb) AS r`, [actor, via, op, JSON.stringify(args)])).rows[0]!.r; // eslint-disable-line @typescript-eslint/no-explicit-any
  const products = (await run(owner, 'products', {})) as { id: string; nameEn: string; parentId: string | null; version: number }[];
  const id = (name: string) => products.find((p) => p.nameEn === name)!.id;
  const day = (offset: number) => { const d = new Date(Date.now() + 3 * 3_600_000 + offset * 86_400_000); return d.toISOString().slice(0, 10); };
  for (const p of products.filter((x) => !x.parentId)) {
    const at = await run(owner, 'product', { id: p.id });
    await run(owner, 'product.save', { id: p.id, version: at.version, managerId: p.nameEn === 'Platform' ? null : manager, leadId: lead });
  }
  const engineer = id('Engineering agent');
  const at = await run(owner, 'product', { id: engineer });
  await run(manager, 'product.save', { id: engineer, version: at.version, want: 'يقرأ العميل ملفات مشروعه مرة واحدة: الأسعار والمخططات والضمانات، فتصبح كل وحدة كاملة البيانات من دون إدخال يدوي.', clientCan: 'اليوم: يقرأ قوائم الأسعار من PDF وإكسل، ويراجعها شخص قبل الحفظ.\nقريباً: مخططات الوحدات.' });
  await run(lead, 'now.save', { productId: engineer, body: 'قراءة قوائم الأسعار على الاختبار.\nنعمل على مخططات الوحدات.\nننتظر عينات من مشاريع مختلفة.' });

  const prices = await run(manager, 'goal.save', { title: 'قراءة قوائم الأسعار', productId: engineer, want: 'العميل يرفع قائمة أسعار بأي شكل، فتظهر وحداته بأسعارها جاهزة للمراجعة خلال دقيقة.', ownerId: lead, helpers: [], targetOn: day(9), versionOne: true, doneWhen: ['قائمة PDF واضحة تُقرأ كاملة بلا خطأ', 'الصفحة المصورة تُقرأ أو يظهر سؤال واضح', 'لا يُحفظ أي سعر قبل موافقة شخص'] });
  await run(manager, 'line.save', { goalId: prices.id, title: 'الأسعار المحفوظة تطابق القائمة تماماً', need: 'owner' });
  await run(lead, 'goal.step', { id: prices.id, step: 'planning' });
  const agree = async (docId: string) => { const doc = await run(owner, 'doc', { id: docId }); for (const p of doc.proposed?.waitingOn ?? []) await run(p.id, 'plan.answer', { versionId: doc.proposed.id, agree: true }); return run(owner, 'doc', { id: docId }); };
  const BUSINESS = '## من يستخدمه\nموظف المبيعات أو مدير المشروع، وغالباً ليس تقنياً.\n\n## كيف نتخيله\n- يرفع القائمة كما وصلته\n- يرى كل وحدة وسعرها قبل الحفظ\n- يوافق مرة واحدة\n\n## الأهم\nألا يُحفظ سعر خاطئ أبداً، حتى لو استغرقت القراءة وقتاً أطول.\n\n## ما لا نريده\nشاشة إعدادات قبل أن يبدأ.';
  const wish = await agree((await run(manager, 'doc.save', { goalId: prices.id, kind: 'plan', type: 'business', brief: 'يرفع الموظف قائمة الأسعار كما هي، ويراجع وحداته، ثم يوافق مرة واحدة.', body: BUSINESS })).id);
  await run(manager, 'doc.save', { id: wish.id, baseId: wish.current.id, brief: wish.current.brief, change: 'أضفنا أن يعرف الموظف ما الذي تغيّر عن القائمة السابقة.', body: BUSINESS.replace('- يوافق مرة واحدة', '- يرى ما تغيّر عن القائمة السابقة\n- يوافق مرة واحدة') });
  await agree(wish.id);
  const plan = await run(lead, 'doc.save', { goalId: prices.id, kind: 'plan', type: 'technical', brief: 'نقرأ الملف على جهاز العميل، ونستعين بالذكاء الاصطناعي في الصفحات المصورة فقط.\nما لم نفهمه يظهر أولاً.\nلا يُحفظ شيء قبل موافقة شخص.', body: PLAN_ONE });
  const agreed = await agree(plan.id);
  const talk = await run(manager, 'discussion.start', { goalId: prices.id, kind: 'discussion', title: 'ماذا يحدث لو تكرر رقم الوحدة؟', body: `[@المسؤول التقني (مثال)](hq:person/${lead}) بعض المشاريع تستخدم رقم الوحدة نفسه في كل مبنى. في الخطة نطابق بالرقم والمبنى، لكن الملفات لا تذكر المبنى دائماً.`, needsReply: [lead], comments: [] });
  const lines = PLAN_ONE.split('\n'); const spot = lines.findIndex((l) => l.startsWith('3. نطابق')) + 1; const shot = lines.findIndex((l) => l.startsWith('2. الصفحات')) + 1;
  await run(lead, 'message.post', { discussionId: talk.id, body: `صحيح، وهذا يحدث كثيراً. اقتراحي أن نسأل مرة واحدة عن كل ملف، لا عن كل وحدة.\n\nإذا كان المبنى مكتوباً في عنوان الصفحة نأخذه منه، وإلا نعرض للشخص قائمة المباني ويختار. وبعدها نتذكر اختياره للملفات القادمة من المشروع نفسه. [@المالك (مثال)](hq:person/${owner}) هل توافق على سؤال واحد إضافي قبل المراجعة؟`, needsReply: [owner], comments: [
    { versionId: agreed.current.id, from: spot, to: spot, body: 'هنا نضيف: وإن لم يُذكر المبنى نسأل عنه مرة واحدة لكل ملف.' },
    { versionId: agreed.current.id, from: shot, to: shot, body: 'هذا يبقى كما هو. جربناه على 25 ملفاً مصوراً.' },
  ] });
  await run(lead, 'doc.save', { id: plan.id, baseId: agreed.current.id, brief: agreed.current.brief, change: 'أضفنا سؤالاً واحداً عن المبنى حين لا يذكره الملف، لأن رقم الوحدة يتكرر بين المباني.', body: PLAN_ONE.replace('3. نطابق كل وحدة مع الوحدات الموجودة برقمها ومبناها.', '3. نطابق كل وحدة مع الوحدات الموجودة برقمها ومبناها.\n4. إن لم يذكر الملف المبنى نسأل عنه مرة واحدة ونتذكر الجواب.') });
  await run(manager, 'decision.save', { goalId: prices.id, body: 'لا نحفظ أي سعر تلقائياً. الموافقة من شخص دائماً.' });
  await run(manager, 'doc.save', { goalId: prices.id, kind: 'document', type: 'research', title: 'أشكال قوائم الأسعار التي رأيناها', body: '# الأشكال\n- جدول واحد لكل المشروع\n- صفحة لكل مبنى\n- صورة ممسوحة من ورقة' });
  await agree(plan.id);
  await run(lead, 'goal.step', { id: prices.id, step: 'building' });
  for (const title of ['استخراج النص من PDF', 'قراءة الصفحات المصورة', 'شاشة المراجعة']) { const task = await run(lead, 'task.save', { goalId: prices.id, title }); await run(lead, 'task.save', { id: task.id, done: true }); }
  await run(lead, 'goal.ready', { id: prices.id, testUrl: 'https://example.test/projects', how: '1. افتح مشروع «المثال».\n2. اضغط «قراءة الملفات» وارفع أي قائمة أسعار.\n3. راجع ما ظهر ثم وافق.' });

  const units = await run(manager, 'goal.save', { title: 'قراءة مخططات الوحدات', productId: engineer, want: 'من مخطط الوحدة نعرف غرفها ومساحة كل غرفة، وتظهر في صفحة الوحدة.', ownerId: owner, helpers: [lead], targetOn: day(5), versionOne: true, doneWhen: ['مخطط واضح يعطي الغرف ومساحاتها'] });
  await run(owner, 'goal.step', { id: units.id, step: 'planning' });
  const unitsPlan = await run(lead, 'doc.save', { goalId: units.id, kind: 'plan', type: 'technical', brief: 'نبدأ بالمخططات الواضحة، ونسأل عند الشك.', body: '## الخطوات\n- نقرأ المخطط ونسمي كل غرفة\n- نقارن مجموع المساحات بمساحة الوحدة' });
  await agree(unitsPlan.id);
  await run(owner, 'goal.step', { id: units.id, step: 'building' });
  // Its business plan came later, so the technical plan waits to be looked at again.
  await agree((await run(manager, 'doc.save', { goalId: units.id, kind: 'plan', type: 'business', brief: 'يرى العميل غرف الوحدة ومساحاتها من دون أن يكتبها أحد.', body: '## كيف نتخيله\n- يُرفع المخطط مرة واحدة\n- تظهر الغرف بأسمائها المعتادة\n\n## الأهم\nأن تطابق المساحات المخطط تماماً.' })).id);
  await run(owner, 'wait.add', { goalId: units.id, onGoalId: prices.id, why: 'نستخدم شاشة المراجعة نفسها' });
  await run(lead, 'now.save', { goalId: units.id, body: 'قرأنا 30 مخططاً.\nالخطأ الباقي في الغرف المفتوحة على بعضها.' }, 'connector');

  const model = await run(manager, 'goal.save', { title: 'النموذج ثلاثي الأبعاد من المخطط', productId: id('3D model'), want: 'من المخطط نفسه يظهر نموذج بسيط للوحدة يراه العميل.', ownerId: lead, versionOne: false });
  await run(manager, 'wait.add', { goalId: model.id, onGoalId: units.id, why: 'يحتاج الغرف ومساحاتها' });
  const whats = await run(manager, 'goal.save', { title: 'ربط رقم واتساب الرسمي', productId: id('WhatsApp'), want: 'العميل يربط رقمه الرسمي بنفسه خلال عشر دقائق وتصل رسائله إلى التطبيق.', ownerId: lead, targetOn: day(14), versionOne: true, doneWhen: ['عميل يربط رقماً تجريبياً بلا مساعدة'] });
  await run(manager, 'wait.add', { goalId: whats.id, outside: 'مراجعة Meta', contactId: manager, why: 'موافقة التطبيق' });
  await run(lead, 'goal.step', { id: whats.id, step: 'planning' });
  await run(manager, 'doc.save', { goalId: whats.id, kind: 'plan', type: 'business', brief: 'نبدأ بتسجيل واحد داخل التطبيق، ثم نفحص الرقم ونرسل رسالة تجربة.', body: '## الخطوات\n- زر واحد «ربط الرقم»\n- رسالة تجربة بعد الربط\n\n## متى نعرف أنه نجح\n- وصول الرسالة والرد عليها من التطبيق' });
  await agree((await run(manager, 'doc.save', { productId: engineer, kind: 'plan', type: 'business', brief: 'نبدأ بقوائم الأسعار، ثم المخططات، ثم النموذج ثلاثي الأبعاد.', body: '## الصورة الكاملة\nيرفع العميل ملفات مشروعه مرة واحدة، فتكتمل بيانات كل وحدة.\n\n## الترتيب\n1. قوائم الأسعار\n2. مخططات الوحدات\n3. النموذج ثلاثي الأبعاد' })).id);
  const pay = await run(owner, 'goal.save', { title: 'روابط الدفع', productId: id('Payments'), want: 'المستأجر يدفع من رابط يصله، ويُسجل المبلغ على فاتورته وحده.', ownerId: lead, targetOn: day(30), versionOne: true, doneWhen: ['دفعة تجريبية تُسجل على فاتورتها'] });
  await run(lead, 'goal.step', { id: pay.id, step: 'planning' });
  await run(manager, 'goal.save', { title: 'توزيع العملاء على فريق المبيعات', productId: id('CRM'), want: 'كل عميل جديد يصل إلى البائع المناسب فوراً حسب القواعد التي تختارها الشركة.', ownerId: owner, targetOn: day(20), versionOne: true });

  const idea = await run(manager, 'discussion.start', { productId: id('Competitors'), kind: 'idea', title: 'تنبيه حين يخفّض منافس أسعاره', body: 'لو عرف العميل في اليوم نفسه أن مشروعاً قريباً خفّض أسعاره لاستطاع أن يرد بسرعة. ما رأيكم؟', needsReply: [owner] });
  await run(lead, 'message.post', { discussionId: idea.id, body: `يمكن بعد أن ننتهي من [قراءة قوائم الأسعار](hq:goal/${prices.id}).` });
  await run(lead, 'decision.save', { goalId: whats.id, body: 'نبدأ برقم واحد لكل شركة، ونضيف الأرقام الأخرى لاحقاً.' }, 'connector');
  const whole = (await run(owner, 'plans', { productId: engineer }))[0];
  await run(manager, 'discussion.start', { productId: engineer, planId: whole.id, title: 'هل نبدأ بالمخططات قبل قوائم الأسعار؟', body: 'أغلب العملاء يرسلون المخططات أولاً. هل نغيّر الترتيب؟' });
  await run(lead, 'discussion.start', { kind: 'problem', title: 'زر الحفظ لا يظهر على الجوال', body: 'في صفحة الوحدة على شاشة صغيرة يختفي الزر خلف القائمة.' });

  // A little history, so the pages and the dashboard have something to say.
  const live = await run(manager, 'goal.save', { title: 'لوحة الوحدات', productId: id('Projects & Inventory'), want: 'كل وحدات المشروع بأسعارها وحالاتها في شاشة واحدة.', ownerId: lead, versionOne: true });
  await db.exec(`UPDATE public.hq_dev_goals SET step = 'live', status = 'done', done_at = now() - interval '2 days' WHERE id = '${live.id}';
    UPDATE public.hq_dev_goals SET start_on = '${day(-25)}', target_on = '${day(-3)}' WHERE id = '${units.id}';
    UPDATE public.hq_product_waits SET since = now() - interval '6 days';`);
}
