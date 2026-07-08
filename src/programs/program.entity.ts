import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { bigintTransformer } from '../common/bigint.transformer';

@Entity('programs')
export class Program {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'text' })
  name: string;

  /** ISO 4217 code, e.g. USD. */
  @Column({ type: 'varchar', length: 3 })
  currency: string;

  /** Ceiling, in minor units (cents) of `currency`. Authoritative from treasury. */
  @Column({
    name: 'total_limit',
    type: 'bigint',
    transformer: bigintTransformer,
  })
  totalLimit: number;

  /** Locally-tracked reserved amount, in minor units of `currency`. */
  @Column({
    name: 'reserved_amount',
    type: 'bigint',
    default: 0,
    transformer: bigintTransformer,
  })
  reservedAmount: number;

  /** Bumped on every capacity mutation; handy for auditing/optimistic reads. */
  @Column({ type: 'int', default: 0 })
  version: number;

  /**
   * Ordering key for reconciliation snapshots. A snapshot with a sequence <=
   * this value is stale and ignored. Null until the first snapshot is applied.
   */
  @Column({
    name: 'last_reconciled_seq',
    type: 'bigint',
    nullable: true,
    transformer: bigintTransformer,
  })
  lastReconciledSeq: number | null;

  @Column({ name: 'last_reconciled_at', type: 'timestamptz', nullable: true })
  lastReconciledAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
