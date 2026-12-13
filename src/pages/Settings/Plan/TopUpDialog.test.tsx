import { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/stores/appStore', async () => (await import('./planTestUtils')).appStoreModule);
vi.mock('@/components/ui/standard/SearchPicker', async () => (await import('./planTestUtils')).searchModule);
vi.mock('@/components/ui/standard/Overlay', async () => (await import('./planTestUtils')).overlayModule);
vi.mock('@/lib/access/useAccess', async () => (await import('./planTestUtils')).accessModule);
vi.mock('@/lib/services', async () => (await import('./planTestUtils')).servicesModule);
vi.mock('@/components/ui/Modal', async () => (await import('./planTestUtils')).modalModule);

import TopUpDialog, { PaymentReturn } from './TopUpDialog';
import { button, change, click, hasButton, input, makeApi, renderPlan, resetPlanTestEnvironment, testEnvironment, text } from './planTestUtils';

beforeEach(resetPlanTestEnvironment);
afterEach(() => vi.useRealTimers());

describe('Wallet top-up', () => {
  it('shows net, VAT and total to the halala and sends the validated net amount', async () => {
    const api = makeApi({ startTopup: vi.fn().mockResolvedValue({ payment_id: 'p1', url: 'https://payments.invalid/checkout' }) });
    const redirect = vi.fn();
    const renderer = await renderPlan(<TopUpDialog api={api} open onClose={vi.fn()} redirect={redirect} />);
    await change(input(renderer, 'Amount before VAT (SAR)'), '100.01');
    expect(text(renderer)).toContain('SAR 100.01');
    expect(text(renderer)).toContain('SAR 15.00');
    expect(text(renderer)).toContain('SAR 115.01');
    expect(text(renderer)).toContain('The tax invoice will be issued and shown under Statements.');
    expect(text(renderer)).not.toContain('e-mail');
    await click(button(renderer, 'Continue to payment'));
    expect(api.startTopup).toHaveBeenCalledWith(100.01);
    expect(redirect).toHaveBeenCalledWith('https://payments.invalid/checkout');
  });

  it('uses summary limits, hides unavailable presets and calculates VAT at the new limits', async () => {
    const api = makeApi({ startTopup: vi.fn().mockResolvedValue({ payment_id: 'p1', url: 'https://payments.invalid/checkout' }) });
    const renderer = await renderPlan(<TopUpDialog api={api} open onClose={vi.fn()} redirect={vi.fn()} minSar={750} maxSar={1000} />);
    expect(input(renderer, 'Amount before VAT (SAR)').props.value).toBe('1,000');
    expect(hasButton(renderer, 'SAR 500.00')).toBe(false);
    expect(hasButton(renderer, 'SAR 1,000.00')).toBe(true);
    expect(hasButton(renderer, 'SAR 5,000.00')).toBe(false);
    expect(text(renderer)).toContain('Enter SAR 750.00 to SAR 1,000.00');
    await change(input(renderer, 'Amount before VAT (SAR)'), '749.99');
    await click(button(renderer, 'Continue to payment'));
    expect(api.startTopup).not.toHaveBeenCalled();
    await change(input(renderer, 'Amount before VAT (SAR)'), '1000.01');
    await click(button(renderer, 'Continue to payment'));
    expect(api.startTopup).not.toHaveBeenCalled();
    await change(input(renderer, 'Amount before VAT (SAR)'), '1000');
    expect(text(renderer)).toContain('SAR 150.00');
    expect(text(renderer)).toContain('SAR 1,150.00');
    await click(button(renderer, 'Continue to payment'));
    expect(api.startTopup).toHaveBeenCalledWith(1000);
  });

  it.each(['49.99', '20000.01', '50.001', 'not-a-number'])('rejects %s without starting a payment', async (amount) => {
    const api = makeApi({ startTopup: vi.fn() });
    const renderer = await renderPlan(<TopUpDialog api={api} open onClose={vi.fn()} redirect={vi.fn()} />);
    await change(input(renderer, 'Amount before VAT (SAR)'), amount);
    expect(input(renderer, 'Amount before VAT (SAR)').props['aria-invalid']).not.toBe(true);
    expect(button(renderer, 'Continue to payment').props.disabled).toBe(false);
    await click(button(renderer, 'Continue to payment'));
    expect(input(renderer, 'Amount before VAT (SAR)').props['aria-invalid']).toBe(true);
    expect(api.startTopup).not.toHaveBeenCalled();
  });

  it('polls a returned payment and reports success once', async () => {
    vi.useFakeTimers();
    testEnvironment.permissions['billing.pay'] = true;
    testEnvironment.services['/api/billing/confirm'] = true;
    const payment = { id: 'p1', payment_id: 'p1', net_sar: 500, vat_sar: 75, gross_sar: 575, method: 'card', paid_at: '2026-11-11T10:00:00Z' };
    const api = makeApi({ confirmTopup: vi.fn().mockResolvedValueOnce({ ...payment, status: 'started', paid_at: null }).mockResolvedValueOnce({ ...payment, status: 'paid' }) });
    const onClear = vi.fn();
    const onPaid = vi.fn();
    const renderer = await renderPlan(<PaymentReturn api={api} paymentId="p1" onClear={onClear} onPaid={onPaid} />);
    expect(api.confirmTopup).toHaveBeenCalledTimes(1);
    expect(text(renderer)).toContain('Checking your payment.');
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(api.confirmTopup).toHaveBeenCalledTimes(2);
    expect(onPaid).toHaveBeenCalledTimes(1);
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(text(renderer)).toContain('Payment received. Your wallet has been topped up.');
    expect(text(renderer)).toContain('The tax invoice will be issued and shown under Statements.');
    expect(text(renderer)).not.toContain('e-mail');
    renderer.unmount();
  });

  it('does not call confirm without the service or permission', async () => {
    const api = makeApi({ confirmTopup: vi.fn() });
    testEnvironment.permissions['billing.pay'] = true;
    testEnvironment.services['/api/billing/confirm'] = false;
    const renderer = await renderPlan(<PaymentReturn api={api} paymentId="p1" onClear={vi.fn()} onPaid={vi.fn()} />);
    expect(api.confirmTopup).not.toHaveBeenCalled();
    expect(text(renderer)).toBe('');
  });
});
