/** Availability scenarios are synthetic, in memory, and cannot call a database. */
import type { Employee, HrApi, Row } from '@/lib/hr/api';
import type { MyAccess } from '@/lib/access/types';
import { scopeFor, useAccessStore } from '@/lib/access/useAccess';
import { useAppStore } from '@/stores/appStore';
import { addDays, riyadhToday } from '@/lib/hr/format';
import { type HrFixtureOptions } from './fixture';
export function availabilityAccess(access: MyAccess, options: HrFixtureOptions): MyAccess {
  const keys = options.role === 'manager' ? ['hr.availability.view', 'hr.assignments.manage', 'hr.cover.plan'] : options.role === 'line' ? ['hr.availability.view', 'hr.cover.plan'] : ['hr.availability.view'];
  return { ...access, workspaces: access.workspaces.map((workspace) => ({ ...workspace, permissions: options.status === 'no-access' ? {} : { ...workspace.permissions, ...Object.fromEntries(keys.map((key) => [key, 'all' as const])) } })) };
}
export function availabilityApi(base: HrApi, options: HrFixtureOptions): HrApi {
  const today = riyadhToday(), calls: Array<{ name: string; args: unknown[] }> = [];
  const people: Employee[] = Array.from({ length: 12 }, (_, index) => ({ id: `availability-person-${index}`, employee_number: `E-9${String(index).padStart(2, '0')}`, name: `موظف تجريبي ${index + 1}`, name_ar: `موظف تجريبي ${index + 1}`, name_en: `Sample employee ${index + 1}`, status: index === 11 ? 'left' : 'active', version: 1, is_me: index === 0, employer: null, job_title: null, department: null, email: null, phone: null, manager: null, has_sign_in: false, service_start: null }));
  const projects = [{ id: 'availability-project', name: 'مشروع تجريبي · Sample project' }], buildings = [{ id: 'availability-building', name: 'مبنى تجريبي', name_en: 'Sample building' }];
  let assignments: Row[] = options.status === 'empty' ? [] : [{ id: 'sample-assignment', version: 3, employee: people[1], project: projects[0], building: null, role: 'Sample site supervisor', from_date: today, to_date: null, status: 'active' }, { id: 'sample-ended', version: 2, employee: people[2], project: null, building: buildings[0], role: 'Sample inspector', from_date: addDays(today, -10), to_date: addDays(today, -1), status: 'ended' }];
  let cover: Row[] = options.status === 'empty' ? [] : [1, 0].map((index) => ({ id: `sample-cover-${index}`, version: 4, employee: people[index], assignment: assignments[0], from: today, to: addDays(today, 2), status: 'needed', can_decide: index === 1, cover_employee: null }));
  let refused = options.status === 'failed', firstSave = options.fail === 'first-save', catalogRefusals = options.fail === 'catalog' ? 2 : 0, assignmentsRefused = 0, availabilityRefused = 0;
  const pause = () => new Promise((resolve) => setTimeout(resolve, 90));
  const record = (name: string, args: unknown[]) => calls.push({ name, args: structuredClone(args) });
  const refuse = () => { throw new Error('SIMULATED private HR details'); };
  const read = async <T,>(name: string, args: unknown[], value: () => T) => { record(name, args); if (options.status === 'loading') return new Promise<T>(() => {}); await pause(); if (refused) refuse(); return value(); };
  const change = async (name: string, args: unknown[], update: () => Row) => { record(name, args); await pause(); if (options.fail === 'save' || firstSave) { firstSave = false; refuse(); } const value = update(); if (options.fail === 'ack-read') { assignmentsRefused = 1; availabilityRefused = 1; } return value; };
  Object.assign(window, { __hrAvailabilityCalls: calls, hrAvailabilityNarrow: () => { const me = useAccessStore.getState().me; if (me) useAccessStore.setState({ me: { ...me, workspaces: me.workspaces.map((workspace) => workspace.kind === 'hr' ? { ...workspace, permissions: { ...workspace.permissions, 'hr.availability.view': 'team' } } : workspace) } }); }, hrAvailabilityRecover: () => { refused = false; catalogRefusals = 0; }, hrAvailabilityRevoke: () => { const me = useAccessStore.getState().me; if (me) useAccessStore.setState({ me: { ...me, workspaces: me.workspaces.map((workspace) => ({ ...workspace, permissions: {} })) } }); }, hrAvailabilitySwitchActor: () => { useAppStore.setState({ currentUserId: 'sample-other-user', authUid: 'sample-other-user' }); const me = useAccessStore.getState().me; if (me) useAccessStore.setState({ me: { ...me, user_id: 'sample-other-user' } }); } });
  return { ...base,
    people: () => read('people', [], () => { if (catalogRefusals-- > 0) refuse(); return { people, can: { manage: true } }; }),
    places: () => read('places', [], () => ({ projects, buildings })),
    availability: (from, to) => read('availability', [from, to], () => { if (availabilityRefused-- > 0) refuse(); return { people: options.status === 'empty' ? [] : people.slice(0, scopeFor(useAccessStore.getState().me, 'hr', 'hr.availability.view') === 'team' ? 2 : 11).map((employee, index) => ({ employee, can_cover: true, away: index === 1 ? [{ from, to: addDays(from, 2), reason: 'PRIVATE_ABSENCE_REASON_NEVER_RENDER', type: 'PRIVATE_MEDICAL_TYPE' }] : [], assignments: index === 2 ? [{ from_date: from, to_date: null }] : [] })), holidays: [addDays(from, 4)], weekend: [5, 6], cover, can: { cover: options.role !== 'employee' } }; }),
    assignments: (filters) => read('assignments', [filters], () => { if (assignmentsRefused-- > 0) refuse(); return { assignments: assignments.filter((assignment) => filters.include_ended || assignment.status === 'active'), can: {} }; }),
    assignmentAction: (action, payload) => change('assignmentAction', [action, payload], () => { if (action === 'save') { const id = `sample-created-${assignments.length}`; assignments = [...assignments, { ...payload, id, version: 1, employee: people.find((person) => person.id === payload.employee_id), project: projects.find((project) => project.id === payload.project_id) ?? null, building: buildings.find((building) => building.id === payload.building_id) ?? null, status: 'active' }]; return { id }; } assignments = assignments.map((assignment) => assignment.id === payload.id ? { ...assignment, status: action === 'end' ? 'ended' : 'cancelled', to_date: payload.to_date, version: Number(assignment.version) + 1 } : assignment); return { id: payload.id }; }),
    coverDecide: (id, version, status, person, note) => change('coverDecide', [id, version, status, person, note], () => { cover = cover.map((row) => row.id === id ? { ...row, status, version: version + 1, cover_employee: people.find((employee) => employee.id === person) ?? null } : row); return { id }; }),
  };
}
