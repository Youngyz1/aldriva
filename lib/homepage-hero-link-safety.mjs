import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";

const REDIRECT_CODES = new Set([301, 302, 303, 307, 308]);
const CONTROL_OR_BACKSLASH = /[\u0000-\u001f\u007f\\]/;
export const HERO_LINK_BLOCKED_MESSAGE = "This page is blocked by a login or bot check, so its preview cannot be read.";

function isHtmlContentType(contentType) {
  return /^(?:text\/html|application\/xhtml\+xml)(?:\s*;|$)/i.test(contentType);
}

export function homepageHeroCrawlerHeaders(siteAddress, accept = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8") {
  const site = new URL(siteAddress);
  return {
    "User-Agent": `AldrivaLinkPreview/1.0 (+${site.origin}/advertise)`,
    Accept: accept,
    "Accept-Language": "en-US,en;q=0.9",
  };
}

export function isLoginOrBotChallengePage(html, title = "") {
  const pageTitle = title || html.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i)?.[1] || "";
  if (/^(?:(?:log\s?in|sign\s?in)(?:\s+to\s+.+)?|login required|just a moment|attention required|verify you are human)(?:\s*(?:[-|:].*)?)?$/i.test(pageTitle.trim())) {
    return true;
  }
  const head = html.slice(0, 65_536);
  return /(?:cf-chl-|__cf_chl|challenge-platform|challenge-form|captcha-challenge|verify you are human|checking your browser|unusual traffic from your network)/i.test(head);
}

export function getCanonicalVideoEmbed(input) {
  let url;
  try {
    url = input instanceof URL ? new URL(input.href) : new URL(input);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;

  const host = url.hostname.toLowerCase();
  if ((host === "youtube.com" || host === "www.youtube.com") &&
      url.pathname === "/watch" && url.searchParams.getAll("v").length === 1) {
    const videoId = url.searchParams.get("v") ?? "";
    if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) return null;
    const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
    const oembedUrl = new URL("https://www.youtube.com/oembed");
    oembedUrl.searchParams.set("url", canonicalUrl);
    oembedUrl.searchParams.set("format", "json");
    return { platform: "youtube", videoId, canonicalUrl, oembedUrl, thumbnailHost: "i.ytimg.com" };
  }

  const vimeoMatch = host === "vimeo.com" && url.pathname.match(/^\/(\d{1,20})\/?$/);
  if (vimeoMatch && !url.search) {
    const videoId = vimeoMatch[1];
    const canonicalUrl = `https://vimeo.com/${videoId}`;
    const oembedUrl = new URL("https://vimeo.com/api/oembed.json");
    oembedUrl.searchParams.set("url", canonicalUrl);
    return { platform: "vimeo", videoId, canonicalUrl, oembedUrl, thumbnailHost: "i.vimeocdn.com" };
  }
  return null;
}

export function isAllowedVideoThumbnailUrl(input, platform) {
  try {
    const url = input instanceof URL ? input : new URL(input);
    const host = platform === "youtube" ? "i.ytimg.com" : platform === "vimeo" ? "i.vimeocdn.com" : "";
    return Boolean(host) && url.protocol === "https:" && !url.username && !url.password &&
      !url.port && url.hostname.toLowerCase() === host;
  } catch {
    return false;
  }
}

