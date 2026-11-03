/**
 * A made-up developer's website for the renderer's tests and the dev preview
 * (website-preview.html): no company's facts, no real addresses or numbers.
 */
import { BLOCKS, BLOCK_TYPES, cleanProps, defaultProjectBlocks, type Block, type BlockType } from '../lib/site/blocks';
import type { PageDetail, ProjectCard, ProjectDetail, SiteData, Unit, UnitCard } from '../../api/_lib/site/types';

const IMG = (n: number) => `site/00000000-0000-4000-8000-${String(n).padStart(12, '0')}.png`;
export const FIXTURE_IMAGES = [IMG(1), IMG(2), IMG(3), IMG(4), IMG(5), IMG(6)];
const bi = (ar: string, en: string) => ({ ar, en });

const unit = (n: number, state: Unit['state'], extra: Partial<Unit> = {}): Unit => ({
  id: `00000000-0000-4000-8000-0000000010${String(n).padStart(2, '0')}`, ref: `u-10${String(n).padStart(2, '0')}`, code: `U-10${String(n).padStart(2, '0')}`,
  number: String(n), model: n % 2 ? 'A' : 'B', building: n <= 6 ? '1' : '2', type: { value: 'شقة', ar: 'شقة', en: 'Apartment' },
  floor: n % 3 === 0 ? { value: 'ground', ar: 'أرضي', en: 'Ground' } : n % 3 === 1 ? { value: 'first', ar: 'الأول', en: 'First' } : { value: 'second', ar: 'الثاني', en: 'Second' },
  floor_no: n % 3 === 0 ? 1 : n % 3 === 1 ? 2 : 3, bedrooms: 2 + (n % 3), bathrooms: 2, area: 110 + n * 7, state,
  price: state === 'available' ? 900_000 + n * 45_000 : undefined, components: [{ value: 'مطبخ', ar: 'مطبخ', en: 'Kitchen' }], ...extra,
});

export const FIXTURE_UNITS: Unit[] = [
  unit(1, 'available'), unit(2, 'available'), unit(3, 'on_hold'), unit(4, 'reserved'), unit(5, 'sold'), unit(6, 'available'),
  unit(7, 'available', { type: { value: 'فيلا', ar: 'فيلا', en: 'Villa' }, bedrooms: 5, area: 320 }), unit(8, 'sold'), unit(9, 'available'),
];

const card = (id: string, slug: string, name: [string, string], over: Partial<ProjectCard> = {}): ProjectCard => ({
  id, slug, sort: 100, published: true, name: bi(...name), summary: bi('مجتمع سكني متكامل قريب من الخدمات، بتصاميم عصرية ومساحات خضراء.', 'A complete community close to everyday services, with modern design and green space.'),
  cover: IMG(1), place: { city: bi('الرياض', 'Riyadh'), district: bi('النرجس', 'Al Narjis') }, status: { value: 'under_construction', ar: 'تحت الإنشاء', en: 'Under construction' },
  unit_types: [{ value: 'شقة', ar: 'شقة', en: 'Apartment' }, { value: 'فيلا', ar: 'فيلا', en: 'Villa' }],
  counts: { total: 9, available: 5, reserved: 2, sold: 2 }, price: { min: 945_000, max: 1_305_000 }, area: { min: 117, max: 320 }, bedrooms: { min: 2, max: 5 },
  price_display: 'unit', handover: '2027-09-01', progress: 45, ...over,
});

export const FIXTURE_PROJECT_ID = '00000000-0000-4000-8000-000000000900';
export const FIXTURE_PROJECTS: ProjectCard[] = [
  card(FIXTURE_PROJECT_ID, 'sample-52', ['مشروع النموذج 52', 'Sample 52']),
  card('00000000-0000-4000-8000-000000000901', 'garden-court', ['حدائق الواحة', 'Garden Court'], { cover: IMG(2), place: { city: bi('جدة', 'Jeddah') }, counts: { total: 20, available: 0, reserved: 0, sold: 20 }, price: undefined, progress: 100 }),
  card('00000000-0000-4000-8000-000000000902', 'north-towers', ['أبراج الشمال', 'North Towers'], { cover: IMG(3), counts: { total: 40, available: 12, reserved: 4, sold: 24 } }),
];

