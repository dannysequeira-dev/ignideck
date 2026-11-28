# Known limitations

## Test evidence by platform

Evidence classes: **mocked** (test double for Claude Code, mock OmniRoute, guarded test secret store), **container**
(distro containers without D-Bus or a keyring), **real** (real OS facilities and real upstream tools on a physical machine).

| Area | Windows 11 x64 | Linux x64 | Windows arm64, Linux arm64, macOS x64/arm64 |
|---|---|---|---|
| Unit and end-to-end suite | **Mocked, executed**: 90/90 (2026-11-27) | **Container, executed** for an earlier pre-release build only: Debian bookworm (Node 22), Arch (Node 26). **Not run on the current code** | CI matrix defined, **not yet executed** (it runs after a push) |
| Clean installation (`test/integration/fresh-install.test.mjs`) | **Real, executed** in an isolated process-level sandbox: bootstrap, simulated interruption + resume, idempotency, configuration preservation, real DPAPI import and redaction, plugin installs through the real Claude Code CLI, uv/PyPI tools, Task Observer, OmniRoute provisioning, update, repair + rollback, uninstall. **Not on a clean VM**: Windows Sandbox and Hyper-V are unavailable on the validation machine (Windows 11 Home) | not executed | not executed |
| Fail-closed gates (`scripts/ci-platform-gates.mjs`) | **Real, executed**: DPAPI round trip; routed allowed only on the validated platform with the isolation flags present | CI defined (runner and containers: must refuse without a keyring) | CI defined, not yet executed |
| Secret backend | **Real DPAPI** | Vault executed (container); Secret Service **not executed** | Keychain **not executed** |
| OmniRoute runtime isolation (Docker) | **Real, executed**: loopback, internal network, egress blocked, gate refusal, anonymous 401 | CI job defined, not yet executed | not executed |
| OmniRoute provider provisioning | **Real gateway, synthetic keys**: `POST /api/providers` created all three connections (201) and the connection test answered 200, so that test does **not** prove a key is valid. The model catalogue could not be read without real keys | not executed | not executed |
| Routed isolation probe with real Claude Code | **Real, executed** (Claude Code 2.1.332, mock model, 2026-11-27): 0 leaks, only the allowed tools offered, forbidden calls refused, every native alias mapped to the profile; the control run fails | not executed | not executed |
| Real providers (inference) | **Not executed** with this codebase; the bounded opt-in workflow has not been run | — | — |
| Legacy migration | **Mocked, executed** with synthetic fixtures; **not executed** against a real legacy installation | n/a | n/a |

Linux, macOS and Windows on arm64 are therefore **not production-ready**. On those platforms, routed execution stays disabled by design until both of these hold:

1. `ignideck doctor --isolation-probe` passes on the machine (it is recorded in the local config with the Claude Code version).
2. The owner sets `"allowUnvalidatedRoutedPlatform": true` in `<data>/config/local.json`.

Native Claude Code, the profiles, the shell integration, OmniRoute (with its runtime isolation checks) and Claude Auto's native checkpoints all work without that opt-in.

## Claude Code upgrades

Routed isolation depends on Claude Code's own enforcement and on behaviour it doesn't document (`DeferredToolPlaceholder`, deferred tool loading, the variables that select a model). It was checked with **Claude Code 2.1.332** only.

**Rerun `ignideck doctor --isolation-probe` after every Claude Code upgrade**, and don't use routed execution if it fails. **Nothing enforces this.** On a platform the manifest marks as validated, no probe is required. On other platforms, the opt-in checks that a probe passed on that platform, but not which Claude Code version it ran against. Before each routed run, only the presence of the required command-line flags is checked.

## Restricted routed execution, quotas and privacy

- A routed session has only `Read`, `Edit`, `Write`, `Glob` and `Grep`: no shell, web, MCP servers, agents or slash commands. It works on a sanitized copy of tracked files and returns a patch.
- Routed models are third-party free tiers. Quotas are small, can change without notice and can run out in the middle of a task.
- Providers can log what is sent to them, and free tiers can use it for training. Ignideck can't control this. Route only public or synthetic code ([providers](providers.md)).
- The local key limits and budgets don't control provider-side billing. Use accounts without billing enabled, or set spending caps with the provider.
- Secret-path filtering and content scanning are pattern based. They don't prove that tracked files contain nothing confidential.