export async function fetchCanonicalVideoPreview(input, options = {}) {
  const video = getCanonicalVideoEmbed(input);
  if (!video) return null;

  const siteAddress = options.siteAddress ?? "https://aldriva.com";
  const timeoutMs = options.timeoutMs ?? 8000;
  const embedResponse = await fetchSafeResource(video.oembedUrl, {
    maxBytes: options.maxBytes ?? 1024 * 1024,
    timeoutMs,
    headers: homepageHeroCrawlerHeaders(siteAddress, "application/json,*/*;q=0.8"),
    restrictOrigin: video.oembedUrl.origin,
    ...(options.lookupHost ? { lookupHost: options.lookupHost } : {}),
    ...(options.requestImpl ? { requestImpl: options.requestImpl } : {}),
  });
  if ([401, 403, 429].includes(embedResponse.status)) throw new Error(HERO_LINK_BLOCKED_MESSAGE);
  if (embedResponse.status < 200 || embedResponse.status >= 300 ||
      !(embedResponse.headers["content-type"] ?? "").toLowerCase().includes("application/json")) return null;

  let data;
  try {
    data = JSON.parse(new TextDecoder().decode(embedResponse.body));
  } catch {
    return null;
  }
  const title = typeof data.title === "string" ? data.title.trim().slice(0, 500) : "";
  const thumbnailUrl = typeof data.thumbnail_url === "string" ? data.thumbnail_url : "";
  if (!title || !isAllowedVideoThumbnailUrl(thumbnailUrl, video.platform)) return null;

  const thumbnail = new URL(thumbnailUrl);
  const imageResponse = await fetchSafeResource(thumbnail, {
    maxBytes: options.thumbnailMaxBytes ?? 10 * 1024 * 1024,
    timeoutMs,
    headers: homepageHeroCrawlerHeaders(siteAddress, "image/avif,image/webp,image/png,image/jpeg,*/*;q=0.2"),
    restrictOrigin: thumbnail.origin,
    ...(options.lookupHost ? { lookupHost: options.lookupHost } : {}),
    ...(options.requestImpl ? { requestImpl: options.requestImpl } : {}),
  });
  if ([401, 403, 429].includes(imageResponse.status)) throw new Error(HERO_LINK_BLOCKED_MESSAGE);
  if (imageResponse.status < 200 || imageResponse.status >= 300 ||
      !(imageResponse.headers["content-type"] ?? "").toLowerCase().startsWith("image/")) return null;
  return {
    platform: video.platform,
    videoId: video.videoId,
    canonicalUrl: video.canonicalUrl,
    title,
    thumbnailUrl: thumbnail.href,
    thumbnailBytes: imageResponse.body,
  };
}

function ipv4Number(address) {
  const parts = address.split(".");
  if (parts.length !== 4) return null;
  const octets = parts.map(Number);
  if (octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return null;
  return (((octets[0] * 256 + octets[1]) * 256 + octets[2]) * 256 + octets[3]);
}

function ipv4InRange(value, base, prefix) {
  return Math.floor(value / (2 ** (32 - prefix))) === Math.floor(base / (2 ** (32 - prefix)));
}

function isPublicIpv4(address) {
  const value = ipv4Number(address);
  if (value === null) return false;
  const blocked = [
    ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10],
    ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
    ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24],
    ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
    ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
  ];
  return !blocked.some(([base, prefix]) => ipv4InRange(value, ipv4Number(base), prefix));
}

function expandIpv6(address) {
  const value = address.split("%")[0].toLowerCase();
  const mapped = value.match(/(?:^|:)(\d+\.\d+\.\d+\.\d+)$/);
  let normalized = value;
  if (mapped) {
    const ipv4 = ipv4Number(mapped[1]);
    if (ipv4 === null) return null;
    const high = Math.floor(ipv4 / 65536).toString(16);
    const low = (ipv4 % 65536).toString(16);
    normalized = value.replace(mapped[1], high + ":" + low);
  }
  const chunks = normalized.split("::");
  if (chunks.length > 2) return null;
  const head = chunks[0] ? chunks[0].split(":") : [];
  const tail = chunks.length === 2 && chunks[1] ? chunks[1].split(":") : [];
  const missing = 8 - head.length - tail.length;
  if ((chunks.length === 1 && missing !== 0) || (chunks.length === 2 && missing < 1)) return null;
  const parts = [...head, ...Array(chunks.length === 2 ? missing : 0).fill("0"), ...tail];
  if (parts.length !== 8 || parts.some((part) => !/^[0-9a-f]{1,4}$/.test(part))) return null;
  return parts.map((part) => Number.parseInt(part, 16));
}

