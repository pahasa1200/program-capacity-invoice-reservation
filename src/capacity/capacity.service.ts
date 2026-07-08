import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { Program } from '../programs/program.entity';
import {
  CapacityLedgerEntry,
  LedgerEntryType,
} from './capacity-ledger-entry.entity';

export interface CapacityView {
  programId: string;
  currency: string;
  totalLimit: number;
  reserved: number;
  available: number;
  asOf: Date;
}

/**
 * Owns all mutations of a program's capacity. Every reserved-amount change goes
 * through a single atomic, conditional SQL statement so two racing reservations
 * can never jointly exceed the limit (see reserveAtomic). Treasury-driven changes
 * are deduplicated via the ledger's unique source_event_id index.
 */
@Injectable()
export class CapacityService {
  private readonly logger = new Logger(CapacityService.name);

  /** Above this absolute drift (program ccy minor units) we flag reconciliation. */
  private readonly RECON_DISCREPANCY_THRESHOLD = 0;

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async getCapacity(programId: string): Promise<CapacityView> {
    const program = await this.dataSource
      .getRepository(Program)
      .findOne({ where: { id: programId } });
    if (!program) {
      throw new NotFoundException(`Program ${programId} not found`);
    }
    return this.toView(program);
  }

  private toView(program: Program): CapacityView {
    return {
      programId: program.id,
      currency: program.currency,
      totalLimit: program.totalLimit,
      reserved: program.reservedAmount,
      available: program.totalLimit - program.reservedAmount,
      asOf: program.lastReconciledAt ?? program.updatedAt,
    };
  }

  /**
   * Atomically reserve `amount` (program ccy minor units) iff there is capacity.
   * Returns true if reserved, false if it would exceed the limit. The WHERE
   * clause is the concurrency guard: only rows that still have room are updated,
   * and we key the decision off the affected-row count — never a prior read.
   */
  async reserveAtomic(
    manager: EntityManager,
    programId: string,
    amount: number,
  ): Promise<boolean> {
    const result = await manager.query(
      `UPDATE programs
         SET reserved_amount = reserved_amount + $1,
             version = version + 1,
             updated_at = now()
       WHERE id = $2
         AND total_limit - reserved_amount >= $1`,
      [amount, programId],
    );
    // node-postgres returns rowCount; TypeORM surfaces it as result[1].
    const affected = Array.isArray(result) ? result[1] : (result?.affected ?? 0);
    return affected === 1;
  }

  /**
   * Atomically release `amount` back to available capacity. Clamped at zero so a
   * (guarded-against) double release can never drive reserved negative.
   */
  async releaseAtomic(
    manager: EntityManager,
    programId: string,
    amount: number,
  ): Promise<void> {
    await manager.query(
      `UPDATE programs
         SET reserved_amount = GREATEST(reserved_amount - $1, 0),
             version = version + 1,
             updated_at = now()
       WHERE id = $2`,
      [amount, programId],
    );
  }

  async appendLedger(
    manager: EntityManager,
    entry: {
      programId: string;
      type: LedgerEntryType;
      amountDelta: number;
      balanceAfter: number;
      sourceEventId?: string | null;
    },
  ): Promise<void> {
    await manager.getRepository(CapacityLedgerEntry).insert({
      programId: entry.programId,
      type: entry.type,
      amountDelta: entry.amountDelta,
      balanceAfter: entry.balanceAfter,
      sourceEventId: entry.sourceEventId ?? null,
    });
  }

  private async getReservedAmount(
    manager: EntityManager,
    programId: string,
  ): Promise<number> {
    const program = await manager
      .getRepository(Program)
      .findOne({ where: { id: programId } });
    return program?.reservedAmount ?? 0;
  }

  /**
   * Incremental treasury limit change (topic: treasury.capacity.updated).
   * Adjusts totalLimit by a signed delta. Idempotent across redeliveries via the
   * ledger's unique source_event_id — a replay is a no-op.
   */
  async applyTreasuryUpdate(event: {
    eventId: string;
    programId: string;
    limitDelta: number;
  }): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      if (await this.alreadyProcessed(manager, event.eventId)) {
        this.logger.debug(
          `Skipping already-processed treasury update ${event.eventId}`,
        );
        return;
      }

