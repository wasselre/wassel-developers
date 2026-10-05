import { guardedFetch } from '../../src/lib/isolation/network.js';

const marker = Symbol.for('alkhoyool.fetch-isolation');
const state = globalThis as typeof globalThis & { [marker]?: boolean };
if (!state[marker]) {
  globalThis.fetch = guardedFetch(globalThis.fetch.bind(globalThis), process.env.APP_URL);
  state[marker] = true;
}
