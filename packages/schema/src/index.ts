import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { Ajv } from "ajv";
import serialize from "canonicalize";
import type {
  Actor,
  RunHeader,
  Receipt,
  FlightEvent,
  PublicKey,
  Bundle,
} from "./types.js";
export type * from "./types.js";

const read = createRequire(import.meta.url);
const ajv = new Ajv({ strict: true, ownProperties: true });
function validator<T>(name: string) {
  const schema: object = read("../schemas/" + name + ".json") as object;
  ajv.addSchema(schema, name + ".json");
  return ajv.compile<T>(schema);
}
export const isActor = validator<Actor>("Actor");
export const isHeader = validator<RunHeader>("RunHeader");
export const isEvent = validator<FlightEvent>("FlightEvent");
export const isReceipt = validator<Receipt>("Receipt");
export const isPublicKey = validator<PublicKey>("PublicKey");
export const isBundle = validator<Bundle>("Bundle");

/** Reject values that JSON would silently omit or coerce. */
function check(value: unknown): void {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    typeof value === "number"
  )
    return;
  if (Array.isArray(value)) {
    for (const item of value) check(item);
    return;
  }
  if (
    typeof value !== "object" ||
    Object.getPrototypeOf(value) !== Object.prototype
  )
    throw new TypeError("Expected JSON data");
  for (const item of Object.values(value)) check(item);
}
export function canonicalJSON(value: unknown): string {
  check(value);
  return serialize(value) as string;
}
export function hash(value: unknown): string {
  return createHash("sha256").update(canonicalJSON(value)).digest("hex");
}
