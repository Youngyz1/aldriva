import "server-only";

import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { deleteObject, getObject, putObject } from "@/lib/storage/r2";
import {
  POS_IMPORT_BUCKET,
  POS_IMPORT_CONTENT_TYPE,
  requirePrivateBucket,
  shouldUseR2Driver,
} from "@/lib/pos/import-storage-driver";

export { POS_IMPORT_BUCKET, POS_IMPORT_CONTENT_TYPE, requirePrivateBucket, shouldUseR2Driver } from "@/lib/pos/import-storage-driver";

export async function putImportFile(key: string, bytes: Buffer): Promise<void> {
  if (shouldUseR2Driver()) {
    await putObject(requirePrivateBucket(), key, bytes, POS_IMPORT_CONTENT_TYPE, "private, max-age=0");
    return;
  }
  const admin = createSupabaseAdmin();
  const { error } = await admin.storage.from(POS_IMPORT_BUCKET).upload(key, bytes, {
    contentType: POS_IMPORT_CONTENT_TYPE,
    upsert: true,
  });
  if (error) throw new Error(`POS import upload failed: ${error.message}`);
}

export async function getImportFile(key: string): Promise<Buffer> {
  if (shouldUseR2Driver()) {
    const obj = await getObject(requirePrivateBucket(), key, 2 * 1024 * 1024);
    return obj.body;
  }
  const admin = createSupabaseAdmin();
  const { data, error } = await admin.storage.from(POS_IMPORT_BUCKET).download(key);
  if (error || !data) throw new Error(`POS import download failed: ${error?.message ?? "missing object"}`);
  return Buffer.from(await data.arrayBuffer());
}

export async function deleteImportFile(key: string): Promise<void> {
  if (shouldUseR2Driver()) {
    await deleteObject(requirePrivateBucket(), key);
    return;
  }
  const admin = createSupabaseAdmin();
  const { error } = await admin.storage.from(POS_IMPORT_BUCKET).remove([key]);
  if (error) throw new Error(`POS import delete failed: ${error.message}`);
}

export const __posImportStorageTest = {
  shouldUseR2Driver,
  requirePrivateBucket,
  POS_IMPORT_BUCKET,
  POS_IMPORT_CONTENT_TYPE,
};