/** One block of each general type, filled with starter content. */
export function fixtureBlocks(types: BlockType[] = BLOCK_TYPES.filter((t) => !t.startsWith('p_'))): Block[] {
  return types.map((type, i) => {
    const props = cleanProps(BLOCKS[type].fields, BLOCKS[type].starter());
    const extra: Record<string, unknown> = {
      hero: { image: IMG(1), title: bi('بيتك القادم يبدأ هنا', 'Your next home starts here'), text: bi('مشاريع سكنية متكاملة في أفضل الأحياء.', 'Complete communities in the best districts.') },
      image_text: { image: IMG(2) }, gallery: { images: FIXTURE_IMAGES }, video: { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
      tour: { url: 'https://my.matterport.com/show/?m=SAMPLE00000' }, testimonials: { items: [{ quote: bi('تجربة شراء سهلة وفريق متعاون.', 'An easy purchase and a helpful team.'), name: bi('عميل', 'A customer'), role: bi('مالك', 'Owner'), rating: 5 }] },
      logos: { items: [{ image: IMG(4), name: bi('بنك', 'A bank') }] }, team: { items: [{ name: bi('مدير المبيعات', 'Sales manager'), role: bi('المبيعات', 'Sales') }] },
      timeline: { items: [{ date: '2024-01', title: bi('التأسيس', 'Founded'), text: bi('بدأنا أول مشروع.', 'Our first project began.') }] },
      countdown: { date: '2030-01-01T00:00:00Z' }, downloads: { items: [{ file: 'site/doc/00000000-0000-4000-8000-000000000050.pdf', label: bi('ملف الشركة', 'Company profile'), gated: true }] },
      form: { fields: ['email', 'budget', 'financing'] },
    };
    return { id: `fx${type.replace(/_/g, '')}${i}`.slice(0, 16).padEnd(6, '0'), type, props: cleanProps(BLOCKS[type].fields, { ...props, ...(extra[type] ?? {}) }) };
  });
}

export const FIXTURE_PROJECT: ProjectDetail = {
  ...FIXTURE_PROJECTS[0]!, gallery: FIXTURE_IMAGES, location: { lat: 24.85, lng: 46.65 },
  features: [{ text: 'نظام دخول ذكي', group: 'الأمن' }, { text: 'Smart entry' }], services: [{ text: 'حارس أمن على مدار الساعة' }],
  guarantees: [{ text: 'ضمان الهيكل 10 سنوات', detail: '10' }], landmarks: [{ text: 'مسجد', detail: '2 دقيقة' }, { text: 'Park', detail: '5 min' }],
  payment: { summary: 'خطة 30/70', down_payment: 30, on_handover: 70, plans: [{ name: 'خطة 30/40/30', down: 30, during: 40, on_handover: 30 }] },
  licenses: { offplan: '1234567', ad: '7200000000' }, units: FIXTURE_UNITS,
  blocks: [...defaultProjectBlocks().map((b) => b.type === 'p_progress' ? { ...b, props: { items: [{ date: '2026-10', title: bi('اكتمال الهيكل', 'Structure complete'), text: bi('اكتمل الهيكل الخرساني.', 'The concrete frame is complete.'), images: [IMG(5)] }] } }
    : b.type === 'p_documents' ? { ...b, props: { items: [{ file: 'site/doc/00000000-0000-4000-8000-000000000051.pdf', label: bi('البروشور', 'Brochure'), kind: 'brochure', gated: false }, { image: IMG(6), label: bi('مخطط النموذج A', 'Model A plan'), kind: 'plan', model: 'A', gated: false }] } }
      : b), { id: 'pmasterplan01', type: 'p_masterplan', props: { title: bi('المخطط', 'Site plan'), image: IMG(4), hotspots: [{ x: 20, y: 30, unit: 'U-1001' }, { x: 60, y: 50, unit: 'U-1005' }] } }],
};

export const FIXTURE_UNIT_CARDS: UnitCard[] = FIXTURE_UNITS.filter((u) => u.state === 'available').slice(0, 3)
  .map((u) => ({ ...u, project: { slug: 'sample-52', name: bi('مشروع النموذج 52', 'Sample 52'), cover: IMG(1), place: { city: bi('الرياض', 'Riyadh') } } }));

export function fixtureSite(over: Partial<SiteData> = {}): SiteData {
  return {
    published: true, release: 7, domains: ['example-developer.test', 'www.example-developer.test'], primary_domain: 'example-developer.test',
    tags: { gtm: 'GTM-ABC1234', meta_pixel: '1234567890123' },
    draft: {
      theme: { template: 'modern' }, tagline: bi('بيوت تُبنى لتدوم', 'Homes built to last'), whatsapp: '966500000000', english: true, default_lang: 'ar',
      social: { instagram: 'https://instagram.com/example' }, menus: { header: [], footer: [], cta: null, phone_bar: true, announcement: { text: bi('عرض الإطلاق متاح الآن', 'Launch offer now on'), link: { type: 'system', page: 'projects' } } },
      unit_page: { calculator: true, reserve: true, similar: true, share: true }, consent: { enabled: false, text: bi('', '') },
    } as unknown as SiteData['draft'],
    features: { booking: { enabled: true, slot_minutes: 60, place: bi('مكتب المبيعات', 'Sales office') }, reservations: 'request', owners: true, analytics: true },
    company: {
      name_ar: 'شركة النموذج للتطوير', name_en: 'Sample Developments', legal_name_ar: 'شركة النموذج للتطوير العقاري', legal_name_en: 'Sample Real Estate Development Co.',
      logo_path: null, primary_color: '#1d4ed8', phone: '0500000000', email: 'info@example-developer.test', address_ar: 'طريق الملك فهد، الرياض', address_en: 'King Fahd Road, Riyadh', registration: '1010000000',
    },
    projects: FIXTURE_PROJECTS,
    pages: [{ id: '00000000-0000-4000-8000-000000000a01', kind: 'home', slug: 'home', title: bi('الرئيسية', 'Home') },
      { id: '00000000-0000-4000-8000-000000000a02', kind: 'custom', slug: 'investors', title: bi('المستثمرون', 'Investors') },
      { id: '00000000-0000-4000-8000-000000000a03', kind: 'landing', slug: 'offer', title: bi('عرض', 'Offer'), settings: { hide_nav: true } }],
    posts: [{ id: '00000000-0000-4000-8000-000000000b01', kind: 'post', slug: 'launch', title: bi('إطلاق مشروع جديد', 'A new launch'), settings: { date: '2026-10-20', cover: IMG(2), summary: bi('أطلقنا مشروعنا الجديد.', 'We launched our new project.') } }],
    stats: { projects: 3, units: 69, available: 17, sold: 46, delivered: 1 },
    updated_at: '2026-11-02T10:00:00Z',
    ...over,
  };
}

export function fixtureHome(): PageDetail {
  const blocks = fixtureBlocks();
  const units = blocks.find((b) => b.type === 'units');
  return { id: '00000000-0000-4000-8000-000000000a01', kind: 'home', slug: 'home', title: bi('الرئيسية', 'Home'), blocks, units: units ? { [units.id]: FIXTURE_UNIT_CARDS } : {} };
}
