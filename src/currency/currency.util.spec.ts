import { convertMinorUnits, formatRate } from './currency.util';

describe('currency.util', () => {
  describe('convertMinorUnits', () => {
    it('returns the same amount for a 1:1 rate', () => {
      expect(convertMinorUnits(100_00, 1)).toBe(100_00);
    });

    it('rounds to the nearest minor unit (half-up)', () => {
      // 12345 * 0.79 = 9752.55 -> 9753
      expect(convertMinorUnits(12345, 0.79)).toBe(9753);
    });

    it('handles conversions that scale up', () => {
      // €100,000.00 -> USD at 1.0870 => $108,700.00
      expect(convertMinorUnits(100_000_00, 1.087)).toBe(108_700_00);
    });
  });

  describe('formatRate', () => {
    it('serializes with fixed precision', () => {
      expect(formatRate(1.087)).toBe('1.0870000000');
    });
  });
});
