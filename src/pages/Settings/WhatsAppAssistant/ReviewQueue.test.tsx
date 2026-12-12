import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { ReviewQueue, reviewGroup, whenWords } from './ReviewQueue';
import { TestNumbers } from './parts';
import { previewCompany } from './RulesTry';
import { EMPTY_COMPANY_PROFILE } from '@/lib/companyProfile/format';

vi.mock('@/stores/appStore', () => ({
  useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: 'ar' }),
}));

const t = (_en: string, ar: string) => ar;
const now = new Date('2026-12-12T09:00:00+03:00');

describe('whenWords', () => {
  it('says minutes and hours for today, «أمس» for yesterday, then the full date', () => {
    expect(whenWords('2026-12-12T08:58:00+03:00', true, now)).toBe('قبل دقيقتين');
    expect(whenWords('2026-12-12T07:00:00+03:00', true, now)).toBe('قبل ساعتين');
    expect(whenWords('2026-12-12T04:00:00+03:00', false, now)).toBe('5 hours ago');
    expect(whenWords('2026-12-11T06:00:00+03:00', true, now)).toMatch(/^أمس \d{1,2}:00/);
    expect(whenWords('2026-12-01T06:00:00+03:00', true, now)).toContain('·');
    expect(whenWords(undefined, true, now)).toBe('');
  });
});

describe('reviewGroup', () => {
  it('puts each kind under one chip', () => {
    expect(reviewGroup('question')).toBe('questions');
    expect(reviewGroup('visit_request')).toBe('visits');
    expect(reviewGroup('handoff')).toBe('people');
    expect(reviewGroup('callback_request')).toBe('people');
    expect(reviewGroup('lead_status')).toBe('updates');
  });
});

describe('ReviewQueue', () => {
  const noop = async () => undefined;
  const html = renderToStaticMarkup(<MemoryRouter><ReviewQueue t={t} ar onReview={noop} onControl={noop} feed={{
    review: [{ id: 'r1', kind: 'question', client_id: 'c1', status: 'open', payload: { question: 'هل يشمل السعر المطبخ؟' }, created_at: new Date().toISOString() }],
    conversations: [{ session: 's', chat_wid: 'w', client_id: 'c1', status: 'active', turns: 4 }],
    deliveries: [{ id: 'd1', client_id: 'c2', status: 'uncertain' }],
    jobs: [],
  }} /></MemoryRouter>);
  it('shows a chip per kind with its count, and the waiting count without the chats', () => {
    expect(html).toContain('الكل · 3');
    expect(html).toContain('أسئلة · 1');
    expect(html).toContain('ردود تحتاج تحقق · 1');
    expect(html).toContain('2 بانتظار');
  });
  it('lists the urgent check first and the customer’s words', () => {
    expect(html.indexOf('قد لا يكون الرد وصل')).toBeLessThan(html.indexOf('سؤال للفريق'));
    expect(html).toContain('هل يشمل السعر المطبخ؟');
    expect(html).toContain('/model/clients/c1');
  });
});

describe('TestNumbers', () => {
  it('shows each number as a chip with its remove button, and no free-text box', () => {
    const html = renderToStaticMarkup(<TestNumbers t={t} phones={['+966500000001', '+962700000000']} disabled={false} onChange={() => undefined} />);
    expect(html).toContain('050 000 0001');
    expect(html).toContain('إزالة +962700000000');
    expect(html).not.toContain('<textarea');
    expect(html).toContain('type="tel"');
  });
  it('says when there is no number yet', () => {
    expect(renderToStaticMarkup(<TestNumbers t={t} phones={[]} disabled={false} onChange={() => undefined} />)).toContain('لا يوجد رقم تجربة بعد');
  });
});

describe('previewCompany', () => {
  it('replaces the company name with a neutral mark', () => {
    const company = previewCompany({ ...EMPTY_COMPANY_PROFILE, display_name_ar: 'شركة حقيقية', display_name_en: 'Real Co', legal_name_en: 'Real Co Ltd' });
    expect(company.display_name_ar).toBe('[اسم الشركة]');
    expect(company.display_name_en).toBe('[company name]');
    expect(company.legal_name_en).toBe('');
  });
});
