# Ignideck v0.1.0-alpha.1 — draft release notes

> **Unreleased draft.** Review against the final commit and actual CI results before using these notes to publish a GitHub prerelease. The security and branding gates in [docs/releasing.md](docs/releasing.md) are still pending at the preparation snapshot.

Ignideck is a reproducible, local-first environment manager for AI-assisted development, built around Claude Code and an optional OmniRoute gateway. This first alpha focuses on installation, non-destructive configuration, recovery and a unified CLI.

## Highlights

- PowerShell and POSIX bootstrap scripts backed by a shared Node.js installer, with planning, selective components, idempotency, resume, backups and rollback.
- Unified `ignideck` CLI; `workstation` remains a compatibility alias. Generated shell functions retain the original `claude` executable.
- Optional native model strategy: `opusplan`, Haiku exploration, Sonnet implementation and Opus architectural analysis. Existing user settings and custom agents are preserved.
- Tool profiles, Graphify, Spec Kit and Task Observer integration. OS-backed credential storage with an opt-in encrypted vault.
- Native-first checkpoints and an assisted, policy-gated recovery workflow. Optional routed execution works on a sanitized workspace copy and returns a patch. Never use it with confidential code.
- Optional local OmniRoute gateway with pinned image, loopback binding, restricted egress and explicit routing profiles. Provider accounts, terms, quotas and possible charges remain the user's responsibility.

## Validation snapshot

- Windows 11 x64, local, PowerShell with WSL Bash: 108 tests passed, 0 failed and 2 skipped (Zsh unavailable) with the routed gate and shell portability fixes. `npm run check`, `npm run scan` and `npm run scan:history` passed.
- With the routed gate fix, before the shell portability fix: the real Claude Code 2.1.332 isolation probe (mock model) and both opt-in isolation integration tests passed. Earlier sandboxed clean installation, real DPAPI and Docker checks.
- Shell syntax: real WSL Bash and Git Bash validation; Zsh syntax is **not validated** locally. PowerShell syntax checks still depend on `pwsh` being present. See [shell syntax validation](docs/known-limitations.md#shell-syntax-validation).
- Linux x64: 87/90 tests passed and 3 Windows-specific tests skipped in a container with Node 22.16.0 on the release-preparation snapshot, before the routed gate fix. Earlier Debian and Arch container tests are separate evidence.
- GitHub Actions: pending at this snapshot; replace this line with results for the exact final commit.
- No real provider inference was tested in this portable codebase. Real subscription exhaustion is simulated. Linux and macOS desktop integrations, real keyrings and ARM64 remain unvalidated unless additional evidence is recorded.

## Installation and upgrade

Follow [the README](README.md#quick-start). Start native-only; Docker and provider credentials are optional. Authenticate Claude Code separately on each machine. Existing pre-release installations should follow [migration](docs/migration.md), using a dry run before adoption. Keep `private: true` in the package metadata: no npm release is being made.

## Limitations and safety

See [known limitations](docs/known-limitations.md), [security policy](SECURITY.md) and [provider guide](docs/providers.md). Every routed entry point requires a passed isolation probe matching the OS, CPU architecture and installed Claude Code version; platforms other than Windows x64 also require owner opt-in. Do not interpret a green unit test run as production-grade isolation or full platform support.

Ignideck is independent of Anthropic and all named upstream products. The original software is licensed under MIT; upstream components retain their own terms. [Third-party notices](THIRD_PARTY_NOTICES.md) list the fetched components and licenses.
