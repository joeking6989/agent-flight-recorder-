import { readFile, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  FAILURE_TEXT,
  exportBundle,
  keyIdOf,
  openKeyStore,
  parsePublicKey,
  readBundle,
  readRun,
  receiptPath,
  verifyChain,
  verifyReceipt,
  type BundleCheck,
} from "@noct-tech/afr-core";
import {
  isReceipt,
  type FlightEvent,
  type PublicKey,
  type Receipt,
  type RunHeader,
} from "@noct-tech/afr-schema";

const EXIT_OK = 0;
const EXIT_FAILED = 1;
const EXIT_USAGE = 2;
const EXIT_ERROR = 3;

/** Exit codes, documented in the README. */
export const EXIT = {
  ok: EXIT_OK,
  failed: EXIT_FAILED,
  usage: EXIT_USAGE,
  error: EXIT_ERROR,
} as const;

/** Most positional arguments: the command and one target. */
const ONE_TARGET = 2;
/** `keys show <key-id>` takes the command, the action and one key ID. */
const KEYS_SHOW_ARGS = 3;
/** The run header is reported as link -1 by the verifier. */
const HEADER_INDEX = -1;

/**
 * A key ID: 64 lowercase hex characters (SHA-256 of the raw public key).
 * Accepts "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08";
 * rejects "9F86D0" and "not-a-key".
 * https://regex101.com/?regex=%5E%5B0-9a-f%5D%7B64%7D%24
 */
const KEY_ID = /^[0-9a-f]{64}$/;

/**
 * A run ID: a UUID as the recorder writes it, 36 characters of lowercase hex and dashes.
 * Accepts "3b241101-e2bb-4255-8caf-4136c566a962"; rejects "../../etc/passwd" and "run1".
 * https://regex101.com/?regex=%5E%5B0-9a-f-%5D%7B36%7D%24
 */
const RUN_ID = /^[0-9a-f-]{36}$/;

export interface Io {
  out: (text: string) => void;
  err: (text: string) => void;
}

const HELP = `afr: Agent Flight Recorder command-line tool

Usage:
  afr verify <file.afr> [--trusted-keys <file>] [--json]
  afr inspect <file.afr | run.jsonl> [--json]
  afr export <run-id> [--dir <folder>] [--out <file.afr>] [--json]
  afr keys [list] [--dir <folder>] [--json]
  afr keys create [--dir <folder>] [--json]
  afr keys rotate [--dir <folder>] [--json]
  afr keys show [<key-id>] [--dir <folder>]

--dir is the recorder's folder (default: the current folder).

Exit codes: 0 ok or verified, 1 verification failed,
2 wrong usage, 3 file or key error.`;

class UsageError extends Error {}
class InspectFailure extends Error {}

interface Parsed {
  positional: readonly string[];
  flags: ReadonlyMap<string, string | true>;
}

const VALUE_FLAGS = new Set(["--dir", "--out", "--trusted-keys"]);
const BOOL_FLAGS = new Map([
  ["--json", "--json"],
  ["--help", "--help"],
  ["-h", "--help"],
]);

function parse(args: readonly string[]): Parsed {
  const step = (
    rest: readonly string[],
    positional: readonly string[],
    flags: ReadonlyMap<string, string | true>,
  ): Parsed => {
    const [a, ...tail] = rest;
    if (a === undefined) return { positional, flags };
    const bool = BOOL_FLAGS.get(a);
    if (bool) return step(tail, positional, new Map(flags).set(bool, true));
    if (VALUE_FLAGS.has(a)) {
      const [value, ...after] = tail;
      if (value === undefined || value.startsWith("-"))
        throw new UsageError(`${a} needs a value`);
      return step(after, positional, new Map(flags).set(a, value));
    }
    if (a.startsWith("-")) throw new UsageError(`Unknown option ${a}`);
    return step(tail, [...positional, a], flags);
  };
  return step(args, [], new Map());
}

const str = (p: Parsed, flag: string) => {
  const v = p.flags.get(flag);
  return typeof v === "string" ? v : undefined;
};

const iso = (ms: number) => new Date(ms).toISOString();

function failureLine(check: Extract<BundleCheck, { ok: false }>) {
  if (check.index === undefined) return FAILURE_TEXT[check.reason];
  const where =
    check.index === HEADER_INDEX
      ? "at the run header"
      : `first bad link: event ${String(check.index)}`;
  return `${FAILURE_TEXT[check.reason]} (${where})`;
}

