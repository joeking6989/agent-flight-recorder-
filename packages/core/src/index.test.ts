import { expect, it } from "vitest";
import { hash, type FlightEvent, type RunHeader } from "@noct-tech/afr-schema";
import { link, verifyChain } from "./index.js";
const actor = { id: "a", kind: "agent" } as const;
const header: RunHeader = {
  actor,
  runId: "r",
  schemaVersion: "1.0.0-draft",
  startedAtMs: 0,
  clock: "host",
};
const start = { eventCount: 0, finalHash: hash(header) };
const input = {
  kind: "message",
  actor,
  provenance: "agent",
  timestampMs: 1,
  payload: {},
} as const;
const events: FlightEvent[] = [];
let end = start;
for (let i = 0; i < 32; i++) {
  const event = link(header, end, { ...input, payload: { i } });
  events.push(event);
  end = { eventCount: i + 1, finalHash: hash(event) };
}
it("INT-2 verifies the header and all links against a trusted endpoint", () => {
  expect(verifyChain(header, [], start).ok).toBe(true);
  expect(verifyChain(header, events, end).ok).toBe(true);
  expect(verifyChain({}, [], start).ok).toBe(false);
  expect(verifyChain({ ...header, runId: "\ud800" }, [], start)).toMatchObject({
    ok: false,
    index: -1,
  });
  expect(() =>
    link(header, { ...start, finalHash: end.finalHash }, input),
  ).toThrow();
  expect(() => link(header, { ...end, eventCount: -1 }, input)).toThrow();
  expect(() => link({ ...header, runId: "" }, start, input)).toThrow();
  expect(verifyChain({ ...header, startedAtMs: 2 }, events, end)).toMatchObject(
    { index: 0 },
  );
});
it("INT-2 rejects malformed and cross-run events", () => {
  for (const first of [
    null,
    { ...events[0], runId: "other" },
    { ...events[0], payload: { x: NaN } },
  ])
    expect(verifyChain(header, [first], end)).toMatchObject({
      ok: false,
      index: 0,
    });
});
it("INT-2 NFR-3 detects edits, omissions, insertions and all pair swaps", () => {
  for (const [i, e] of events.entries()) {
    expect(
      verifyChain(header, events.with(i, { ...e, payload: { i: -1 } }), end),
    ).toMatchObject({ ok: false, index: Math.min(i + 1, 31) });
    expect(verifyChain(header, events.toSpliced(i, 1), end)).toMatchObject({
      ok: false,
      index: i,
    });
    expect(verifyChain(header, events.toSpliced(i, 0, e), end).ok).toBe(false);
    for (const [j, other] of events.entries())
      if (j > i)
        expect(
          verifyChain(header, events.with(i, other).with(j, e), end),
        ).toMatchObject({ ok: false, index: i });
  }
  expect(verifyChain(header, [...events, events[0]], end)).toMatchObject({
    index: 32,
  });
});
