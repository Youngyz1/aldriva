export const BUSINESS_PROFILE_OFFERING_LIMIT = 12;
export const BUSINESS_PROFILE_RENTAL_LIMIT = 48;

const DISPLAY_CURRENCIES = new Set([
  "USD", "EUR", "GBP", "CAD", "CHF", "AUD", "JPY", "XOF", "XAF", "NGN",
  "GHS", "KES", "ZAR", "TZS", "UGX", "RWF", "MAD", "EGP", "AED", "INR",
  "BRL", "MXN",
]);

export function normalizeBusinessProfileCurrency(value) {
  if (typeof value !== "string") return null;
  const code = value.trim().toUpperCase();
  return DISPLAY_CURRENCIES.has(code) ? code : null;
}

export function getExplicitBusinessProfileCurrency(metadata) {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return null;
  const storefront = metadata.storefront;
  if (!storefront || typeof storefront !== "object" || Array.isArray(storefront)) return null;
  return normalizeBusinessProfileCurrency(storefront.currency);
}

export function resolveBusinessProfileOfferingPrice(type, amount, itemCurrency, siteCurrency) {
  if (type === "products") return { kind: "hidden" };
  const currency = normalizeBusinessProfileCurrency(type === "rentals" ? itemCurrency : siteCurrency);
  const numericAmount = typeof amount === "number" ? amount : Number(amount);
  if (!currency || !Number.isFinite(numericAmount) || numericAmount <= 0) {
    return { kind: "contact" };
  }
  return { kind: "amount", amount: numericAmount, currency, from: type === "rentals" };
}

function encoded(value) {
  return encodeURIComponent(typeof value === "string" ? value : String(value ?? ""));
}

export function buildBusinessProfileHref(locale, businessSlug) {
  const localePrefix = locale && locale !== "en" ? `/${encoded(locale)}` : "";
  return `${localePrefix}/businesses/${encoded(businessSlug)}`;
}

export function buildBusinessRentalBookingHref(locale, businessSlug, vehicleId, dates = {}) {
  const query = new URLSearchParams({ vehicle: String(vehicleId ?? "") });
  if (typeof dates.start === "string" && dates.start) query.set("start", dates.start);
  if (typeof dates.end === "string" && dates.end) query.set("end", dates.end);
  return `${buildBusinessProfileHref(locale, businessSlug)}/rent?${query.toString()}`;
}

function safeWhatsAppHref(actions, message) {
  const action = actions.find((candidate) => candidate?.kind === "whatsapp");
  if (typeof action?.href !== "string") return null;
  try {
    const url = new URL(action.href);
    if (url.protocol !== "https:" || url.hostname !== "wa.me") return null;
    url.searchParams.set("text", message);
    return url.toString();
  } catch {
    return null;
  }
}

function safeCallHref(actions) {
  const action = actions.find((candidate) => candidate?.kind === "call");
  return typeof action?.href === "string" && /^tel:\+?[0-9().\-\s]+$/.test(action.href)
    ? action.href
    : null;
}

export function buildBusinessProfileOfferingAction({
  type,
  item,
  locale,
  businessSlug,
  website,
  contactActions = [],
  enquiryMessage = "",
  rentalDates,
}) {
  if (type === "products" && typeof item?.slug === "string" && item.slug.trim()) {
    return { kind: "product", href: `/${encoded(locale || "en")}/products/${encoded(item.slug)}` };
  }

  if (type === "rentals" && typeof businessSlug === "string" && businessSlug.trim() && item?.id) {
    return {
      kind: "rental",
      href: buildBusinessRentalBookingHref(locale, businessSlug, item.id, rentalDates),
    };
  }

  if (website?.slug && Array.isArray(website.publishedPages)) {
    let href = null;
    let kind = null;
    if (type === "services" && website.publishedPages.includes("services")) {
      const hasCategory = typeof item?.categoryId === "string" && item.categoryId.length > 0;
      const categorySlug = typeof item?.categorySlug === "string" ? item.categorySlug : null;
      const serviceSlug = typeof item?.slug === "string" ? item.slug.trim() : "";
      if (serviceSlug && (!hasCategory || categorySlug)) {
        const segments = ["services"];
        if (hasCategory) segments.push(categorySlug);
        segments.push(serviceSlug);
        href = `/site/${encoded(website.slug)}/${segments.map(encoded).join("/")}`;
        kind = "service";
      }
    } else if (type === "menu" && website.publishedPages.includes("menu") && item?.id) {
      href = `/${encoded(locale || "en")}/site/${encoded(website.slug)}/menu?item=${encoded(item.id)}`;
      kind = "menu";
    } else if (type === "rentals" && website.publishedPages.includes("book")) {
      href = `/site/${encoded(website.slug)}/book?vehicle=${encoded(item.id)}`;
      kind = "rental";
    }
    if (href && kind) return { kind, href };
  }

  const whatsappHref = safeWhatsAppHref(contactActions, enquiryMessage);
  if (whatsappHref) return { kind: "whatsapp", href: whatsappHref };
  const callHref = safeCallHref(contactActions);
  if (callHref) return { kind: "call", href: callHref };
  return null;
}
