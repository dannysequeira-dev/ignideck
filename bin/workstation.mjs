#!/usr/bin/env node
// Backward-compatible alias of the `ignideck` CLI. Shell integrations generated before the rename call this path.
import { run } from "./ignideck.mjs";

run(process.argv.slice(2));
