/**
 * The company website's building blocks (docs/website.md): what a page is made of, the
 * design (theme), the menus and the site-wide texts. One description serves three
 * readers: the builder draws its forms from FIELDS, the database stores what the builder
 * saves, and the public renderer cleans every stored value again with cleanBlock before
 * printing it, so a value that is not one of these never reaches a page.
 *
 * Shared by the app and the public site, so no browser-only imports.
 */
import { SLUG } from './settings.js';

export type Bi = { ar: string; en: string };
export const EMPTY_BI: Bi = { ar: '', en: '' };

// ---------------------------------------------------------------- files
/** Photos: a fresh uuid per upload, with a small copy beside it (…-sm.webp) for cards and phones. */
export const IMAGE_PATH = /^site\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|webp)$/;
export const DOC_PATH = /^site\/doc\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.pdf$/;
export const VIDEO_PATH = /^site\/vid\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.mp4$/;
export type MediaKind = 'image' | 'doc' | 'video';
export function mediaKind(path: string): MediaKind | null {
  if (IMAGE_PATH.test(path)) return 'image';
  if (DOC_PATH.test(path)) return 'doc';
  if (VIDEO_PATH.test(path)) return 'video';
  return null;
}
/** The small copy of a photo uploaded by the builder; older or other photos have none. */
export const smallImage = (path: string): string | null => (/\.webp$/.test(path) && IMAGE_PATH.test(path) ? path.replace(/\.webp$/, '-sm.webp') : null);

// ---------------------------------------------------------------- links
export const SYSTEM_PAGES = ['home', 'projects', 'news', 'about', 'contact', 'privacy', 'terms', 'favorites', 'owners', 'book'] as const;
export type SystemPage = (typeof SYSTEM_PAGES)[number];

export type LinkRef =
  | { type: 'system'; page: SystemPage }
  | { type: 'page'; id: string }
  | { type: 'project'; id: string }
  | { type: 'post'; id: string }
  | { type: 'url'; url: string }
  | { type: 'section'; id: string }
  | { type: 'whatsapp' }
  | { type: 'phone' }
  | { type: 'email' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const BLOCK_ID = /^[a-z0-9]{6,16}$/;
/** A section link may also name the first block of a kind on the page: its request form, its units. */
export const SECTION_ALIASES = ['lead', 'form', 'units', 'booking', 'plan'] as const;
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);

