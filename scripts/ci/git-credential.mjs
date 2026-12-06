#!/usr/bin/env node
/**
 * A git credential helper for the builds in Google Cloud (cloudbuild/checks.yaml, cloudbuild/chain-test.yaml,
 * docs/deployment.md). The trigger's checkout holds one commit; to read more of this repository from GitHub (main, for
 * the merge base the checks compare with; the release commit a lock names), git asks this helper, which asks Cloud Build
 * for a short-lived read-only token as the build's own identity (cloudbuild.repositories.accessReadToken on the
 * repository named by GIT_READ_REPOSITORY). The token goes to git on its standard input only: never on a command line,
 * in a file or in a log.
 *
 *   git config --local credential.helper ''
 *   git config --local --add credential.helper '!node /workspace/scripts/ci/git-credential.mjs'
 *   GIT_READ_REPOSITORY=projects/<project>/locations/<region>/connections/<connection>/repositories/<name>
 *
 * It answers only `get` for https://github.com, and says nothing for anything else, so git falls back to its own
 * behaviour (and fails) rather than sending this token elsewhere.
 */
import { fileURLToPath } from 'node:url';

const METADATA_TOKEN = 'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token';

/** The fields git sends on standard input (key=value lines). */
export function parseRequest(text) {
  const fields = {};
  for (const line of String(text).split('\n')) {
    const i = line.indexOf('=');
    if (i > 0) fields[line.slice(0, i)] = line.slice(i + 1).trim();
  }
  return fields;
}

/** Whether this helper may answer: a `get` for github.com over https, and nothing else. */
export const answers = (operation, request) => operation === 'get' && request.protocol === 'https' && request.host === 'github.com';

/** A read-only token for the repository, from Cloud Build, as the build's identity. */
export async function readToken(repository, fetchFn = fetch) {
  if (!/^projects\/[^/]+\/locations\/[^/]+\/connections\/[^/]+\/repositories\/[^/]+$/.test(repository ?? '')) {
    throw new Error('GIT_READ_REPOSITORY must name a Cloud Build repository (projects/…/repositories/<name>).');
  }
  const identity = await fetchFn(METADATA_TOKEN, { headers: { 'Metadata-Flavor': 'Google' } });
  if (!identity.ok) throw new Error(`The build's identity has no token (metadata server answered ${identity.status}).`);
  const { access_token: accessToken } = await identity.json();
  const answer = await fetchFn(`https://cloudbuild.googleapis.com/v2/${repository}:accessReadToken`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: '{}',
  });
  if (!answer.ok) throw new Error(`Cloud Build refused a read token for ${repository} (${answer.status}): the build's identity needs roles/cloudbuild.readTokenAccessor.`);
  const { token } = await answer.json();
  if (!token) throw new Error('Cloud Build answered without a token.');
  return token;
}

async function main(operation) {
  let input = '';
  for await (const chunk of process.stdin) input += chunk;
  const request = parseRequest(input);
  if (!answers(operation, request)) return;
  const token = await readToken(process.env.GIT_READ_REPOSITORY);
  process.stdout.write(`username=x-access-token\npassword=${token}\n`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv[2]).catch((error) => {
    // git shows a helper's standard error; the message never carries the token.
    console.error(`git-credential: ${error.message}`);
    process.exitCode = 1;
  });
}
