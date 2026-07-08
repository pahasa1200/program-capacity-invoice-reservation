/**
 * Kafka message contracts. There is no external schema registry for this
 * take-home, so these shapes are the source of truth (also documented in README).
 */

/** topic: treasury.capacity.updated — single-program incremental limit change. */
export interface CapacityUpdatedMessage {
  /** Stable, unique event id used for dedup (at-least-once safe). */
  eventId: string;
  programId: string;
  /** Signed change applied to the program's totalLimit, in program ccy minor units. */
  limitDelta: number;
  /** ISO timestamp the change was emitted (informational). */
  asOf?: string;
}

export interface ReconciliationProgramSnapshot {
  programId: string;
  currency: string;
  /** Authoritative ceiling, in minor units of `currency`. */
  totalLimit: number;
  /** Treasury's view of reserved; used for drift detection only. */
  reservedAmount?: number;
}

/** topic: treasury.capacity.reconciliation — bulk authoritative snapshot. */
export interface ReconciliationMessage {
  eventId: string;
  /** Monotonic ordering key; snapshots with a lower/equal seq are stale. */
  sequence: number;
  asOf: string;
  programs: ReconciliationProgramSnapshot[];
}

export function parseCapacityUpdated(raw: unknown): CapacityUpdatedMessage {
  const m = raw as Partial<CapacityUpdatedMessage>;
  if (
    typeof m?.eventId !== 'string' ||
    typeof m?.programId !== 'string' ||
    typeof m?.limitDelta !== 'number' ||
    !Number.isInteger(m.limitDelta)
  ) {
    throw new Error('Invalid CapacityUpdatedMessage payload');
  }
  return {
    eventId: m.eventId,
    programId: m.programId,
    limitDelta: m.limitDelta,
    asOf: typeof m.asOf === 'string' ? m.asOf : undefined,
  };
}

export function parseReconciliation(raw: unknown): ReconciliationMessage {
  const m = raw as Partial<ReconciliationMessage>;
  if (
    typeof m?.eventId !== 'string' ||
    typeof m?.sequence !== 'number' ||
    typeof m?.asOf !== 'string' ||
    !Array.isArray(m?.programs)
  ) {
    throw new Error('Invalid ReconciliationMessage payload');
  }
  const programs = m.programs.map((p) => {
    if (
      typeof p?.programId !== 'string' ||
      typeof p?.currency !== 'string' ||
      typeof p?.totalLimit !== 'number' ||
      !Number.isInteger(p.totalLimit)
    ) {
      throw new Error('Invalid ReconciliationProgramSnapshot');
    }
    return {
      programId: p.programId,
      currency: p.currency,
      totalLimit: p.totalLimit,
      reservedAmount:
        typeof p.reservedAmount === 'number' ? p.reservedAmount : undefined,
    };
  });
  return {
    eventId: m.eventId,
    sequence: m.sequence,
    asOf: m.asOf,
    programs,
  };
}
