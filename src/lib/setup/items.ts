export interface SetupItem {
  key: string;
  kind: string;
  order: number;
  required: boolean;
  labelAr: string;
  labelEn: string;
  hintAr: string;
  hintEn: string;
  link: string;
  module?: string;
  service?: string;
}

export type SetupItemState = 'done' | 'skipped' | 'open';
export interface SetupStatusItem {
  key: string;
  kind: string;
  required: boolean;
  state: SetupItemState;
  reason: string | null;
  sort_order: number;
  module: string | null;
  service: string | null;
  can_skip?: boolean;
  missing?: string[];
}

const registered = new Map<string, SetupItem>();

export function registerSetupItems(items: readonly SetupItem[]): void {
  for (const item of items) {
    if (registered.has(item.key)) throw new Error(`Duplicate Get started item: ${item.key}`);
    registered.set(item.key, { ...item });
  }
}

export function setupItems(kind?: string): SetupItem[] {
  return [...registered.values()]
    .filter((item) => !kind || item.kind === kind)
    .sort((a, b) => a.order - b.order || a.key.localeCompare(b.key))
    .map((item) => ({ ...item }));
}
