import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { bigintTransformer } from '../common/bigint.transformer';

export enum ReservationStatus {
  ACTIVE = 'ACTIVE',
  RELEASED = 'RELEASED',
}

@Entity('reservations')
export class Reservation {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ name: 'program_id', type: 'uuid' })
  programId: string;

  @Column({ name: 'invoice_id', type: 'uuid' })
  invoiceId: string;

  /** Amount as requested by the client, in minor units of requestedCurrency. */
  @Column({
    name: 'requested_amount',
    type: 'bigint',
    transformer: bigintTransformer,
  })
  requestedAmount: number;

  @Column({ name: 'requested_currency', type: 'varchar', length: 3 })
  requestedCurrency: string;

  /** Amount actually reserved against the program, in the program's currency. */
  @Column({
    name: 'reserved_amount_program_ccy',
    type: 'bigint',
    transformer: bigintTransformer,
  })
  reservedAmountProgramCcy: number;

  /**
   * FX rate locked at reservation time: multiply requestedCurrency minor units
   * by this to get program-currency minor units. Stored as a decimal string.
   */
  @Column({ name: 'fx_rate', type: 'numeric', precision: 20, scale: 10 })
  fxRate: string;

  @Column({
    type: 'enum',
    enum: ReservationStatus,
    default: ReservationStatus.ACTIVE,
  })
  status: ReservationStatus;

  /**
   * Idempotency key from the POST /reservations request. Unique so that a
   * retried request maps back to the original reservation.
   */
  @Index({ unique: true })
  @Column({ name: 'idempotency_key', type: 'text', unique: true })
  idempotencyKey: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @Column({ name: 'released_at', type: 'timestamptz', nullable: true })
  releasedAt: Date | null;
}
