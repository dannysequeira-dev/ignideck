// OPT-IN (IGNIDECK_IT_PROVIDERS=1): bounded real-provider check through a running, initialised OmniRoute.
// At most one request per listed profile (2 total), max_tokens 16, 60 s timeout. A 429 is reported as quota
// exhaustion (free tiers are small), not as a failure of Ignideck. Never touches paid routes.
import { test } from "node:test";
import assert from "node:assert/strict";

const enabled = process.env.IGNIDECK_IT_PROVIDERS === "1";
const PROFILES = ["coding-fast", "coding-balanced"];

test("routed profiles answer through the real gateway (bounded)", { skip: !enabled && "set IGNIDECK_IT_PROVIDERS=1 with OmniRoute running", timeout: 180000 }, async () => {
  const { loadConfig } = await import("../../src/core/config.mjs");
  const { openStore } = await import("../../src/secrets/index.mjs");
  const { gatewayBase } = await import("../../src/components/omniroute-client.mjs");
  const cfg = loadConfig();
  const token = openStore(cfg).get("omniroute.inference");
  assert.ok(token, "no inference credential");
  const results = {};
  for (const model of PROFILES) {
    const r = await fetch(`${gatewayBase(cfg)}/v1/messages`, {
      method: "POST", signal: AbortSignal.timeout(60000),
      headers: { "content-type": "application/json", "anthropic-version": "2023-06-01", authorization: `Bearer ${token}` },
      body: JSON.stringify({ model, max_tokens: 16, messages: [{ role: "user", content: "Reply with the single word: pong" }] }),
    });
    results[model] = r.status;
    if (r.status === 429) { console.log(`${model}: 429 (free quota exhausted; not a failure)`); continue; }
    assert.equal(r.status, 200, `${model} -> ${r.status}`);
  }
  // Paid / non-allowlisted routes must be refused for the routed key.
  const paid = await fetch(`${gatewayBase(cfg)}/v1/messages`, { method: "POST", headers: { "content-type": "application/json", "anthropic-version": "2023-06-01", authorization: `Bearer ${token}` }, body: JSON.stringify({ model: "openrouter/openai/gpt-4o", max_tokens: 1, messages: [{ role: "user", content: "x" }] }) });
  assert.ok(paid.status >= 400 && paid.status < 500, `non-allowlisted model returned ${paid.status}`);
  console.log(JSON.stringify(results));
});
