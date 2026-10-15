/** Starting points a manager copies and changes. */
import type { CardSpec } from './client';

const card = (title: string, c: Omit<CardSpec, 'id' | 'title'>): CardSpec => ({ id: crypto.randomUUID(), title, ...c });
const week = { preset: '7d' as const };

export const TEMPLATES: { key: string; en: string; ar: string; cards: () => CardSpec[] }[] = [
  {
    key: 'follow_up', en: 'Follow-up health', ar: 'صحة المتابعة',
    cards: () => [
      card('العملاء الجدد هذا الأسبوع', { group: { kind: 'new_arrivals', channel: 'any' }, period: week, measure: 'clients', breakdown: 'day', view: 'trend' }),
      card('مهامهم: منجزة، مفتوحة، متأخرة', { group: { kind: 'new_arrivals', channel: 'any' }, period: week, measure: 'tasks', breakdown: 'status', view: 'bars' }),
      card('نتائج مهامهم', { group: { kind: 'new_arrivals', channel: 'any' }, period: week, measure: 'task_results', breakdown: 'result', view: 'bars' }),
      card('رحلة العملاء الجدد', { group: { kind: 'new_arrivals', channel: 'any' }, period: week, measure: 'journey', breakdown: 'none', view: 'journey' }),
    ],
  },
  {
    key: 'broadcast', en: 'Broadcast report', ar: 'تقرير البث',
    cards: () => [
      card('عملاء البث: ماذا ضغطوا وماذا حدث لهم', { group: { kind: 'broadcasts', broadcast_ids: [] }, period: { preset: '30d' }, measure: 'report', breakdown: 'none', view: 'report' }),
    ],
  },
  {
    key: 'campaign', en: 'Campaign results', ar: 'نتائج حملة',
    cards: () => [
      card('مسار التحويل', { group: { kind: 'campaigns', campaigns: [] }, period: { preset: '30d' }, measure: 'funnel', breakdown: 'none', view: 'funnel' }),
      card('نتائج المهام', { group: { kind: 'campaigns', campaigns: [] }, period: { preset: '30d' }, measure: 'task_results', breakdown: 'result', view: 'bars' }),
      card('المهام حسب الحالة', { group: { kind: 'campaigns', campaigns: [] }, period: { preset: '30d' }, measure: 'tasks', breakdown: 'status', view: 'bars' }),
    ],
  },
  {
    key: 'team', en: 'Team activity', ar: 'نشاط الفريق',
    cards: () => [
      card('المهام حسب الموظف', { group: { kind: 'all' }, period: week, measure: 'tasks', breakdown: 'person', view: 'bars' }),
      card('النتائج حسب الموظف', { group: { kind: 'all' }, period: week, measure: 'task_results', breakdown: 'person', view: 'bars' }),
      card('ماذا حدث هذا الأسبوع', { group: { kind: 'all' }, period: week, measure: 'events', breakdown: 'kind', view: 'bars' }),
      card('المهام يوماً بيوم', { group: { kind: 'all' }, period: week, measure: 'tasks', breakdown: 'day', view: 'trend' }),
    ],
  },
];
