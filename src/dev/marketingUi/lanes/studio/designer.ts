/** Studio → Designer: five designs with drawn pictures. Profiles and the rest stay marketingPreview.tsx's. */
import type { DesignRow, DesignerApi } from '@/lib/studioDesigner/client';
import { day, P1, P2, P3, picture, uuid, type Ratio } from '../../base';

const RATIO: Record<string, Ratio> = { '4x5': '4:5', '9x16': '9:16', '16x19': '16:19' };
const SIZE: Record<string, [number, number]> = { '4x5': [1080, 1350], '9x16': [1080, 1920], '16x19': [1280, 1520] };
const pictures = new Map<string, string>();
const drawn = (n: number, format: '4x5' | '9x16' | '16x19', words: string) => {
  const path = `sample/design-${n}-${format}`;
  pictures.set(path, picture(n, RATIO[format], words));
  return { format, path, width: SIZE[format]![0], height: SIZE[format]![1], picture_file_id: uuid(2000 + n), verdict: 'pass' as const, issues: [], repairs: [] };
};
const design = (n: number, project: string, step: DesignRow['step'], headline: string, formats: DesignRow['formats'], purpose: DesignRow['purpose']): DesignRow => ({
  id: uuid(1100 + n), card_id: uuid(80), project_id: project, profile_id: uuid(100), profile_version: 1, purpose, formats, step,
  words: { headline, sub: '', benefits: ['ثلاث غرف نوم', 'حديقة خاصة'], caption: `${headline}. اطلب التفاصيل اليوم.` }, renders: step === 'brief' || step === 'drawing' ? [] : formats.map((f) => drawn(n, f, headline)),
  attention: null, content_id: null, approved_at: step === 'approved' ? day(-2) : null, created_at: day(-4), updated_at: day(-n % 5),
});
const designs: DesignRow[] = [
  design(1, P1, 'review', 'بيتك يبدأ هنا', ['4x5', '9x16'], 'paid'), design(2, P2, 'approved', 'موقع هادئ وقريب', ['9x16'], 'organic'),
  design(3, P3, 'approved', 'إطلالة لا تتكرر', ['4x5'], 'organic'), design(4, P1, 'drawing', 'آخر الوحدات', ['4x5', '9x16'], 'paid'), design(5, P2, 'review', 'خطوات إلى الحديقة', ['16x19'], 'organic'),
];
/** The designer with pictures: everything else it does stays marketingPreview.tsx's. */
export const withPictures = (api: DesignerApi): DesignerApi => ({
  ...api,
  designs: async () => structuredClone(designs),
  design: async (id) => structuredClone(designs.find((d) => d.id === id) ?? null),
  urls: async (paths) => Object.fromEntries(paths.flatMap((p) => (pictures.has(p) ? [[p, pictures.get(p)!]] : []))),
});
