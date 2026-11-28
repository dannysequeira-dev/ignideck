# Known limitations

## Test evidence by platform

Evidence classes: **mocked** (test double for Claude Code, mock OmniRoute, guarded test secret store), **container**
(distro containers without D-Bus or a keyring), **real OS** (selected OS facilities on hosted runners), and **real local** (real OS facilities and upstream tools on the local validation machine).

The stabilization candidate `a84066f` passed all 12 jobs on [push](https://github.com/dannysequeira-dev/ignideck/actions/runs/46115048333) and [pull request](https://github.com/dannysequeira-dev/ignideck/actions/runs/46115051526). This is 24 successful job executions, not 24 separate platforms. The local Windows x64 report for the same source records 134 tests passed, 0 failed and 2 skipped (Zsh unavailable), plus 40/40 repeated journal suites and 10/10 repeated run-order and lock suites. The final tagged revision must pass its own required CI checks.

| Area | Windows 11 x64 | Linux x64 | Windows arm64, Linux arm64, macOS x64/arm64 |
|---|---|---|---|
| Unit and end-to-end suite | **Mocked, executed** locally: 134 passed, 0 failed, 2 Zsh skips; CI also passed. Real Bash and PowerShell syntax checks are separate. | **Mocked CI, passed** on Ubuntu x64 (Node 20/22/24); **container CI, passed** on Debian and Arch. | **Mocked CI, passed** on Windows ARM64, Ubuntu ARM64 and macOS Intel/Apple Silicon (Node 22). |
| Clean installation (`test/integration/fresh-install.test.mjs`) | **Real, executed** in an isolated process-level sandbox: bootstrap, simulated interruption + resume, idempotency, configuration preservation, real DPAPI import and redaction, plugin installs through the real Claude Code CLI, uv/PyPI tools, Task Observer, OmniRoute provisioning, update, repair + rollback, uninstall. **Not on a clean VM**: Windows Sandbox and Hyper-V are unavailable on the validation machine (Windows 11 Home) | not executed | not executed |
| Fail-closed gates (`scripts/ci-platform-gates.mjs`) | **Real OS, passed** locally and in CI: DPAPI, routed refusal without a recorded probe and isolation flag checks. | **Real OS / container, passed** in CI, including refusal when a keyring is unavailable. | **Real OS, passed** on hosted runners. This is not a real Claude Code routed probe on these platforms. |
| Secret backend | **Real DPAPI**, local and CI | Vault exercised; real Secret Service round trip **not executed** | **Real DPAPI** on Windows ARM64 in CI; macOS Keychain round trip **not executed** |
| OmniRoute runtime isolation (Docker) | **Real local, executed**: loopback, internal network, egress blocked, gate refusal, anonymous 401 | **Real Linux Docker CI, passed**, without provider credentials; pinned amd64/arm64 image manifest checked | Native Docker execution on these other platforms not validated |
| OmniRoute provider provisioning | **Real gateway, synthetic keys**: `POST /api/providers` created all three connections (201) and the connection test answered 200, so that test does **not** prove a key is valid. The model catalogue could not be read without real keys | not executed | not executed |
| Routed isolation probe with real Claude Code | **Real, executed** (Claude Code 2.1.332, mock model, 2026-11-27): 0 leaks, only the allowed tools offered, forbidden calls refused, every native alias mapped to the profile; the control run fails; rerun after the version-bound gate, and the recorded result passes that gate | not executed | not executed |
| Real providers (inference) | **Not executed** with this codebase; the bounded opt-in workflow has not been run | — | — |
| Legacy migration | **Mocked, executed** with synthetic fixtures; **not executed** against a real legacy installation | n/a | n/a |

All platforms remain early alpha, not production-ready. Linux, macOS and Windows ARM64 pass CI but full installation on a real desktop and end-to-end routed validation remain unverified. A hosted-runner gate or bootstrap dry run is not a complete installation. Native tools may be evaluated with synthetic data.

Every routed execution (`claude-routed` and the Claude Auto handoff) requires a passed probe in `<data>/config/local.json` whose OS, CPU architecture and Claude Code version equal the current ones. A missing, failed or mismatched record, or an unreadable Claude Code version, refuses routing. Only `win32-x64` is a validated platform (`claudeAuto.routed.validatedPlatforms`). Every other one, including Windows ARM64, also requires the owner's `"allowUnvalidatedRoutedPlatform": true` in the same file; the opt-in never replaces the probe. A customised manifest that lists an OS without an architecture (`win32`) validates nothing. Native execution is not gated.

## Shell syntax validation

`npm run check` and the tests send POSIX scripts to the interpreter through stdin, so no Windows path reaches Bash. Native Windows installation and operation need neither WSL nor Git Bash. Evidence from Windows 11 x64 (2026-11-27):

- **WSL Bash** (GNU bash 5.1.16), **real**: it is the `bash` that PowerShell resolves on the validation machine. `npm run check` and the full test suite ran with it.
- **WSL and Git Bash, direct validator calls, real**: both WSL launchers (`System32` and `WindowsApps`) and both Git for Windows executables (`bin` and `usr\bin`, GNU bash 5.2.21) accepted `bootstrap/install.sh` and the generated shell functions and rejected broken syntax. CRLF input was rejected by the validator before any interpreter ran.
- **Git Bash first on `PATH`, real**: `npm run check` passed, and the two shell test files had 16 passes and 2 Zsh skips. This preceded a change to one test fixture path. The full suite was not run in this configuration with the portability fix.
- **No POSIX interpreter** (restricted `PATH`): without `CI`, `check` passed and reported the shell script as `NOT VALIDATED`; with `CI=true`, `check` and the Bash tests failed. Broken interpreters, such as WSL without a distribution, are **mocked** only.
- **Zsh: not validated locally on Windows.** It is on neither the Windows `PATH` nor the installed WSL distribution; the two local tests are skipped. Real Zsh syntax tests are required and passed in the Linux and macOS CI jobs. This does not establish complete Zsh desktop integration.

An unavailable interpreter is never counted as a pass. CI (the `CI` variable) requires Bash on every platform and Zsh on Linux and macOS.

**Remaining PowerShell limitation:** these rules cover POSIX shells only. If `pwsh` is unavailable, `npm run check` skips `.ps1` files without saying so and still counts them as ok, and the generated-PowerShell test is skipped, in CI too. `pwsh` was available in the run above. Confirm it is present before relying on a PowerShell syntax result.

## Claude Code upgrades

Routed isolation depends on Claude Code's own enforcement and on behaviour it doesn't document (`DeferredToolPlaceholder`, deferred tool loading, the variables that select a model). It was checked with **Claude Code 2.1.332** only.

**Rerun `ignideck doctor --isolation-probe` after every Claude Code upgrade.** Routing stays refused until it passes for the new version. Starting a recorded probe discards the previous result, so a failed or interrupted probe leaves routing disabled.

What the record does not cover: it is a local, unsigned file; it compares the `x.y.z` version number, not the executable's contents; and it is not invalidated by a change to Ignideck, its routed tool and deny lists, or organisation-managed Claude Code settings. Rerun the probe after any of those. The version is checked when the routed session starts, so an upgrade that lands during a running session is only caught at the next start. Do not rely on the gate as a production security boundary.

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

## Claude Auto journal

The journal ([guarantees](architecture.md#hook-journal)) covers process crashes and concurrent processes. It does not cover these cases:

- **Events that never reach disk.** If Claude Code does not run the hook, or the hook is killed before it creates its file, or it can write neither the record nor `hook-errors.log` (for example on a full disk), nothing shows that an event is missing. A tool call whose start was lost this way is not reported as uncertain.
- **Power loss.** Files are flushed before they are renamed, but directories are not, so a sudden power loss or kernel crash can undo recent renames or deletions in an order that was not tested.
- **Clocks.** Event order relies on the machine's clock, at millisecond resolution. A clock set backwards during a run can make a newer event count as older.
- **Process ids.** A reused process id can make an abandoned temporary file look like a write in progress while a child of the run is active. It is reported once either process is gone.
- **Persistent faults.** One torn record, or any line in `hook-errors.log`, disables automatic continuation for that run until you remove the file.
- **Older versions.** Events that an earlier build skipped and deleted cannot be recovered.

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
