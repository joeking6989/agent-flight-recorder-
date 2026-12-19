import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import {
  hash,
  isHeader,
  type Actor,
  type FlightEvent,
  type RunHeader,
} from "@noct-tech/afr-schema";
import { link } from "./chain.js";
import { capture, scrub, type Capture } from "./redact.js";
import { append, indexRun } from "./store.js";
import { OWNER_ONLY_DIR } from "./modes.js";

type Input = Pick<FlightEvent, "actor" | "provenance" | "kind" | "payload">;
interface Options {
  directory: string;
  actor: Actor;
  mode?: Capture;
  patterns?: readonly RegExp[];
  onError?: (stage: string) => void | Promise<void>;
}
export async function startRun({
  directory,
  actor,
  mode = "full",
  patterns = [],
  onError,
}: Options) {
  async function report(stage: string) {
    try {
      if (onError) await onError(stage);
      else console.error("AFR failure", stage);
    } catch {
      console.error("AFR error handler failed", stage);
    }
  }
  const identity = (a: Actor): Actor => ({
    id: scrub(a.id, patterns),
    kind: a.kind,
  });
  const runId = randomUUID();
  let header: RunHeader;
  let path: string;
  let finalHash: string;
  let eventCount = 0;
  let failed = false;
  let closed = false;
  let queue = Promise.resolve();
  function update() {
    try {
      indexRun(directory, runId, eventCount, header.startedAtMs);
    } catch {
      void report("index");
    }
  }
  try {
    header = {
      runId,
      actor: identity(actor),
      schemaVersion: "1.0.0-draft",
      clock: "host",
      startedAtMs: Date.now(),
    };
    if (!isHeader(header)) throw new Error("Invalid header");
    finalHash = hash(header);
    await mkdir(directory, { recursive: true, mode: OWNER_ONLY_DIR });
    path = join(directory, runId + ".jsonl");
    await append(path, header, true);
    update();
  } catch {
    await report("start");
    return null;
  }
  function record(input: Input) {
    if (closed || failed) {
      void report("inactive");
      return Promise.resolve(false);
    }
    let snapshot: Input;
    try {
      snapshot = structuredClone(input);
    } catch {
      void report("input");
      failed = true;
      return Promise.resolve(false);
    }
    const timestampMs = Date.now();
    const task = queue.then(async () => {
      if (failed) return false;
      try {
        const event = link(
          header,
          { eventCount, finalHash },
          {
            timestampMs,
            kind: snapshot.kind,
            provenance: snapshot.provenance,
            actor: identity(snapshot.actor),
            payload: capture(snapshot.payload, mode, patterns),
          },
        );
        const next = hash(event);
        await append(path, event);
        finalHash = next;
        eventCount++;
        update();
        return true;
      } catch {
        failed = true;
        void report("record");
        return false;
      }
    });
    queue = task.then(() => undefined);
    return task;
  }
  async function endRun() {
    closed = true;
    await queue;
    return { runId, eventCount, finalHash, failed };
  }
  return {
    runId,
    record,
    endRun,
    checkpoint: () => ({ runId, eventCount, finalHash }),
  };
}
