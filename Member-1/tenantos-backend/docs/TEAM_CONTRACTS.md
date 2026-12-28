# TenantOS Integration Contracts (Member 1 → Members 2, 3, 4)

This document defines the exact contracts exposed by **Member 1 (Backend Core & Database Architect)** so the rest of the team can integrate cleanly without modifying core multi-tenancy plumbing.

---

## Member 2 — Backend Security & Billing Engineer

### 1. Required JWT Claims
Member 1's `tenantBoundaryGuard` verifies every Bearer JWT using the shared `JWT_SECRET` env var. Sign user tokens with:

```json
{
  "sub": "<userId>",
  "tenantId": "<req.tenant.id>",
  "subdomain": "<req.tenant.subdomain>",
  "role": "admin",
  "permissions": ["billing:edit", "users:invite"]
}
```

- Missing `tenantId` → blocked with `403 TENANT_CLAIM_REQUIRED`.
- Mismatched `tenantId` or `subdomain` → blocked with `403 CROSS_TENANT_FORBIDDEN` and logged under `SECURITY_AUDIT / CROSS_TENANT_ACCESS_BLOCKED` before any tenant DB pool is opened.

### 2. Request Context Properties Available to RBAC Middleware
After `attachTenantMetadata`, `requireBoundaryGuard`, and `attachTenantConnection` run:
- `req.tenant` (frozen safe snapshot): `{ id, name, subdomain, dbName, status, plan, branding, featureFlags }`
- `req.auth` (frozen): `{ userId, tenantId, subdomain, role, permissions }`
- `req.tenantConnection`: dedicated Mongoose `Connection` bound strictly to that tenant's database.
- `req.getTenantModel(modelName, schema)`: compiles or reuses a Mongoose model bound to **that tenant's connection** (never use global `mongoose.model(...)`!).

### 3. Metered Billing Usage Feed (Stripe Cron)
- **List unsynced hourly buckets:** `GET /api/v1/admin/usage?unsyncedOnly=true&from=<iso>&to=<iso>` (header `x-internal-admin-key`).
- **Aggregated per-tenant totals:** `GET /api/v1/admin/usage/totals?unsyncedOnly=true&from=<iso>&to=<iso>` (returns `totalRequests`, `avgResponseTimeMs`, `errorRate`, `firstWindow`, `lastWindow` via MongoDB aggregation pipeline).
- **Acknowledge synced buckets (idempotent):**
  ```http
  POST /api/v1/admin/usage/ack
  x-internal-admin-key: <key>
  Content-Type: application/json

  { "bucketIds": ["6600...0001", "6600...0002"] }
  ```
- **Force buffer flush:** `POST /api/v1/admin/usage/flush`.
- **Master DB collection:** `tenantusagesummaries` (schema in `src/models/master/TenantUsageSummary.js`):
  - Unique key: `{ subdomain, windowStart }` (UTC hour bucket)
  - Counters: `requestCount`, `status2xx`, `status4xx`, `status5xx`, `totalResponseTimeMs`
  - Sync tracking fields ready for your cron: `syncedToBilling` (Boolean), `syncedAt` (Date | null).

---

## Member 3 — Frontend Architect & White-Labeling

### Wildcard Branding Endpoint
Call on app startup after parsing `window.location.host`:
```http
GET /api/v1/tenant/config
```
(No auth required; CORS automatically allows `http://*.localhost:*` in development.)

**Response (`200 OK`):**
```json
{
  "success": true,
  "data": {
    "tenantId": "660000000000000000000001",
    "name": "Acme Corporation",
    "subdomain": "acme",
    "status": "active",
    "branding": {
      "displayName": "Acme Workspace",
      "primaryColor": "#2563eb",
      "secondaryColor": "#0f172a",
      "logoUrl": "https://placehold.co/160x40/2563eb/ffffff?text=ACME",
      "faviconUrl": ""
    },
    "featureFlags": {
      "billingEnabled": true,
      "auditLogsEnabled": true,
      "ssoEnabled": false
    }
  }
}
```

### Error Codes Your Interceptor Should Handle
- `401 AUTH_TOKEN_REQUIRED` / `AUTH_TOKEN_EXPIRED` / `AUTH_TOKEN_INVALID` → redirect to login
- `403 CROSS_TENANT_FORBIDDEN` → clear token & warn user they attempted to access another workspace
- `403 TENANT_SUSPENDED` → show workspace suspended screen
- `404 TENANT_NOT_FOUND` → show workspace not found screen

---

## Member 4 — Frontend Admin & RBAC UI

- Use `featureFlags` returned from `GET /api/v1/tenant/config` to toggle modules/UI sections dynamically.
- To update a tenant's branding or feature flags via backend admin routes:
  ```http
  PATCH /api/v1/master/tenants/:subdomain
  x-internal-admin-key: <key>
  Content-Type: application/json

  {
    "branding": { "primaryColor": "#7c3aed", "displayName": "New Brand" },
    "featureFlags": { "ssoEnabled": true }
  }
  ```
  Updating a tenant automatically invalidates the short-TTL cache; setting `status: "suspended"` immediately closes and evicts its active MongoDB connection pool.
