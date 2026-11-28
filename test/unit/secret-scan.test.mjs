// The privacy scanner's e-mail policy, run against a throwaway repository with its own git configuration.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { repo } from "../helpers.mjs";

const AUTHORIZED = "danny@dannysequeira.dev";
const PRIVATE = "someone.private@mail.invalid";

function scan(authorEmail, content = "clean\n", configured = AUTHORIZED) {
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
  const r = spawnSync(process.execPath, [path.join(dir, "scripts", "secret-scan.mjs"), "--history"], { env, encoding: "utf8" });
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
