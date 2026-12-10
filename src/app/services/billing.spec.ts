import { allocateByUsage, allocateEqually, calculateMeterUsage, parseCentsInput } from './billing';

describe('bill allocation', () => {
  it('splits cents evenly without losing any amount', () => {
    expect(allocateEqually(100, ['a', 'b', 'c'])).toEqual({ a: 34, b: 33, c: 33 });
  });

  it('splits negative amounts evenly without losing any amount', () => {
    expect(allocateEqually(-100, ['a', 'b', 'c'])).toEqual({ a: -34, b: -33, c: -33 });
  });

  it('allocates usage charges proportionally and preserves the invoice total', () => {
    expect(allocateByUsage(101, { a: 1, b: 2, c: 1 }, ['a', 'b', 'c'])).toEqual({
      a: 25,
      b: 51,
      c: 25,
    });
  });

  it('allocates negative usage amounts proportionally and preserves the invoice total', () => {
    expect(allocateByUsage(-101, { a: 1, b: 2, c: 1 }, ['a', 'b', 'c'])).toEqual({
      a: -25,
      b: -51,
      c: -25,
    });
  });

  it('rejects a usage-based bill with no usage to allocate', () => {
    expect(() => allocateByUsage(100, { a: 0, b: 0 }, ['a', 'b'])).toThrow(
      'Enter non-zero usage for at least one flat to allocate this expense.',
    );
  });

  it('parses string and number inputs as cents and treats empty inputs as zero', () => {
    expect(parseCentsInput('12.34', 'Charge')).toBe(1234);
    expect(parseCentsInput(12.34, 'Charge')).toBe(1234);
    expect(parseCentsInput(null, 'Charge')).toBe(0);
  });

  it('calculates usage from current and previous meter readings', () => {
    expect(calculateMeterUsage('12.5', '20', 'flat A')).toBe(7.5);
    expect(calculateMeterUsage('', '4', 'flat B')).toBe(4);
  });

  it('splits a grouped invoice total according to each flat meter difference', () => {
    const usage = {
      a: calculateMeterUsage(10, 12, 'flat A'),
      b: calculateMeterUsage(20, 24, 'flat B'),
    };

    expect(allocateByUsage(1500, usage, ['a', 'b'])).toEqual({ a: 500, b: 1000 });
  });

  it('requires a current meter reading and rejects a lower current reading', () => {
    expect(() => calculateMeterUsage(2, '', 'flat A')).toThrow('Enter a valid current reading for flat A.');
    expect(() => calculateMeterUsage(5, 4, 'flat A')).toThrow(
      'The current reading cannot be less than the previous reading for flat A.',
    );
  });

  it('parses negative amounts and rejects unsafe monetary inputs', () => {
    expect(parseCentsInput('-12.34', 'Charge')).toBe(-1234);
    expect(() => parseCentsInput(Number.MAX_VALUE, 'Charge')).toThrow(
      'Charge must be a valid amount.',
    );
  });
});
