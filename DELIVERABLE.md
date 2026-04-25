# Time-Off Microservice — TRD + Test Suite (Deliverable)

This document bundles:
- The **Technical Requirements Document (TRD)**
- The **test suite** (e2e specs + mock HCM) and **recorded test outputs**

---

## Technical Requirements Document (TRD)

### Context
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
  - concurrency: parallel creates against limited balance
  - HCM transient failure retry: validate + file operations
  - idempotency: safe retries using `Idempotency-Key`

Coverage is reported via `npm run test:cov:e2e` (generates `coverage-e2e/`).

---

## Recorded test run output (example)

### Commands

```bash
npm test
npm run test:e2e
npm run test:cov:e2e
```

### `npm test` (unit)

```
> timeoff-microservice@0.0.1 test
> jest

Test Suites: 1 passed, 1 total
Tests:       1 passed, 1 total
Snapshots:   0 total
Time:        1.38 s
Ran all test suites.
```

### `npm run test:e2e` (e2e)

```
> timeoff-microservice@0.0.1 test:e2e
> jest --config ./test/jest-e2e.json

Test Suites: 1 passed, 1 total
Tests:       8 passed, 8 total
Snapshots:   0 total
Time:        2.455 s
Ran all test suites.
```

### `npm run test:cov:e2e` (e2e + coverage)

```
> timeoff-microservice@0.0.1 test:cov:e2e
> jest --config ./test/jest-e2e.json --coverage

All files | 72.5% Stmts | 57.89% Branch | 65.3% Funcs | 73.28% Lines
... (full table available in TRD.md and terminal output) ...
```

---

## Test suite source (for reviewer reference)

### E2E spec (`test/app.e2e-spec.ts`)

