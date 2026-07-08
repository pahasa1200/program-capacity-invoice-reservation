/** Number of decimals we serialize the locked FX rate with. */
export const FX_RATE_SCALE = 10;

/**
 * Convert an integer amount in source minor units to destination minor units
 * using `rate`, rounding half-up to the nearest minor unit. Both currencies are
 * assumed to use 2-decimal minor units (documented limitation).
 */
export function convertMinorUnits(amount: number, rate: number): number {
  return Math.round(amount * rate);
}

/** Serialize a rate to a stable fixed-precision string for storage. */
export function formatRate(rate: number): string {
  return rate.toFixed(FX_RATE_SCALE);
}
