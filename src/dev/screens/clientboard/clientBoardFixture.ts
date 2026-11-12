import { buildClientsScreenFixture, type ScreenFixtureStatus, type ScreenRole } from '@/dev/designStandardScreensFixture';

/**
 * The clients-list sample data (labelled sample people and clients only), with what the board needs to show:
 * a number typed in Arabic-Indic local form (it must dial +966…), a client with no number (no call or WhatsApp),
 * and recent activity minutes and hours ago and yesterday (B6.8).
 */
export const BOARD_LOCAL_PHONE_INDEX = 7;
export const BOARD_NO_PHONE_INDEX = 14;

export function buildClientBoardFixture({ role = 'agent', status = 'ready', now = Date.now() }: {
  role?: ScreenRole;
  status?: ScreenFixtureStatus;
  now?: number;
} = {}) {
  const fixture = buildClientsScreenFixture({ role, status, now });
  const clients = fixture.models.find((model) => model.name === 'clients');
  const rows = clients ? fixture.records[clients.id] ?? [] : [];
  const edit = (index: number, data: Record<string, unknown>) => {
    const record = rows[index];
    if (record) record.data = { ...record.data, ...data };
  };
  edit(BOARD_LOCAL_PHONE_INDEX, { phone_number: '\u0660\u0665\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667' /* 0501234567 typed in Arabic-Indic digits */ });
  edit(BOARD_NO_PHONE_INDEX, { phone_number: null });
  edit(0, { last_activity_at: new Date(now - 5 * 60_000).toISOString() });
  edit(1, { last_activity_at: new Date(now - 2 * 3_600_000).toISOString() });
  edit(2, { last_activity_at: new Date(now - 30 * 3_600_000).toISOString() });
  return fixture;
}
