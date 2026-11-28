<p align="center">
  <img src="./assets/branding/logo.png" alt="Ignideck terminal and lightning icon" width="160" />
</p>
<h1 align="center">Ignideck</h1>
<p align="center"><strong>Ignite your development workflow.</strong></p>
<p align="center">A reproducible, local-first AI development environment.<br />One configuration. One command. Every workstation.</p>

<p align="center">
  <a href="https://github.com/dannysequeira-dev/ignideck/actions/workflows/ci.yml"><img alt="CI workflow status" src="https://github.com/dannysequeira-dev/ignideck/actions/workflows/ci.yml/badge.svg?branch=main" /></a>
  <a href="./CHANGELOG.md"><img alt="Version 0.1.0-alpha.1" src="https://img.shields.io/badge/version-0.1.0--alpha.1-FF7900?style=flat-square" /></a>
  <a href="./LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-FFC247?style=flat-square" /></a>
  <a href="./docs/installation.md"><img alt="Node.js 20.10 or newer" src="https://img.shields.io/badge/Node.js-%3E%3D20.10-181B23?style=flat-square&amp;logo=node.js&amp;logoColor=FFC247" /></a>
  <a href="./docs/known-limitations.md"><img alt="Windows x64 locally validated" src="https://img.shields.io/badge/Windows%20x64-locally%20validated-181B23?style=flat-square" /></a>
</p>
<p align="center">
  <a href="#quick-start">Quick start</a> · <a href="#daily-workflow">Workflow</a> · <a href="#commands">Commands</a> · <a href="#platform-status">Platforms</a> · <a href="#security-and-privacy">Security</a> · <a href="#documentation">Docs</a>
</p>

> **Early alpha — not a production security boundary.** Windows 11 x64 is the locally validated baseline. CI passes on Windows, Linux and macOS (x64 and ARM64), including Debian and Arch containers; full installation, desktop and routed validation remain limited to the evidence below. Routed execution is experimental and must only be used for explicitly approved public or synthetic code. Read the [known limitations](docs/known-limitations.md), [provider policies](docs/providers.md) and [security policy](SECURITY.md) before using it.

## Why Ignideck?

AI coding workflows accumulate settings, plugins, agents, credentials and project-specific rules. Reproducing that setup on a new machine is tedious; losing a session at a usage limit is disruptive. Ignideck manages these pieces through a single declarative workstation configuration and a local command-line interface.

It installs and maintains the tools you choose, preserves unrelated user settings, and makes optional model routing and task recovery available without replacing the original `claude` executable. Everything runs on your machine; provider inference still takes place with the services you authorize. No Ignideck-hosted backend or shared API keys are required.

## What it does

| Capability | What Ignideck provides |
| --- | --- |
| Reproducible setup | Windows and POSIX bootstraps, pinned upstream sources, a versioned manifest, selective installation, dry runs, resume, backups and rollback |
| Unified CLI | Install, diagnose, repair, update, export and remove managed configuration; `workstation` remains a compatibility alias |
| Native model strategy | Optional `opusplan` default, Haiku exploration, Sonnet implementation and Opus architectural analysis; user overrides are preserved |
| Development tooling | Profiles for Ponytail, Agent Skills and Claude Code Setup; Graphify and Spec Kit through `uv`; Task Observer |
| Credential storage | DPAPI, Keychain or Secret Service, with an opt-in encrypted vault; no plaintext fallback |
| Optional model gateway | Locally hosted OmniRoute, digest-pinned image, loopback binding, restricted egress and explicit model allowlists |
| Task recovery | Native-first Claude Auto, persistent checkpoints, policy-gated assisted handoff and patch-based recovery |

Reproducible does not mean bit-for-bit identical: runtimes and some transitive dependencies are not fully pinned. See [third-party notices](THIRD_PARTY_NOTICES.md) and [known limitations](docs/known-limitations.md).

## Quick start

### 1. Prepare your machine

- Git 2.30+, Node.js 20.10+ (a maintained LTS release is recommended), and PowerShell 7 on Windows.
- Claude Code installed using a supported method. You will authenticate directly with Anthropic.
- `uv` if you want Graphify and Spec Kit; Ignideck uses the pinned Python minor version for these tools.
- Docker and Compose 2.24+ only if using OmniRoute. Install Docker yourself and review its terms.
- For routed features, an available OS secret store or the opt-in encrypted vault. Linux may require a keyring and libsecret tools.

