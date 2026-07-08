import 'reflect-metadata';
import { DataSource } from 'typeorm';
import configuration from '../config/configuration';
import { Program } from '../programs/program.entity';
import { Invoice } from '../programs/invoice.entity';
import { Reservation } from '../reservations/reservation.entity';
import { CapacityLedgerEntry } from '../capacity/capacity-ledger-entry.entity';
import { InitialSchema1710000000000 } from './migrations/1710000000000-InitialSchema';

const cfg = configuration();

/**
 * Shared TypeORM DataSource used by both the CLI (migrations) and the Nest app.
 * `synchronize` is intentionally false — schema changes go through real migrations.
 */
export const AppDataSource = new DataSource({
  type: 'postgres',
  host: cfg.db.host,
  port: cfg.db.port,
  username: cfg.db.username,
  password: cfg.db.password,
  database: cfg.db.name,
  synchronize: false,
  logging: cfg.nodeEnv === 'development' ? ['error', 'warn'] : ['error'],
  entities: [Program, Invoice, Reservation, CapacityLedgerEntry],
  migrations: [InitialSchema1710000000000],
});
