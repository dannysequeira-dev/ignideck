# Troubleshooting

Start with `ignideck doctor` (or `--json`) and the latest report in `<data>/logs/`.

| Symptom | Cause / fix |
|---|---|
| `Secret backend 'secret-service' is unavailable` | Install `libsecret-tools` (Debian) or `libsecret` (Arch) and a keyring, and log in to a desktop session. Headless: `export IGNIDECK_VAULT_PASSPHRASE=...` and use `--secret-backend vault`. |
| `Keychain store failed` | Unlock the login keychain (`security unlock-keychain`) and retry. |
| `DPAPI read failed` | The blob belongs to another Windows user. Import the secrets again as this user. |
| `A previous installation ... did not finish` | Run `ignideck install --resume`, or `--restart`, or `ignideck rollback`. |
| `Another Ignideck operation is running` | Wait. If no process is running, the lock is cleared automatically on the next run (stale owner). |
| `kept existing ... (modified outside Ignideck)` | You edited a generated file. Re-run with `--force` to replace it. A backup is taken. |
| `settings kept as you had them: /theme` | Your value differs from the manifest and was kept. Use `--force-settings` to take the manifest value. |
| Commands missing in a shell | Open a new shell. Check the rc file for the `>>> ignideck >>>` block, then run `ignideck repair`. On macOS with bash as a login shell, source `~/.bashrc` from `~/.bash_profile`. |
| pwsh: commands come from the old modules | The legacy profile line is active. See [migration](migration.md). |
| `'claude' resolves to ... a batch shim` | Claude Code was installed through npm on Windows and the shim is unusual. Reinstall with winget or the native installer. |
| `OmniRoute stopped: isolation check failed` | The platform's Docker networking differs (for example rootless Docker or Podman). The gateway is stopped on purpose. Fix the networking; never relax the compose file. |
| `docker compose up failed ... env_file` | Upgrade Docker Compose to 2.24 or later. |
| `claude-code-setup@claude-plugins-official refused and removed: installed content ... differs from audited ...` | The official marketplace can only be registered from GitHub, at its current branch. Its plugin content changed after the audited commit, so it was removed rather than installed unaudited. Re-audit and update `ignideck.lock.json` in a reviewed commit, then run `ignideck repair`. |
| `uv tool install ... failed: ... Unable to find a compatible Visual Studio installation` (or another build error) | A transitive dependency has no wheel for the interpreter, so uv tried to compile it. The lock pins the tool Python (`runtime.python.tools`); check that your uv honours `--python`, and that `UV_PYTHON` or a `.python-version` file isn't overriding it. |
| `MODELS_UNAVAILABLE` from `omni-admin profiles` | A routed model disappeared or lost its free quota. Nothing was substituted. Re-evaluate, then change `routing.models` in a reviewed commit. |
| `AVAILABILITY_UNVERIFIED` | The catalogue couldn't be read. Combos were applied unchanged. Check the provider connections in the dashboard. |
| Provider import says `DASHBOARD_STEP` | Connect the provider in the dashboard: `ignideck secrets copy <KEY>`. |
| 429 from routed sessions | The free quota is exhausted (OpenRouter allows 50 requests a day; Gemini has small per-model limits). Expect fallbacks, or wait. |
| `routed execution is disabled on <os>-<arch>: …` | The message gives the reason. For a missing, failed or mismatched probe (for example after a Claude Code upgrade), run `ignideck doctor --isolation-probe`. Platforms other than Windows x64 also need the owner opt-in ([known limitations](known-limitations.md)). Native execution is unaffected. |
| `routed isolation unavailable: installed Claude Code lacks --restricted` | This Claude Code version lacks the flags routed isolation needs. Update Claude Code with its official installer. |
| Lost `STORAGE_ENCRYPTION_KEY` | The stored provider credentials can't be decrypted. Run `omni-stop`, remove the `omniroute_data` volume, delete the `omniroute.*` secrets, then run `ignideck omniroute init` and reconnect the providers. |
| Graph refresh: `Another graph refresh is running` (exit 2) | Wait, or delete `graphify-out/.locks` if no refresh is running. |

Debug output: `IGNIDECK_DEBUG=1 ignideck <cmd>` prints stack traces. Secrets are still redacted.
