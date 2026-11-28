# Configuration reference

Three files, each with a different owner:

| File | Versioned | Purpose |
|---|---|---|
| `ignideck.config.json` | yes | **What** is installed: components, platforms, Claude settings and profiles, plugins, providers, routing, OmniRoute policy, Claude Auto policy, secret references, shell integration, optional features |
| `ignideck.lock.json` | yes | **Which exact upstream** gets installed: runtime minimums, the Claude Code version and official install methods, plugin commits, uv package versions, the Task Observer commit, OmniRoute image digests per architecture |
| `<data>/config/local.json` | **no** (machine-local) | Overrides for one machine: `secretBackend`, `protectedPatterns` (managed with `ignideck protect`; a match locks a workspace to native-only), `allowUnvalidatedRoutedPlatform`, the recorded `isolationProbe`, and `rotations` timestamps, `claude.models` (native model strategy overrides) |

## `ignideck.config.json` sections

| Key | Notes |
|---|---|
| `schemaVersion` | Upgraded by `configMigrations`. A manifest newer than the code is refused |
| `platforms` | Supported OS and architecture, plus an informational evidence label (`validated-x64`, `container-tested-x64`, `untested`). Routed execution is gated by `claudeAuto.routed.validatedPlatforms` (`<os>-<arch>` entries; only `win32-x64` ships) and a matching isolation probe, not by this label |
| `components.<name>.enabled` | Default component set. `required` components are always installed |
| `claude.models` | Native model strategy (below) |
| `claude.settings` | Leaf-merged into `~/.claude/settings.json` (user values win) |
| `claude.globalInstructions`, `claude.profiles` | Rendered per machine. `statusLine: "ponytail"` gives the Node status line |
| `plugins` | Plugin id, marketplace and default enabled flag (the profiles enable plugins per session) |
| `providers` | `role`, `secret` (env name), `egressHost` (the gate allowlist), `routed`, `freeModelsOnly` |
| `routing.models`, `routing.profiles` | Short keys mapped to model ids; exactly seven priority profiles |
| `omniroute` | Project and container names, `bind` (must be `127.0.0.1`), `port`, the routed key limits, the read token, disabled features and flags, the provider import mode, the rotation interval |
| `claudeAuto` | Default policy (must be `native-only`), policies, `protectedPatterns` (case-insensitive name fragments, at least 3 characters; empty in the shipped manifest), the maximum number of automatic handoffs, and routed tools, deny list, required Claude flags and validated platforms (`<os>-<arch>`; a validated platform still needs a matching probe) |
| `secrets.references` | Every secret Ignideck knows (provider, generated or minted), plus the backend per platform and the fallback |
| `shell` | Integrations per platform and the rc block markers |
| `features` | Optional behaviour switches (all off by default) |

`validateConfig` refuses a manifest that would weaken an invariant. It checks all of the following:
- Groq stays out of routing, Mistral stays excluded, and OpenRouter models are `:free`.
- There are no `auto/*` models.
- The routing strategy is priority with zero retries.
- The gateway binds to localhost and billing is disabled.
- Claude Auto defaults to native-only, and every protected pattern is a valid name of at least 3 characters.

## Native model strategy

```json
"claude": { "models": { "enabled": true, "default": "opusplan", "exploration": "haiku", "implementation": "sonnet", "architecture": "opus" } }
```

It applies to **native** Claude Code only. Routed sessions never receive these values.

| Key | Effect | Accepted values |
|---|---|---|
| `enabled` | Turns the feature on. On by default for fresh installations only | `true`, `false` |
| `default` | `model` in `~/.claude/settings.json` | `default`, `best`, `opus`, `sonnet`, `haiku`, `fable`, `opusplan`, `opus[1m]`, `sonnet[1m]` |
| `exploration` | Model of the `Explore` agent (read-only: Read, Glob, Grep). It replaces the built-in agent of that name | `opus`, `sonnet`, `haiku`, `fable`, `inherit` |
| `implementation` | Model of the `implementer` agent (cannot start agents) | same |
| `architecture` | Model of the `architect` agent (read-only) | same |

A full `claude-*` id is also accepted if you want to pin one. Provider ids and routing profile names are refused. Which models an alias resolves to, and whether your plan includes them, is decided by Claude Code.

To change it on one machine, without editing the versioned manifest, put overrides in `<data>/config/local.json` and run `ignideck repair`:

```json
{ "schemaVersion": 1, "claude": { "models": { "enabled": false } } }
```

Ownership rules:

- **Your content wins.** An existing `model` setting is kept, and one you remove later is not added back. `--force-settings` is the only override, and it replaces **every** conflicting setting (with a backup).
- **Agents** go to `~/.claude/agents/`. An existing file, or an agent with the same `name` in any file under that folder, is never overwritten or adopted. A managed agent you edit stays yours. `repair` and `--force` never apply to agents.
- **Delegation instructions** are one marked block appended to `~/.claude/CLAUDE.md`. It is not added when your file already has a "Model delegation" heading. An edited or deleted block is left as you left it.
- **Disabling** the feature (then `repair`) and `uninstall` remove only the items that are still exactly as Ignideck wrote them.
- **Upgrades:** a machine installed before this feature is not changed until you set `"enabled": true` in the local config.

`ignideck doctor` reports each conflict (`claude-models.*`), including `ANTHROPIC_MODEL` or `CLAUDE_CODE_SUBAGENT_MODEL` overrides. It does not inspect project-level agents or organisation-managed settings, which also take precedence.

## Changing something

1. Edit the manifest or the lock in a branch. A new model or image digest needs a new evaluation or audit first.
2. Run `npm test`. The config tests encode the validated values.
3. Review the diff and commit.
4. On each machine: `git pull`, then `ignideck update`, then `ignideck update --apply`.
