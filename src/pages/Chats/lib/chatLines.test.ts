import { describe, expect, it } from 'vitest';
import type { WhatsAppNumber } from '@/types';
import { chatLineKindOf, hasBothLineKinds, isOperationsChat, LINE_KIND_TONE, lineKind, lineKindLabel } from './chatLines';

const number = (device_id: string, extra: Partial<WhatsAppNumber>): WhatsAppNumber => ({
  device_id, phone: '+966500000000', friendly_name_ar: null, friendly_name_en: null,
  is_default: false, is_operations: false, is_active: true, created_at: '', updated_at: '', ...extra,
});
const ops = number('app_sales', { is_operations: true });
const sales = number('app_customers', { is_default: true });

describe('isOperationsChat', () => {
  it('is true only when every line of the conversation is an active operations line', () => {
    expect(isOperationsChat({ lines: ['app_sales'] }, [ops, sales])).toBe(true);
    expect(isOperationsChat({ device_id: 'app_sales' }, [ops])).toBe(true);
    expect(isOperationsChat({ lines: ['app_sales', 'app_customers'] }, [ops, sales])).toBe(false);
    expect(isOperationsChat({ lines: ['app_customers'] }, [ops, sales])).toBe(false);
  });
  it('is false without an active operations line or without lines', () => {
    expect(isOperationsChat({ lines: ['app_sales'] }, [{ ...ops, is_active: false }])).toBe(false);
    expect(isOperationsChat({ lines: ['app_sales'] }, [])).toBe(false);
    expect(isOperationsChat({}, [ops])).toBe(false);
    expect(isOperationsChat(null, [ops])).toBe(false);
  });
});

describe('lineKind (Sales V1 S0.2)', () => {
  it('names Meta lines official and every other provider a Wassel line', () => {
    expect(lineKind({ provider: 'meta_cloud' })).toBe('official');
    expect(lineKind({ provider: 'waha' })).toBe('wassel');
    expect(lineKind({ provider: 'haberchat' })).toBe('wassel');
    expect(lineKind({ provider: null })).toBe('wassel');
    expect(lineKind(undefined)).toBeNull();
  });
  it('says it in both languages with calm tones', () => {
    expect(lineKindLabel('official', true)).toBe('رسمي');
    expect(lineKindLabel('wassel', true)).toBe('خط وصل');
    expect(lineKindLabel('official', false)).toBe('Official');
    expect(lineKindLabel('wassel', false)).toBe('Wassel line');
    expect(LINE_KIND_TONE).toEqual({ official: 'sand', wassel: 'quiet' });
  });
});

describe('chatLineKindOf and hasBothLineKinds (Sales V1 S0.2 review)', () => {
  const official = number('app_official', { provider: 'meta_cloud', is_active: true });
  const wassel = number('app_sales', { provider: 'waha', is_active: true });
  it('reads a known line, treats an unknown one as a Wassel line once loaded, and waits while loading', () => {
    expect(chatLineKindOf('app_official', [official, wassel], true)).toBe('official');
    expect(chatLineKindOf('app_sales', [official, wassel], true)).toBe('wassel');
    expect(chatLineKindOf('wassel_main', [official, wassel], true)).toBe('wassel');
    expect(chatLineKindOf('wassel_main', [], false)).toBeNull();
    expect(chatLineKindOf(null, [wassel], true)).toBe('wassel');
  });
  it('gives an unknown session no kind where the company has no active Wassel line (post-deploy RV-1)', () => {
    expect(chatLineKindOf('sample_history', [official], true)).toBeNull();
    expect(chatLineKindOf(null, [official], true)).toBeNull();
    expect(chatLineKindOf('sample_history', [official, { ...wassel, is_active: false }], true)).toBeNull();
    expect(chatLineKindOf('wassel_main', [official], true)).toBe('wassel');
    expect(chatLineKindOf('sample_history', [official, wassel], true)).toBe('wassel');
  });
  it('rows tell kinds apart only when both are active', () => {
    expect(hasBothLineKinds([official, wassel])).toBe(true);
    expect(hasBothLineKinds([wassel])).toBe(false);
    expect(hasBothLineKinds([{ ...official, is_active: false }, wassel])).toBe(false);
  });
});