/** https, mailto and tel links only, at most 500 characters. */
export function cleanUrl(value: unknown): string {
  if (typeof value !== 'string') return '';
  const v = value.trim();
  if (v.length > 500) return '';
  if (/^https:\/\/[^\s"'<>]+$/.test(v)) return v;
  if (/^mailto:[^\s"'<>@]+@[^\s"'<>@]+$/.test(v)) return v;
  if (/^tel:\+?[0-9]{6,15}$/.test(v)) return v;
  return '';
}

export function cleanLink(value: unknown): LinkRef | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  switch (v.type) {
    case 'system': return (SYSTEM_PAGES as readonly unknown[]).includes(v.page) ? { type: 'system', page: v.page as SystemPage } : null;
    case 'page': case 'project': case 'post': return isUuid(v.id) ? { type: v.type, id: v.id } : null;
    case 'url': { const url = cleanUrl(v.url); return url ? { type: 'url', url } : null; }
    case 'section': return typeof v.id === 'string' && (BLOCK_ID.test(v.id) || (SECTION_ALIASES as readonly string[]).includes(v.id)) ? { type: 'section', id: v.id } : null;
    case 'whatsapp': case 'phone': case 'email': return { type: v.type };
    default: return null;
  }
}

export const BUTTON_STYLES = ['primary', 'secondary', 'light', 'whatsapp'] as const;
export type ButtonStyle = (typeof BUTTON_STYLES)[number];
export interface Button { label: Bi; link: LinkRef; style: ButtonStyle }

// ---------------------------------------------------------------- field descriptions
export type Field =
  | { k: 'bi'; max: number; rich?: boolean; label: Bi; hint?: Bi }
  | { k: 'text'; max: number; label: Bi; hint?: Bi; dir?: 'ltr' }
  | { k: 'num'; min: number; max: number; step?: number; label: Bi; hint?: Bi }
  | { k: 'bool'; label: Bi; hint?: Bi }
  | { k: 'enum'; values: readonly string[]; names: Record<string, Bi>; label: Bi; hint?: Bi }
  | { k: 'multi'; values: readonly string[]; names: Record<string, Bi>; label: Bi; hint?: Bi }
  | { k: 'media'; accept: MediaKind; label: Bi; hint?: Bi }
  | { k: 'medias'; accept: 'image'; max: number; label: Bi; hint?: Bi }
  | { k: 'link'; label: Bi; hint?: Bi }
  | { k: 'buttons'; max: number; label: Bi }
  | { k: 'project'; label: Bi; hint?: Bi }
  | { k: 'projects'; max: number; label: Bi; hint?: Bi }
  | { k: 'url'; label: Bi; hint?: Bi }
  | { k: 'date'; time?: boolean; label: Bi; hint?: Bi }
  | { k: 'icon'; label: Bi }
  | { k: 'strings'; max: number; each: number; label: Bi; hint?: Bi }
  | { k: 'items'; max: number; fields: Record<string, Field>; title: string; label: Bi };

const bi = (ar: string, en: string): Bi => ({ ar, en });
const F = {
  title: (max = 140): Field => ({ k: 'bi', max, label: bi('العنوان', 'Title') }),
  text: (max = 600): Field => ({ k: 'bi', max, label: bi('النص', 'Text') }),
  rich: (max = 8000, label = bi('النص', 'Text')): Field => ({ k: 'bi', max, rich: true, label, hint: bi('سطر فارغ يفصل الفقرات. ## عنوان، - نقطة، **عريض**، [نص](رابط)', 'A blank line separates paragraphs. ## heading, - bullet, **bold**, [text](link)') }),
  image: (label = bi('الصورة', 'Photo')): Field => ({ k: 'media', accept: 'image', label }),
  buttons: (max = 3): Field => ({ k: 'buttons', max, label: bi('الأزرار', 'Buttons') }),
};

// ---------------------------------------------------------------- icons for feature lists
export const ICONS = [
  'home', 'building', 'key', 'pin', 'car', 'tree', 'pool', 'gym', 'shield', 'wifi', 'school', 'mosque', 'hospital', 'shop',
  'sun', 'wind', 'elevator', 'camera', 'star', 'check', 'phone', 'clock', 'money', 'percent', 'ruler', 'bed', 'bath', 'family',
  'play', 'leaf', 'bolt', 'water', 'chart', 'hand', 'map', 'gift',
] as const;
export type IconName = (typeof ICONS)[number];
/** A section's icon in the builder: the feature icons plus a few drawn for sections only. */
export type BlockIcon = IconName | 'calendar' | 'mail' | 'download' | 'question' | 'news' | 'quote' | 'text' | 'list';

// ---------------------------------------------------------------- the blocks
export const LEAD_KINDS = ['interest', 'visit', 'callback', 'contact', 'brochure', 'reservation'] as const;
export type LeadKind = (typeof LEAD_KINDS)[number];
export const FORM_FIELDS = ['email', 'message', 'time', 'budget', 'unit_type', 'bedrooms', 'financing', 'project', 'city'] as const;
export type FormField = (typeof FORM_FIELDS)[number];

const KIND_NAMES: Record<LeadKind, Bi> = {
  interest: bi('تسجيل اهتمام', 'Register interest'), visit: bi('طلب زيارة', 'Visit request'), callback: bi('طلب اتصال', 'Call back'),
  contact: bi('تواصل عام', 'General contact'), brochure: bi('تنزيل ملف بعد التسجيل', 'Download after a form'), reservation: bi('طلب حجز وحدة', 'Reservation request'),
};
const FIELD_NAMES: Record<FormField, Bi> = {
  email: bi('البريد الإلكتروني', 'Email'), message: bi('الرسالة', 'Message'), time: bi('الوقت المناسب للتواصل', 'Best time to call'),
  budget: bi('الميزانية', 'Budget'), unit_type: bi('نوع الوحدة', 'Unit type'), bedrooms: bi('عدد الغرف', 'Bedrooms'),
  financing: bi('طريقة الشراء (كاش أو تمويل)', 'Cash or finance'), project: bi('المشروع', 'Project'), city: bi('المدينة', 'City'),
};
const names = <T extends string>(entries: Record<T, Bi>) => entries;
const BG_NAMES = names({ default: bi('بدون', 'None'), tint: bi('رمادي فاتح', 'Light grey'), brand: bi('لون الشركة', 'Company colour'), dark: bi('داكن', 'Dark') });
const SPACE_NAMES = names({ sm: bi('صغيرة', 'Small'), md: bi('متوسطة', 'Medium'), lg: bi('كبيرة', 'Large') });

export interface BlockSpec {
  /** 'project' blocks read a project's own facts and live only on project pages. */
  scope: 'any' | 'project';
  group: 'intro' | 'content' | 'inventory' | 'media' | 'convert' | 'trust' | 'project';
  name: Bi;
  about: Bi;
  icon: BlockIcon;
  fields: Record<string, Field>;
  /** A new block's starting values: enough to look finished in the preview. */
  starter: () => Record<string, unknown>;
}

const IMG_LAYOUTS = names({ grid: bi('شبكة', 'Grid'), carousel: bi('شريط متحرك', 'Carousel'), mosaic: bi('فسيفساء', 'Mosaic') });

export const BLOCKS = {
  hero: {
    scope: 'any', group: 'intro', icon: 'star', name: bi('واجهة رئيسية', 'Hero'), about: bi('صورة كبيرة بعنوان وأزرار في أعلى الصفحة', 'A large photo with a title and buttons at the top of a page'),
    fields: {
      badge: { k: 'bi', max: 60, label: bi('شارة صغيرة فوق العنوان', 'Small label above the title') },
      title: F.title(160), text: F.text(400), image: F.image(),
      video: { k: 'media', accept: 'video', label: bi('فيديو خلفية (اختياري، MP4)', 'Background video (optional, MP4)') },
      overlay: { k: 'num', min: 0, max: 90, step: 5, label: bi('تعتيم الصورة ٪', 'Photo shade %') },
      height: { k: 'enum', values: ['sm', 'md', 'lg', 'full'], names: { sm: bi('قصيرة', 'Short'), md: bi('متوسطة', 'Medium'), lg: bi('طويلة', 'Tall'), full: bi('ملء الشاشة', 'Full screen') }, label: bi('الارتفاع', 'Height') },
      align: { k: 'enum', values: ['start', 'center'], names: { start: bi('بداية السطر', 'Start'), center: bi('الوسط', 'Centre') }, label: bi('محاذاة النص', 'Text alignment') },
      buttons: F.buttons(3),
    },
    starter: () => ({ title: EMPTY_BI, text: EMPTY_BI, overlay: 45, height: 'lg', align: 'start', buttons: [
      { label: bi('تصفّح المشاريع', 'Browse projects'), link: { type: 'system', page: 'projects' }, style: 'primary' },
      { label: bi('سجّل اهتمامك', 'Register your interest'), link: { type: 'system', page: 'contact' }, style: 'light' }] }),
  },
  text: {
    scope: 'any', group: 'content', icon: 'text', name: bi('نص', 'Text'), about: bi('عنوان وفقرات ونقاط', 'A heading, paragraphs and bullets'),
    fields: {
      title: F.title(), body: F.rich(),
      align: { k: 'enum', values: ['start', 'center'], names: { start: bi('بداية السطر', 'Start'), center: bi('الوسط', 'Centre') }, label: bi('المحاذاة', 'Alignment') },
    },
    starter: () => ({ title: bi('عنوان القسم', 'Section title'), body: bi('اكتب هنا ما تريد أن يعرفه الزائر.', 'Write what you want visitors to know.'), align: 'start' }),
  },
  image_text: {
    scope: 'any', group: 'content', icon: 'camera', name: bi('صورة ونص', 'Photo and text'), about: bi('صورة بجانب نص وأزرار', 'A photo beside text and buttons'),
    fields: {
      title: F.title(), body: F.rich(4000), image: F.image(),
      side: { k: 'enum', values: ['start', 'end'], names: { start: bi('الصورة أولًا', 'Photo first'), end: bi('النص أولًا', 'Text first') }, label: bi('ترتيب الصورة', 'Photo position') },
      buttons: F.buttons(2),
    },
    starter: () => ({ title: bi('عن الشركة', 'About us'), body: bi('نطوّر مجتمعات سكنية متكاملة بجودة تدوم.', 'We build complete communities that last.'), side: 'start', buttons: [] }),
  },
  projects: {
    scope: 'any', group: 'inventory', icon: 'building', name: bi('المشاريع', 'Projects'), about: bi('بطاقات المشاريع بأسعارها وتوفرها الحي', 'Project cards with live prices and availability'),
    fields: {
      title: F.title(), text: F.text(300),
      source: { k: 'enum', values: ['all', 'available', 'selected'], names: { all: bi('كل المشاريع المنشورة', 'Every published project'), available: bi('التي فيها وحدات متاحة', 'Those with units available'), selected: bi('مشاريع أختارها', 'Projects I choose') }, label: bi('أي المشاريع', 'Which projects') },
      ids: { k: 'projects', max: 24, label: bi('المشاريع المختارة', 'Chosen projects') },
      limit: { k: 'num', min: 1, max: 24, label: bi('أقصى عدد', 'At most') },
      layout: { k: 'enum', values: ['grid', 'carousel'], names: { grid: bi('شبكة', 'Grid'), carousel: bi('شريط متحرك', 'Carousel') }, label: bi('الشكل', 'Layout') },
    },
    starter: () => ({ title: bi('مشاريعنا', 'Our projects'), text: EMPTY_BI, source: 'all', ids: [], limit: 9, layout: 'grid' }),
  },
  units: {
    scope: 'any', group: 'inventory', icon: 'key', name: bi('وحدات متاحة', 'Available units'), about: bi('وحدات متاحة من مشروع أو من كل المشاريع، تتحدث تلقائيًا', 'Available units from one project or all, updated by themselves'),
    fields: {
      title: F.title(), text: F.text(300),
      project: { k: 'project', label: bi('من مشروع (فارغ: كل المشاريع)', 'From a project (empty: all)') },
      types: { k: 'strings', max: 10, each: 60, label: bi('أنواع الوحدات (فارغ: الكل)', 'Unit types (empty: all)') },
      bedrooms: { k: 'strings', max: 8, each: 3, label: bi('عدد الغرف (فارغ: الكل)', 'Bedrooms (empty: all)') },
      sort: { k: 'enum', values: ['price_asc', 'price_desc', 'area_desc', 'newest'], names: { price_asc: bi('الأقل سعرًا أولًا', 'Lowest price first'), price_desc: bi('الأعلى سعرًا أولًا', 'Highest price first'), area_desc: bi('الأكبر مساحة أولًا', 'Largest first'), newest: bi('الأحدث أولًا', 'Newest first') }, label: bi('الترتيب', 'Order') },
      limit: { k: 'num', min: 1, max: 24, label: bi('أقصى عدد', 'At most') },
    },
    starter: () => ({ title: bi('وحدات متاحة الآن', 'Available now'), text: EMPTY_BI, project: '', types: [], bedrooms: [], sort: 'price_asc', limit: 6 }),
  },
  stats: {
    scope: 'any', group: 'trust', icon: 'chart', name: bi('أرقام', 'Numbers'), about: bi('أرقام كبيرة: تكتبها أو تُحسب من المخزون', 'Big numbers, typed or counted from inventory'),
    fields: {
      title: F.title(),
      items: { k: 'items', max: 6, title: 'label', label: bi('الأرقام', 'Numbers'), fields: {
        auto: { k: 'enum', values: ['', 'projects', 'units', 'available', 'sold', 'delivered'], names: { '': bi('أكتبه بنفسي', 'I type it'), projects: bi('عدد المشاريع', 'Projects'), units: bi('عدد الوحدات', 'Units'), available: bi('الوحدات المتاحة', 'Units available'), sold: bi('الوحدات المباعة', 'Units sold'), delivered: bi('المشاريع المسلّمة', 'Projects delivered') }, label: bi('من أين الرقم', 'Where the number comes from') },
        value: { k: 'text', max: 16, label: bi('الرقم', 'Number'), dir: 'ltr' },
        label: { k: 'bi', max: 60, label: bi('الوصف', 'Label') },
      } },
    },
    starter: () => ({ title: EMPTY_BI, items: [
      { auto: 'projects', value: '', label: bi('مشروع', 'Projects') },
      { auto: 'units', value: '', label: bi('وحدة', 'Homes') },
      { auto: 'available', value: '', label: bi('متاحة الآن', 'Available now') }] }),
  },
  features: {
    scope: 'any', group: 'content', icon: 'shield', name: bi('مميزات', 'Features'), about: bi('أيقونات بعناوين قصيرة', 'Icons with short titles'),
    fields: {
      title: F.title(), text: F.text(300),
      columns: { k: 'enum', values: ['2', '3', '4'], names: { 2: bi('عمودان', 'Two'), 3: bi('ثلاثة', 'Three'), 4: bi('أربعة', 'Four') }, label: bi('الأعمدة', 'Columns') },
      items: { k: 'items', max: 12, title: 'title', label: bi('المميزات', 'Features'), fields: {
        icon: { k: 'icon', label: bi('الأيقونة', 'Icon') }, title: { k: 'bi', max: 80, label: bi('العنوان', 'Title') }, text: { k: 'bi', max: 240, label: bi('الوصف', 'Text') },
      } },
    },
    starter: () => ({ title: bi('لماذا نحن', 'Why us'), text: EMPTY_BI, columns: '3', items: [
      { icon: 'shield', title: bi('ضمانات معتمدة', 'Approved guarantees'), text: EMPTY_BI },
      { icon: 'pin', title: bi('مواقع مختارة', 'Chosen locations'), text: EMPTY_BI },
      { icon: 'percent', title: bi('خطط دفع مرنة', 'Flexible payment plans'), text: EMPTY_BI }] }),
  },
  gallery: {
    scope: 'any', group: 'media', icon: 'camera', name: bi('معرض صور', 'Photo gallery'), about: bi('صور تُفتح بحجم الشاشة', 'Photos that open full screen'),
    fields: { title: F.title(), images: { k: 'medias', accept: 'image', max: 40, label: bi('الصور', 'Photos') }, layout: { k: 'enum', values: ['grid', 'carousel', 'mosaic'], names: IMG_LAYOUTS, label: bi('الشكل', 'Layout') } },
    starter: () => ({ title: bi('معرض الصور', 'Gallery'), images: [], layout: 'mosaic' }),
  },
  video: {
    scope: 'any', group: 'media', icon: 'play', name: bi('فيديو', 'Video'), about: bi('رابط يوتيوب أو فيميو، أو ملف MP4', 'A YouTube or Vimeo link, or an MP4 file'),
    fields: {
      title: F.title(), url: { k: 'url', label: bi('رابط يوتيوب أو فيميو', 'YouTube or Vimeo link') },
      file: { k: 'media', accept: 'video', label: bi('أو ملف فيديو MP4', 'Or an MP4 file') }, poster: F.image(bi('صورة الغلاف', 'Cover photo')),
      caption: { k: 'bi', max: 200, label: bi('سطر تحت الفيديو', 'Caption') },
    },
    starter: () => ({ title: EMPTY_BI, url: '', caption: EMPTY_BI }),
  },
  tour: {
    scope: 'any', group: 'media', icon: 'map', name: bi('جولة افتراضية', 'Virtual tour'), about: bi('جولة 360 من ماتربورت أو كولا أو غيرها', 'A 360 tour from Matterport, Kuula or another provider'),
    fields: {
      title: F.title(), url: { k: 'url', label: bi('رابط الجولة (https)', 'Tour link (https)') },
      height: { k: 'enum', values: ['md', 'lg'], names: { md: bi('متوسط', 'Medium'), lg: bi('كبير', 'Large') }, label: bi('الارتفاع', 'Height') },
      caption: { k: 'bi', max: 200, label: bi('سطر تحت الجولة', 'Caption') },
    },
    starter: () => ({ title: bi('جولة افتراضية', 'Virtual tour'), url: '', height: 'lg', caption: EMPTY_BI }),
  },
  cta: {
    scope: 'any', group: 'convert', icon: 'bolt', name: bi('دعوة لاتخاذ خطوة', 'Call to action'), about: bi('شريط ملوّن بعنوان وأزرار', 'A coloured band with a title and buttons'),
    fields: {
      title: F.title(), text: F.text(300), image: F.image(bi('صورة خلفية (اختياري)', 'Background photo (optional)')),
      tone: { k: 'enum', values: ['brand', 'dark', 'light'], names: { brand: bi('لون الشركة', 'Company colour'), dark: bi('داكن', 'Dark'), light: bi('فاتح', 'Light') }, label: bi('اللون', 'Colour') },
      buttons: F.buttons(3),
    },
    starter: () => ({ title: bi('جاهز للخطوة التالية؟', 'Ready for the next step?'), text: bi('فريقنا يرد عليك اليوم.', 'Our team will answer you today.'), tone: 'brand', buttons: [
      { label: bi('سجّل اهتمامك', 'Register your interest'), link: { type: 'system', page: 'contact' }, style: 'light' },
      { label: bi('واتساب', 'WhatsApp'), link: { type: 'whatsapp' }, style: 'whatsapp' }] }),
  },
  form: {
    scope: 'any', group: 'convert', icon: 'mail', name: bi('نموذج طلب', 'Request form'), about: bi('نموذج يصل مباشرة إلى المبيعات', 'A form that lands straight in Sales'),
    fields: {
      title: F.title(), text: F.text(300),
      kind: { k: 'enum', values: LEAD_KINDS, names: KIND_NAMES, label: bi('نوع الطلب', 'Request type') },
      fields: { k: 'multi', values: FORM_FIELDS, names: FIELD_NAMES, label: bi('حقول إضافية (الاسم والجوال دائمًا)', 'Extra fields (name and mobile always)') },
      project: { k: 'project', label: bi('عن مشروع (اختياري)', 'About a project (optional)') },
      document: { k: 'media', accept: 'doc', label: bi('الملف الذي يُنزَّل بعد الإرسال (PDF)', 'File to download after sending (PDF)') },
      button: { k: 'bi', max: 40, label: bi('نص الزر', 'Button text') },
      success: { k: 'bi', max: 300, label: bi('رسالة الشكر', 'Thank-you message') },
    },
    starter: () => ({ title: bi('سجّل اهتمامك', 'Register your interest'), text: bi('اترك رقمك ويتواصل معك مستشارنا.', 'Leave your number and an adviser will call you.'), kind: 'interest', fields: ['email', 'time'], project: '', button: EMPTY_BI, success: EMPTY_BI }),
  },
  booking: {
    scope: 'any', group: 'convert', icon: 'calendar', name: bi('حجز موعد زيارة', 'Book a visit'), about: bi('يختار الزائر يومًا ووقتًا من مواعيدكم المتاحة', 'Visitors pick a day and time from your open slots'),
    fields: { title: F.title(), text: F.text(300), project: { k: 'project', label: bi('زيارة مشروع (اختياري)', 'Visit a project (optional)') } },
    starter: () => ({ title: bi('احجز موعد زيارة', 'Book a visit'), text: bi('اختر اليوم والوقت المناسبين لك.', 'Pick the day and time that suit you.'), project: '' }),
  },
  faq: {
    scope: 'any', group: 'content', icon: 'question', name: bi('أسئلة شائعة', 'Questions'), about: bi('أسئلة وأجوبة تظهر في نتائج البحث', 'Questions and answers search engines can show'),
    fields: { title: F.title(), items: { k: 'items', max: 30, title: 'q', label: bi('الأسئلة', 'Questions'), fields: { q: { k: 'bi', max: 200, label: bi('السؤال', 'Question') }, a: F.rich(2000, bi('الجواب', 'Answer')) } } },
    starter: () => ({ title: bi('أسئلة شائعة', 'Questions'), items: [{ q: bi('هل يوجد تمويل؟', 'Is financing available?'), a: bi('نعم، مع البنوك المعتمدة.', 'Yes, with approved banks.') }] }),
  },
  testimonials: {
    scope: 'any', group: 'trust', icon: 'quote', name: bi('آراء العملاء', 'Testimonials'), about: bi('كلمات عملائكم بأسمائهم', 'Your customers in their own words'),
    fields: { title: F.title(), items: { k: 'items', max: 12, title: 'name', label: bi('الآراء', 'Quotes'), fields: {
      quote: { k: 'bi', max: 500, label: bi('الرأي', 'Quote') }, name: { k: 'bi', max: 80, label: bi('الاسم', 'Name') }, role: { k: 'bi', max: 80, label: bi('الصفة', 'Role') },
      photo: F.image(), rating: { k: 'num', min: 0, max: 5, label: bi('التقييم (0 بدون نجوم)', 'Rating (0 for none)') },
    } } },
    starter: () => ({ title: bi('ماذا يقول عملاؤنا', 'What our customers say'), items: [] }),
  },
  logos: {
    scope: 'any', group: 'trust', icon: 'hand', name: bi('شعارات الشركاء', 'Partner logos'), about: bi('البنوك والشركاء والجهات المعتمدة', 'Banks, partners and approvals'),
    fields: { title: F.title(), grayscale: { k: 'bool', label: bi('بالرمادي حتى يمر عليها المؤشر', 'Grey until hovered') }, items: { k: 'items', max: 24, title: 'name', label: bi('الشعارات', 'Logos'), fields: {
      image: F.image(bi('الشعار', 'Logo')), name: { k: 'bi', max: 80, label: bi('الاسم', 'Name') }, url: { k: 'url', label: bi('رابط (اختياري)', 'Link (optional)') },
    } } },
    starter: () => ({ title: bi('شركاؤنا', 'Our partners'), grayscale: true, items: [] }),
  },
  team: {
    scope: 'any', group: 'trust', icon: 'family', name: bi('فريق العمل', 'Team'), about: bi('صور وأسماء ومسميات', 'Photos, names and roles'),
    fields: { title: F.title(), items: { k: 'items', max: 24, title: 'name', label: bi('الأشخاص', 'People'), fields: { photo: F.image(), name: { k: 'bi', max: 80, label: bi('الاسم', 'Name') }, role: { k: 'bi', max: 80, label: bi('المسمى', 'Role') } } } },
    starter: () => ({ title: bi('فريقنا', 'Our team'), items: [] }),
  },
  news: {
    scope: 'any', group: 'content', icon: 'news', name: bi('آخر الأخبار', 'Latest news'), about: bi('أحدث المقالات المنشورة', 'The newest published articles'),
    fields: { title: F.title(), limit: { k: 'num', min: 1, max: 12, label: bi('أقصى عدد', 'At most') } },
    starter: () => ({ title: bi('آخر الأخبار', 'Latest news'), limit: 3 }),
  },
  contact: {
    scope: 'any', group: 'convert', icon: 'phone', name: bi('معلومات التواصل', 'Contact details'), about: bi('الهاتف والبريد والعنوان وساعات العمل، مع نموذج', 'Phone, email, address and hours, with a form'),
    fields: { title: F.title(), text: F.text(400), form: { k: 'bool', label: bi('مع نموذج تواصل', 'With a contact form') }, map: { k: 'bool', label: bi('مع زر الاتجاهات إلى العنوان', 'With directions to the address') } },
    starter: () => ({ title: bi('تواصل معنا', 'Contact us'), text: EMPTY_BI, form: true, map: true }),
  },
  map: {
    scope: 'any', group: 'media', icon: 'pin', name: bi('خريطة', 'Map'), about: bi('موقع على الخريطة مع زر الاتجاهات', 'A place on the map with a directions button'),
    fields: {
      title: F.title(), label: { k: 'bi', max: 120, label: bi('اسم المكان', 'Place name') },
      lat: { k: 'num', min: -90, max: 90, step: 0.000001, label: bi('خط العرض', 'Latitude') }, lng: { k: 'num', min: -180, max: 180, step: 0.000001, label: bi('خط الطول', 'Longitude') },
      zoom: { k: 'num', min: 3, max: 18, label: bi('التقريب', 'Zoom') },
    },
    starter: () => ({ title: bi('موقعنا', 'Find us'), label: EMPTY_BI, lat: 24.7136, lng: 46.6753, zoom: 14 }),
  },
  timeline: {
    scope: 'any', group: 'content', icon: 'list', name: bi('مراحل زمنية', 'Timeline'), about: bi('محطات بتواريخها وصورها', 'Milestones with dates and photos'),
    fields: { title: F.title(), items: { k: 'items', max: 40, title: 'title', label: bi('المحطات', 'Milestones'), fields: {
      date: { k: 'date', label: bi('التاريخ', 'Date') }, title: { k: 'bi', max: 120, label: bi('العنوان', 'Title') }, text: { k: 'bi', max: 600, label: bi('الوصف', 'Text') }, image: F.image(),
    } } },
    starter: () => ({ title: bi('مسيرتنا', 'Our journey'), items: [] }),
  },
  calculator: {
    scope: 'any', group: 'convert', icon: 'money', name: bi('حاسبة التمويل', 'Mortgage calculator'), about: bi('يحسب الزائر القسط الشهري التقريبي', 'Visitors estimate a monthly payment'),
    fields: {
      title: F.title(), text: F.text(300),
      price: { k: 'num', min: 0, max: 100000000, step: 1000, label: bi('السعر المبدئي', 'Starting price') },
      down: { k: 'num', min: 0, max: 90, label: bi('الدفعة الأولى المبدئية ٪', 'Starting down payment %') },
      rate: { k: 'num', min: 0, max: 20, step: 0.05, label: bi('نسبة الربح السنوية المبدئية ٪', 'Starting annual rate %') },
      years: { k: 'num', min: 1, max: 30, label: bi('المدة المبدئية بالسنوات', 'Starting term in years') },
    },
    starter: () => ({ title: bi('احسب قسطك الشهري', 'Estimate your monthly payment'), text: bi('أرقام تقريبية؛ البنك يحدد القسط النهائي.', 'An estimate; the bank sets the final payment.'), price: 1000000, down: 10, rate: 5, years: 25 }),
  },
  countdown: {
    scope: 'any', group: 'convert', icon: 'clock', name: bi('عد تنازلي', 'Countdown'), about: bi('عد تنازلي لإطلاق أو عرض', 'A countdown to a launch or an offer'),
    fields: { title: F.title(), text: F.text(300), date: { k: 'date', time: true, label: bi('حتى', 'Until') }, buttons: F.buttons(2) },
    starter: () => ({ title: bi('الإطلاق قريبًا', 'Launching soon'), text: EMPTY_BI, date: '', buttons: [] }),
  },
  downloads: {
    scope: 'any', group: 'media', icon: 'download', name: bi('ملفات للتنزيل', 'Downloads'), about: bi('ملفات PDF، يمكن طلب التسجيل قبل التنزيل', 'PDF files, optionally behind a short form'),
    fields: { title: F.title(), items: { k: 'items', max: 20, title: 'label', label: bi('الملفات', 'Files'), fields: {
      file: { k: 'media', accept: 'doc', label: bi('الملف (PDF)', 'File (PDF)') }, label: { k: 'bi', max: 120, label: bi('اسم الملف', 'File name') },
      gated: { k: 'bool', label: bi('يسجّل الزائر قبل التنزيل', 'Visitor registers before downloading') },
    } } },
    starter: () => ({ title: bi('ملفات للتنزيل', 'Downloads'), items: [] }),
  },
  spacer: {
    scope: 'any', group: 'content', icon: 'ruler', name: bi('مسافة', 'Spacer'), about: bi('مسافة أو خط فاصل', 'Space or a line between sections'),
    fields: { size: { k: 'enum', values: ['sm', 'md', 'lg'], names: SPACE_NAMES, label: bi('الحجم', 'Size') }, line: { k: 'bool', label: bi('خط فاصل', 'A line') } },
    starter: () => ({ size: 'md', line: true }),
  },

  // -------------------------------------------------------------- a project's own blocks
  p_hero: {
    scope: 'project', group: 'project', icon: 'building', name: bi('واجهة المشروع', 'Project hero'), about: bi('اسم المشروع وموقعه وحالته على صورته', 'The project name, place and status over its photo'),
    fields: {
      style: { k: 'enum', values: ['cover', 'split', 'plain'], names: { cover: bi('على الصورة', 'Over the photo'), split: bi('صورة بجانب النص', 'Photo beside the text'), plain: bi('بدون صورة', 'No photo') }, label: bi('الشكل', 'Style') },
      buttons: F.buttons(3),
    },
    starter: () => ({ style: 'cover', buttons: [
      { label: bi('احجز زيارة', 'Book a visit'), link: { type: 'section', id: 'lead' }, style: 'primary' },
      { label: bi('واتساب', 'WhatsApp'), link: { type: 'whatsapp' }, style: 'whatsapp' }] }),
  },
  p_facts: {
    scope: 'project', group: 'project', icon: 'chart', name: bi('أرقام المشروع', 'Project facts'), about: bi('المتاح والأسعار والمساحات والتسليم، من المخزون', 'Availability, prices, areas and handover, from inventory'),
    fields: {}, starter: () => ({}),
  },
  p_about: {
    scope: 'project', group: 'project', icon: 'text', name: bi('عن المشروع', 'About the project'), about: bi('الوصف والمميزات والخدمات والضمانات', 'Description, features, services and guarantees'),
    fields: { extra: F.rich(6000, bi('نص إضافي', 'Extra text')) }, starter: () => ({ extra: EMPTY_BI }),
  },
  p_gallery: {
    scope: 'project', group: 'project', icon: 'camera', name: bi('صور المشروع', 'Project photos'), about: bi('صور صفحة المشروع', 'The project page photos'),
    fields: { layout: { k: 'enum', values: ['grid', 'carousel', 'mosaic'], names: IMG_LAYOUTS, label: bi('الشكل', 'Layout') } }, starter: () => ({ layout: 'mosaic' }),
  },
  p_units: {
    scope: 'project', group: 'project', icon: 'key', name: bi('وحدات المشروع', 'Project units'), about: bi('كل الوحدات بحالتها الحية، مع فلاتر', 'Every unit with its live status, with filters'),
    fields: {
      view: { k: 'enum', values: ['list', 'cards', 'table', 'stack'], names: { list: bi('قائمة', 'List'), cards: bi('بطاقات', 'Cards'), table: bi('جدول', 'Table'), stack: bi('مخطط الأدوار', 'Floor grid') }, label: bi('العرض الأول', 'First view') },
    },
    starter: () => ({ view: 'list' }),
  },
  p_masterplan: {
    scope: 'project', group: 'project', icon: 'map', name: bi('المخطط التفاعلي', 'Interactive plan'), about: bi('صورة المخطط وعليها نقاط الوحدات بألوان توفرها', 'The site plan with unit points coloured by availability'),
    fields: {
      title: F.title(), image: F.image(bi('صورة المخطط', 'Plan image')),
      hotspots: { k: 'items', max: 400, title: 'unit', label: bi('النقاط', 'Points'), fields: {
        x: { k: 'num', min: 0, max: 100, step: 0.1, label: bi('أفقي ٪', 'Across %') }, y: { k: 'num', min: 0, max: 100, step: 0.1, label: bi('رأسي ٪', 'Down %') },
        unit: { k: 'text', max: 60, label: bi('رمز الوحدة', 'Unit code') }, label: { k: 'bi', max: 60, label: bi('اسم النقطة (اختياري)', 'Label (optional)') },
      } },
    },
    starter: () => ({ title: bi('المخطط التفاعلي', 'Interactive plan'), hotspots: [] }),
  },
  p_payment: {
    scope: 'project', group: 'project', icon: 'percent', name: bi('خطة الدفع والحاسبة', 'Payment plan and calculator'), about: bi('مراحل الدفع وجدول تقريبي لأي سعر', 'Payment stages and an estimate for any price'),
    fields: { calculator: { k: 'bool', label: bi('مع حاسبة الدفعات', 'With the payment calculator') }, text: F.rich(2000, bi('ملاحظة', 'Note')) },
    starter: () => ({ calculator: true, text: EMPTY_BI }),
  },
  p_documents: {
    scope: 'project', group: 'project', icon: 'download', name: bi('البروشور والمخططات', 'Brochure and plans'), about: bi('ملفات المشروع ومخطط كل نموذج يظهر في صفحات وحداته', 'Project files; a model\'s plan shows on its units\' pages'),
    fields: { items: { k: 'items', max: 40, title: 'label', label: bi('الملفات', 'Files'), fields: {
      file: { k: 'media', accept: 'doc', label: bi('ملف PDF', 'PDF file') }, image: F.image(bi('أو صورة المخطط', 'Or a plan image')),
      label: { k: 'bi', max: 120, label: bi('الاسم', 'Name') },
      kind: { k: 'enum', values: ['brochure', 'plan', 'other'], names: { brochure: bi('بروشور', 'Brochure'), plan: bi('مخطط', 'Floor plan'), other: bi('ملف آخر', 'Other') }, label: bi('النوع', 'Type') },
      model: { k: 'text', max: 40, label: bi('للنموذج (يظهر في وحداته)', 'For model (shows on its units)') },
      gated: { k: 'bool', label: bi('يسجّل الزائر قبل التنزيل', 'Visitor registers before downloading') },
    } } },
    starter: () => ({ items: [] }),
  },
  p_progress: {
    scope: 'project', group: 'project', icon: 'clock', name: bi('تقدّم البناء', 'Construction progress'), about: bi('نسبة الإنجاز وتحديثات بالصور', 'Percent complete and photo updates'),
    fields: { items: { k: 'items', max: 60, title: 'title', label: bi('التحديثات', 'Updates'), fields: {
      date: { k: 'date', label: bi('التاريخ', 'Date') }, title: { k: 'bi', max: 120, label: bi('العنوان', 'Title') }, text: { k: 'bi', max: 800, label: bi('الوصف', 'Text') },
      images: { k: 'medias', accept: 'image', max: 8, label: bi('الصور', 'Photos') },
    } } },
    starter: () => ({ items: [] }),
  },
  p_location: {
    scope: 'project', group: 'project', icon: 'pin', name: bi('موقع المشروع', 'Project location'), about: bi('الخريطة وما حول المشروع', 'The map and what is nearby'),
    fields: { map: { k: 'bool', label: bi('مع الخريطة', 'With the map') } },
    starter: () => ({ map: true }),
  },
  p_licenses: {
    scope: 'project', group: 'project', icon: 'shield', name: bi('التراخيص', 'Licences'), about: bi('أرقام ترخيص البيع على الخارطة والإعلان', 'Off-plan sale and advertising licence numbers'),
    fields: {}, starter: () => ({}),
  },
  p_form: {
    scope: 'project', group: 'project', icon: 'mail', name: bi('طلبات المشروع', 'Project requests'), about: bi('تسجيل اهتمام وحجز زيارة وطلب اتصال', 'Register interest, book a visit, ask for a call'),
    fields: { title: F.title(), booking: { k: 'bool', label: bi('مع حجز موعد الزيارة', 'With visit booking') } },
    starter: () => ({ title: EMPTY_BI, booking: true }),
  },
} satisfies Record<string, BlockSpec>;

export type BlockType = keyof typeof BLOCKS;
export const BLOCK_TYPES = Object.keys(BLOCKS) as BlockType[];
export const BLOCK_BGS = ['default', 'tint', 'brand', 'dark'] as const;
export const BLOCK_SPACES = ['sm', 'md', 'lg'] as const;
export { BG_NAMES, SPACE_NAMES, KIND_NAMES, FIELD_NAMES };

export interface Block {
  id: string;
  type: BlockType;
  hidden?: boolean;
  bg?: (typeof BLOCK_BGS)[number];
  space?: (typeof BLOCK_SPACES)[number];
  props: Record<string, unknown>;
}

export const MAX_BLOCKS = 60;

function cleanBi(value: unknown, max: number): Bi {
  const v = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const one = (x: unknown) => (typeof x === 'string' ? x.slice(0, max) : '');
  return { ar: one(v.ar), en: one(v.en) };
}

const clampNum = (v: unknown, min: number, max: number): number | undefined => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : undefined;
};

/** A date as YYYY-MM-DD (or with a time, as an ISO instant), else ''. */
function cleanDate(v: unknown, time: boolean): string {
  if (typeof v !== 'string') return '';
  if (time) return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : '';
  return /^\d{4}-\d{2}(-\d{2})?$/.test(v) ? v : '';
}

function cleanButtons(v: unknown, max: number): Button[] {
  if (!Array.isArray(v)) return [];
  const out: Button[] = [];
  for (const raw of v.slice(0, max)) {
    if (!raw || typeof raw !== 'object') continue;
    const b = raw as Record<string, unknown>;
    const link = cleanLink(b.link);
    if (!link) continue;
    out.push({ label: cleanBi(b.label, 60), link, style: (BUTTON_STYLES as readonly unknown[]).includes(b.style) ? b.style as ButtonStyle : 'primary' });
  }
  return out;
}

export function cleanField(field: Field, v: unknown): unknown {
  switch (field.k) {
    case 'bi': return cleanBi(v, field.max);
    case 'text': return typeof v === 'string' ? v.slice(0, field.max) : '';
    case 'num': return clampNum(v, field.min, field.max);
    case 'bool': return v === true;
    case 'enum': return field.values.includes(String(v ?? '')) ? String(v ?? '') : field.values[0];
    case 'multi': return Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && field.values.includes(x)))] : [];
    case 'media': return typeof v === 'string' && mediaKind(v) === field.accept ? v : '';
    case 'medias': return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && mediaKind(x) === 'image').slice(0, field.max) : [];
    case 'link': return cleanLink(v);
    case 'buttons': return cleanButtons(v, field.max);
    case 'project': return isUuid(v) ? v : '';
    case 'projects': return Array.isArray(v) ? [...new Set(v.filter(isUuid))].slice(0, field.max) : [];
    case 'url': return cleanUrl(v).startsWith('https://') ? cleanUrl(v) : '';
    case 'date': return cleanDate(v, !!field.time);
    case 'icon': return (ICONS as readonly unknown[]).includes(v) ? v : 'check';
    case 'strings': return Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && x.trim() !== '').map((x) => x.trim().slice(0, field.each)))].slice(0, field.max) : [];
    case 'items': return Array.isArray(v) ? v.slice(0, field.max).filter((x) => x && typeof x === 'object').map((x) => cleanProps(field.fields, x as Record<string, unknown>)) : [];
  }
}

