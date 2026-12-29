# TenantOS Architecture & Mid-Project Security Audit (Member 1)

**Role:** Member 1 — Backend Core & Database Architect  
**Stack:** Node.js · Express 5 · Mongoose 9 · MongoDB Atlas (Database-per-Tenant)  
**Branch:** `member-1-work`

---

## Request Lifecycle & Isolation Boundary

Every tenant-scoped request passes through a strict security pipeline **before** any tenant database connection pool is opened:

```mermaid
sequenceDiagram
    participant C as Client (acme.localhost)
    participant R as requestIdMiddleware
    participant M as attachTenantMetadata
    participant L as tenantRateLimiter
    participant G as tenantBoundaryGuard
    participant U as usageLogger
    participant P as TenantConnectionManager
    participant DB as Isolated Tenant DB

    C->>R: GET /api/v1/workspace/items (Bearer JWT)
    R->>M: Attach X-Request-Id (UUID v4)
    M->>M: Parse wildcard subdomain & check Master DB cache
    alt Invalid / reserved / unknown / suspended
        M-->>C: 400 / 404 / 403 (zero tenant DB access)
    end
    M->>L: Enforce plan-tier quota per subdomain
    alt Quota exceeded
        L-->>C: 429 TENANT_RATE_LIMIT_EXCEEDED + Retry-After
    end
    L->>G: Verify JWT signature, tenantId & subdomain claims
    alt Token belongs to Tenant B
        G-->>C: 403 CROSS_TENANT_FORBIDDEN + SECURITY_AUDIT log
        Note over P,DB: Target tenant DB pool is NEVER opened
    end
    G->>U: Hook res.on("finish") in-memory hourly counter
    U->>P: Acquire/reuse isolated Mongoose pool (LRU + coalescing)
    P->>DB: Query tenantos_tenant_acme only
    DB-->>C: 200 OK (isolated tenant data)
```

---

## Database-per-Tenant vs Shared-DB `companyId`

| Property | Shared DB (`companyId` field) | TenantOS (Member 1 — DB-per-Tenant) |
| --- | --- | --- |
| Isolation guarantee | Relies on every query remembering `where companyId = ?` | Hard physical database boundary per tenant |
| Cross-tenant JWT attack | Risks leakage if controller skips filter | Blocked at `tenantBoundaryGuard` (`403`) **before** pool lookup |
| Master DB protection | Same DB as customer data | Dedicated `tenantos_master` DB; guard refuses matching `dbName` |
| Connection scaling | Single pool | Dynamic LRU pool + single-flight coalescing + idle TTL cleanup |
| Multi-workspace users | Often breaks if `email` is globally unique | Each tenant workspace owns its isolated `users` collection |
| Custom enterprise DBs | Not supported | Optional `encryptedDbUri` (AES-256-GCM, `select: false`) |
| Offboarding (SOC2/GDPR) | Soft-delete flags across every table | One call suspends access, evicts pool & preserves DB |

---

## Member 1 Rubric Coverage

### Week 1–2 Focus (Mid-Project Review) — Complete
- [x] **Express wildcard subdomains (`*.localhost`)** — `src/utils/subdomain.js`, `src/middleware/tenantResolver.js` (blocks reserved, nested, invalid labels; dev header fallback blocked in production)
- [x] **Master DB mapping subdomains → tenant DB URLs** — `src/models/master/Tenant.js`, `src/utils/mongoUri.js` (Atlas `mongodb+srv://` & replica-set safe), `src/utils/crypto.js` (AES-256-GCM)
- [x] **Dynamic Mongoose connection switcher** — `src/db/connectionManager.js` (LRU eviction, single-flight coalescing, idle TTL cleanup, Master DB guard)
- [x] **Week 2 Security Audit** — `src/middleware/tenantBoundaryGuard.js`, `scripts/securityAudit.js` (`7/7` HTTP checks passing)

### Week 3–4 Focus (Final Review) — Implemented Ahead of Schedule
- [x] **API usage logging middleware & billing pipeline** — `src/middleware/usageLogger.js`, `src/services/usageService.js` (`bulkWrite $inc` hourly buckets, `$group` `/totals` aggregation pipeline, idempotent `/ack` for Stripe cron)
- [x] **Connection cleanup, caching & hardening** — `src/db/tenantCache.js`, `src/middleware/tenantRateLimiter.js`, `src/middleware/requestId.js`, `validateConfig()`, `/health/live`, `/health/ready`, soft offboarding & reactivation

---

## Mid-Project Review Quick Verification

```powershell
# 1. Run full automated unit & isolation test suite (no Atlas required)
npm test

# 2. Run official Week 2 Security Audit proof (offline isolated mode)
npm run audit

# 3. Validate local .env and check MongoDB DNS reachability (never prints passwords)
npm run check:env
```

### Verified Audit Checks (`npm run audit`)
| Scenario | Expected | Result |
| --- | --- | --- |
| Tenant A JWT → `acme.localhost` | `200 OK` | PASS |
| Tenant B JWT → `globex.localhost` | `200 OK` | PASS |
| Tenant A JWT → `globex.localhost` | `403 CROSS_TENANT_FORBIDDEN` | PASS |
| Tenant B JWT → `acme.localhost` | `403 CROSS_TENANT_FORBIDDEN` | PASS |
| JWT missing `tenantId` claim | `403 TENANT_CLAIM_REQUIRED` | PASS |
| JWT with mismatched `tenantId` / `subdomain` | `403 CROSS_TENANT_FORBIDDEN` | PASS |
| Unauthenticated request to workspace | `401 AUTH_TOKEN_REQUIRED` | PASS |
