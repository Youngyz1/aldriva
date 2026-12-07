import "server-only";

import { randomUUID } from "node:crypto";
import { BRAND } from "@/config/branding";
import { getHomepageHeroSettings, HOMEPAGE_HERO_SETTING_KEYS } from "@/lib/homepage-hero";
import {
  extractPageMetadata,
  fetchCanonicalVideoPreview,
  fetchSafeResource,
  getCanonicalVideoEmbed,
  HERO_LINK_BLOCKED_MESSAGE,
  homepageHeroCrawlerHeaders,
  isAldrivaLoginPath,
  isLoginOrBotChallengePage,
  isOriginInAllowlist,
  normalizeHomepageHeroLink,
  stripAldrivaTitleSuffix,
  type CanonicalVideoPreview,
  type NormalizedHomepageHeroLink,
} from "@/lib/homepage-hero-link-safety.mjs";
import { validateHomepageHeroManualPayload } from "@/lib/homepage-hero-manual-rules.mjs";
import { isHomepageHeroRequestImageKey } from "@/lib/homepage-hero-request-rules.mjs";
import { canUseR2Uploads } from "@/lib/media/driver-policy";
import { processPublicImage } from "@/lib/media/process-public-image";
import {
  MAX_PUBLIC_MEDIA_BYTES,
  MEDIA_PURPOSE_POLICIES,
  PUBLIC_MEDIA_TYPES,
} from "@/lib/media/constants";
import { reservePublicMediaQuota } from "@/lib/media/upload-limits";
import { getFinalMediaKey } from "@/lib/media/public-media";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { getSiteUrl } from "@/lib/site-url";
import { deleteObject, getPublicUrl, putObject } from "@/lib/storage/r2";
import { uploadPublicFile } from "@/lib/uploads";
import { validateVideoMagicBytes, videoMimeToExtension } from "@/lib/video-validation";

const PAGE_MAX_BYTES = 1024 * 1024;
const VIDEO_PROBE_BYTES = 64 * 1024;
const VIDEO_COPY_MAX_BYTES = 5 * 1024 * 1024;
const VIDEO_MAX_BYTES = 50 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 8000;
const PUBLIC_PAGE_CHECK_TIMEOUT_MS = 1200;
const SITE_URL = getSiteUrl();
const ALDRIVA_URL_ALIASES: string[] = (() => {
  if (typeof BRAND.website !== "string") return [];
  try {
    const brandUrl = new URL(BRAND.website);
    const canonicalHost = brandUrl.hostname.replace(/^www\./i, "");
    return [...new Set([
      brandUrl.origin,
      `${brandUrl.protocol}//${canonicalHost}`,
      `${brandUrl.protocol}//www.${canonicalHost}`,
    ])];
  } catch {
    return [];
  }
})();
const MANAGED_HERO_VIDEO_ORIGINS = [
  SITE_URL,
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.MEDIA_BASE_URL,
  process.env.NEXT_PUBLIC_MEDIA_BASE_URL,
].filter((value): value is string => Boolean(value));

export function isManagedHomepageHeroVideoUrl(value: string | null | undefined) {
  return value ? isOriginInAllowlist(value, SITE_URL, MANAGED_HERO_VIDEO_ORIGINS) : false;
}

export class HomepageHeroLinkError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "HomepageHeroLinkError";
    this.status = status;
  }
}

type ProcessedHeroImage = Awaited<ReturnType<typeof processPublicImage>>;

type PageSnapshot = {
  link: NormalizedHomepageHeroLink;
  pageUrl: URL;
  titleEn: string;
  titleFr: string;
  image: ProcessedHeroImage;
  videoSource: string;
};

type PersistedAsset = {
  url: string;
  cleanup: () => Promise<void>;
};

type StoredCmsAsset = PersistedAsset & { storageKey: string };

function isDevelopmentConfiguredOrigin(link: NormalizedHomepageHeroLink) {
  return process.env.NODE_ENV === "development" && link.kind === "aldriva";
}

function fetchOptions(
  link: NormalizedHomepageHeroLink,
  target: URL,
  maxBytes: number,
  headers: Record<string, string> = {},
  restrictInternal = false,
) {
  const internalOrigin = link.kind === "aldriva" && target.origin === link.siteOrigin;
  return {
    maxBytes,
    timeoutMs: FETCH_TIMEOUT_MS,
    headers: { ...homepageHeroCrawlerHeaders(SITE_URL), ...headers },
    siteOrigin: link.siteOrigin,
    allowConfiguredHttp: isDevelopmentConfiguredOrigin(link),
    allowConfiguredOrigin: internalOrigin,
    restrictOrigin: restrictInternal ? link.siteOrigin : null,
  };
}

