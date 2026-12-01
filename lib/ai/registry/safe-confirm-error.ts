/**
 * lib/ai/registry/safe-confirm-error.ts
 *
 * Relocated out of lib/actions/organizer-ai.ts (a "use server" file, which may only
 * export async functions — a class export would break the Server Actions build) so both
 * confirmActionProposalAction and registry action executors (e.g.
 * save-knowledge-note-executor.ts) can throw the exact same error type and have
 * `err instanceof SafeConfirmError` hold across that module boundary.
 *
 * Marks an error's message as pre-written, fixed, caller-safe text (never
 * interpolated raw DB/driver error text). Only these may be returned verbatim
 * by confirmActionProposalAction; every other thrown error collapses to a
 * generic fallback message before it reaches the caller.
 */
export class SafeConfirmError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "SafeConfirmError";
    this.code = code;
  }
}
