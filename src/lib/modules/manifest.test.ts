import { describe, expect, it } from 'vitest';
import { PAGE_GRANTS } from '@/lib/access/pages';
import editionsJson from '../../../config/editions.json';
import {
  EDITIONS,
  MODULE_KEYS,
  MODULES,
  editionModules,
  moduleByKey,
  moduleForApiPath,
  moduleForPage,
  moduleForPermission,
} from './manifest';

const allKeys = new Set(MODULES.map((module) => module.key));

describe('module manifest', () => {
  it('has every fixed module key exactly once', () => {
    expect(MODULES.map((module) => module.key)).toHaveLength(allKeys.size);
    expect(allKeys).toEqual(new Set(MODULE_KEYS));
  });

  it('makes only core and technical always on', () => {
    expect(MODULES.filter((module) => module.alwaysOn).map((module) => module.key)).toEqual(['core', 'technical']);
    expect(moduleByKey('core')?.kind).toBe('core');
    expect(moduleByKey('technical')?.workspaceKind).toBe('technical');
  });

  it('uses the agreed sale categories and plain module names', () => {
    const base = ['sales', 'sales_developer', 'marketing', 'inventory', 'ai_agent', 'ai_summary', 'ai_file', 'ai_transcription', 'ai_writer', 'ai_designer', 'social_publishing', 'paid_ads'];
    const expected = new Map(MODULES.map((module) => [module.key, 'base']));
    for (const key of ['core', 'technical']) expected.set(key, 'always');
    for (const key of ['website', 'whatsapp_line', 'whatsapp_official']) expected.set(key, 'addon');
    for (const key of ['hr', 'procurement', 'finance', 'legal', 'property']) expected.set(key, 'pilot');
    for (const key of ['sales_marketer', 'ai_brochures', 'calling', 'recovery']) expected.set(key, 'not_built');
    expect(Object.fromEntries(MODULES.map((module) => [module.key, module.sale]))).toEqual(Object.fromEntries(expected));
    expect(MODULES.filter((module) => module.sale === 'base').map((module) => module.key)).toEqual(base);
    expect(moduleByKey('core')).toMatchObject({ name_en: 'Basics', name_ar: 'الأساسيات' });
    expect(moduleByKey('technical')).toMatchObject({ name_en: 'Technical settings', name_ar: 'الإعدادات التقنية' });
    expect(moduleByKey('sales_developer')).toMatchObject({ name_en: 'Developer sales', name_ar: 'مبيعات المطوّر' });
    expect(moduleByKey('sales_marketer')).toMatchObject({ name_en: 'Marketer sales', name_ar: 'مبيعات المسوّق' });
    expect(moduleByKey('recovery')).toMatchObject({ name_en: 'Restore to an earlier time', name_ar: 'الاستعادة إلى وقت سابق' });
    expect(moduleByKey('ai_agent')?.requires).toEqual(['whatsapp_line', 'whatsapp_official']);
  });

  it('assigns every PAGE_GRANTS id to exactly one module', () => {
    const listed = MODULES.flatMap((module) => module.pages);
    expect(listed).toHaveLength(new Set(listed).size);
    expect(new Set(listed)).toEqual(new Set(Object.keys(PAGE_GRANTS)));
    for (const pageId of Object.keys(PAGE_GRANTS)) expect(moduleForPage(pageId)).not.toBeNull();
  });

  it('maps planned features when their page or key arrives', () => {
    expect(moduleForPage('settings_plan_contents')).toBe('core');
    expect(moduleForPage('settings_calling')).toBe('calling');
    expect(moduleForPermission('technical', 'billing.view')).toBe('core');
  });

  it('covers every current module through the editions, add-ons, and grandfathering', () => {
    const addOns = MODULES.filter((module) => (
      !EDITIONS.developers.modules.includes(module.key) && !EDITIONS.marketers.modules.includes(module.key)
    ));
    const covered = new Set([
      ...editionModules('developers'),
      ...editionModules('marketers'),
      ...addOns.map((module) => module.key),
    ]);
    expect(covered).toEqual(allKeys);
    expect(editionsJson.grandfathered).toBe('all');
    expect(allKeys).toHaveLength(26);
  });

  it('uses the longest API prefix', () => {
    expect(moduleForApiPath('/api/version')).toBe('core');
    expect(moduleForApiPath('/api/whatsapp/session')).toBe('whatsapp_line');
    expect(moduleForApiPath('/api/whatsapp/agent-turn')).toBe('ai_agent');
    expect(moduleForApiPath('/api/whatsapp/cloud-templates')).toBe('whatsapp_official');
    expect(moduleForApiPath('/api/haberchat/chats/workspace-1/messages')).toBe('whatsapp_line');
    expect(moduleForApiPath('/api/tracked-link')).toBe('sales');
    expect(moduleForApiPath('/api/tracked-links/create')).toBe('sales');
    expect(moduleByKey('social_publishing')?.apiPrefixes).not.toContain('/api/tracked-link');
    expect(moduleByKey('social_publishing')?.apiPrefixes).not.toContain('/api/tracked-links/');
    expect(moduleForApiPath('/api/broker-portal-send')).toBe('sales_developer');
    expect(moduleForApiPath('/api/billing/wallet')).toBe('core');
    expect(moduleForApiPath('/api/telephony/lines')).toBe('calling');
    expect(moduleForApiPath('/api/not-served')).toBeNull();
  });

  it('resolves workspace and shared permission prefixes', () => {
    expect(moduleForPermission('sales', 'deals.view')).toBe('sales_developer');
    expect(moduleForPermission('sales', 'clients.view')).toBe('sales');
    expect(moduleForPermission('sales', 'workspace.settings.view')).toBe('core');
    expect(moduleForPermission('marketing', 'studio.make')).toBe('ai_writer');
    expect(moduleForPermission('marketing', 'studio.brochure_make')).toBe('ai_brochures');
    expect(moduleForPermission('sales', 'assistant.view')).toBe('ai_agent');
    expect(moduleForPermission('sales', 'calls.view')).toBe('calling');
    expect(moduleForPermission('hr', 'hr.people.view')).toBe('hr');
    expect(moduleForPermission('sales', 'not_catalogued')).toBeNull();
  });

  it('references only declared modules from every edition', () => {
    for (const [edition, definition] of Object.entries(EDITIONS)) {
      for (const key of definition.modules) expect(allKeys.has(key), `${edition}: ${key}`).toBe(true);
      expect(definition.modules).toHaveLength(new Set(definition.modules).size);
      expect(definition.defaults).toBeDefined();
    }
  });
});
