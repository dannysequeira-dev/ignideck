# Tooling hierarchy (all repositories)

When instructions conflict, the earlier item wins.

1. The repository's CLAUDE.md: architecture, conventions, restrictions and required validations.
2. Spec Kit, where the repository has `.specify/`: specify, plan and implement with it, not with the
   Agent Skills spec/plan equivalents.
3. Graphify, where `graphify-out/graph.json` exists: architecture, dependency and impact questions only.
4. Agent Skills: one specialised procedure when the task needs it, never as a default workflow.
5. Ponytail, when its profile enables it: brevity and small diffs. It never removes a validation, test or
   quality gate required above.

Refresh a graph with `claude-graph-refresh` (or `ignideck graph-refresh`), once, after a relevant code
change is complete. Plugins are off by default; the profile commands (`claude-dev`, `claude-arch`, `claude-qa`,
`claude-improve`) enable them per session.