export function isPublicAddress(address) {
  const family = isIP(address);
  if (family === 4) return isPublicIpv4(address);
  if (family !== 6) return false;
  const parts = expandIpv6(address);
  if (!parts) return false;
  const isMapped = parts.slice(0, 5).every((part) => part === 0) && parts[5] === 0xffff;
  if (isMapped) {
    return isPublicIpv4([
      parts[6] >>> 8, parts[6] & 255, parts[7] >>> 8, parts[7] & 255,
    ].join("."));
  }
  const globalUnicast = (parts[0] & 0xe000) === 0x2000;
  const special2001 = parts[0] === 0x2001 && parts[1] < 0x0200;
  const documentation = parts[0] === 0x2001 && parts[1] === 0x0db8;
  const sixToFour = parts[0] === 0x2002;
  const documentationV2 = parts[0] === 0x3fff && parts[1] < 0x1000;
  return globalUnicast && !special2001 && !documentation && !sixToFour && !documentationV2;
}

export function isPublicHomepageHeroHostname(hostname) {
  const host = cleanHostname(hostname);
  const name = host.toLowerCase().replace(/\.$/, "");
  if (isReservedHostname(host) || [".home.arpa", ".lan", ".corp", ".intranet", ".private", ".localdomain"]
    .some((suffix) => name.endsWith(suffix))) return false;
  const family = isIP(host);
  return family === 0 || isPublicAddress(host);
}

function cleanHostname(hostname) {
  return hostname.startsWith("[") && hostname.endsWith("]")
    ? hostname.slice(1, -1)
    : hostname;
}

function isReservedHostname(hostname) {
  const name = hostname.toLowerCase().replace(/\.$/, "");
  return !name.includes(".") ||
    name === "localhost" || name.endsWith(".localhost") ||
    name.endsWith(".local") || name.endsWith(".internal") ||
    name.endsWith(".test") || name.endsWith(".invalid");
}

export function normalizeHomepageHeroLink(input, siteAddress, knownAldrivaAddresses = []) {
  if (typeof input !== "string" || !input.trim() || input.length > 2048 || CONTROL_OR_BACKSLASH.test(input)) {
    throw new Error("Enter a valid link.");
  }
  const value = input.trim();
  const site = new URL(siteAddress);
  if (!["https:", "http:"].includes(site.protocol)) throw new Error("The configured site address is invalid.");
  if (value.startsWith("//")) throw new Error("Protocol-relative links are not allowed.");

  let target;
  if (value.startsWith("/")) {
    target = new URL(value, site.origin);
  } else if (/^[a-z][a-z0-9+.-]*:/i.test(value)) {
    target = new URL(value);
  } else {
    target = new URL("/" + value, site.origin);
  }

  if (target.username || target.password) throw new Error("Links with embedded credentials are not allowed.");
  if (!["https:", "http:"].includes(target.protocol)) throw new Error("Use an Aldriva path or an HTTPS link.");
  if (target.protocol === "http:" && target.origin !== site.origin) {
    throw new Error("Outside links must use HTTPS.");
  }
  if (target.href.length > 2048) throw new Error("The link is too long.");

  const internalOrigins = new Set([site.origin]);
  for (const address of knownAldrivaAddresses) {
    try { internalOrigins.add(new URL(address).origin); } catch { /* ignore invalid optional alias */ }
  }
  const internal = internalOrigins.has(target.origin);
  if (!internal && !isPublicHomepageHeroHostname(target.hostname)) {
    throw new Error("Private or internal hosts cannot be used for a homepage link.");
  }
  const effectivePort = Number(target.port || (target.protocol === "https:" ? 443 : 80));
  if (!internal && ![80, 443].includes(effectivePort)) {
    throw new Error("External links may use only ports 80 and 443.");
  }
  const path = target.pathname + target.search + target.hash;
  if (internal && (path.startsWith("//") || path.includes("\\"))) {
    throw new Error("Enter a valid Aldriva path.");
  }
  return {
    kind: internal ? "aldriva" : "external",
    storedLink: internal ? path : target.href,
    fetchUrl: internal ? new URL(path, site.origin) : target,
    siteOrigin: site.origin,
  };
}

