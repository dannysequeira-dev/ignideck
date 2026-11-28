# Installation

## Prerequisites

| Requirement | Windows | macOS | Debian / Ubuntu | Arch |
|---|---|---|---|---|
| Git 2.30+ | `winget install -e --id Git.Git` | `brew install git` | `sudo apt-get install -y git` | `sudo pacman -S git` |
| Node.js 20.10+ | `winget install -e --id OpenJS.NodeJS.LTS` | `brew install node` | NodeSource or nvm (the distro package may be too old) | `sudo pacman -S nodejs npm` |
| PowerShell 7 | `winget install -e --id Microsoft.PowerShell` (required) | optional | optional | optional |
| Claude Code | `winget install --id Anthropic.ClaudeCode -e` or `irm https://claude.ai/install.ps1 \| iex` | `curl -fsSL https://claude.ai/install.sh \| bash` or `brew install --cask claude-code` | `curl -fsSL https://claude.ai/install.sh \| bash` | same |
| Secret store | DPAPI (built in) | Keychain (built in) | `libsecret-tools` and a keyring | `libsecret` and a keyring |
| uv (Graphify, Spec Kit) | see https://docs.astral.sh/uv/getting-started/installation/ | same | same | same |
| Docker and Compose 2.24+ (OmniRoute only) | Docker Desktop (license terms apply; install it yourself) | Docker Desktop | Docker Engine and `docker-compose-plugin` | `docker` and `docker-compose` |

The bootstrap scripts install Git and Node only when you pass `-InstallMissing` / `--install-missing`. On Windows they use winget; on macOS, Homebrew. On Linux they print the command instead, because Ignideck never runs `sudo`. With `--install-missing`, the installer can also install the pinned Claude Code through npm. Docker is never installed automatically.

## Steps

1. **Clone** the repository somewhere outside `~/.claude`.
2. **Create the secrets file** outside the repository:
   ```bash
   cp .env.example ../secrets.env && chmod 600 ../secrets.env   # then edit it
   ```
3. **Preview** the plan (no changes):
   ```bash
   bash bootstrap/install.sh --secrets-file ../secrets.env --dry-run
   .\bootstrap\install.ps1 -SecretsFile ..\secrets.env -DryRun
   ```
4. **Install:** run the same command without the dry-run flag. Add `--yes` for a non-interactive run.
5. **Sign in to Claude:** `claude auth login`. The official flow runs separately on each machine.
6. **Open a new terminal**, then run `ignideck doctor`.
7. **OmniRoute** (optional): start Docker, then run `ignideck omniroute init`. Follow the manual steps it prints (see below).
8. **Remove or securely retain the secrets file** outside the repository after checking the imported key names. This does not revoke provider keys or prove they authenticate.

For a native-only installation without provider keys or Docker, pass `-Skip omniroute` (Windows) or `--skip omniroute` (POSIX / Node) and omit the secrets file. Keep the checkout in a stable directory because generated shell functions reference it.

## Useful options

| Option | Effect |
|---|---|
| `--components claude-code,claude-auto,shell` / `--skip omniroute` | Selective installation (required components are always added) |
| `--offline` | Plan and apply without network steps (they are listed as deferred) |
| `--resume` / `--restart` | Continue or discard an interrupted run |
| `--no-rollback` | Keep partial changes after a failure (for `--resume`) |
| `--secret-backend vault` | Encrypted file vault (set `IGNIDECK_VAULT_PASSPHRASE` in the installing shell) |
| `--skills-source <dir>` | Copy approved user skills (duplicates skipped, secret-like content refused) |
| `--force` / `--force-settings` | Replace files or settings changed outside Ignideck (backed up first) |
| `--start-omniroute` | Initialise OmniRoute at the end of the installation |

## Manual steps Ignideck cannot automate

In the order you will usually need them:

- **Prerequisites:** Git, Node.js 20.10+ and (Windows) PowerShell 7, unless you pass `-InstallMissing` / `--install-missing`. On Linux the commands are printed, never run with `sudo`.
- **Claude Code:** install it with an official method (table above), or pass `--install-missing` to install the pinned version with npm.
- **uv** (for Graphify and Spec Kit): install it yourself. uv then downloads the pinned tool Python (3.12) when it is missing.
- **Protected workspaces:** `ignideck protect add <name>` for each confidential repository name or organisation fragment. Every unclassified workspace is native-only anyway.

- **Claude login:** `claude auth login` on each machine.
- **Docker:** install and start it yourself, and accept its license.
- **Linux secret store:** install the libsecret tools and unlock the keyring. On a headless machine, use `--secret-backend vault`.
- **OmniRoute provider connections:** keys are imported through the documented `POST /api/providers`. If a provider rejects that, the report says `DASHBOARD_STEP`. In that case, open `omni-dashboard`, go to Providers, and paste the key. `ignideck secrets copy GEMINI_API_KEY` copies it to the clipboard without printing it.
- **OmniRoute catalogue setting:** in the dashboard, turn off *importFreeModelsOnly* for Gemini and Groq. OmniRoute reads list prices as paid and empties those catalogues. The routed key's allowlist is the real filter.
- **Provider privacy, quotas and costs:** read [providers](providers.md). Use provider accounts without billing enabled, or with spending caps. Set OpenRouter's privacy settings (no training or logging providers) and Groq's ZDR before routing anything.
- **Classifying a workspace for routed use:** `claude-auto-policy confirm-fallback|public-fallback --path <repo>`, for public or synthetic code only. See [handoff](handoff.md).
- **Routed execution:** run `ignideck doctor --isolation-probe` before the first routed run and after each Claude Code upgrade; routing is refused without a passed, matching record. Platforms other than Windows x64 also require explicit owner opt-in. See [known limitations](known-limitations.md).

## Where things go

| Path | Content |
|---|---|
| `~/.claude/settings.json` | Merged keys only (recorded for uninstall) |
| `~/.claude/CLAUDE.md` | Written only if absent; otherwise a template is saved beside the profiles |
| `<data>/claude/` | Generated profiles, status line, instructions template |
| `<data>/shell/` | Generated `ignideck.ps1` and `ignideck.sh` |
| `<data>/omniroute/` | Generated compose project, gate, allowlist |
| `<data>/state/` | Install state, Claude Auto checkpoints and policies (owner-only) |
| `<data>/secrets/` | Secret index, DPAPI blobs or the vault (owner-only) |
| `<data>/backups/<run>/` | Pre-change copies for rollback |
| `<data>/logs/` | Installation log and reports (redacted) |
