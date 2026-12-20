import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomUUID,
  sign,
  verify,
  type KeyObject,
} from "node:crypto";
import { link, mkdir, readFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import {
  canonicalJSON,
  isPublicKey,
  type Actor,
  type FlightEvent,
  type PublicKey,
} from "@noct-tech/afr-schema";
import { append, writeNew } from "./store.js";
import { OWNER_ONLY_DIR } from "./modes.js";

/** Domain-separation prefixes: a signature made for one purpose never verifies for another. */
export const RECEIPT_CONTEXT = "AFR-RECEIPT-1\n";
export const ROTATION_CONTEXT = "AFR-KEY-ROTATION-1\n";

const ED25519_SIGNATURE_BYTES = 64;
const ED25519_PUBLIC_KEY_BYTES = 32;
/**
 * Exactly 64 lowercase hex characters (a SHA-256 digest or a raw 32-byte key).
 * Matches "44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a";
 * rejects "44136FA3" (too short, uppercase).
 * Tester: https://regex101.com/?regex=%5E%5Ba-f0-9%5D%7B64%7D%24
 */
const HEX_32_BYTES = /^[a-f0-9]{64}$/;
/**
 * Exactly 128 lowercase hex characters (a raw 64-byte Ed25519 signature).
 * Matches "ab" repeated 64 times; rejects "ab" repeated 63 times.
 * Tester: https://regex101.com/?regex=%5E%5Ba-f0-9%5D%7B128%7D%24
 */
const HEX_64_BYTES = /^[a-f0-9]{128}$/;

export interface SigningKey {
  keyId: string;
  publicKey: PublicKey;
  privateKey: KeyObject;
}

/** The key's identity: SHA-256 of the raw 32-byte public key, as hex. */
export function keyIdOf(publicKey: PublicKey): string {
  return createHash("sha256")
    .update(Buffer.from(publicKey.x, "base64url"))
    .digest("hex");
}

/** Accept only a well-formed Ed25519 JWK with a canonical base64url encoding. */
export function parsePublicKey(value: unknown): PublicKey | null {
  if (!isPublicKey(value)) return null;
  const raw = Buffer.from(value.x, "base64url");
  if (
    raw.length !== ED25519_PUBLIC_KEY_BYTES ||
    raw.toString("base64url") !== value.x
  )
    return null;
  return { kty: value.kty, crv: value.crv, x: value.x };
}

function toPublicKey(key: KeyObject): PublicKey {
  const jwk = key.export({ format: "jwk" });
  const parsed = parsePublicKey({ kty: jwk.kty, crv: jwk.crv, x: jwk.x });
  if (!parsed) throw new Error("Not an Ed25519 key");
  return parsed;
}

function message(context: string, value: unknown) {
  return Buffer.from(context + canonicalJSON(value), "utf8");
}

export function signValue(
  key: SigningKey,
  context: string,
  value: unknown,
): Buffer {
  return sign(null, message(context, value), key.privateKey);
}

export function verifyValue(
  publicKey: PublicKey,
  context: string,
  value: unknown,
  signature: Buffer,
): boolean {
  if (signature.length !== ED25519_SIGNATURE_BYTES) return false;
  try {
    return verify(
      null,
      message(context, value),
      createPublicKey({ key: { ...publicKey }, format: "jwk" }),
      signature,
    );
  } catch {
    return false;
  }
}

/** A signed statement that the holder of the previous key handed over to the next key. */
export interface Rotation {
  previousKeyId: string;
  nextKeyId: string;
  nextPublicKeyHex: string;
  rotatedAtMs: number;
  endorsementHex: string;
}

function rotationStatement(r: Rotation) {
  return {
    previousKeyId: r.previousKeyId,
    nextKeyId: r.nextKeyId,
    nextPublicKeyHex: r.nextPublicKeyHex,
    rotatedAtMs: r.rotatedAtMs,
  };
}

/**
 * Check a rotation against the previous key the verifier already trusts.
 * Returns the next public key when the hand-over is genuine, otherwise null.
 */
export function verifyRotation(
  previous: PublicKey,
  rotation: unknown,
): PublicKey | null {
  if (typeof rotation !== "object" || rotation === null) return null;
  const r = rotation as Partial<Record<keyof Rotation, unknown>>;
  if (
    typeof r.previousKeyId !== "string" ||
    typeof r.nextKeyId !== "string" ||
    typeof r.nextPublicKeyHex !== "string" ||
    typeof r.endorsementHex !== "string" ||
    typeof r.rotatedAtMs !== "number" ||
    !Number.isSafeInteger(r.rotatedAtMs) ||
    !HEX_32_BYTES.test(r.nextPublicKeyHex) ||
    !HEX_64_BYTES.test(r.endorsementHex) ||
    r.previousKeyId !== keyIdOf(previous)
  )
    return null;
  const next = parsePublicKey({
    kty: "OKP",
    crv: "Ed25519",
    x: Buffer.from(r.nextPublicKeyHex, "hex").toString("base64url"),
  });
  if (!next || keyIdOf(next) !== r.nextKeyId) return null;
  const valid = verifyValue(
    previous,
    ROTATION_CONTEXT,
    rotationStatement(r as Rotation),
    Buffer.from(r.endorsementHex, "hex"),
  );
  return valid ? next : null;
}

/**
 * Recorder input that writes a rotation into a run's hash chain.
 * Everything is hex so default redaction patterns cannot alter it.
 */
export function rotationEvent(
  rotation: Rotation,
  actor: Actor,
): Pick<FlightEvent, "actor" | "provenance" | "kind" | "payload"> {
  return {
    actor,
    provenance: "system",
    kind: "key_rotation",
    payload: { ...rotation },
  };
}

function hasCode(error: unknown, code: string) {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === code
  );
}

