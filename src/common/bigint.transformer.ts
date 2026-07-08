import { ValueTransformer } from 'typeorm';

/**
 * Postgres BIGINT is returned by the driver as a string to avoid precision loss.
 * All monetary amounts in this service are stored as integer minor units (cents),
 * with a maximum realistic magnitude far below Number.MAX_SAFE_INTEGER (2^53),
 * so representing them as JS numbers in the domain layer is safe and ergonomic.
 */
export const bigintTransformer: ValueTransformer = {
  to: (value?: number | null): string | null =>
    value === null || value === undefined ? null : String(value),
  from: (value?: string | null): number | null =>
    value === null || value === undefined ? null : Number(value),
};
