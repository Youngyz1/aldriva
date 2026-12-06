export type NormalizedHomepageHeroLink = {
  kind: "aldriva" | "external";
  storedLink: string;
  fetchUrl: URL;
  siteOrigin: string;
};

export type SafeResourceResponse = {
  status: number;
  headers: Record<string, string>;
  body: Uint8Array;
  finalUrl: URL;
};

export type SafeResourceOptions = {
  maxRedirects?: number;
  maxBytes?: number;
  timeoutMs?: number;
  headers?: Record<string, string>;
  siteOrigin?: string | null;
  allowConfiguredHttp?: boolean;
  allowConfiguredOrigin?: boolean;
  restrictOrigin?: string | null;
  lookupHost?: (hostname: string, options: { all: true; verbatim: true }) => Promise<Array<{ address: string; family: number }>>;
  requestImpl?: (
    url: URL,
    addresses: Array<{ address: string; family: number }>,
    options: { headers: Record<string, string>; maxBytes: number; timeoutMs: number },
  ) => Promise<{ status: number; headers: Record<string, string>; body: Uint8Array }>;
};

export function isPublicAddress(address: string): boolean;
export function isPublicHomepageHeroHostname(hostname: string): boolean;
export function isAldrivaLoginPath(pathname: string): boolean;
export function stripAldrivaTitleSuffix(title: string): string;
export function normalizeHomepageHeroLink(
  input: unknown,
  siteAddress: string,
  knownAldrivaAddresses?: string[],
): NormalizedHomepageHeroLink;
export function isOriginInAllowlist(input: string, baseAddress: string, allowedOrigins?: string[]): boolean;
export function resolvePublicAddresses(
  hostname: string,
  lookupHost?: SafeResourceOptions["lookupHost"],
): Promise<Array<{ address: string; family: number }>>;
export function fetchSafeResource(input: string | URL, options?: SafeResourceOptions): Promise<SafeResourceResponse>;
export function extractPageMetadata(html: string): {
  title: string;
  titleFr: string;
  image: string;
  video: string;
  frenchHref: string;
  englishHref: string;
  locale: string;
  noIndex: boolean;
};
