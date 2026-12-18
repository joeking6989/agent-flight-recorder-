import { hash } from "@noct-tech/afr-schema";
export type Capture = "full" | "hashed" | "metadata";
const secret =
  /password|passwd|secret|token|authorization|cookie|api[-_ ]?key|private[-_ ]?key/i;
const inline =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----|\b(?:Bearer|Basic)\s+[^\s,;]+|(?:api[-_ ]?key|password|passwd|secret|token)\s*["']?\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)|(?:sk-|gh[pousr]_|github_pat_|AIza|AKIA|xox[baprs]-)[\w-]{10,}|eyJ[\w-]+\.eyJ[\w-]+\.[\w-]+/gi;
export function scrub(text: string, extra: readonly RegExp[]) {
  return extra.reduce(
    (s, re) =>
      s.replace(
        new RegExp(
          re.source,
          re.flags.includes("g") ? re.flags : re.flags + "g",
        ),
        "[REDACTED]",
      ),
    text.replace(inline, "[REDACTED]"),
  );
}
function clean(value: unknown, extra: readonly RegExp[]): unknown {
  if (typeof value === "string") return scrub(value, extra);
  if (Array.isArray(value)) return value.map((v) => clean(v, extra));
  if (value === null || typeof value !== "object") return value;
  return redact(value as Record<string, unknown>, extra);
}
function redact(obj: Record<string, unknown>, extra: readonly RegExp[]) {
  return Object.fromEntries(
    Object.entries(obj).map(([k, v]) => [
      scrub(k, extra),
      secret.test(k) ? "[REDACTED]" : clean(v, extra),
    ]),
  );
}
export function capture(
  data: Record<string, unknown>,
  mode: string,
  extra: readonly RegExp[],
): Record<string, unknown> {
  if (mode === "metadata") return {};
  if (mode === "hashed") return { sha256: hash(data) };
  if (mode !== "full") throw new TypeError("Invalid capture mode");
  return redact(data, extra);
}
