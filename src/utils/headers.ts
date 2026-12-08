const toEntries = (source: HeadersInit): [string, string][] => {
  if (Array.isArray(source)) return source.map(([k, v]) => [k, v]);
  if (typeof (source as Headers).forEach === "function" && typeof (source as Headers).get === "function") {
    const entries: [string, string][] = [];
    (source as Headers).forEach((value, key) => entries.push([key, value]));
    return entries;
  }
  return Object.entries(source as Record<string, string>);
};

/**
 * Merge header sources left to right (later wins, case-insensitive) into a plain
 * object with lower-case keys. undefined sources and undefined values are skipped.
 */
export const mergeHeaders = (...sources: (HeadersInit | undefined)[]): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const source of sources) {
    if (!source) continue;
    for (const [key, value] of toEntries(source)) {
      if (value === undefined || value === null) continue;
      out[key.toLowerCase()] = String(value);
    }
  }
  return out;
};

export const createAuthorization = (
  token: string | null | undefined,
  authorizationType?: string | null
): string | undefined => {
  if (!token) return undefined;
  return authorizationType ? `${authorizationType} ${token}` : token;
};
