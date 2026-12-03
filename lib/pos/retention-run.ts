import "server-only";

import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { deleteImportFile } from "@/lib/pos/import-storage";
import { isLiveRetention } from "@/lib/pos/retention";

export { isLiveRetention };

export type RetentionResult = {
  ok: boolean;
  dryRun: boolean;
  scanned: number;
  deleted: number;
  skipped: number;
  failed: number;
  details: Array<{ batchId: string; action: string; reason?: string }>;
};

export async function runPosImportRetention(options?: { request?: { nextUrl: URL }; live?: boolean }): Promise<RetentionResult> {
  const dryRun = options?.request ? !isLiveRetention(options.request, options.live) : !options?.live;
  const admin = createSupabaseAdmin();
  const nowIso = new Date().toISOString();

  // Appendix 317-320 / migration 289: expired batches are expires_at <= now().
  // 290 sets expires_at = now() + interval '30 days' on commit; 289 defaults to 30 days on create.
  // Skip committing batches; cleanup RPC also refuses committing.
  const { data: batches, error } = await admin
    .from("pos_import_batches")
    .select("id, storage_path, status, expires_at")
    .lte("expires_at", nowIso)
    .neq("status", "committing")
    .limit(200);

  if (error) {
    return { ok: false, dryRun, scanned: 0, deleted: 0, skipped: 0, failed: 1, details: [{ batchId: "", action: "list_failed", reason: "query_failed" }] };
  }

  const result: RetentionResult = {
    ok: true,
    dryRun,
    scanned: batches?.length ?? 0,
    deleted: 0,
    skipped: 0,
    failed: 0,
    details: [],
  };

  for (const batch of batches ?? []) {
    const batchId = String(batch.id);
    const storagePath = typeof batch.storage_path === "string" ? batch.storage_path : null;
    if (dryRun) {
      result.skipped += 1;
      result.details.push({ batchId, action: "dry_run", reason: "dry_run" });
      continue;
    }
    try {
      if (storagePath) {
        try {
          await deleteImportFile(storagePath);
        } catch {
          result.failed += 1;
          result.details.push({ batchId, action: "delete_failed", reason: "object_delete_failed" });
          continue;
        }
      }
      const { data: cleanup, error: cleanupErr } = await admin.rpc("pos_import_cleanup_expired_batch", {
        p_batch_id: batchId,
      });
      if (cleanupErr) {
        result.failed += 1;
        result.details.push({ batchId, action: "cleanup_failed", reason: "rpc_error" });
        continue;
      }
      const deleted = Boolean((cleanup as { deleted?: boolean } | null)?.deleted);
      const reason = String((cleanup as { reason?: string } | null)?.reason ?? "");
      if (deleted) {
        result.deleted += 1;
        result.details.push({ batchId, action: "deleted", reason });
      } else {
        result.skipped += 1;
        result.details.push({ batchId, action: "skipped", reason });
      }
    } catch {
      result.failed += 1;
      result.details.push({ batchId, action: "failed", reason: "exception" });
    }
  }

  result.ok = result.failed === 0;
  return result;
}