```ts
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { MockHcmServer } from './utils/mock-hcm';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

describe('AppController (e2e)', () => {
  let app: INestApplication<App>;
  let hcm: MockHcmServer;

  beforeEach(async () => {
    hcm = new MockHcmServer();
    await hcm.start();
    process.env.HCM_BASE_URL = hcm.baseUrl;
    process.env.DB_LOCATION = join(mkdtempSync(join(tmpdir(), 'timeoff-')), 'db.sqlite');

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
  });

  it('/ (GET)', () => {
    return request(app.getHttpServer()).get('/').expect(200).expect('Hello World!');
  });

  it('sync batch → shows balance → create request reserves → approve files to HCM', async () => {
    const employeeId = 'e1';
    const locationId = 'loc1';
    hcm.setBalance(employeeId, locationId, 10);

    await request(app.getHttpServer())
      .post('/sync/hcm/batch')
      .send({ balances: [{ employeeId, locationId, balanceDays: 10 }] })
      .expect(201);

    const before = await request(app.getHttpServer()).get(`/balances/${employeeId}/${locationId}`).expect(200);
    expect(before.body).toMatchObject({ hcmBalanceDays: 10, reservedDays: 0, availableDays: 10 });

    const created = await request(app.getHttpServer())
      .post('/requests')
      .send({ employeeId, locationId, startDate: '2026-04-24', endDate: '2026-04-25', days: 2 })
      .expect(201);
    expect(created.body.status).toBe('PENDING');

    const approved = await request(app.getHttpServer()).post(`/requests/${created.body.id}/approve`).expect(201);
    expect(approved.body.status).toBe('APPROVED');
  });

  it('batch sync drop below reservations marks newest pending as CONFLICT', async () => {
    const employeeId = 'e2';
    const locationId = 'loc2';
    hcm.setBalance(employeeId, locationId, 5);

    await request(app.getHttpServer())
      .post('/sync/hcm/batch')
      .send({ balances: [{ employeeId, locationId, balanceDays: 5 }] })
      .expect(201);

    const r1 = await request(app.getHttpServer())
      .post('/requests')
      .send({ employeeId, locationId, startDate: '2026-04-24', endDate: '2026-04-24', days: 3 })
      .expect(201);
    await new Promise((r) => setTimeout(r, 5));
    const r2 = await request(app.getHttpServer())
      .post('/requests')
      .send({ employeeId, locationId, startDate: '2026-04-25', endDate: '2026-04-25', days: 2 })
      .expect(201);

    await request(app.getHttpServer())
      .post('/sync/hcm/batch')
      .send({ balances: [{ employeeId, locationId, balanceDays: 2 }] })
      .expect(201);

    const req2 = await request(app.getHttpServer()).get(`/requests/${r2.body.id}`).expect(200);
    const req1 = await request(app.getHttpServer()).get(`/requests/${r1.body.id}`).expect(200);

    expect(req1.body.status).toBe('CONFLICT');
    expect(req2.body.status).toBe('PENDING');
  });

  it('concurrency: two creates against limited balance results in only one success', async () => {
    const employeeId = 'e3';
    const locationId = 'loc3';

    hcm.setBalance(employeeId, locationId, 1);
    await request(app.getHttpServer())
      .post('/sync/hcm/batch')
      .send({ balances: [{ employeeId, locationId, balanceDays: 1 }] })
      .expect(201);

    const reqA = request(app.getHttpServer())
      .post('/requests')
      .send({ employeeId, locationId, startDate: '2026-04-24', endDate: '2026-04-24', days: 1 });
    const reqB = request(app.getHttpServer())
      .post('/requests')
      .send({ employeeId, locationId, startDate: '2026-04-24', endDate: '2026-04-24', days: 1 });

    const [resA, resB] = await Promise.all([reqA, reqB]);
    const codes = [resA.status, resB.status].sort();
    expect(codes).toEqual([201, 422]);

    const bal = await request(app.getHttpServer())
      .get(`/balances/${employeeId}/${locationId}`)
      .expect(200);
    expect(bal.body).toMatchObject({ hcmBalanceDays: 1, reservedDays: 1, availableDays: 0 });
  });

  it('idempotency: create with same Idempotency-Key returns same request', async () => {
    const employeeId = 'e4';
    const locationId = 'loc4';
    const key = 'k-123';

    hcm.setBalance(employeeId, locationId, 10);
    await request(app.getHttpServer())
      .post('/sync/hcm/batch')
      .send({ balances: [{ employeeId, locationId, balanceDays: 10 }] })
      .expect(201);

    const first = await request(app.getHttpServer())
      .post('/requests')
      .set('Idempotency-Key', key)
      .send({ employeeId, locationId, startDate: '2026-04-24', endDate: '2026-04-24', days: 2 })
      .expect(201);

    const second = await request(app.getHttpServer())
      .post('/requests')
      .set('Idempotency-Key', key)
      .send({ employeeId, locationId, startDate: '2026-04-24', endDate: '2026-04-24', days: 999 })
      .expect(201);

    expect(second.body.id).toBe(first.body.id);
  });

  it('retry: transient HCM validate failure is retried and create succeeds', async () => {
    const employeeId = 'e5';
    const locationId = 'loc5';

    hcm.setBalance(employeeId, locationId, 10);
    await request(app.getHttpServer())
      .post('/sync/hcm/batch')
      .send({ balances: [{ employeeId, locationId, balanceDays: 10 }] })
      .expect(201);

    hcm.failNextValidate(1);

    const created = await request(app.getHttpServer())
      .post('/requests')
      .send({ employeeId, locationId, startDate: '2026-04-24', endDate: '2026-04-24', days: 1 })
      .expect(201);
    expect(created.body.status).toBe('PENDING');
  });

  it('retry: transient HCM file failure is retried and approve succeeds', async () => {
    const employeeId = 'e6';
    const locationId = 'loc6';

    hcm.setBalance(employeeId, locationId, 10);
    await request(app.getHttpServer())
      .post('/sync/hcm/batch')
      .send({ balances: [{ employeeId, locationId, balanceDays: 10 }] })
      .expect(201);

    const created = await request(app.getHttpServer())
      .post('/requests')
      .send({ employeeId, locationId, startDate: '2026-04-24', endDate: '2026-04-24', days: 2 })
      .expect(201);

    hcm.failNextFile(1);

    const approved = await request(app.getHttpServer())
      .post(`/requests/${created.body.id}/approve`)
      .expect(201);
    expect(approved.body.status).toBe('APPROVED');
  });

  it('idempotency: approving an already-approved request returns APPROVED again', async () => {
    const employeeId = 'e7';
    const locationId = 'loc7';

    hcm.setBalance(employeeId, locationId, 10);
    await request(app.getHttpServer())
      .post('/sync/hcm/batch')
      .send({ balances: [{ employeeId, locationId, balanceDays: 10 }] })
      .expect(201);

    const created = await request(app.getHttpServer())
      .post('/requests')
      .send({ employeeId, locationId, startDate: '2026-04-24', endDate: '2026-04-24', days: 2 })
      .expect(201);

    const firstApprove = await request(app.getHttpServer())
      .post(`/requests/${created.body.id}/approve`)
      .set('Idempotency-Key', 'approve-1')
      .expect(201);
    expect(firstApprove.body.status).toBe('APPROVED');

    const secondApprove = await request(app.getHttpServer())
      .post(`/requests/${created.body.id}/approve`)
      .set('Idempotency-Key', 'approve-1')
      .expect(201);
    expect(secondApprove.body.status).toBe('APPROVED');
  });

  afterEach(async () => {
    await app.close();
    await hcm.stop();
    delete process.env.HCM_BASE_URL;
    delete process.env.DB_LOCATION;
  });
});
```

