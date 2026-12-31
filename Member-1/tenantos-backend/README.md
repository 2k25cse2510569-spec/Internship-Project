# TenantOS — Backend Core & Database Architecture (Member 1)

Isolated, enterprise-grade **Database-per-Tenant** backend core built in Node.js, Express 5, and Mongoose 9 for **Project 2: TenantOS (Multi-Tenant B2B SaaS Architecture)**.

> **Scope:** Member 1 only — Multi-tenancy, wildcard subdomain resolution (`*.localhost`), Master DB registry, dynamic Mongoose connection pooling (LRU + idle TTL cleanup + single-flight coalescing), Week 2 Security Audit guard & proof, and Week 3–4 buffered API usage logging.
>
> Your existing files in `Member-1/` (login/registration pages and `Member-1/server/`) are preserved untouched.

---

## Architecture Overview

```
Request (acme.localhost:5000)
  │
  ▼
1. attachTenantMetadata   → Extracts subdomain from Host, queries Master DB via short-TTL cache.
                            Rejects invalid/reserved subdomains (400), unknown (404), suspended (403).
                            Does NOT open any tenant DB connection yet.
  │
  ▼
2. tenantBoundaryGuard    → Verifies Bearer JWT signature & checks decoded.tenantId === req.tenant.id
                            (plus decoded.subdomain match if present).
                            Blocks cross-tenant attacks (Tenant A JWT → Tenant B host) with
                            403 CROSS_TENANT_FORBIDDEN BEFORE touching Tenant B's DB pool.
  │
  ▼
3. usageLogger            → Records request count / status bucket / latency in memory on res.finish
                            and periodically flushes hourly buckets via bulkWrite $inc to Master DB.
  │
  ▼
4. attachTenantConnection → Acquires isolated Mongoose connection pool bound strictly to
                            tenantos_tenant_acme (LRU cache, idle TTL, never touches Master DB).
```

---

## Setup with MongoDB Atlas & Compass

1. **Install dependencies:**
   ```powershell
   cd Member-1/tenantos-backend
   npm install
   ```

2. **Create `.env` from `.env.example`:**
   ```powershell
   Copy-Item .env.example .env
   ```

3. **Configure MongoDB Atlas URI in `.env`:**
   Copy your connection string from MongoDB Atlas (the same one you use in MongoDB Compass) and set `MASTER_DB_URI` to point to `tenantos_master`:
   ```env
   MASTER_DB_URI=mongodb+srv://<username>:<password>@<cluster>.mongodb.net/tenantos_master?retryWrites=true&w=majority&appName=TenantOS
   JWT_SECRET=<generate-a-long-random-secret>
   INTERNAL_ADMIN_KEY=<generate-an-internal-admin-key>
   ```
   > **How Database-per-Tenant works on Atlas:** `src/utils/mongoUri.js` swaps *only* the database name segment (preserving your Atlas credentials and `?retryWrites=true&w=majority` options).
   > Make sure your Atlas database user has `readWriteAnyDatabase` (or `atlasAdmin`) on the cluster so it can create `tenantos_tenant_acme` and `tenantos_tenant_globex`.

   Generate secrets quickly with:
   ```powershell
   node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
   ```

