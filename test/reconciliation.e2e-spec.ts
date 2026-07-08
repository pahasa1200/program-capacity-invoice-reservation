import { CapacityService } from '../src/capacity/capacity.service';
import {
  createTestApp,
  resetDb,
  seedProgram,
  TestContext,
} from './test-app';

const PROGRAM = '44444444-4444-4444-8444-444444444444';

describe('Treasury reconciliation & updates (integration)', () => {
  let ctx: TestContext;
  let capacity: CapacityService;

  beforeAll(async () => {
    ctx = await createTestApp();
    capacity = ctx.app.get(CapacityService);
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  beforeEach(async () => {
    await resetDb(ctx.dataSource);
    await seedProgram(ctx.dataSource, {
      id: PROGRAM,
      currency: 'USD',
      totalLimit: 100_000_000,
      reservedAmount: 20_000_000, // pretend $200k already reserved locally
    });
  });

  it('reconciliation overwrites the ceiling but keeps local reserved', async () => {
    await capacity.applyReconciliation({
      eventId: 'evt-1',
      sequence: 10,
      asOf: new Date().toISOString(),
      program: {
        programId: PROGRAM,
        currency: 'USD',
        totalLimit: 150_000_000,
        reservedAmount: 0, // treasury thinks 0; must NOT overwrite local
      },
    });

    const cap = await capacity.getCapacity(PROGRAM);
    expect(cap.totalLimit).toBe(150_000_000);
    expect(cap.reserved).toBe(20_000_000); // local reserved preserved
  });

  it('ignores an out-of-order (stale) reconciliation', async () => {
    await capacity.applyReconciliation({
      eventId: 'evt-seq-20',
      sequence: 20,
      asOf: new Date().toISOString(),
      program: { programId: PROGRAM, currency: 'USD', totalLimit: 150_000_000 },
    });

    // Late delivery with a LOWER sequence — must be ignored.
    await capacity.applyReconciliation({
      eventId: 'evt-seq-10',
      sequence: 10,
      asOf: new Date(Date.now() - 1000).toISOString(),
      program: { programId: PROGRAM, currency: 'USD', totalLimit: 999_999_999 },
    });

    const cap = await capacity.getCapacity(PROGRAM);
    expect(cap.totalLimit).toBe(150_000_000); // stale one did not apply
  });

  it('deduplicates a replayed reconciliation (same eventId, no-op)', async () => {
    const msg = {
      eventId: 'evt-dup',
      sequence: 30,
      asOf: new Date().toISOString(),
      program: {
        programId: PROGRAM,
        currency: 'USD',
        totalLimit: 175_000_000,
      },
    };
    await capacity.applyReconciliation(msg);
    // Replay with the same eventId but higher-looking data — dedup should no-op.
    await capacity.applyReconciliation({ ...msg, program: { ...msg.program, totalLimit: 999_999_999 } });

    const cap = await capacity.getCapacity(PROGRAM);
    expect(cap.totalLimit).toBe(175_000_000);
  });

  it('applies an incremental treasury limit update and dedups replays', async () => {
    await capacity.applyTreasuryUpdate({
      eventId: 'upd-1',
      programId: PROGRAM,
      limitDelta: 50_000_000,
    });
    let cap = await capacity.getCapacity(PROGRAM);
    expect(cap.totalLimit).toBe(150_000_000);

    // Redelivery of the same event must be a no-op (not +50M again).
    await capacity.applyTreasuryUpdate({
      eventId: 'upd-1',
      programId: PROGRAM,
      limitDelta: 50_000_000,
    });
    cap = await capacity.getCapacity(PROGRAM);
    expect(cap.totalLimit).toBe(150_000_000);
  });
});
