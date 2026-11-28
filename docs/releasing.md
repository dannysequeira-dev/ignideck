# Release process

Ignideck is distributed through GitHub source and releases for now. The package is private in the npm sense (`private: true` prevents accidental registry publication), not in the repository-visibility sense. The original code and documentation use MIT; see third-party notices for upstream terms. This is a proposed release procedure, not a record that the first release has happened.

## Initial alpha: v0.1.0-alpha.1

### Required gates before publishing a release

- [ ] Complete trademark/name review, including confusingly similar marks and use of third-party platform marks. Do not imply official affiliation with Anthropic or any integration.
- [ ] Replace the current social-preview security/support claims; describe platform validation accurately. Keep the approved terminal-and-lightning mark and palette.
- [x] Fix the **routed isolation gate** described below and update the evidence and documentation. Verified locally on Windows x64; CI on the release candidate is still covered by the gates below.
- [ ] Confirm the release version in `package.json` and `CHANGELOG.md`; leave npm `private: true`.
- [ ] Review the MIT copyright notice, third-party notices, dependencies and pins.
- [ ] Review the complete diff, including binary assets and file metadata. Run `npm run check`, `npm test`, `npm run scan` and `npm run scan:history` on the exact candidate. Confirm that no private data or old recovery bundles are reachable through Git refs. Keep recovery bundles outside the checkout.
- [ ] First push only the reviewed source; an empty public repository does not need a force push. Do not publish any GitHub release or tag yet.
- [ ] Review every CI job, including skipped and failed jobs, on the exact candidate. Record platform-specific evidence, not blanket support claims. Resolve required failures before tagging. Live-provider inference is separate, opt-in and not implied by standard CI.
- [ ] Apply branch protection or rulesets to `main` using the actual CI check names once available. Avoid weakening checks merely to make a run green.
- [ ] Update the changelog with the actual release date and documented limitations. Commit and verify CI on the final release commit.

### Security gate: routed sessions

Implemented in `routedPlatformCheck` (`src/claude-auto/engine.mjs`). Every routed entry point requires a successful local isolation probe bound to the current OS, CPU architecture and installed Claude Code version, and rejects missing, failed or mismatched records. Platforms other than `win32-x64` also require explicit owner opt-in. The gate is checked again immediately before a routed session starts. Native execution is not gated.

Evidence (2026-11-27, Windows 11 x64, Claude Code 2.1.332): `test/unit/routed-gate.test.mjs` (mocked: both entry points, Windows ARM64 rejection, changed version, different architecture and OS, missing, failed and matched probes, native operation with routing blocked); the real `ignideck doctor --isolation-probe` and both tests in `test/integration/isolation-probe.test.mjs` passed. Tool permissions, egress and provider policies are unchanged.

After the later shell portability fix (2026-11-27, PowerShell with WSL Bash): `npm test` had 108 passes, 0 failures and 2 skips (Zsh unavailable); `check`, `scan` and `scan:history` passed. The real isolation probe and integration tests were not rerun; that fix did not change routed code. Zsh syntax is not validated locally, and a missing `pwsh` still skips PowerShell syntax checks silently ([shell syntax validation](known-limitations.md#shell-syntax-validation)).

Rerun the real probe on the release candidate if the code or Claude Code changes. Limits of the record are listed in [known limitations](known-limitations.md#claude-code-upgrades).

## Validation commands

From the root of the candidate checkout:

```bash
npm run check
npm test
npm run scan
npm run scan:history
git status --short
```

Run `ignideck doctor --isolation-probe` on the intended routed platform with the real installed Claude Code version. Run integration tests in a disposable environment as described in [CONTRIBUTING.md](../CONTRIBUTING.md). Real-provider tests consume quotas and require explicit approval; use only synthetic prompts and never put personal credentials into ordinary CI.

## Tag and release

Only after the gates above pass, tag the verified commit and publish a GitHub prerelease. The following is an example for PowerShell from the repository root, after `main` has already been pushed and all required checks have passed:

```powershell
git status --short
git log -1 --oneline
# Confirm this is the exact reviewed and green commit before proceeding.
git tag -a v0.1.0-alpha.1 -m "Ignideck v0.1.0-alpha.1"
git push origin v0.1.0-alpha.1
gh release create v0.1.0-alpha.1 --repo dannysequeira-dev/ignideck --verify-tag --prerelease --title "Ignideck v0.1.0-alpha.1" --notes-file RELEASE_NOTES.md
```

Update the draft [`RELEASE_NOTES.md`](../RELEASE_NOTES.md) with the verified changes, actual CI and integration evidence, remaining limitations and upgrade instructions before running the release command. Do not publish the draft as-is. Do not claim that the alpha is production-ready or that provider routing is unlimited or transparent. GitHub provides source archives from the tag; any additional installable artifact should be reproducible and independently verified. Do not include private exports, secret files, logs or recovery bundles.

Future packaging through npm, Homebrew, WinGet or other registries requires a separate review. No registry publication is authorized by this document.
