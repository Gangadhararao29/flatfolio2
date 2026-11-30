import { generateHouseNumbersForFloors } from './apartment-admin.page';

describe('house number generation', () => {
  it('generates ground and numbered upper-floor houses', () => {
    expect(generateHouseNumbersForFloors(2, 2, true)).toEqual([
      'G01',
      'G02',
      '101',
      '102',
      '201',
      '202',
    ]);
  });

  it('can generate upper floors without ground-floor houses', () => {
    expect(generateHouseNumbersForFloors(1, 2, false)).toEqual(['101', '102']);
  });

  it('can number the same flat position across floors before moving to the next', () => {
    expect(generateHouseNumbersForFloors(2, 2, false, 'position')).toEqual([
      '101',
      '201',
      '102',
      '202',
    ]);
  });

  it('keeps ground-floor flats first when numbering across upper floors', () => {
    expect(generateHouseNumbersForFloors(2, 2, true, 'position')).toEqual([
      'G01',
      'G02',
      '101',
      '201',
      '102',
      '202',
    ]);
  });

  it('rejects generation with no floors or ground floor', () => {
    expect(() => generateHouseNumbersForFloors(0, 2, false)).toThrow(
      'Include the ground floor or add at least one upper floor.',
    );
  });
});
