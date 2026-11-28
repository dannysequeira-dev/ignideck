// Helpers shared by components: managed file writes (backed up first, ownership recorded) and step builders.
import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic, fileHash, sha256, ensureDir } from "../core/fsx.mjs";
import { tildify } from "../core/platform.mjs";

// Write a file Ignideck owns. Refuses to overwrite a file that exists, is not ours and differs, unless force.
export function writeManaged(ctx, file, content, { force = false, mode } = {}) {
  const want = sha256(content);
  const cur = fileHash(file);
  const managed = ctx.state.managed.files;
  if (cur === want) { managed[file] = want; return "unchanged"; }
  if (cur && managed[file] !== cur && !force) {
    ctx.report.warnings.push(`kept existing ${tildify(file)} (modified outside Ignideck; rerun with --force to replace, a backup is taken)`);
    return "kept";
  }
  ctx.backup?.save(file);
  ensureDir(path.dirname(file));
  writeFileAtomic(file, content, { mode });
  managed[file] = want;
  return cur ? "updated" : "created";
}

export function needsWrite(ctx, file, content) {
  return fileHash(file) !== sha256(content);
}

export function removeManaged(ctx, file) {
  const managed = ctx.state.managed.files;
  const cur = fileHash(file);
  if (!cur) { delete managed[file]; return "absent"; }
  if (managed[file] !== cur) return "kept (modified)";
  ctx.backup?.save(file);
  fs.rmSync(file, { force: true });
  delete managed[file];
  return "removed";
}

export const step = (id, title, fields) => ({ id, title, network: false, ...fields });
