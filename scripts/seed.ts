import 'reflect-metadata';
import { AppDataSource } from '../src/database/data-source';
import { Program } from '../src/programs/program.entity';
import { Invoice } from '../src/programs/invoice.entity';

/** Deterministic ids so the simulator and manual curl calls are copy-pasteable. */
export const SEED = {
  programUsd: '11111111-1111-4111-8111-111111111111',
  programEur: '22222222-2222-4222-8222-222222222222',
  invoiceEur: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  invoiceGbp: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  invoiceUsd: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
};

async function run() {
  await AppDataSource.initialize();
  const programs = AppDataSource.getRepository(Program);
  const invoices = AppDataSource.getRepository(Invoice);

  await AppDataSource.transaction(async (m) => {
    await m.getRepository(Program).upsert(
      [
        {
          id: SEED.programUsd,
          name: 'US Trade Finance Program',
          currency: 'USD',
          totalLimit: 1_000_000_000, // $10,000,000.00 in cents
          reservedAmount: 0,
        },
        {
          id: SEED.programEur,
          name: 'EU Trade Finance Program',
          currency: 'EUR',
          totalLimit: 500_000_000, // €5,000,000.00 in cents
          reservedAmount: 0,
        },
      ],
      ['id'],
    );

    await m.getRepository(Invoice).upsert(
      [
        {
          id: SEED.invoiceEur,
          programId: SEED.programUsd,
          currency: 'EUR',
          faceAmount: 100_000_00, // €100,000.00
        },
        {
          id: SEED.invoiceGbp,
          programId: SEED.programUsd,
          currency: 'GBP',
          faceAmount: 50_000_00, // £50,000.00
        },
        {
          id: SEED.invoiceUsd,
          programId: SEED.programEur,
          currency: 'USD',
          faceAmount: 200_000_00, // $200,000.00
        },
      ],
      ['id'],
    );
  });

  const count = await programs.count();
  const invCount = await invoices.count();
  // eslint-disable-next-line no-console
  console.log(`Seed complete: ${count} programs, ${invCount} invoices.`);
  console.log(JSON.stringify(SEED, null, 2));

  await AppDataSource.destroy();
}

// Only run when executed directly (not when imported for its SEED constants).
if (require.main === module) {
  run().catch((err) => {
    // eslint-disable-next-line no-console
    console.error(err);
    process.exit(1);
  });
}
