# Ignideck — instructions for Claude Code

Reproducible Claude Code workstation: a Node.js installer and CLI, thin platform adapters, an OmniRoute gateway and Claude Auto.

## Architecture (read docs/architecture.md before larger changes)

- `bin/ignideck.mjs`: CLI entry point. Developer commands go through `ignideck run <cmd>`. `bin/workstation.mjs` is the compatibility alias.
- Pre-rename identifiers (`claude-workstation`, `WORKSTATION_*`) exist only for compatibility (docs/migration.md). Native model aliases never reach routed sessions (`engine.mjs#routedEnv`).
- `src/core/`: platform paths, atomic writes, locks, backups, redaction, config/lock loading and validation, settings merge.
- `src/secrets/`: secret backends (DPAPI, Keychain, Secret Service, encrypted vault) and the import from an env file.
- `src/components/`: installable components. Each one exposes `plan(ctx)` (idempotent steps with `check`/`apply`), `doctor(ctx)` and, optionally, `uninstall(ctx)`.
- `src/claude-auto/`: Node port of the validated PowerShell Claude Auto (state, workspace policy, engine, commands, hook, isolation probe).
- `src/installer/`: engine (plan, journal, backup, rollback, report) and operations (update, export, secrets, migrate).
- `assets/`: templates rendered at install time (Claude profiles, OmniRoute gate and admin scripts).
- `ignideck.config.json` is the declarative manifest. `ignideck.lock.json` holds the pinned upstream versions.

## Rules

- All code, comments, docs, messages and commits are in English.
- No npm dependencies. Use the Node standard library only (Node 20.10+).
- One implementation of each piece of business logic, in Node. Platform differences go in thin adapters (`fsx.secureDir`, the secret backends, `shell.mjs`, `proc.resolveExe`).
- Never print, log, or pass secrets as process arguments. Use stdin or the child process's environment. Run anything user-visible through `log`/`clean`.
- Never weaken a security invariant to make a platform work. `validateConfig` enforces them; when a control can't be enforced, disable the feature on that platform.
- Never hard-code personal paths or names. `npm run scan` fails on the OS user name, home paths and the git e-mail. The one exception is the maintainer's authorized public address, allowlisted exactly in `scripts/secret-scan.mjs`; don't add others without the owner's authorization.
- Changing the lock means a new audit. Never let a script upgrade a pinned dependency silently.
- The real `claude` executable and its login are never replaced, wrapped as `claude`, or read.

## Required validation before finishing a change

```bash
npm run check && npm test && npm run scan
```

Run the opt-in integration tests (`test/integration/`) when you touch OmniRoute generation or routed isolation. When reporting results, keep three things apart: mocked tests, real execution, and static checks.
