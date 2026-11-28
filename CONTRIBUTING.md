# Contributing to Ignideck

Thank you for helping make AI development environments reproducible. Ignideck is an early-stage, CLI-first independent project. Focus on correctness, portability, non-destructive configuration management and security before adding new integrations.

## Before starting

- Read the [README](README.md), [architecture](docs/architecture.md), [known limitations](docs/known-limitations.md) and [threat model](docs/threat-model.md).
- Use [Discussions](https://github.com/dannysequeira-dev/ignideck/discussions) for questions or design proposals and [Issues](https://github.com/dannysequeira-dev/ignideck/issues) for actionable defects. Search existing threads first.
- Report security issues privately as described in [SECURITY.md](SECURITY.md). Never open a public issue containing a vulnerability, credential, private file, full session transcript or recovery bundle.
- Discuss large architectural changes, new providers or dependencies before implementation. The initial alpha is feature-frozen; fixes and release readiness take priority.

## Development setup

Fork the repository, clone your fork to a stable directory, create a branch and use a supported Node.js release (minimum 20.10). There are no npm dependencies to install for the core tests.

```bash
git clone https://github.com/<your-github-login>/ignideck.git
cd ignideck
git switch -c fix/describe-the-change
npm run check
npm test
npm run scan
```

Use the project's synthetic workspaces, test doubles and temporary homes. Do not test against an active personal or employer-owned Claude configuration. Tests that alter Docker resources must use isolated names and ports and clean up afterwards. Do not use live provider credentials for normal CI or test fixtures.

## Implementation guidelines

- Use English in source, comments, documentation, CLI messages and commits.
- Keep shared behavior in Node.js; use small platform-specific adapters where needed. Retain supported PowerShell, Bash and Zsh behavior and the `workstation` compatibility alias.
- Prefer small, reversible changes. Keep the standard-library-only core unless a dependency is explicitly approved.
- Preserve user-owned settings, managed file ownership, atomic backups, rollback and idempotency. Do not silently install prerequisites or elevate permissions.
- Treat every unclassified workspace as `native-only`. Never widen egress, tool permissions, model allowlists, billing permissions or workspace routing without a reviewed security rationale and regression tests.
- Keep secrets out of files in the checkout, arguments, logs and Git history. Sanitize paths, test data and diagnostics. Do not export user skills, transcripts, graphs or other private state.
- Do not introduce paid routes or automatic provider substitutions. Changes to provider model IDs require fresh capability, pricing, privacy and availability review.
- Pin upstream changes in `ignideck.lock.json` and update [third-party notices](THIRD_PARTY_NOTICES.md). Keep GitHub Actions pinned to verified full commit SHAs with human-readable version comments.
- Document the actual evidence. Do not label a mock test, container test or dry run as full platform validation.

## Validation

| Command | Purpose |
| --- | --- |
| `npm run check` | Static syntax checks for repository files and available interpreters; reports unchecked shell scripts as `NOT VALIDATED` (a missing `pwsh` is still skipped silently; see [shell syntax validation](docs/known-limitations.md#shell-syntax-validation)) |
| `npm test` | Standard unit and end-to-end suite with synthetic inputs |
| `npm run scan` | Working-tree privacy and secret checks |
| `npm run scan:history` | Full-history privacy and secret checks; run locally before pushing |
| `npm run test:integration` | Integration harness; opt-in tests skip unless explicitly enabled |

Opt-in integrations are not prerequisites for ordinary documentation or unit-test changes. Review the test source before enabling them. For example, in Bash on an isolated machine:

```bash
IGNIDECK_IT_DOCKER=1 node --test test/integration/docker-gateway.test.mjs
IGNIDECK_IT_CLAUDE=1 node --test test/integration/isolation-probe.test.mjs
```

PowerShell equivalents:

```powershell
$env:IGNIDECK_IT_DOCKER = '1'
try { node --test test/integration/docker-gateway.test.mjs } finally { Remove-Item Env:IGNIDECK_IT_DOCKER }
$env:IGNIDECK_IT_CLAUDE = '1'
try { node --test test/integration/isolation-probe.test.mjs } finally { Remove-Item Env:IGNIDECK_IT_CLAUDE }
```

The clean-install integration (`IGNIDECK_IT_FRESH=1`) downloads upstream tools and may run Docker; use a disposable environment and read the test first. The real-provider workflow is manually gated, requires approved provider accounts and must never be triggered on unreviewed code or with confidential prompts. Record the OS, architecture, runtime versions and whether the evidence is mocked, container-based or real-OS.

## Pull requests

1. Keep one logical change per PR, update tests and docs together, and use clear commits such as `fix(installer): preserve user settings` or `docs(cli): clarify recovery`.
2. Explain the problem, solution, risk and rollback. List commands actually run and distinguish skipped tests from passed tests.
3. Use the pull request template. Do not include screenshots of secrets or raw installation reports.
4. Check `git diff`, staged files and the commit history, then run the checks above. Never push a secret or recovery bundle, even to a branch you plan to delete.
5. Allow maintainers to review upstream licenses and security effects before merging. This is a best-effort community project; response times are not guaranteed.

By submitting a contribution, you confirm that you have permission to contribute it and agree that your original contribution may be distributed under the project's MIT license. Third-party material remains governed by its own terms. Respect the [code of conduct](CODE_OF_CONDUCT.md).
