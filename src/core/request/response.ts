import type { ResponseType } from "../../types";

const NO_BODY_STATUS = [204, 205, 304];

const parseJson = (text: string, strict: boolean): unknown => {
  if (text === "") return null;
  try {
    return JSON.parse(text);
  } catch (error) {
    if (strict) throw error;
    return text;
  }
};

/**
 * Reads the body without throwing on empty bodies. For error responses
 * (strict = false) an unparsable JSON body falls back to the raw text.
 */
export const readBody = async (
  response: Response,
  method: string,
  responseType: ResponseType,
  strict: boolean
): Promise<unknown> => {
  if (method === "HEAD" || NO_BODY_STATUS.includes(response.status)) return null;

  if (strict && responseType === "blob") return response.blob();
  if (strict && responseType === "arrayBuffer") return response.arrayBuffer();

  const text = await response.text();
  if (strict && responseType === "text") return text;
  if (strict && responseType === "json") return parseJson(text, true);

  const contentType = response.headers.get("content-type") ?? "";
  // application/json, application/problem+json, application/vnd.api+json, ...
  if (/[/+]json\b/i.test(contentType)) return parseJson(text, strict);
  return text;
};

export const errorMessage = (data: unknown, status: number): string => {
  if (data && typeof data === "object") {
    const { message, error } = data as Record<string, unknown>;
    if (typeof message === "string" && message) return message;
    if (typeof error === "string" && error) return error;
  }
  return `Request failed with status code ${status}`;
};

/** Retry-After in ms (seconds or HTTP date), or undefined. */
export const parseRetryAfter = (value: string | null): number | undefined => {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
};
