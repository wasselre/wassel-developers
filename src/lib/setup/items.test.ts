import { describe, expect, it } from 'vitest';
import { registerSetupItems, setupItems } from './items';
import './items/core';

describe('Get started item registry', () => {
  it('lists core items in order and filters by workspace kind', () => {
    expect(setupItems('technical').map((item) => item.key)).toEqual(['company_details', 'team_invited']);
    expect(setupItems('sales').map((item) => item.key)).toEqual(['sales_team_ready', 'sales_project_added']);
    expect(setupItems().filter((item) => item.module === 'technical' || item.module === item.kind)).toHaveLength(setupItems().length);
  });

  it('accepts another module and rejects duplicate keys', () => {
    registerSetupItems([{ key: 'unit_test_future', kind: 'sales', order: 5, required: false, labelAr: 'عنصر', labelEn: 'Item', hintAr: 'تلميح', hintEn: 'Hint', link: '/sales-workspace/settings', module: 'sales' }]);
    expect(setupItems('sales')[0]).toMatchObject({ key: 'unit_test_future', required: false });
    expect(() => registerSetupItems([{ key: 'unit_test_future', kind: 'sales', order: 6, required: true, labelAr: 'ع', labelEn: 'E', hintAr: 'ع', hintEn: 'E', link: '/' }])).toThrow('Duplicate');
  });

  it('registers Calling with its editions module and service', async () => {
    await import('./items/index');
    expect(setupItems('technical').find((item) => item.key === 'calling_connected')).toMatchObject({
      order: 60, required: false, link: '/settings/calling', module: 'calling', service: '/api/telephony/connection',
    });
  });
});
