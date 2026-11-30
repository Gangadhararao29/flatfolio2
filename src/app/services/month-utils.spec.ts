import {
  isEditableMonthId,
  isValidMonthId,
  monthRangeDescending,
  nextBillMonthId,
  nextMonthId,
  previousMonthId,
} from './month-utils';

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

  it('prepares the earliest missing bill month in postpaid order', () => {
    const december = new Date(2026, 11, 15);

    expect(nextBillMonthId([], '2026-01', december)).toBe('2026-11');
    expect(nextBillMonthId(['2026-11'], '2026-01', december)).toBe('2026-12');
    expect(nextBillMonthId(['2026-11', '2026-12'], '2026-01', december)).toBe('2027-01');
    expect(nextBillMonthId([], '2026-12', december)).toBe('2026-12');
  });

  it('allows the previous, current, and next month to be edited', () => {
    const november = new Date(2026, 10, 15);

    expect(previousMonthId(new Date(2027, 0, 15))).toBe('2026-12');
    expect(isEditableMonthId('2026-10', november)).toBe(true);
    expect(isEditableMonthId('2026-11', november)).toBe(true);
    expect(isEditableMonthId('2026-12', november)).toBe(true);
    expect(isEditableMonthId('2026-09', november)).toBe(false);
  });
});