export function isAldrivaLoginPath(pathname) {
  return /\/(?:login|signin|sign-in|auth\/login)\/?$/i.test(pathname);
}

export function stripAldrivaTitleSuffix(title) {
  const stripped = title.replace(/\s*(?:—\s*Aldriva(?:\s+Directory)?|\|\s*Aldriva)\s*$/i, "").trim();
  return stripped || title;
}

export function isOriginInAllowlist(input, baseAddress, allowedOrigins = []) {
  try {
    const targetOrigin = new URL(input, baseAddress).origin;
    return allowedOrigins.some((origin) => new URL(origin).origin === targetOrigin);
  } catch {
    return false;
  }
}

export async function resolvePublicAddresses(hostname, lookupHost = lookup) {
  const host = cleanHostname(hostname);
  const family = isIP(host);
  let addresses;
  if (family) {
    addresses = [{ address: host, family }];
  } else {
    if (isReservedHostname(host)) throw new Error("Private or internal hosts cannot be fetched.");
    addresses = await lookupHost(host, { all: true, verbatim: true });
  }
  if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
    throw new Error("Private or internal addresses cannot be fetched.");
  }
  return addresses;
}

function resolveConfiguredAddresses(hostname, lookupHost) {
  const host = cleanHostname(hostname);
  const family = isIP(host);
  return family
    ? Promise.resolve([{ address: host, family }])
    : lookupHost(host, { all: true, verbatim: true });
}

async function lookupWithTimeout(hostname, lookupImpl, timeoutMs) {
  let timer;
  try {
    return await Promise.race([
      lookupImpl(hostname),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("The remote host lookup timed out.")), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function requestPinned(url, addresses, { headers, maxBytes, timeoutMs }) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let totalTimer;
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      if (totalTimer) clearTimeout(totalTimer);
      callback(value);
    };
    const host = cleanHostname(url.hostname);
    const family = isIP(host);
    const transport = url.protocol === "https:" ? httpsRequest : httpRequest;
    const acceptsRange = Object.keys(headers).some((key) => key.toLowerCase() === "range");
    const request = transport({
      hostname: host,
      port: url.port ? Number(url.port) : undefined,
      path: url.pathname + url.search,
      method: "GET",
      headers: { "Accept-Encoding": "identity", ...headers },
      lookup: (_hostname, options, callback) => {
        if (options && typeof options === "object" && options.all) callback(null, addresses);
        else callback(null, addresses[0].address, addresses[0].family);
      },
      ...(family ? {} : { servername: host }),
    }, (response) => {
      const responseHeaders = {};
      for (const [key, value] of Object.entries(response.headers)) {
        if (typeof value === "string") responseHeaders[key.toLowerCase()] = value;
        else if (Array.isArray(value)) responseHeaders[key.toLowerCase()] = value.join(", ");
      }
      const status = response.statusCode ?? 0;
      if (REDIRECT_CODES.has(status)) {
        response.destroy();
        finish(resolve, { status, headers: responseHeaders, body: new Uint8Array() });
        return;
      }
      const partialHtml = isHtmlContentType(responseHeaders["content-type"] ?? "");
      const declared = Number(responseHeaders["content-length"] || "0");
      if (declared > maxBytes && !acceptsRange && !partialHtml) {
        response.destroy(new Error("The page or media file exceeds the size limit."));
        finish(reject, new Error("The page or media file exceeds the size limit."));
        return;
      }
      const chunks = [];
      let total = 0;
      response.on("data", (chunk) => {
        const bytes = Buffer.from(chunk);
        const remaining = maxBytes - total;
        if (bytes.byteLength > remaining && (acceptsRange || partialHtml)) {
          if (remaining > 0) chunks.push(bytes.subarray(0, remaining));
          total = maxBytes;
          const body = new Uint8Array(Buffer.concat(chunks, total));
          response.destroy();
          finish(resolve, { status, headers: responseHeaders, body, ...(partialHtml && !acceptsRange ? { truncated: true } : {}) });
          return;
        }
        total += bytes.byteLength;
        if (total > maxBytes) {
          response.destroy(new Error("The page or media file exceeds the size limit."));
          finish(reject, new Error("The page or media file exceeds the size limit."));
          return;
        }
        chunks.push(bytes);
      });
      response.on("end", () => finish(resolve, {
        status,
        headers: responseHeaders,
        body: new Uint8Array(Buffer.concat(chunks, total)),
      }));
      response.on("error", (error) => finish(reject, error));
    });
    request.setTimeout(timeoutMs, () => request.destroy(new Error("The remote host timed out.")));
    request.on("error", (error) => finish(reject, error));
    totalTimer = setTimeout(() => request.destroy(new Error("The remote host timed out.")), timeoutMs);
    request.end();
  });
}