/** Read a trusted-key file: a key ID, a public key, or a JSON array of either. */
export async function loadTrustedKeyIds(path: string): Promise<string[]> {
  const data: unknown = JSON.parse(await readFile(path, "utf8"));
  const items: unknown[] = Array.isArray(data) ? data : [data];
  return items.map((item, i) => {
    if (typeof item === "string" && KEY_ID.test(item)) return item;
    const key = parsePublicKey(item);
    if (key) return keyIdOf(key);
    throw new UsageError(
      `Trusted-key entry ${String(i)} is neither a key ID nor a public key`,
    );
  });
}

async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, "utf8"));
}

function needTarget(p: Parsed, usage: string) {
  const target = p.positional[1];
  if (!target || p.positional.length > ONE_TARGET) throw new UsageError(usage);
  return target;
}

async function verify(p: Parsed, io: Io, json: boolean) {
  const file = needTarget(p, "Usage: afr verify <file.afr>");
  const trustedPath = str(p, "--trusted-keys");
  const trustedKeyIds = trustedPath
    ? await loadTrustedKeyIds(trustedPath)
    : undefined;
  const { check, bundle } = await readBundle(
    file,
    trustedKeyIds ? { trustedKeyIds } : {},
  );
  const facts = {
    runId: bundle?.header.runId ?? null,
    eventCount: bundle?.receipt.eventCount ?? null,
    outcome: bundle?.receipt.outcome ?? null,
  };
  if (json) {
    const message = check.ok ? {} : { message: failureLine(check) };
    io.out(JSON.stringify({ file, ...check, ...message, ...facts }));
  } else if (check.ok) {
    io.out(`PASS  ${file}`);
    io.out(
      `  Run ${String(facts.runId)}: ${String(facts.eventCount)} events, outcome ${String(facts.outcome)}`,
    );
    io.out(`  Signed by key ${check.keyId}`);
    io.out(
      check.trusted
        ? "  That key is on your trusted list."
        : "  No trusted-key list given: this proves the run was not changed after signing, not who signed it.",
    );
  } else {
    io.out(`FAIL  ${file}`);
    io.out(`  ${failureLine(check)}`);
    if (check.keyId) io.out(`  Signing key named: ${check.keyId}`);
  }
  return check.ok ? EXIT_OK : EXIT_FAILED;
}

const tally = (events: readonly FlightEvent[]) =>
  events.reduce<Record<string, number>>(
    (kinds, e) => ({ ...kinds, [e.kind]: (kinds[e.kind] ?? 0) + 1 }),
    {},
  );

interface Summary {
  runId: string;
  startedAt: string;
  actor: string;
  eventCount: number;
  lastEventAt: string | null;
  kinds: Record<string, number>;
  receipt: {
    outcome: Receipt["outcome"];
    signedAt: string;
    keyId: string;
    signer: string;
    gates: Receipt["gates"];
  } | null;
  /** true verified, false failed, null could not be checked. */
  verified: boolean | null;
  problem: string | null;
}

function summarise(
  header: RunHeader,
  events: readonly FlightEvent[],
  receipt: Receipt | null,
): Omit<Summary, "verified" | "problem"> {
  const last = events.at(-1);
  return {
    runId: header.runId,
    startedAt: iso(header.startedAtMs),
    actor: `${header.actor.kind}:${header.actor.id}`,
    eventCount: events.length,
    lastEventAt: last ? iso(last.timestampMs) : null,
    kinds: tally(events),
    receipt: receipt && {
      outcome: receipt.outcome,
      signedAt: iso(receipt.signedAtMs),
      keyId: receipt.keyId,
      signer: `${receipt.signer.kind}:${receipt.signer.id}`,
      gates: receipt.gates,
    },
  };
}

async function optionalJson(path: string): Promise<unknown> {
  try {
    return await readJson(path);
  } catch {
    return null;
  }
}

async function readRunOrFail(path: string) {
  try {
    return await readRun(path);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Broken link"))
      throw new InspectFailure(
        `The run log is broken at ${error.message.toLowerCase()}: an event was edited, removed, inserted or reordered.`,
      );
    throw error;
  }
}