export function cleanProps(fields: Record<string, Field>, raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(fields)) {
    const value = cleanField(field, raw[key]);
    if (value !== undefined) out[key] = value;
  }
  return out;
}

/** One stored block as the renderer may use it, or null when it is not a block. */
export function cleanBlock(raw: unknown, scope: 'page' | 'project' = 'page'): Block | null {
  if (!raw || typeof raw !== 'object') return null;
  const b = raw as Record<string, unknown>;
  if (typeof b.type !== 'string' || !(b.type in BLOCKS) || typeof b.id !== 'string' || !BLOCK_ID.test(b.id)) return null;
  const spec: BlockSpec = BLOCKS[b.type as BlockType];
  if (spec.scope === 'project' && scope !== 'project') return null;
  const props = b.props && typeof b.props === 'object' ? (b.props as Record<string, unknown>) : {};
  return {
    id: b.id, type: b.type as BlockType,
    ...(b.hidden === true ? { hidden: true } : {}),
    ...((BLOCK_BGS as readonly unknown[]).includes(b.bg) && b.bg !== 'default' ? { bg: b.bg as Block['bg'] } : {}),
    ...((BLOCK_SPACES as readonly unknown[]).includes(b.space) && b.space !== 'md' ? { space: b.space as Block['space'] } : {}),
    props: cleanProps(spec.fields, props),
  };
}

