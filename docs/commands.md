# Command reference

The commands behave the same on every platform. They are shell functions for pwsh, bash and zsh that call `node <repo>/bin/ignideck.mjs`. Developer commands pass their arguments through unchanged, except their own flags listed below.

## Management (`ignideck …`)

`workstation` is a backward-compatible alias: every command and option behaves the same.

| Command | Description |
|---|---|
| `install [options]` | Plan, then converge (idempotent). See `ignideck --help` for options |
| `doctor [--json] [--isolation-probe]` | Validates prerequisites, settings, profiles, shell, secret store, OmniRoute files and Claude Auto state. `--isolation-probe` runs the routed isolation probe against the real Claude Code and records the result that routed execution requires |
| `status [--json]` | Installation summary, last run, gateway state, Claude Auto runs |
| `update [--apply]` | Drift between `ignideck.lock.json` and this machine; `--apply` re-pins (backed up) |
| `repair` | Re-runs the installation and regenerates managed files (`--force`) |
| `export [--out <dir>]` | Sanitized snapshot of this machine's Claude Code configuration |
| `secrets import --secrets-file <f>` | Moves keys into the OS secret store; connects providers if the gateway is running |
| `secrets rotate <inference\|read\|GEMINI_API_KEY\|…> [--reason compromise]` | Rotates a credential (at most once per 24 h unless compromised) |
| `secrets list \| copy <name> \| delete <name>` | Names only / copy to clipboard / delete |
| `rollback [--run <id>]` | Restores the files changed by an installation run |
| `uninstall [--purge] [--purge-volumes]` | Removes what Ignideck added. Secrets, state and backups are kept unless purged; the Docker volume is removed only with `--purge-volumes` |
| `migrate --from-legacy [--dry-run] [--yes]` | Adopts the legacy Windows installation ([migration](migration.md)) |
| `protect list \| add <pattern> \| remove <pattern>` | Machine-local protected-workspace patterns (case-insensitive, at least 3 characters). A workspace whose path or origin URL contains one is locked to native-only. `list` also shows the legacy module's names (read-only) |
| `omniroute init\|start\|stop\|status\|health\|models\|dashboard\|admin <bootstrap\|profiles>` | Gateway management |
| `graph-refresh [--path <repo>] [--force]` | Graphify refresh (exit 0 ok, 1 failed and previous graph kept, 2 busy) |
| `version` | Versions |

## Claude Code

| Command | Description |
|---|---|
| `claude-native [args]` | The real `claude`, unchanged |
| `claude-fast` | No plugins |
| `claude-dev` | Ponytail and Agent Skills, with the Ponytail status line |
| `claude-arch` / `claude-qa` | Agent Skills |
| `claude-improve` | Task Observer and Claude Code Setup; observe and propose, manual permission mode |
| `claude-graph-refresh` | Same as `ignideck graph-refresh` |

Don't pass a second `--settings` or `--permission-mode` to a profile command: it may replace the profile's value.

## Claude Auto

```text
claude-auto [--task "<text>"] [--yes] [--apply] [claude args]        native Claude Code with checkpoints
claude-auto-status [<run>] [--milestone "<text>"] [--task "<text>"] [--json] | claude-auto-status --all
claude-auto-resume [<run>] [--yes] [--print] | --apply | --revert
claude-auto-native [<run>] [--apply | --discard-routed] [--fresh] [claude args]
claude-auto-policy [native-only|confirm-fallback|public-fallback] [--path <dir>] [--combo <profile>] [--auto-continue]
claude-routed <profile> [--yes] [--apply] [claude args]               policy-gated, isolated, patch-based
```

| Policy | Behaviour |
|---|---|
| `native-only` | Default for every unclassified workspace, and forced for protected names. No routed traffic; `claude-routed` is refused |
| `confirm-fallback` | Handoff only after explicit approval at handoff time (prompt, or `claude-auto-resume <id> --yes`) |
| `public-fallback` | Approved public or synthetic code. Handoff on `claude-auto --yes` (per run) or a user resume; `--auto-continue` pre-authorizes one automatic continuation |

Recovery states: `blocked-policy`, `blocked-platform`, `blocked-capacity`, `awaiting-authorization`, `routed-running`, `routed-done`, `routed-failed`, `routed-interrupted`, `routed-applied`, `routed-reverted`, `patch-conflict`, `native-recovery`, `native-recovered`, `native-recovery-failed:<class>`.

## OmniRoute

| Command | Description |
|---|---|
| `omni-start` / `omni-stop` | Starts the gateway (with runtime isolation checks) / removes the containers (the data volume is kept) |
| `omni-status` / `omni-health` | Containers, allowlist and providers / health and anonymous rejection |
| `omni-models` | What the routed key may call |
| `omni-dashboard` | Opens the dashboard in the browser |
| `omni-admin bootstrap\|profiles` | Re-applies hardening / routing profiles (models are checked, never substituted) |
| `omni-credential inference\|read` | Mints a missing credential into the secret store |

Routing profiles: `coding-premium`, `coding-balanced` (default), `coding-fast`, `reasoning-deep`, `context-large`, `budget-conscious`, `high-availability`.