async function inspectRun(path: string): Promise<Summary> {
  const { header, events, incomplete } = await readRunOrFail(path);
  const folder = resolve(path, "..");
  const data = await optionalJson(receiptPath(folder, header.runId));
  const receipt = isReceipt(data) ? data : null;
  const base = summarise(header, events, receipt);
  const result = (verified: boolean | null, problem: string | null) => ({
    ...base,
    verified,
    problem,
  });
  if (incomplete) return result(false, "The log ends with an incomplete line.");
  if (!receipt)
    return result(
      null,
      "Not sealed yet: there is no receipt to verify against.",
    );
  const publicKey: PublicKey | null = parsePublicKey(
    await optionalJson(join(folder, "keys", receipt.keyId + ".pub.json")),
  );
  if (!publicKey)
    return result(
      null,
      "The signer's public key is not in this folder's keys/, so the signature was not checked.",
    );
  const signature = verifyReceipt(receipt, publicKey);
  if (!signature.ok) return result(false, FAILURE_TEXT[signature.reason]);
  const chain = verifyChain(header, events, receipt);
  if (!chain.ok) return result(false, FAILURE_TEXT[chain.reason]);
  return result(true, null);
}

async function inspectBundle(file: string): Promise<Summary> {
  const { check, bundle } = await readBundle(file);
  const problem = check.ok ? null : failureLine(check);
  if (!bundle) throw new InspectFailure(problem ?? FAILURE_TEXT.format);
  return {
    ...summarise(bundle.header, bundle.events, bundle.receipt),
    verified: check.ok,
    problem,
  };
}

const VERDICT_TEXT = new Map<boolean | null, string>([
  [true, "yes"],
  [false, "NO"],
  [null, "not checked"],
]);

function printSummary(io: Io, s: Summary) {
  io.out(`Run ${s.runId}`);
  io.out(`  Started:   ${s.startedAt} by ${s.actor}`);
  const lastAt = s.lastEventAt ? `, last at ${s.lastEventAt}` : "";
  io.out(`  Events:    ${String(s.eventCount)}${lastAt}`);
  const kinds = Object.entries(s.kinds).map(([k, n]) => `${k} ${String(n)}`);
  if (kinds.length) io.out(`  Kinds:     ${kinds.join(", ")}`);
  if (s.receipt) {
    const r = s.receipt;
    io.out(`  Receipt:   ${r.outcome}, signed ${r.signedAt} by ${r.signer}`);
    io.out(`  Key:       ${r.keyId}`);
    const open = r.gates
      .filter((g) => g.status === "unanswered")
      .map((g) => g.id);
    const gateNote = open.length
      ? `, unanswered: ${open.join(", ")}`
      : ", all answered";
    if (r.gates.length)
      io.out(`  Gates:     ${String(r.gates.length)}${gateNote}`);
  }
  const problem = s.problem ? `. ${s.problem}` : "";
  io.out(`  Verified:  ${String(VERDICT_TEXT.get(s.verified))}${problem}`);
}

async function inspect(p: Parsed, io: Io, json: boolean) {
  const file = needTarget(p, "Usage: afr inspect <file.afr | run.jsonl>");
  let summary: Summary;
  try {
    summary = file.endsWith(".afr")
      ? await inspectBundle(file)
      : await inspectRun(file);
  } catch (error) {
    if (!(error instanceof InspectFailure)) throw error;
    if (json)
      io.out(JSON.stringify({ file, verified: false, problem: error.message }));
    else {
      io.out(`File ${file}`);
      io.out(`  Verified:  NO. ${error.message}`);
    }
    return EXIT_FAILED;
  }
  if (json) io.out(JSON.stringify({ file, ...summary }));
  else printSummary(io, summary);
  return summary.verified === false ? EXIT_FAILED : EXIT_OK;
}

async function exportCmd(p: Parsed, io: Io, json: boolean) {
  const runId = needTarget(
    p,
    "Usage: afr export <run-id> [--dir <folder>] [--out <file.afr>]",
  );
  if (!RUN_ID.test(runId)) throw new UsageError("That is not a run ID");
  const directory = str(p, "--dir") ?? ".";
  const outPath = str(p, "--out") ?? `${runId}.afr`;
  const receipt = await readJson(receiptPath(directory, runId));
  if (!isReceipt(receipt)) throw new Error("The run's receipt is malformed");
  const publicKey = parsePublicKey(
    await readJson(join(directory, "keys", receipt.keyId + ".pub.json")),
  );
  if (!publicKey)
    throw new Error("The signing key's public key file is malformed");
  const bundle = await exportBundle({ directory, runId, publicKey, outPath });
  const count = bundle.events.length;
  if (json)
    io.out(
      JSON.stringify({
        file: outPath,
        runId,
        eventCount: count,
        keyId: receipt.keyId,
      }),
    );
  else {
    io.out(`Exported ${outPath}`);
    io.out(
      `  Run ${runId}: ${String(count)} events, signed by key ${receipt.keyId}`,
    );
    io.out(`  Anyone can check it offline with: afr verify ${outPath}`);
  }
  return EXIT_OK;
}

