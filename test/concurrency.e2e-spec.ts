import request from 'supertest';
import {
  createTestApp,
  resetDb,
  seedInvoice,
  seedProgram,
  TestContext,
  TEST_TOKEN,
} from './test-app';

const PROGRAM = '33333333-3333-4333-8333-333333333333';
const INVOICE = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const auth = { Authorization: `Bearer ${TEST_TOKEN}` };

/**
 * §4a: fire N concurrent reservations against a program with room for fewer
 * than N, and assert total reserved never exceeds the limit (no oversell).
 */
describe('Concurrency: no oversell (e2e)', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('never lets concurrent reservations exceed the limit', async () => {
    await resetDb(ctx.dataSource);

    const LIMIT = 10_000_000; // $100,000.00
    const PER_RESERVATION = 1_500_000; // $15,000.00 -> only 6 can fit
    const N = 25;
    const EXPECTED_SUCCESS = Math.floor(LIMIT / PER_RESERVATION); // 6

    ctx.rates.setRate('USD', 'USD', 1); // identity
    await seedProgram(ctx.dataSource, {
      id: PROGRAM,
      currency: 'USD',
      totalLimit: LIMIT,
    });
    await seedInvoice(ctx.dataSource, {
      id: INVOICE,
      programId: PROGRAM,
      currency: 'USD',
      faceAmount: PER_RESERVATION,
    });

    const requests = Array.from({ length: N }, (_, i) =>
      request(ctx.app.getHttpServer())
        .post('/api/v1/reservations')
        .set(auth)
        .set('Idempotency-Key', `conc-${i}`)
        .send({
          programId: PROGRAM,
          invoiceId: INVOICE,
          amount: PER_RESERVATION,
          currency: 'USD',
        }),
    );

    const responses = await Promise.all(requests);
    const created = responses.filter((r) => r.status === 201).length;
    const rejected = responses.filter((r) => r.status === 409).length;

    expect(created).toBe(EXPECTED_SUCCESS);
    expect(rejected).toBe(N - EXPECTED_SUCCESS);

    const cap = await request(ctx.app.getHttpServer())
      .get(`/api/v1/programs/${PROGRAM}/capacity`)
      .set(auth);
    expect(cap.body.reserved).toBe(EXPECTED_SUCCESS * PER_RESERVATION);
    expect(cap.body.reserved).toBeLessThanOrEqual(LIMIT);
  });
});