See [installation prerequisites](docs/installation.md#prerequisites) for platform-specific instructions. The bootstrap never runs `sudo` or automatically installs Docker. Keep the repository in a stable directory: the generated shell functions reference this checkout.

```bash
git clone https://github.com/dannysequeira-dev/ignideck.git
cd ignideck
```

### 2. Start with native Claude Code

The safest way to try Ignideck is without external routing. No provider keys or Docker are needed for this installation path.

**Windows — PowerShell 7**

```powershell
.\bootstrap\install.ps1 -Skip omniroute -DryRun
.\bootstrap\install.ps1 -Skip omniroute
```

**Linux / macOS — Bash (experimental)**

```bash
bash bootstrap/install.sh --skip omniroute --dry-run
bash bootstrap/install.sh --skip omniroute
```

**Shared Node.js entry point** (with prerequisites installed):

```bash
npm run setup -- --skip omniroute --dry-run
npm run setup -- --skip omniroute
```

If a prerequisite is missing, follow the installer's report. `-InstallMissing` / `--install-missing` explicitly authorizes supported dependency installation. Existing setups should read [migration](docs/migration.md) before applying changes.

### 3. Sign in and verify

```bash
claude auth login
```

Open a new terminal, then run:

```bash
ignideck doctor
ignideck status
claude-native
```

The login is machine-local and stays independent of Ignideck. The commands are generated shell functions for PowerShell, Bash and Zsh, not a replacement for the Claude Code executable. If your shell functions are unavailable, you can use `node bin/ignideck.mjs --help` from the checkout.

### 4. Optional: configure OmniRoute

> **Experimental, public/synthetic workloads only.** Every routed run requires a passed isolation probe recorded for the current OS, CPU architecture and installed Claude Code version, so run the probe before the first routed session and after each Claude Code upgrade. The currently tested version is 2.1.332. Do not route confidential code, even if a probe passes. See [known limitations](docs/known-limitations.md).

Create the provider file **outside** the Git checkout. Keep it private, replace placeholders only for the providers you plan to use, and do not commit it.

PowerShell:

```powershell
Copy-Item .env.example ../secrets.env
notepad ../secrets.env
```

Bash:

```bash
(umask 077; cp .env.example ../secrets.env)
chmod 600 ../secrets.env
# Edit ../secrets.env with your preferred editor.
```

Recognized provider entries include `GEMINI_API_KEY`, `OPENROUTER_API_KEY` and `GROQ_API_KEY`. You need your own accounts. Gemini is the primary routed provider, OpenRouter is the fallback (`:free` models only), and Groq is connected but excluded from agentic routing. Use accounts without paid billing enabled or configure provider-side spending caps. Free tiers and availability can change; local limits are not a billing guarantee.

Start Docker, then from the checkout install the optional component and import credentials:

```bash
npm run setup -- --components omniroute --secrets-file ../secrets.env
```

In a fresh terminal:

```bash
ignideck omniroute init
omni-health
ignideck doctor --isolation-probe
```

Follow any manual dashboard steps in the installation report. In particular, Gemini and Groq may require `importFreeModelsOnly` to be disabled so their model catalogs are populated; the routed key's explicit allowlist remains the actual filter. Check connection validity with a bounded synthetic request before relying on a provider. A successful connection-creation response alone is not proof of working inference.

The [provider guide](docs/providers.md) covers privacy, model restrictions, quotas and costs. The [installation guide](docs/installation.md) covers secret storage and setup on each platform. On any platform other than Windows x64, routing also requires explicit owner opt-in; do not enable it on an unverified machine.

## Daily workflow

### Native model strategy

The optional strategy is enabled for fresh installs. Existing installations opt in; your settings and custom agents take precedence.

| Role | Model alias | Responsibility |
| --- | --- | --- |
| Main session | `opusplan` | Plan with Opus, implement with Sonnet when supported by Claude Code |
| `Explore` | `haiku` | Read-only repository discovery (`Read`, `Glob`, `Grep`) |
| `implementer` | `sonnet` | Implementation, edits, refactoring and tests |
| `architect` | `opus` | Read-only architecture and complex reasoning |

Delegation is guidance, not an enforced scheduler. The actual models and availability depend on your Claude Code version and plan. The portable implementation validates generated settings and agent assignments; real model switching has not been exercised in this codebase. See [configuration](docs/configuration.md#native-model-strategy).

```bash
claude-fast        # no plugins
claude-dev         # Ponytail + Agent Skills
claude-arch        # architecture profile
claude-qa          # QA/debug profile
claude-improve     # observation and improvement profile
claude-graph-refresh
```

### Native-first recovery

```mermaid
flowchart TD
    A[claude-auto] --> B[Native Claude Code]
    B --> C{Confirmed subscription limit?}
    C -->|No| D[Normal execution]
    C -->|Yes| E[Exit native session and save checkpoint]
    E --> F{Workspace policy allows routing?}
    F -->|No| G[Preserve progress locally]
    F -->|Yes| H[Check platform, capacity and authorization]
    H -->|Blocked| G
    H -->|Approved| I[Fresh restricted routed session]
    I --> J[OmniRoute: Gemini / OpenRouter]
    J --> K[Review patch and run native tests]
    G --> L[User-triggered return to native]
    K --> L
```

Start a checkpointed task in a repository:

```bash
claude-auto --task "Refactor the parser and add regression tests"
claude-auto-status
```

Unclassified workspaces default to `native-only`. Protect sensitive projects explicitly:

```bash
ignideck protect add confidential-project
ignideck protect list
```

Only after reviewing the copied tracked files, the provider terms and a successful isolation probe, a public or synthetic repository can be opted into **confirmation-required** fallback:

```bash
claude-auto-policy confirm-fallback --combo coding-balanced
claude-auto --task "Add a regression test to the public example"
```

When native quota is exhausted, exit with `/exit` and review the offered handoff. Use the run identifier shown by `claude-auto-status` for recovery, replacing `RUN_ID` below:

```bash
claude-auto-resume RUN_ID --yes
claude-auto-resume RUN_ID --print
claude-auto-resume --apply
claude-auto-native --apply
```

The routed session starts fresh on a sanitized copy and produces a patch. It cannot execute shell commands. Review the patch before applying it, then run the tests yourself before committing or relying on the result. The handoff is assisted, not transparent; real subscription exhaustion has not been observed in the validation suite. Read [the handoff guide](docs/handoff.md) for authorization, interrupted runs and patch recovery. Use `--revert` if an applied patch must be undone.

## Architecture

```mermaid
flowchart LR
    A[Versioned manifest and lock] --> B[Ignideck CLI / installer]
    B --> C[Managed settings, profiles and agents]
    B --> D[OS credential store]
    B --> E[Local state and backups]
    C --> F[Native Claude Code]
    B --> G[Claude Auto]
    G --> F
    G -->|Approved public or synthetic task| H[Restricted workspace copy]
    H --> I[Local OmniRoute gateway]
    D --> I
    I --> J[Allowlisted provider egress]
```

| Layer | Responsibility |
| --- | --- |
| `bin/`, `src/core/` | CLI, platform abstraction, config validation and filesystem operations |
| `src/installer/`, `src/components/` | Planning, convergence, component management, ownership and rollback |
| `assets/claude/`, `src/claude-auto/` | Native configuration, delegation, checkpoints, policies and restricted recovery |
| `src/secrets/`, `assets/omniroute/` | Secret storage, gateway configuration and administrative scripts |
| `ignideck.config.json`, `ignideck.lock.json` | Desired state and upstream pins |

Full design: [architecture](docs/architecture.md) and [threat model](docs/threat-model.md).

## Commands

### Workstation management

| Command | Purpose |
| --- | --- |
| `ignideck install` | Preview/apply desired configuration; supports `--dry-run`, `--resume` and selective components |
| `ignideck doctor` | Diagnostics and prerequisite checks; `--isolation-probe` tests routed isolation |
| `ignideck status` | Installation, gateway and recovery state |
| `ignideck update` | Report drift; apply with `--apply` |
| `ignideck repair` | Regenerate managed files (backs up conflicts) |
| `ignideck rollback` | Restore files changed by an installation run |
| `ignideck uninstall` | Remove managed configuration; destructive purges require explicit flags |
| `ignideck secrets list` | List secret names only |
| `ignideck secrets import --secrets-file <file>` | Import provider keys from outside the checkout |
| `ignideck protect list` | List machine-local native-only protection patterns |
| `ignideck export` | Produce a sanitized configuration snapshot |
| `ignideck migrate --from-legacy --dry-run` | Preview adoption of a legacy Windows setup |
| `ignideck graph-refresh` | Refresh the Graphify graph |
| `ignideck version` | Show installed versions |

### Routing and gateway

```bash
claude-routed coding-balanced   # only in an explicitly approved workspace
omni-start
omni-stop
omni-status
omni-health
omni-models
omni-dashboard
omni-admin profiles
```

Seven fixed-priority profiles are defined: `coding-premium`, `coding-balanced`, `coding-fast`, `reasoning-deep`, `context-large`, `budget-conscious` and `high-availability`. Profile names are not quality or availability guarantees; the gateway checks its allowlist and refuses to substitute missing models. No local inference engine is configured. `workstation` is a compatibility alias for `ignideck`.

For every supported flag and recovery command, see the [command reference](docs/commands.md).

## Platform status

| Platform | Alpha validation evidence |
| --- | --- |
| Windows 11 x64 / PowerShell 7 | CI passed; locally validated with real DPAPI, Docker, an isolated installation sandbox and a real Claude Code isolation probe using a mock model. Not a clean VM test. |
| Windows ARM64 | CI passed, including DPAPI and platform gates; full installation and routed isolation are not validated. |
| Linux x64 / ARM64 | Ubuntu CI passed (Node 20, 22 and 24 on x64; Node 22 on ARM64). Full desktop installation, Secret Service and routed isolation are not validated. |
| Debian / Arch Linux | Linux x64 container CI passed; containers do not establish desktop or keyring support. |
| macOS Intel / Apple Silicon | CI passed on both architectures; full installation, desktop integration, Keychain and routed isolation are not validated. |

The stabilization candidate `a84066f` passed all 12 jobs on both [push](https://github.com/dannysequeira-dev/ignideck/actions/runs/46115048333) and [pull request](https://github.com/dannysequeira-dev/ignideck/actions/runs/46115051526) (24/24 job executions). Most unit and end-to-end tests use test doubles. CI also exercises selected real OS facilities, bootstrap dry runs, shell syntax and Linux Docker gateway isolation without credentials. No real provider inference is covered by standard CI. Only Windows x64 is the validated routed platform, and every routed run still requires a matching local probe. Other platforms require explicit owner opt-in in addition to the probe. See [known limitations](docs/known-limitations.md) for the evidence and remaining gaps.


## Security and privacy

- Native Claude authentication is never exported or proxied through OmniRoute. Routed execution is opt-in and unrelated to the native subscription login.
- Keep the workspace policy `native-only` for private code. Only route files and task details you would be comfortable publishing. Tracked files can contain confidential material even after pattern scanning.
- OS-backed credential storage, fresh gateway credentials, loopback binding, egress allowlists and restricted tool configuration reduce local exposure; they are not a guarantee against leaks or provider retention.
- **Run `ignideck doctor --isolation-probe` before routing and after every Claude Code upgrade.** Routed execution is refused when the recorded probe is missing, failed or does not match. A passed probe does not make the alpha a production security boundary.
- Free quotas are limited and can change; the gateway's local limits cannot prevent provider-side charges. Keep provider-side billing disabled or impose provider-side spending caps.
- Report vulnerabilities privately using the [security policy](SECURITY.md), never in a public issue. Do not share raw diagnostics, keys, checkpoints or private paths.

## Documentation

| Guide | Link |
| --- | --- |
| Install, configure and operate | [Installation](docs/installation.md) · [Configuration](docs/configuration.md) · [Commands](docs/commands.md) |
| Understand the design | [Architecture](docs/architecture.md) · [Threat model](docs/threat-model.md) |
| Work with fallback | [Handoff](docs/handoff.md) · [Providers](docs/providers.md) · [Known limitations](docs/known-limitations.md) |
| Maintain your setup | [Migration](docs/migration.md) · [Troubleshooting](docs/troubleshooting.md) |
| Contribute | [Contributing](CONTRIBUTING.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [Release process](docs/releasing.md) |
| Project identity | [Brand guidelines](docs/branding.md) · [Changelog](CHANGELOG.md) · [Third-party notices](THIRD_PARTY_NOTICES.md) |

## Development

The core uses Node.js standard libraries and has no npm dependencies. The installer fetches external components separately. Run from a clean checkout:

```bash
npm run check
npm test
npm run scan
npm run scan:history
```

The standard suite uses synthetic repositories and test doubles. The CI includes a real Linux Docker isolation job. Additional real Claude Code isolation, clean-install and provider checks are opt-in; read [Contributing](CONTRIBUTING.md) before running them. Do not include real API keys in public CI or ordinary test fixtures. No npm publication is enabled (`private: true` is intentional).

## Community and license

Questions and ideas belong in [GitHub Discussions](https://github.com/dannysequeira-dev/ignideck/discussions); reproducible bugs and scoped feature requests belong in [Issues](https://github.com/dannysequeira-dev/ignideck/issues). Contributions are welcome under the [MIT License](LICENSE). The license covers original project software and documentation; upstream components retain their own licenses and terms. See [third-party notices](THIRD_PARTY_NOTICES.md).

Ignideck is independent and is not affiliated with, endorsed by or sponsored by Anthropic, OmniRoute, or any named upstream project or provider. Claude and Claude Code are Anthropic trademarks; other names and marks belong to their respective owners.

<p align="center"><strong>Built for developers who want to own their workflow.</strong></p>
