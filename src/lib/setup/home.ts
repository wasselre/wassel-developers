import type { SetupStatusItem } from './items';

export type SetupDeviceKey = 'hidden' | 'visited';

export function setupDeviceKey(userId: string, key: SetupDeviceKey): string {
  return `setup.${key}.${userId}`;
}

export function hasOpenRequiredSetup(items: readonly Pick<SetupStatusItem, 'required' | 'state'>[]): boolean {
  return items.some((item) => item.required && item.state === 'open');
}

export function setupBannerVisible(items: readonly SetupStatusItem[], canView: boolean, canSkip: boolean, hidden: boolean): boolean {
  return canView && !(canSkip && hidden) && hasOpenRequiredSetup(items);
}

export function shouldOpenSetupOnHome(items: readonly SetupStatusItem[], canView: boolean, visited: boolean): boolean {
  return canView && !visited && hasOpenRequiredSetup(items);
}
