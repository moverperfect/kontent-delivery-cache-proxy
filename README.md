# Kontent.ai dependency-aware cache proxy

HTTP proxy for [Kontent.ai](https://kontent.ai) Delivery API that caches JSON responses on disk, tracks dependency keys derived from payloads and queries, and supports webhook-driven purge via authenticated internal APIs.

See `docs/product-design-document.md` for goals, security model, and cache semantics.

## Quick start

```bash
pnpm install
export PURGE_TOKEN="replace-with-long-random-secret"
export CACHE_DIR="./.cache-proxy"
pnpm run dev
```

Health:

```http
GET http://localhost:8080/healthz
```

Delivery traffic (maps to Kontent Delivery host):

```http
GET http://localhost:8080/delivery/<environmentId>/items?language=en-GB
```

Preview uses `/preview/:environmentId/*` and `KONTENT_PREVIEW_BASE_URL`.

## Configuration

Important environment variables:

| Variable | Purpose |
|----------|---------|
| `PURGE_TOKEN` | Bearer token for `/internal/*` |
| `CACHE_DIR` | Writable cache root |
| `KONTENT_DELIVERY_BASE_URL` | Default `https://deliver.kontent.ai` |
| `CACHE_DEFAULT_TTL_SECONDS` | Fresh expiry |
| `UPSTREAM_WAIT_FOR_NEW_CONTENT` | Sends `X-KC-Wait-For-Loading-New-Content` on upstream misses |
| `DEBUG_HEADERS` | Exposes `X-Kontent-Proxy-Cache-Key` when `true` |

Full list matches section 10 of the product design document.

Empty JSON bodies, empty item/listing results, and 404 responses are not cached,
including during purge-and-warm. The next request fetches upstream again.
Existing empty GET entries and cached 404s are ignored, including for stale fallback.
The former `CACHE_404_RESPONSES` setting is ignored. Successful HEAD responses
remain cacheable because HEAD has no response body by design.

## Docker

```bash
docker compose up --build
```

Set `PURGE_TOKEN` in `docker-compose.yml` (or override via env). It is required in all environments.

## Scripts

| Command | Description |
|---------|-------------|
| `pnpm run dev` | Run with `tsx` watch |
| `pnpm run build` | Compile to `dist/` |
| `pnpm start` | Run `dist/index.js` |
| `pnpm test` | Vitest unit + integration tests |