export function cleanBlocks(raw: unknown, scope: 'page' | 'project' = 'page'): Block[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: Block[] = [];
  for (const item of raw.slice(0, MAX_BLOCKS)) {
    const block = cleanBlock(item, scope);
    if (block && !seen.has(block.id)) { seen.add(block.id); out.push(block); }
  }
  return out;
}

/** A fresh block id: short, lower-case, unique enough within a page. */
export function newBlockId(random: () => number = Math.random): string {
  let id = '';
  while (id.length < 10) id += Math.floor(random() * 36).toString(36);
  return id;
}

export function newBlock(type: BlockType, random?: () => number): Block {
  return { id: newBlockId(random), type, props: cleanProps(BLOCKS[type].fields, BLOCKS[type].starter()) };
}

/** What a project page shows until its blocks are arranged by hand. */
export const DEFAULT_PROJECT_BLOCKS: BlockType[] = ['p_hero', 'p_facts', 'p_gallery', 'p_about', 'p_units', 'p_payment', 'p_documents', 'p_progress', 'p_location', 'p_licenses', 'p_form'];

export function defaultProjectBlocks(): Block[] {
  return DEFAULT_PROJECT_BLOCKS.map((type, i) => ({ ...newBlock(type, seeded(i + 1)), id: `${type.replace('_', '')}${i}`.padEnd(6, '0').slice(0, 16) }));
}

