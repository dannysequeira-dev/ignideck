// The privacy scanner's e-mail policy, run against a throwaway repository with its own git configuration.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { repo } from "../helpers.mjs";

const AUTHORIZED = "danny@dannysequeira.dev";
const PRIVATE = "someone.private@mail.invalid";

// `osUser` replaces the OS account name the scanner sees (a preload in the child; the scanner has no override), so
// hosted-runner and private identities are exercised on every platform.
function scan(authorEmail, content = "clean\n", configured = AUTHORIZED, { osUser, denylist } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ws-scan-"));
  const dir = path.join(root, "repo");
  fs.mkdirSync(path.join(dir, "scripts"), { recursive: true });
  fs.copyFileSync(path.join(repo, "scripts", "secret-scan.mjs"), path.join(dir, "scripts", "secret-scan.mjs"));
  fs.writeFileSync(path.join(dir, "note.txt"), content);
  const globalConfig = path.join(root, "gitconfig");
  fs.writeFileSync(globalConfig, `[user]\n\temail = ${PRIVATE}\n`);
  const env = { ...process.env, GIT_CONFIG_GLOBAL: globalConfig, GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_COMMITTER_NAME: "t", GIT_AUTHOR_EMAIL: authorEmail, GIT_COMMITTER_EMAIL: authorEmail };
  const git = (...a) => assert.equal(spawnSync("git", ["-C", dir, ...a], { env }).status, 0, a.join(" "));
  git("init", "-q"); git("config", "user.email", configured); git("add", "-A"); git("-c", "commit.gpgsign=false", "commit", "-qm", "init");
  const preload = [];
  if (osUser) {
    const hook = path.join(root, "os-user.mjs");
    fs.writeFileSync(hook, `import os from "node:os";\nconst real = os.userInfo;\nos.userInfo = (...a) => ({ ...real(...a), username: ${JSON.stringify(osUser)} });\n`);
    preload.push("--import", pathToFileURL(hook).href);
  }
  if (denylist) {
    env.IGNIDECK_SCAN_DENYLIST = path.join(root, "denylist.txt");
    fs.writeFileSync(env.IGNIDECK_SCAN_DENYLIST, denylist);
  }
  const r = spawnSync(process.execPath, [...preload, path.join(dir, "scripts", "secret-scan.mjs"), "--history"], { env, encoding: "utf8" });
  fs.rmSync(root, { recursive: true, force: true });
  return { code: r.status, out: r.stdout + r.stderr };
}

test("only the exact authorized address (or a noreply one) may appear; every other identity and private e-mail is blocked", () => {
  for (const ok of [scan(AUTHORIZED, `contact: ${AUTHORIZED}\n`), scan("1+someone@users.noreply.github.com")]) assert.equal(ok.code, 0, ok.out);
  for (const bad of [PRIVATE, `x${AUTHORIZED}`, `${AUTHORIZED}.invalid`, AUTHORIZED.replace(/^[^@]+/, "other")]) {
    const r = scan(bad);
    assert.equal(r.code, 1, bad);
    assert.match(r.out, /author e-mail is not a noreply or authorized address/, bad);
  }
  const leaked = scan(AUTHORIZED, `mail ${PRIVATE}\n`);
  assert.equal(leaked.code, 1, "the globally configured private address is still detected in content");
  assert.match(leaked.out, /note\.txt:1: git e-mail/);
  const local = scan(AUTHORIZED, "mail other.local@mail.invalid\n", "other.local@mail.invalid");
  assert.match(local.out, /note\.txt:1: git e-mail/);
});

// Assembled at runtime so that this file never contains a finding itself.
const winPath = (name) => ["C:", "Users", name, "project"].join("\\");

test("hosted runner accounts are not personal identities, in the working tree or in history", () => {
  // The scanner's own source is committed in the throwaway repository and names these accounts.
  for (const osUser of ["runner", "runneradmin", "RunnerAdmin"]) {
    const r = scan(AUTHORIZED, `workspace of ${osUser}: ${winPath("runneradmin")}\nprofiles ${["C:", "Users", "Public."].join("\\")}\n`, AUTHORIZED, { osUser });
    assert.equal(r.code, 0, `${osUser}: ${r.out}`);
  }
});

test("a private OS user name is detected in content and history, including names that resemble a hosted account", () => {
  for (const osUser of ["zq-private-person", "runneradmin2", "myrunneradmin"]) {
    const r = scan(AUTHORIZED, `built by ${osUser}\n`, AUTHORIZED, { osUser });
    assert.equal(r.code, 1, osUser);
    assert.match(r.out, /note\.txt:1: OS user name/, osUser);
    assert.match(r.out, /history [0-9a-f]{12}:\d+: OS user name/, osUser);
  }
});

test("on a hosted runner, personal paths, credentials, private e-mails and protected names are still detected", () => {
  const hosted = { osUser: "runneradmin" };
  for (const name of ["somebody", "runneradmin.somebody", "runneradmin-somebody", "runneradmin2", "Public.somebody"]) {
    assert.match(scan(AUTHORIZED, `${winPath(name)}\n`, AUTHORIZED, hosted).out, /note\.txt:1: Windows user path/, name);
  }
  assert.match(scan(AUTHORIZED, `${["gh", "p_", "Zk9q".repeat(10)].join("")}\n`, AUTHORIZED, hosted).out, /note\.txt:1: GitHub token/);
  assert.match(scan(AUTHORIZED, `mail ${PRIVATE}\n`, AUTHORIZED, hosted).out, /note\.txt:1: git e-mail/);
  assert.match(scan(PRIVATE, "clean\n", AUTHORIZED, hosted).out, /author e-mail is not a noreply or authorized address/);
  assert.match(scan(AUTHORIZED, "notes on zq-secret-workspace\n", AUTHORIZED, { ...hosted, denylist: "zq-secret-workspace\n" }).out, /note\.txt:1: private term/);
});
