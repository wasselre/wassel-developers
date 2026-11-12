import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { AdReview } from '@/lib/marketingCompliance/client';

const api = vi.hoisted(() => ({ listAdReviews: vi.fn(), decideAdReview: vi.fn() }));
vi.mock('@/lib/marketingCompliance/client', () => ({
  listAdReviews: api.listAdReviews,
  decideAdReview: api.decideAdReview,
  complianceErrorText: () => 'error',
}));
vi.mock('@/stores/appStore', () => ({ useAppStore: <T,>(select: (state: { language: string }) => T) => select({ language: 'ar' }) }));
vi.mock('@/components/ui/ConfirmModal', () => ({
  default: (props: { open: boolean; title: string; onConfirm: () => void }) => props.open
    ? <div data-confirm={props.title}><button type="button" data-confirm-button onClick={props.onConfirm}>confirm</button></div>
    : null,
}));
import AdReviewQueuePage, { reviewPreview, reviewSubjectHref } from './AdReviewQueuePage';

const nodeText = (value: unknown): string => typeof value === 'string' ? value : Array.isArray(value) ? value.map(nodeText).join('') : '';
const review: AdReview = {
  id: 'r-1', subject_kind: 'campaign', subject_ref: 'c-1', platform: 'google_ads', status: 'pending', created_at: '2026-11-12T00:00:00Z',
  amount: 6000, subjectName: 'Synthetic campaign', captionText: 'نص', regaLicence: '1234567', kind: 'campaign', settings: { first_campaign_review: true, review_threshold_sar: 5000, banned_phrases: [] },
};

async function open() {
  api.listAdReviews.mockResolvedValue([review]);
  api.decideAdReview.mockResolvedValue(undefined);
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(<MemoryRouter><AdReviewQueuePage /></MemoryRouter>); });
  const button = (label: string) => renderer.root.findAllByType('button').find(node => nodeText(node.props.children).includes(label));
  return { renderer, button, json: () => JSON.stringify(renderer.toJSON()) };
}

describe('ad review queue', () => {
  it('links to the reviewed subject and shows a carried preview only from a public HTTPS address', () => {
    expect(reviewSubjectHref(review)).toBe('/m/campaigns/c-1');
    expect(reviewSubjectHref({ ...review, subject_kind: 'post', subject_ref: 'p-9', contentId: 'p-9' })).toBe('/m/content/p-9');
    expect(reviewPreview({ ...review, thumbnail_url: 'https://cdn.example.com/a.jpg' } as AdReview).image).toBe('https://cdn.example.com/a.jpg');
    expect(reviewPreview({ ...review, thumbnail_url: 'http://10.0.0.1/a.jpg' } as AdReview).image).toBeNull();
    expect(reviewPreview(review)).toEqual({ image: null, text: null });
  });

  it('names the platform, isolates only the amount, and counts the open list', async () => {
    const f = await open();
    expect(f.json()).toContain('إعلانات جوجل');
    expect(f.json()).not.toContain('google_ads');
    expect(f.json()).toContain('{"type":"span","props":{},"children":[{"type":"bdi","props":{},"children":["6,000"]}," ريال"]}');
    expect(nodeText(f.button('بانتظار المراجعة')!.props.children)).toContain('بانتظار المراجعة');
    expect(f.button('بانتظار المراجعة')!.findByType('bdi').props.children).toEqual(['(', 1, ')']);
    await act(async () => { f.renderer.unmount(); });
  });

  it('asks for a reason only after Reject is pressed, then confirms before deciding', async () => {
    const f = await open();
    expect(f.json()).not.toContain('اكتب سبب الرفض ليصل إلى صاحب الإعلان.');
    await act(async () => { f.button('رفض الإعلان مع السبب')!.props.onClick(); });
    expect(f.json()).toContain('اكتب سبب الرفض ليصل إلى صاحب الإعلان.');
    expect(f.renderer.root.findAll(node => node.props['data-confirm'] !== undefined)).toHaveLength(0);
    await act(async () => { f.renderer.root.findByType('textarea').props.onChange({ target: { value: 'الترخيص غير ظاهر' } }); });
    await act(async () => { f.button('رفض الإعلان مع السبب')!.props.onClick(); });
    expect(api.decideAdReview).not.toHaveBeenCalled();
    expect(f.renderer.root.find(node => node.props['data-confirm'] !== undefined).props['data-confirm']).toBe('رفض هذا الإعلان؟');
    await act(async () => { f.renderer.root.find(node => node.props['data-confirm-button']).props.onClick(); });
    expect(api.decideAdReview).toHaveBeenCalledWith('r-1', false, 'الترخيص غير ظاهر', expect.anything());
    await act(async () => { f.renderer.unmount(); });
  });

  it('confirms approval before recording it', async () => {
    const f = await open();
    await act(async () => { f.button('اعتماد الإعلان')!.props.onClick(); });
    expect(api.decideAdReview).not.toHaveBeenCalledWith('r-1', true, expect.anything());
    expect(f.renderer.root.find(node => node.props['data-confirm'] !== undefined).props['data-confirm']).toBe('اعتماد هذا الإعلان؟');
    await act(async () => { f.renderer.root.find(node => node.props['data-confirm-button']).props.onClick(); });
    expect(api.decideAdReview).toHaveBeenLastCalledWith('r-1', true, '', 6000);
    await act(async () => { f.renderer.unmount(); });
  });
});
