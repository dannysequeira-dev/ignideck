# Security policy

Report vulnerabilities privately through GitHub's private vulnerability reporting (the repository's **Security** tab, then **Report a vulnerability**). Do not open a public issue for a security problem. This is a personal, best-effort project with no response-time guarantee.

This project is independent and not affiliated with Anthropic or any upstream project. Vulnerabilities in Claude Code, OmniRoute or a provider belong with those projects.

## Never committed, exported or logged

- API keys, OAuth credentials, Claude subscription tokens and browser cookies
- DPAPI and Keychain blobs, the encrypted vault, and `*.clixml` files
- Conversations, transcripts, history, memory and project state from `~/.claude`
- Private repository content, code graphs and indexes
- Docker volumes, including the OmniRoute data volume, which holds provider credentials
- Historical checkpoints, and absolute paths that contain a user name

`npm run scan` and `npm run scan:history` enforce this list for the working tree, every commit, commit messages and author/committer identities (which must be noreply addresses or the maintainer's authorized professional address, listed exactly in `scripts/secret-scan.mjs`). Personal identifiers are derived at runtime: the OS user name, home paths, the git identity, this machine's protected-workspace names, and an optional deny list (`IGNIDECK_SCAN_DENYLIST=<file>`). CI runs both. Run `npm run scan:history` locally before every push: CI can't know your private names.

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
- Billing is disabled. The routed key may call only the 6 free models in the 7 validated profiles.

See [docs/threat-model.md](docs/threat-model.md).
