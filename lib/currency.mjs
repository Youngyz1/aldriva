/**
 * Shared fundraiser currency rules. This module is deliberately dependency-free
 * so client, server, and tests can use the same exact minor-unit behavior.
 */

export const SUPPORTED_CURRENCIES = Object.freeze([
  "USD",
  "NGN",
  "GHS",
  "XOF",
  "XAF",
  "KES",
]);

const supportedCurrencySet = new Set(SUPPORTED_CURRENCIES);
const exponentByCurrency = new Map([
  ["USD", 2],
  ["NGN", 2],
  ["GHS", 2],
  ["XOF", 0],
  ["XAF", 0],
  ["KES", 2],
]);

// PLACEHOLDERS — owner/Bachs to confirm before launch.
// Values are expressed in minor units and are not FX-converted.
export const MIN_DONATION_MINOR = Object.freeze({
  USD: BigInt(100),
  NGN: BigInt(50_000),
  GHS: BigInt(1_000),
  XOF: BigInt(500),
  XAF: BigInt(500),
  KES: BigInt(10_000),
});

export const GOAL_PRESETS_MAJOR = Object.freeze({
  USD: [1000, 5000, 10000],
  NGN: [50000, 100000, 250000],
  GHS: [100, 500, 1000],
  XOF: [10000, 50000, 100000],
  XAF: [10000, 50000, 100000],
  KES: [1000, 5000, 10000],
});

const bachsPaymentMethods = new Map([
  ["NGN", ["NGN_CARD", "NGN_BANK_TRANSFER"]],
  ["GHS", ["MOMO_GHS"]],
  ["XOF", ["MOMO_XOF"]],
  ["XAF", ["MOMO_XAF"]],
  ["KES", ["MOMO_KES"]],
]);

const DECIMAL_RE = /^\d+(?:\.\d+)?$/;

/** Return a supported ISO code in uppercase, or null for an unknown value. */
export function normalizeCurrency(code) {
  if (typeof code !== "string") return null;
  const normalized = code.trim().toUpperCase();
  return supportedCurrencySet.has(normalized) ? normalized : null;
}

/** True when code names one of the six fundraiser currencies. */
export function isSupportedCurrency(code) {
  return normalizeCurrency(code) !== null;
}

/** Return the supported currency exponent, or null for an unsupported code. */
export function currencyExponent(code) {
  const normalized = normalizeCurrency(code);
  return normalized === null ? null : exponentByCurrency.get(normalized);
}

/** Return the exact major-unit goal presets for a supported campaign currency. */
export function getGoalPresets(code) {
  const normalized = normalizeCurrency(code);
  return normalized === null ? [] : [...GOAL_PRESETS_MAJOR[normalized]];
}

/**
 * Parse a major-unit decimal into exact bigint minor units.
 *
 * Strings must contain plain unsigned decimal notation. Finite numbers are
 * first converted to their canonical decimal string; no arithmetic is done on
 * the number. Extra fractional digits are allowed only when every extra digit
 * is zero (for example, "5000.00" in XOF).
 */
export function parseMajorToMinor(value, code) {
  const exponent = currencyExponent(code);
  if (exponent === null) return null;

  let text;
  if (typeof value === "string") {
    text = value;
  } else if (typeof value === "number" && Number.isFinite(value)) {
    text = String(value);
  } else {
    return null;
  }

  if (!DECIMAL_RE.test(text)) return null;

  const [whole, fraction = ""] = text.split(".");
  if (fraction.length > exponent) {
    const excess = fraction.slice(exponent);
    if (/[1-9]/.test(excess)) return null;
  }

  const scale = BigInt(10) ** BigInt(exponent);
  const usedFraction = fraction.slice(0, exponent);
  const fractionalMinor =
    exponent === 0 || usedFraction.length === 0
      ? BigInt(0)
      : BigInt(usedFraction.padEnd(exponent, "0"));

  return BigInt(whole) * scale + fractionalMinor;
}

/** Format bigint minor units as an exact decimal string for a supported code. */
export function formatMinorToMajor(minor, code) {
  const exponent = currencyExponent(code);
  if (exponent === null || typeof minor !== "bigint") return null;

  const negative = minor < BigInt(0);
  const absolute = negative ? -minor : minor;
  const sign = negative ? "-" : "";
  if (exponent === 0) return sign + absolute.toString();

  const scale = BigInt(10) ** BigInt(exponent);
  const whole = absolute / scale;
  const fraction = absolute % scale;
  return `${sign}${whole.toString()}.${fraction.toString().padStart(exponent, "0")}`;
}

