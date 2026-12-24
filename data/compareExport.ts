/**
 * Compares a fresh DataExtractor export with the one in data/raw, so a game update or mod change
 * can be checked before the new files are copied over.
 *
 *   npm run compareExport -- <new export dir> [old export dir, default data/raw]
 *
 * Entries are matched by "id", "name" or "product", recipes inside machines too, so the
 * report names what changed rather than where in the file. Fields that only exist in the new
 * export are listed separately as added, since adding fields is how the export grows. Exits 1 if
 * anything was removed or changed.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

const EXAMPLES_PER_CHANGE = 3;

interface Change {
  count: number;
  examples: string[];
}

class Report {
  readonly changes = new Map<string, Change>();

  add(kind: "added" | "removed" | "changed", pattern: string, example: string) {
    const key = `${kind} ${pattern}`;
    const change = this.changes.get(key) ?? { count: 0, examples: [] };
    change.count++;
    if (change.examples.length < EXAMPLES_PER_CHANGE) change.examples.push(example);
    this.changes.set(key, change);
  }
}

function isObject(value: Json): value is { [key: string]: Json } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function short(value: Json): string {
  const text = JSON.stringify(value);
  return text.length > 80 ? `${text.slice(0, 77)}...` : text;
}

const MATCH_KEYS = ["id", "name", "product"] as const;

/** The field to match array entries by: the first that every entry, old and new, has as a string. */
function matchKey(a: Json[], b: Json[]): (typeof MATCH_KEYS)[number] | null {
  const all = [...a, ...b];
  if (all.length === 0 || !all.every(isObject)) return null;
  return MATCH_KEYS.find(key => all.every(x => typeof (x as Record<string, Json>)[key] === "string")) ?? null;
}

/** Entries by key. A key that repeats (vehicles share names across tiers) gets "#2", "#3" in order. */
function byKey(list: Json[], key: string): Map<string, Json> {
  const result = new Map<string, Json>();
  for (const entry of list) {
    const base = (entry as Record<string, Json>)[key] as string;
    let k = base;
    for (let n = 2; result.has(k); n++) k = `${base}#${n}`;
    result.set(k, entry);
  }
  return result;
}

/**
 * Diffs old against new. `pattern` is the path with entry ids replaced by [], so the same change
 * on every machine is reported once; `where` is the real path, used for examples.
 */
function diff(oldValue: Json, newValue: Json, pattern: string, where: string, report: Report) {
  if (Array.isArray(oldValue) && Array.isArray(newValue)) {
    const key = matchKey(oldValue, newValue);
    if (!key) {
      if (JSON.stringify(oldValue) !== JSON.stringify(newValue))
        report.add("changed", pattern, `${where}: ${short(oldValue)} -> ${short(newValue)}`);
      return;
    }
    const oldByKey = byKey(oldValue, key);
    const newByKey = byKey(newValue, key);
    for (const [k, v] of oldByKey) {
      const entryWhere = `${where}[${k}]`;
      if (!newByKey.has(k)) report.add("removed", `${pattern}[]`, entryWhere);
      else diff(v, newByKey.get(k)!, `${pattern}[]`, entryWhere, report);
    }
    for (const k of newByKey.keys())
      if (!oldByKey.has(k)) report.add("added", `${pattern}[]`, `${where}[${k}]`);
    return;
  }

  if (isObject(oldValue) && isObject(newValue)) {
    for (const k of Object.keys(oldValue)) {
      if (!(k in newValue)) report.add("removed", `${pattern}.${k}`, `${where}.${k} was ${short(oldValue[k])}`);
      else diff(oldValue[k], newValue[k], `${pattern}.${k}`, `${where}.${k}`, report);
    }
    for (const k of Object.keys(newValue))
      if (!(k in oldValue)) report.add("added", `${pattern}.${k}`, `${where}.${k} = ${short(newValue[k])}`);
    return;
  }

  if (oldValue !== newValue)
    report.add("changed", pattern, `${where}: ${short(oldValue)} -> ${short(newValue)}`);
}

function main() {
  const [newDir, oldDir = "data/raw"] = process.argv.slice(2);
  if (!newDir) {
    console.error("Usage: npm run compareExport -- <new export dir> [old export dir]");
    process.exit(2);
  }

  let problems = 0;
  for (const file of readdirSync(oldDir).filter(f => f.endsWith(".json")).sort()) {
    const newFile = path.join(newDir, file);
    if (!existsSync(newFile)) {
      console.log(`${file}: missing from the new export`);
      problems++;
      continue;
    }
    const oldJson = JSON.parse(readFileSync(path.join(oldDir, file), "utf-8")) as Record<string, Json>;
    const newJson = JSON.parse(readFileSync(newFile, "utf-8")) as Record<string, Json>;
    const oldVersion = oldJson.game_version;
    const newVersion = newJson.game_version;
    delete oldJson.game_version;
    delete newJson.game_version;

    const report = new Report();
    diff(oldJson, newJson, "", "", report);

    const versions = oldVersion === newVersion ? "" : ` (game ${String(oldVersion)} -> ${String(newVersion)})`;
    if (report.changes.size === 0) {
      console.log(`${file}: identical${versions}`);
      continue;
    }
    console.log(`${file}:${versions}`);
    for (const [key, change] of [...report.changes].sort(([a], [b]) => a.localeCompare(b))) {
      if (!key.startsWith("added ")) problems++;
      console.log(`  ${key} (${change.count})`);
      for (const example of change.examples) console.log(`      ${example}`);
    }
  }

  console.log(problems === 0 ? "\nNothing removed or changed." : `\n${problems} kinds of removal or change, see above.`);
  process.exit(problems === 0 ? 0 : 1);
}

main();
