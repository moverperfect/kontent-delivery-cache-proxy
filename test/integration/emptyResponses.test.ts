import type { FastifyInstance } from "fastify";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  bootstrapIntegrationServer,
  disposeIntegrationServer,
  kontentListJson,
} from "./helpers/integrationSetup.js";

describe("empty item responses", () => {
  let app: FastifyInstance;
  let cacheDir: string;

  afterEach(async () => {
    await disposeIntegrationServer(app, cacheDir);
  });

  it.each(["GET", "HEAD"] as const)("%s fetches a newly published single item after a 404, even with legacy negative caching enabled", async (method) => {
    let status = 404;
    let body = JSON.stringify({ message: "Item not found", error_code: 100 });
    const fetchMock = vi.fn(async () => new Response(body, {
      status,
      headers: { "content-type": "application/json" },
    }));
    ({ app, cacheDir } = await bootstrapIntegrationServer({
      fetchMock,
      env: { CACHE_404_RESPONSES: "true" },
    }));
    const url = "/delivery/prod/items/new_garden";
    const missing = await app.inject({ method, url });
    expect(missing.statusCode).toBe(404);
    expect(missing.body).toBe(method === "HEAD" ? "" : body);

    status = 200;
    body = JSON.stringify({ item: { system: { codename: "new_garden", type: "venue_article" }, elements: {} } });
    const published = await app.inject({ method, url });
    expect(published.statusCode).toBe(200);
    expect(published.body).toBe(method === "HEAD" ? "" : body);
    const cached = await app.inject({ method, url });
    expect(cached.headers["x-kontent-proxy-cache"]).toBe("HIT");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["empty listing", kontentListJson([])],
    ["empty body", ""],
    ["null response", "null"],
    ["empty object", "{}"],
    ["empty array", "[]"],
    ["missing item", '{"item":null,"modular_content":{}}'],
  ])("fetches newly published items after %s, then caches them", async (_name, emptyBody) => {
    let body = emptyBody;
    const fetchMock = vi.fn(async () => new Response(body, {
      headers: { "content-type": "application/json" },
    }));
    ({ app, cacheDir } = await bootstrapIntegrationServer({ fetchMock }));
    const url = "/delivery/prod/items?system.type=venue_article";

    const empty = await app.inject({ method: "GET", url });
    expect(empty.statusCode).toBe(200);
    expect(empty.body).toBe(body);

    body = kontentListJson([{ codename: "new_garden", type: "venue_article" }]);
    const published = await app.inject({ method: "GET", url });
    expect(published.body).toBe(body);
    expect(published.headers["x-kontent-proxy-cache"]).toBe("MISS");

    const cached = await app.inject({ method: "GET", url });
    expect(cached.body).toBe(body);
    expect(cached.headers["x-kontent-proxy-cache"]).toBe("HIT");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not refill a purged cache with an empty warm response", async () => {
    let body = kontentListJson([{ codename: "garden", type: "venue_article" }]);
    const fetchMock = vi.fn(async () => new Response(body, {
      headers: { "content-type": "application/json" },
    }));
    ({ app, cacheDir } = await bootstrapIntegrationServer({
      fetchMock,
      env: { ENABLE_WARM_ENDPOINT: "true" },
    }));
    const url = "/delivery/prod/items?system.type=venue_article";
    await app.inject({ method: "GET", url });

    body = kontentListJson([]);
    const purge = await app.inject({
      method: "POST",
      url: "/internal/purge",
      headers: { authorization: "Bearer test-secret" },
      payload: { dependencies: ["item:garden"], mode: "delete-and-warm" },
    });
    expect(purge.statusCode).toBe(200);
    expect(purge.json()).toMatchObject({ warmed: [], errors: [] });
    expect(purge.json().deleted).toHaveLength(1);

    body = kontentListJson([{ codename: "new_garden", type: "venue_article" }]);
    const published = await app.inject({ method: "GET", url });
    expect(published.body).toBe(body);
    expect(published.headers["x-kontent-proxy-cache"]).toBe("MISS");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it.each([
    { state: "fresh", method: "GET", status: 200 },
    { state: "stale", method: "GET", status: 200 },
    { state: "fresh", method: "GET", status: 404 },
    { state: "fresh", method: "HEAD", status: 404 },
    { state: "stale", method: "HEAD", status: 404 },
  ] as const)("ignores a legacy $state $method empty/negative entry ($status)", async ({ state, method, status }) => {
    const body = kontentListJson([{ codename: "garden", type: "venue_article" }]);
    const fetchMock = vi.fn(async () => new Response(body, {
      headers: { "content-type": "application/json" },
    }));
    ({ app, cacheDir } = await bootstrapIntegrationServer({
      fetchMock,
      env: { DEBUG_HEADERS: "true", UPSTREAM_RETRY_COUNT: "0" },
    }));
    const url = "/delivery/prod/items";
    const first = await app.inject({ method, url });
    const key = String(first.headers["x-kontent-proxy-cache-key"]);
    const inspection = await app.inject({
      method: "GET",
      url: `/internal/cache/${key}/meta`,
      headers: { authorization: "Bearer test-secret" },
    });
    // Simulate an empty entry persisted by the previous version.
    const meta = inspection.json();
    meta.status = status;
    await writeFile(join(cacheDir, meta.bodyFile), status === 404 ? '{"message":"Not found"}' : kontentListJson([]));
    if (state === "stale") {
      meta.expiresAt = new Date(0).toISOString();
      fetchMock.mockImplementation(async () => { throw new Error("upstream offline"); });
    }
    await writeFile(join(cacheDir, "objects", key.slice(0, 2), `${key}.meta.json`), JSON.stringify(meta));

    const response = await app.inject({ method, url });
    expect(response.headers["x-kontent-proxy-cache"]).toBe("MISS");
    if (state === "fresh") {
      expect(response.statusCode).toBe(200);
      expect(response.body).toBe(method === "HEAD" ? "" : body);
    }
    else expect(response.statusCode).toBe(502);
  });

  it("returns an empty upstream result instead of treating it as a stale-if-error failure", async () => {
    let body = kontentListJson([{ codename: "garden", type: "venue_article" }]);
    const fetchMock = vi.fn(async () => new Response(body, {
      headers: { "content-type": "application/json" },
    }));
    ({ app, cacheDir } = await bootstrapIntegrationServer({
      fetchMock,
      env: { CACHE_DEFAULT_TTL_SECONDS: "0" },
    }));
    const url = "/delivery/prod/items";
    await app.inject({ method: "GET", url });
    body = kontentListJson([]);
    const empty = await app.inject({ method: "GET", url });
    expect(empty.body).toBe(body);
    expect(empty.headers["x-kontent-proxy-cache"]).toBe("MISS");
  });
});