## Routed context window

Claude Code doesn't recognize routing profile names. With 2.1.332 it warned that it assumes a **1M-token context window** for them. The real window of the model behind a profile can be smaller, so automatic compaction can come late and a long routed session can fail with a context-length error. Keep routed tasks short.

## Native model strategy

- Real native model switching (for example `opusplan` changing between planning and execution) has not been exercised with real inference. Tests cover the files and settings written.
- Claude Code decides what each alias resolves to and whether your plan includes it.
- Keychain and Secret Service fallback to pre-rename items is tested with a mocked system tool only.

## Functional limitations

- The handoff is **assisted, not transparent**. An interactive session must end (you type `/exit`) after the usage-limit message before Claude Auto continues. It needs your approval unless you pre-authorized it, the routed session starts fresh without the previous conversation, and returning to native is another command ([handoff](handoff.md)).
- A real subscription exhaustion has never been observed. The message patterns come from documented and observed wording and are reproduced by the mock.
- Routed sessions can't run commands (no Bash), so verify their work natively. Models may also write helper files; the patch shows them.
- The capacity check can't see per-model quota filters without spending inference, so a routed run may fail fast (`routed-failed`).
- `--resume` of an earlier direct `claude-routed` run isn't supported, because each run has its own config dir.
- Free quotas are small (OpenRouter allows 50 requests a day). The model identifiers and free tiers were valid on 2026-11-27 and can change. `omni-admin profiles` refuses to apply combos with missing models rather than substitute others.
- `local-private` is disabled: no local inference engine is configured.

## Ignideck limitations

- Provider import uses OmniRoute's documented `POST /api/providers`. It was executed against a real, isolated gateway with synthetic keys only. A rejection falls back to the dashboard step.
- Read-token rotation can't revoke the old token through a documented API. Revoke it in the dashboard.
- `STORAGE_ENCRYPTION_KEY` can't be rotated in place.
- Claude Code is never upgraded automatically. `ignideck update` reports the drift and prints the official command.
- On machines that already have the plugin marketplaces registered from GitHub (as in the legacy installation), pinning isn't enforced until those marketplaces are removed and re-added through Ignideck.
- On macOS, bash login shells read `~/.bash_profile`, not `~/.bashrc`. Source one from the other, or use zsh (the macOS default).
- GitHub Actions are pinned to full commit SHAs (tag in a comment); the security job fails on any unpinned `uses:`. Updating them is a manual, reviewed change.
- **Supply chain, partially pinned:** git sources are pinned by commit and the image by digest, but `uv tool install` pins only the top-level PyPI package. Transitive dependencies (for example `tree-sitter`, `typer`, `mcp`) resolve at install time, so two installations can differ. The lock records the audited wheel hashes for reference only. `specify-cli` has no PyPI provenance attestation.
- **Other inputs that aren't pinned:** the runtimes have minimum versions only (Git, Node.js, PowerShell, Docker, uv), and the Python used for uv tools is pinned to a minor version. Claude Code is pinned only for the npm path (`--install-missing`), whose own dependencies aren't locked here; the official installers and package managers install their current version. The CI container jobs use moving image tags and an unpinned Node.js setup script, and CI runner images change over time.
- **Official plugin marketplace:** Claude Code reserves the `claude-plugins-official` name for its GitHub source and refuses commit refs. Ignideck registers it from GitHub and then requires the installed plugin's files to be identical to the audited commit, removing the plugin otherwise. When upstream changes the plugin, installation is refused until the lock is re-audited.
- uv tools run on the Python pinned in the lock (`runtime.python.tools`, 3.12). A clean machine with only a newer Python failed to build a transitive dependency (`tree-sitter`) without Visual Studio.
- The Windows shim resolver runs npm with the npm bundled next to `npm.cmd`. It ignores a different global npm prefix, which the npm shim itself would prefer.
- PowerShell removes a bare `--` before it reaches a function. Write `'--'` instead.
