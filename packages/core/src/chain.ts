import {
  hash,
  isHeader,
  isEvent,
  type RunHeader,
  type FlightEvent,
  type Receipt,
} from "@noct-tech/afr-schema";
type Anchor = Pick<Receipt, "eventCount" | "finalHash">;
export function link(
  header: RunHeader,
  prior: Anchor,
  input: Omit<FlightEvent, "previousHash" | "sequence" | "runId">,
): FlightEvent {
  const event = {
    ...input,
    previousHash: prior.finalHash,
    sequence: prior.eventCount,
    runId: header.runId,
  };
  if (
    !isHeader(header) ||
    !isEvent(event) ||
    (event.sequence === 0 && event.previousHash !== hash(header))
  )
    throw new TypeError("Invalid link");
  return event;
}
/** Zero-based first inconsistent link. The caller supplies an independently trusted endpoint. */
export function verifyChain(
  header: unknown,
  events: readonly unknown[],
  expected: Anchor,
) {
  if (!isHeader(header))
    return { ok: false, index: -1, reason: "header" } as const;
  let previous: string;
  try {
    previous = hash(header);
  } catch {
    return { ok: false, index: -1, reason: "encoding" } as const;
  }
  for (const [index, event] of events.entries()) {
    if (
      index >= expected.eventCount ||
      !isEvent(event) ||
      event.runId !== header.runId ||
      event.sequence !== index ||
      event.previousHash !== previous
    )
      return { ok: false, index, reason: "link" } as const;
    try {
      previous = hash(event);
    } catch {
      return { ok: false, index, reason: "encoding" } as const;
    }
  }
  if (events.length !== expected.eventCount)
    return { ok: false, index: events.length, reason: "truncated" } as const;
  if (previous !== expected.finalHash)
    return { ok: false, index: events.length - 1, reason: "endpoint" } as const;
  return { ok: true } as const;
}
