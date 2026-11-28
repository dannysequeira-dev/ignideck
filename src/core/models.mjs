// Validation of the native model strategy (claude.models). These values are for native Claude Code only; routed
// sessions never receive them (src/claude-auto/engine.mjs#routedEnv). Provider-qualified ids and routing profile
// names are rejected so the two namespaces cannot be mixed.
export const MAIN_ALIASES = ["default", "best", "opus", "sonnet", "haiku", "fable", "opusplan", "opus[1m]", "sonnet[1m]"];
export const AGENT_ALIASES = ["opus", "sonnet", "haiku", "fable", "inherit"];
// Aliases are preferred; a full Anthropic id is accepted for users who deliberately pin one.
const FULL_ID = /^claude-[a-z0-9-]+(\[1m\])?$/;

export const ROLES = ["exploration", "implementation", "architecture"];

export function checkModels(m) {
  const bad = (why) => { throw new Error(`claude.models: ${why}`); };
  if (!m || typeof m !== "object" || Array.isArray(m)) bad("must be an object");
  const unknown = Object.keys(m).filter((k) => !["enabled", "default", ...ROLES].includes(k));
  if (unknown.length) bad(`unknown key(s): ${unknown.join(", ")}`);
  if (typeof m.enabled !== "boolean") bad("enabled must be true or false");
  for (const [k, allowed] of [["default", MAIN_ALIASES], ...ROLES.map((r) => [r, AGENT_ALIASES])]) {
    if (typeof m[k] !== "string" || !(allowed.includes(m[k]) || FULL_ID.test(m[k]))) {
      bad(`${k} must be one of ${allowed.join(", ")} or a full claude-* model id (got ${JSON.stringify(m[k])})`);
    }
  }
  return m;
}