/** A tiny repeatable random source, so starter pages have the same ids on every run. */
export function seeded(seed: number): () => number {
  let s = seed % 2147483647 || 1;
  return () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
}

// ---------------------------------------------------------------- pages
export const PAGE_KINDS = ['home', 'about', 'contact', 'privacy', 'terms', 'custom', 'landing', 'post'] as const;
export type PageKind = (typeof PAGE_KINDS)[number];
/** Pages every site has, at a fixed address; the others take an address of their own. */
export const FIXED_PAGES: readonly PageKind[] = ['home', 'about', 'contact', 'privacy', 'terms'];
/** Addresses a page of its own may not take. */
export const RESERVED_SLUGS = ['projects', 'news', 'about', 'contact', 'privacy', 'terms', 'favorites', 'owners', 'book', 'lp', 'go', 'api', 'site', 'assets', 'brand', 'search', 'sitemap', 'robots'];

export function pageSlugValid(slug: string): boolean {
  return slug.length >= 2 && slug.length <= 80 && SLUG.test(slug) && !RESERVED_SLUGS.includes(slug);
}

export interface PageSettings {
  /** Landing pages: no menu, so the form is the only way on. */
  hide_nav?: boolean;
  /** Posts: the date shown, a cover and a summary for the news list. */
  date?: string;
  cover?: string;
  summary?: Bi;
  /** Landing pages: the project they sell, and the campaign name requests carry. */
  project?: string;
  campaign?: string;
}

