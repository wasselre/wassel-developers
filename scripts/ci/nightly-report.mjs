#!/usr/bin/env node
/**
 * Tells people when GitHub's nightly run of every screen check fails (coordinator, 7 Dec 2026, BW-3), with no service
 * beyond GitHub: job `nightly-report` of .github/workflows/ci.yml runs after the nightly run's other jobs.
 *   - a job failed or was stopped: it opens one issue titled TITLE, or comments on the one already open, naming the run
 *     and the jobs; GitHub notifies the repository's watchers;
 *   - every job passed or was skipped (main unchanged since the last full pass): it closes that issue, if open, saying
 *     which run passed.
 * That a nightly run did not happen at all no run can say: scripts/ship.mjs and scripts/fleet/release-test.mjs print a
 * warning when the last nightly run is older than 26 hours or failed (scripts/ci/githubChecks.mjs nightlyWarning).
 *
 * It uses the workflow's own token with `issues: write` on that job only.
 *
 *   GH_TOKEN=… GITHUB_REPOSITORY=owner/name RUN_URL=… NEEDS='{"choose":{"result":"success"},…}' node scripts/ci/nightly-report.mjs
 */
import { fileURLToPath } from 'node:url';

export const TITLE = 'Nightly screen checks failed';
const BOT = 'github-actions[bot]';

/** The jobs that did not pass: [{ name, result }]. `needs` is GitHub's `needs` context. */
export function notPassed(needs) {
  return Object.entries(needs ?? {}).map(([name, value]) => ({ name, result: value?.result })).filter(({ result }) => result === 'failure' || result === 'cancelled');
}

/**
 * Opens, updates or closes the one issue. `api(path, { method, body })` calls GitHub and returns the parsed answer.
 * Returns what it did: 'opened' | 'commented' | 'closed' | 'nothing'.
 */
export async function report({ needs, runUrl, date, api }) {
  const failed = notPassed(needs);
  const open = ((await api('issues?state=open&per_page=100')) ?? []).find((issue) => issue.title === TITLE && issue.user?.login === BOT && !issue.pull_request);
  if (failed.length) {
    const body = [
      `GitHub's nightly run of every screen check did not pass on ${date}: ${runUrl}`,
      '',
      ...failed.map(({ name, result }) => `- job \`${name}\`: ${result}`),
      '',
      'It holds no release (docs/deployment.md, "Checks on GitHub"). Open the run for each failed part\'s report; fix the screen check or the screen, then the next nightly run closes this issue.',
    ].join('\n');
    if (open) {
      await api(`issues/${open.number}/comments`, { method: 'POST', body: { body } });
      return 'commented';
    }
    await api('issues', { method: 'POST', body: { title: TITLE, body } });
    return 'opened';
  }
  if (open) {
    await api(`issues/${open.number}/comments`, { method: 'POST', body: { body: `The nightly run of ${date} passed: ${runUrl}. Closing.` } });
    await api(`issues/${open.number}`, { method: 'PATCH', body: { state: 'closed', state_reason: 'completed' } });
    return 'closed';
  }
  return 'nothing';
}

async function main() {
  const slug = process.env.GITHUB_REPOSITORY ?? '';
  const token = process.env.GH_TOKEN ?? '';
  const api = async (path, { method = 'GET', body } = {}) => {
    const response = await fetch(`https://api.github.com/repos/${slug}/${path}`, {
      method,
      headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${method} ${path.split('?')[0]}`);
    return response.status === 204 ? null : response.json();
  };
  const date = new Date().toLocaleString('en-GB', { timeZone: 'Asia/Riyadh', dateStyle: 'medium', timeStyle: 'short' });
  const done = await report({ needs: JSON.parse(process.env.NEEDS || '{}'), runUrl: process.env.RUN_URL ?? '', date: `${date} Riyadh`, api });
  console.log(`Nightly report: ${done} (issue "${TITLE}").`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
