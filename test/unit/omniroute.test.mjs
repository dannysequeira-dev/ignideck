import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { sandbox, useSandbox, repo } from "../helpers.mjs";
import { loadConfig, loadLock } from "../../src/core/config.mjs";
import { composeYaml, allowlistText, adminPayload, dockerArch } from "../../src/components/omniroute.mjs";
import { capacity } from "../../src/components/omniroute-client.mjs";
import { openStore } from "../../src/secrets/index.mjs";
import { startMockOmniroute } from "../mocks/mock-omniroute.mjs";

const cfg = loadConfig(), lock = loadLock();

test("compose keeps every validated hardening control", () => {
  const y = composeYaml(cfg, lock);
  assert.match(y, new RegExp(`image: diegosouzapw/omniroute@${lock.images.omniroute.index}`));
  assert.match(y, /ports: \["127\.0\.0\.1:20128:20128"\]/);
  assert.ok(!/0\.0\.0\.0/.test(y));
  assert.match(y, /inner: \{internal: true\}/);
  assert.match(y, /read_only: true/);
  assert.match(y, /cap_drop: \[ALL\]/);
  assert.match(y, /no-new-privileges:true/);
  assert.match(y, /restart: "no"/);
  assert.match(y, /REQUIRE_API_KEY: "true"/);
  assert.match(y, /dns: \["127\.0\.0\.1"\]/);
  assert.match(y, /\/app\/data\/call_logs:uid=1000,gid=1000,mode=0700/);
  for (const f of cfg.omniroute.disabledFeatures) assert.match(y, new RegExp(`${f}: "false"`));
  assert.ok(!/INITIAL_PASSWORD|JWT_SECRET=/.test(y), "no secrets in compose");
  assert.match(y, /required: false/);
});

test("egress allowlist matches the approved providers exactly", () => {
  const hosts = allowlistText(cfg).split("\n").filter((l) => l && !l.startsWith("#"));
  assert.deepEqual(hosts.sort(), ["api.groq.com", "generativelanguage.googleapis.com", "openrouter.ai"]);
  assert.match(allowlistText(cfg), /Excluded providers: mistral/);
});

test("admin payload: seven priority profiles, six free models, the validated key limits", () => {
  const p = adminPayload(cfg);
  assert.equal(Object.keys(p.profiles).length, 7);
  assert.equal(p.allowedModels.length, 6);
  assert.deepEqual({ rpm: p.routedKey.requestsPerMinute, sessions: p.routedKey.maxSessions, tokens: p.routedKey.tokensPerDay, day: p.routedKey.dailyBudgetUsd, month: p.routedKey.monthlyBudgetUsd, noLog: p.routedKey.noLog, auto: p.routedKey.allowAutoCombos },
    { rpm: 30, sessions: 4, tokens: 3000000, day: 1, month: 10, noLog: true, auto: false });
  assert.ok(p.disabledFlags.includes("OMNIROUTE_EMERGENCY_FALLBACK"));
});

test("admin scripts never substitute models and fail closed on missing ones", () => {
  const s = fs.readFileSync(path.join(repo, "assets/omniroute/admin/profiles.mjs"), "utf8");
  assert.match(s, /MODELS_UNAVAILABLE/);
  assert.match(s, /process\.exit\(4\)/);
  assert.match(s, /strategy: "priority"/);
  const imp = fs.readFileSync(path.join(repo, "assets/omniroute/admin/import-providers.mjs"), "utf8");
  assert.match(imp, /POST", "\/api\/providers"/);
  assert.ok(!/console\.log\([^)]*apiKey/.test(imp), "provider import never prints keys");
});

test("gate: TLS 443 only, exact host allowlist, private ranges refused", () => {
  const g = fs.readFileSync(path.join(repo, "assets/omniroute/gate.mjs"), "utf8");
  assert.match(g, /:443\$/);
  for (const r of ["10.0.0.0", "172.16.0.0", "192.168.0.0", "127.0.0.0", "169.254.0.0", "100.64.0.0"]) assert.ok(g.includes(r), r);
  assert.match(g, /DENY plain-http/);
});

test("pinned image covers this machine's architecture", () => {
  const p = dockerArch();
  assert.ok(p, `unsupported arch ${process.arch}`);
  assert.ok(lock.images.omniroute.platforms[p]);
});

test("capacity check (mock gateway): ok, combo not allowed, no active provider, gateway down", async () => {
  const sb = sandbox("cap"); const restore = useSandbox(sb);
  try {
    const store = openStore(cfg);
    store.set("omniroute.inference", "test-inference-token"); store.set("omniroute.read", "test-read-token");
    const ctx = { cfg, store: () => store };
    let m = await startMockOmniroute();
    process.env.IGNIDECK_OMNIROUTE_URL = m.url;
    assert.deepEqual(await capacity(ctx, "coding-balanced"), { ok: true, providers: ["gemini"] });
    assert.match((await capacity(ctx, "coding-premium")).reason, /not allowed/);
    await m.close();
    m = await startMockOmniroute({ providers: [{ provider: "groq", isActive: true }, { provider: "gemini", isActive: true, testStatus: "error" }] });
    process.env.IGNIDECK_OMNIROUTE_URL = m.url;
    assert.match((await capacity(ctx, "coding-balanced")).reason, /no routed provider/);
    await m.close();
    assert.match((await capacity(ctx, "coding-balanced")).reason, /unavailable/);
  } finally { restore(); sb.cleanup(); }
});
