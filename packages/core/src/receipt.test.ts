import { afterEach, describe, expect, it } from "vitest";
import {
  appendFile,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  truncate,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  canonicalJSON,
  type Actor,
  type Bundle,
  type Receipt,
} from "@noct-tech/afr-schema";
import {
  FAILURE_TEXT,
  exportBundle,
  keyIdOf,
  openKeyStore,
  parsePublicKey,
  readBundle,
  readRun,
  receiptPath,
  rotationEvent,
  sealRun,
  signReceipt,
  startRun,
  verifyBundle,
  verifyReceipt,
  verifyRotation,
  type SigningKey,
} from "./index.js";

const agent: Actor = { id: "forge", kind: "agent" };
const joe: Actor = { id: "joe", kind: "human" };
const OWNER_ONLY_FILE = 0o600;
const OWNER_ONLY_DIR = 0o700;
const PERMISSION_BITS = 0o777;
const posix = process.platform !== "win32";
const EVENTS = 3;
const HEX_ID_LENGTH = 64;
const SIGNATURE_LENGTH = 86;
const PUBLIC_KEY_X_LENGTH = 43;
const MIN_TEXT_LENGTH = 10;
const HALF = 2;
const FRACTIONAL_TIME = 1.5;
const NOT_A_STRING = 7;
/** How many callers race for the same key store in the concurrency tests. */
const RACERS = 8;
const OUT_OF_RANGE_STEP = 99;
/** Index of the event that is edited, and of the event after it where the break shows. */
const EDITED = 1;
const BREAK_SHOWS_AT = EDITED + 1;
/** A JWK x value of the right length whose last character carries non-zero spare bits. */
const NON_CANONICAL_X = "A".repeat(PUBLIC_KEY_X_LENGTH - 1) + "B";

const dirs: string[] = [];
async function temp() {
  const directory = await mkdtemp(join(tmpdir(), "afr-cp03-"));
  dirs.push(directory);
  return directory;
}
afterEach(async () => {
  await Promise.all(
    dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })),
  );
});

/** Record a small run, end it and return what the recorder reported. */
async function recordRun(directory: string, events = EVENTS) {
  const run = await startRun({ directory, actor: agent });
  if (!run) throw new Error("Start failed");
  await Promise.all(
    Array.from({ length: events }, (_, i) =>
      run.record({
        actor: agent,
        provenance: "tool",
        kind: "tool_call",
        payload: { step: i },
      }),
    ),
  );
  return run.endRun();
}

async function sealed(outcome: Receipt["outcome"] = "completed") {
  const directory = await temp();
  const keys = await openKeyStore(directory);
  const key = await keys.ensure();
  const end = await recordRun(directory);
  const receipt = await sealRun({
    directory,
    end,
    outcome,
    signer: joe,
    key,
    gates: [
      { id: "scope", status: "passed" },
      { id: "tests", status: "unanswered" },
    ],
  });
  return { directory, keys, key, end, receipt };
}

async function bundled() {
  const s = await sealed();
  const outPath = join(s.directory, "run.afr");
  const bundle = await exportBundle({
    directory: s.directory,
    runId: s.end.runId,
    publicKey: s.key.publicKey,
    outPath,
  });
  return { ...s, bundle, outPath };
}

function copy(bundle: Bundle): Bundle {
  return structuredClone(bundle);
}

