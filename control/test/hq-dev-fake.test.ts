// The sample-mode development space boots the real control chain on PGlite and answers as the database would.
import { describe, expect, it } from 'vitest';
import { createFakeHqSource } from '../app/src/data/fakeHq';
import { loadProcess, loadProcesses, loadScreens, loadWorkspaces, saveStep, uploadFile } from '../app/src/data/dev';

describe('sample development space', () => {
  it('serves the seeded map through the same operations', async () => {
    const source = createFakeHqSource();
    const spaces = await loadWorkspaces(source);
    expect(spaces[0]).toMatchObject({ key: 'property' });
    const processes = await loadProcesses(source, 'property');
    const rent = processes.find((p) => p.title === 'تحصيل الإيجار')!;
    const detail = await loadProcess(source, rent.id);
    expect(detail.stepList).toHaveLength(3);
    await saveStep(source, { processId: rent.id, title: 'خطوة جديدة' });
    expect((await loadProcess(source, rent.id)).stepList).toHaveLength(4);
    const unlinked = await loadScreens(source, { workspace: 'property', unlinkedOnly: true });
    expect(unlinked.map((s) => s.key)).toContain('pm_today');
    const ticket = (await (await import('../app/src/data/dev')).loadTickets(source, { workspace: 'property' }))[0]!;
    const file = await uploadFile(source, new File(['<p>hi</p>'], 'mockup.html', { type: 'text/html' }), { kind: 'ticket', id: ticket.id, role: 'mockup' });
    expect(file.path).toMatch(/^up\/[0-9a-f-]{36}\/mockup\.html$/);
  }, 60_000);

  it('refuses without the key', async () => {
    const source = createFakeHqSource({ keys: ['hq.clients.view'] });
    await expect(loadWorkspaces(source)).rejects.toThrow(/Permission required/);
  }, 60_000);
});
