import { describe, expect, it } from 'vitest';
import { clientSummaryCapability as on, clientSummaryPathEnabled, permitsClientSummaryAi } from './clientSummary';

const off = { ...on, enabled: false } as const;
const url = (s: string) => new URL(s);

describe('client summary capability', () => {
  it('opens only the summary and worker routes, and only while enabled', () => {
    expect(clientSummaryPathEnabled('/api/client-summary', on)).toBe(true);
    expect(clientSummaryPathEnabled('/api/client-summary-worker', on)).toBe(true);
    expect(clientSummaryPathEnabled('/api/project-ai', on)).toBe(false);
    expect(clientSummaryPathEnabled('/api/client-summary', off)).toBe(false);
  });

  it('allows one POST to Kimi chat completions while the server switch is on', () => {
    expect(permitsClientSummaryAi(url('https://api.moonshot.ai/v1/chat/completions'), 'POST', true, on)).toBe(true);
    expect(permitsClientSummaryAi(url('https://api.moonshot.ai/v1/chat/completions'), 'POST', false, on)).toBe(false);
    expect(permitsClientSummaryAi(url('https://api.moonshot.ai/v1/chat/completions'), 'POST', true, off)).toBe(false);
  });

  it('refuses any other method, path, host, query or credentials', () => {
    expect(permitsClientSummaryAi(url('https://api.moonshot.ai/v1/chat/completions'), 'GET', true, on)).toBe(false);
    expect(permitsClientSummaryAi(url('https://api.moonshot.ai/v1/models'), 'POST', true, on)).toBe(false);
    expect(permitsClientSummaryAi(url('https://api.moonshot.cn/v1/chat/completions'), 'POST', true, on)).toBe(false);
    expect(permitsClientSummaryAi(url('https://api.anthropic.com/v1/messages'), 'POST', true, on)).toBe(false);
    expect(permitsClientSummaryAi(url('https://api.moonshot.ai/v1/chat/completions?x=1'), 'POST', true, on)).toBe(false);
    expect(permitsClientSummaryAi(url('https://u:p@api.moonshot.ai/v1/chat/completions'), 'POST', true, on)).toBe(false);
  });

  it('stays on Kimi by default; the Haiku 5.5 option allows only Anthropic messages instead (S5)', () => {
    expect(on.provider).toBe('moonshot');
    const haiku = { ...on, provider: 'anthropic' as const };
    expect(permitsClientSummaryAi(url('https://api.anthropic.com/v1/messages'), 'POST', true, haiku)).toBe(true);
    expect(permitsClientSummaryAi(url('https://api.moonshot.ai/v1/chat/completions'), 'POST', true, haiku)).toBe(false);
    expect(permitsClientSummaryAi(url('https://api.anthropic.com/v1/messages/batches'), 'POST', true, haiku)).toBe(false);
    expect(permitsClientSummaryAi(url('https://api.anthropic.com/v1/messages'), 'POST', false, haiku)).toBe(false);
  });
});
