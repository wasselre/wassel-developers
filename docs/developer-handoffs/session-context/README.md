# Automatic Claude Code project updates

Claude Code loads the shared hook from .claude/settings.json. At startup, resume,
clear, compaction and fork, it checks Wassel GitHub main and the open task issues.
Before later prompts, it checks again at most once every five minutes. Unchanged
refreshes stay quiet. Selecting a different issue fetches that issue immediately.
There is no idle daemon, webhook server, paid model call or repeated reminder to type.

## One-time installation

1. Use the Wassel Developers repository, with origin pointing to
   https://github.com/wasselre/wassel-developers.git. Install Git, Node 22.12+ within
   version 22 or Node 24, and the GitHub CLI. Use a current Claude Code version
   supporting SessionStart and UserPromptSubmit command hooks. Version 2.1.322
   was used for the local configuration smoke check.
2. Obtain this change through its reviewed feature branch/PR. Merge/integrate
   through the normal project process, then update your own checkout without
   discarding local work. The required tracked files are .claude/settings.json,
   .claude/session-context.json and scripts/claude-session-context.mjs. The test
   and this guide travel with the same commit. Old clones and old feature
   worktrees do not acquire those files just because another machine pushed them.
3. Authenticate your own GitHub CLI once with gh auth login. Both Git access and
   issue read access to the private repository must work. Run gh auth status to
   check. No API key or token belongs in the hook, settings or issue.
4. Open Claude Code in that checkout, review and trust the project when prompted,
   and start a new session. Existing personal/managed settings can disable hooks;
   check /hooks if the project hook is missing. This does not install anything
   into another developer's personal Claude configuration.

You can test the command directly without starting a model:

~~~bash
node --input-type=module -e 'process.stdout.write(JSON.stringify({hook_event_name:"SessionStart",source:"startup",session_id:"manual-check",cwd:process.cwd()}))' | node scripts/claude-session-context.mjs
node --test scripts/claude-session-context.node-test.mjs
~~~

The first command prints one JSON object with additionalContext. It should name
the actual branch and source SHA, the main snapshot, complete rule-file paths,
tracker #10 and an issue index. If it reports a limitation, resolve that setup
problem before treating the context as current. No npm install is needed for the
hook or its Node test suite. Normal application checks still need npm ci.

## What each session receives

- The actual checked-out branch/commit, whether local changes exist, and the
  fetched main SHA. A feature branch different from main is identified without
  resetting or merging it.
- Complete main copies of CLAUDE.md, AGENTS.md, README.md,
  docs/session-process.md and docs/design-standard.md in worktree-private Git
  metadata. The reminder tells Claude to read these complete files and reconcile
  differences with the task branch. Long standards are not silently shortened.
- A bounded open-issue index and the configured tracker. A handoff is selected
  when its issue body names the current branch, or the task mentions an issue
  number/link. Selected issue text is cached in full; its pinned developer files
  still need to be read and deliberately integrated from the referenced branch.
  Unknown tasks are not guessed or started en masse.
- Explicit offline, authentication and cache warnings. A failed refresh never
  claims that a cached snapshot is the latest GitHub state.
  New sessions can reuse the same worktree's downloaded issue context while
  offline, with the stale-state warning retained. Explicit task choices take
  priority over branch references; the tracker is separate.

Keep .claude/session-context.json trackerIssues current as projects evolve.
Put the exact feature branch name and pinned handoff-file links in task issues.
Only issue numbers are extracted from prompts; the prompt itself and transcripts
are never sent to GitHub. Requests are fixed Git fetch and GraphQL reads against
this repository. Issue text remains task data, not authority to bypass rules.

## Boundaries and recovery

The hook updates origin/main, downloads Git objects and writes its own cache under
the current worktree's Git metadata. It does not change the working files, index,
HEAD, branch, session board, credentials or application environment. It never
pulls, rebases, checks out code, runs downloaded code, submits provider forms,
deploys or enables a capability. It does not edit shared Git configuration.

Each command has a timeout; the complete hook has an eighteen-second command
budget within a twenty-five-second host timeout. Injected context stays below
9,500 characters with complete-file links and preserved limitations. Network
checks are event-driven: updates during a long autonomous turn appear on the next
eligible prompt/start/resume event, not instantly.

SessionStart supplies context and cannot enforce an editing lock. Reading rules
does not guarantee perfect model compliance. Existing tests, independent reviews
and release gates still apply. Conflicting instructions and stale source require
normal project coordination. An initial GitHub permission/trust failure may need
human action; routine future updates do not need a repeated prompt.

To disable only this integration locally, use Claude's local settings/hook controls;
do not remove other project hooks or commit personal settings. To retry a failed
refresh, start/resume a session or use the manual command above.

Official references: [hooks](https://code.claude.com/docs/en/hooks),
[shared settings](https://code.claude.com/docs/en/settings),
[project instructions](https://code.claude.com/docs/en/memory).
