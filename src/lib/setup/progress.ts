import type { SetupStatusItem } from './items';

export function setupProgress(items: readonly Pick<SetupStatusItem, 'required' | 'state'>[]) {
  const required = items.filter((item) => item.required);
  const complete = required.filter((item) => item.state !== 'open').length;
  const total = required.length;
  return { complete, total, percent: total ? Math.round(complete / total * 100) : 0, done: total > 0 && complete === total };
}
