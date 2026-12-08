const has = (name: string): boolean => typeof (globalThis as Record<string, unknown>)[name] === "function";

export const isStream = (body: unknown): boolean =>
  has("ReadableStream") && body instanceof ReadableStream;

/** Values fetch can send as they are. */
const isBodyInit = (body: unknown): body is BodyInit =>
  typeof body === "string" ||
  (has("FormData") && body instanceof FormData) ||
  (has("Blob") && body instanceof Blob) ||
  (has("URLSearchParams") && body instanceof URLSearchParams) ||
  body instanceof ArrayBuffer ||
  ArrayBuffer.isView(body) ||
  isStream(body);

export interface SerializedBody {
  body?: BodyInit;
  contentType?: string;
}

/**
 * undefined/null -> no body. BodyInit values -> as-is (fetch sets Content-Type,
 * e.g. the multipart boundary for FormData). Everything else -> JSON.
 */
export const serializeBody = (body: unknown): SerializedBody => {
  if (body === undefined || body === null) return {};
  if (isBodyInit(body)) return { body };
  return { body: JSON.stringify(body), contentType: "application/json" };
};
