import { MockExchangeRateProvider } from './exchange-rate.provider';

describe('MockExchangeRateProvider', () => {
  const provider = new MockExchangeRateProvider();

  it('returns 1 for identical currencies', () => {
    expect(provider.getRate('USD', 'USD')).toBe(1);
    expect(provider.getRate('eur', 'EUR')).toBe(1);
  });

  it('computes cross rates via USD', () => {
    // EUR->USD: toPerUsd(USD)=1, fromPerUsd(EUR)=0.92 => 1/0.92
    expect(provider.getRate('EUR', 'USD')).toBeCloseTo(1 / 0.92, 8);
    // USD->EUR is the inverse
    expect(provider.getRate('USD', 'EUR')).toBeCloseTo(0.92, 8);
  });

  it('is case-insensitive', () => {
    expect(provider.getRate('gbp', 'usd')).toBeCloseTo(1 / 0.79, 8);
  });

  it('throws for an unknown currency', () => {
    expect(() => provider.getRate('XXX', 'USD')).toThrow(/XXX/);
  });
});
