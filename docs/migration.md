# Migration

## From claude-workstation to Ignideck

Run `git pull`, then `ignideck repair` (or `node bin/workstation.mjs repair` before the new shell commands exist), and open a new shell.

| Identifier | Before | Now | Compatibility |
|---|---|---|---|
| CLI | `workstation` | `ignideck` | `workstation` stays as an alias. Shell functions generated earlier keep working |
| Manifest and lock | `workstation.config.json`, `workstation.lock.json` | `ignideck.config.json`, `ignideck.lock.json` | The old names are read when the new file is absent. Schema 1 manifests are upgraded (model strategy off; customised names and markers kept) |
| Environment variables | `WORKSTATION_*` | `IGNIDECK_*` | Both work; `IGNIDECK_*` wins |
| Data directory | `…/claude-workstation` | `…/ignideck` | An existing old directory is **used in place**, never moved or copied: backups, ownership records, checkpoints and generated files hold absolute paths. If both exist, the new one is used and `doctor` warns |
| Shell rc block | `# >>> claude-workstation >>>` | `# >>> ignideck >>>` | Replaced on install. Function files are now `ignideck.ps1`/`.sh`; the old ones are removed once no rc file sources them |
| Keychain / Secret Service item | service `claude-workstation` | service `ignideck` | Old items are still read. New writes use the new service; `secrets delete` removes both. DPAPI and vault stores are files in the data directory and do not change |
| Install state | schema 2 | schema 3 | Records that an existing machine has not opted in to the model strategy |

The `claude-*` and `omni-*` commands, the Docker project, container and volume names, routed key names and Claude Auto run data are unchanged.

To move to the new data directory name, which is optional: `ignideck uninstall`, rename or remove the old directory yourself, then install again. This creates new gateway secrets unless you carry the secret store over.

Rolling back to a pre-rename checkout after `repair` is not supported in place: run `ignideck rollback` first.

## From the legacy Windows installation (same machine)

The legacy installation consists of these parts:

- PowerShell modules under `~/.claude/tools/{omniroute,claude-auto}`
- `~/.claude/scripts/claude-profiles.ps1`, loaded from the PowerShell profile
- `omniroute.env` and DPAPI `keys/*.clixml`
- Claude Auto state under `~/.claude/state/claude-auto`

By default Ignideck detects it and leaves it alone:

- The OmniRoute component reports `legacy install ... left untouched`.
- The pwsh shell block is not added while the legacy profile line is present.
- The plugin marketplaces already registered from GitHub are kept as they are. They are reported as an unpinned legacy source.

To adopt the legacy installation:

```powershell
ignideck migrate --from-legacy --dry-run    # shows the plan
ignideck migrate --from-legacy --yes
```

The migration does the following:

1. Copies the four gateway secrets from `omniroute.env`, and the routed and read credentials, into the Ignideck secret store. All of this stays DPAPI for the same Windows user.
2. Merges the Claude Auto workspace policies into the Ignideck state. Run history is not migrated.
   It also copies the legacy module's protected-workspace names into the machine-local config (`<data>/config/local.json`). They are never written to the repository. Until you migrate, Ignideck already honours those names by reading the legacy module (read-only). An unreadable list fails closed: every workspace is treated as protected.
3. Runs an installation with `--migrate-legacy`. That run generates the compose project with the same project name, `omniroute`, so the existing data volume and its provider connections are reused. It also comments out the legacy profile line and adds the Ignideck block.

The legacy files are not deleted. To roll back:

1. `ignideck rollback` restores the profile and the settings.
2. If needed, remove the `# disabled by ignideck migration:` prefix from the profile line.
3. `omni-stop` (Ignideck), then start the legacy `omni-start`. The volume is shared.

Recreating the containers from the new compose file keeps the volume (`down` never uses `-v`).

> This migration has been tested with synthetic fixtures only (`test/unit/migration.test.mjs`: dry run, apply, legacy files byte-identical afterwards, secrets never printed, rollback, re-run). It has not been run against a real legacy installation.

## To a new machine

1. Install the prerequisites ([installation](installation.md)).
2. Clone the repository and run the bootstrap with a fresh secrets file.
3. Run `claude auth login`.
4. Run `ignideck omniroute init`. It creates new credentials, a new volume and new connections. Nothing is copied from the old machine.
5. Add your protected names again: `ignideck protect add <name>` (they are machine-local and never exported).
6. Classify your workspaces again: `claude-auto-policy public-fallback --path <repo>` for public or synthetic code only. Everything else stays native-only.
7. Reinstall any private user skills from your own copy: `ignideck install --skills-source <dir>`.

## Updates

1. `git pull`, and review the diff of `ignideck.lock.json` and `ignideck.config.json`.
2. `ignideck update` shows the drift between the lock and this machine and changes nothing.
3. `ignideck update --apply` takes a backup, re-pins the tools that differ (uv tools, Task Observer, marketplaces) and re-renders the generated files. Claude Code itself is never upgraded automatically: use its official installer.
4. To revert: check out the previous lock and run `ignideck update --apply` again.

The OmniRoute image digest changes only together with a new audit. After the update, run `omni-stop` and then `omni-start`. Isolation is verified again at start.

## Configuration schema migrations

`ignideck.config.json` carries `schemaVersion`, and `src/core/config.mjs#configMigrations` upgrades older manifests one version at a time. A manifest newer than the code is refused. Install state (`state/install-state.json`) has its own migrations (`stateMigrations`).
