export function isLiveRetention(request: { nextUrl: URL }, liveOverride?: boolean): boolean {
  if (typeof liveOverride === "boolean") return liveOverride;
  const liveParam = request.nextUrl.searchParams.get("live") === "1";
  const envEnabled = process.env.ENABLE_POS_IMPORT_RETENTION_DELETE === "1";
  return liveParam && envEnabled;
}
