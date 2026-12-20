import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  canonicalJSON,
  hash,
  isBundle,
  type Bundle,
  type PublicKey,
} from "@noct-tech/afr-schema";
import { verifyChain } from "./chain.js";
import { keyIdOf, parsePublicKey } from "./keys.js";
import { receiptPath, verifyReceipt } from "./receipt.js";
import { readRun, writeNew } from "./store.js";

export type BundleFailure =
  | "format"
  | "public-key"
  | "receipt"
  | "key-mismatch"
  | "signature"
  | "run-mismatch"
  | "header"
  | "encoding"
  | "link"
  | "truncated"
  | "endpoint"
  | "untrusted-key";

/** Plain-language reason for each failure, for the CLI and viewer. */
export const FAILURE_TEXT: Readonly<Record<BundleFailure, string>> = {
  format: "Not a valid .afr bundle (damaged, cut short or wrong format).",
  "public-key": "The bundle's public key is malformed.",
  receipt: "The receipt is malformed.",
  "key-mismatch":
    "The receipt names a different signing key than the bundle carries.",
  signature:
    "The receipt's signature is not valid: the receipt was altered or forged.",
  "run-mismatch": "The receipt belongs to a different run or run header.",
  header: "The run header is malformed.",
  encoding: "The run contains data that cannot be encoded canonically.",
  link: "An event was edited, removed, inserted or reordered.",
  truncated: "Events are missing from the end of the run.",
  endpoint: "The last event does not match the receipt.",
  "untrusted-key":
    "The receipt is valid but signed by a key you have not marked as trusted.",
};

export type BundleCheck =
  | {
      ok: true;
      keyId: string;
      /** null when no trusted-key list was given: the signature then proves integrity, not who signed. */
      trusted: boolean | null;
    }
  | { ok: false; reason: BundleFailure; index?: number; keyId?: string };

export interface VerifyOptions {
  /** Key IDs the verifier already trusts. When given, any other signer fails. */
  trustedKeyIds?: readonly string[];
}

/** Verify a parsed bundle completely offline. Reports the first failure found. */
export function verifyBundle(
  data: unknown,
  options: VerifyOptions = {},
): BundleCheck {
  if (!isBundle(data)) return { ok: false, reason: "format" };
  const publicKey = parsePublicKey(data.publicKey);
  if (!publicKey) return { ok: false, reason: "public-key" };
  const keyId = keyIdOf(publicKey);
  const receipt = verifyReceipt(data.receipt, publicKey);
  if (!receipt.ok) return { ok: false, reason: receipt.reason, keyId };
  const r = data.receipt;
  let headerHash: string;
  try {
    headerHash = hash(data.header);
  } catch {
    return { ok: false, reason: "encoding", index: -1, keyId };
  }
  if (r.runId !== data.header.runId || r.headerHash !== headerHash)
    return { ok: false, reason: "run-mismatch", keyId };
  const chain = verifyChain(data.header, data.events, r);
  if (!chain.ok)
    return { ok: false, reason: chain.reason, index: chain.index, keyId };
  if (!options.trustedKeyIds) return { ok: true, keyId, trusted: null };
  if (!options.trustedKeyIds.includes(keyId))
    return { ok: false, reason: "untrusted-key", keyId };
  return { ok: true, keyId, trusted: true };
}

/**
 * Read and verify a .afr file. A file that does not parse fails as "format";
 * a file that cannot be read (missing, a folder, no permission) throws.
 */
export async function readBundle(
  path: string,
  options: VerifyOptions = {},
): Promise<{ check: BundleCheck; bundle: Bundle | null }> {
  const text = await readFile(path, "utf8");
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { check: { ok: false, reason: "format" }, bundle: null };
  }
  const check = verifyBundle(data, options);
  return { check, bundle: isBundle(data) ? data : null };
}

/**
 * Write a sealed run as one portable .afr file. Refuses to export anything
 * that would not verify, and never overwrites an existing file.
 */
export async function exportBundle(options: {
  directory: string;
  runId: string;
  publicKey: PublicKey;
  outPath: string;
}): Promise<Bundle> {
  const { header, events, incomplete } = await readRun(
    join(options.directory, options.runId + ".jsonl"),
  );
  if (incomplete) throw new Error("Run log ends with an incomplete line");
  const receipt: unknown = JSON.parse(
    await readFile(receiptPath(options.directory, options.runId), "utf8"),
  );
  const bundle = {
    format: "afr-bundle",
    formatVersion: 1,
    header,
    events,
    receipt,
    publicKey: options.publicKey,
  };
  const check = verifyBundle(bundle);
  if (!check.ok || !isBundle(bundle))
    throw new Error(
      "Run does not verify: " + (check.ok ? "format" : check.reason),
    );
  await writeNew(options.outPath, canonicalJSON(bundle) + "\n");
  return bundle;
}
