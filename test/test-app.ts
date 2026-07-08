import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { getDataSourceToken } from '@nestjs/typeorm';
import {
  EXCHANGE_RATE_PROVIDER,
  ExchangeRateProvider,
} from '../src/currency/exchange-rate.provider';

export const TEST_TOKEN = 'test-token';

/** FX provider whose rates tests can mutate to exercise rate-locking. */
export class MutableRateProvider implements ExchangeRateProvider {
  private rates: Record<string, number> = { EUR_USD: 1.1, GBP_USD: 1.25 };
  getRate(from: string, to: string): number {
    if (from === to) return 1;
    const key = `${from.toUpperCase()}_${to.toUpperCase()}`;
    const rate = this.rates[key];
    if (rate === undefined) {
      throw new Error(`No test rate for ${key}`);
    }
    return rate;
  }
  setRate(from: string, to: string, rate: number) {
    this.rates[`${from.toUpperCase()}_${to.toUpperCase()}`] = rate;
  }
}

export interface TestContext {
  app: INestApplication;
  dataSource: DataSource;
  rates: MutableRateProvider;
}

export async function createTestApp(): Promise<TestContext> {
  process.env.API_AUTH_TOKEN = TEST_TOKEN;
  process.env.KAFKA_ENABLED = 'false';
  process.env.DB_NAME = process.env.TEST_DB_NAME ?? 'capacity_test';
  process.env.RUN_MIGRATIONS = 'true';

  // Import lazily so the env above is applied before configuration() runs.
  const { AppModule } = await import('../src/app.module');

  const rates = new MutableRateProvider();
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  })
    .overrideProvider(EXCHANGE_RATE_PROVIDER)
    .useValue(rates)
    .compile();

  const app = moduleRef.createNestApplication();
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  // Listen on a random port so concurrent supertest requests share one bound
  // server (avoids ephemeral per-request listen() races → ECONNRESET).
  await app.listen(0);

  const dataSource = app.get<DataSource>(getDataSourceToken());
  return { app, dataSource, rates };
}

export async function resetDb(dataSource: DataSource): Promise<void> {
  await dataSource.query(
    'TRUNCATE TABLE capacity_ledger_entries, reservations, invoices, programs RESTART IDENTITY CASCADE',
  );
}

export async function seedProgram(
  dataSource: DataSource,
  opts: {
    id: string;
    currency: string;
    totalLimit: number;
    reservedAmount?: number;
  },
): Promise<void> {
  await dataSource.query(
    `INSERT INTO programs (id, name, currency, total_limit, reserved_amount)
     VALUES ($1, $2, $3, $4, $5)`,
    [
      opts.id,
      `Program ${opts.currency}`,
      opts.currency,
      opts.totalLimit,
      opts.reservedAmount ?? 0,
    ],
  );
}

export async function seedInvoice(
  dataSource: DataSource,
  opts: { id: string; programId: string; currency: string; faceAmount: number },
): Promise<void> {
  await dataSource.query(
    `INSERT INTO invoices (id, program_id, currency, face_amount)
     VALUES ($1, $2, $3, $4)`,
    [opts.id, opts.programId, opts.currency, opts.faceAmount],
  );
}
