# Architecture

## Layers

```
bootstrap/install.ps1 | install.sh       thin: check Git + Node, then hand over (no sudo, no policy changes)
        │
bin/ignideck.mjs                      unified CLI; `run <cmd>` dispatches the developer commands
        │
src/installer/engine.mjs                 plan → dry-run | apply (journal + backup) → validate → report
src/installer/ops.mjs                    status, update (lock drift), export, secrets, migrate
        │
src/components/*                         prerequisites, secrets, claude-code, plugins, graphify, spec-kit,
                                         task-observer, user-skills, omniroute, claude-auto, shell
        │
src/claude-auto/*                        state (checkpoints, journal, classification), workspace (policy,
                                         sanitized copy), engine (invoke, handoff, routed, patch), commands,
                                         hook.mjs, probe.mjs (isolation probe), mock-anthropic.mjs
        │
src/core/*  src/secrets/*                platform adapters: paths, permissions, locks, atomic writes, processes,
                                         redaction, settings merge, secret backends
```

The business logic has a single Node implementation. Platform differences sit behind small adapters:

| Concern | Windows | macOS | Linux |
|---|---|---|---|
| Data directory | `%LOCALAPPDATA%\ignideck` | `~/Library/Application Support/ignideck` | `$XDG_DATA_HOME/ignideck` |
| Owner-only permissions | `icacls` ACL for the user SID, inheritance removed | `chmod 700/600` | `chmod 700/600` |
| Secret store | DPAPI (CurrentUser) through PowerShell SecureString | Keychain (`security -i`, hex over stdin) | Secret Service (`secret-tool`, stdin) |
| Fallback secret store | — | vault (opt-in) | vault (opt-in, for headless machines) |
| Shell integration | pwsh profile (`$PROFILE.CurrentUserCurrentHost`) | zsh, bash (and pwsh if present) | bash, zsh (and pwsh if present) |
| Executables | PATHEXT and App Execution Alias aware; `.cmd` shims resolved to their script | PATH | PATH |
| Locks | `mkdir` lock with owner pid and host; stale and delete-pending aware | same | same |
| Browser | `explorer.exe <url>` | `open` | `xdg-open` |
| Docker | Docker Desktop | Docker Desktop | Docker Engine or Desktop |

### Why Node and not PowerShell everywhere

The validated Claude Auto and OmniRoute modules were written in PowerShell. PowerShell 7 runs on Unix, but it isn't installed by default on Linux or macOS. The legacy modules also depend on Windows-only primitives: named mutexes in the `Local\` namespace, DPAPI through `Export-Clixml`, and `icacls`. Their hook was already Node, because a pwsh hook can be killed before it finishes. Porting the logic to Node gives one implementation on every platform, with the same state files, states and flags. The legacy PowerShell files are left untouched on the source machine, so they still work as a rollback.

## Installer model

Each component returns steps of the form `{ id, title, network, check(), apply() }`.

- `check()` never writes. It returns `needed`, `detail`, and optionally a `manual` step or a `blocker`.
- Dry run evaluates every check and prints the plan. Offline mode defers steps that need the network.
- Apply takes the install lock (a concurrent run fails fast), opens a backup session, and runs the needed steps. The completed step ids are journaled after each step in `state/install-state.json`.
- When a step fails, everything this run backed up is restored and the run is marked `rolled-back`. With `--no-rollback`, the partial state is kept and `--resume` continues it.
- Files are written through `writeManaged`: back up first, then an atomic write, then record the SHA-256 hash as owned. Files changed outside Ignideck are not overwritten without `--force`.
- `settings.json` is merged at leaf level. User values win. Every leaf Ignideck adds is recorded, so `uninstall` removes only leaves whose value is still exactly what was written.

## Claude Auto

States, the handoff order and the isolation flags are unchanged from the validated implementation:

1. A native run uses the real `claude`, with per-run hooks injected through `--settings`. The hook writes atomic, redacted event files, and `state.sync` folds them into `checkpoint.json` under a lock.
2. `StopFailure` is only a notification. After the native process ends, the classification decides what happens next. Only `subscription_exhausted` leads to a handoff.
3. The handoff runs these steps in order:
   1. persist the checkpoint
   2. live workspace policy
   3. **platform gate**: a passed isolation probe for this OS, CPU architecture and installed Claude Code version; a platform outside `validatedPlatforms` also needs owner opt-in. `claude-routed` uses the same gate, and it is checked again immediately before the routed session starts
   4. **Claude Code isolation flags present**
   5. OmniRoute capacity, checked without spending inference
   6. authorization
   7. a fresh routed session in a sanitized copy, with an isolated config dir, `--restricted`, an empty MCP config, no slash commands, and only the Read/Edit/Write/Glob/Grep tools
   8. the result becomes a patch
4. The patch is applied once, with `git apply --check` first, and can be reverted. It is never applied automatically after a failed or interrupted routed session, when uncertain operations remain, or when it touches secret-like paths.
5. The return to native is triggered by the user. It is refused while a child is alive or routed changes are unapplied, and it resumes the last native session with a sanitized handoff document.

Steps 3 and 4 are new. They keep routed execution off wherever the isolation hasn't been probed for the current runtime.

### Hook journal

Each hook call writes one file, `runs/<id>/events/<name>.json`: it is flushed under a temporary name and then renamed into place. The name is the event's identity and is never reused. `state.sync` guarantees:

- **Acknowledgement per file.** A file's name is added to `acked` in the same atomic checkpoint write as its effects. Only acknowledged files are deleted. Filename order decides nothing, so late and out-of-order events are processed.
- **Crashes and concurrency.** One run lock covers reading, writing and cleanup. If the process dies before the write, every file is processed again. If it dies after the write, the acknowledged files are only deleted. A published record's effects are persisted once; this is not exactly-once delivery from Claude Code to the checkpoint.
- **Compaction.** An acknowledgement is dropped once its file is gone, so `acked` holds at most the files of the last pass plus those that could not be deleted. The history of completed tool ids is limited to 200, with the time of the newest forgotten completion (`confirmedFloor`). A tool start that is not newer than that is never pending again: if it can modify something, it is reported as uncertain until its completion arrives.
- **Event order.** Event times decide, so an older event does not replace a newer last confirmation, last failure or session state. A completion settles its tool call even when it is processed before the start, and an interrupted mutating call stays uncertain.
- **Fail closed.** A malformed or unreadable record, an unpublished temporary file with no running writer, a `hook-errors.log` or a missing journal directory is listed in `journalFaults` (see `claude-auto-status` and the handoff document). While the list is not empty, there is no pre-authorized automatic handoff and no automatic patch application; explicit approval still works. The files are kept. The list is recomputed on every `sync`: a record that becomes readable is applied, and a fault clears when its cause is gone. After checking the workspace, you can remove the file concerned.
- **Existing checkpoints** keep `schema: 1`; the new fields are added on the first `sync`. Journal files left at or below the old `lastEvent` mark are applied again, which does not repeat their effects, except that `toolCount` can count a call twice when more than 200 completions separate it from the end of the history.

## OmniRoute

The compose file is generated from the manifest and the lock: digest-pinned image, `read_only`, `cap_drop: ALL`, `no-new-privileges`, an internal network, `dns: 127.0.0.1`, call logs in tmpfs, and the gate as the only container on the outer network, publishing `127.0.0.1:20128`.

`omni-start` materializes the environment file from the secret store, starts the containers, deletes the file, waits for health, and then runs `verifyIsolation`:

- the port is published on loopback only
- `omniroute` is attached to the internal network only, and that network is internal
- a direct TCP connection to 1.1.1.1:443 from `omniroute` fails
- the gate refuses `CONNECT example.com:443`

If any check fails, the containers are stopped and the error is reported. Controls are never weakened silently.

Admin scripts run inside the container (`docker exec -i`, script on stdin). Their configuration payload, and the provider keys during import, are embedded in that stdin script.
