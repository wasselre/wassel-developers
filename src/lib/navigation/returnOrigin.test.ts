import { beforeEach, describe, expect, it } from 'vitest';
import {
  clientsHomePath,
  getReturnOrigin,
  isRecordPagePath,
  isReturnOriginPath,
  rememberReturnOrigin,
  resetReturnOriginForTests,
  resolveReturnTarget,
} from './returnOrigin';

describe('record page Back origin', () => {
  beforeEach(() => resetReturnOriginForTests());

  it('treats record pages as destinations, not origins', () => {
    expect(isRecordPagePath('/model/clients/abc')).toBe(true);
    expect(isRecordPagePath('/model/clients/new')).toBe(true);
    expect(isRecordPagePath('/model/clients/abc/projects')).toBe(true);
    expect(isRecordPagePath('/model/clients')).toBe(false);
    expect(isRecordPagePath('/model/chats/abc')).toBe(false);
    expect(isRecordPagePath('/sales-workspace/clients')).toBe(false);
  });

  it('returns a client opened from the Sales workspace to that workspace view', () => {
    rememberReturnOrigin('/sales-workspace/clients');
    rememberReturnOrigin('/model/clients/abc');
    expect(resolveReturnTarget(null, '/model/clients')).toBe('/sales-workspace/clients');
  });

  it('keeps the origin query so filters and open panels survive', () => {
    rememberReturnOrigin('/sales-workspace/requests', '?request=r1');
    expect(getReturnOrigin()).toBe('/sales-workspace/requests?request=r1');
  });

  it('prefers an explicit origin from the opening link', () => {
    rememberReturnOrigin('/sales-workspace/clients');
    expect(resolveReturnTarget('/sales/my-tasks', '/model/clients')).toBe('/sales/my-tasks');
  });

  it('falls back to the model list when nothing was visited first', () => {
    expect(resolveReturnTarget(null, '/model/clients')).toBe('/model/clients');
    expect(resolveReturnTarget('', '/model/clients')).toBe('/model/clients');
  });

  it('defaults client pages to the Sales workspace Clients view only when it can be opened', () => {
    expect(clientsHomePath(true)).toBe('/sales-workspace/clients');
    expect(clientsHomePath(false)).toBe('/model/clients');
  });

  it('never records public or sign-in pages', () => {
    for (const path of ['/login', '/auth/reset-password', '/share/t', '/brokers/t', '/v/t/units', '/careers/sales-consultant', '/rate/t']) {
      expect(isReturnOriginPath(path)).toBe(false);
      rememberReturnOrigin(path);
    }
    expect(getReturnOrigin()).toBeNull();
  });
});
