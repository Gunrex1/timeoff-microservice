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
    return request(app.getHttpServer())
      .get('/')
      .expect(200)
      .expect('Hello World!');
  });

  it('sync batch → shows balance → create request reserves → approve files to HCM', async () => {
    const employeeId = 'e1';
    const locationId = 'loc1';

    // Source-of-truth HCM state
    hcm.setBalance(employeeId, locationId, 10);

    // Bring ReadyOn into sync (batch)
    await request(app.getHttpServer())
      .post('/sync/hcm/batch')
      .send({ balances: [{ employeeId, locationId, balanceDays: 10 }] })
      .expect(201);

    const before = await request(app.getHttpServer())
      .get(`/balances/${employeeId}/${locationId}`)
      .expect(200);
    expect(before.body).toMatchObject({ hcmBalanceDays: 10, reservedDays: 0, availableDays: 10 });

    const created = await request(app.getHttpServer())
      .post('/requests')
      .send({
        employeeId,
        locationId,
        startDate: '2026-04-24',
        endDate: '2026-04-25',
        days: 2,
      })
      .expect(201);
    expect(created.body.status).toBe('PENDING');

    const mid = await request(app.getHttpServer())
      .get(`/balances/${employeeId}/${locationId}`)
      .expect(200);
    expect(mid.body).toMatchObject({ hcmBalanceDays: 10, reservedDays: 2, availableDays: 8 });

    const approved = await request(app.getHttpServer())
      .post(`/requests/${created.body.id}/approve`)
      .expect(201);
    expect(approved.body.status).toBe('APPROVED');

    const after = await request(app.getHttpServer())
      .get(`/balances/${employeeId}/${locationId}`)
      .expect(200);
    expect(after.body).toMatchObject({ reservedDays: 0, hcmBalanceDays: 8, availableDays: 8 });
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

    const beforeDrop = await request(app.getHttpServer())
      .get(`/balances/${employeeId}/${locationId}`)
      .expect(200);
    expect(beforeDrop.body).toMatchObject({ hcmBalanceDays: 5, reservedDays: 5, availableDays: 0 });

    // HCM independently drops balance to 2 (e.g., adjustment); ReadyOn gets batch.
    await request(app.getHttpServer())
      .post('/sync/hcm/batch')
      .send({ balances: [{ employeeId, locationId, balanceDays: 2 }] })
      .expect(201);

    const req2 = await request(app.getHttpServer()).get(`/requests/${r2.body.id}`).expect(200);
    const req1 = await request(app.getHttpServer()).get(`/requests/${r1.body.id}`).expect(200);

    // Keep reservations within HCM balance, preferring older requests.
    expect(req1.body.status).toBe('CONFLICT');
    expect(req2.body.status).toBe('PENDING');

    const bal = await request(app.getHttpServer())
      .get(`/balances/${employeeId}/${locationId}`)
      .expect(200);
    expect(bal.body).toMatchObject({ hcmBalanceDays: 2, reservedDays: 2, availableDays: 0 });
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

    const bal = await request(app.getHttpServer())
      .get(`/balances/${employeeId}/${locationId}`)
      .expect(200);
    expect(bal.body).toMatchObject({ reservedDays: 2, availableDays: 8 });
  });

  it('retry: transient HCM validate failure is retried and create succeeds', async () => {
    const employeeId = 'e5';
    const locationId = 'loc5';

    hcm.setBalance(employeeId, locationId, 10);
    await request(app.getHttpServer())
      .post('/sync/hcm/batch')
      .send({ balances: [{ employeeId, locationId, balanceDays: 10 }] })
      .expect(201);

    // Force one transient HCM failure; client should retry.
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
    expect(secondApprove.body.id).toBe(created.body.id);
  });

  afterEach(async () => {
    await app.close();
    await hcm.stop();
    delete process.env.HCM_BASE_URL;
    delete process.env.DB_LOCATION;
  });
});
