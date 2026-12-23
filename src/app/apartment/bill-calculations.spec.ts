import { Apartment, ChargeCategory, DEFAULT_EXPENSE_GROUPS, MonthlyBill } from '../models/models';
import {
  calculateRoundedFlatTotalCents,
  calculateRoundedMaintenanceTotalCents,
  computeCollectionStats,
  computeMonthlyTrend,
  formatBillShareSummary,
  formatRateBreakdown,
  formatRoundedRupeeAmount,
  formatRupeeAmount,
  parseRateItemDrafts,
  previewCategoryAllocation,
  previewRateItemDraftsTotalCents,
} from './bill-calculations';

describe('bill calculations and share helpers', () => {
  const apartment: Apartment = {
    id: 'apt-1',
    uniqueId: 'apt-1',
    name: 'Maple Residency',
    location: 'Indiranagar',
    startMonth: '2026-10',
    houses: [
      { id: 'h1', number: '101' },
      { id: 'h2', number: '102' },
    ],
    groups: DEFAULT_EXPENSE_GROUPS,
    categories: [
      { id: 'watchman', label: 'Watchman', group: 'common', fixedAmountCents: 0, usageUnit: '' },
      { id: 'water', label: 'Water', group: 'water', fixedAmountCents: 0, usageUnit: 'kL' },
    ],
    adminUid: 'admin-1',
    adminEmail: 'admin@example.com',
    adminName: 'Test Admin',
    status: 'active',
  };

  const bill: MonthlyBill = {
    month: '2026-11',
    comment: 'Pump serviced on 10th.',
    entries: {
      watchman: { h1: 10000, h2: 10000 },
      water: { h1: 3000, h2: 6000 },
    },
    totalsCents: { watchman: 20000, water: 9000 },
    usage: { water: { h1: 10, h2: 20 } },
    paid: { h1: true, h2: false },
    customColumns: [],
  };

  it('computes paid, unpaid, collected, and pending collection stats', () => {
    const stats = computeCollectionStats(bill, apartment, (target, houseId) =>
      Object.values(target.entries).reduce((sum, map) => sum + (map[houseId] ?? 0), 0),
    );

    expect(stats).toEqual({
      paidCount: 1,
      unpaidCount: 1,
      totalHouses: 2,
      collectedCents: 13000,
      pendingCents: 16000,
      totalCents: 29000,
    });
  });

  it('previews equal and usage allocations without throwing on incomplete inputs', () => {
    const equalCat: ChargeCategory = apartment.categories[0];
    const equalPreview = previewCategoryAllocation(
      equalCat,
      'equal',
      { total: '201', amounts: {}, usage: {} },
      ['h1', 'h2'],
    );
    expect(equalPreview.error).toBeNull();
    expect(equalPreview.totalCents).toBe(20100);
    expect(equalPreview.amounts).toEqual({ h1: 10050, h2: 10050 });

    const reversedEqualPreview = previewCategoryAllocation(
      equalCat,
      'equal',
      { total: '1', amounts: {}, usage: {} },
      ['h1', 'h2', 'h3'],
      undefined,
      true,
    );
    expect(reversedEqualPreview.amounts).toEqual({ h1: 33, h2: 33, h3: 34 });

    const waterCat: ChargeCategory = apartment.categories[1];
    const invalidWaterPreview = previewCategoryAllocation(
      waterCat,
      'usage',
      { total: '90', amounts: {}, usage: {} },
      ['h1', 'h2'],
      { h1: 0, h2: 0 },
    );
    expect(invalidWaterPreview.error).toContain('non-zero usage');
  });

  it('formats a shareable summary listing pending flats and link', () => {
    const summary = formatBillShareSummary({
      apartment,
      bill,
      monthLabel: 'Nov 2026',
      url: 'https://flatfolio2.web.app/apt-1',
      formatMoney: (cents) => `₹${(cents / 100).toFixed(2)}`,
      maintenanceTotalCents: 29000,
      groupSummaries: [
        { label: 'Common', totalCents: 20000 },
        { label: 'Water', totalCents: 9000 },
      ],
      totalForHouse: (houseId) => (houseId === 'h1' ? 13000 : 16000),
    });

    expect(summary).toContain('*Maple Residency* — Nov 2026 Maintenance');
    expect(summary).toContain('1/2 flats paid');
    expect(summary).toContain('Flat 102: ₹160.00');
    expect(summary).toContain('Note: Pump serviced on 10th.');
    expect(summary).toContain('https://flatfolio2.web.app/apt-1');
  });

  it('computes monthly trend bars sorted chronologically and skips single-month history', () => {
    expect(computeMonthlyTrend([bill], '2026-11', () => 29000)).toEqual([]);

    const olderBill: MonthlyBill = {
      ...bill,
      month: '2026-10',
      entries: { watchman: { h1: 7250, h2: 7250 } },
    };
    const trend = computeMonthlyTrend([bill, olderBill], '2026-11', (item) =>
      Object.values(item.entries).reduce(
        (sum, map) => sum + Object.values(map).reduce((inner, amt) => inner + amt, 0),
        0,
      ),
    );

    expect(trend).toEqual([
      { month: '2026-10', totalCents: 14500, heightPercent: 50, isSelected: false },
      { month: '2026-11', totalCents: 29000, heightPercent: 100, isSelected: true },
    ]);
  });

  it('calculates and formats itemized quantity × cost entries for tankers', () => {
    const parsed = parseRateItemDrafts(
      [
        { id: '1', quantity: '3', unitCost: '1500' },
        { id: '2', quantity: '2', unitCost: '2000' },
        { id: '3', quantity: '', unitCost: '' },
      ],
      'Tankers',
    );
    expect(parsed.totalCents).toBe(850000);
    expect(parsed.items).toEqual([
      { quantity: 3, unitCostCents: 150000 },
      { quantity: 2, unitCostCents: 200000 },
    ]);
    expect(formatRateBreakdown(parsed.items, (cents) => `₹${cents / 100}`)).toBe(
      '3 × ₹1500 + 2 × ₹2000',
    );

    const incomplete = previewRateItemDraftsTotalCents([{ id: '1', quantity: '6', unitCost: '' }]);
    expect(incomplete.error).toContain('Enter both count and per-unit cost');
  });

  it('rounds final flat totals up to whole rupees and sums them for maintenance total', () => {
    const fractionalBill: MonthlyBill = {
      ...bill,
      entries: {
        watchman: { h1: 5050, h2: 5050 },
        water: { h1: 2501, h2: 2500 },
      },
      customColumns: [
        {
          id: 'generator',
          label: 'Generator',
          group: 'others',
          amountsCents: { h1: 501, h2: 500 },
        },
      ],
    };

    expect(calculateRoundedFlatTotalCents(fractionalBill, 'h1')).toBe(8100);
    expect(calculateRoundedFlatTotalCents(fractionalBill, 'h2')).toBe(8100);
    expect(calculateRoundedMaintenanceTotalCents(fractionalBill, apartment.houses)).toBe(16200);
    expect(calculateRoundedMaintenanceTotalCents(fractionalBill)).toBe(16200);
  });

  it('formats rupee amounts omitting .00 on whole rupees and keeping 2 decimals for paise', () => {
    expect(formatRupeeAmount(5000, { currency: true })).toBe('₹50');
    expect(formatRupeeAmount(5050, { currency: true })).toBe('₹50.50');
    expect(formatRupeeAmount(5005, { currency: true })).toBe('₹50.05');
    expect(formatRupeeAmount(3333.333, { currency: true })).toBe('₹33.33');
    expect(formatRupeeAmount(29999.9, { currency: true })).toBe('₹300');
    expect(formatRupeeAmount(-0.1, { currency: true })).toBe('₹0');
    expect(formatRupeeAmount(500000)).toBe('5,000');
    expect(formatRupeeAmount(500050)).toBe('5,000.50');
    expect(formatRoundedRupeeAmount(5001, { currency: true })).toBe('₹51');
    expect(formatRoundedRupeeAmount(5000, { currency: true })).toBe('₹50');
  });
});
