import { constants } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { open, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { canonicalJSON, isEvent, isHeader, hash } from "@noct-tech/afr-schema";
import { OWNER_ONLY_FILE } from "./modes.js";
/**
 * Append one canonical JSON line and flush it. "new" creates the file and
 * fails if it exists; "existing" fails if it is missing; "any" does either.
 */
export async function append(
  path: string,
  data: unknown,
  create: boolean | "any" = false,
) {
  const line = canonicalJSON(data) + "\n";
  const flags =
    create === "any"
      ? "a"
      : create
        ? "ax"
        : constants.O_APPEND | constants.O_WRONLY;
  const file = await open(path, flags, OWNER_ONLY_FILE);
  try {
    await file.writeFile(line);
    await file.sync();
  } finally {
    await file.close();
  }
}
/** Create a new file (never overwrite), owner-only on POSIX, flushed before returning. */
export async function writeNew(path: string, text: string) {
  const file = await open(path, "wx", OWNER_ONLY_FILE);
  try {
    await file.writeFile(text);
    await file.sync();
  } finally {
    await file.close();
  }
}
export function indexRun(
  dir: string,
  id: string,
  count: number,
  started: number,
) {
  const db = new DatabaseSync(join(dir, "index.sqlite"));
  try {
    db.exec(
      "CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY, events INTEGER, started INTEGER)",
    );
    db.prepare("INSERT OR REPLACE INTO runs VALUES(?,?,?)").run(
      id,
      count,
      started,
    );
  } finally {
    db.close();
  }
}
/** Recover the complete, internally consistent prefix. Does not authenticate it. */
export async function readRun(path: string) {
  const lines = (await readFile(path, "utf8")).split("\n");
  const incomplete = lines.pop() !== "";
  const header: unknown = JSON.parse(lines.shift() ?? "null");
  if (!isHeader(header)) throw new Error("Invalid header");
  let previous = hash(header);
  const events = lines.map((line, i) => {
    const e: unknown = JSON.parse(line);
    if (
      !isEvent(e) ||
      e.runId !== header.runId ||
      e.sequence !== i ||
      e.previousHash !== previous
    )
      throw new Error("Broken link " + String(i));
    previous = hash(e);
    return e;
  });
  return { header, events, incomplete };
}
/** Offline maintenance only. */
export async function rebuildIndex(dir: string) {
  const files = (await readdir(dir)).filter((f) => f.endsWith(".jsonl"));
  const runs = await Promise.all(files.map((f) => readRun(join(dir, f))));
  const db = new DatabaseSync(join(dir, "index.sqlite"));
  try {
    db.exec("DROP TABLE IF EXISTS runs");
  } finally {
    db.close();
  }
  runs.forEach(({ header, events }) => {
    indexRun(dir, header.runId, events.length, header.startedAtMs);
  });
  return runs.length;
}