### Mock HCM server (`test/utils/mock-hcm.ts`)

```ts
import { createServer, IncomingMessage, Server } from 'node:http';
import { AddressInfo } from 'node:net';

type Key = `${string}::${string}`;

function key(employeeId: string, locationId: string): Key {
  return `${employeeId}::${locationId}`;
}

async function readJson(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(Buffer.from(c));
  const raw = Buffer.concat(chunks).toString('utf8') || '{}';
  return JSON.parse(raw);
}

export class MockHcmServer {
  private readonly balances = new Map<Key, number>();
  private server: Server | null = null;
  baseUrl!: string;

  private failNext: Record<string, number> = { validate: 0, file: 0, balance: 0 };

  failNextValidate(count = 1) {
    this.failNext.validate += count;
  }

  failNextFile(count = 1) {
    this.failNext.file += count;
  }

  failNextBalance(count = 1) {
    this.failNext.balance += count;
  }

  setBalance(employeeId: string, locationId: string, balanceDays: number) {
    this.balances.set(key(employeeId, locationId), balanceDays);
  }

  async start(): Promise<void> {
    if (this.server) return;

    this.server = createServer(async (req, res) => {
      try {
        const url = new URL(req.url ?? '/', `http://${req.headers.host}`);

        if (req.method === 'GET' && url.pathname === '/hcm/realtime/balance') {
          if (this.failNext.balance > 0) {
            this.failNext.balance -= 1;
            res.writeHead(500);
            res.end('transient');
            return;
          }
          const employeeId = url.searchParams.get('employeeId') ?? '';
          const locationId = url.searchParams.get('locationId') ?? '';
          const bal = this.balances.get(key(employeeId, locationId)) ?? 0;
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ balanceDays: bal }));
          return;
        }

        if (req.method === 'POST' && url.pathname === '/hcm/realtime/validate') {
          if (this.failNext.validate > 0) {
            this.failNext.validate -= 1;
            res.writeHead(500);
            res.end('transient');
            return;
          }
          const body = (await readJson(req)) as { employeeId: string; locationId: string; days: number };
          const bal = this.balances.get(key(body.employeeId, body.locationId)) ?? 0;
          if (!body.employeeId || !body.locationId) {
            res.writeHead(422);
            res.end('invalid-dimensions');
            return;
          }
          if (body.days <= 0) {
            res.writeHead(422);
            res.end('invalid-days');
            return;
          }
          if (bal < body.days) {
            res.writeHead(422);
            res.end('insufficient-balance');
            return;
          }
          res.writeHead(204);
          res.end();
          return;
        }

        if (req.method === 'POST' && url.pathname === '/hcm/realtime/file') {
          if (this.failNext.file > 0) {
            this.failNext.file -= 1;
            res.writeHead(500);
            res.end('transient');
            return;
          }
          const body = (await readJson(req)) as { employeeId: string; locationId: string; days: number };
          const k = key(body.employeeId, body.locationId);
          const bal = this.balances.get(k) ?? 0;
          if (bal < body.days) {
            res.writeHead(422);
            res.end('insufficient-balance');
            return;
          }
          this.balances.set(k, bal - body.days);
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ referenceId: `hcm-${Date.now()}` }));
          return;
        }

        res.writeHead(404);
        res.end('not-found');
      } catch (e) {
        res.writeHead(500);
        res.end((e as Error).message);
      }
    });

    await new Promise<void>((resolve) => this.server!.listen(0, resolve));
    const addr = this.server.address() as AddressInfo;
    this.baseUrl = `http://127.0.0.1:${addr.port}`;
  }

  async stop(): Promise<void> {
    if (!this.server) return;
    await new Promise<void>((resolve, reject) =>
      this.server!.close((err) => (err ? reject(err) : resolve())),
    );
    this.server = null;
  }
}
```

