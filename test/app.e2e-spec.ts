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

  afterEach(async () => {
    await app.close();
    await hcm.stop();
    delete process.env.HCM_BASE_URL;
    delete process.env.DB_LOCATION;
  });
});
