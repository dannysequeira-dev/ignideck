# The assisted handoff (Claude Auto)

Claude Auto runs native Claude Code first and records checkpoints. When the native session hits a **confirmed
subscription usage limit**, it can offer to continue the task in a separate, isolated routed session. This handoff
is **assisted, not transparent**: you see each step, it needs your approval unless you pre-authorized it, and the
routed result arrives as a patch for you to review.

## When a handoff is considered

Only for `subscription_exhausted`, a failure the hooks classify from Claude Code's usage-limit message. Rate limits,
context or output limits, authentication and billing errors never hand off. Claude Auto prints a hint for each and stops.

Interactive sessions: after the usage-limit message, **end the session yourself with `/exit`**. Claude Auto continues
only once the native process has exited. It never kills a session that is still running a tool.

> A real subscription exhaustion has not been observed during validation. The limit messages come from documented and observed wording, and they're exercised with a mock.

## The steps, in order

1. **Checkpoint.** The run's state, git status and any operations with uncertain outcomes are saved
   (`claude-auto-status <run>`).
2. **Policy, read live.** `native-only` (the default for every unclassified workspace and every protected name) stops
   here with `blocked-policy`.
3. **Platform and isolation.** A passed isolation probe must be recorded for the current OS, CPU architecture and installed Claude Code version. A platform other than the manifest's validated ones (Windows x64) also needs the owner opt-in. The installed Claude Code must also expose the isolation flags. Otherwise: `blocked-platform`. The probe gate is checked again just before the routed session starts. Run `ignideck doctor --isolation-probe`, then `claude-auto-resume <run>`. See [known limitations](known-limitations.md).
4. **Capacity.** The gateway must be running and the profile's providers connected. Otherwise: `blocked-capacity`
   (`claude-auto-resume <run>` retries later).
5. **Sanitized handoff document.** It contains the task, milestones, repository state and uncertain operations. It
   never contains the previous conversation, credentials or private configuration, and commands are withheld.
6. **Authorization.**
   - `confirm-fallback`: you approve at handoff time, either at the prompt or with `claude-auto-resume <run> --yes`. A `--yes` given when the run started does **not** count.
   - `public-fallback`: `claude-auto --yes` pre-authorizes this run, or you resume yourself. `--auto-continue` on the
     policy allows **one** automatic continuation per run, and only when there are no uncertain operations.
   - Without authorization: `awaiting-authorization`. Nothing was sent.
7. **Isolated routed session.** A fresh Claude Code process runs on a sanitized copy of the tracked files, with its own config
   directory and `ANTHROPIC_API_KEY`/`CLAUDE_CODE_OAUTH_TOKEN` removed. It is restricted to `Read, Edit, Write, Glob,
   Grep` (no shell, web, MCP, agents or slash commands) and talks only to the local gateway.
8. **Patch.** The routed changes become a patch. It is applied automatically only if you passed `--apply` (or the run
   was a pre-authorized automatic continuation) **and** the session finished cleanly, left no uncertain operations
   and touched no secret-like paths. Otherwise it waits for `claude-auto-resume <run> --apply`.
   `claude-auto-resume <run> --revert` undoes an applied patch. Nothing is ever staged or committed.

## Returning to native

When your native limit resets, run `claude-auto-native <run>`. It resumes the native session with a handoff
describing what happened meanwhile. It refuses while routed changes are unapplied, unless you pass `--apply` or `--discard-routed`.

## What to expect

- Different models, fewer tools, smaller quotas: see [providers](providers.md). Verify routed work natively, for
  example by running the tests, before you rely on it.
- No automatic switching back and forth. Each direction is a command you run.
- `--resume` of an earlier direct `claude-routed` run isn't supported.
