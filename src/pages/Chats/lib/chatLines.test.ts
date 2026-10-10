import { describe, expect, it } from 'vitest';
import type { WhatsAppNumber } from '@/types';
import { isOperationsChat } from './chatLines';

const number = (device_id: string, extra: Partial<WhatsAppNumber>): WhatsAppNumber => ({
  device_id, phone: '+966500000000', friendly_name_ar: null, friendly_name_en: null,
  is_default: false, is_operations: false, is_active: true, created_at: '', updated_at: '', ...extra,
});
const ops = number('alkhoyool_sales', { is_operations: true });
const sales = number('alkhoyool_customers', { is_default: true });

describe('isOperationsChat', () => {
  it('is true only when every line of the conversation is an active operations line', () => {
    expect(isOperationsChat({ lines: ['alkhoyool_sales'] }, [ops, sales])).toBe(true);
    expect(isOperationsChat({ device_id: 'alkhoyool_sales' }, [ops])).toBe(true);
    expect(isOperationsChat({ lines: ['alkhoyool_sales', 'alkhoyool_customers'] }, [ops, sales])).toBe(false);
    expect(isOperationsChat({ lines: ['alkhoyool_customers'] }, [ops, sales])).toBe(false);
  });
  it('is false without an active operations line or without lines', () => {
    expect(isOperationsChat({ lines: ['alkhoyool_sales'] }, [{ ...ops, is_active: false }])).toBe(false);
    expect(isOperationsChat({ lines: ['alkhoyool_sales'] }, [])).toBe(false);
    expect(isOperationsChat({}, [ops])).toBe(false);
    expect(isOperationsChat(null, [ops])).toBe(false);
  });
});
