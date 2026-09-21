const DEFAULT_CACHEABLE_STATUS = new Set([200, 203, 300, 301]);

export function isBodyCacheable(body: unknown): boolean {
  if (typeof body !== "object" || body === null) return false;
  if (Array.isArray(body)) return body.length > 0;
  if (Object.keys(body).length === 0) return false;
  if ("items" in body) return Array.isArray(body.items) && body.items.length > 0;
  if ("item" in body) {
    return typeof body.item === "object" && body.item !== null &&
      Object.keys(body.item).length > 0;
  }
  return true;
}

export function isMethodCacheable(method: string): boolean {
  const m = method.toUpperCase();
  return m === "GET" || m === "HEAD";
}

export function isStatusCacheable(status: number): boolean {
  return DEFAULT_CACHEABLE_STATUS.has(status);
}

export function isContentTypeSupported(
  contentType: string | undefined,
  method?: string,
): boolean {
  if ((method ?? "").toUpperCase() === "HEAD") return true;
  if (!contentType) return false;
  const ct = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
  return ct === "application/json" || ct === "application/hal+json";
}
