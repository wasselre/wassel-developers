import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { MultiPicker } from './MultiPicker';
import { MissingFields } from './MissingFields';

vi.mock('@/stores/appStore', () => ({
  useAppStore: (selector: (state: { language: string }) => unknown) => selector({ language: 'en' }),
}));

describe('MultiPicker', () => {
  it('shows the chosen values in one box with its label, and a way to clear them', () => {
    const html = renderToStaticMarkup(<MultiPicker label="Office duties" value={['rent', 'market']} onChange={() => undefined}
      options={[{ value: 'rent', label: 'Collects rent' }, { value: 'leases', label: 'Signs leases' }, { value: 'market', label: 'Markets the units' }]} />);
    expect(html).toContain('Office duties');
    expect(html).toContain('standard-multi-picker__chip');
    expect(html).toContain('Collects rent');
    expect(html).toContain('Markets the units');
    expect(html).not.toContain('Signs leases');
    expect(html).toContain('Clear Office duties');
  });

  it('says what to do when nothing is chosen', () => {
    const html = renderToStaticMarkup(<MultiPicker label="Shared facilities" value={[]} onChange={() => undefined} options={[{ value: 'gym', label: 'Gym' }]} />);
    expect(html).toContain('Choose from the list');
    expect(html).not.toContain('Clear Shared facilities');
  });
});

describe('MissingFields', () => {
  it('draws nothing while nothing is missing', () => {
    expect(renderToStaticMarkup(<MissingFields items={[]} onClose={() => undefined} />)).toBe('');
  });
});
