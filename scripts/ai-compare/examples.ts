/** Five synthetic examples of each (no company data). Real examples come from --examples <file>, same shape. */
export const SUMMARY_EXAMPLES = [
  { id: 'new-lead', facts: { client: { name: 'عميل تجريبي ١', stage: 'جديد', source: 'إعلان' }, whatsapp: [{ at: '2026-11-10', from: 'client', text: 'السلام عليكم، أبي أعرف أسعار الفلل في مشروع تجريبي' }], calls: [], tasks: [{ title: 'اتصال أول', status: 'open' }] } },
  { id: 'no-answer', facts: { client: { name: 'عميل تجريبي ٢', stage: 'متابعة' }, calls: [{ at: '2026-11-08', outcome: 'no_answer' }, { at: '2026-11-09', outcome: 'no_answer' }, { at: '2026-11-11', outcome: 'no_answer' }], whatsapp: [] } },
  { id: 'visit-booked', facts: { client: { name: 'عميل تجريبي ٣', stage: 'مهتم', budget: '1.5 مليون' }, visits: [{ at: '2026-11-18', project: 'مشروع تجريبي', status: 'booked' }], whatsapp: [{ at: '2026-11-12', from: 'client', text: 'تمام نشوفكم السبت، بس أبي الدور الأرضي' }] } },
  { id: 'objection', facts: { client: { name: 'Test Client 4', stage: 'متردد' }, calls: [{ at: '2026-11-07', outcome: 'reached', summary: 'السعر عالي مقارنة بالحي المجاور، طلب خصم' }], whatsapp: [{ at: '2026-11-07', from: 'client', text: 'تواصلوا معي واتساب فقط لو سمحتوا' }] } },
  { id: 'reserved', facts: { client: { name: 'عميل تجريبي ٥', stage: 'حجز' }, reservations: [{ at: '2026-11-05', unit: 'A-12', status: 'paid_deposit' }], tasks: [{ title: 'توقيع العقد', due: '2026-11-20', status: 'open' }] } },
];

export const TRANSLATION_EXAMPLES = [
  { id: 'names', items: [{ i: 0, kind: 'name', target: 'en', src: 'مساكن الأصيل' }, { i: 1, kind: 'name', target: 'ar', src: 'Synthetic Heights' }] },
  { id: 'unit-text', items: [{ i: 0, kind: 'text', target: 'en', src: 'شقة ٣ غرف نوم بمساحة ١٤٥ م² في الدور الثاني، تسليم الربع الثالث ٢٠٢٧' }] },
  { id: 'mixed', items: [{ i: 0, kind: 'mixed', target: 'ar', src: 'Villa type B مع pool خاص و smart home' }] },
  { id: 'link', items: [{ i: 0, kind: 'text', target: 'en', src: 'حمّل الكتيب من https://example.com/brochure.pdf واتصل على 920000000' }] },
  { id: 'long', items: [{ i: 0, kind: 'text', target: 'en', src: 'يقع المشروع في شمال المدينة على طريق رئيسي، ويضم ١٢٠ وحدة سكنية بين شقق وفلل، مع حدائق ومسارات مشي ومسجد ومركز تجاري صغير. الأسعار تبدأ من ٨٥٠ ألف ريال.' }] },
];
