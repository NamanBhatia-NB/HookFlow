# HookFlow

A production-style **Webhook Delivery and Monitoring Platform** built with **Node.js (LTS)**, **TypeScript**, **Express.js**, **PostgreSQL**, **Prisma ORM**, **Redis**, and **BullMQ**.

HookFlow decouples webhook ingestion from outbound HTTP delivery using PostgreSQL for durable state and idempotency, Redis + BullMQ for asynchronous delivery scheduling and exponential backoff retries, AES-256-GCM encryption for signing secrets at rest, HMAC-SHA256 payload signatures, and multi-layer SSRF protection.

---

## Architecture

```
                     +-------------------+
                     |  Client / System  |
                     +---------+---------+
                               |
               POST /api/v1/events (API Key / JWT)
                               |
                               v
+--------------------------------------------------------------+
|                 HookFlow Express API Server                  |
|                        (src/server.ts)                       |
|  - Zod validation, rate limiting, body size limits           |
|  - Transactional Event + Delivery creation + idempotency     |
|  - Enqueues delivery jobs into BullMQ                        |
+----------------------+-----------------------+---------------+
                       |                       |
                       v                       v
            +----------+---------+   +---------+----------+
            | PostgreSQL (Prisma)|   |  Redis (BullMQ)    |
            | - users            |   |  - webhook queue   |
            | - api_keys         |   |  - delayed retries |
            | - webhook_endpoints|   +---------+----------+
            | - events           |             |
            | - deliveries       |             |
            | - delivery_attempts|             v
            +----------+---------+   +---------+---------------+
                       ^             | HookFlow Delivery Worker|
                       |             |     (src/worker.ts)     |
                       +-------------+ - Claims & locks job    |
                                     | - SSRF-safe DNS lookup  |
                                     | - Signs HMAC-SHA256     |
                                     | - HTTP POST + timeout   |
                                     | - Records attempts      |
                                     +------------+------------+
                                                  |
                                                  v
                                     +------------+------------+
                                     | Registered Webhook URLs |
                                     +-------------------------+
```

---

## Features

- **Authentication & Multi-Tenant Isolation**
  - User registration and login (`bcryptjs` password hashing + JWT).
  - Scoped API key creation, listing, and revocation (`hf_live_...`, stored only as SHA-256 hashes).
  - Supports `X-API-Key: <key>` and `Authorization: Bearer <token|api_key>`.
  - Strict ownership enforcement on all endpoints, events, deliveries, attempts, API keys, and analytics.
- **Webhook Endpoint Management**
  - Register, view, update, enable, disable, and delete webhook endpoints.
  - Subscribe to exact event types (e.g., `order.created`) or wildcard (`*`).
  - Automatic unique signing secret generation (`whsec_...`) encrypted at rest with AES-256-GCM and displayed only once on creation or rotation.
- **Event Publishing & Idempotency**
  - `POST /api/v1/events` validates payloads with Zod, persists events and matching active endpoint deliveries in a PostgreSQL transaction, enqueues BullMQ jobs, and returns `202 Accepted`.
  - Concurrency-safe idempotency via `(user_id, idempotency_key)` unique constraint and canonical request hashing (`409 Conflict` if reused with a different payload).
- **Asynchronous Delivery Worker**
  - Runs as an independent Node.js process (`src/worker.ts`) with graceful shutdown.
  - Sends HTTP POST payloads containing event ID, delivery ID, event type, timestamp, and payload.
  - Signs every delivery using HMAC-SHA256 (`X-HookFlow-Signature: t=<timestamp>,v1=<hex>`).
  - Records HTTP response codes, response body excerpts, duration (`ms`), and error classifications.
  - Protects against duplicate execution via row-level `FOR UPDATE` locking and terminal state guards.
