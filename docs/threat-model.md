# Threat model

## Assets

1. Claude subscription credentials and session
2. Provider API keys (Gemini, OpenRouter, Groq)
3. OmniRoute gateway secrets, the routed key and the read token
4. Confidential source code (workspaces matching a local protected-workspace pattern, and any unclassified workspace)
5. Integrity of the developer's Claude Code configuration and shell
6. Provider usage budgets and free quotas

## Adversaries and failure sources

- **Third-party providers:** free tiers can log content, train on it, or route it to sub-processors.
- **A model in a routed session:** it may try to read or write outside its workspace, or call tools it shouldn't.
- **Compromised or changed upstream code:** plugins, PyPI packages, the Docker image.
- **Other local users and processes on the same machine.**
- **Accidental leaks:** commits, logs, reports, exports, screenshots of the terminal.
- **Operator error:** running a routed session in a confidential repository; an update that silently drifts.
- **Platform differences:** Docker networking, file permissions or Claude Code flags that behave differently.

## Controls

| Threat | Control | Verified by |
|---|---|---|
| Confidential code sent to a free provider | Native-only by default; protected-name lock (path or origin); explicit per-workspace classification; confirm-fallback requires approval at handoff time | Tests `claude-auto-flow` (protected, default, confirm) |
| Routed model escapes its workspace | Sanitized copy of tracked files only; secret-path filter and fail-closed content scan; `--restricted`, `--tools Read,Edit,Write,Glob,Grep`, deny list, `--strict-mcp-config` with no servers, `--disable-slash-commands`, isolated `CLAUDE_CONFIG_DIR`; argument blocklist | Real isolation probe on Windows (0 leaks; the control run without flags leaks). Flow tests check every flag |
| Isolation not enforceable on a platform | Every routed run needs a passed probe bound to OS, CPU architecture and installed Claude Code version; platforms other than `win32-x64` also need owner opt-in; required Claude Code flags checked before each routed run | Tests with seeded records and a test double: both entry points, missing, failed, OS, architecture and version mismatches, opt-in, launch-time recheck. Real probe on Windows x64 |
| Native model aliases or provider variables reach routed requests | `routedEnv` strips every inherited model, provider and header variable and maps each alias (including `fable`) and the default, background and subagent models to the routing profile; `--model` and `--fallback-model` are refused | Real Claude Code against a mock, all aliases (`isolation-probe.test.mjs`); all seven profiles with a test double |
| Deferred tool loading exposes unlisted tools | `ENABLE_TOOL_SEARCH=false`; `Agent`/`Task` denied. The probe fails if any request offers a tool outside the allowlist, or a forbidden call succeeds | Real probe on Windows, Claude Code 2.1.332 |
| Subscription credentials reach the gateway | Routed child: `ANTHROPIC_API_KEY` and `CLAUDE_CODE_OAUTH_TOKEN` removed, separate config dir; the native path never sees gateway variables | Flow test (environment capture) |
| Secrets in git, logs, reports, exports | OS secret store; stdin or child-environment transport only; exact-value plus pattern redaction; tildified reports; sanitized export allowlist; secret scan of the tree and history | Tests (installer secrets, export); `npm run scan:history` |
| Secrets file committed | Importer refuses paths inside the repository; `.gitignore`; CI check | Tests, CI |
| Gateway exposed to the network | Port bound to 127.0.0.1; anonymous requests rejected; verified at every start (stops on failure) | Real Docker test (Windows); CI Linux job |
| Gateway exfiltration or SSRF | Internal network, DNS sinkhole, gate allows only TLS 443 to exact allowlisted hosts and refuses private addresses; direct egress probe at start | Real Docker test |
| Prompt logging at rest | Call logs on tmpfs; routed key `noLog` | Compose test |
| Paid usage or budget bypass | Billing disabled; free-model allowlist (`:free` enforced for OpenRouter); no `auto/*`; $0 prices make budgets enforceable; daily token cap; rotation limited to once per 24 h | Config validation tests |
| Silent model substitution | `profiles.mjs` fails with `MODELS_UNAVAILABLE` and never replaces a model | Static test |
| Supply chain | Commit-pinned git sources, exact PyPI versions, image pinned by index digest (verified per architecture in CI), no npm dependencies; updates require `--apply` after reviewing the lock diff | Lock validation tests, CI |
| Config destroyed by the installer | Leaf merge (user wins), ownership hashes, backups before every write, automatic rollback, token-checked locks | Installer tests (preservation, rollback, resume, uninstall, concurrency) |
| Concurrent runs corrupt state | Atomic writes; cross-process lock with serialized stale breaking | 12 × 10 concurrent-process test |
| Other local users read state | Owner-only data, secrets and state directories (ACL or 0700) | Permission test |

## DeferredToolPlaceholder

Claude Code 2.1.332 can add a tool named `DeferredToolPlaceholder` to API requests ("Reserved placeholder that keeps deferred tool loading active; never call this tool"). In the shipped binary it is a request-only stub with an empty input schema and `defer_loading`, behind a server-controlled feature flag.

Observed on Windows against a mock model: without extra settings it **is** offered to a restricted routed session even with `--tools`. With `ENABLE_TOOL_SEARCH=false` it is not, and only the five allowed tools are offered. Calling it, `ToolSearch`, `Agent` or `Task` returned an error. The control run without isolation flags offered extra tools and accepted such calls.

The probe tolerates the stub only while it has no parameters and no server tool type. This is undocumented Claude Code behaviour: re-run the probe after every Claude Code upgrade.

## Residual risks (accepted, documented)

- Organisation-managed settings apply even in restricted mode and could set a model or tools. The probe runs with whatever the machine has.

- Free providers may train on whatever is routed to them. Route only public or synthetic code.
- The OmniRoute dashboard password is the only admin authentication. Anyone with local admin rights, or with access to the Docker daemon, can read container environment and volumes.
- The isolation depends on Claude Code's own `--restricted` enforcement. It is probed only when you ask for it (`ignideck doctor --isolation-probe`); the gate then requires that result to match the OS, CPU architecture and Claude Code version. The record is unsigned local state, and changes to Ignideck, its routed settings or managed settings do not invalidate it.
- The routed system prompt contains the sanitized copy's path. Under the Ignideck data directory, that path includes the user's home path.
- Protection by name catches only repositories whose path or origin contains a pattern configured on that machine. Any other confidential repository relies on the native-only default.
- Private names must never be committed. The secret scan checks for this machine's protected names, but CI cannot know them: scan locally before pushing.
