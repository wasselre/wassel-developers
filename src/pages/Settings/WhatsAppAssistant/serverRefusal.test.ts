import { describe, expect, it } from 'vitest';
import { ServerRefusal, isConnectionFailure } from './serverRefusal';

describe('a failed save on the assistant settings page', () => {
  it('is a refusal when the server answered, as wd-test did with 21000 on 7 Dec 2026', () => {
    expect(isConnectionFailure(new ServerRefusal('UPDATE requires a WHERE clause', '21000'))).toBe(false);
    expect(isConnectionFailure(new ServerRefusal('version_mismatch', 'WS409'))).toBe(false);
  });
  it('is a connection failure only when nothing answered', () => {
    expect(isConnectionFailure(new TypeError('Failed to fetch'))).toBe(true);
    expect(isConnectionFailure(new Error('TypeError: NetworkError when attempting to fetch resource.'))).toBe(true);
    expect(isConnectionFailure(new Error('TypeError: Load failed'))).toBe(true);
  });
});
