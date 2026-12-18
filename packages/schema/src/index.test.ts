import { expect, it } from "vitest";
import { canonicalJSON, hash, isActor, isReceipt } from "./index.js";
it("INT-1 RFC 8785 numeric and UTF-16 sorting vectors", () => {
  expect(
    canonicalJSON([Number("333333333.33333329"), 1e30, 4.5, 2e-3, 1e-27, -0]),
  ).toBe("[333333333.3333333,1e+30,4.5,0.002,1e-27,0]");
  expect(
    canonicalJSON({
      "€": 5,
      "\r": 1,
      דּ: 7,
      "1": 2,
      "😀": 6,
      "\u0080": 3,
      ö: 4,
    }),
  ).toBe('{"\\r":1,"1":2,"\u0080":3,"ö":4,"€":5,"😀":6,"דּ":7}');
  expect(canonicalJSON([{ z: null, a: true }])).toBe('[{"a":true,"z":null}]');
  expect(hash({})).toBe(
    "44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a",
  );
  for (const x of [NaN, Infinity, "\ud800", undefined, new Date()])
    expect(() => canonicalJSON(x)).toThrow();
});
it("CP01 validates actors and receipts", () => {
  const signer = { id: "joe", kind: "human" };
  expect(isActor(signer)).toBe(true);
  const receipt = {
    runId: "a",
    signer,
    eventCount: 0,
    finalHash: hash({}),
    outcome: "completed",
    signature: "test",
    gates: [],
  };
  expect(isReceipt(receipt)).toBe(true);
  expect(isReceipt({ ...receipt, eventCount: -1 })).toBe(false);
});
