# Time-Off Microservice — Technical Requirements Document (TRD)

## Context
ReadyOn/ExampleHR is the primary UI for employees/managers to request/approve time off, but the HCM (Workday/SAP/etc.) is the **system of record** for employment/time-off balances. Balances can change in HCM independently (anniversary accruals, year refresh, manual adjustments), and multiple systems may write to HCM.

This service manages the **lifecycle of time-off requests** and maintains **balance integrity** while syncing with the HCM via:
- **Realtime API** (validate / file time-off / get balance)
- **Batch API** (HCM pushes a corpus of balances to ReadyOn)

Assumption: balances are **per-employee per-location** and are expressed in **days** (can be fractional).

---

## Goals
- **Fast user feedback**: employees see up-to-date-ish balances and get immediate request validation.
- **Integrity**: do not allow ReadyOn to oversubscribe balance under concurrency; detect and surface HCM-driven changes.
- **Defensive behavior**: HCM validation may be unreliable; ReadyOn should still guard locally.
- **Auditability**: persistent request state and reconciliation outcomes.

## Non-goals (for this take-home)
- Complex accrual calendars, holidays, partial-day business rules, timezone normalization, or overlap detection.
- Full authn/authz model (assume upstream gateway handles identity).
- Multi-dimension balances beyond employeeId+locationId.

---

## API Surface (REST)

### Balances
- `GET /balances/:employeeId/:locationId`
  - Returns `hcmBalanceDays`, `reservedDays`, and computed `availableDays`.

### Requests
- `POST /requests`
  - Creates a request, places a **local reservation** immediately, then calls HCM realtime `validate` defensively.
  - If HCM rejects, request becomes `ERROR` and reservation is released.
- `GET /requests/:id`
- `GET /requests?employeeId=&locationId=`
- `POST /requests/:id/approve`
  - Calls HCM realtime `file` to deduct. On success: request becomes `APPROVED`, reservation is released, and local HCM balance is decremented optimistically.
  - On failure: request becomes `ERROR` and reservation is released.
- `POST /requests/:id/deny`
  - Marks `DENIED` and releases reservation.
- `POST /requests/:id/cancel`
  - Marks `CANCELLED` and releases reservation.

### HCM Sync
- `POST /sync/hcm/batch`
  - Accepts `{ balances: [{ employeeId, locationId, balanceDays }] }`
  - Updates local **authoritative** HCM balance view.
  - If the new HCM balance is **below** the locally reserved amount, the service deterministically marks some pending requests `CONFLICT` and recomputes reservations to fit.

---

## Data Model

### `balances`
- `employeeId`, `locationId` (unique composite key)
- `hcmBalanceDays`: last known HCM balance (authoritative snapshot)
- `reservedDays`: local holds for PENDING requests

Derived:
- `availableDays = max(0, hcmBalanceDays - reservedDays)`

### `time_off_requests`
- `employeeId`, `locationId`
- `startDate`, `endDate` (ISO date strings)
- `days` (requested units)
- `status`: `PENDING | APPROVED | DENIED | CANCELLED | CONFLICT | ERROR`
- `hcmReferenceId` (when filed successfully)
- `statusReason` (human-readable reason for `ERROR`/`CONFLICT`)

---

## Core Algorithms

### 1) Local reservations (concurrency safety)
On `POST /requests`:
- Read balance row (create if missing)
- Ensure \(availableDays \ge requestedDays\)
- **Increment `reservedDays` first** (local hold) inside a DB transaction
- Create request row as `PENDING`
- Call HCM `validate` (defensive)
  - If HCM rejects: mark request `ERROR` and release hold

This prevents two concurrent creates from both seeing the same available balance.

### 2) Approval behavior
On `POST /requests/:id/approve`:
- Call HCM `file` to deduct
- If success:
  - release hold (`reservedDays -= days`)
  - decrement local HCM snapshot (`hcmBalanceDays -= days`) for immediate UI consistency
  - mark `APPROVED` with `hcmReferenceId`
- If failure:
  - release hold (avoid deadlocking future requests)
  - mark `ERROR` for manual handling / retry

### 3) Batch sync + reconciliation
On `POST /sync/hcm/batch`:
- Update `hcmBalanceDays` for each key
- If `reservedDays` exceeds `hcmBalanceDays`, reconcile:
  - fetch all `PENDING` requests for the key
  - **keep oldest requests first** without exceeding new HCM balance
  - mark the rest as `CONFLICT`
  - set `reservedDays` to the kept-sum (defensive recompute)

This is deterministic, minimizes surprise, and makes reconciliation explainable.

---

## Failure Modes & Mitigations
- **HCM realtime validate is wrong / flaky**
  - Local reservation check prevents obvious oversubscription.
  - Reconciliation on batch sync catches HCM-driven changes later.
- **HCM rejects a file operation on approval**
  - Request moves to `ERROR` with the reason; reservation is released.
- **HCM balance drops below existing pending reservations**
  - Requests become `CONFLICT` deterministically until within new balance.

---

## Alternatives Considered
- **Always read from HCM realtime for balance UI**
  - Pros: freshest
  - Cons: higher latency, HCM dependency for core UX, rate limits
- **No local reservations; trust HCM**
  - Pros: simpler
  - Cons: poor UX and race conditions; HCM may not reject reliably
- **Outbox / event sourcing / ledger**
  - Pros: strongest audit trail, better retry semantics
  - Cons: larger build; out of scope for take-home

---

## Testing Strategy
- **E2E tests** spin up:
  - Nest app (SQLite via `sql.js`)
  - a **mock HCM server** with realtime endpoints (`validate`, `file`, `balance`)
- Covers:
  - batch sync updates balances
  - request creation reserves and validates against HCM
  - approval files to HCM and updates local view
  - batch sync drop triggers `CONFLICT` + recomputed reservations

Coverage is reported via `npm run test:cov:e2e` (generates `coverage-e2e/`).

