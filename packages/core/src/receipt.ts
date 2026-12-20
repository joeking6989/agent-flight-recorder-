import { join } from "node:path";
import {
  canonicalJSON,
  hash,
  isReceipt,
  type Actor,
  type PublicKey,
  type Receipt,
  type RunHeader,
} from "@noct-tech/afr-schema";
import { verifyChain } from "./chain.js";
import {
  RECEIPT_CONTEXT,
  keyIdOf,
  signValue,
  verifyValue,
  type SigningKey,
} from "./keys.js";
import { readRun, writeNew } from "./store.js";

export type Outcome = Receipt["outcome"];
export type Gate = Receipt["gates"][number];
type Unsigned = Omit<Receipt, "signature">;

/** Everything in the receipt except the signature itself is signed. */
function body(receipt: Unsigned): Unsigned {
  return {
    schemaVersion: receipt.schemaVersion,
    runId: receipt.runId,
    outcome: receipt.outcome,
    eventCount: receipt.eventCount,
    headerHash: receipt.headerHash,
    finalHash: receipt.finalHash,
    signedAtMs: receipt.signedAtMs,
    clock: receipt.clock,
    signer: receipt.signer,
    algorithm: receipt.algorithm,
    keyId: receipt.keyId,
    gates: receipt.gates,
  };
}

export interface ReceiptInput {
  header: RunHeader;
  eventCount: number;
  finalHash: string;
  outcome: Outcome;
  gates: readonly Gate[];
  signer: Actor;
}

export function signReceipt(input: ReceiptInput, key: SigningKey): Receipt {
  const ids = input.gates.map((g) => g.id);
  if (new Set(ids).size !== ids.length) throw new Error("Duplicate gate ID");
  const unsigned: Unsigned = {
    schemaVersion: "1.0.0-draft",
    runId: input.header.runId,
    outcome: input.outcome,
    eventCount: input.eventCount,
    headerHash: hash(input.header),
    finalHash: input.finalHash,
    signedAtMs: Date.now(),
    clock: "host",
    signer: { id: input.signer.id, kind: input.signer.kind },
    algorithm: "Ed25519",
    keyId: key.keyId,
    gates: input.gates.map((g) => ({ id: g.id, status: g.status })),
  };
  const receipt: Receipt = {
    ...unsigned,
    signature: signValue(key, RECEIPT_CONTEXT, body(unsigned)).toString(
      "base64url",
    ),
  };
  if (!isReceipt(receipt)) throw new Error("Invalid receipt");
  return receipt;
}

export type ReceiptCheck =
  | { ok: true }
  | { ok: false; reason: "receipt" | "key-mismatch" | "signature" };

/** Checks the receipt's shape, that it names this key, and its signature. */
export function verifyReceipt(
  receipt: unknown,
  publicKey: PublicKey,
): ReceiptCheck {
  if (!isReceipt(receipt)) return { ok: false, reason: "receipt" };
  if (receipt.keyId !== keyIdOf(publicKey))
    return { ok: false, reason: "key-mismatch" };
  const signature = Buffer.from(receipt.signature, "base64url");
  if (
    signature.toString("base64url") !== receipt.signature ||
    !verifyValue(publicKey, RECEIPT_CONTEXT, body(receipt), signature)
  )
    return { ok: false, reason: "signature" };
  return { ok: true };
}

export interface SealOptions {
  directory: string;
  /** The value endRun() returned: the recorder's own record of where the chain ended. */
  end: {
    runId: string;
    eventCount: number;
    finalHash: string;
    failed: boolean;
  };
  outcome: Outcome;
  gates?: readonly Gate[];
  signer: Actor;
  key: SigningKey;
}

export function receiptPath(directory: string, runId: string) {
  return join(directory, runId + ".receipt.json");
}

/**
 * Sign a finished run. Refuses if the file on disk differs from what the
 * recorder wrote, if the log ends mid-line, if a run whose recording failed
 * is claimed as completed, or if the run already has a receipt.
 */
export async function sealRun(options: SealOptions): Promise<Receipt> {
  const { directory, end, outcome, gates = [], signer, key } = options;
  if (end.failed && outcome === "completed")
    throw new Error(
      "A run whose recording failed cannot be sealed as completed",
    );
  const { header, events, incomplete } = await readRun(
    join(directory, end.runId + ".jsonl"),
  );
  if (incomplete) throw new Error("Run log ends with an incomplete line");
  const check = verifyChain(header, events, end);
  if (!check.ok)
    throw new Error("Run log does not match the recorder: " + check.reason);
  const receipt = signReceipt(
    {
      header,
      eventCount: end.eventCount,
      finalHash: end.finalHash,
      outcome,
      gates,
      signer,
    },
    key,
  );
  await writeNew(
    receiptPath(directory, end.runId),
    canonicalJSON(receipt) + "\n",
  );
  return receipt;
}