- **Configurable Retries & Manual Retry**
  - Exponential backoff (`WEBHOOK_RETRY_BASE_DELAY_MS * 2^(attempt-1)` capped at `WEBHOOK_RETRY_MAX_DELAY_MS`).
  - Retries on network errors, timeouts, HTTP `429`, and `5xx`.
  - Immediately marks ordinary `4xx` responses and `3xx` redirects as permanently `FAILED` without retrying.
  - Supports manual retry via `POST /api/v1/deliveries/:id/retry` for failed deliveries.
- **Delivery History & Analytics**
  - Filter deliveries by `status`, `endpoint_id`, or `event_id` with pagination.
  - Inspect full delivery details and per-attempt timelines.
  - Database-aggregated analytics (`total_events`, `successful_deliveries`, `failed_deliveries`, `pending_deliveries`, `success_percentage`, `average_delivery_duration_ms`).
- **Security Hardening**
  - Helmet security headers, configurable CORS, rate limiting, and JSON payload size limits.
  - SSRF protection blocking loopback, RFC 1918 private ranges, CGNAT, link-local / cloud metadata (`169.254.169.254`), IPv6 ULA/link-local, IPv4-mapped IPv6, and `.internal`/`.local` hosts.
  - Connection-time DNS revalidation via custom `net.LookupFunction` to mitigate DNS rebinding, plus redirect blocking.
  - Localhost targets are allowed **only** when `ALLOW_LOCALHOST_WEBHOOKS=true` AND `NODE_ENV` is `development` or `test`.

---

## Project Structure

```text
HookFlow/
├── prisma/
│   ├── migrations/              # Prisma SQL migrations
│   ├── schema.prisma            # PostgreSQL schema (User, ApiKey, WebhookEndpoint, Event, Delivery, DeliveryAttempt)
│   └── seed.ts                  # Demo seed script
├── src/
│   ├── config/                  # Environment validation, Pino logger, Prisma & Redis clients
│   ├── controllers/             # Express route handlers
│   ├── dev/                     # Local mock webhook receiver CLI tool
│   ├── middleware/              # Auth, Zod validation, rate limiter, secure error handler
│   ├── queues/                  # BullMQ queue producer and backoff calculation
│   ├── repositories/            # Prisma queries, transactions, aggregations
│   ├── routes/                  # Modular /api/v1 Express routers
│   ├── services/                # Business logic and SSRF-safe HTTP webhook sender
│   ├── types/                   # Shared TypeScript interfaces
│   ├── utils/                   # Crypto, HMAC, SSRF validator, error classes
│   ├── validators/              # Zod schemas
│   ├── workers/                 # BullMQ worker processor
│   ├── app.ts                   # Express application factory
│   ├── server.ts                # API server entrypoint
│   └── worker.ts                # Background worker entrypoint
├── tests/
│   ├── helpers/                 # DB/queue reset & mock HTTP webhook receiver
│   ├── integration/             # End-to-end Supertest + Postgres + Redis + BullMQ tests
│   └── unit/                    # Crypto, SSRF, and retry unit tests
├── frontend/                    # Optional standalone React + Vite monitoring dashboard
├── docker-compose.yml           # Local PostgreSQL 16 + Redis 7
├── .env.example                 # Example environment configuration
└── package.json
```

---

## Local Setup

### Prerequisites

- Node.js LTS (v20+ recommended; verified on Node v24.18.0)
- PostgreSQL 16+ and Redis 7+ (via Docker Compose or local installation)

### 1. Configure Environment & Dependencies

```bash
npm install
cp .env.example .env
```

Update `.env` secrets if needed (note: `WEBHOOK_SECRET_ENCRYPTION_KEY` must be a 64-character hex string representing 32 bytes).

### 2. Start Infrastructure (PostgreSQL & Redis)

Using Docker Compose:

```bash
docker compose up -d
```

### 3. Run Prisma Migrations & Generate Client

```bash
npm run prisma:generate
npx prisma migrate deploy
```

Optional seed script (creates `demo@hookflow.dev` / `DemoPass123!`, a demo API key, and a local endpoint):

```bash
npm run prisma:seed
```

### 4. Start the API Server and Worker Independently

Run each process in its own terminal:

**Terminal 1 — Express API Server:**
```bash
npm run dev:api
```

