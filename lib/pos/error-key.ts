import { POS_ERROR_HINTS, POS_EXTRA_ERROR_KEYS } from "./errors.ts";

const POS_ERROR_KEY_SET = new Set<string>([...POS_ERROR_HINTS, ...POS_EXTRA_ERROR_KEYS]);

export function toPosErrorMessageKey(key: unknown): string {
  return typeof key === "string" && POS_ERROR_KEY_SET.has(key) ? key : "generic_error";
}

