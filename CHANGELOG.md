# Changelog

## 0.1.0-alpha.1

Initial public prerelease of Ignideck (publication date is recorded by the GitHub release). This is an early alpha, not a production-ready security boundary. See [known limitations](docs/known-limitations.md) for what has and hasn't been
validated.

### Features
- **Installer:** shared Node installer with Windows and POSIX bootstrap scripts: dry runs, offline planning, non-interactive runs, selective components, journaled resume, backups, automatic rollback, idempotency and a sanitized report.
- **CLI:** `ignideck`, with `workstation` as a backward-compatible alias.
- **Developer commands:** Claude Auto, OmniRoute, the profile commands and graph refresh, as functions for pwsh, bash and zsh.
- **Native model strategy** (optional): `opusplan` by default, managed `Explore`, `implementer` and `architect` agents and a short delegation block. On by default for fresh installations only; user settings, agents and instructions are never overwritten ([configuration](docs/configuration.md#native-model-strategy)).
- **Secrets:** DPAPI, Keychain and Secret Service backends, plus an opt-in encrypted vault. Provider keys come from a file outside the repository.
- **OmniRoute** (optional): hardened compose project (digest-pinned image, loopback only, internal network, allowlisted egress gate), runtime isolation checks and a model-availability check that never substitutes models.
- **Claude Auto:** native-first runs with checkpoints and a policy-gated, isolated routed fallback.
- **Graph refresh:** Graphify refresh in Node.

### Security
- Every routed execution requires a passed isolation probe bound to the OS, CPU architecture and installed Claude Code version, on Windows too. Only `win32-x64` is a validated platform; others also need owner opt-in.
- Routed sessions map every native model alias to the routing profile, inherit no model, provider or custom-header variable, refuse `--model` and `--fallback-model`, deny the agent tools and disable deferred tool loading.
- The isolation probe fails on any unlisted tool offered, forbidden call accepted, foreign model id or access outside the sanitized copy.
- Protected-workspace names are machine-local and never shipped.
- GitHub Actions are pinned to commit SHAs. Upstream sources are pinned and recorded in the lock and [third-party notices](THIRD_PARTY_NOTICES.md).
- The secret scan covers the tree, history, commit messages and identities, and PNG metadata.

### Reliability
- Checkpoints are selected by creation time and sequence rather than lexicographical run ID; an unknown explicit run ID is rejected instead of selecting a different run.
- Shell syntax validation uses stdin for Windows and POSIX portability; missing required interpreters fail CI rather than being counted as validated.
- A Windows lock-acquisition cleanup race no longer crashes the waiting process.
- Hosted runner account names no longer cause scanner self-matches; personal path detection is retained and tightened.
- The real-provider integration workflow initializes runner-specific paths in a step and remains manual-only and bounded.
- Claude Auto acknowledges hook journal events one by one: an event published late or out of order is no longer skipped and deleted. Damaged or unpublished records are kept and block automatic continuation ([journal](docs/architecture.md#hook-journal)).

### Validation
- Stabilization candidate `a84066f`: [push](https://github.com/dannysequeira-dev/ignideck/actions/runs/46115048333) and [pull request](https://github.com/dannysequeira-dev/ignideck/actions/runs/46115051526) CI passed 12/12 jobs each, including Windows, Linux and macOS on x64/ARM64, Debian/Arch containers, static security and real Linux Docker isolation. Real provider inference is not covered.
- Local Windows x64 report: 134 passed, 0 failed, 2 Zsh skips; journal suites passed 40/40 repeats, and run-order/lock suites passed 10/10 repeats.

### Compatibility
- Installations made by pre-release builds named `claude-workstation` keep working ([migration](docs/migration.md#from-claude-workstation-to-ignideck)).