export async function fetchSafeResource(input, options = {}) {
  const maxRedirects = options.maxRedirects ?? 5;
  const maxBytes = options.maxBytes ?? 1024 * 1024;
  const timeoutMs = options.timeoutMs ?? 8000;
  const siteOrigin = options.siteOrigin ?? null;
  const allowConfiguredHttp = options.allowConfiguredHttp === true;
  const restrictOrigin = options.restrictOrigin ?? null;
  const lookupHost = options.lookupHost ?? lookup;
  const requestImpl = options.requestImpl ?? requestPinned;
  const deadline = Date.now() + timeoutMs;
  let current = input instanceof URL ? new URL(input.href) : new URL(input);
  const initialOrigin = current.origin;

  for (let count = 0; count <= maxRedirects; count += 1) {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) throw new Error("The remote host timed out.");
    const trustedConfiguredOrigin = siteOrigin && current.origin === siteOrigin &&
      initialOrigin === siteOrigin &&
      (restrictOrigin === siteOrigin || options.allowConfiguredOrigin === true);
    if (!["https:", "http:"].includes(current.protocol) ||
        (current.protocol === "http:" && !(allowConfiguredHttp && trustedConfiguredOrigin))) {
      throw new Error("Only HTTPS links can be fetched.");
    }
    const effectivePort = Number(current.port || (current.protocol === "https:" ? 443 : 80));
    if (!trustedConfiguredOrigin && ![80, 443].includes(effectivePort)) {
      throw new Error("External links may use only ports 80 and 443.");
    }
    if (restrictOrigin && current.origin !== restrictOrigin) {
      throw new Error("Aldriva pages cannot redirect outside the configured site.");
    }
    const hostname = cleanHostname(current.hostname);
    if (current.username || current.password) throw new Error("Links with embedded credentials are not allowed.");
    let addresses;
    if (trustedConfiguredOrigin && allowConfiguredHttp) {
      addresses = await lookupWithTimeout(
        hostname,
        () => resolveConfiguredAddresses(hostname, lookupHost),
        remainingMs,
      );
      if (!addresses.length) throw new Error("The configured site host could not be resolved.");
    } else {
      addresses = await lookupWithTimeout(
        hostname,
        () => resolvePublicAddresses(hostname, lookupHost),
        remainingMs,
      );
    }
    const response = await requestImpl(current, addresses, {
      headers: options.headers ?? {},
      maxBytes,
      timeoutMs: Math.max(1, deadline - Date.now()),
    });
    if (!REDIRECT_CODES.has(response.status)) {
      if (response.body.byteLength > maxBytes) {
        const contentType = response.headers["content-type"] ?? "";
        const acceptsRange = Object.keys(options.headers ?? {}).some((key) => key.toLowerCase() === "range");
        if (isHtmlContentType(contentType) && !acceptsRange) {
          return { ...response, body: response.body.subarray(0, maxBytes), truncated: true, finalUrl: current };
        }
        throw new Error("The page or media file exceeds the size limit.");
      }
      return { ...response, finalUrl: current };
    }
    const location = response.headers.location;
    if (!location) throw new Error("The remote host returned an invalid redirect.");
    if (count === maxRedirects) throw new Error("The link redirected too many times.");
    current = new URL(location, current);
  }
  throw new Error("The link redirected too many times.");
}

