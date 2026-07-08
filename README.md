# Program Capacity & Invoice Reservation Service

A production-shaped backend for a supply-chain-finance program: it reserves and releases
a program's credit capacity for early invoice payment, keeps capacity in sync with an
external treasury system over Kafka, and handles cross-currency invoices safely.

Built with **NestJS + TypeScript + PostgreSQL (TypeORM) + KafkaJS**. Money is stored as
**integer minor units (cents)** everywhere — never floats.

The design is organised around the four hard problems from the brief: **concurrency,
idempotency, currency rate-locking, and reconciliation conflicts**. Those decisions are
explained in [Assumptions & Trade-offs](#assumptions--trade-offs).

---

## Quick start (one command)

```bash
cp .env.example .env        # optional; compose has sane defaults baked in
docker compose up --build
```

This brings up Postgres, Kafka (KRaft mode, no Zookeeper), and the service. On boot the
service **runs migrations** and **seeds demo data** automatically, then listens on
`http://localhost:3000` (Swagger UI at `http://localhost:3000/docs`).

Then, in a second terminal, push sample treasury messages through Kafka:

```bash
npm install
npm run simulate:treasury
```

> Auth: every route requires `Authorization: Bearer <API_AUTH_TOKEN>`. The default token
> is `local-dev-secret-token`.

### Try it

```bash
TOKEN=local-dev-secret-token
USD_PROGRAM=11111111-1111-4111-8111-111111111111
EUR_INVOICE=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa

# Current capacity
curl -s localhost:3000/api/v1/programs/$USD_PROGRAM/capacity -H "Authorization: Bearer $TOKEN"

# Reserve €10,000.00 against the USD program (converted at the locked FX rate)
curl -s -X POST localhost:3000/api/v1/reservations \
  -H "Authorization: Bearer $TOKEN" \
  -H "Idempotency-Key: demo-key-1" \
  -H "Content-Type: application/json" \
  -d "{\"programId\":\"$USD_PROGRAM\",\"invoiceId\":\"$EUR_INVOICE\",\"amount\":1000000,\"currency\":\"EUR\"}"

# Release it (idempotent)
curl -s -X POST localhost:3000/api/v1/reservations/<RESERVATION_ID>/release -H "Authorization: Bearer $TOKEN"
```

---

## Architecture overview

```
                 ┌──────────────────────────── HTTP (Bearer auth) ───────────────────────────┐
                 │  POST /reservations        POST /reservations/:id/release                  │
                 │  GET  /reservations/:id     GET  /programs/:id/capacity                     │
                 └───────────────┬───────────────────────────────────────────────────────────┘
                                 │
        ┌────────────────────────▼─────────────────────────┐        ┌───────────────────────────┐
        │              ReservationsService                  │        │      KafkaConsumerService  │
        │  idempotency · FX rate-lock · orchestration       │        │  treasury.capacity.updated │
        └───────────────┬───────────────────────────────────┘       │  treasury.capacity.recon.  │
                        │  uses                                       └──────────────┬────────────┘
                        ▼                                                            │ routes to
              ┌──────────────────────────── CapacityService ──────────────────────────▼─────────┐
              │  atomic conditional UPDATE (no oversell) · release · treasury update ·           │
              │  reconciliation (ordering + drift) · append-only ledger (Kafka dedup)            │
              └───────────────────────────────────┬────────────────────────────────────────────┘
                                                   ▼
                                          PostgreSQL (source of truth)
   programs · invoices · reservations · capacity_ledger_entries
```

- **`capacity/`** — the core. All capacity mutations funnel through `CapacityService`, so
  the concurrency guard and the audit ledger live in exactly one place.
- **`reservations/`** — HTTP orchestration: idempotency handling, FX rate-locking, and
  wiring the atomic reserve/release into a single DB transaction.
- **`programs/`** — the capacity read endpoint.
- **`kafka/`** — consumer lifecycle + message parsing, delegating to `CapacityService`.
- **`currency/`** — injectable `ExchangeRateProvider` (mock table) + conversion helpers.
- **`auth/`** — global static-bearer-token guard.
- **`database/`** — `DataSource` + real SQL migration.

### Data model

All amounts are `BIGINT` minor units. See `src/**/**.entity.ts`.

| Table | Purpose | Notable columns |
|---|---|---|
| `programs` | credit program | `total_limit`, `reserved_amount`, `version`, `last_reconciled_seq`, `last_reconciled_at` |
| `invoices` | invoices to finance | `program_id`, `currency`, `face_amount` |
| `reservations` | reservations against capacity | `reserved_amount_program_ccy`, `fx_rate`, `status`, **unique** `idempotency_key` |
| `capacity_ledger_entries` | append-only audit + Kafka dedup | `type`, `amount_delta`, `balance_after`, **unique** `source_event_id` |

---

## API reference

All routes require `Authorization: Bearer <token>`. Full OpenAPI at `/docs`.

### `POST /api/v1/reservations`
Header: `Idempotency-Key: <string>` (required).
Body: `{ programId, invoiceId, amount, currency }` — `amount` is integer minor units of `currency`.
- `201` → the reservation (includes `reservedAmountProgramCcy` and locked `fxRate`).
- `409` → insufficient capacity.
- `400` → missing idempotency key / invalid body / invoice-program-currency mismatch.
- A retry with the same `Idempotency-Key` returns the **original** reservation (`201`), never a second reserve.

### `POST /api/v1/reservations/:id/release`
- `200` → the released reservation. Calling twice is a **no-op** (no double-credit).

### `GET /api/v1/reservations/:id`
- `200` → current reservation status.

### `GET /api/v1/programs/:id/capacity`
- `200` → `{ programId, currency, totalLimit, reserved, available, asOf }`.

---

## Kafka contract

No external schema registry, so the message shapes are defined in `src/kafka/messages.ts`
and are the source of truth.

### `treasury.capacity.updated` — incremental, single program
```json
{ "eventId": "uuid", "programId": "uuid", "limitDelta": 100000000, "asOf": "2026-01-01T00:00:00Z" }
```
`limitDelta` is a **signed** change to `total_limit` (program ccy minor units). Deduplicated
by `eventId` in the ledger, so redelivery is a no-op.

### `treasury.capacity.reconciliation` — bulk authoritative snapshot
```json
{
  "eventId": "uuid",
  "sequence": 100,
  "asOf": "2026-01-01T00:00:00Z",
  "programs": [
    { "programId": "uuid", "currency": "USD", "totalLimit": 1200000000, "reservedAmount": 0 }
  ]
}
```
`sequence` is a monotonic ordering key; a snapshot with `sequence <= last applied` is
ignored. See the reconciliation decision below.

`scripts/simulate-treasury.ts` publishes: an incremental update, a duplicate of it (proves
dedup), a fresh snapshot, and a stale lower-sequence snapshot (proves out-of-order rejection).

---

## Assumptions & Trade-offs

The four decisions that shape the service. These are the ones worth defending out loud.

### a. Concurrency — never oversell
A reservation is committed with a **single atomic, conditional SQL statement**:

```sql
UPDATE programs
   SET reserved_amount = reserved_amount + :amount, version = version + 1
 WHERE id = :id AND total_limit - reserved_amount >= :amount;
```

The decision to accept/reject is keyed off the **affected-row count**, never a prior
read-then-write. If two reservations race, at most one can move `reserved_amount` past the
limit — the other's `WHERE` no longer matches and updates 0 rows → `409`. This is the
whole guard; no application-level lock is needed for the hot path.

- **Trade-off:** the check-and-set is per-row in a single Postgres instance. That's correct
  and simple, but it does serialise contended writes on one program row. Fine for this
  scale; horizontal scaling / distributed locking is explicitly out of scope.
- **Proof:** `test/concurrency.e2e-spec.ts` fires 25 concurrent reservations at a program
  with room for 6, and asserts exactly 6 succeed, 19 get `409`, and `reserved ≤ limit`.

### b. Idempotency — HTTP and Kafka
- **HTTP:** `POST /reservations` requires an `Idempotency-Key`. It's stored on the
  reservation with a **unique constraint**. A retry short-circuits to the original result.
  Concurrent retries with the same key are handled by catching the unique-violation inside
  the transaction (which rolls back the duplicate reserve) and returning the winning row.
- **Kafka:** delivery is at-least-once, so every handler is idempotent. Each consumed event
  writes a ledger row keyed by `source_event_id` (`eventId`, or `eventId:programId` for
  per-program reconciliation). The **unique index** makes a replay a no-op — we check for an
  existing entry before applying, and the constraint is the backstop.
- **Trade-off:** idempotency keys live forever in the reservations/ledger tables. In
  production you'd add retention/TTL (or a dedicated processed-events table with a sweep).

### c. Currency conversion — lock the rate at reservation time
On reserve we call the injectable `ExchangeRateProvider`, convert the invoice amount into
the program's currency, and **persist both the resulting amount and the exact `fx_rate`**
on the reservation. Release credits back the **stored** `reserved_amount_program_ccy`, not a
freshly converted amount — so a rate move between reserve and release can't leak or
over-release capacity.
- The provider is a mock static USD-referenced table (`MockExchangeRateProvider`). Swapping
  in a real FX feed is a one-line DI change (`CurrencyModule` binds `EXCHANGE_RATE_PROVIDER`).
- **Assumption:** all currencies use 2-decimal minor units, and conversion rounds half-up to
  the nearest minor unit. A real system would carry per-currency exponents (e.g. JPY = 0).
- **Proof:** `test/reservations.e2e-spec.ts` reserves at 1.1, moves the rate to 2.0, releases,
  and asserts capacity returns to exactly 0 (no drift).

### d. Reconciliation conflicts — treasury's view vs. live state
This is the subtle one. Three explicit choices:

1. **Ordering.** Snapshots carry a monotonic `sequence`. Each program tracks
   `last_reconciled_seq`; a snapshot with `sequence <= last applied` is **ignored and logged**.
   The staleness check and the update run under a `SELECT ... FOR UPDATE` on the program row,
   so a late/out-of-order snapshot can't clobber newer state.
2. **Authority: treasury owns the ceiling, this service owns `reserved`.** Reconciliation
   overwrites **only `total_limit`** (plus currency/`asOf`). Local `reserved_amount` is left
   untouched. This is the safe choice: a snapshot taken *before* a just-created reservation
   but delivered *after* it cannot silently wipe that reservation out — which is exactly the
   failure mode called out in the brief.
3. **Drift detection.** If a snapshot includes treasury's `reservedAmount` and it differs
   from our locally-tracked figure, we **log/flag the discrepancy** (with the delta) rather
   than silently accepting it. That drift is the signal you'd want in production to catch a
   bug or a missed event — but we don't let it mutate `reserved`.

- **Trade-off:** because we never overwrite `reserved` from treasury, a genuine external
  reservation that this service never saw would show up as persistent, logged drift rather
  than being auto-corrected. Given treasury only pushes the ceiling in this design, that's
  the right default; auto-healing would need a reconciliation policy and a human-in-the-loop.
- **Proof:** `test/reconciliation.e2e-spec.ts` covers ceiling-only overwrite, out-of-order
  rejection, replay dedup, and incremental-update dedup.

### Other assumptions
- **"Real-time" = always-consistent-on-read** via `GET /programs/:id/capacity`, not a push
  channel. SSE/WebSocket is a natural extension (see below), not required by the spec.
- **Auth** is a static bearer token from `API_AUTH_TOKEN`, checked by a global guard. Swap
  for real JWT/OAuth2 validation (signature, expiry, scopes) in production.
- **Releases are full**, never partial (per the out-of-scope list). A double release is a
  no-op by design.
- Migrations run automatically on boot (`RUN_MIGRATIONS`) and demo data is seeded
  (`SEED_ON_BOOT`) so the stack is usable immediately; both are toggleable.

---

## Testing

```bash
npm test          # unit tests (no infra needed): currency conversion, FX provider
npm run test:e2e  # e2e + integration: needs Postgres reachable via DB_* env
```

The e2e suite (`test/`) boots the real Nest app with a real Postgres (Kafka disabled) and
covers: every HTTP endpoint, an auth-failure case, idempotency, insufficient-capacity `409`,
release + rate-locking, the concurrency no-oversell test, and reconciliation conflict
handling. To point it at a database:

```bash
DB_HOST=localhost DB_PORT=5432 DB_USERNAME=postgres DB_PASSWORD=postgres \
TEST_DB_NAME=capacity_test KAFKA_ENABLED=false npm run test:e2e
```

(The Docker Compose stack already runs all migrations; for tests, create an empty
`capacity_test` database first.)

---

## Project layout

```
src/
  auth/            # global static-bearer-token guard
  programs/        # Program + Invoice entities, capacity read endpoint
  reservations/    # reservation entity, DTO, service (idempotency + FX lock), controller
  capacity/        # CapacityService (atomic reserve/release, treasury, reconciliation) + ledger entity
  kafka/           # consumer lifecycle + message contracts
  currency/        # ExchangeRateProvider (mock) + conversion helpers
  database/        # DataSource + migrations
  config/          # typed configuration
scripts/
  seed.ts              # deterministic demo programs + invoices
  simulate-treasury.ts # publishes sample Kafka messages (both topics)
docker-compose.yml     # Postgres + Kafka (KRaft) + service
Dockerfile
.env.example
```

---

## What I'd do with more time

- **Push updates to clients** — SSE/WebSocket on top of the ledger so clients avoid polling
  `GET /capacity` (the "real-time" extension mentioned above).
- **Processed-events table + retention** for idempotency keys and event ids, with a sweep,
  instead of relying on the primary tables growing unbounded.
- **Consumer robustness** — a dead-letter topic for unparseable/poison messages and explicit
  retry/backoff, rather than log-and-skip; per-partition keying so a program's events are
  strictly ordered.
- **Richer FX** — per-currency minor-unit exponents, a real rate feed behind the provider
  interface, and storing the rate source/timestamp on the reservation.
- **Reconciliation policy for reserved drift** — configurable auto-heal vs. alert, with an
  operator workflow, if treasury ever becomes authoritative over `reserved`.
- **Observability** — structured logs, metrics (reserve latency, 409 rate, consumer lag),
  and tracing across HTTP → DB → Kafka.
- **Secrets & auth** — real JWT/OAuth2, secrets manager, per-client rate limiting.

---

## Explicitly out of scope

Multi-tenant admin UI · real FX integration · horizontal scaling / distributed locking
beyond a single Postgres · partial reservation releases · production-grade secrets management.
