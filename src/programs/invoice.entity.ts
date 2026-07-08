import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { bigintTransformer } from '../common/bigint.transformer';

@Entity('invoices')
export class Invoice {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ name: 'program_id', type: 'uuid' })
  programId: string;

  /** ISO 4217 code the invoice is denominated in. */
  @Column({ type: 'varchar', length: 3 })
  currency: string;

  /** Face amount in minor units of `currency`. */
  @Column({
    name: 'face_amount',
    type: 'bigint',
    transformer: bigintTransformer,
  })
  faceAmount: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
