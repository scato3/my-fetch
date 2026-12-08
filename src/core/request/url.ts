import type { Query, QueryValue } from "../../types";
import { isAbsoluteUrl } from "../../utils/origin";

// Same encoding as before (query-string "strict"): spaces -> %20, !'()* escaped.
const encode = (v: string) =>
  encodeURIComponent(v).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

const serialize = (v: QueryValue): string | null => {
  if (v === null || v === undefined || v === "") return null;
  if (v instanceof Date) return v.toISOString();
  return String(v);
};

export const stringifyQuery = (query: Query): string => {
  const parts: string[] = [];
  for (const key of Object.keys(query)) {
    const raw = query[key];
    const values = Array.isArray(raw) ? raw : [raw];
    for (const value of values) {
      const s = serialize(value);
      if (s !== null) parts.push(`${encode(key)}=${encode(s)}`);
    }
  }
  return parts.join("&");
};

export const createUrl = (url: string, query?: Query, baseUrl?: string): string => {
  let full =
    isAbsoluteUrl(url) || !baseUrl
      ? url
      : `${baseUrl.replace(/\/+$/, "")}/${url.replace(/^\/+/, "")}`;

  const qs = query ? stringifyQuery(query) : "";
  if (!qs) return full;

  const hashIndex = full.indexOf("#");
  const hash = hashIndex >= 0 ? full.slice(hashIndex) : "";
  if (hashIndex >= 0) full = full.slice(0, hashIndex);

  const sep = !full.includes("?") ? "?" : /[?&]$/.test(full) ? "" : "&";
  return `${full}${sep}${qs}${hash}`;
};
