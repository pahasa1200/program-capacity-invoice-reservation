import request from 'supertest';
import {
  createTestApp,
  resetDb,
  seedInvoice,
  seedProgram,
  TestContext,
  TEST_TOKEN,
} from './test-app';

const PROGRAM = '11111111-1111-4111-8111-111111111111';
const INVOICE_EUR = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const auth = { Authorization: `Bearer ${TEST_TOKEN}` };

describe('Reservations & capacity (e2e)', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  beforeEach(async () => {
    await resetDb(ctx.dataSource);
    // USD program with $1,000,000.00 limit; EUR invoice for €100,000.00.
    await seedProgram(ctx.dataSource, {
      id: PROGRAM,
      currency: 'USD',
      totalLimit: 100_000_000,
    });
    await seedInvoice(ctx.dataSource, {
      id: INVOICE_EUR,
      programId: PROGRAM,
      currency: 'EUR',
      faceAmount: 100_000_00,
    });
  });

  it('rejects unauthenticated requests (401)', async () => {
    await request(ctx.app.getHttpServer())
      .get(`/api/v1/programs/${PROGRAM}/capacity`)
      .expect(401);
  });

  it('GET capacity returns limit/reserved/available', async () => {
    const res = await request(ctx.app.getHttpServer())
      .get(`/api/v1/programs/${PROGRAM}/capacity`)
      .set(auth)
      .expect(200);
    expect(res.body).toMatchObject({
      programId: PROGRAM,
      currency: 'USD',
      totalLimit: 100_000_000,
      reserved: 0,
      available: 100_000_000,
    });
  });

  it('creates a reservation, converting EUR->USD at the locked rate', async () => {
    ctx.rates.setRate('EUR', 'USD', 1.1);
    const res = await request(ctx.app.getHttpServer())
      .post('/api/v1/reservations')
      .set(auth)
      .set('Idempotency-Key', 'key-1')
      .send({
        programId: PROGRAM,
        invoiceId: INVOICE_EUR,
        amount: 10_000_00, // €10,000.00
        currency: 'EUR',
      })
      .expect(201);

    expect(res.body.reservedAmountProgramCcy).toBe(11_000_00); // $11,000.00
    expect(res.body.fxRate).toBe('1.1000000000');
    expect(res.body.status).toBe('ACTIVE');

    const cap = await request(ctx.app.getHttpServer())
      .get(`/api/v1/programs/${PROGRAM}/capacity`)
      .set(auth);
    expect(cap.body.reserved).toBe(11_000_00);
    expect(cap.body.available).toBe(100_000_000 - 11_000_00);
  });

  it('is idempotent: same Idempotency-Key returns the original, no double reserve', async () => {
    const body = {
      programId: PROGRAM,
      invoiceId: INVOICE_EUR,
      amount: 10_000_00,
      currency: 'EUR',
    };
    const first = await request(ctx.app.getHttpServer())
      .post('/api/v1/reservations')
      .set(auth)
      .set('Idempotency-Key', 'dup-key')
      .send(body)
      .expect(201);

    const second = await request(ctx.app.getHttpServer())
      .post('/api/v1/reservations')
      .set(auth)
      .set('Idempotency-Key', 'dup-key')
      .send(body)
      .expect(201);

    expect(second.body.id).toBe(first.body.id);

    const cap = await request(ctx.app.getHttpServer())
      .get(`/api/v1/programs/${PROGRAM}/capacity`)
      .set(auth);
    expect(cap.body.reserved).toBe(11_000_00); // only reserved once
  });

  it('requires an Idempotency-Key (400)', async () => {
    await request(ctx.app.getHttpServer())
      .post('/api/v1/reservations')
      .set(auth)
      .send({
        programId: PROGRAM,
        invoiceId: INVOICE_EUR,
        amount: 10_000_00,
        currency: 'EUR',
      })
      .expect(400);
  });

  it('returns 409 when capacity is insufficient', async () => {
    ctx.rates.setRate('EUR', 'USD', 1.1);
    await request(ctx.app.getHttpServer())
      .post('/api/v1/reservations')
      .set(auth)
      .set('Idempotency-Key', 'too-big')
      .send({
        programId: PROGRAM,
        invoiceId: INVOICE_EUR,
        amount: 100_000_00, // €100k -> $110k > $1,000,000? no. Make it exceed:
        currency: 'EUR',
      })
      .expect(201); // €100k -> $110k fits under $1,000,000

    // Now request one that clearly exceeds remaining capacity.
    await request(ctx.app.getHttpServer())
      .post('/api/v1/reservations')
      .set(auth)
      .set('Idempotency-Key', 'too-big-2')
      .send({
        programId: PROGRAM,
        invoiceId: INVOICE_EUR,
        amount: 1_000_000_00, // €1,000,000 -> $1,100,000 > available
        currency: 'EUR',
      })
      .expect(409);
  });

  it('GET /reservations/:id returns current status', async () => {
    const created = await request(ctx.app.getHttpServer())
      .post('/api/v1/reservations')
      .set(auth)
      .set('Idempotency-Key', 'get-1')
      .send({
        programId: PROGRAM,
        invoiceId: INVOICE_EUR,
        amount: 10_000_00,
        currency: 'EUR',
      })
      .expect(201);

    const got = await request(ctx.app.getHttpServer())
      .get(`/api/v1/reservations/${created.body.id}`)
      .set(auth)
      .expect(200);
    expect(got.body.id).toBe(created.body.id);
    expect(got.body.status).toBe('ACTIVE');
  });

  it('releases a reservation and restores capacity; double release is a no-op', async () => {
    const created = await request(ctx.app.getHttpServer())
      .post('/api/v1/reservations')
      .set(auth)
      .set('Idempotency-Key', 'rel-1')
      .send({
        programId: PROGRAM,
        invoiceId: INVOICE_EUR,
        amount: 10_000_00,
        currency: 'EUR',
      })
      .expect(201);

    await request(ctx.app.getHttpServer())
      .post(`/api/v1/reservations/${created.body.id}/release`)
      .set(auth)
      .expect(200);

    let cap = await request(ctx.app.getHttpServer())
      .get(`/api/v1/programs/${PROGRAM}/capacity`)
      .set(auth);
    expect(cap.body.reserved).toBe(0);

    // Second release must not credit again.
    await request(ctx.app.getHttpServer())
      .post(`/api/v1/reservations/${created.body.id}/release`)
      .set(auth)
      .expect(200);

    cap = await request(ctx.app.getHttpServer())
      .get(`/api/v1/programs/${PROGRAM}/capacity`)
      .set(auth);
    expect(cap.body.reserved).toBe(0);
  });

  it('release uses the rate locked at reservation time, not the current rate', async () => {
    ctx.rates.setRate('EUR', 'USD', 1.1);
    const created = await request(ctx.app.getHttpServer())
      .post('/api/v1/reservations')
      .set(auth)
      .set('Idempotency-Key', 'lock-1')
      .send({
        programId: PROGRAM,
        invoiceId: INVOICE_EUR,
        amount: 10_000_00,
        currency: 'EUR',
      })
      .expect(201);
    expect(created.body.reservedAmountProgramCcy).toBe(11_000_00);

    // Rate moves before release; release must still credit back exactly $11,000.
    ctx.rates.setRate('EUR', 'USD', 2.0);
    await request(ctx.app.getHttpServer())
      .post(`/api/v1/reservations/${created.body.id}/release`)
      .set(auth)
      .expect(200);

    const cap = await request(ctx.app.getHttpServer())
      .get(`/api/v1/programs/${PROGRAM}/capacity`)
      .set(auth);
    expect(cap.body.reserved).toBe(0); // no leak / no over-release
  });
});