const isMissing = (error: unknown) => hasCode(error, "ENOENT");
const exists = (error: unknown) => hasCode(error, "EEXIST");

/**
 * Per-installation key store. Private keys are PKCS#8 PEM files created
 * owner-only (0600 in a 0700 folder) on POSIX systems. Windows ignores these
 * modes: the folder inherits the user profile's access rules instead.
 *
 * Safe for concurrent callers, including separate processes: the first key is
 * claimed with an exclusive hard link, so racing first uses share one identity,
 * and rotations hold keys/rotate.lock, so the key chain never forks.
 */
export async function openKeyStore(directory: string) {
  const dir = join(directory, "keys");
  await mkdir(dir, { recursive: true, mode: OWNER_ONLY_DIR });
  const activePath = join(dir, "active");
  const lockPath = join(dir, "rotate.lock");
  const rotationsPath = join(dir, "rotations.jsonl");

  async function load(keyId: string): Promise<SigningKey> {
    if (!HEX_32_BYTES.test(keyId)) throw new Error("Invalid key ID");
    const privateKey = createPrivateKey(
      await readFile(join(dir, keyId + ".pem"), "utf8"),
    );
    if (privateKey.asymmetricKeyType !== "ed25519")
      throw new Error("Not an Ed25519 key");
    const publicKey = toPublicKey(createPublicKey(privateKey));
    if (keyIdOf(publicKey) !== keyId)
      throw new Error("Key file does not match its key ID");
    return { keyId, publicKey, privateKey };
  }

  async function create(): Promise<SigningKey> {
    const pair = generateKeyPairSync("ed25519");
    const publicKey = toPublicKey(pair.publicKey);
    const keyId = keyIdOf(publicKey);
    const pem = pair.privateKey.export({ type: "pkcs8", format: "pem" });
    await writeNew(join(dir, keyId + ".pem"), pem.toString());
    await writeNew(
      join(dir, keyId + ".pub.json"),
      canonicalJSON(publicKey) + "\n",
    );
    return { keyId, publicKey, privateKey: pair.privateKey };
  }

  /**
   * Write a pointer to keyId at a fresh temporary path. A fresh name each time
   * means a file left by a crashed writer can never block a later attempt.
   */
  async function writePointer(keyId: string) {
    const temp = activePath + "." + randomUUID() + ".tmp";
    await writeNew(temp, keyId + "\n");
    return temp;
  }

  async function setActive(keyId: string) {
    await rename(await writePointer(keyId), activePath);
  }

  /** Make keyId active only if no key is active yet. Atomic across processes. */
  async function claimActive(keyId: string): Promise<boolean> {
    const temp = await writePointer(keyId);
    try {
      await link(temp, activePath);
      return true;
    } catch (error) {
      if (exists(error)) return false;
      throw error;
    } finally {
      await rm(temp, { force: true });
    }
  }

  async function discard(keyId: string) {
    await rm(join(dir, keyId + ".pem"), { force: true });
    await rm(join(dir, keyId + ".pub.json"), { force: true });
  }

  async function lastRotation(): Promise<Rotation | null> {
    let text: string;
    try {
      text = await readFile(rotationsPath, "utf8");
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
    const last = text.trimEnd().split("\n").pop();
    return last ? (JSON.parse(last) as Rotation) : null;
  }

  async function withRotationLock<T>(work: () => Promise<T>): Promise<T> {
    try {
      await writeNew(lockPath, String(process.pid) + "\n");
    } catch (error) {
      if (exists(error))
        throw new Error(
          "Another key rotation is in progress. If none is running, delete " +
            lockPath,
          { cause: error },
        );
      throw error;
    }
    try {
      return await work();
    } finally {
      await rm(lockPath, { force: true });
    }
  }

  async function active(): Promise<SigningKey | null> {
    let keyId: string;
    try {
      keyId = (await readFile(activePath, "utf8")).trim();
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
    return load(keyId);
  }

  /**
   * Return the active key, creating the first one if none exists. Concurrent
   * first uses all get the same key; losing candidates are deleted.
   */
  async function ensure(): Promise<SigningKey> {
    const current = await active();
    if (current) return current;
    const key = await create();
    if (await claimActive(key.keyId)) return key;
    await discard(key.keyId);
    const winner = await active();
    if (!winner) throw new Error("Active key disappeared during creation");
    return winner;
  }

  /**
   * Replace the active key. The old key signs the hand-over, which is also
   * appended to keys/rotations.jsonl. Record it in open runs with rotationEvent.
   * Only one rotation runs at a time; a concurrent call is refused. A hand-over
   * that was logged but never took effect (a crash) is completed first.
   */
  function rotate(): Promise<{ rotation: Rotation; key: SigningKey }> {
    return withRotationLock(rotateLocked);
  }

  async function rotateLocked(): Promise<{
    rotation: Rotation;
    key: SigningKey;
  }> {
    let previous = await active();
    if (!previous) throw new Error("No active key to rotate");
    const interrupted = await lastRotation();
    if (
      interrupted?.previousKeyId === previous.keyId &&
      verifyRotation(previous.publicKey, interrupted)
    ) {
      previous = await load(interrupted.nextKeyId);
      await setActive(previous.keyId);
    }
    const key = await create();
    const statement = {
      previousKeyId: previous.keyId,
      nextKeyId: key.keyId,
      nextPublicKeyHex: Buffer.from(key.publicKey.x, "base64url").toString(
        "hex",
      ),
      rotatedAtMs: Date.now(),
    };
    const rotation: Rotation = {
      ...statement,
      endorsementHex: signValue(previous, ROTATION_CONTEXT, statement).toString(
        "hex",
      ),
    };
    await append(rotationsPath, rotation, "any");
    await setActive(key.keyId);
    return { rotation, key };
  }

  return { active, ensure, rotate, load };
}
