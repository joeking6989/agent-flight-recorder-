import { afterEach, describe, expect, it } from "vitest";
import { appendFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Actor } from "@noct-tech/afr-schema";
import { openKeyStore, sealRun, startRun } from "@noct-tech/afr-core";
import { EXIT, loadTrustedKeyIds, run } from "./index.js";

const agent: Actor = { id: "forge", kind: "agent" };
const joe: Actor = { id: "joe", kind: "human" };
const folders: string[] = [];
/** The sample run records three events. */
const EVENTS = 3;
const TOKENS_IN = 3;
const TOKENS_OUT = 5;
/** Keep this many characters of a bundle to simulate a cut-off download. */
const CUT_AT = 100;
/** Drop the last event line (and the trailing empty string) to simulate a cut-off log. */
const DROP_LAST_EVENT = -2;
/** Keys after one create and two rotations. */
const KEYS_AFTER_TWO_ROTATIONS = 3;

async function temp() {
  const dir = await mkdtemp(join(tmpdir(), "afr-cli-"));
  folders.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(folders.splice(0).map((d) => rm(d, { recursive: true })));
});

async function afr(...args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(args, {
    out: (t) => out.push(t),
    err: (t) => err.push(t),
  });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

/** A sealed run of three events, signed with the folder's active key. */
async function sealedRun(seal = true) {
  const directory = await temp();
  const key = await (await openKeyStore(directory)).ensure();
  const recorder = await startRun({ directory, actor: agent });
  if (!recorder) throw new Error("recorder did not start");
  await recorder.record({
    actor: agent,
    kind: "model_call",
    provenance: "agent",
    payload: { model: "m", usage: { input: TOKENS_IN, output: TOKENS_OUT } },
  });
  await recorder.record({
    actor: agent,
    kind: "tool_call",
    provenance: "tool",
    payload: { tool: "search" },
  });
  await recorder.record({
    actor: joe,
    kind: "approval",
    provenance: "human",
    payload: { action: "send report" },
  });
  const end = await recorder.endRun();
  if (seal)
    await sealRun({
      directory,
      end,
      outcome: "completed",
      signer: joe,
      key,
      gates: [
        { id: "scope", status: "passed" },
        { id: "tests", status: "unanswered" },
      ],
    });
  return { directory, key, runId: end.runId };
}

async function exported() {
  const run = await sealedRun();
  const file = join(run.directory, "run.afr");
  const result = await afr(
    "export",
    run.runId,
    "--dir",
    run.directory,
    "--out",
    file,
  );
  expect(result.code).toBe(EXIT.ok);
  return { ...run, file };
}

describe("afr verify", () => {
  it("passes an untouched bundle and says what a signature does and does not prove", async () => {
    const { file, key } = await exported();
    const r = await afr("verify", file);
    expect(r.code).toBe(EXIT.ok);
    expect(r.out).toContain("PASS");
    expect(r.out).toContain("3 events, outcome completed");
    expect(r.out).toContain(key.keyId);
    expect(r.out).toContain("not who signed it");
  });

  it("fails a bundle with one event edited and names the first bad link", async () => {
    const { file, directory } = await exported();
    const bundle = JSON.parse(await readFile(file, "utf8")) as {
      events: { payload: Record<string, unknown> }[];
    };
    const first = bundle.events[0];
    if (!first) throw new Error("no events");
    first.payload.model = "n";
    const tampered = join(directory, "tampered.afr");
    await writeFile(tampered, JSON.stringify(bundle));
    const r = await afr("verify", tampered);
    expect(r.code).toBe(EXIT.failed);
    expect(r.out).toContain("FAIL");
    expect(r.out).toContain(
      "An event was edited, removed, inserted or reordered.",
    );
  });

  it("fails a damaged file as format, and reports JSON for machines", async () => {
    const { file, directory } = await exported();
    const cut = join(directory, "cut.afr");
    await writeFile(cut, (await readFile(file, "utf8")).slice(0, CUT_AT));
    const r = await afr("verify", cut, "--json");
    expect(r.code).toBe(EXIT.failed);
    expect(JSON.parse(r.out)).toMatchObject({
      ok: false,
      reason: "format",
      runId: null,
    });
  });

  it("reports a missing or unreadable file as an error, not a failed check", async () => {
    const dir = await temp();
    for (const target of [join(dir, "missing.afr"), dir]) {
      const plain = await afr("verify", target);
      expect(plain.code).toBe(EXIT.error);
      expect(plain.out).toBe("");
      expect(plain.err).toMatch(/^Error: /);
      const machine = await afr("verify", target, "--json");
      expect(machine.code).toBe(EXIT.error);
      expect(JSON.parse(machine.out)).toHaveProperty("error");
    }
    const junk = join(dir, "junk.afr");
    await writeFile(junk, "not json");
    const plain = await afr("verify", junk);
    expect(plain.code).toBe(EXIT.failed);
    expect(plain.out).toContain("FAIL");
    const machine = await afr("verify", junk, "--json");
    expect(machine.code).toBe(EXIT.failed);
    expect(JSON.parse(machine.out)).toMatchObject({
      ok: false,
      reason: "format",
    });
  });

  it("checks the signer against a trusted-key list", async () => {
    const { file, key, directory } = await exported();
    const ids = join(directory, "trusted.json");
    await writeFile(ids, JSON.stringify([key.keyId]));
    const trusted = await afr("verify", file, "--trusted-keys", ids, "--json");
    expect(trusted.code).toBe(EXIT.ok);
    expect(JSON.parse(trusted.out)).toMatchObject({
      ok: true,
      trusted: true,
      eventCount: EVENTS,
      outcome: "completed",
    });
    expect((await afr("verify", file, "--trusted-keys", ids)).out).toContain(
      "on your trusted list",
    );

    const stranger = await (await openKeyStore(await temp())).ensure();
    const other = join(directory, "other.json");
    await writeFile(other, JSON.stringify(stranger.publicKey));
    const r = await afr("verify", file, "--trusted-keys", other);
    expect(r.code).toBe(EXIT.failed);
    expect(r.out).toContain("not marked as trusted");
    expect(r.out).toContain(key.keyId);
  });

  it("rejects a trusted-key file with an entry it cannot read", async () => {
    const dir = await temp();
    const bad = join(dir, "bad.json");
    await writeFile(bad, JSON.stringify(["not-a-key"]));
    await expect(loadTrustedKeyIds(bad)).rejects.toThrow("entry 0");
    const r = await afr("verify", join(dir, "x.afr"), "--trusted-keys", bad);
    expect(r.code).toBe(EXIT.usage);
  });
});

describe("afr inspect", () => {
  it("summarises a bundle", async () => {
    const { file, key } = await exported();
    const r = await afr("inspect", file);
    expect(r.code).toBe(EXIT.ok);
    expect(r.out).toContain("Events:    3");
    expect(r.out).toContain("model_call 1, tool_call 1, approval 1");
    expect(r.out).toContain("completed, signed");
    expect(r.out).toContain(`Key:       ${key.keyId}`);
    expect(r.out).toContain("unanswered: tests");
    expect(r.out).toContain("Verified:  yes");
  });

  it("summarises and verifies a sealed run log in its folder", async () => {
    const { directory, runId } = await sealedRun();
    const r = await afr("inspect", join(directory, `${runId}.jsonl`), "--json");
    expect(r.code).toBe(EXIT.ok);
    expect(JSON.parse(r.out)).toMatchObject({
      runId,
      eventCount: EVENTS,
      verified: true,
      problem: null,
    });
  });

  it("says an unsealed run cannot be checked yet", async () => {
    const { directory, runId } = await sealedRun(false);
    const r = await afr("inspect", join(directory, `${runId}.jsonl`));
    expect(r.code).toBe(EXIT.ok);
    expect(r.out).toContain("Verified:  not checked. Not sealed yet");
  });

  it("says when the signer's public key is not in the folder", async () => {
    const { directory, runId, key } = await sealedRun();
    await rm(join(directory, "keys", `${key.keyId}.pub.json`));
    const r = await afr("inspect", join(directory, `${runId}.jsonl`));
    expect(r.code).toBe(EXIT.ok);
    expect(r.out).toContain("signature was not checked");
  });

  it("fails a run log that was edited, cut short or extended", async () => {
    const edited = await sealedRun();
    const path = join(edited.directory, `${edited.runId}.jsonl`);
    const lines = (await readFile(path, "utf8")).split("\n");
    lines[1] = (lines[1] ?? "").replace('"m"', '"n"');
    await writeFile(path, lines.join("\n"));
    const r = await afr("inspect", path);
    expect(r.code).toBe(EXIT.failed);
    expect(r.out).toContain("The run log is broken");

    const partial = await sealedRun();
    const partialPath = join(partial.directory, `${partial.runId}.jsonl`);
    await appendFile(partialPath, '{"half":');
    const p = await afr("inspect", partialPath);
    expect(p.code).toBe(EXIT.failed);
    expect(p.out).toContain("incomplete line");

    const short = await sealedRun();
    const shortPath = join(short.directory, `${short.runId}.jsonl`);
    const kept = (await readFile(shortPath, "utf8"))
      .split("\n")
      .slice(0, DROP_LAST_EVENT);
    await writeFile(shortPath, kept.join("\n") + "\n");
    const s = await afr("inspect", shortPath, "--json");
    expect(s.code).toBe(EXIT.failed);
    expect(JSON.parse(s.out)).toMatchObject({
      verified: false,
      problem: "Events are missing from the end of the run.",
    });
  });

  it("fails an unreadable bundle and reports a missing file as an error", async () => {
    const dir = await temp();
    const junk = join(dir, "junk.afr");
    await writeFile(junk, "not json");
    const r = await afr("inspect", junk, "--json");
    expect(r.code).toBe(EXIT.failed);
    expect(JSON.parse(r.out)).toMatchObject({ verified: false });
    expect((await afr("inspect", junk)).out).toContain("Verified:  NO.");
    expect((await afr("inspect", join(dir, "missing.jsonl"))).code).toBe(
      EXIT.error,
    );
  });
});

describe("afr export", () => {
  it("writes a bundle that verifies, and never overwrites", async () => {
    const run = await sealedRun();
    const out = join(run.directory, "a.afr");
    const r = await afr(
      "export",
      run.runId,
      "--dir",
      run.directory,
      "--out",
      out,
      "--json",
    );
    expect(r.code).toBe(EXIT.ok);
    expect(JSON.parse(r.out)).toMatchObject({
      file: out,
      runId: run.runId,
      eventCount: EVENTS,
      keyId: run.key.keyId,
    });
    expect((await afr("verify", out)).code).toBe(EXIT.ok);
    const again = await afr(
      "export",
      run.runId,
      "--dir",
      run.directory,
      "--out",
      out,
    );
    expect(again.code).toBe(EXIT.error);
  });

  it("refuses a run that has no receipt or a bad ID", async () => {
    const run = await sealedRun(false);
    const r = await afr("export", run.runId, "--dir", run.directory);
    expect(r.code).toBe(EXIT.error);
    expect(r.err).toContain("Error:");
    expect((await afr("export", "../../etc/passwd")).code).toBe(EXIT.usage);
  });

  it("refuses a malformed receipt or public key", async () => {
    const run = await sealedRun();
    const pub = join(run.directory, "keys", `${run.key.keyId}.pub.json`);
    await writeFile(pub, "{}");
    expect(
      (await afr("export", run.runId, "--dir", run.directory, "--json")).out,
    ).toContain("public key file is malformed");
    await writeFile(join(run.directory, `${run.runId}.receipt.json`), "{}");
    expect(
      (await afr("export", run.runId, "--dir", run.directory)).err,
    ).toContain("receipt is malformed");
  });
});

describe("afr keys", () => {
  it("creates, lists, shows and rotates keys", async () => {
    const dir = await temp();
    expect((await afr("keys", "--dir", dir)).out).toContain("No keys yet");
    expect((await afr("keys", "show", "--dir", dir)).code).toBe(EXIT.error);

    const created = await afr("keys", "create", "--dir", dir, "--json");
    const { keyId } = JSON.parse(created.out) as { keyId: string };
    expect(JSON.parse(created.out)).toMatchObject({ created: true });
    expect((await afr("keys", "create", "--dir", dir)).out).toContain(
      "already exists",
    );
    expect((await afr("keys", "create", "--dir", dir, "--json")).out).toContain(
      '"created":false',
    );

    const shown = JSON.parse(
      (await afr("keys", "show", "--dir", dir)).out,
    ) as Record<string, unknown>;
    expect(shown).toMatchObject({ kty: "OKP", crv: "Ed25519" });
    expect((await afr("keys", "show", keyId, "--dir", dir)).code).toBe(EXIT.ok);

    const rotated = await afr("keys", "rotate", "--dir", dir);
    expect(rotated.out).toContain(`Rotated: ${keyId} ->`);
    const rotatedJson = JSON.parse(
      (await afr("keys", "rotate", "--dir", dir, "--json")).out,
    ) as Record<string, unknown>;
    expect(rotatedJson).toHaveProperty("endorsementHex");

    const listed = await afr("keys", "list", "--dir", dir, "--json");
    const keys = JSON.parse(listed.out) as { keyId: string; active: boolean }[];
    expect(keys).toHaveLength(KEYS_AFTER_TWO_ROTATIONS);
    expect(keys.filter((k) => k.active)).toHaveLength(1);
    expect((await afr("keys", "list", "--dir", dir)).out).toContain("(active)");
  });

  it("rejects unknown actions and extra arguments", async () => {
    const dir = await temp();
    expect((await afr("keys", "delete", "--dir", dir)).code).toBe(EXIT.usage);
    expect((await afr("keys", "list", "x", "--dir", dir)).code).toBe(
      EXIT.usage,
    );
    expect((await afr("keys", "show", "a", "b", "--dir", dir)).code).toBe(
      EXIT.usage,
    );
  });
});

describe("usage", () => {
  it("prints help, and rejects unknown commands, options and missing values", async () => {
    expect((await afr()).code).toBe(EXIT.usage);
    expect((await afr("--help")).code).toBe(EXIT.ok);
    expect((await afr("help")).out).toContain("Exit codes");
    expect((await afr("-h")).code).toBe(EXIT.ok);
    expect((await afr("fly")).code).toBe(EXIT.usage);
    expect((await afr("verify", "--nope")).code).toBe(EXIT.usage);
    expect((await afr("verify", "--trusted-keys")).err).toContain(
      "needs a value",
    );
    expect((await afr("verify")).code).toBe(EXIT.usage);
    expect((await afr("verify", "a.afr", "b.afr")).code).toBe(EXIT.usage);
  });
});
