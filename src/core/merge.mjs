// Non-destructive JSON settings merge with ownership tracking.
// - Objects merge recursively; arrays and scalars are leaves.
// - A missing leaf is added and recorded as managed (path -> hash of the value we wrote).
// - An existing leaf with a different value is kept (user wins) and reported as a conflict, unless `force`.
// - unmerge() removes only managed leaves whose current value is still exactly what we wrote.
import { sha256 } from "./fsx.mjs";

const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);
const h = (v) => sha256(JSON.stringify(v));
const esc = (k) => k.replace(/~/g, "~0").replace(/\//g, "~1");
const unesc = (k) => k.replace(/~1/g, "/").replace(/~0/g, "~");

export function merge(current, template, { force = false, managed = {} } = {}) {
  const result = structuredClone(current ?? {});
  const added = [], conflicts = [], unchanged = [];
  const walk = (dst, src, prefix) => {
    for (const [k, v] of Object.entries(src)) {
      const p = `${prefix}/${esc(k)}`;
      if (isObj(v) && (dst[k] === undefined || isObj(dst[k]))) {
        dst[k] ??= {};
        walk(dst[k], v, p);
      } else if (dst[k] === undefined) {
        dst[k] = structuredClone(v); added.push(p); managed[p] = h(v);
      } else if (JSON.stringify(dst[k]) === JSON.stringify(v)) {
        unchanged.push(p);
      } else if (force || managed[p] === h(dst[k])) {
        // We wrote the previous value (or force): safe to update.
        dst[k] = structuredClone(v); added.push(p); managed[p] = h(v);
      } else {
        conflicts.push(p);
      }
    }
  };
  walk(result, template, "");
  return { result, added, conflicts, unchanged, managed };
}

export function unmerge(current, managed) {
  const result = structuredClone(current ?? {});
  const removed = [], kept = [];
  for (const [p, hash] of Object.entries(managed)) {
    const keys = p.split("/").slice(1).map(unesc);
    const parents = [result];
    let node = result;
    for (const k of keys.slice(0, -1)) { node = node?.[k]; parents.push(node); }
    const last = keys.at(-1);
    if (!isObj(node) || !(last in node)) continue;
    if (h(node[last]) !== hash) { kept.push(p); continue; }
    delete node[last];
    removed.push(p);
    // Prune objects emptied by the removal.
    for (let i = keys.length - 2; i >= 0; i--) {
      if (isObj(parents[i + 1]) && Object.keys(parents[i + 1]).length === 0) delete parents[i][keys[i]];
      else break;
    }
  }
  return { result, removed, kept };
}