**Terminal 2 — BullMQ Delivery Worker:**
```bash
npm run dev:worker
```

**Terminal 3 (Optional) — Local Mock Webhook Receiver (listens on port 4001):**
```bash
npm run dev:receiver
```

For production builds:

```bash
npm run build
npm run start:api
npm run start:worker
```

### 5. Free Cloud Deployment

Because HookFlow runs an API server, a BullMQ worker, PostgreSQL, and Redis, you can deploy the entire stack at **$0/month** using two patterns:

#### Pattern A — Separate API & Worker Services (Railway Free Plan)
- Push this repository to GitHub.
- Create a project on **Railway** (uses [railway.json](railway.json) and [Dockerfile](Dockerfile)) with:
  1. **PostgreSQL** service (injects `DATABASE_URL`)
  2. **Redis** service (injects `REDIS_URL`)
  3. **API Service** (`npm run start:api` / default `Dockerfile` CMD)
  4. **Worker Service** (override start command to `node dist/worker.js`)

#### Pattern B — Single Container + Managed Free DBs (No Credit Card, $0/mo)
- **PostgreSQL**: **Neon** Free Tier (1 GB storage, never expires, no credit card).
- **Redis**: **Redis Cloud** Free Tier (30 MB, no credit card; note BullMQ job payloads store only `{ deliveryId }` so Redis memory usage stays tiny).
- **Backend (API + Worker)**: **Render** Free Web Service using [render.yaml](render.yaml) (`npm run start:combined`, which launches `dist/server.js` and `dist/worker.js` as separate child OS processes inside the container) — or **Koyeb Eco** / **Hugging Face Spaces (Docker)** using `node dist/combined.js`.
- **Frontend**: Deploy `frontend/` to **Netlify**, **Vercel**, or **Cloudflare Pages** (build command: `npm run build`, publish directory: `dist`, env var `VITE_API_URL=https://<your-api-url>/api/v1`), and set `CORS_ORIGIN=https://<your-frontend-url>` on the backend.

### 6. Optional Monitoring Dashboard (React + Vite)

An optional standalone React monitoring dashboard lives in `frontend/` (kept completely separate from the Node.js/Express backend):

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173` and connect using either your HookFlow email/password (e.g. `demo@hookflow.dev` / `DemoPass123!` from seed) or an API key.

---

## Testing

Ensure PostgreSQL and Redis are running and that a test database (`hookflow_test`, configured in `tests/setupEnv.ts`) exists and has migrations applied:

```bash
# Apply migrations to test database (PowerShell)
$env:DATABASE_URL="postgresql://hookflow:hookflow_dev_password@localhost:5432/hookflow_test?schema=public"
npx prisma migrate deploy

# Run all unit and integration tests
npm test

# Or run separately
npm run test:unit
npm run test:integration
```

---

## Verifying Webhook Signatures

Every outbound webhook `POST` includes:

- `X-HookFlow-Event-Id`: Event UUID
- `X-HookFlow-Delivery-Id`: Delivery UUID
- `X-HookFlow-Event-Type`: Event type string
- `X-HookFlow-Timestamp`: Unix timestamp in seconds
- `X-HookFlow-Signature`: `t=<timestamp>,v1=<hmac_sha256_hex>`

To verify in Node.js:

```js
const crypto = require('crypto');