describe("INT-3 keys", () => {
  it("creates one owner-only Ed25519 key and reloads the same key", async () => {
    const directory = await temp();
    const keys = await openKeyStore(directory);
    expect(await keys.active()).toBeNull();
    const key = await keys.ensure();
    expect(key.keyId).toBe(keyIdOf(key.publicKey));
    expect((await keys.ensure()).keyId).toBe(key.keyId);
    expect((await (await openKeyStore(directory)).active())?.keyId).toBe(
      key.keyId,
    );
    if (posix) {
      const pem = await stat(join(directory, "keys", key.keyId + ".pem"));
      const dir = await stat(join(directory, "keys"));
      expect(pem.mode & PERMISSION_BITS).toBe(OWNER_ONLY_FILE);
      expect(dir.mode & PERMISSION_BITS).toBe(OWNER_ONLY_DIR);
    }
  });

  it("rejects bad key IDs and key files that do not match their name", async () => {
    const directory = await temp();
    const keys = await openKeyStore(directory);
    await expect(keys.load("../../etc/passwd")).rejects.toThrow(
      "Invalid key ID",
    );
    const a = await keys.ensure();
    const { key: b } = await keys.rotate();
    await writeFile(
      join(directory, "keys", a.keyId + ".pem"),
      await readFile(join(directory, "keys", b.keyId + ".pem")),
    );
    await expect(keys.load(a.keyId)).rejects.toThrow("does not match");
    await writeFile(join(directory, "keys", "active"), "zz\n");
    await expect(keys.active()).rejects.toThrow("Invalid key ID");
  });

  it("gives concurrent first uses one identity", async () => {
    const directory = await temp();
    const stores = await Promise.all(
      Array.from({ length: RACERS }, () => openKeyStore(directory)),
    );
    const keys = await Promise.all(stores.map((store) => store.ensure()));
    const active = await stores[0]?.active();
    if (!active) throw new Error("No active key");
    expect(new Set(keys.map((key) => key.keyId))).toEqual(
      new Set([active.keyId]),
    );
    const files = await readdir(join(directory, "keys"));
    expect(files.filter((f) => f.endsWith(".pem"))).toEqual([
      active.keyId + ".pem",
    ]);
    expect(files.filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });

  it("lets only one of several concurrent rotations through", async () => {
    const directory = await temp();
    const first = await (await openKeyStore(directory)).ensure();
    const stores = await Promise.all(
      Array.from({ length: RACERS }, () => openKeyStore(directory)),
    );
    const results = await Promise.allSettled(
      stores.map((store) => store.rotate()),
    );
    const done = results.filter((r) => r.status === "fulfilled");
    expect(done).toHaveLength(1);
    for (const r of results)
      if (r.status === "rejected")
        expect(String(r.reason)).toContain("rotation is in progress");
    const log = (
      await readFile(join(directory, "keys", "rotations.jsonl"), "utf8")
    )
      .trim()
      .split("\n");
    expect(log).toHaveLength(1);
    const next = done[0]?.status === "fulfilled" ? done[0].value.key : null;
    expect(JSON.parse(log[0] ?? "null")).toMatchObject({
      previousKeyId: first.keyId,
      nextKeyId: next?.keyId,
    });
    expect((await stores[0]?.active())?.keyId).toBe(next?.keyId);
    // The lock is released, so a later rotation succeeds.
    await expect(stores[0]?.rotate()).resolves.toBeDefined();
  });

  it("recovers a rotation interrupted mid-switch, once the stale lock is cleared", async () => {
    const directory = await temp();
    const keysDir = join(directory, "keys");
    const keys = await openKeyStore(directory);
    const a = await keys.ensure();
    const { key: b } = await keys.rotate();
    // Simulate a crash after A -> B was logged: the pointer switch never
    // happened, its temporary file and the rotation lock were left behind.
    await writeFile(join(keysDir, "active"), a.keyId + "\n");
    await writeFile(
      join(keysDir, "active." + b.keyId + ".tmp"),
      b.keyId + "\n",
    );
    await writeFile(join(keysDir, "rotate.lock"), "1\n");
    await expect(keys.rotate()).rejects.toThrow("rotation is in progress");
    await rm(join(keysDir, "rotate.lock"));
    const { rotation, key: c } = await keys.rotate();
    expect(rotation.previousKeyId).toBe(b.keyId);
    const chain = (await readFile(join(keysDir, "rotations.jsonl"), "utf8"))
      .trim()
      .split("\n")
      .map(
        (line) =>
          JSON.parse(line) as { previousKeyId: string; nextKeyId: string },
      );
    expect(chain.map((r) => [r.previousKeyId, r.nextKeyId])).toEqual([
      [a.keyId, b.keyId],
      [b.keyId, c.keyId],
    ]);
    expect((await keys.active())?.keyId).toBe(c.keyId);
  });

  it("refuses to rotate before a key exists", async () => {
    const keys = await openKeyStore(await temp());
    await expect(keys.rotate()).rejects.toThrow("No active key");
  });

  it("rejects malformed and non-canonical public keys", () => {
    expect(parsePublicKey({ kty: "OKP", crv: "Ed25519" })).toBeNull();
    expect(
      parsePublicKey({ kty: "OKP", crv: "Ed25519", x: NON_CANONICAL_X }),
    ).toBeNull();
  });
});

describe("INT-3 key rotation", () => {
  it("is signed by the old key, logged, and recorded in the run's chain", async () => {
    const directory = await temp();
    const keys = await openKeyStore(directory);
    const old = await keys.ensure();
    const run = await startRun({ directory, actor: agent });
    if (!run) throw new Error("Start failed");
    const { rotation, key: next } = await keys.rotate();
    expect(await run.record(rotationEvent(rotation, joe))).toBe(true);
    const end = await run.endRun();
    expect((await keys.active())?.keyId).toBe(next.keyId);

    const { events } = await readRun(join(directory, end.runId + ".jsonl"));
    const recorded = events[0]?.payload;
    expect(events[0]?.kind).toBe("key_rotation");
    expect(recorded).toEqual(rotation);
    expect(verifyRotation(old.publicKey, recorded)).toEqual(next.publicKey);

    const log = await readFile(
      join(directory, "keys", "rotations.jsonl"),
      "utf8",
    );
    expect(JSON.parse(log.trim())).toEqual(rotation);

    // A new run can be sealed with the rotated key.
    const receipt = await sealRun({
      directory,
      end,
      outcome: "completed",
      signer: joe,
      key: next,
    });
    expect(verifyReceipt(receipt, next.publicKey)).toEqual({ ok: true });
    expect(verifyReceipt(receipt, old.publicKey)).toEqual({
      ok: false,
      reason: "key-mismatch",
    });
  });

  it("rejects forged or altered hand-overs", async () => {
    const directory = await temp();
    const keys = await openKeyStore(directory);
    const old = await keys.ensure();
    const { rotation } = await keys.rotate();
    const { key: stranger } = await keys.rotate();
    const flip = (hex: string) =>
      (hex.startsWith("0") ? "1" : "0") + hex.slice(1);
    const cases: unknown[] = [
      null,
      "rotation",
      { ...rotation, endorsementHex: flip(rotation.endorsementHex) },
      { ...rotation, rotatedAtMs: rotation.rotatedAtMs + 1 },
      { ...rotation, rotatedAtMs: FRACTIONAL_TIME },
      { ...rotation, nextKeyId: stranger.keyId },
      { ...rotation, nextPublicKeyHex: "xyz" },
      { ...rotation, endorsementHex: "00" },
      { ...rotation, previousKeyId: NOT_A_STRING },
    ];
    cases.forEach((c) => {
      expect(verifyRotation(old.publicKey, c)).toBeNull();
    });
    // The right statement checked against the wrong previous key.
    expect(verifyRotation(stranger.publicKey, rotation)).toBeNull();
  });
});

describe("INT-3 GATE-4 sealing", () => {
  it("signs a receipt that verifies and lists unanswered gates", async () => {
    const { receipt, key, end, directory } = await sealed();
    expect(receipt).toMatchObject({
      runId: end.runId,
      outcome: "completed",
      eventCount: EVENTS,
      finalHash: end.finalHash,
      keyId: key.keyId,
      algorithm: "Ed25519",
      signer: joe,
      gates: [
        { id: "scope", status: "passed" },
        { id: "tests", status: "unanswered" },
      ],
    });
    expect(verifyReceipt(receipt, key.publicKey)).toEqual({ ok: true });
    const onDisk: unknown = JSON.parse(
      await readFile(receiptPath(directory, end.runId), "utf8"),
    );
    expect(onDisk).toEqual(receipt);
    if (posix)
      expect(
        (await stat(receiptPath(directory, end.runId))).mode & PERMISSION_BITS,
      ).toBe(OWNER_ONLY_FILE);
  });

  it("never overwrites an existing receipt", async () => {
    const { directory, end, key } = await sealed();
    await expect(
      sealRun({ directory, end, outcome: "stopped", signer: joe, key }),
    ).rejects.toThrow();
  });

  it("refuses to call a failed recording completed", async () => {
    const directory = await temp();
    const key = await (await openKeyStore(directory)).ensure();
    const end = await recordRun(directory);
    await expect(
      sealRun({
        directory,
        end: { ...end, failed: true },
        outcome: "completed",
        signer: joe,
        key,
      }),
    ).rejects.toThrow("cannot be sealed as completed");
    const receipt = await sealRun({
      directory,
      end: { ...end, failed: true },
      outcome: "failed",
      signer: joe,
      key,
    });
    expect(receipt.outcome).toBe("failed");
  });

  it("refuses logs changed after the recorder finished", async () => {
    const changes: Record<
      string,
      (path: string, text: string) => Promise<void>
    > = {
      append: (path, text) =>
        appendFile(path, (text.trimEnd().split("\n").at(-1) ?? "") + "\n"),
      partial: (path) => appendFile(path, '{"runId":'),
      dropLast: (path, text) =>
        writeFile(
          path,
          text.trimEnd().split("\n").slice(0, -1).join("\n") + "\n",
        ),
      edit: (path, text) =>
        writeFile(path, text.replace('"step":1', '"step":9')),
    };
    await Promise.all(
      Object.values(changes).map(async (change) => {
        const directory = await temp();
        const key = await (await openKeyStore(directory)).ensure();
        const end = await recordRun(directory);
        const path = join(directory, end.runId + ".jsonl");
        await change(path, await readFile(path, "utf8"));
        await expect(
          sealRun({ directory, end, outcome: "completed", signer: joe, key }),
        ).rejects.toThrow();
      }),
    );
  });

  it("rejects duplicate gate IDs", async () => {
    const directory = await temp();
    const key = await (await openKeyStore(directory)).ensure();
    const end = await recordRun(directory, 0);
    const { header } = await readRun(join(directory, end.runId + ".jsonl"));
    expect(() =>
      signReceipt(
        {
          header,
          eventCount: 0,
          finalHash: end.finalHash,
          outcome: "completed",
          signer: joe,
          gates: [
            { id: "g", status: "passed" },
            { id: "g", status: "failed" },
          ],
        },
        key,
      ),
    ).toThrow("Duplicate gate ID");
  });
});

describe("INT-4 INT-5 bundles", () => {
  it("exports a bundle that verifies offline", async () => {
    const { outPath, key } = await bundled();
    const { check, bundle } = await readBundle(outPath);
    expect(check).toEqual({ ok: true, keyId: key.keyId, trusted: null });
    expect(bundle?.events).toHaveLength(EVENTS);
    expect(
      await readBundle(outPath, { trustedKeyIds: [key.keyId] }),
    ).toMatchObject({
      check: { ok: true, trusted: true },
    });
    expect(
      await readBundle(outPath, { trustedKeyIds: ["0".repeat(HEX_ID_LENGTH)] }),
    ).toMatchObject({
      check: { ok: false, reason: "untrusted-key" },
    });
  });

  it("never overwrites an existing bundle file", async () => {
    const { directory, end, key, outPath } = await bundled();
    await expect(
      exportBundle({
        directory,
        runId: end.runId,
        publicKey: key.publicKey,
        outPath,
      }),
    ).rejects.toThrow();
  });

  it("refuses to export a run whose receipt does not match", async () => {
    const { directory, end } = await sealed();
    const other = await (await openKeyStore(await temp())).ensure();
    await expect(
      exportBundle({
        directory,
        runId: end.runId,
        publicKey: other.publicKey,
        outPath: join(directory, "x.afr"),
      }),
    ).rejects.toThrow("key-mismatch");
  });

  it("detects a cut-off bundle file", async () => {
    const { outPath } = await bundled();
    const size = (await stat(outPath)).size;
    await truncate(outPath, Math.floor(size / HALF));
    expect((await readBundle(outPath)).check).toEqual({
      ok: false,
      reason: "format",
    });
    expect((await readBundle(join(outPath, "missing"))).check).toMatchObject({
      reason: "format",
    });
  });

  it("detects forged, altered and swapped-key receipts", async () => {
    const { bundle } = await bundled();
    const otherKeys = await openKeyStore(await temp());
    const stranger: SigningKey = await otherKeys.ensure();

    const altered = copy(bundle);
    altered.receipt.outcome = "failed";
    expect(verifyBundle(altered)).toMatchObject({
      ok: false,
      reason: "signature",
    });

    const forged = copy(bundle);
    forged.receipt.signature = "A".repeat(SIGNATURE_LENGTH);
    expect(verifyBundle(forged)).toMatchObject({ reason: "signature" });

    const nonCanonical = copy(bundle);
    nonCanonical.receipt.signature =
      bundle.receipt.signature.slice(0, SIGNATURE_LENGTH - 1) +
      (bundle.receipt.signature.endsWith("A") ? "B" : "A");
    expect(verifyBundle(nonCanonical)).toMatchObject({ ok: false });

    const swapped = copy(bundle);
    swapped.publicKey = stranger.publicKey;
    expect(verifyBundle(swapped)).toMatchObject({ reason: "key-mismatch" });

    // A stranger re-signs the run with their own key: it is internally valid,
    // so only a trusted-key list can catch it.
    const resigned = copy(bundle);
    resigned.receipt = signReceipt(
      {
        header: bundle.header,
        eventCount: bundle.receipt.eventCount,
        finalHash: bundle.receipt.finalHash,
        outcome: "completed",
        gates: [],
        signer: joe,
      },
      stranger,
    );
    resigned.publicKey = stranger.publicKey;
    expect(verifyBundle(resigned)).toMatchObject({ ok: true, trusted: null });
    expect(
      verifyBundle(resigned, { trustedKeyIds: [bundle.receipt.keyId] }),
    ).toMatchObject({ ok: false, reason: "untrusted-key" });

    const malformedKey = copy(bundle);
    malformedKey.publicKey.x = NON_CANONICAL_X;
    expect(verifyBundle(malformedKey)).toMatchObject({ reason: "public-key" });

    expect(verifyReceipt({}, bundle.publicKey)).toEqual({
      ok: false,
      reason: "receipt",
    });
  });

  it("detects edited, removed and cross-run events", async () => {
    const { bundle } = await bundled();

    const edited = copy(bundle);
    const second = edited.events[EDITED];
    if (!second) throw new Error("Missing event");
    second.payload = { step: OUT_OF_RANGE_STEP };
    expect(verifyBundle(edited)).toMatchObject({
      ok: false,
      reason: "link",
      index: BREAK_SHOWS_AT,
    });

    const removed = copy(bundle);
    removed.events.pop();
    expect(verifyBundle(removed)).toMatchObject({
      ok: false,
      reason: "truncated",
      index: EVENTS - 1,
    });

    const otherRun = await bundled();
    const crossed = copy(bundle);
    crossed.header = otherRun.bundle.header;
    expect(verifyBundle(crossed)).toMatchObject({ reason: "run-mismatch" });

    const unencodable = copy(bundle);
    unencodable.header.actor.id = "\ud800";
    expect(verifyBundle(unencodable)).toMatchObject({
      reason: "encoding",
      index: -1,
    });

    expect(verifyBundle({ ...bundle, format: "zip" })).toEqual({
      ok: false,
      reason: "format",
    });
  });

  it("has plain-language text for every failure", () => {
    Object.values(FAILURE_TEXT).forEach((text) => {
      expect(text.length).toBeGreaterThan(MIN_TEXT_LENGTH);
    });
    expect(canonicalJSON(Object.keys(FAILURE_TEXT).sort())).toContain(
      "untrusted-key",
    );
  });
});