4. **Seed two isolated demo tenants (`acme` and `globex`):**
   ```powershell
   npm run seed
   ```
   Refresh **MongoDB Compass** — you will see three separate databases:
   - `tenantos_master` (collection: `tenants`)
   - `tenantos_tenant_acme` (collection: `workspaceitems` — Acme's private data)
   - `tenantos_tenant_globex` (collection: `workspaceitems` — Globex's private data)

5. **Run the server:**
   ```powershell
   npm run dev
   ```

---

## Verification & Week 2 Security Audit

- **Run unit & isolation tests (no Atlas required):**
  ```powershell
  npm test
  ```
- **Run Week 2 Security Audit (offline isolated HTTP proof):**
  ```powershell
  npm run audit
  ```
- **Run Week 2 Security Audit against your live running server + Atlas:**
  ```powershell
  node scripts/securityAudit.js --live
  ```

---

## API Endpoints

| Method | Path | Protection | Purpose |
| --- | --- | --- | --- |
| `GET` | `/health` | Public | Summary check + Master DB & pool counts |
| `GET` | `/health/live` | Public | Lightweight process liveness probe (zero DB calls) |
| `GET` | `/health/ready` | Public | Readiness probe (`503` if Master DB down or shutting down) |
| `GET` | `/health/pool` | `x-internal-admin-key` | Pool stats, LRU evictions, cache hit rate, rate limiter & usage buffer |
| `GET` | `/api/v1/tenant/config` | Wildcard subdomain | Public tenant branding & feature flags (**Member 3**) |
| `GET` | `/api/v1/master/tenants` | `x-internal-admin-key` | List all tenants in Master DB |
| `POST` | `/api/v1/master/tenants` | `x-internal-admin-key` | Provision a new tenant in Master DB |
| `GET` | `/api/v1/master/tenants/:subdomain` | `x-internal-admin-key` | Get safe tenant snapshot by subdomain |
| `PATCH` | `/api/v1/master/tenants/:subdomain` | `x-internal-admin-key` | Update plan/branding/status (auto-evicts pool if suspended) |
| `DELETE` | `/api/v1/master/tenants/:subdomain` | `x-internal-admin-key` | Soft-offboard tenant (suspends, evicts pool, preserves DB) |
| `POST` | `/api/v1/master/tenants/:subdomain/reactivate` | `x-internal-admin-key` | Reactivate a suspended/offboarded tenant |
| `POST` | `/api/v1/master/tenants/:subdomain/evict` | `x-internal-admin-key` | Force-close a tenant's DB pool & clear its cache (no suspension) |
| `POST` | `/api/v1/master/cache/clear` | `x-internal-admin-key` | Flush all cached tenant metadata entries |
| `GET` | `/api/v1/workspace/context` | Subdomain + Bearer JWT | Confirms resolved tenant, JWT context & active DB name |
| `GET` | `/api/v1/workspace/items` | Subdomain + Bearer JWT | Lists isolated items from tenant's own database |
| `POST` | `/api/v1/workspace/items` | Subdomain + Bearer JWT | Creates an item in tenant's own database |
| `DELETE` | `/api/v1/workspace/items/:id` | Subdomain + Bearer JWT | Deletes an item from tenant's own database |
| `GET` | `/api/v1/admin/usage` | `x-internal-admin-key` | Hourly usage buckets (`?subdomain=&from=&to=&unsyncedOnly=true`) (**Member 2**) |
| `GET` | `/api/v1/admin/usage/totals` | `x-internal-admin-key` | Aggregated per-tenant billing totals (`$group` pipeline, avg latency & error rate) |
| `POST` | `/api/v1/admin/usage/ack` | `x-internal-admin-key` | Idempotently mark usage buckets as synced to Stripe billing |
| `POST` | `/api/v1/admin/usage/flush` | `x-internal-admin-key` | Force flush in-memory usage buffer to Master DB |

> **Built-in hardening:** Every response includes `X-Request-Id` for log/audit correlation, startup validates environment settings (`validateConfig`), `lastAccessedAt` updates are debounced per tenant, and tenant routes apply plan-aware noisy-neighbor rate limiting (`RATE_LIMIT_*` env vars).

### Quick Manual Tests (`*.localhost`)

```powershell
# Wildcard subdomain branding (Acme vs Globex)
curl -H "Host: acme.localhost:5000" http://127.0.0.1:5000/api/v1/tenant/config
curl -H "Host: globex.localhost:5000" http://127.0.0.1:5000/api/v1/tenant/config

# Dev header fallback (when ALLOW_TENANT_HEADER=true)
curl -H "x-tenant-subdomain: acme" http://localhost:5000/api/v1/tenant/config
```

For full integration contracts for Members 2, 3, and 4, see [TEAM_CONTRACTS.md](./docs/TEAM_CONTRACTS.md).

---

## Optional: Bring-Your-Own-Cluster Encryption

Enterprise tenants can optionally store a custom per-tenant MongoDB URI (`customDbUri` on `POST /api/v1/master/tenants`). When `ENCRYPTION_KEY` (64 hex chars / 32 bytes) is set in `.env`, the URI is encrypted at rest in Master DB using **AES-256-GCM** (`v1:<iv>:<authTag>:<ciphertext>`), marked `select: false`, and never exposed on `req.tenant` or any API response.
