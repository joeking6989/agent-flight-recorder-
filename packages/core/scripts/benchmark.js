import process from "node:process";
import console from "node:console";
import { performance } from "node:perf_hooks";
import { startRun } from "../dist/index.js";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
const directory = await mkdtemp(join(tmpdir(), "afr-"));
try {
  const actor = { kind: "agent", id: "benchmark" };
  const run = await startRun({ directory, actor });
  if (!run) throw Error("Start failed");
  const times = [];
  for (let i = 0; i < 1000; i++) {
    const t = performance.now();
    if (
      !(await run.record({
        actor,
        kind: "message",
        provenance: "agent",
        payload: { text: "x".repeat(1024) },
      }))
    )
      throw Error("Write failed");
    times.push(performance.now() - t);
  }
  console.log({
    platform: process.platform,
    node: process.version,
    count: (await run.endRun()).eventCount,
    p95Ms: times.sort((a, b) => a - b)[949],
  });
} finally {
  await rm(directory, { recursive: true, force: true });
}
