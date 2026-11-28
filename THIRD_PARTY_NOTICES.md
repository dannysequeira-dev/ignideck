# Third-party notices

Ignideck is an independent project. It is **not affiliated with, endorsed by or sponsored by Anthropic**,
OmniRoute, Google, OpenRouter, Groq or any other upstream project or provider named here. "Claude" and "Claude Code"
are trademarks of Anthropic, and the other product names belong to their owners. They're used only to describe compatibility.

## What this repository redistributes

**No third-party code, skills, images or binaries.** Everything in this repository was written for it. The
installer downloads each upstream component at install time, from its original source and at the version pinned in
[`ignideck.lock.json`](ignideck.lock.json). The user's machine fetches it directly, so the user must
accept each upstream's own license or terms.

## Components fetched at install time

Audited on 2026-11-27. "Verified" means the commit, tag or digest exists upstream and the license was read at that exact revision.

| Component | Pinned source | Installed by | License | Notes |
|---|---|---|---|---|
| Claude Code | `@anthropic-ai/claude-code` 2.1.332 (npm), or the official installers | the user (`--install-missing` runs `npm install -g` at the pinned version) | Proprietary, Anthropic commercial terms | Never redistributed, wrapped as `claude` or replaced; its login is never read or exported |
| Ponytail plugin | github.com/DietrichGebert/ponytail @ `ebd8654c2c62` (5.3.3) | git fetch, then `claude plugin install` | MIT (verified) | |
| Agent Skills plugin | github.com/addyosmani/agent-skills @ `e997ac5b9a74` (0.6.18) | git fetch, then `claude plugin install` | MIT (verified) | The pinned commit is not GPG-signed |
| Claude Code Setup plugin | github.com/anthropics/claude-plugins-official @ `6985b2d88dc0`, `plugins/claude-code-setup` 1.0.0 | git fetch, then `claude plugin install` | Apache-2.0 (verified, plugin-level LICENSE) | |
| Task Observer | github.com/rebelytics/one-skill-to-rule-them-all @ `88c5f3e3e2d3` (3.12.0) | git fetch | CC BY 4.0 (verified) | **Attribution:** Task Observer by Eoghan Henn (rebelytics), licensed under CC BY 4.0, https://creativecommons.org/licenses/by/4.0/. Used unmodified |
| Graphify | PyPI `graphifyy` 0.9.119 | `uv tool install` | Apache-2.0 (PyPI metadata and repository) | Upstream: github.com/Graphify-Labs/graphify |
| Spec Kit | PyPI `specify-cli` 1.2.6 | `uv tool install` | MIT (declared by github.com/github/spec-kit) | The PyPI release has no license field and no provenance attestation. The upstream README documents PyPI as the install channel |
| OmniRoute image | Docker Hub `diegosouzapw/omniroute` 3.8.54, index `sha256:2c4c755a…`, amd64 `sha256:2be638c2…`, arm64 `sha256:db0403b7…` | `docker pull` by digest | MIT (verified at upstream commit `1c880c5c`) | The image also contains its base image's components under their own licenses; it is not redistributed here |

Transitive dependencies of the PyPI tools (for example `typer`, `rich`, `mcp`, `pydantic`) are resolved by uv at
install time under their own licenses. They are not pinned by this repository (see
[known limitations](docs/known-limitations.md)).

## Not distributed

- **User skills** (for example the "claudekit" design skills found on the original machine): several declare no
  license and have no recorded upstream, so their redistribution rights are unverified. They are never vendored.
  Install your own copies with `--skills-source <dir>`.
- **claude.ai synced skills:** proprietary and synced by Claude itself; never exported.

## Referenced services

Gemini (Google AI Studio), OpenRouter and Groq are third-party services with their own terms, privacy policies,
quotas and possible costs. See [docs/providers.md](docs/providers.md). Ignideck includes no keys for them.
