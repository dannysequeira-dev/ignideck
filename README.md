# Ignideck

Ignideck is a reproducible, version-controlled Claude Code workstation for Windows, Linux and macOS. It includes:

- a bootstrap installer
- a unified `ignideck` CLI (`workstation` remains as an alias)
- an optional native model strategy ([configuration](docs/configuration.md#native-model-strategy))
- the developer commands (`claude-auto`, `claude-routed`, `omni-*`, the profile commands)
- a hardened, optional OmniRoute gateway
- Claude Auto, which runs native first, checkpoints its progress, and falls back to an isolated routed session only where policy allows it

> **Independent project.** Not affiliated with, endorsed by or sponsored by Anthropic, OmniRoute or any provider. "Claude" and "Claude Code" are Anthropic trademarks. This repository redistributes no third-party code; see [third-party notices](THIRD_PARTY_NOTICES.md).
>
> Routed execution is optional and uses third-party free tiers with **limited quotas, provider-side data use and possible costs**. It is not unlimited, and switching is an assisted handoff, not seamless. Read [providers](docs/providers.md) and [handoff](docs/handoff.md) first.

## Quick start

```powershell
# Windows (PowerShell 7)
git clone https://github.com/dannysequeira-dev/ignideck.git; cd ignideck
.\bootstrap\install.ps1 -SecretsFile "../secrets.env"
```

```bash
# Linux / macOS
git clone https://github.com/dannysequeira-dev/ignideck.git && cd ignideck
bash bootstrap/install.sh --secrets-file ../secrets.env
```

```bash
# Any platform with Node.js 20.10+ and Git already present
npm run setup -- --secrets-file ../secrets.env
```

Then, on every machine:

1. `claude auth login` (the Claude subscription login is never exported).
2. Open a new shell. The commands are shell functions.
3. Optional: start Docker, then run `ignideck omniroute init` (gateway, credentials, providers, routing profiles).
4. `ignideck doctor`

Create `../secrets.env` from [`.env.example`](.env.example), outside the repository. The installer moves the keys into the OS secret store, so you can delete the file afterwards. All installer options: `ignideck --help`, or [docs/installation.md](docs/installation.md).

## What gets installed

| Component | Source | Notes |
|---|---|---|
| Claude Code settings, profiles, global instructions | this repository | Non-destructive merge: your values win, and conflicts are reported |
| Ponytail, Agent Skills, Claude Code Setup plugins | upstream git, pinned commit (Claude Code Setup: content-verified against the audited commit, since its official marketplace can't be commit-pinned) | Off by default; the profile commands enable them per session |
| Graphify, Spec Kit | PyPI through `uv`, exact version | `claude-graph-refresh` refreshes a repository's graph |
| Task Observer | upstream git, pinned commit (CC BY 4.0, by Eoghan Henn) | Machine-local workspace; no history is copied |
| OmniRoute (optional) | Docker image pinned by digest (amd64 and arm64) | Loopback only, allowlisted egress gate, fresh credentials per installation, never auto-started |
| Claude Auto | this repository (Node port of the validated implementation) | Every unclassified workspace defaults to native-only; protected names are machine-local (`ignideck protect add <name>`) |
| Shell integration | generated | pwsh, bash and zsh functions; PATH is not modified and `claude` is never replaced |

## Commands

Management: `ignideck install | doctor | status | update | repair | export | secrets | rollback | uninstall | migrate | protect | omniroute | graph-refresh | version`.

Developer commands: `claude-native`, `claude-routed`, `claude-auto`, `claude-auto-status`, `claude-auto-resume`, `claude-auto-native`, `claude-auto-policy`, `omni-start`, `omni-stop`, `omni-status`, `omni-health`, `omni-models`, `omni-dashboard`, `omni-admin`, `omni-credential`, `claude-fast`, `claude-dev`, `claude-arch`, `claude-qa`, `claude-improve` and `claude-graph-refresh`. Reference: [docs/commands.md](docs/commands.md).

## Documentation

- [Architecture](docs/architecture.md)
- [Installation](docs/installation.md)
- [Migration](docs/migration.md)
- [Troubleshooting](docs/troubleshooting.md)
- [Providers: privacy, quotas and costs](docs/providers.md)
- [The assisted handoff](docs/handoff.md)
- [Threat model](docs/threat-model.md)
- [Known limitations](docs/known-limitations.md)
- [Security policy](SECURITY.md)
- [Third-party notices](THIRD_PARTY_NOTICES.md)
- [Changelog](CHANGELOG.md)

## Platform status

| Platform | Status | Evidence |
|---|---|---|
| Windows 11 x64, PowerShell 7 | **Validated** (single machine) | Full test suite; clean installation in an isolated process-level sandbox (real DPAPI, git, uv/PyPI, Claude Code plugin installs, Docker); real Docker isolation checks; real Claude Code isolation probe. Not yet validated on a clean VM |
| Linux x64 (Debian, Arch) | **Tested in containers** | Full test suite run in Debian and Arch containers. Secret Service, desktop shells and routed isolation have not been tested on a real Linux machine |
| Windows 11 arm64, Linux arm64, macOS (x64, arm64) | **CI defined, not yet executed** | The GitHub Actions matrix runs only after a push. Not production-ready |

Routed execution (`claude-routed` and the Claude Auto handoff) is enabled only on validated platforms. Anywhere else it stays disabled until `ignideck doctor --isolation-probe` passes and the owner opts in. See [docs/known-limitations.md](docs/known-limitations.md).

## Development

```bash
npm run check     # syntax: JS, JSON, shell, PowerShell
npm test          # unit and end-to-end tests (mocked providers, synthetic repositories)
npm run scan      # secret and personal-data scan (add :history for every commit)
IGNIDECK_IT_DOCKER=1 node --test test/integration/docker-gateway.test.mjs     # real Docker, no keys
IGNIDECK_IT_CLAUDE=1 node --test test/integration/isolation-probe.test.mjs    # real Claude Code, mock model
IGNIDECK_IT_FRESH=1 node --test test/integration/fresh-install.test.mjs        # clean install in an isolated sandbox (network, uv, Claude Code, Docker)
node scripts/ci-platform-gates.mjs                                                 # real-OS fail-closed gates (secret store, routed isolation)
```

No npm dependencies. The code uses Node's standard library only.