export function cleanPageSettings(raw: unknown): PageSettings {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out: PageSettings = {};
  if (v.hide_nav === true) out.hide_nav = true;
  const date = cleanDate(v.date, false);
  if (date) out.date = date;
  if (typeof v.cover === 'string' && IMAGE_PATH.test(v.cover)) out.cover = v.cover;
  const summary = cleanBi(v.summary, 300);
  if (summary.ar || summary.en) out.summary = summary;
  if (isUuid(v.project)) out.project = v.project;
  if (typeof v.campaign === 'string' && /^[a-z0-9][a-z0-9_-]{0,59}$/i.test(v.campaign)) out.campaign = v.campaign;
  return out;
}

/** The blocks a new page of each kind starts with. */
export function starterBlocks(kind: PageKind): Block[] {
  const r = seeded(PAGE_KINDS.indexOf(kind) + 7);
  const make = (type: BlockType, patch: Record<string, unknown> = {}) => {
    const b = newBlock(type, r);
    return { ...b, props: cleanProps(BLOCKS[type].fields, { ...BLOCKS[type].starter(), ...patch }) };
  };
  switch (kind) {
    case 'home': return [make('hero'), make('stats'), make('projects'), make('units'), make('image_text'), make('features'), make('cta')];
    case 'about': return [make('hero', { height: 'sm', buttons: [], title: bi('من نحن', 'About us') }), make('image_text', { title: EMPTY_BI }), make('stats'), make('timeline'), make('projects', { limit: 3 })];
    case 'contact': return [make('contact', { title: bi('تواصل معنا', 'Contact us') }), make('booking')];
    case 'privacy': return [make('text', { title: bi('سياسة الخصوصية', 'Privacy policy'), body: EMPTY_BI })];
    case 'terms': return [make('text', { title: bi('الشروط والأحكام', 'Terms and conditions'), body: EMPTY_BI })];
    case 'landing': return [make('hero', { height: 'md', buttons: [{ label: bi('سجّل الآن', 'Register now'), link: { type: 'section', id: 'form' }, style: 'primary' }] }), make('features'), make('units'), make('form'), make('faq')];
    case 'post': return [make('text', { title: EMPTY_BI, body: EMPTY_BI })];
    case 'custom': return [make('hero', { height: 'sm', buttons: [] }), make('text')];
  }
}