      const program = await manager
        .getRepository(Program)
        .findOne({ where: { id: event.programId } });
      if (!program) {
        this.logger.warn(
          `Treasury update for unknown program ${event.programId} (event ${event.eventId}) — ignoring`,
        );
        return;
      }

      await manager.query(
        `UPDATE programs
           SET total_limit = total_limit + $1,
               version = version + 1,
               updated_at = now()
         WHERE id = $2`,
        [event.limitDelta, event.programId],
      );

      await this.appendLedger(manager, {
        programId: event.programId,
        type: LedgerEntryType.TREASURY_UPDATE,
        amountDelta: event.limitDelta,
        balanceAfter: await this.getReservedAmount(manager, event.programId),
        sourceEventId: event.eventId,
      });

      this.logger.log(
        `Applied treasury limit delta ${event.limitDelta} to program ${event.programId}`,
      );
    });
  }

  /**
   * Bulk reconciliation snapshot (topic: treasury.capacity.reconciliation).
   *
   * Design decisions (see README "Reconciliation conflicts"):
   *  - Staleness: each program snapshot is ordered by `sequence`. A snapshot with
   *    sequence <= the program's last-applied one is ignored (out-of-order/late).
   *  - Authority: reconciliation overwrites ONLY the ceiling (totalLimit).
   *    `reservedAmount` stays this service's own responsibility, so a snapshot
   *    taken before a just-created reservation can't silently wipe it out.
   *  - Drift detection: if treasury's reported reserved differs from our local
   *    figure, we log/flag the discrepancy rather than silently accepting it.
   */
  async applyReconciliation(event: {
    eventId: string;
    sequence: number;
    asOf: string;
    program: {
      programId: string;
      currency: string;
      totalLimit: number;
      reservedAmount?: number;
    };
  }): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const perProgramEventId = `${event.eventId}:${event.program.programId}`;
      if (await this.alreadyProcessed(manager, perProgramEventId)) {
        this.logger.debug(
          `Skipping already-processed reconciliation ${perProgramEventId}`,
        );
        return;
      }

      // Lock the row so the staleness check and update are atomic.
      const program = await manager
        .getRepository(Program)
        .createQueryBuilder('p')
        .setLock('pessimistic_write')
        .where('p.id = :id', { id: event.program.programId })
        .getOne();

      if (!program) {
        this.logger.warn(
          `Reconciliation for unknown program ${event.program.programId} (event ${event.eventId}) — ignoring`,
        );
        return;
      }

      if (
        program.lastReconciledSeq !== null &&
        event.sequence <= program.lastReconciledSeq
      ) {
        this.logger.warn(
          `Ignoring stale reconciliation seq=${event.sequence} for program ` +
            `${program.id} (last applied seq=${program.lastReconciledSeq})`,
        );
        return;
      }

      // Drift detection against locally-tracked reserved (informational only).
      if (event.program.reservedAmount !== undefined) {
        const drift = event.program.reservedAmount - program.reservedAmount;
        if (Math.abs(drift) > this.RECON_DISCREPANCY_THRESHOLD) {
          this.logger.warn(
            `Reconciliation drift for program ${program.id}: treasury reserved=` +
              `${event.program.reservedAmount}, local reserved=${program.reservedAmount}, ` +
              `drift=${drift}. Keeping local reserved (treasury only owns the ceiling).`,
          );
        }
      }

      const oldLimit = program.totalLimit;
      program.totalLimit = event.program.totalLimit;
      program.currency = event.program.currency;
      program.lastReconciledSeq = event.sequence;
      program.lastReconciledAt = new Date(event.asOf);
      program.version += 1;
      await manager.getRepository(Program).save(program);

      await this.appendLedger(manager, {
        programId: program.id,
        type: LedgerEntryType.RECONCILIATION,
        amountDelta: event.program.totalLimit - oldLimit,
        balanceAfter: program.reservedAmount,
        sourceEventId: perProgramEventId,
      });

      this.logger.log(
        `Applied reconciliation seq=${event.sequence} to program ${program.id}: ` +
          `totalLimit ${oldLimit} -> ${event.program.totalLimit}`,
      );
    });
  }

  /** True if a ledger entry with this source event id already exists. */
  private async alreadyProcessed(
    manager: EntityManager,
    sourceEventId: string,
  ): Promise<boolean> {
    const count = await manager
      .getRepository(CapacityLedgerEntry)
      .count({ where: { sourceEventId } });
    return count > 0;
  }
}
