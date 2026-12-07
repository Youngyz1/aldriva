function configuredMediaHostname(mediaBaseUrl) {
  const value = mediaBaseUrl ?? (typeof process !== "undefined" ? process.env.NEXT_PUBLIC_MEDIA_BASE_URL : undefined);
  if (typeof value !== "string" || !value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.hostname.toLowerCase() : null;
  } catch {
    return null;
  }
}

const NON_IMAGE_FILE_EXTENSION = /\.(mp4|m4v|mov|webm|mkv|avi|ogv|mp3|wav|m4a|flac)$/i;

export function isAllowedImageHostname(hostname, mediaBaseUrl) {
  if (typeof hostname !== "string") return false;
  const normalized = hostname.toLowerCase();
  const mediaHost = configuredMediaHostname(mediaBaseUrl);
  return (mediaHost !== null && normalized === mediaHost) ||
    normalized === "supabase.co" ||
    normalized === "supabase.in" ||
    normalized.endsWith(".supabase.co") ||
    normalized.endsWith(".supabase.in");
}
export function safeAbsoluteImageSrc(value, mediaBaseUrl) {
  if (typeof value !== "string" || !value || value !== value.trim() || /\s/.test(value)) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || !url.hostname || url.username || url.password) return null;
    if (!isAllowedImageHostname(url.hostname, mediaBaseUrl) || NON_IMAGE_FILE_EXTENSION.test(url.pathname)) return null;
    return url.toString();
  } catch {
    return null;
  }
}