// ---------------------------------------------------------------- design
export const TEMPLATES = ['modern', 'classic', 'bold', 'elegant', 'minimal'] as const;
export type Template = (typeof TEMPLATES)[number];
export const TEMPLATE_NAMES: Record<Template, Bi & { about: Bi }> = {
  modern: { ar: 'عصري', en: 'Modern', about: bi('بطاقات ناعمة وظلال خفيفة', 'Soft cards and light shadows') },
  classic: { ar: 'كلاسيكي', en: 'Classic', about: bi('خطوط واضحة وحدود رفيعة', 'Clear lines and thin borders') },
  bold: { ar: 'جريء', en: 'Bold', about: bi('عناوين كبيرة وألوان قوية', 'Big headings and strong colour') },
  elegant: { ar: 'فاخر', en: 'Elegant', about: bi('خط عناوين كلاسيكي وخلفية داكنة', 'Classic heading type on dark') },
  minimal: { ar: 'بسيط', en: 'Minimal', about: bi('مساحات بيضاء وتفاصيل قليلة', 'White space and few details') },
};

/** Fonts: Tajawal and Amiri ship with the app; the others load from Google Fonts. */
export const FONTS = {
  tajawal: { family: 'Tajawal', google: null, name: 'Tajawal' },
  amiri: { family: 'Amiri', google: null, name: 'Amiri' },
  ibm_plex_arabic: { family: 'IBM Plex Sans Arabic', google: 'IBM+Plex+Sans+Arabic:wght@400;500;700', name: 'IBM Plex Sans Arabic' },
  cairo: { family: 'Cairo', google: 'Cairo:wght@400;600;800', name: 'Cairo' },
  almarai: { family: 'Almarai', google: 'Almarai:wght@400;700;800', name: 'Almarai' },
  noto_kufi: { family: 'Noto Kufi Arabic', google: 'Noto+Kufi+Arabic:wght@400;600;800', name: 'Noto Kufi Arabic' },
  readex: { family: 'Readex Pro', google: 'Readex+Pro:wght@400;500;700', name: 'Readex Pro' },
  el_messiri: { family: 'El Messiri', google: 'El+Messiri:wght@400;600;700', name: 'El Messiri' },
  noto_naskh: { family: 'Noto Naskh Arabic', google: 'Noto+Naskh+Arabic:wght@400;600;700', name: 'Noto Naskh Arabic' },
  changa: { family: 'Changa', google: 'Changa:wght@400;600;800', name: 'Changa' },
} as const;
export type FontKey = keyof typeof FONTS;
export const FONT_KEYS = Object.keys(FONTS) as FontKey[];

export interface Theme {
  template: Template;
  /** '' takes the company colour from its profile. */
  primary: string;
  accent: string;
  surface: 'light' | 'warm' | 'cool' | 'dark';
  font: FontKey;
  /** '' uses the body font for headings too. */
  heading_font: FontKey | '';
  radius: 'sharp' | 'soft' | 'round';
  header: 'solid' | 'overlay' | 'centered';
  footer: 'dark' | 'light' | 'brand';
  buttons: 'solid' | 'outline' | 'pill';
}
export const SURFACES = ['light', 'warm', 'cool', 'dark'] as const;
export const RADII = ['sharp', 'soft', 'round'] as const;
export const HEADERS = ['solid', 'overlay', 'centered'] as const;
export const FOOTERS = ['dark', 'light', 'brand'] as const;
export const BUTTON_SHAPES = ['solid', 'outline', 'pill'] as const;