function verifyHookFlowSignature(secret, rawBody, signatureHeader) {
  const parts = Object.fromEntries(signatureHeader.split(',').map((s) => s.trim().split('=')));
  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${parts.t}.${rawBody}`, 'utf8')
    .digest('hex');

  return crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(parts.v1, 'hex'));
}
```

---

## API Reference

Base URL: `http://localhost:3000/api/v1`

Authentication headers:
- JWT: `Authorization: Bearer <access_token>`
- API Key: `X-API-Key: hf_live_...` (or `Authorization: Bearer hf_live_...`)

### Health Check

#### `GET /health`
Checks PostgreSQL and Redis connectivity.

```json
{
  "status": "ok",
  "timestamp": "2026-12-09T08:00:00.000Z",
  "checks": { "database": "up", "redis": "up" }
}
```

### Authentication & API Keys

#### `POST /api/v1/auth/register`
Creates a user account and returns a JWT access token.

```json
// Request
{ "email": "dev@example.com", "name": "Dev User", "password": "StrongPassword123!" }

// Response (201 Created)
{
  "user": { "id": "uuid", "email": "dev@example.com", "name": "Dev User", "created_at": "..." },
  "access_token": "eyJ..."
}
```

#### `POST /api/v1/auth/login`
Authenticates an existing user and returns a JWT access token (`200 OK`).

#### `GET /api/v1/auth/me`
Returns the authenticated user profile and authentication method (`jwt` or `api_key`).

#### `POST /api/v1/api-keys`
Generates a new API key (plaintext key is returned **only once**).

```json
// Request
{ "name": "Production Backend" }

// Response (201 Created)
{
  "api_key": {
    "id": "uuid",
    "name": "Production Backend",
    "key_prefix": "hf_live_9a8b7c6d",
    "last_used_at": null,
    "revoked_at": null,
    "created_at": "..."
  },
  "key": "hf_live_9a8b7c6d...",
  "notice": "Store this API key securely now. It will not be shown again."
}
```

#### `GET /api/v1/api-keys`
Lists API keys for the current user (`key_prefix` only).

#### `DELETE /api/v1/api-keys/:id`
Revokes an API key (`200 OK`).

### Webhook Endpoints

#### `POST /api/v1/webhooks`
Registers a new webhook endpoint and generates its unique signing secret (shown once).

```json
// Request
{
  "url": "http://localhost:4001/webhooks/hookflow",
  "description": "Order service consumer",
  "event_types": ["order.created", "order.updated"],
  "is_active": true
}

// Response (201 Created)
{
  "endpoint": {
    "id": "uuid",
    "url": "http://localhost:4001/webhooks/hookflow",
    "description": "Order service consumer",
    "event_types": ["order.created", "order.updated"],
    "secret_prefix": "whsec_a1b2c3d4...",
    "is_active": true,
    "created_at": "...",
    "updated_at": "..."
  },
  "signing_secret": "whsec_...",
  "notice": "Store this signing secret securely now. It will not be shown again."
}
```

#### `GET /api/v1/webhooks` | `GET /api/v1/webhooks/:id`
Lists or inspects endpoints (signing secrets are never returned).

#### `PATCH /api/v1/webhooks/:id`
Updates `url`, `description`, `event_types`, or `is_active`.

#### `POST /api/v1/webhooks/:id/enable` | `POST /api/v1/webhooks/:id/disable`
Enables or disables an endpoint.

#### `POST /api/v1/webhooks/:id/rotate-secret`
Generates a new signing secret and returns it once.

#### `DELETE /api/v1/webhooks/:id`
Deletes an endpoint (`204 No Content`).

### Events

#### `POST /api/v1/events`
Publishes an event, creates delivery records for active matching endpoints, and enqueues BullMQ delivery jobs.

```json
// Request
{
  "event_type": "order.created",
  "payload": { "order_id": "ord_12345", "amount_cents": 4900, "currency": "USD" },
  "idempotency_key": "order-12345-created"
}

// Response (202 Accepted; 200 OK on idempotent replay)
{
  "event_id": "uuid",
  "status": "accepted",
  "duplicate": false,
  "event": {
    "id": "uuid",
    "event_type": "order.created",
    "payload": { "order_id": "ord_12345", "amount_cents": 4900, "currency": "USD" },
    "idempotency_key": "order-12345-created",
    "created_at": "...",
    "deliveries": [
      {
        "id": "uuid",
        "endpoint_id": "uuid",
        "status": "PENDING",
        "max_attempts": 5,
        "created_at": "..."
      }
    ]
  }
}
```

#### `GET /api/v1/events` | `GET /api/v1/events/:id`
Lists published events (`?event_type=...&page=1&limit=20`) or views an event with its deliveries.

### Deliveries & History

#### `GET /api/v1/deliveries`
Lists deliveries with optional query filters: `status` (`PENDING`, `PROCESSING`, `RETRYING`, `SUCCEEDED`, `FAILED`), `endpoint_id`, `event_id`, `page`, `limit`.

#### `GET /api/v1/deliveries/:id`
Returns delivery details, associated event payload, endpoint metadata, and all attempts.

#### `GET /api/v1/deliveries/:id/attempts`
Returns chronological `DeliveryAttempt` records for a delivery.

#### `POST /api/v1/deliveries/:id/retry`
Schedules a manual retry (`202 Accepted`) for a `FAILED` delivery.

### Analytics

#### `GET /api/v1/analytics`
Supports optional query params `from`, `to` (ISO timestamps), and `endpoint_id`.

```json
{
  "analytics": {
    "total_events": 42,
    "total_deliveries": 50,
    "successful_deliveries": 46,
    "failed_deliveries": 3,
    "pending_deliveries": 1,
    "success_percentage": 92,
    "average_delivery_duration_ms": 38.45,
    "total_attempts": 58,
    "status_breakdown": {
      "pending": 0,
      "processing": 0,
      "retrying": 1,
      "succeeded": 46,
      "failed": 3
    }
  }
}
```

---

## Example `curl` Workflow

```bash
# 1. Register user
curl -s -X POST http://localhost:3000/api/v1/auth/register \
  -H "Content-Type: application/json" \
  -d '{"email":"alice@example.com","name":"Alice","password":"StrongPassword123!"}'

# 2. Generate API key (replace <JWT>)
curl -s -X POST http://localhost:3000/api/v1/api-keys \
  -H "Authorization: Bearer <JWT>" \
  -H "Content-Type: application/json" \
  -d '{"name":"CLI Key"}'

# 3. Register webhook endpoint (requires ALLOW_LOCALHOST_WEBHOOKS=true in dev for localhost)
curl -s -X POST http://localhost:3000/api/v1/webhooks \
  -H "X-API-Key: <API_KEY>" \
  -H "Content-Type: application/json" \
  -d '{"url":"http://localhost:4001/webhooks/hookflow","event_types":["order.created"]}'

# 4. Publish event
curl -s -X POST http://localhost:3000/api/v1/events \
  -H "X-API-Key: <API_KEY>" \
  -H "Content-Type: application/json" \
  -d '{"event_type":"order.created","payload":{"order_id":"ord_1","total":99},"idempotency_key":"evt-ord-1"}'

# 5. Check deliveries & analytics
curl -s "http://localhost:3000/api/v1/deliveries?status=SUCCEEDED" -H "X-API-Key: <API_KEY>"
curl -s "http://localhost:3000/api/v1/analytics" -H "X-API-Key: <API_KEY>"
```

---

## Known Limitations & Future Improvements

### Known Limitations
- **Event publishing enqueue atomicity**: Event and delivery rows are committed in PostgreSQL before bulk-enqueueing into Redis/BullMQ. If Redis is completely unreachable at publish time, the event/delivery rows remain `PENDING` without an automated DB-outbox sweeper re-enqueueing them.
- **Per-user rate limiting**: Rate limiting currently uses an express-rate-limit in-memory store keyed by IP rather than Redis-backed distributed rate limiting keyed by user/API key.
- **Fixed signature scheme**: Uses HMAC-SHA256 (`X-HookFlow-Signature`); rotating secrets immediately replaces the previous secret without a dual-secret grace period.

### Future Improvements
- Transactional Outbox sweeper in the worker to re-enqueue stale `PENDING` deliveries if Redis experienced transient downtime at publish time.
- Dual-secret overlap window during secret rotation so consumers can verify both old and new signatures during rollout.
- Redis-backed per-tenant rate limiting and per-endpoint concurrency / circuit breakers for persistently failing consumer URLs.
- Wildcard prefix matching (e.g., `order.*`) and dead-letter queue replay batches.