function decodeEntities(value) {
  return value
    .replace(/&amp;/gi, "&").replace(/&quot;/gi, "\"").replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<").replace(/&gt;/gi, ">")
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_match, decimal) => String.fromCodePoint(Number(decimal)));
}

function attributesFromTag(tag) {
  const attributes = {};
  const body = tag.replace(/^<[^\s/>]+|\/?>$/g, "");
  const pattern = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+)))?/g;
  let match;
  while ((match = pattern.exec(body))) {
    attributes[match[1].toLowerCase()] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? "");
  }
  return attributes;
}

export function extractPageMetadata(html) {
  const metas = new Map();
  for (const match of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attrs = attributesFromTag(match[0]);
    const key = (attrs.property ?? attrs.name ?? "").toLowerCase();
    if (key && attrs.content && !metas.has(key)) metas.set(key, attrs.content.trim());
  }
  let titleTag = "";
  const titleMatch = html.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i);
  if (titleMatch) titleTag = decodeEntities(titleMatch[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());

  let frenchHref = "";
  let englishHref = "";
  for (const match of html.matchAll(/<link\b[^>]*>/gi)) {
    const attrs = attributesFromTag(match[0]);
    const rel = (attrs.rel ?? "").toLowerCase().split(/\s+/);
    const lang = (attrs.hreflang ?? "").toLowerCase();
    if (rel.includes("alternate") && (lang === "fr" || lang.startsWith("fr-")) && attrs.href) {
      frenchHref = attrs.href;
    }
    if (rel.includes("alternate") && (lang === "en" || lang.startsWith("en-")) && attrs.href) {
      englishHref = attrs.href;
    }
  }
  const htmlLang = (html.match(/<html\b[^>]*\blang\s*=\s*["']?([^"'\s>]+)/i)?.[1] ?? "").toLowerCase();
  const locale = (metas.get("og:locale") || htmlLang).toLowerCase();

  let backgroundVideo = "";
  for (const match of html.matchAll(/<video\b([^>]*)>([\s\S]*?)<\/video\s*>/gi)) {
    const attrs = attributesFromTag("<video " + match[1] + ">");
    const marker = `${attrs.class ?? ""} ${attrs.id ?? ""} ${attrs["data-hero"] ?? ""}`.toLowerCase();
    const silent = Object.hasOwn(attrs, "muted");
    const looksLikeHero = /hero|background|video_bg|video-bg/.test(marker);
    if (!silent || !looksLikeHero) continue;
    backgroundVideo = attrs.src ?? "";
    if (!backgroundVideo) {
      const sourceMatch = match[2].match(/<source\b[^>]*>/i);
      if (sourceMatch) backgroundVideo = attributesFromTag(sourceMatch[0]).src ?? "";
    }
    if (backgroundVideo) break;
  }

  return {
    title: metas.get("og:title") || titleTag || "",
    titleFr: metas.get("og:title:fr") || metas.get("twitter:title:fr") || "",
    image: metas.get("og:image") || metas.get("twitter:image") || "",
    video: metas.get("og:video") || metas.get("og:video:url") ||
      metas.get("og:video:secure_url") || metas.get("twitter:player:stream") ||
      backgroundVideo,
    frenchHref,
    englishHref,
    locale,
    noIndex: /(?:^|[,\s])noindex(?:$|[,\s])/i.test(
      [metas.get("robots"), metas.get("googlebot")].filter(Boolean).join(","),
    ),
  };
}
