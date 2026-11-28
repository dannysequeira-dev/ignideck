// OPT-IN (IGNIDECK_IT_DOCKER=1): starts the generated OmniRoute project under an isolated name and port, runs the
// runtime isolation checks (loopback-only port, internal network, direct egress blocked, gate refuses unknown hosts,
// anonymous inference rejected), then removes containers and the test volume. No provider keys are used.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { sandbox, useSandbox, repo } from "../helpers.mjs";

const enabled = process.env.IGNIDECK_IT_DOCKER === "1";

test("generated gateway enforces its isolation controls on this platform", { skip: !enabled && "set IGNIDECK_IT_DOCKER=1", timeout: 900000 }, async () => {
  const sb = sandbox("it-docker"); const restore = useSandbox(sb);
  const cfg = JSON.parse(fs.readFileSync(path.join(repo, "ignideck.config.json"), "utf8"));
  Object.assign(cfg.omniroute, { projectName: "ws-it", container: "ws-it-omniroute", gateContainer: "ws-it-gate", port: 20199 });
  const cf = path.join(sb.root, "cfg.json"); fs.writeFileSync(cf, JSON.stringify(cfg));
  process.env.IGNIDECK_CONFIG_FILE = cf;
  process.env.IGNIDECK_OMNIROUTE_URL = "http://127.0.0.1:20199";
  const { loadConfig, loadLock } = await import("../../src/core/config.mjs");
  const OR = await import("../../src/components/omniroute.mjs");
  const { openStore } = await import("../../src/secrets/index.mjs");
  const { anonymousRejected } = await import("../../src/components/omniroute-client.mjs");
  const c = loadConfig(cf), lock = loadLock();
  const store = openStore(c);
  const ctx = { cfg: c, lock, store: () => store };
  try {
    fs.mkdirSync(OR.omnirouteDir(), { recursive: true });
    for (const [f, t] of OR.renderFiles(c, lock)) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); }
    await OR.omniStart(ctx, { skipVerify: true });
    assert.deepEqual(OR.verifyIsolation(c), []);
    assert.equal(await anonymousRejected(c), true);
    assert.ok(!fs.existsSync(path.join(OR.omnirouteDir(), "run", "omniroute.env")), "env file removed after start");
  } finally {
    spawnSync("docker", ["compose", "-f", OR.composeFile(), "-p", "ws-it", "down", "-v"], { encoding: "utf8" });
    delete process.env.IGNIDECK_CONFIG_FILE;
    restore(); sb.cleanup();
  }
});
