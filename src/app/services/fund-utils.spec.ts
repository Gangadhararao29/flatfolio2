import {
  calculateRemainingFundPaise,
  formatPaiseAsRupees,
  parseRupeesToPaise,
  sumFundChargesPaise,
} from './fund-utils';

describe('fund paise arithmetic', () => {
  it('parses integer and decimal rupee amounts into exact integer paise', () => {
    expect(parseRupeesToPaise('50000')).toBe(5_000_000);
    expect(parseRupeesToPaise('2,500.50')).toBe(250_050);
    expect(parseRupeesToPaise('0.1')).toBe(10);
    expect(parseRupeesToPaise('0.01')).toBe(1);
    expect(parseRupeesToPaise(199.99)).toBe(19_999);
  });

  it('avoids floating-point rounding drift across multiple charges', () => {
    const charges = [
      { amountPaise: parseRupeesToPaise('0.10') },
      { amountPaise: parseRupeesToPaise('0.20') },
      { amountPaise: parseRupeesToPaise('2500') },
      { amountPaise: parseRupeesToPaise('1200') },
      { amountPaise: parseRupeesToPaise('3000') },
    ];
    expect(sumFundChargesPaise(charges)).toBe(670_030);
    expect(calculateRemainingFundPaise(5_000_000, charges)).toBe(4_329_970);
  });

  it('computes the exact example remaining balance', () => {
    const remaining = calculateRemainingFundPaise(5_000_000, [
      { amountPaise: 250_000 },
      { amountPaise: 120_000 },
      { amountPaise: 300_000 },
    ]);
    expect(remaining).toBe(4_330_000);
    expect(formatPaiseAsRupees(remaining, { currency: true })).toBe('₹43,300');
  });

  it('rejects negative or invalid inputs', () => {
    expect(() => parseRupeesToPaise('')).toThrow();
    expect(() => parseRupeesToPaise('-10')).toThrow();
    expect(() => parseRupeesToPaise('12.345')).toThrow();
  });
});
