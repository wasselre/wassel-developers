/**
 * The two switches of the release flow (docs/deployment.md, "Checks on GitHub"; docs/session-process.md). Each is
 * flipped by a commit to main, so every session follows the new setting once its worktree has that commit. Flip one
 * only after telling the coordinating session, which tells every session at once; flip SHARED_LOCK only while no
 * release is running.
 */

/**
 * true (owner decision, 7 Dec 2026: "GitHub does all the checks"): scripts/ship.mjs and scripts/fleet/release-test.mjs
 * wait for GitHub's checks on the exact commit before pushing main or applying (scripts/ci/githubChecks.mjs), with the
 * light local checks meanwhile. --local runs them on this computer instead (ship: verify.mjs; a locked release:
 * verify.mjs --full), and both tools do that by themselves, with a loud notice, when GitHub refuses to run (billing).
 * false: this computer by default, as before 7 Dec 2026, and --cloud for GitHub.
 */
export const CLOUD_CHECKS_BY_DEFAULT = true;

/**
 * false: `node scripts/session.mjs lock`/`unlock` and ship use this computer's lock folder only (app-sessions/.release.lock),
 * as before 6 Dec 2026. true: also the shared lock db-release/test on GitHub, which every computer and Google Cloud see.
 * scripts/fleet/release-test.mjs always takes the shared lock as well, because its apply runs in Google Cloud.
 * On since 6 Dec 2026: the owner opened the test company's apply from Google Cloud to every session, and the coordinating
 * session turned the shared lock on for everyone. Every tool still checks this computer's folder first, so a release
 * that took the folder alone (an older session.mjs) is still respected.
 */
export const SHARED_LOCK = true;

/** Whether this run's checks run on GitHub: --cloud, --local, or the default above. */
export function checksInCloud({ cloud = false, local = false } = {}, byDefault = CLOUD_CHECKS_BY_DEFAULT) {
  if (cloud && local) throw new Error('--cloud and --local each choose where the checks run; give one.');
  return cloud || (byDefault && !local);
}
