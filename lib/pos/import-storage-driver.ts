import { canUsePrivateR2Media } from "../media/driver-policy.ts";

export const POS_IMPORT_BUCKET = "pos-import";
export const POS_IMPORT_CONTENT_TYPE = "text/csv";

export function shouldUseR2Driver(): boolean {
  // Appendix B.4.1 / migration 289: production uses R2_PRIVATE_BUCKET; staging/preview/local
  // use the private Supabase bucket "pos-import". Driver chosen by canUsePrivateR2Media.
  return canUsePrivateR2Media({
    nodeEnv: process.env.NODE_ENV,
    vercelEnv: process.env.VERCEL_ENV,
  });
}

export function requirePrivateBucket(): string {
  const bucket = process.env.R2_PRIVATE_BUCKET;
  if (!bucket || bucket === process.env.R2_BUCKET || bucket === process.env.R2_TMP_BUCKET) {
    throw new Error("Private R2 storage must use a separate bucket.");
  }
  return bucket;
}
