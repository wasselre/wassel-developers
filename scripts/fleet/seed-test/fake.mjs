/**
 * Deterministic fake data for the TEST company seed. Nothing here is a real person,
 * phone, address or company: phones come only from ranges reserved for fiction, e-mails
 * use the reserved example.com domain, and names are common given and family names.
 */

/** mulberry32: small, fast and deterministic. The same seed always gives the same data. */
export function rng(seed) {
  let a = typeof seed === 'number' ? seed >>> 0 : hash(String(seed));
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min, max) => min + Math.floor(next() * (max - min + 1));
  const pick = (list) => list[Math.floor(next() * list.length)];
  const chance = (p) => next() < p;
  /** Picks by weight: [[value, weight], ...]. */
  const weighted = (pairs) => {
    const total = pairs.reduce((sum, [, w]) => sum + w, 0);
    let roll = next() * total;
    for (const [value, w] of pairs) { roll -= w; if (roll < 0) return value; }
    return pairs[pairs.length - 1][0];
  };
  const some = (list, min, max) => {
    const copy = [...list];
    const n = Math.min(copy.length, int(min, max));
    const out = [];
    for (let i = 0; i < n; i += 1) out.push(copy.splice(Math.floor(next() * copy.length), 1)[0]);
    return out;
  };
  return { next, int, pick, chance, weighted, some };
}

