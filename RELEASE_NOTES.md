# Ignideck v0.1.0-alpha.1

**Ignite your development workflow.** One configuration. One command. Every workstation.

The first public alpha of Ignideck is a reproducible, local-first environment manager for AI-assisted development, built around Claude Code and an optional OmniRoute gateway. This is an experimental prerelease, not a production-ready security boundary.

## Highlights

- **Reproducible setup:** shared Node.js installer with Windows PowerShell and POSIX bootstraps, selective components, dry runs, offline planning, resume, backups, repair, idempotency and rollback.
- **Unified CLI:** `ignideck` and the backward-compatible `workstation` alias; shell functions for development workflows without replacing the original `claude` executable.
- **Native model strategy:** optional `opusplan`, Haiku exploration, Sonnet implementation and Opus architectural analysis, preserving existing user settings and agents.
- **Development tooling:** managed profiles, Ponytail, Agent Skills, Graphify, Spec Kit and Task Observer.
- **Credential storage:** OS-backed secret stores and an opt-in encrypted vault; no plaintext credential fallback.
- **Optional model routing:** a local OmniRoute gateway with a pinned image, loopback binding, restricted egress and explicit routing profiles.
- **Persistent recovery:** native-first checkpoints, policy-gated assisted handoff, sanitized workspace copies and reviewable patches. The journal acknowledges individual events durably, handles late events, and blocks automatic continuation when journal integrity is uncertain.
- **Reliability fixes:** deterministic checkpoint selection, portable shell syntax checks, lock-race handling and a corrected manual-only provider integration workflow.

## Validation

The stabilization candidate `a84066fefb29c77acee34611fc1c921948f0dca7` passed **24/24 GitHub Actions job executions**: 12/12 on [push](https://github.com/dannysequeira-dev/ignideck/actions/runs/46115048333) and 12/12 on [pull request](https://github.com/dannysequeira-dev/ignideck/actions/runs/46115051526). The final documentation and release revision must pass the same required checks before tagging.

| Evidence | Result |
| --- | --- |
| Windows x64 and ARM64 | CI passed (Node 22), including real DPAPI checks |
| Ubuntu x64 and ARM64 | CI passed (Node 20/22/24 on x64; Node 22 on ARM64) |
| macOS Intel and Apple Silicon | CI passed (Node 22) |
| Debian bookworm and Arch Linux | Container CI passed |
| Static security and full-history scan | Passed |
| Real Linux Docker gateway isolation | Passed without provider credentials |
| Local Windows 11 x64 / Node 26 suite (maintainer report) | 134 passed, 0 failed, 2 skipped (Zsh unavailable) |
| Repeated journal and run-order/lock tests (maintainer report) | 40/40 and 10/10 suites passed, respectively |

The standard unit and end-to-end suites use test doubles. Linux and macOS CI also validate real shell syntax; the Windows x64 baseline has earlier real local DPAPI, Docker, isolated installation and Claude Code 2.1.332 isolation-probe evidence using a mock model. Those earlier integration results were not rerun for the final journal fix. Passing CI does not establish full installation, native keyring support or routed isolation on every platform. Real provider inference and real subscription exhaustion are not validated by this release.

## Getting started

Follow the [quick start](https://github.com/dannysequeira-dev/ignideck#quick-start). Start native-only; Docker and provider credentials are optional. Authenticate Claude Code separately on each machine. Existing pre-release installations should follow the [migration guide](https://github.com/dannysequeira-dev/ignideck/blob/main/docs/migration.md), using a dry run before adoption.

This prerelease is distributed through GitHub source archives. The npm package remains private; no npm, Homebrew or WinGet publication is included.

## Important limitations

- Windows x64 is the validated routed platform. Every routed session requires a passed local isolation probe matching OS, CPU architecture and Claude Code version; other platforms additionally require explicit owner opt-in. Re-run the probe after relevant upgrades or configuration changes.
- Routed execution is experimental, restricted and intended only for approved public or synthetic code. Free-tier availability and provider privacy terms can change; local budgets do not prevent provider-side charges. Keep private projects native-only.
- Recovery is assisted, not transparent. Routed sessions start fresh, cannot run shell commands, and return patches for review. The journal does not guarantee exactly-once delivery for events that never reach disk or durability across sudden power loss. Clock changes can affect ordering.
- Full desktop installation, real Keychain and Secret Service integration, and real provider inference remain unverified outside the documented evidence.

See [known limitations](https://github.com/dannysequeira-dev/ignideck/blob/main/docs/known-limitations.md), [security policy](https://github.com/dannysequeira-dev/ignideck/blob/main/SECURITY.md) and [provider guide](https://github.com/dannysequeira-dev/ignideck/blob/main/docs/providers.md) before enabling routing.

## License and independence

Ignideck is independent of Anthropic and all named upstream projects. Original software and documentation are licensed under MIT; fetched components retain their own terms. See [third-party notices](https://github.com/dannysequeira-dev/ignideck/blob/main/THIRD_PARTY_NOTICES.md).

Feedback is welcome in [GitHub Discussions](https://github.com/dannysequeira-dev/ignideck/discussions). Report reproducible bugs in [Issues](https://github.com/dannysequeira-dev/ignideck/issues) and security vulnerabilities privately through the security policy.
