import { describe, expect, it, vi } from 'vitest';
import type { BusinessFileRow } from '@/types';

vi.mock('@/stores/appStore', () => ({ useAppStore: () => undefined }));

import { categoryRepeatsType, materialTags } from './MaterialTile';

const file = (document_type: string, primary_category: string | null) => ({ document_type, primary_category, reach: 'staff', status: 'active', valid_until: null } as unknown as BusinessFileRow);
const tags = (document_type: string, primary_category: string | null, hideType = true) =>
  materialTags(file(document_type, primary_category), [], hideType, true, ((key: string) => key) as never).map((tag) => tag.key);

describe('the tags of a marketing file', () => {
  it('leave out a content category that says the type again', () => {
    for (const same of ['raw_photo', 'brochure', 'design']) expect(tags(same, same), same).toEqual(['reach']);
    // Stored under two names: «تصوير خام» and «صورة خام», «ملف عام» and «ملف عام».
    for (const [type, category] of [['raw_footage', 'raw_photo'], ['raw_footage', 'raw_video'], ['other', 'general_file'], ['floor_plan', 'unit_plan']] as const) {
      expect(categoryRepeatsType(category, type), `${type} ${category}`).toBe(true);
    }
    expect(tags('brochure', 'brochure', false)).toEqual(['reach', 'type']);
  });

  it('keep a category that adds something, and none is made up', () => {
    for (const [type, category] of [['raw_photo', 'hero_image'], ['gallery_image', 'raw_photo'], ['video', 'ready_video'], ['design', 'ai_content']] as const) {
      expect(tags(type, category), `${type} ${category}`).toEqual(['reach', 'category']);
    }
    expect(tags('design', null)).toEqual(['reach']);
  });
});
