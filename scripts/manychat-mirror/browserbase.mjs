import { chromium } from 'playwright-core';
import { openSync, writeFileSync, closeSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

export function configuration(env = process.env) {
  // Same session/Context API structure as worker/src/portals/browserbase.ts.
  // Existing Browserbase project settings are supported; no project is created.
  const names = ['BROWSERBASE_API_KEY', 'BROWSERBASE_PROJECT_ID', 'MANYCHAT_BROWSERBASE_CONTEXT_ID'];
  const missing = names.filter(name => !env[name]);
  if (missing.length) throw new Error(`Missing Browserbase configuration: ${missing.join(', ')}. Use the existing authorized project and a ManyChat login Context.`);
  return { apiKey: env[names[0]], projectId: env[names[1]], contextId: env[names[2]] };
}

export class BrowserbaseConnection {
  constructor(config, request = fetch, connectBrowser = chromium.connectOverCDP.bind(chromium)) {
    this.config = config; this.request = request; this.connectBrowser = connectBrowser;
  }
  async api(path, method = 'GET', body) {
    let response;
    try {
      response = await this.request(`https://api.browserbase.com/v1/${path}`, {
        method, headers: { 'X-BB-API-Key': this.config.apiKey, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30000), redirect: 'error',
      });
    } catch { throw new Error('Browserbase request failed; check connectivity in its dashboard.'); }
    // Do not log vendor error bodies, credentials or connection URLs.
    if (!response.ok) throw new Error(`Browserbase request failed (HTTP ${response.status}).`);
    return response.json();
  }
  async connect({ persist = false, keepAlive = false } = {}) {
    const context = await this.api(`contexts/${encodeURIComponent(this.config.contextId)}`);
    if (context.projectId !== this.config.projectId) throw new Error('Browserbase Context belongs to another project.');
    // Contexts must not be used concurrently, even with different output folders.
    const lockName = createHash('sha256').update(`${this.config.projectId}:${this.config.contextId}`).digest('hex');
    this.lockPath = join(tmpdir(), `alkhoyool-manychat-context-${lockName}.lock`);
    try { this.lockFd = openSync(this.lockPath, 'wx', 0o600); }
    catch { throw new Error('Browserbase Context collector lock is held; inspect its owner.'); }
    writeFileSync(this.lockFd, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
    this.session = await this.api('sessions', 'POST', {
      projectId: this.config.projectId, timeout: 1200, keepAlive,
      browserSettings: { context: { id: this.config.contextId, persist },
        viewport: { width: 1440, height: 1000 }, solveCaptchas: false, recordSession: false, logSession: false },
      userMetadata: { application: 'alkhoyool-os', purpose: persist ? 'manychat-manual-login' : 'manychat-history-pilot' },
    });
    if (this.session.projectId !== this.config.projectId) throw new Error('Browserbase session project mismatch.');
    try { this.browser = await this.connectBrowser(this.session.connectUrl, { timeout: 30000 }); }
    catch { throw new Error('Cannot connect to Browserbase browser; connection URL was withheld.'); }
    return this.browser;
  }
  async close() {
    let releaseFailed = false;
    if (this.session?.id) {
      try { await this.api(`sessions/${encodeURIComponent(this.session.id)}`, 'POST', { status: 'REQUEST_RELEASE' }); }
      catch { releaseFailed = true; }
    }
    if (this.browser) { try { await this.browser.close(); } catch { /* bounded server timeout remains */ } }
    if (this.lockFd !== undefined) { closeSync(this.lockFd); this.lockFd = undefined; unlinkSync(this.lockPath); }
    if (releaseFailed) throw new Error('Browserbase session release unconfirmed; inspect dashboard. Server timeout is 20 minutes.');
  }
}
