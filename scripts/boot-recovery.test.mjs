import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const script = /<script>\s*([\s\S]*?)\s*<\/script>/.exec(html)[1];
const entry = 'https://app.invalid/assets/app-first.js';
const missing = 'https://app.invalid/assets/route-old.js';
const flush = () => new Promise(setImmediate);

function browser({ storage = new Map(), src = entry, booting = true, storageBlocked = false, fetchAsset } = {}) {
  const listeners = new Map();
  const retry = { disabled: false, onclick: null };
  const root = { innerHTML: '' };
  const location = { href: 'https://app.invalid/m/campaigns?project=sample#details', origin: 'https://app.invalid', pathname: '/m/campaigns', reload: vi.fn() };
  const fetch = fetchAsset ?? vi.fn(async () => ({ ok: false }));
  const document = {
    querySelector: () => ({ src }),
    getElementById: id => {
      if (id === 'root') return root;
      if (id === 'app-boot-loader') return booting ? {} : null;
      if (id === 'app-boot-retry') return retry;
      return null;
    },
  };
  const sessionStorage = {
    getItem: key => { if (storageBlocked) throw new Error('storage unavailable'); return storage.get(key) ?? null; },
    setItem: (key, value) => storage.set(key, value),
    removeItem: key => storage.delete(key),
  };
  vm.runInNewContext(script, {
    window: { addEventListener: (name, listener) => listeners.set(name, listener) },
    document, location, sessionStorage, fetch, URL, AbortController, setTimeout, clearTimeout,
  });
  const emit = (name, event) => listeners.get(name)({ preventDefault: vi.fn(), ...event });
  return { emit, location, fetch, root, retry, storage };
}

afterEach(() => vi.useRealTimers());

describe('early app recovery', () => {
  it('recovers an entry dependency evaluation failure before React can mount', async () => {
    const app = browser();
    app.emit('error', { filename: missing, message: 'RequireMarketingWorkspace is not defined' });
    await flush();
    expect(app.fetch).toHaveBeenCalledWith(missing, expect.objectContaining({ cache: 'reload' }));
    expect(app.location.reload).toHaveBeenCalledOnce();
    expect(app.location.href).toBe('https://app.invalid/m/campaigns?project=sample#details');
  });

  it('deduplicates resource and preload errors and exposes a retry after the next load fails', async () => {
    const app = browser();
    app.emit('error', { target: { tagName: 'SCRIPT', src: missing } });
    app.emit('vite:preloadError', { payload: new Error(`Failed to fetch dynamically imported module: ${missing}`) });
    await flush();
    expect(app.location.reload).toHaveBeenCalledOnce();
    const repeated = browser({ storage: app.storage });
    repeated.emit('error', { target: { tagName: 'SCRIPT', src: missing } });
    await flush();
    expect(repeated.location.reload).not.toHaveBeenCalled();
    expect(repeated.root.innerHTML).toContain('role="alert"');
    expect(repeated.root.innerHTML).toContain('إعادة المحاولة');
    expect(repeated.root.innerHTML).toContain('Retry');
    repeated.retry.onclick();
    await flush();
    expect(repeated.retry.disabled).toBe(true);
    expect(repeated.location.reload).toHaveBeenCalledOnce();
    expect(repeated.storage.has('app_boot_recovered')).toBe(false);
  });

  it('lets a new entry build recover after a previous build used its attempt', async () => {
    const storage = new Map([['app_boot_recovered', entry]]);
    const app = browser({ storage, src: 'https://app.invalid/assets/app-second.js' });
    app.emit('vite:preloadError', { payload: new Error(`Failed to fetch dynamically imported module: ${missing}`) });
    await flush();
    expect(app.location.reload).toHaveBeenCalledOnce();
  });

  it('handles lazy import rejections after the app mounts', async () => {
    const app = browser({ booting: false });
    app.emit('unhandledrejection', { reason: new TypeError(`Failed to fetch dynamically imported module: ${missing}`) });
    await flush();
    expect(app.location.reload).toHaveBeenCalledOnce();
  });

  it('leaves ordinary runtime errors and external scripts to their own handlers', async () => {
    const app = browser({ booting: false });
    app.emit('error', { filename: missing, message: 'ordinary runtime error' });
    app.emit('error', { target: { tagName: 'SCRIPT', src: 'https://outside.invalid/assets/widget.js' } });
    app.emit('unhandledrejection', { reason: new Error('Permission denied') });
    await flush();
    expect(app.fetch).not.toHaveBeenCalled();
    expect(app.location.reload).not.toHaveBeenCalled();
  });

  it('leaves explicit external and non-app module failures unsuppressed', async () => {
    const app = browser({ booting: false });
    const preventDefault = vi.fn();
    for (const url of ['https://outside.invalid/assets/widget.js', 'https://app.invalid/vendor/widget.js']) {
      app.emit('unhandledrejection', { reason: new TypeError(`Failed to fetch dynamically imported module: ${url}`), preventDefault });
      app.emit('vite:preloadError', { payload: new Error(`Failed to fetch dynamically imported module: ${url}`), preventDefault });
    }
    await flush();
    expect(preventDefault).not.toHaveBeenCalled();
    expect(app.fetch).not.toHaveBeenCalled();
    expect(app.location.reload).not.toHaveBeenCalled();
    expect(app.storage.has('app_boot_recovered')).toBe(false);
  });

  it('recovers Safari import failures without a module URL', async () => {
    const app = browser({ booting: false });
    app.emit('unhandledrejection', { reason: new TypeError('Importing a module script failed.') });
    await flush();
    expect(app.fetch).not.toHaveBeenCalled();
    expect(app.location.reload).toHaveBeenCalledOnce();
  });

  it('offers manual retry when storage is unavailable', async () => {
    const app = browser({ storageBlocked: true });
    app.emit('error', { filename: missing });
    await flush();
    expect(app.location.reload).not.toHaveBeenCalled();
    expect(app.root.innerHTML).toContain('app-boot-retry');
    app.retry.onclick();
    await flush();
    expect(app.location.reload).toHaveBeenCalledOnce();
  });

  it('bounds a stalled cache refresh before reloading', async () => {
    vi.useFakeTimers();
    const fetchAsset = vi.fn((url, options) => new Promise((resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(new Error('aborted')));
    }));
    const app = browser({ fetchAsset });
    app.emit('error', { filename: missing });
    await vi.advanceTimersByTimeAsync(5000);
    expect(app.location.reload).toHaveBeenCalledOnce();
  });
});