function localizeDigits(value, locale) {
  const formatter = new Intl.NumberFormat(locale, {
    useGrouping: false,
    maximumFractionDigits: 0,
  });
  return value.replace(/\d/g, (digit) => formatter.format(BigInt(digit)));
}

/**
 * Format exact minor units as localized currency without converting the
 * amount to a JavaScript number. The integer portion is handed to Intl as a
 * bigint; the fraction is inserted as localized digits.
 */
export function formatMinorCurrency(minor, code, locale = "en-US") {
  const normalized = normalizeCurrency(code);
  const exponent = currencyExponent(normalized);
  if (normalized === null || exponent === null || typeof minor !== "bigint") {
    return null;
  }

  const absolute = minor < BigInt(0) ? -minor : minor;
  const scale = BigInt(10) ** BigInt(exponent);
  const whole = absolute / scale;
  const fraction = exponent === 0 ? "" : (absolute % scale).toString().padStart(exponent, "0");
  const formatter = new Intl.NumberFormat(locale, {
    style: "currency",
    currency: normalized,
    minimumFractionDigits: exponent,
    maximumFractionDigits: exponent,
  });
  const parts = formatter.formatToParts(whole);
  const localizedFraction = localizeDigits(fraction, locale);
  let sawFraction = false;
  const formatted = parts.map((part) => {
    if (part.type === "fraction") {
      sawFraction = true;
      return localizedFraction;
    }
    return part.value;
  }).join("");

  if (exponent === 0 || sawFraction) return formatted;
  return `${formatted}${formatter.formatToParts(0n).find((part) => part.type === "decimal")?.value ?? "."}${localizedFraction}`;
}

/** Format a major-unit string or finite number as a localized currency. */
export function formatMajorCurrency(value, code, locale = "en-US") {
  const minor = parseMajorToMinor(value, code);
  return minor === null ? null : formatMinorCurrency(minor, code, locale);
}

function parseGenericDecimal(value) {
  const text = typeof value === "string" ? value : typeof value === "number" && Number.isFinite(value) ? String(value) : null;
  if (text === null || !/^\d+(?:\.\d+)?$/.test(text)) return null;
  const [whole, fraction = ""] = text.split(".");
  return { whole: BigInt(whole), fraction };
}

function formatGenericMinorCurrency(minor, exponent, code, locale) {
  const absolute = minor < 0n ? -minor : minor;
  const scale = 10n ** BigInt(exponent);
  const whole = absolute / scale;
  const fraction = exponent === 0 ? "" : (absolute % scale).toString().padStart(exponent, "0");
  const formatter = new Intl.NumberFormat(locale, {
    style: "currency",
    currency: code,
    minimumFractionDigits: exponent,
    maximumFractionDigits: exponent,
  });
  const localizedFraction = localizeDigits(fraction, locale);
  let sawFraction = false;
  const formatted = formatter.formatToParts(whole).map((part) => {
    if (part.type === "fraction") {
      sawFraction = true;
      return localizedFraction;
    }
    return part.value;
  }).join("");
  if (exponent === 0 || sawFraction) return minor < 0n ? `-${formatted}` : formatted;
  const decimal = formatter.formatToParts(0n).find((part) => part.type === "decimal")?.value ?? ".";
  const signed = `${formatted}${decimal}${localizedFraction}`;
  return minor < 0n ? `-${signed}` : signed;
}

/** Exact Intl currency formatting for any valid ISO-style 3-letter code. */
export function formatExactCurrency(value, code, locale = "en-US") {
  const normalized = typeof code === "string" ? code.trim().toUpperCase() : "";
  if (!/^[A-Z]{3}$/.test(normalized)) return null;
  const supported = normalizeCurrency(normalized);
  if (supported) return formatMajorCurrency(value, supported, locale);
  const decimal = parseGenericDecimal(value);
  if (!decimal) return null;
  let exponent;
  try {
    exponent = new Intl.NumberFormat(locale, { style: "currency", currency: normalized }).resolvedOptions().maximumFractionDigits;
  } catch {
    return null;
  }
  if (!Number.isInteger(exponent) || exponent < 0 || exponent > 6) return null;
  if (decimal.fraction.length > exponent && /[1-9]/.test(decimal.fraction.slice(exponent))) return null;
  const scale = 10n ** BigInt(exponent);
  const minor = decimal.whole * scale + BigInt((decimal.fraction.slice(0, exponent) || "").padEnd(exponent, "0") || "0");
  return formatGenericMinorCurrency(minor, exponent, normalized, locale);
}

