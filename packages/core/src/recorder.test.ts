import { it, expect, afterEach } from "vitest";
import {
  mkdtemp,
  rm,
  readFile,
  appendFile,
  writeFile,
  mkdir,
  rename,
} from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { startRun, readRun, rebuildIndex, verifyChain } from "./index.js";
async function requireRun(options: Parameters<typeof startRun>[0]) {
  const result = await startRun(options);
  if (!result) throw new Error("Start failed");
  return result;
}
import { hash, type FlightEvent } from "@noct-tech/afr-schema";
const actor = { kind: "agent", id: "agent" } as const;
const input = {
  actor,
  kind: "message",
  provenance: "human",
  payload: {},
} as const;
const dirs: string[] = [];
async function temp() {
  const directory = await mkdtemp(join(tmpdir(), "afr-"));
  dirs.push(directory);
  return directory;
}
afterEach(async () => {
  for (const dir of dirs.splice(0))
    await rm(dir, { recursive: true, force: true });
});
it("REC-1 to REC-5 serializes concurrent calls and rebuilds SQLite", async () => {
  const directory = await temp();
  const run = await requireRun({ directory, actor });
  const kinds: FlightEvent["kind"][] = [
    "model_call",
    "tool_call",
    "handoff",
    "approval",
    "rejection",
    "message",
    "error",
    "gate_check",
  ];
  const writes = kinds.map((kind, i) =>
    run.record({ ...input, kind, payload: { i } }),
  );
  const end = await run.endRun();
  expect(await Promise.all(writes)).toEqual(kinds.map(() => true));
  const path = join(directory, run.runId + ".jsonl");
  const { header, events } = await readRun(path);
  expect(events.map((e) => e.kind)).toEqual(kinds);
  expect(verifyChain(header, events, end).ok).toBe(true);
  const index = join(directory, "index.sqlite");
  await rm(index);
  expect(await rebuildIndex(directory)).toBe(1);
  const db = new DatabaseSync(index);
  try {
    expect(db.prepare("SELECT events FROM runs").get()).toMatchObject({
      events: 8,
    });
  } finally {
    db.close();
  }
  await appendFile(path, "{");
  expect((await readRun(path)).incomplete).toBe(true);
  await appendFile(path, "}\n");
  await expect(readRun(path)).rejects.toThrow("Broken link");
  await writeFile(path, "");
  await expect(readRun(path)).rejects.toThrow("Invalid header");
});
it("REC-6 isolates failures and reports them", async () => {
  const directory = await temp();
  const errors: string[] = [];
  const opts = {
    directory,
    actor,
    onError: (s: string) => {
      errors.push(s);
    },
  };
  expect(await startRun({ ...opts, actor: { ...actor, id: "" } })).toBeNull();
  await mkdir(join(directory, "index.sqlite"));
  const run = await requireRun(opts);
  await rename(directory, directory + "-moved");
  dirs.push(directory + "-moved");
  expect(await Promise.all([run.record(input), run.record(input)])).toEqual([
    false,
    false,
  ]);
  expect((await run.endRun()).failed).toBe(true);
  expect(await run.record(input)).toBe(false);
  expect(errors).toEqual(["start", "index", "record", "inactive"]);
  const other = await requireRun({ ...opts, directory: await temp() });
  expect(await other.record({ ...input, payload: { fn: () => true } })).toBe(
    false,
  );
});
it("REC-7 REC-8 removes secrets before persistence in every mode", async () => {
  const directory = await temp();
  const key = "sk-" + "A".repeat(40);
  const payload = {
    nested: [
      {
        password: "private",
        text: key + " custom custom",
        n: 2,
        ok: true,
        x: null,
      },
    ],
  };
  for (const mode of ["full", "hashed", "metadata"] as const) {
    const run = await requireRun({
      directory,
      actor: { ...actor, id: key },
      mode,
      patterns: [/custom/, /other/g],
    });
    expect(await run.record({ ...input, payload })).toBe(true);
    const path = join(directory, run.runId + ".jsonl");
    expect(await readFile(path, "utf8")).not.toMatch(/sk-|private|custom/);
    const data = (await readRun(path)).events[0]?.payload;
    expect(data).toEqual(
      mode === "hashed"
        ? { sha256: hash(payload) }
        : mode === "metadata"
          ? {}
          : {
              nested: [
                {
                  password: "[REDACTED]",
                  text: "[REDACTED] [REDACTED] [REDACTED]",
                  n: 2,
                  ok: true,
                  x: null,
                },
              ],
            },
    );
  }
});
it("NFR-2 recovers flushed events after SIGKILL", async () => {
  const directory = await temp();
  const child = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
 import {startRun} from "./dist/index.js"
 const actor={kind:"agent",id:"child"}
 const run=await startRun({directory:process.argv[1],actor})
 for(let i=0;i<10;i++)if(!await run.record({actor,kind:"message",provenance:"agent",payload:{i}}))process.exit(1)
 import {writeSync} from "node:fs"
 writeSync(1,JSON.stringify(run.checkpoint()))
 void run.record({actor,kind:"message",provenance:"agent",payload:{i:10}})
 process.kill(process.pid,"SIGKILL")
 `,
      directory,
    ],
    { cwd: join(import.meta.dirname, "..") },
  );
  let out = "";
  child.stdout.on("data", (b: Buffer) => {
    out += b.toString();
  });
  const exit = await once(child, "close");
  expect(exit[1]).toBe("SIGKILL");
  const end = JSON.parse(out) as {
    runId: string;
    eventCount: number;
    finalHash: string;
  };
  const recovered = await readRun(join(directory, end.runId + ".jsonl"));
  expect(end.eventCount).toBe(10);
  expect(recovered.events.length).toBeGreaterThanOrEqual(10);
  expect(
    verifyChain(recovered.header, recovered.events.slice(0, 10), end).ok,
  ).toBe(true);
});
it("REC-1 REC-2 REC-3 REC-4 REC-5 preserves supplied details and provenance", async () => {
  const directory = await temp();
  const run = await requireRun({ directory, actor });
  const details: Pick<FlightEvent, "kind" | "payload" | "provenance">[] = [
    {
      kind: "model_call",
      provenance: "human",
      payload: {
        provider: "local",
        model: "test",
        parameters: { temperature: 0 },
        messages: ["hello"],
        output: "hi",
        usage: { input: 1, output: 1 },
        latencyMs: 4,
        error: null,
      },
    },
    {
      kind: "tool_call",
      provenance: "tool",
      payload: {
        server: "local",
        name: "read",
        arguments: {},
        result: "ok",
        durationMs: 2,
        error: null,
      },
    },
    {
      kind: "handoff",
      provenance: "agent",
      payload: {
        taskId: "t",
        contextId: "c",
        messageId: "m",
        from: "a",
        to: "b",
      },
    },
    {
      kind: "approval",
      provenance: "human",
      payload: { action: "read", decision: "approved" },
    },
  ];
  for (const item of details)
    expect(
      await run.record({
        ...item,
        actor:
          item.kind === "approval" ? { id: "owner", kind: "human" } : actor,
      }),
    ).toBe(true);
  const { events } = await readRun(join(directory, run.runId + ".jsonl"));
  expect(events).toMatchObject(details);
  expect(events[3]?.actor.kind).toBe("human");
});
