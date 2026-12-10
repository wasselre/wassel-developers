import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/stores/appStore', () => ({ useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: 'en' }) }));
vi.mock('@/lib/access/useAccess', () => ({ useHas: () => true }));
vi.mock('@/lib/supabase', () => ({ supabase: null }));
// The standard picker draws in the browser; here it is its label.
vi.mock('@/components/ui/standard/SearchPicker', () => ({ SearchPicker: ({ label }: { label: string }) => <div data-part="picker">{label}</div> }));
vi.stubGlobal('window', { ...globalThis, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });

import WhatsAppLineAlertsPanel from './WhatsAppLineAlertsPanel';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import type { LineAlertSettings, LineAlertsApi } from '@/lib/whatsappLine/client';

const people = [{ id: 'a', name_ar: 'أ', name_en: 'Person A' }, { id: 'b', name_ar: 'ب', name_en: 'Person B' }, { id: 'c', name_ar: 'ج', name_en: 'Person C' }];
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const text = (r: ReactTestRenderer) => JSON.stringify(r.toJSON());
const nodeText = (node: import('react-test-renderer').ReactTestInstance): string => node.children.map((child) => typeof child === 'string' ? child : nodeText(child)).join('');
const button = (r: ReactTestRenderer, label: string) => r.root.find((n) => n.type === 'button' && (n.props['aria-label'] === label || nodeText(n).trim() === label));

describe('line alerts card', () => {
  it('shows the chosen people as chips, adds and removes one, and saves the list and the wait with the version', async () => {
    const data: LineAlertSettings = { recipient_user_ids: ['a'], grace_minutes: 3, version: 4, people };
    const api: LineAlertsApi = { load: vi.fn(async () => data), save: vi.fn(async (ids: string[], grace: number) => ({ ...data, recipient_user_ids: ids, grace_minutes: grace, version: 5 })) };
    let r!: ReactTestRenderer;
    await act(async () => { r = create(<WhatsAppLineAlertsPanel api={api} />); await settle(); });
    expect(text(r)).toContain('Person A');
    // Only people not chosen yet are offered.
    expect(r.root.findByType(SearchPicker).props.options.map((o: { value: string }) => o.value)).toEqual(['b', 'c']);
    act(() => { r.root.findByType(SearchPicker).props.onChange('c'); });
    act(() => { button(r, 'Remove Person A').props.onClick(); });
    await act(async () => { button(r, 'Save').props.onClick(); await settle(); });
    expect(api.save).toHaveBeenCalledWith(['c'], 3, 4);
  });

  it('says who is told when nobody is chosen, and refuses a wait outside 0 to 60', async () => {
    const data: LineAlertSettings = { recipient_user_ids: [], grace_minutes: 3, version: 1, people };
    const api: LineAlertsApi = { load: vi.fn(async () => data), save: vi.fn() };
    let r!: ReactTestRenderer;
    await act(async () => { r = create(<WhatsAppLineAlertsPanel api={api} />); await settle(); });
    expect(text(r)).toContain('the Sales supervisor is told');
    const wait = r.root.find((n) => n.type === 'input' && n.props.inputMode === 'numeric');
    act(() => { wait.props.onChange({ target: { value: '90' } }); });
    expect(text(r)).toContain('Enter whole minutes from 0 to 60.');
    expect(button(r, 'Save').props.disabled).toBe(true);
  });
});
