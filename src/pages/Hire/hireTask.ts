// Synthetic recruitment exercise; no live project data.

export const TASK_CLIENT = {
  name: 'أبو فيصل',
  phone: 'رقم تجريبي',
  // What the candidate "listens" to (inbound WhatsApp).
  message:
    'السلام عليكم، شفت مشروع مشروع تجريبي أ وعجبني 👌 بس أبغى تفاصيل أكثر. أنا أدوّر فيلا عائلية شمال الرياض، ٤ أو ٥ غرف، وميزانيتي حدود ٢٫٢ مليون.',
};

// Synthetic example.
export const TASK_ENQUIRED = {
  name: 'مشروع تجريبي أ',
  url: '/assets/alkhoyool-mark.png',
  type: 'فيلا',
  bedrooms: '٤ غرف',
  price: 'تبدأ من 2,770,000 ر.س',
  overBudgetNote: 'أعلى من ميزانية العميل',
};

// Preferences the candidate taps to record (from his message). No distractors.
export interface PrefChip { key: string; label: string; value: string }
export const TASK_PREF_CHIPS: PrefChip[] = [
  { key: 'city', label: 'المدينة', value: 'شمال الرياض' },
  { key: 'type', label: 'نوع الوحدة', value: 'فيلا' },
  { key: 'bedrooms', label: 'غرف النوم', value: '٤–٥ غرف' },
  { key: 'budget', label: 'الميزانية', value: 'حتى 2.2 مليون ر.س' },
];

// Synthetic example.
export interface TaskRec {
  id: string;
  name: string;
  url: string;
  type: string;
  bedrooms: string;
  price: string;
  reason: string;
  message: string; // the prepared, "fact-checked" WhatsApp text for this project
}
export const TASK_RECS: TaskRec[] = [
  {
    id: 'example-b',
    name: 'مشروع تجريبي ب',
    url: '/assets/alkhoyool-mark.png',
    type: 'فيلا',
    bedrooms: '٥ غرف',
    price: '2,140,000 ر.س',
    reason: 'فيلا ٥ غرف بمساحة ٣٢٥ م² — ضمن ميزانية العميل تمامًا.',
    message:
      '🏡 مشروع مشروع تجريبي ب — شمال الرياض\nفيلا عائلية ٥ غرف، مساحة ٣٢٥ م²، السعر 2,140,000 ر.س.\nيسعدنا ترتيب زيارة لك في أي وقت يناسبك 🌿',
  },
  {
    id: 'example-c',
    name: 'مشروع تجريبي ج',
    url: '/assets/alkhoyool-mark.png',
    type: 'فيلا / تاون هاوس',
    bedrooms: '٤ غرف',
    price: '1,000,000 – 1,490,000 ر.س',
    reason: 'خيار أوفر: فلل وتاون هاوس ٤ غرف شمال الرياض، ضمن الميزانية.',
    message:
      '🏡 مشروع مشروع تجريبي ج — شمال الرياض\nفلل وتاون هاوس ٤ غرف، الأسعار من 1,000,000 إلى 1,490,000 ر.س.\nيسعدنا ترتيب زيارة لك في أي وقت يناسبك 🌿',
  },
];

// Passive payoff shown on completion (auto-created follow-up + summary).
export const TASK_FOLLOWUP = {
  type: 'اتصال لتأكيد الاهتمام',
  scheduled: 'غدًا · 11:00 صباحًا',
};
export const TASK_SUMMARY = [
  'يريد فيلا عائلية شمال الرياض، ٤–٥ غرف، ميزانية حتى 2.2 مليون ر.س.',
  'مشروع تجريبي أ تجاوز ميزانيته؛ عُرض عليه بديل مناسب ضمن الميزانية.',
  'الخطوة التالية: تأكيد الاهتمام وترتيب موعد زيارة.',
];
