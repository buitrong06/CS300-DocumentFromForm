/**
 * Casing-tolerant access to a string field on an API view model.
 *
 * The `MOCK_DATA` twins and the real endpoints share a contract, but the demo
 * payloads are written by hand; this keeps the workspace views from crashing or
 * rendering "undefined" if a field name drifts.
 */
export function field(value: unknown, key: string): unknown {
  return isRecord(value) ? value[key] : undefined;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Non-empty string at `key`, otherwise `fallback`. */
export function fieldText(value: unknown, key: string, fallback = ""): string {
  const raw = field(value, key);
  return typeof raw === "string" && raw.trim() !== "" ? raw : fallback;
}

/** Finite number at `key`, otherwise `fallback`. */
export function fieldNumber(value: unknown, key: string, fallback: number): number {
  const raw = field(value, key);
  return typeof raw === "number" && Number.isFinite(raw) ? raw : fallback;
}

/** Strict `true` at `key`; anything else is false. */
export function fieldFlag(value: unknown, key: string): boolean {
  return field(value, key) === true;
}
