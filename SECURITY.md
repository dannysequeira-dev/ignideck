# Security policy

Report vulnerabilities through [GitHub private vulnerability reporting](https://github.com/dannysequeira-dev/ignideck/security/advisories/new) (the repository's **Security** tab, then **Report a vulnerability**). Do not open a public issue for a security problem. This is a personal, best-effort project with no response-time guarantee.

This project is independent and not affiliated with Anthropic or any upstream project. Vulnerabilities in Claude Code, OmniRoute or a provider belong with those projects.

## Supported versions

Ignideck is an early alpha. Security fixes target the current development branch; no long-term support or production security assurance is promised.

When reporting, include the affected commit or version, OS and architecture, Claude Code version, minimal synthetic reproduction and impact. Redact credentials and confidential data. Do not send entire transcripts or recovery bundles.

## Never committed, exported or logged

- API keys, OAuth credentials, Claude subscription tokens and browser cookies
- DPAPI and Keychain blobs, the encrypted vault, and `*.clixml` files
- Conversations, transcripts, history, memory and project state from `~/.claude`
- Private repository content, code graphs and indexes
- Docker volumes, including the OmniRoute data volume, which holds provider credentials
- Historical checkpoints, and absolute paths that contain a user name

`npm run scan` and `npm run scan:history` check for known patterns and local privacy identifiers for the working tree, every commit, commit messages and author/committer identities (which must be noreply addresses or the maintainer's authorized professional address, listed exactly in `scripts/secret-scan.mjs`). Personal identifiers are derived at runtime: the OS user name, home paths, the git identity, this machine's protected-workspace names, and an optional deny list (`IGNIDECK_SCAN_DENYLIST=<file>`). CI is configured to run both. Scanners are defense in depth, not proof that no secret exists. Run `npm run scan:history` locally before every push: CI can't know your private names.

## Secret handling

- Secrets come from a file outside the repository. The importer refuses a path inside it.
- They are stored in the OS secret store: DPAPI on Windows, Keychain on macOS, Secret Service on Linux. The AES-256-GCM vault is opt-in.
- When no secure backend is available, the installer stops and prints setup instructions. It never falls back to plain text.
- Values travel only through the stdin of trusted system tools or the environment of the child process that needs them. They are never in process arguments.
- Every value read at runtime is registered for exact-match redaction, in addition to pattern redaction.
- The OmniRoute environment file is written only to start the containers, with owner-only permissions, and deleted right after.
- Gateway credentials (signing secrets, routed key, read token) are generated fresh for each installation.
- Rotation is limited to once every 24 hours unless `--reason compromise` is given. This stops rotation from being used to reset usage limits.

## Boundaries

- The Claude subscription is used only by the real `claude` executable, with its own login. Routed sessions run with `ANTHROPIC_API_KEY` and `CLAUDE_CODE_OAUTH_TOKEN` removed, and with a separate `CLAUDE_CONFIG_DIR`.
- Every unclassified workspace is native-only by default. Workspaces whose path or origin matches a protected-workspace pattern are locked to native-only. The patterns live in the machine-local config (`ignideck protect add <name>`), never in the repository. An unreadable pattern list fails closed.
- OmniRoute listens on 127.0.0.1 only. Its only route out is the gate, which allows TLS on port 443 to exact allowlisted hosts. Mistral is excluded and Groq is not routed.
- Gateway policy disables paid routing and restricts the routed key to the six configured models in the seven profiles. This cannot disable provider-side billing or guarantee free availability. Use provider accounts without billing enabled or provider-side spending caps.
- Route only explicitly approved public or synthetic content. Pattern filtering is incomplete, and provider retention/training is outside Ignideck's control.

See [docs/threat-model.md](docs/threat-model.md).

## Current isolation limitation

The portable implementation was probed with real Claude Code 2.1.332 and a mock model on Windows x64. Every routed execution requires a passed probe recorded on that machine for the current OS, CPU architecture and installed Claude Code version; other platforms, including Windows ARM64, also require explicit owner opt-in. **Run `ignideck doctor --isolation-probe` before routing and after every Claude Code update.** If it fails, stay native-only.

The probe record is a local, unsigned file. It protects against stale or mismatched validation, not against someone who can edit your data directory, and it is not invalidated by changes to Ignideck itself, its routed tool settings or Claude Code's managed settings: rerun the probe after those too. See [known limitations](docs/known-limitations.md) and [provider policies](docs/providers.md).
