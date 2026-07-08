import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { bigintTransformer } from '../common/bigint.transformer';

export enum LedgerEntryType {
  RESERVE = 'RESERVE',
  RELEASE = 'RELEASE',
  TREASURY_UPDATE = 'TREASURY_UPDATE',
  RECONCILIATION = 'RECONCILIATION',
}

/**
 * Append-only audit trail. Doubles as the Kafka dedup mechanism: the unique
 * constraint on source_event_id makes replays of an at-least-once delivery a
 * no-op (the second insert throws a unique-violation we treat as "already seen").
 */
@Entity('capacity_ledger_entries')
export class CapacityLedgerEntry {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ name: 'program_id', type: 'uuid' })
  programId: string;

  @Column({ type: 'enum', enum: LedgerEntryType })
  type: LedgerEntryType;

  /** Signed change to reservedAmount (RESERVE/RELEASE) or totalLimit, in program ccy minor units. */
  @Column({
    name: 'amount_delta',
    type: 'bigint',
    transformer: bigintTransformer,
  })
  amountDelta: number;

  /** reservedAmount after this entry was applied (snapshot for auditing). */
  @Column({
    name: 'balance_after',
    type: 'bigint',
    transformer: bigintTransformer,
  })
  balanceAfter: number;

  /**
   * Source event id for Kafka-driven entries (eventId). Null for API-driven
   * entries. Unique when present so redeliveries are deduplicated.
   */
  @Index({ unique: true, where: '"source_event_id" IS NOT NULL' })
  @Column({ name: 'source_event_id', type: 'text', nullable: true })
  sourceEventId: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