/** Sum decimal money rows exactly, keeping a separate integer total per code. */
export function sumMajorAmountsByCurrency(rows, amountKey = "amount", currencyKey = "currency") {
  const totals = new Map();
  for (const row of rows || []) {
    if (!row || typeof row !== "object") continue;
    const rawCode = row[currencyKey];
    const code = typeof rawCode === "string" ? rawCode.trim().toUpperCase() : "";
    if (!/^[A-Z]{3}$/.test(code)) continue;
    const decimal = parseGenericDecimal(row[amountKey] ?? "0");
    if (!decimal) continue;
    const current = totals.get(code) ?? { scale: 0, minor: 0n };
    const scale = Math.max(current.scale, decimal.fraction.length);
    const currentMinor = current.minor * 10n ** BigInt(scale - current.scale);
    const incoming = (decimal.whole * 10n ** BigInt(decimal.fraction.length) + BigInt(decimal.fraction || "0")) * 10n ** BigInt(scale - decimal.fraction.length);
    totals.set(code, { scale, minor: currentMinor + incoming });
  }

  return Object.fromEntries([...totals.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([code, value]) => {
    const whole = value.minor / 10n ** BigInt(value.scale);
    const fraction = value.scale === 0 ? "" : (value.minor % 10n ** BigInt(value.scale)).toString().padStart(value.scale, "0");
    return [code, fraction ? `${whole}.${fraction}` : whole.toString()];
  }));
}

/** Exact total, rounded average, and largest amount for each currency. */
export function aggregateMajorAmountsByCurrency(rows, amountKey = "amount", currencyKey = "currency") {
  const groups = new Map();
  for (const row of rows || []) {
    if (!row || typeof row !== "object") continue;
    const rawCode = row[currencyKey];
    const code = typeof rawCode === "string" ? rawCode.trim().toUpperCase() : "";
    if (!/^[A-Z]{3}$/.test(code)) continue;
    const decimal = parseGenericDecimal(row[amountKey] ?? "0");
    if (!decimal) continue;
    const current = groups.get(code) ?? { scale: 0, total: 0n, largest: 0n, count: 0 };
    const scale = Math.max(current.scale, decimal.fraction.length);
    const factor = 10n ** BigInt(scale - decimal.fraction.length);
    const total = current.total * 10n ** BigInt(scale - current.scale);
    const amount = (decimal.whole * 10n ** BigInt(decimal.fraction.length) + BigInt(decimal.fraction || "0")) * factor;
    const largest = current.largest * 10n ** BigInt(scale - current.scale);
    groups.set(code, { scale, total: total + amount, largest: amount > largest ? amount : largest, count: current.count + 1 });
  }

  const format = (value, scale) => {
    const whole = value / 10n ** BigInt(scale);
    const fraction = scale === 0 ? "" : (value % 10n ** BigInt(scale)).toString().padStart(scale, "0");
    return fraction ? `${whole}.${fraction}` : whole.toString();
  };
  return Object.fromEntries([...groups.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([code, value]) => {
    const average = (value.total + BigInt(Math.floor(value.count / 2))) / BigInt(value.count);
    return [code, {
      total: format(value.total, value.scale),
      average: format(average, value.scale),
      largest: format(value.largest, value.scale),
      count: value.count,
    }];
  }));
}

/** Format per-currency totals with explicit codes to disambiguate symbols. */
export function formatCurrencyTotals(totals, locale = "en-US") {
  if (!totals || typeof totals !== "object") return "";
  return Object.entries(totals)
    .filter(([code]) => /^[A-Z]{3}$/.test(code))
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([code, amount]) => `${code} ${formatExactCurrency(amount, code, locale) ?? amount}`)
    .join(" · ");
}

/**
 * Exact Bachs payment-method corridors for non-USD campaigns.
 * USD returns null to leave Bachs' current account defaults unchanged.
 * Unsupported codes return [] so an accidental call fails closed.
 */
export function getBachsPaymentMethodTypes(code) {
  const normalized = normalizeCurrency(code);
  if (normalized === "USD") return null;
  if (normalized === null) return [];
  return [...bachsPaymentMethods.get(normalized)];
}
