#!/usr/bin/env node
// Portable test runner: Node 20, 22 and 24+ differ in how `node --test <dir|glob>` is resolved, so list the files
// explicitly. Usage: node scripts/run-tests.mjs <dir> [extra node --test args]
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const [dir = "test/unit", ...extra] = process.argv.slice(2);
const files = fs.readdirSync(dir).filter((f) => f.endsWith(".test.mjs")).sort().map((f) => path.join(dir, f));
const r = spawnSync(process.execPath, ["--test", "--test-concurrency=1", "--test-reporter=spec", ...extra, ...files], { stdio: "inherit" });
process.exit(r.status ?? 1);
