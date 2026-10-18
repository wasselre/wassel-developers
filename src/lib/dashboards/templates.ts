/**
 * The standard dashboards everyone in Sales sees (owner request, 18 October
 * 2026). They are read-only; anyone can copy one into their own dashboards and
 * change it. Each person's numbers count only the clients they may see, so a
 * manager sees the company and a rep sees their own work. Broadcast and
 * campaign groups follow the period, and the pipeline counts only clients
 * someone did something with, so nobody has to edit these to keep them current.
 */
import type { CardSpec } from './client';

export interface StandardDashboard { id: string; en: string; ar: string; aboutEn: string; aboutAr: string; cards: CardSpec[] }

const card = (id: string, title: string, c: Omit<CardSpec, 'id' | 'title'>): CardSpec => ({ id, title, ...c });
const week = { preset: '7d' as const };
const month = { preset: '30d' as const };
const arrivals = { kind: 'new_arrivals' as const, channel: 'any' as const };
const broadcasts = { kind: 'broadcasts' as const, in_period: true };
const campaigns = { kind: 'campaigns' as const, in_period: true };
const active = { kind: 'all' as const, active: true };

export const STANDARD_DASHBOARDS: StandardDashboard[] = [
  {
    id: 'std-new-arrivals', en: 'New arrivals follow-up', ar: 'متابعة العملاء الجدد',
    aboutEn: 'Clients whose first contact was this week, and what we did for them.', aboutAr: 'العملاء الذين تواصلوا أول مرة هذا الأسبوع، وماذا فعلنا لهم.',
    cards: [
      card('std-na-days', 'العملاء الجدد يوماً بيوم', { group: arrivals, period: week, measure: 'clients', breakdown: 'day', view: 'trend' }),
      card('std-na-tasks', 'مهامهم: منجزة، مفتوحة، متأخرة، ملغاة', { group: arrivals, period: week, measure: 'tasks', breakdown: 'status', view: 'bars' }),
      card('std-na-results', 'نتائج مهامهم', { group: arrivals, period: week, measure: 'task_results', breakdown: 'result', view: 'bars' }),
      card('std-na-report', 'ماذا ضغطوا وماذا حدث لهم', { group: arrivals, period: week, measure: 'report', breakdown: 'none', view: 'report' }),
      card('std-na-journey', 'رحلة العملاء الجدد', { group: arrivals, period: week, measure: 'journey', breakdown: 'none', view: 'journey' }),
    ],
  },
  {
    id: 'std-broadcasts', en: 'Broadcast report', ar: 'تقرير البث',
    aboutEn: 'Every broadcast sent in the last 30 days: what clients tapped, the tasks created, and the results.', aboutAr: 'كل بث أُرسل في آخر ٣٠ يوماً: ماذا ضغط العملاء، والمهام التي أنشئت، ونتائجها.',
    cards: [
      card('std-bc-report', 'عملاء البث: ماذا ضغطوا وماذا حدث لهم', { group: broadcasts, period: month, measure: 'report', breakdown: 'none', view: 'report' }),
      card('std-bc-funnel', 'مسار التحويل', { group: broadcasts, period: month, measure: 'funnel', breakdown: 'none', view: 'funnel' }),
      card('std-bc-results', 'نتائج المهام', { group: broadcasts, period: month, measure: 'task_results', breakdown: 'result', view: 'bars' }),
    ],
  },
  {
    id: 'std-campaigns', en: 'Campaign results', ar: 'نتائج الحملات',
    aboutEn: 'Clients who tapped a ManyChat campaign in the last 30 days.', aboutAr: 'العملاء الذين ضغطوا في حملة ManyChat خلال آخر ٣٠ يوماً.',
    cards: [
      card('std-cp-funnel', 'مسار التحويل', { group: campaigns, period: month, measure: 'funnel', breakdown: 'none', view: 'funnel' }),
      card('std-cp-report', 'ماذا ضغطوا وماذا حدث لهم', { group: campaigns, period: month, measure: 'report', breakdown: 'none', view: 'report' }),
      card('std-cp-results', 'نتائج المهام', { group: campaigns, period: month, measure: 'task_results', breakdown: 'result', view: 'bars' }),
    ],
  },
  {
    id: 'std-team', en: 'Team activity', ar: 'أداء الفريق',
    aboutEn: 'This week’s tasks and results, by person and by day.', aboutAr: 'مهام هذا الأسبوع ونتائجها، حسب الموظف واليوم.',
    cards: [
      card('std-tm-person', 'المهام حسب الموظف', { group: { kind: 'all' }, period: week, measure: 'tasks', breakdown: 'person', view: 'bars' }),
      card('std-tm-results', 'النتائج حسب الموظف', { group: { kind: 'all' }, period: week, measure: 'task_results', breakdown: 'person', view: 'bars' }),
      card('std-tm-status', 'المهام حسب الحالة', { group: { kind: 'all' }, period: week, measure: 'tasks', breakdown: 'status', view: 'bars' }),
      card('std-tm-days', 'المهام يوماً بيوم', { group: { kind: 'all' }, period: week, measure: 'tasks', breakdown: 'day', view: 'trend' }),
      card('std-tm-events', 'ماذا حدث هذا الأسبوع', { group: { kind: 'all' }, period: week, measure: 'events', breakdown: 'kind', view: 'bars' }),
    ],
  },
  {
    id: 'std-pipeline', en: 'Sales pipeline', ar: 'مسار المبيعات',
    aboutEn: 'Clients someone did something with in the last 30 days: how far they got, and where they are now.', aboutAr: 'العملاء الذين حدث معهم شيء في آخر ٣٠ يوماً: إلى أين وصلوا، وأين هم الآن.',
    cards: [
      card('std-pl-funnel', 'مسار التحويل', { group: active, period: month, measure: 'funnel', breakdown: 'none', view: 'funnel' }),
      card('std-pl-stage', 'العملاء النشطون حسب المرحلة', { group: active, period: month, measure: 'clients', breakdown: 'stage', view: 'bars' }),
      card('std-pl-owner', 'العملاء النشطون حسب المسؤول', { group: active, period: month, measure: 'clients', breakdown: 'owner', view: 'bars' }),
      card('std-pl-results', 'نتائج المهام', { group: active, period: month, measure: 'task_results', breakdown: 'result', view: 'bars' }),
    ],
  },
];

/** A copy of a standard dashboard's cards for someone's own dashboard (new ids, so their changes are theirs). */
export const copyCards = (cards: CardSpec[]): CardSpec[] => cards.map((c) => ({ ...c, id: crypto.randomUUID(), group: { ...c.group } }));
