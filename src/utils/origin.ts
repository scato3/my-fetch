const ABSOLUTE = /^([a-z][a-z\d+\-.]*:)?\/\//i;

export const isAbsoluteUrl = (url: string): boolean => ABSOLUTE.test(url);

/** Origin of an absolute URL, or null. Protocol-relative URLs are resolved against base. */
export const originOf = (url: string, base?: string): string | null => {
  try {
    return new URL(url, base).origin;
  } catch {
    return null;
  }
};

/** Normalise user-supplied origins; throws on anything that is not an absolute http(s) URL. */
export const normalizeOrigins = (origins: string[] | undefined): string[] =>
  (origins ?? []).map((origin) => {
    const normalized = originOf(origin);
    if (!normalized || normalized === "null") {
      throw new TypeError(`hsc-fetch: tokenOrigins entry is not an absolute URL: ${origin}`);
    }
    return normalized;
  });

/**
 * Whether the token may be sent to fullUrl: relative URLs, the baseUrl origin, and
 * tokenOrigins. Anything else (another host, port or scheme) gets no token.
 */
export const isTokenAllowed = (fullUrl: string, baseUrl: string | undefined, allowedOrigins: string[]): boolean => {
  if (!isAbsoluteUrl(fullUrl)) return true;
  const pageHref = (globalThis as { location?: { href?: string } }).location?.href;
  // The origin requests normally go to: baseUrl's, or the page's when there is no baseUrl.
  let homeHref: string | undefined = pageHref;
  if (baseUrl) {
    try {
      homeHref = new URL(baseUrl, pageHref).href;
    } catch {
      homeHref = undefined;
    }
  }
  const home = homeHref ? originOf(homeHref) : null;
  const target = originOf(fullUrl, homeHref);
  if (!target || target === "null") return false;
  return target === home || allowedOrigins.includes(target);
};
