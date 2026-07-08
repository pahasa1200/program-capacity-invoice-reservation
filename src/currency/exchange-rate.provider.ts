import { Injectable } from '@nestjs/common';

export const EXCHANGE_RATE_PROVIDER = 'EXCHANGE_RATE_PROVIDER';

export interface ExchangeRateProvider {
  /**
   * Returns the rate to convert 1 minor unit of `from` into minor units of
   * `to` (both assumed 2-decimal ISO 4217 currencies). Multiply an integer
   * amount in `from` minor units by this rate to get `to` minor units.
   */
  getRate(from: string, to: string): number;
}

/**
 * Mock provider backed by a static USD-referenced table. Cross rates are derived
 * via USD. Swapping in a real FX feed is a one-line change: bind
 * EXCHANGE_RATE_PROVIDER to an implementation that calls the live feed.
 */
@Injectable()
export class MockExchangeRateProvider implements ExchangeRateProvider {
  /** Units of the currency per 1 USD. */
  private readonly usdRates: Record<string, number> = {
    USD: 1,
    EUR: 0.92,
    GBP: 0.79,
    JPY: 157.0,
    CHF: 0.88,
    CAD: 1.36,
    AUD: 1.51,
  };

  getRate(from: string, to: string): number {
    const f = from.toUpperCase();
    const t = to.toUpperCase();
    if (f === t) return 1;

    const fromPerUsd = this.usdRates[f];
    const toPerUsd = this.usdRates[t];
    if (fromPerUsd === undefined) {
      throw new Error(`No exchange rate available for currency "${f}"`);
    }
    if (toPerUsd === undefined) {
      throw new Error(`No exchange rate available for currency "${t}"`);
    }
    // 1 `from` = (1 / fromPerUsd) USD = (toPerUsd / fromPerUsd) `to`.
    return toPerUsd / fromPerUsd;
  }
}
