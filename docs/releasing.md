# Release process

Ignideck is distributed through GitHub source and releases for now. The package is private in the npm sense (`private: true` prevents accidental registry publication), not in the repository-visibility sense. The original code and documentation use MIT; see third-party notices for upstream terms. The initial alpha is prepared through reviewed pull requests; a release exists only after its tag and GitHub prerelease are published.

## Initial alpha: v0.1.0-alpha.1

### Initial release readiness

- [x] The reviewed source is public; the stabilization PRs have been merged without rewriting main.
- [x] Version in `package.json` is `0.1.0-alpha.1`; npm remains `private: true`.
- [x] Required routed isolation gate, portable shell checks, checkpoint ordering and concurrent journal durability implemented.
- [x] Stabilization candidate `a84066f`: [push](https://github.com/dannysequeira-dev/ignideck/actions/runs/46115048333) and [pull request](https://github.com/dannysequeira-dev/ignideck/actions/runs/46115051526) each passed all 12 CI jobs.
- [x] Main is protected by an active ruleset requiring pull requests, linear history and all 12 GitHub Actions status checks; no bypass is configured.
- [x] Release notes and validation documentation prepared using the recorded evidence; remaining limitations retained.
- [ ] Maintainer confirms the name and social preview are appropriate for public release, including third-party marks and accurate security/platform claims. Keep the approved terminal-and-lightning mark and palette; no formal trademark clearance is asserted.
- [ ] Maintainer reviews the MIT copyright notice, third-party notices, dependency pins, final diff (including any binary assets), and verifies no private data or old recovery bundles are reachable through release refs.
- [ ] Merge the documentation PR, confirm the exact final main commit, and verify all required CI jobs, including the full-history privacy scan. Do not weaken checks to obtain a green run. Record the final CI URL with the release.
- [ ] Configure release-tag protection before publishing; allow authorized tag creation but prevent unauthorized updates or deletion. Keep npm publication disabled.
- [ ] Publish the GitHub prerelease only after the above checks; GitHub records the actual publication date.

Live-provider inference is separate, opt-in and not implied by standard CI. Full platform installation and real desktop keyrings are not inferred from green mocked tests or dry runs. See [known limitations](known-limitations.md).

### Security gate: routed sessions

Implemented in `routedPlatformCheck` (`src/claude-auto/engine.mjs`). Every routed entry point requires a successful local isolation probe bound to the current OS, CPU architecture and installed Claude Code version, and rejects missing, failed or mismatched records. Platforms other than `win32-x64` also require explicit owner opt-in. The gate is checked again immediately before a routed session starts. Native execution is not gated.

Evidence (2026-11-27, Windows 11 x64, Claude Code 2.1.332): `test/unit/routed-gate.test.mjs` (mocked: both entry points, Windows ARM64 rejection, changed version, different architecture and OS, missing, failed and matched probes, native operation with routing blocked); the real `ignideck doctor --isolation-probe` and both tests in `test/integration/isolation-probe.test.mjs` passed. Tool permissions, egress and provider policies are unchanged.

The later portability, run-order and journal fixes passed the standard local checks (134 passed, 0 failed, 2 local Zsh skips reported) and the stabilization CI matrix. The earlier real Claude Code isolation probe and opt-in isolation tests were not rerun after the journal fix. Real Zsh checks passed in Linux and macOS CI, not on the local Windows machine. A missing `pwsh` still skips PowerShell syntax checks silently ([shell syntax validation](known-limitations.md#shell-syntax-validation)).

Before relying on routed execution, rerun the real probe on the intended platform after changes to Ignideck, Claude Code or relevant configuration. Limits of the record are listed in [known limitations](known-limitations.md#claude-code-upgrades).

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

Use the prepared [`RELEASE_NOTES.md`](../RELEASE_NOTES.md) after verifying the exact tagged revision. Add the final CI run URL to the GitHub release body; do not modify the tagged source or manufacture a date or test result. Keep the recorded validation evidence and limitations. Do not claim that the alpha is production-ready or that provider routing is unlimited or transparent. GitHub provides source archives from the tag; any additional installable artifact should be reproducible and independently verified. Do not include private exports, secret files, logs or recovery bundles.

Future packaging through npm, Homebrew, WinGet or other registries requires a separate review. No registry publication is authorized by this document.