/** Each template's own look; a company changes any part of it. */
export const TEMPLATE_THEMES: Record<Template, Omit<Theme, 'template' | 'primary'>> = {
  modern: { accent: '', surface: 'light', font: 'tajawal', heading_font: '', radius: 'round', header: 'solid', footer: 'dark', buttons: 'solid' },
  classic: { accent: '', surface: 'light', font: 'ibm_plex_arabic', heading_font: '', radius: 'soft', header: 'centered', footer: 'light', buttons: 'outline' },
  bold: { accent: '#f59e0b', surface: 'light', font: 'cairo', heading_font: '', radius: 'sharp', header: 'overlay', footer: 'brand', buttons: 'solid' },
  elegant: { accent: '#c8a96a', surface: 'dark', font: 'tajawal', heading_font: 'amiri', radius: 'sharp', header: 'overlay', footer: 'dark', buttons: 'outline' },
  minimal: { accent: '', surface: 'light', font: 'readex', heading_font: '', radius: 'soft', header: 'solid', footer: 'light', buttons: 'pill' },
};

const HEX = /^#[0-9a-f]{6}$/i;
const oneOf = <T extends string>(values: readonly T[], v: unknown, fallback: T): T => ((values as readonly unknown[]).includes(v) ? (v as T) : fallback);

export function cleanTheme(raw: unknown): Theme {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const template = oneOf(TEMPLATES, v.template, 'modern');
  const base = TEMPLATE_THEMES[template];
  return {
    template,
    primary: typeof v.primary === 'string' && HEX.test(v.primary) ? v.primary.toLowerCase() : '',
    accent: typeof v.accent === 'string' && (v.accent === '' || HEX.test(v.accent)) ? v.accent.toLowerCase() : base.accent,
    surface: oneOf(SURFACES, v.surface, base.surface),
    font: oneOf(FONT_KEYS, v.font, base.font),
    heading_font: oneOf(['', ...FONT_KEYS] as const, v.heading_font, base.heading_font),
    radius: oneOf(RADII, v.radius, base.radius),
    header: oneOf(HEADERS, v.header, base.header),
    footer: oneOf(FOOTERS, v.footer, base.footer),
    buttons: oneOf(BUTTON_SHAPES, v.buttons, base.buttons),
  };
}

/** A template with its own look, keeping the company's chosen colour. */
export function applyTemplate(theme: Theme, template: Template): Theme {
  return { ...TEMPLATE_THEMES[template], template, primary: theme.primary };
}

// ---------------------------------------------------------------- menus
export interface MenuItem { id: string; label: Bi; link: LinkRef; children?: MenuItem[] }
export interface FooterColumn { id: string; title: Bi; items: MenuItem[] }
export interface Menus {
  /** Empty: the menu is made from the site's pages. */
  header: MenuItem[];
  footer: FooterColumn[];
  cta: Button | null;
  /** A bar of call, WhatsApp and request buttons at the bottom of phone screens. */
  phone_bar: boolean;
  /** A thin line above the menu, for an offer or news. */
  announcement: { text: Bi; link: LinkRef | null } | null;
}

function cleanMenuItems(raw: unknown, max: number, depth: number): MenuItem[] {
  if (!Array.isArray(raw)) return [];
  const out: MenuItem[] = [];
  for (const item of raw.slice(0, max)) {
    if (!item || typeof item !== 'object') continue;
    const m = item as Record<string, unknown>;
    const link = cleanLink(m.link);
    if (!link || typeof m.id !== 'string' || !BLOCK_ID.test(m.id)) continue;
    const children = depth > 0 ? cleanMenuItems(m.children, 10, depth - 1) : [];
    out.push({ id: m.id, label: cleanBi(m.label, 40), link, ...(children.length ? { children } : {}) });
  }
  return out;
}

export function cleanMenus(raw: unknown): Menus {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const footer: FooterColumn[] = Array.isArray(v.footer) ? v.footer.slice(0, 4).filter((c) => c && typeof c === 'object').flatMap((c) => {
    const col = c as Record<string, unknown>;
    return typeof col.id === 'string' && BLOCK_ID.test(col.id) ? [{ id: col.id, title: cleanBi(col.title, 40), items: cleanMenuItems(col.items, 10, 0) }] : [];
  }) : [];
  const [cta] = cleanButtons(v.cta ? [v.cta] : [], 1);
  const a = v.announcement && typeof v.announcement === 'object' ? v.announcement as Record<string, unknown> : null;
  const text = a ? cleanBi(a.text, 160) : EMPTY_BI;
  return {
    header: cleanMenuItems(v.header, 8, 1),
    footer,
    cta: cta ?? null,
    phone_bar: v.phone_bar !== false,
    announcement: a && (text.ar || text.en) ? { text, link: cleanLink(a.link) } : null,
  };
}

// ---------------------------------------------------------------- the site-wide draft
export type PriceDisplayChoice = 'unit' | 'range' | 'hidden';

export interface SiteDraft {
  theme: Theme;
  menus: Menus;
  /** Footer words and the search description of the whole site. */
  tagline: Bi;
  footer_text: Bi;
  hours: Bi;
  seo_description: Bi;
  share_image: string;
  social: Partial<Record<'instagram' | 'x' | 'tiktok' | 'snapchat' | 'youtube' | 'linkedin' | 'facebook', string>>;
  whatsapp: string;
  english: boolean;
  default_lang: 'ar' | 'en';
  price_display: PriceDisplayChoice;
  show_sold_units: boolean;
  show_registration: boolean;
  credit_line: boolean;
  /** What every unit page offers. */
  unit_page: { calculator: boolean; reserve: boolean; similar: boolean; share: boolean };
  /** A notice before the tracking tags load; the site's own visit counts need none. */
  consent: { enabled: boolean; text: Bi };
}

export const SOCIAL_KEYS = ['instagram', 'x', 'tiktok', 'snapchat', 'youtube', 'linkedin', 'facebook'] as const;
/** The networks' own names, written the same in both languages. */
export const SOCIAL_NAMES: Record<(typeof SOCIAL_KEYS)[number], string> = {
  instagram: 'Instagram', x: 'X', tiktok: 'TikTok', snapchat: 'Snapchat', youtube: 'YouTube', linkedin: 'LinkedIn', facebook: 'Facebook',
};

export function cleanSiteDraft(raw: unknown): SiteDraft {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const social: SiteDraft['social'] = {};
  const s = (v.social && typeof v.social === 'object' ? v.social : {}) as Record<string, unknown>;
  for (const key of SOCIAL_KEYS) {
    const url = cleanUrl(s[key]);
    if (url.startsWith('https://')) social[key] = url;
  }
  const up = (v.unit_page && typeof v.unit_page === 'object' ? v.unit_page : {}) as Record<string, unknown>;
  const consent = (v.consent && typeof v.consent === 'object' ? v.consent : {}) as Record<string, unknown>;
  return {
    theme: cleanTheme(v.theme),
    menus: cleanMenus(v.menus),
    tagline: cleanBi(v.tagline, 160),
    footer_text: cleanBi(v.footer_text, 400),
    hours: cleanBi(v.hours, 200),
    seo_description: cleanBi(v.seo_description, 300),
    share_image: typeof v.share_image === 'string' && IMAGE_PATH.test(v.share_image) ? v.share_image : '',
    social,
    whatsapp: typeof v.whatsapp === 'string' && /^[0-9]{8,15}$/.test(v.whatsapp) ? v.whatsapp : '',
    english: v.english !== false,
    default_lang: v.default_lang === 'en' ? 'en' : 'ar',
    price_display: oneOf(['unit', 'range', 'hidden'] as const, v.price_display, 'unit'),
    show_sold_units: v.show_sold_units !== false,
    show_registration: v.show_registration !== false,
    credit_line: v.credit_line === true,
    unit_page: { calculator: up.calculator !== false, reserve: up.reserve !== false, similar: up.similar !== false, share: up.share !== false },
    consent: { enabled: consent.enabled === true, text: cleanBi(consent.text, 400) },
  };
}
