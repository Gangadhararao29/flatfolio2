import { isValidMonthId, monthRangeDescending, nextMonthId } from './month-utils';

describe('month utilities', () => {
  it('creates a reverse-chronological range across years', () => {
    expect(monthRangeDescending('2026-11', '2027-01')).toEqual([
      '2027-01',
      '2026-12',
      '2026-11',
    ]);
  });

  it('rejects invalid month IDs and reversed ranges', () => {
    expect(isValidMonthId('2026-13')).toBe(false);
    expect(monthRangeDescending('2027-01', '2026-11')).toEqual([]);
  });

  it('gets the following month across a year boundary', () => {
    expect(nextMonthId(new Date(2026, 11, 30))).toBe('2027-01');
  });
});
