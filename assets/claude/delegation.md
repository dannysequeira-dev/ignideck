## Model delegation (managed by Ignideck)

Each subagent starts cold and costs tokens. Do trivial work yourself: a known file, one or two searches, a small
edit. Delegate only when the task is large enough to repay that cost:

- `Explore` ({{EXPLORATION}}, read-only): substantial exploration, file discovery, extraction, simple analysis.
- `implementer` ({{IMPLEMENTATION}}): self-contained implementation and routine engineering.
- `architect` ({{ARCHITECTURE}}, read-only): complex planning, architecture, hard debugging, security analysis.

Keep each agent's own model: no per-call model override unless the user asks for one.
