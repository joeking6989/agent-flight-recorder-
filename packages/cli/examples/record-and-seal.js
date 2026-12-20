// Records a short sample run and seals it with a signed receipt.
// Usage: node packages/cli/examples/record-and-seal.js <folder>
// Then: afr export <run-id> --dir <folder>  and  afr verify <run-id>.afr
import process from "node:process";
import console from "node:console";
import { openKeyStore, sealRun, startRun } from "@noct-tech/afr-core";

const directory = process.argv[2] ?? "./afr-demo";
const agent = { id: "report-writer", kind: "agent" };
const human = { id: "reviewer", kind: "human" };

const key = await (await openKeyStore(directory)).ensure();
const run = await startRun({ directory, actor: agent });
if (!run) throw new Error("The recorder could not start");
await run.record({
  actor: agent,
  kind: "model_call",
  provenance: "agent",
  payload: { model: "example-model", usage: { input: 1200, output: 340 } },
});
await run.record({
  actor: agent,
  kind: "tool_call",
  provenance: "tool",
  payload: { tool: "search", query: "quarterly figures" },
});
await run.record({
  actor: human,
  kind: "approval",
  provenance: "human",
  payload: { action: "send the report to the client" },
});
const end = await run.endRun();
await sealRun({ directory, end, outcome: "completed", signer: human, key });
console.log(end.runId);
