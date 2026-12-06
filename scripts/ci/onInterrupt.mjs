/**
 * Clean-up that must run when a release command is stopped (Ctrl-C, a closed terminal, an agent's command time limit):
 * scripts/ship.mjs and scripts/fleet/release-test.mjs delete their temporary check branch, and release-test gives back
 * a release lock it took before anything was applied. Each task is synchronous and runs once, newest first. A process
 * killed outright (SIGKILL) runs nothing: run these commands in the background and wait for them (docs/deployment.md).
 */
const tasks = new Set();
let installed = false;

export function runInterruptTasks(log = console.error) {
  for (const task of [...tasks].reverse()) {
    tasks.delete(task);
    try { task(); } catch (error) { log(`(clean-up after the stop failed: ${error.message})`); }
  }
}

/** Registers `task`; returns a function that unregisters it once the work it cleans up is done. */
export function onInterrupt(task) {
  if (!installed) {
    installed = true;
    for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) {
      process.on(signal, () => {
        console.error(`\nStopped (${signal}); cleaning up.`);
        runInterruptTasks();
        process.exit(code);
      });
    }
  }
  tasks.add(task);
  return () => tasks.delete(task);
}