export function hash(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

export const MALE = [
  ['محمد', 'Mohammed'], ['عبدالله', 'Abdullah'], ['فهد', 'Fahad'], ['خالد', 'Khalid'], ['سعود', 'Saud'],
  ['عبدالعزيز', 'Abdulaziz'], ['تركي', 'Turki'], ['نايف', 'Naif'], ['سلطان', 'Sultan'], ['فيصل', 'Faisal'],
  ['ماجد', 'Majed'], ['بندر', 'Bandar'], ['ياسر', 'Yasser'], ['عمر', 'Omar'], ['إبراهيم', 'Ibrahim'],
  ['سلمان', 'Salman'], ['راكان', 'Rakan'], ['مشعل', 'Mishal'], ['عبدالرحمن', 'Abdulrahman'], ['حمد', 'Hamad'],
  ['يوسف', 'Yousef'], ['أحمد', 'Ahmed'], ['زياد', 'Ziyad'], ['وليد', 'Waleed'], ['هشام', 'Hisham'],
  ['منصور', 'Mansour'], ['بدر', 'Badr'], ['ريان', 'Rayan'], ['طلال', 'Talal'], ['مازن', 'Mazen'],
];
export const FEMALE = [
  ['نورة', 'Noura'], ['سارة', 'Sarah'], ['ريم', 'Reem'], ['هيا', 'Haya'], ['لمى', 'Lama'],
  ['الجوهرة', 'Aljawhara'], ['منيرة', 'Munira'], ['عبير', 'Abeer'], ['أمل', 'Amal'], ['دانة', 'Dana'],
  ['شهد', 'Shahad'], ['رهف', 'Rahaf'], ['غادة', 'Ghada'], ['هند', 'Hind'], ['لطيفة', 'Latifa'],
  ['مها', 'Maha'], ['جود', 'Joud'], ['ليان', 'Layan'], ['وعد', 'Waad'], ['أسماء', 'Asma'],
];
export const FAMILY = [
  ['العتيبي', 'Alotaibi'], ['القحطاني', 'Alqahtani'], ['الشهري', 'Alshehri'], ['الدوسري', 'Aldosari'],
  ['الغامدي', 'Alghamdi'], ['الزهراني', 'Alzahrani'], ['المطيري', 'Almutairi'], ['الحربي', 'Alharbi'],
  ['السبيعي', 'Alsubaie'], ['العنزي', 'Alanazi'], ['الشمري', 'Alshammari'], ['الرشيد', 'Alrasheed'],
  ['السديري', 'Alsudairi'], ['الخالدي', 'Alkhalidi'], ['العمري', 'Alomari'], ['البقمي', 'Albuqami'],
  ['الجهني', 'Aljuhani'], ['الثبيتي', 'Althubaiti'], ['المالكي', 'Almalki'], ['الفيفي', 'Alfaifi'],
  ['التميمي', 'Altamimi'], ['الكثيري', 'Alkathiri'], ['اليامي', 'Alyami'], ['الهاجري', 'Alhajri'],
];
export const COMPANY_WORDS = [
  ['الأفق', 'Horizon'], ['الركائز', 'Pillars'], ['المسار', 'Pathway'], ['النخبة', 'Elite'], ['الواحة', 'Oasis'],
  ['البنيان', 'Bunyan'], ['الإتقان', 'Itqan'], ['الريادة', 'Riyada'], ['السنابل', 'Sanabel'], ['الضياء', 'Diyaa'],
  ['المدار', 'Madar'], ['الأصالة', 'Asala'], ['التميز', 'Tamayuz'], ['الجسور', 'Bridges'], ['الأمان', 'Aman'],
];
export const COMPANY_KINDS = [
  ['للمقاولات', 'Contracting'], ['للتجارة', 'Trading'], ['للتطوير العقاري', 'Real Estate Development'],
  ['للصيانة', 'Maintenance'], ['للخدمات الهندسية', 'Engineering Services'], ['للاستثمار', 'Investment'],
  ['للكهرباء', 'Electrical'], ['للسباكة', 'Plumbing'], ['للتكييف والتبريد', 'HVAC'], ['للمواد الإنشائية', 'Building Materials'],
];
/** Real Riyadh district names, used only as location labels. */
export const DISTRICTS = [
  ['الملقا', 'Al Malqa'], ['النرجس', 'An Narjis'], ['الياسمين', 'Al Yasmin'], ['حطين', 'Hittin'], ['العارض', 'Al Arid'],
  ['القيروان', 'Al Qirawan'], ['الصحافة', 'As Sahafah'], ['العقيق', 'Al Aqiq'], ['الرمال', 'Ar Rimal'], ['المونسية', 'Al Munsiyah'],
  ['قرطبة', 'Qurtubah'], ['الندى', 'An Nada'], ['الربيع', 'Ar Rabi'], ['النفل', 'An Nafal'], ['الغدير', 'Al Ghadir'],
];
export const CITIES = [['الرياض', 'Riyadh'], ['جدة', 'Jeddah'], ['الدمام', 'Dammam'], ['الخبر', 'Khobar'], ['مكة المكرمة', 'Makkah']];
export const PROJECT_WORDS = [
  ['ريحانة', 'Rayhana'], ['أفنان', 'Afnan'], ['سدرة', 'Sidra'], ['لؤلؤة', 'Lulua'], ['جوهرة', 'Jawhara'],
  ['نخيل', 'Nakheel'], ['مرسى', 'Marsa'], ['واحة', 'Waha'], ['روابي', 'Rawabi'], ['ضاحية', 'Dahiya'],
  ['أطياف', 'Atyaf'], ['مقام', 'Maqam'], ['رياض', 'Riyad'], ['تلال', 'Tilal'], ['سما', 'Sama'],
];
export const NOTES = [
  ['يفضل التواصل مساءً.', 'Prefers contact in the evening.'],
  ['طلب تفاصيل خطة الدفع.', 'Asked for the payment plan details.'],
  ['مهتم بالوحدات الزاوية.', 'Interested in corner units.'],
  ['ينتظر موافقة التمويل.', 'Waiting for financing approval.'],
  ['زار الموقع سابقاً.', 'Visited the site before.'],
  ['يقارن مع مشروع آخر.', 'Comparing with another project.'],
  ['طلب إعادة الاتصال الأسبوع القادم.', 'Asked to be called back next week.'],
  ['يحتاج موقف سيارتين.', 'Needs two parking spaces.'],
];

/** The marker every seeded row carries. Short, lowercase, and unique per run. */
export function tagFor(run) {
  if (!/^[a-z0-9]{1,12}$/.test(run)) throw new Error('A run id is 1-12 lowercase letters or digits.');
  return `seed-${run}`;
}

/**
 * Phones reserved for fiction, so no real person is reached even if someone presses Send on
 * TEST's paired WhatsApp line: UK Ofcom drama numbers 07700 900000-900999 and North American
 * 555-0100..0199 numbers in many area codes.
 */
const NANP_AREAS = [201, 202, 203, 205, 206, 207, 208, 209, 210, 212, 213, 214, 215, 216, 217, 218, 219, 224, 225, 228,
  229, 231, 234, 239, 240, 248, 251, 252, 253, 254, 256, 260, 262, 267, 269, 270, 272, 276, 281, 301];
export const PHONE_CAPACITY = 1000 + NANP_AREAS.length * 100;
export function phone(index) {
  const i = ((index % PHONE_CAPACITY) + PHONE_CAPACITY) % PHONE_CAPACITY;
  if (i < 1000) return `447700900${String(i).padStart(3, '0')}`;
  const j = i - 1000;
  return `1${NANP_AREAS[Math.floor(j / 100)]}5550${String(100 + (j % 100)).padStart(3, '0')}`;
}
export function isFictionPhone(value) {
  const digits = String(value).replace(/\D/g, '');
  return /^447700900\d{3}$/.test(digits) || /^1\d{3}55501\d{2}$/.test(digits);
}
export function email(local, index, tag) {
  return `${String(local).toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.|\.$/g, '')}.${index}.${tag}@example.com`;
}

/** A person with Arabic and English names; `index` keeps phones and e-mails unique. */
export function person(r, index, tag, { female } = {}) {
  const isFemale = female ?? r.chance(0.35);
  const [firstAr, firstEn] = r.pick(isFemale ? FEMALE : MALE);
  const [fatherAr, fatherEn] = r.pick(MALE.filter(([ar]) => ar !== firstAr));
  const [familyAr, familyEn] = r.pick(FAMILY);
  return {
    name_ar: `${firstAr} ${fatherAr} ${familyAr}`,
    name_en: `${firstEn} ${fatherEn} ${familyEn}`,
    first_ar: firstAr, first_en: firstEn, family_ar: familyAr, family_en: familyEn,
    female: isFemale,
    phone: phone(index),
    email: email(`${firstEn}.${familyEn}`, index, tag),
  };
}
export function company(r, index, tag) {
  const [wordAr, wordEn] = r.pick(COMPANY_WORDS);
  const [kindAr, kindEn] = r.pick(COMPANY_KINDS);
  return {
    name_ar: `شركة ${wordAr} ${kindAr}`,
    name_en: `${wordEn} ${kindEn} Co.`,
    phone: phone(index),
    email: email(`info.${wordEn}`, index, tag),
    trade_ar: kindAr, trade_en: kindEn,
  };
}
/** The Saudi national id / iqama check (Luhn style over ten digits). */
export function isValidSaudiId(id) {
  if (!/^[12]\d{9}$/.test(id)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i += 1) {
    const x = Number(id[i]);
    sum += i % 2 === 0 ? Math.floor((x * 2) / 10) + ((x * 2) % 10) : x;
  }
  return sum % 10 === 0;
}
/** Ten digits starting 1 (citizen) or 2 (resident) whose check digit is always wrong, as seed_national_id. */
export function nationalId(r, citizen = true) {
  const head = `${citizen ? 1 : 2}${String(r.int(0, 99999999)).padStart(8, '0')}`;
  let partial = 0;
  for (let i = 0; i < 9; i += 1) {
    const x = Number(head[i]);
    partial += i % 2 === 0 ? Math.floor((x * 2) / 10) + ((x * 2) % 10) : x;
  }
  return `${head}${((10 - (partial % 10)) % 10 + 1) % 10}`;
}

/** Dates are anchored to a fixed day so a run is reproducible, then spread around it. */
export function day(anchor, offsetDays) {
  const d = new Date(`${anchor}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}
export function moment(anchor, offsetDays, hour = 10, minute = 0) {
  return `${day(anchor, offsetDays)}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00+03:00`;
}
/** A rounded amount in [min, max]. */
export function amount(r, min, max, step = 1000) {
  return Math.round(r.int(min, max) / step) * step;
}