async function listKeys(directory: string) {
  const dir = join(directory, "keys");
  const files = await readdir(dir).catch((): string[] => []);
  const active = await readFile(join(dir, "active"), "utf8").then(
    (t) => t.trim(),
    () => null,
  );
  const suffix = ".pub.json";
  return files
    .filter((f) => f.endsWith(suffix))
    .map((f) => f.slice(0, -suffix.length))
    .sort()
    .map((keyId) => ({ keyId, active: keyId === active }));
}

type KeyAction = (
  p: Parsed,
  io: Io,
  json: boolean,
  directory: string,
) => Promise<number>;

const KEY_ACTIONS: Readonly<Record<string, KeyAction>> = {
  async list(p, io, json, directory) {
    if (p.positional.length > ONE_TARGET)
      throw new UsageError("Usage: afr keys list");
    const list = await listKeys(directory);
    if (json) io.out(JSON.stringify(list));
    else if (!list.length)
      io.out("No keys yet. Create one with: afr keys create");
    else
      io.out(
        list
          .map((k) => (k.active ? `* ${k.keyId}  (active)` : `  ${k.keyId}`))
          .join("\n"),
      );
    return EXIT_OK;
  },
  async create(_p, io, json, directory) {
    const store = await openKeyStore(directory);
    const existing = await store.active();
    const key = existing ?? (await store.ensure());
    if (json) io.out(JSON.stringify({ keyId: key.keyId, created: !existing }));
    else
      io.out(
        existing
          ? `A key already exists: ${key.keyId}. Use afr keys rotate to replace it.`
          : `Created key ${key.keyId}`,
      );
    return EXIT_OK;
  },
  async rotate(_p, io, json, directory) {
    const { rotation, key } = await (await openKeyStore(directory)).rotate();
    if (json) io.out(JSON.stringify(rotation));
    else {
      io.out(`Rotated: ${rotation.previousKeyId} -> ${key.keyId}`);
      io.out("  The old key signed the hand-over in keys/rotations.jsonl.");
    }
    return EXIT_OK;
  },
  async show(p, io, _json, directory) {
    if (p.positional.length > KEYS_SHOW_ARGS)
      throw new UsageError("Usage: afr keys show [<key-id>]");
    const store = await openKeyStore(directory);
    const keyId = p.positional[2] ?? (await store.active())?.keyId;
    if (!keyId)
      throw new Error("No active key. Create one with: afr keys create");
    io.out(JSON.stringify((await store.load(keyId)).publicKey));
    return EXIT_OK;
  },
};

function keys(p: Parsed, io: Io, json: boolean) {
  const name = p.positional[1] ?? "list";
  const action = Object.hasOwn(KEY_ACTIONS, name)
    ? KEY_ACTIONS[name]
    : undefined;
  if (!action) throw new UsageError(`Unknown keys action "${name}"`);
  return action(p, io, json, str(p, "--dir") ?? ".");
}

type Command = (p: Parsed, io: Io, json: boolean) => Promise<number>;

const COMMANDS: Readonly<Record<string, Command>> = {
  verify,
  inspect,
  export: exportCmd,
  keys,
};

/** Run the CLI with the given arguments. Returns the exit code. */
export async function run(args: readonly string[], io: Io): Promise<number> {
  let p: Parsed;
  try {
    p = parse(args);
  } catch (error) {
    io.err(error instanceof Error ? error.message : String(error));
    io.err(HELP);
    return EXIT_USAGE;
  }
  const name = p.positional[0];
  if (!name || p.flags.has("--help") || name === "help") {
    io.out(HELP);
    return name === undefined && !p.flags.has("--help") ? EXIT_USAGE : EXIT_OK;
  }
  const json = p.flags.has("--json");
  try {
    const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
    if (!command) throw new UsageError(`Unknown command "${name}"`);
    return await command(p, io, json);
  } catch (error) {
    if (error instanceof UsageError) {
      io.err(error.message);
      io.err(HELP);
      return EXIT_USAGE;
    }
    const message = error instanceof Error ? error.message : String(error);
    if (json) io.out(JSON.stringify({ error: message }));
    io.err(`Error: ${message}`);
    return EXIT_ERROR;
  }
}