function titleFromUrl(url: URL) {
  const part = url.pathname.split("/").filter(Boolean).at(-1) || url.hostname;
  try {
    return decodeURIComponent(part).replace(/\.[a-z0-9]{1,8}$/i, "").replace(/[-_]+/g, " ").trim() || url.hostname;
  } catch {
    return part.replace(/[-_]+/g, " ").trim() || url.hostname;
  }
}

function isRootAldrivaPath(path: string) {
  return (path.split(/[?#]/, 1)[0] || "/") === "/";
}

function isAldrivaPageUrl(url: URL) {
  try {
    const canonicalHost = new URL(BRAND.website).hostname.replace(/^www\./i, "");
    const host = url.hostname.replace(/^www\./i, "");
    return host === canonicalHost || host.endsWith(`.${canonicalHost}`);
  } catch {
    return false;
  }
}

function normalizeTitle(value: string, fallback: string) {
  const title = value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim() || fallback;
  return title.slice(0, 180).trim() || fallback.slice(0, 180);
}

function normalizePageTitle(value: string, fallback: string) {
  const normalized = normalizeTitle(value, fallback);
  return stripAldrivaTitleSuffix(normalized);
}

function isHtml(contentType: string) {
  return contentType.includes("text/html") || contentType.includes("application/xhtml+xml");
}

function isNoIndex(headers: Record<string, string>, metaNoIndex: boolean) {
  const robots = headers["x-robots-tag"] ?? "";
  return metaNoIndex || /(?:^|[,\s])noindex(?:$|[,\s])/i.test(robots);
}

function requireSuccessfulPage(status: number) {
  if (status < 200 || status >= 300) {
    if ([401, 403, 429].includes(status)) {
      throw new HomepageHeroLinkError(HERO_LINK_BLOCKED_MESSAGE, 400);
    }
    throw new HomepageHeroLinkError("The page could not be read publicly (HTTP " + status + ").", 400);
  }
}

async function rootPageSettings() {
  const admin = createSupabaseAdmin();
  const { data } = await admin
    .from("platform_settings")
    .select("key, value")
    .in("key", HOMEPAGE_HERO_SETTING_KEYS);
  return getHomepageHeroSettings(data ?? null);
}

async function fetchPage(
  link: NormalizedHomepageHeroLink,
  pageUrl: URL,
): Promise<{ url: URL; contentType: string; body: Uint8Array; metadata: ReturnType<typeof extractPageMetadata>; headers: Record<string, string> }> {
  if (link.kind === "aldriva" && isRootAldrivaPath(link.storedLink)) {
    const settings = await rootPageSettings();
    return {
      url: pageUrl,
      contentType: "text/html",
      body: new Uint8Array(),
      headers: {},
      metadata: {
        title: settings.seoTitle,
        titleFr: "",
        image: settings.seoOgImageUrl,
        video: "",
        frenchHref: "",
        englishHref: "",
        locale: "en",
        noIndex: false,
      },
    };
  }

  const response = await fetchSafeResource(pageUrl, fetchOptions(
    link,
    pageUrl,
    PAGE_MAX_BYTES,
    { Accept: "text/html,application/xhtml+xml,image/*;q=0.8,*/*;q=0.2" },
    link.kind === "aldriva",
  ));
  requireSuccessfulPage(response.status);
  const contentType = (response.headers["content-type"] ?? "").toLowerCase();
  const html = isHtml(contentType) ? new TextDecoder().decode(response.body) : "";
  const metadata = isHtml(contentType)
    ? extractPageMetadata(html)
    : {
      title: "",
      titleFr: "",
      image: "",
      video: "",
      frenchHref: "",
      englishHref: "",
      locale: "",
      noIndex: false,
    };
  if (isHtml(contentType) && isLoginOrBotChallengePage(html, metadata.title)) {
    throw new HomepageHeroLinkError(HERO_LINK_BLOCKED_MESSAGE, 400);
  }
  return {
    url: response.finalUrl,
    contentType,
    body: response.body,
    metadata,
    headers: response.headers,
  };
}

async function alternateTitle(
  link: NormalizedHomepageHeroLink,
  pageUrl: URL,
  href: string,
) {
  if (!href) return "";
  try {
    const target = new URL(href, pageUrl);
    const response = await fetchSafeResource(target, fetchOptions(
      link,
      target,
      PAGE_MAX_BYTES,
      { Accept: "text/html,application/xhtml+xml" },
      link.kind === "aldriva" && target.origin === link.siteOrigin,
    ));
    if (response.status < 200 || response.status >= 300 ||
        !isHtml((response.headers["content-type"] ?? "").toLowerCase())) return "";
    const metadata = extractPageMetadata(new TextDecoder().decode(response.body));
    return metadata.title || "";
  } catch {
    return "";
  }
}

async function processHeroImage(body: Uint8Array): Promise<ProcessedHeroImage> {
  if (!body.byteLength || body.byteLength > MAX_PUBLIC_MEDIA_BYTES) {
    throw new HomepageHeroLinkError("The share image is empty or exceeds the 10 MB limit.");
  }
  let processed: ProcessedHeroImage;
  try {
    processed = await processPublicImage(Buffer.from(body));
  } catch {
    throw new HomepageHeroLinkError("The share image is not a supported, valid image file.");
  }
  if (!(PUBLIC_MEDIA_TYPES as readonly string[]).includes(processed.inputType)) {
    throw new HomepageHeroLinkError("The share image format is not supported.");
  }
  if (processed.body.byteLength > MAX_PUBLIC_MEDIA_BYTES) {
    throw new HomepageHeroLinkError("The processed share image exceeds the 10 MB CMS upload limit.");
  }
  return processed;
}

async function loadSnapshot(input: string): Promise<PageSnapshot> {
  let link: NormalizedHomepageHeroLink;
  try {
    link = normalizeHomepageHeroLink(input, SITE_URL, ALDRIVA_URL_ALIASES);
  } catch (error) {
    throw new HomepageHeroLinkError(error instanceof Error ? error.message : "Enter a valid HTTPS link.", 400);
  }

  if (link.kind === "external" && getCanonicalVideoEmbed(link.fetchUrl)) {
    let videoPreview: CanonicalVideoPreview | null;
    try {
      videoPreview = await fetchCanonicalVideoPreview(link.fetchUrl, {
        siteAddress: SITE_URL,
        maxBytes: PAGE_MAX_BYTES,
        thumbnailMaxBytes: MAX_PUBLIC_MEDIA_BYTES,
        timeoutMs: FETCH_TIMEOUT_MS,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (message === HERO_LINK_BLOCKED_MESSAGE) throw new HomepageHeroLinkError(message, 400);
      if (/size limit/i.test(message)) {
        throw new HomepageHeroLinkError("The share image is empty or exceeds the 10 MB limit.");
      }
      throw new HomepageHeroLinkError("This video preview could not be read safely. Check that it is public and try again.");
    }
    if (!videoPreview) {
      throw new HomepageHeroLinkError("This video preview could not be read safely. Check that it is public and try again.");
    }
    const image = await processHeroImage(videoPreview.thumbnailBytes);
    const title = normalizePageTitle(videoPreview.title, titleFromUrl(new URL(videoPreview.canonicalUrl)));
    return {
      link,
      pageUrl: new URL(videoPreview.canonicalUrl),
      titleEn: title,
      titleFr: title,
      image,
      videoSource: "",
    };
  }

  const page = await fetchPage(link, link.fetchUrl);
  if (link.kind === "aldriva" && isAldrivaLoginPath(page.url.pathname)) {
    throw new HomepageHeroLinkError("This Aldriva page redirects to a sign-in page and cannot be saved.", 400);
  }
  if (link.kind === "aldriva" && isNoIndex(page.headers, page.metadata.noIndex)) {
    throw new HomepageHeroLinkError("This Aldriva page is not public and cannot be saved.", 400);
  }

  let imageBytes: Uint8Array;
  let fallbackTitle: string;
  let pageTitle: string;
  if (page.contentType.startsWith("image/")) {
    imageBytes = page.body;
    fallbackTitle = titleFromUrl(page.url);
    pageTitle = fallbackTitle;
  } else {
    if (!isHtml(page.contentType)) {
      throw new HomepageHeroLinkError("This link does not provide a readable page or share image.", 400);
    }
    if (!page.metadata.image) {
      throw new HomepageHeroLinkError("No share picture was found. This link needs og:image or twitter:image.", 400);
    }
    pageTitle = page.metadata.title;
    fallbackTitle = titleFromUrl(page.url);
    const imageUrl = new URL(page.metadata.image, page.url);
    const imageResponse = await fetchSafeResource(imageUrl, fetchOptions(
      link,
      imageUrl,
      MAX_PUBLIC_MEDIA_BYTES,
      { Accept: "image/avif,image/webp,image/png,image/jpeg,*/*;q=0.2" },
    ));
    requireSuccessfulPage(imageResponse.status);
    imageBytes = imageResponse.body;
  }

  const image = await processHeroImage(imageBytes);
  const primaryTitle = normalizePageTitle(pageTitle, fallbackTitle);
  let titleEn = primaryTitle;
  let titleFr = page.metadata.titleFr;
  if (page.metadata.locale.startsWith("fr")) {
    titleFr = titleFr || primaryTitle;
    const english = await alternateTitle(link, page.url, page.metadata.englishHref);
    if (english) titleEn = normalizePageTitle(english, primaryTitle);
  } else if (!titleFr && page.metadata.frenchHref) {
    const french = await alternateTitle(link, page.url, page.metadata.frenchHref);
    titleFr = french || "";
  }
  titleFr = normalizePageTitle(titleFr, titleEn);

  return {
    link,
    pageUrl: page.url,
    titleEn,
    titleFr,
    image,
    videoSource: page.metadata.video,
  };
}

async function safeVideoUrl(snapshot: PageSnapshot): Promise<PersistedAsset | null> {
  if (!snapshot.videoSource) return null;
  let source: URL;
  try {
    source = new URL(snapshot.videoSource, snapshot.pageUrl);
  } catch {
    return null;
  }
  const probe = await fetchSafeResource(source, fetchOptions(
    snapshot.link,
    source,
    VIDEO_PROBE_BYTES,
    { Accept: "video/mp4,video/webm", Range: "bytes=0-" + (VIDEO_PROBE_BYTES - 1) },
  ));
  if (![200, 206].includes(probe.status)) return null;
  const rangeTotal = probe.headers["content-range"]?.match(/\/(\d+)$/)?.[1];
  const contentLength = Number(probe.headers["content-length"] || "0");
  const totalBytes = rangeTotal ? Number(rangeTotal) : contentLength || probe.body.byteLength;
  if (!Number.isFinite(totalBytes) || totalBytes < 1 || totalBytes > VIDEO_MAX_BYTES) return null;
  const validation = validateVideoMagicBytes(probe.body, totalBytes, VIDEO_MAX_BYTES);
  if (!validation.valid || !["video/mp4", "video/webm"].includes(validation.mimeType ?? "")) return null;

  const managedVideo = isManagedHomepageHeroVideoUrl(probe.finalUrl.href);
  if (!managedVideo && totalBytes <= VIDEO_COPY_MAX_BYTES) {
    try {
      const full = probe.status === 200 && probe.body.byteLength === totalBytes
        ? probe
        : await fetchSafeResource(probe.finalUrl, fetchOptions(
          snapshot.link,
          probe.finalUrl,
          VIDEO_COPY_MAX_BYTES,
          { Accept: "video/mp4,video/webm" },
        ));
      if (full.status < 200 || full.status >= 300 || full.body.byteLength > VIDEO_COPY_MAX_BYTES) {
        return null;
      }
      const fullValidation = validateVideoMagicBytes(full.body, full.body.byteLength, VIDEO_COPY_MAX_BYTES);
      if (!fullValidation.valid || !["video/mp4", "video/webm"].includes(fullValidation.mimeType ?? "")) {
        return null;
      }
      const extension = videoMimeToExtension(fullValidation.mimeType ?? "video/mp4");
      const path = "homepage-hero/" + randomUUID() + "." + extension;
      const admin = createSupabaseAdmin();
      const { error } = await admin.storage.from("videos").upload(path, Buffer.from(full.body), {
        contentType: fullValidation.mimeType,
        upsert: false,
      });
      if (!error) return {
        url: admin.storage.from("videos").getPublicUrl(path).data.publicUrl,
        cleanup: async () => {
          await admin.storage.from("videos").remove([path]);
        },
      };
    } catch {
      return null;
    }
    return null;
  }
  return managedVideo ? { url: probe.finalUrl.toString(), cleanup: async () => {} } : null;
}

export function normalizeHomepageHeroCardLink(value: string) {
  return normalizeHomepageHeroLink(value, SITE_URL, ALDRIVA_URL_ALIASES);
}

export function isAldrivaHomepageHeroLink(value: string) {
  try {
    const link = normalizeHomepageHeroCardLink(value);
    return link.kind === "aldriva" || isAldrivaPageUrl(link.fetchUrl);
  } catch {
    return false;
  }
}

export async function previewHomepageHeroLink(input: string) {
  const snapshot = await loadSnapshot(input);
  return {
    titleEn: snapshot.titleEn,
    titleFr: snapshot.titleFr,
    imageDataUrl: "data:image/webp;base64," + snapshot.image.body.toString("base64"),
  };
}

async function storeCmsImage(
  image: ProcessedHeroImage,
  userId: string,
  slot: number,
  manual = false,
  requestImage = false,
  quotaBytes = image.body.byteLength,
): Promise<StoredCmsAsset> {
  const admin = createSupabaseAdmin();
  const usesR2 = canUseR2Uploads({
    driver: process.env.IMAGE_STORAGE_DRIVER,
    nodeEnv: process.env.NODE_ENV,
    vercelEnv: process.env.VERCEL_ENV,
  });
  if ((usesR2 || manual || requestImage) && !(await reservePublicMediaQuota(userId, quotaBytes))) {
    throw new HomepageHeroLinkError("The public media upload limit has been reached.", 429);
  }
  if (!usesR2) {
    const file = new File([new Uint8Array(image.body)], "homepage-hero.webp", { type: "image/webp" });
    const uploaded = await uploadPublicFile({
      supabase: admin,
      bucket: MEDIA_PURPOSE_POLICIES.cms.supabaseBucket,
      file,
      folder: requestImage
        ? `homepage-hero-requests/${userId}`
        : manual
          ? `homepage-hero/manual/${slot}`
          : "homepage-hero/" + slot,
      kind: "image",
      maxBytes: MAX_PUBLIC_MEDIA_BYTES,
      allowedTypes: PUBLIC_MEDIA_TYPES,
    });
    return {
      url: uploaded.publicUrl,
      storageKey: uploaded.path,
      cleanup: async () => {
        await admin.storage.from("cms-media").remove([uploaded.path]);
      },
    };
  }

  const bucket = process.env.R2_BUCKET;
  if (!bucket) throw new HomepageHeroLinkError("The configured media storage is unavailable.", 503);
  const baseKey = getFinalMediaKey(userId, "cms", null, null, randomUUID());
  const key = requestImage
    ? baseKey.replace(/^(cms\/[^/]+)\//, "$1/homepage-hero-requests/")
    : manual
      ? baseKey.replace(/^(cms\/[^/]+)\//, "$1/manual/")
      : baseKey;
  await putObject(bucket, key, image.body, "image/webp", "public, max-age=31536000, immutable");
  const publicUrl = getPublicUrl(bucket, key);
  const mediaClient = admin as unknown as {
    from: (table: "media") => {
      insert: (row: Record<string, unknown>) => {
        select: (columns: string) => {
          single: () => Promise<{ data: { id: string } | null; error: unknown }>;
        };
      };
      delete: () => { eq: (column: string, value: string) => Promise<{ error: unknown }> };
    };
  };
  let insertResult: { data: { id: string } | null; error: unknown };
  try {
    insertResult = await mediaClient.from("media").insert({
      tenant_id: null,
      owner_user_id: userId,
      uploader_user_id: userId,
      target_id: null,
      object_key: key,
      public_url: publicUrl,
      content_type: "image/webp",
      size_bytes: image.body.byteLength,
      width: image.width,
      height: image.height,
      purpose: MEDIA_PURPOSE_POLICIES.cms.recordPurpose,
    }).select("id").single();
  } catch {
    try { await deleteObject(bucket, key); } catch { /* Best-effort cleanup after the media row failed. */ }
    throw new HomepageHeroLinkError("Could not save the image to CMS media storage.", 500);
  }
  const { data, error } = insertResult;
  if (error || !data) {
    try { await deleteObject(bucket, key); } catch { /* Best-effort cleanup after the media row failed. */ }
    throw new HomepageHeroLinkError("Could not save the image to CMS media storage.", 500);
  }
  return {
    url: publicUrl,
    storageKey: key,
    cleanup: async () => {
      await deleteObject(bucket, key);
      await mediaClient.from("media").delete().eq("id", data.id);
    },
  };
}

function publicStorageKey(value: string, bucket: string, folder: string) {
  try {
    const baseAddress = process.env.NEXT_PUBLIC_SUPABASE_URL;
    if (!baseAddress) return null;
    const base = new URL(baseAddress);
    const target = new URL(value);
    const prefix = `/storage/v1/object/public/${bucket}/`;
    if (target.origin !== base.origin || !target.pathname.startsWith(prefix)) return null;
    const key = decodeURIComponent(target.pathname.slice(prefix.length));
    return key.startsWith(folder) && !key.split("/").includes("..") ? key : null;
  } catch {
    return null;
  }
}

function r2CmsObjectKey(value: string) {
  try {
    const mediaBaseAddress = process.env.MEDIA_BASE_URL;
    if (!mediaBaseAddress) return null;
    const base = new URL(mediaBaseAddress);
    const target = new URL(value);
    const basePath = base.pathname.replace(/\/+$/, "");
    const prefix = `${basePath}/cms/`;
    if (target.origin !== base.origin || !target.pathname.startsWith(prefix)) return null;
    const key = decodeURIComponent(target.pathname.slice(basePath.length + 1));
    return /^cms\/[^/]+\/(?:manual\/|homepage-hero-requests\/)?[a-f0-9-]+\.webp$/i.test(key) ? key : null;
  } catch {
    return null;
  }
}

async function cleanupStoredHeroAsset(admin: ReturnType<typeof createSupabaseAdmin>, value: string) {
  const videoKey = publicStorageKey(value, "videos", "homepage-hero/");
  if (videoKey) {
    await admin.storage.from("videos").remove([videoKey]);
    return;
  }
  const cmsKey = publicStorageKey(value, "cms-media", "homepage-hero/") ??
    publicStorageKey(value, "cms-media", "homepage-hero-requests/");
  if (cmsKey) {
    await admin.storage.from("cms-media").remove([cmsKey]);
    return;
  }

  const r2Key = r2CmsObjectKey(value);
  const bucket = process.env.R2_BUCKET;
  if (r2Key && bucket) {
    await deleteObject(bucket, r2Key);
    const mediaClient = admin as unknown as {
      from: (table: "media") => {
        delete: () => { eq: (column: string, match: string) => Promise<{ error: unknown }> };
      };
    };
    await mediaClient.from("media").delete().eq("public_url", value);
  }
}

export async function cleanupHomepageHeroCardAssets(slot: number, urls: Array<string | null | undefined>) {
  try {
    const admin = createSupabaseAdmin();
    const { data, error } = await admin
      .from("homepage_hero_cards")
      .select("poster_url, video_url")
      .limit(30);
    if (error) return;
    const referenced = new Set((data ?? []).flatMap((row) => [row.poster_url, row.video_url]).filter(Boolean));
    for (const value of new Set(urls.filter((url): url is string => Boolean(url)))) {
      if (referenced.has(value)) continue;
      const r2Key = r2CmsObjectKey(value);
      const requestKey = publicStorageKey(value, "cms-media", "homepage-hero-requests/") ??
        (r2Key?.includes("/homepage-hero-requests/") ? r2Key : null);
      if (requestKey) {
        const { data: requestRefs, error: requestError } = await (admin as any)
          .from("homepage_hero_requests")
          .select("id")
          .eq("request_image_key", requestKey)
          .limit(1);
        if (requestError || requestRefs?.length) continue;
      }
      try { await cleanupStoredHeroAsset(admin, value); } catch { /* Cleanup must never fail a save or clear. */ }
    }
  } catch {
    // Cleanup is deliberately best-effort; slot saves and clears remain successful.
  }
}

export function getHomepageHeroRequestImageUrl(key: string, userId: string): string | null {
  if (!isHomepageHeroRequestImageKey(key, userId)) return null;
  const admin = createSupabaseAdmin();
  if (key.startsWith("cms/")) {
    const bucket = process.env.R2_BUCKET;
    return bucket ? getPublicUrl(bucket, key) : null;
  }
  return admin.storage.from("cms-media").getPublicUrl(key).data.publicUrl;
}

export async function cleanupHomepageHeroRequestImage(key: string, userId: string) {
  try {
    const imageUrl = getHomepageHeroRequestImageUrl(key, userId);
    if (!imageUrl) return;
    const admin = createSupabaseAdmin();
    const [{ data: cardRefs, error: cardError }, { data: requestRefs, error: requestError }] = await Promise.all([
      admin.from("homepage_hero_cards").select("slot").eq("poster_url", imageUrl).limit(1),
      (admin as any).from("homepage_hero_requests").select("id").eq("request_image_key", key).limit(1),
    ]);
    if (cardError || requestError || cardRefs?.length || requestRefs?.length) return;
    await cleanupStoredHeroAsset(admin, imageUrl);
  } catch {
    // Best-effort cleanup must never block request decisions.
  }
}

export async function saveHomepageHeroRequestImage(
  bytes: Uint8Array,
  userId: string,
  expectedType: string,
): Promise<{ imageKey: string; imageUrl: string }> {
  if (!bytes.byteLength || bytes.byteLength > MAX_PUBLIC_MEDIA_BYTES ||
      !(PUBLIC_MEDIA_TYPES as readonly string[]).includes(expectedType)) {
    throw new HomepageHeroLinkError("Choose a JPEG, PNG, WebP or AVIF image no larger than 10 MB.", 400);
  }
  let image: ProcessedHeroImage;
  try {
    image = await processPublicImage(Buffer.from(bytes));
  } catch {
    throw new HomepageHeroLinkError("The uploaded picture is not a supported, valid image file.", 400);
  }
  if (!(PUBLIC_MEDIA_TYPES as readonly string[]).includes(image.inputType) || image.inputType !== expectedType) {
    throw new HomepageHeroLinkError("The uploaded picture type does not match its file contents.", 400);
  }
  if (!image.body.byteLength || image.body.byteLength > MAX_PUBLIC_MEDIA_BYTES) {
    throw new HomepageHeroLinkError("The processed picture exceeds the 10 MB limit.", 413);
  }
  const stored = await storeCmsImage(image, userId, 0, false, true, bytes.byteLength);
  return { imageKey: stored.storageKey, imageUrl: stored.url };
}

export async function saveHomepageHeroRequestCard(
  input: string,
  slot: number,
  requestUserId: string,
  imageKey: string,
  titleEnInput: string,
  titleFrInput: string,
) {
  const link = normalizeHomepageHeroCardLink(input);
  if (!Number.isInteger(slot) || slot < 1 || slot > 30 ||
      !isHomepageHeroRequestImageKey(imageKey, requestUserId)) {
    throw new HomepageHeroLinkError("This request picture is no longer available. The request remains pending.", 400);
  }
  const titleEn = titleEnInput.trim();
  const titleFr = titleFrInput.trim() || titleEn;
  if (!titleEn || titleEn.length > 180 || titleFr.length > 180) {
    throw new HomepageHeroLinkError("The request needs a valid title before publishing.", 400);
  }
  const imageUrl = getHomepageHeroRequestImageUrl(imageKey, requestUserId);
  if (!imageUrl) throw new HomepageHeroLinkError("The request picture is unavailable. The request remains pending.", 400);
  const admin = createSupabaseAdmin();
  const title = normalizePageTitle(titleEn, titleFromUrl(link.fetchUrl));
  const frenchTitle = normalizePageTitle(titleFr, title);
  const { data, error } = await admin.from("homepage_hero_cards").insert({
    slot,
    kind: "media",
    record_id: null,
    title_en: title,
    title_fr: frenchTitle,
    alt_text_en: title,
    alt_text_fr: frenchTitle,
    poster_url: imageUrl,
    video_url: null,
    link_url: link.storedLink,
    is_active: true,
    starts_at: null,
    ends_at: null,
  }).select("*").single();
  if (error || !data) throw new HomepageHeroLinkError("Could not publish this request. The request remains pending.", 409);
  return data;
}

export async function saveHomepageHeroLink(input: string, slot: number, userId: string) {
  const snapshot = await loadSnapshot(input);
  const poster = await storeCmsImage(snapshot.image, userId, slot);
  let videoAsset: PersistedAsset | null = null;
  try {
    videoAsset = await safeVideoUrl(snapshot);
  } catch {
    videoAsset = null;
  }
  const videoUrl = videoAsset?.url ?? null;
  const admin = createSupabaseAdmin();
  let previous: { poster_url: string | null; video_url: string | null } | null = null;
  try {
    const { data } = await admin
      .from("homepage_hero_cards")
      .select("poster_url, video_url")
      .eq("slot", slot)
      .maybeSingle();
    previous = data;
  } catch {
    previous = null;
  }
  const row = {
    slot,
    kind: "media",
    record_id: null,
    title_en: snapshot.titleEn,
    title_fr: snapshot.titleFr,
    alt_text_en: snapshot.titleEn,
    alt_text_fr: snapshot.titleFr,
    poster_url: poster.url,
    video_url: videoUrl,
    link_url: snapshot.link.storedLink,
    is_active: true,
    starts_at: null,
    ends_at: null,
  };
  const cleanupUnsavedAssets = () => Promise.all([
    poster.cleanup().catch(() => undefined),
    videoAsset?.cleanup().catch(() => undefined) ?? Promise.resolve(),
  ]);
  let savedData: Record<string, unknown> | null = null;
  let saveError: unknown = null;
  try {
    const result = await admin
      .from("homepage_hero_cards")
      .upsert(row, { onConflict: "slot" })
      .select("*")
      .single();
    savedData = result.data;
    saveError = result.error;
  } catch {
    await cleanupUnsavedAssets();
    throw new HomepageHeroLinkError("Could not save this homepage card. Check that migration 307 is applied.", 500);
  }
  if (saveError || !savedData) {
    await cleanupUnsavedAssets();
    throw new HomepageHeroLinkError("Could not save this homepage card. Check that migration 307 is applied.", 500);
  }
  if (previous) {
    const oldUrls = [
      previous.poster_url !== poster.url ? previous.poster_url : null,
      previous.video_url !== videoUrl ? previous.video_url : null,
    ];
    await cleanupHomepageHeroCardAssets(slot, oldUrls);
  }
  return savedData;
}

export async function saveManualHomepageHeroCard(
  input: string,
  slot: number,
  userId: string,
  titleEn: string,
  titleFr: string,
  upload: Pick<File, "size" | "type" | "arrayBuffer">,
) {
  const validation = validateHomepageHeroManualPayload({
    link: input,
    titleEn,
    titleFr,
    imageSize: upload.size,
    imageType: upload.type,
  }, normalizeHomepageHeroCardLink, {
    maxBytes: MAX_PUBLIC_MEDIA_BYTES,
    allowedTypes: PUBLIC_MEDIA_TYPES,
  });
  if (!validation.ok) {
    const messages = {
      invalid_link: "Enter an Aldriva path or a public HTTPS link without credentials or private hosts.",
      invalid_title: "Enter an English title of 180 characters or fewer.",
      invalid_image: "Choose a supported image no larger than 10 MB.",
      invalid_request: "Complete the manual card fields and try again.",
    } as const;
    throw new HomepageHeroLinkError(messages[validation.reason], 400);
  }

  let image: ProcessedHeroImage;
  try {
    image = await processPublicImage(Buffer.from(await upload.arrayBuffer()));
  } catch {
    throw new HomepageHeroLinkError("The uploaded picture is not a supported image.", 400);
  }
  if (!(PUBLIC_MEDIA_TYPES as readonly string[]).includes(image.inputType)) {
    throw new HomepageHeroLinkError("The uploaded picture is not a supported image.", 400);
  }
  if (image.body.byteLength > MAX_PUBLIC_MEDIA_BYTES) {
    throw new HomepageHeroLinkError("The processed picture exceeds the 10 MB limit.", 413);
  }

  const link = normalizeHomepageHeroCardLink(input);
  const poster = await storeCmsImage(image, userId, slot, true);
  const admin = createSupabaseAdmin();
  let previous: { poster_url: string | null; video_url: string | null } | null = null;
  try {
    const { data } = await admin
      .from("homepage_hero_cards")
      .select("poster_url, video_url")
      .eq("slot", slot)
      .maybeSingle();
    previous = data;
  } catch {
    previous = null;
  }

  let savedData: Record<string, unknown> | null = null;
  try {
    const result = await admin
      .from("homepage_hero_cards")
      .upsert({
        slot,
        kind: "media",
        record_id: null,
        title_en: validation.value.title_en,
        title_fr: validation.value.title_fr,
        alt_text_en: validation.value.title_en,
        alt_text_fr: validation.value.title_fr,
        poster_url: poster.url,
        video_url: null,
        link_url: link.storedLink,
        is_active: true,
        starts_at: null,
        ends_at: null,
      }, { onConflict: "slot" })
      .select("*")
      .single();
    savedData = result.data;
    if (result.error || !savedData) throw new Error("save_failed");
  } catch {
    try { await poster.cleanup(); } catch { /* Best-effort cleanup after a failed card save. */ }
    throw new HomepageHeroLinkError("Could not save this manual homepage card. Try again.", 500);
  }

  if (previous) {
    await cleanupHomepageHeroCardAssets(slot, [
      previous.poster_url !== poster.url ? previous.poster_url : null,
      previous.video_url,
    ]);
  }
  return savedData;
}

export async function isAldrivaHeroPagePublic(path: string, timeoutMs = PUBLIC_PAGE_CHECK_TIMEOUT_MS) {
  try {
    const link = normalizeHomepageHeroLink(path, SITE_URL, ALDRIVA_URL_ALIASES);
    const isConfiguredAldrivaOrigin = link.kind === "aldriva";
    if (!isConfiguredAldrivaOrigin && !isAldrivaPageUrl(link.fetchUrl)) return null;
    if (isConfiguredAldrivaOrigin && isRootAldrivaPath(link.storedLink)) return true;
    const options = fetchOptions(
      link,
      link.fetchUrl,
      PAGE_MAX_BYTES,
      { Accept: "text/html,application/xhtml+xml,image/*;q=0.8,*/*;q=0.2" },
      isConfiguredAldrivaOrigin,
    );
    if (!isConfiguredAldrivaOrigin) options.restrictOrigin = link.fetchUrl.origin;
    const response = await fetchSafeResource(link.fetchUrl, {
      ...options,
      timeoutMs,
    });
    if ([401, 403, 404, 410].includes(response.status)) return false;
    if (response.status < 200 || response.status >= 300) return null;
    if (isAldrivaLoginPath(response.finalUrl.pathname)) return false;
    const contentType = (response.headers["content-type"] ?? "").toLowerCase();
    if (contentType.startsWith("image/")) return true;
    if (!isHtml(contentType)) return null;
    const metadata = extractPageMetadata(new TextDecoder().decode(response.body));
    return !isNoIndex(response.headers, metadata.noIndex);
  } catch {
    return null;
  }
}
