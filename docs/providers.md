# Providers: privacy, quotas and costs

Routed execution is optional. It sends a **sanitized copy of a workspace's tracked files** to third-party model
providers through the local OmniRoute gateway. Read this page before you classify any workspace as
`confirm-fallback` or `public-fallback`. Native Claude Code (`claude`, `claude-native`, `claude-auto` in a
`native-only` workspace) never uses these providers.

## What this is not

- **Not unlimited.** Every provider applies its own rate limits, daily request caps and token limits. The gateway
  adds stricter per-key limits on top (`omniroute.routedKey`). When those run out, routed sessions fail. Nothing
  else takes over.
- **Not seamless.** Switching from native Claude Code to a routed session is an assisted handoff with explicit steps
  and approvals (see [handoff](handoff.md)). A routed session uses different models, has fewer tools (no shell, no
  web, no MCP), and starts from a written handoff, not from the native conversation.
- **Not equivalent quality.** Routed models aren't Claude. Review their output, and verify it natively before you apply it.
- **Not affiliated.** Ignideck isn't endorsed by Anthropic or by any provider. Each provider's terms apply
  to your own account.

## Privacy

| Provider | Role in the manifest | What to know |
|---|---|---|
| Gemini (Google AI Studio) | primary routed | Free-tier usage may be used by Google to improve its products, and may be reviewed by humans. Paid tiers have different terms. Check the current Gemini API terms for your account and region |
| OpenRouter | fallback, `:free` models only | OpenRouter forwards requests to the model's host. Free endpoints may log prompts or train on them, depending on that host. Set your OpenRouter privacy settings (for example, disallow training and logging providers) before routing anything |
| Groq | connected, **not routed** | Stored and allowlisted for egress, but excluded from routing (its free-plan TPM is too small for Claude Code-sized requests). Zero-data-retention is an account setting |
| Mistral | excluded | Not stored or allowlisted by default |

Ignideck limits what can leave your machine. It **cannot control what a provider does with the data it receives**:

- Only workspaces explicitly classified `confirm-fallback` or `public-fallback` are ever routed. The default is
  `native-only`, and names matching a protected-workspace pattern (`ignideck protect add <name>`) can never be routed.
- Only tracked files are copied. Untracked and ignored files, secret-like paths, symlinks and submodules are
  withheld, and a credential-pattern scan refuses the copy on a match.
- The routed key has `noLog`, and gateway call logs live in memory (tmpfs) only. This governs the local gateway,
  not the provider.

**Route only code you would be comfortable publishing.**

## Quotas

Free tiers change without notice. The values below were observed when the routing profiles were validated (2026-11-27). Treat them as indicative only:

- OpenRouter `:free` models: about 50 requests per day per account without credit (more with purchased credit), plus per-minute limits.
- Gemini free tier: small per-model, per-minute and per-day limits. Some models offer no free quota at all.
- The gateway's own per-key limits: 30 requests/min, 4 concurrent sessions, 3,000,000 tokens/day.

An agentic Claude Code session can make many requests in a few minutes, so expect `429` responses and fallbacks
within a profile. The capacity check before a handoff can't see per-model quotas without spending them. A routed run may therefore fail fast (`routed-failed`).

## Costs

- **Billing is disabled** in the gateway (`omniroute.billing = "disabled"`, enforced by `validateConfig`). The routed
  key may call only the six models in the seven validated profiles. OpenRouter models must be `:free`, and `auto/*`
  routers are refused.
- Budgets of $1/day and $10/month are set on the routed key, with explicit $0 prices so they can be enforced.
- **You can still incur costs** in these cases:
  - you attach a paid plan, billing account or credit to a provider account whose key you import
  - a provider changes a model from free to paid, or its pricing
  - you edit the manifest to allow paid models

  Ignideck can't see your provider-side billing. Use keys from accounts **without billing enabled**, or set spending caps with the provider.
- Docker Desktop has its own license terms, which may require a paid subscription for some organisations.
- Claude Code itself is governed by your Anthropic plan. Ignideck never changes or reads its login.

## Rotating and removing keys

- `ignideck secrets rotate <KEY> --secrets-file <file>` replaces a provider key and updates the gateway
  connection. Rotation is limited to once per 24 h unless you pass `--reason compromise`.
- `ignideck secrets delete <KEY>` removes a key from the local store. Also revoke it in the provider's console.
