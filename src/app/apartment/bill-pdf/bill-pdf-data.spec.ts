import { Apartment, DEFAULT_EXPENSE_GROUPS, MonthlyBill } from '../../models/models';
import { buildBillPdfModel, roundUpRupees } from './bill-pdf-data';
import { formatPdfAmount, formatPdfReading } from './bill-pdf-layout';

describe('bill PDF data transformation', () => {
  const apartment: Apartment = {
    id: 'apt-1',
    uniqueId: 'apt-1',
    name: 'Trinayani Nilayam',
    location: 'Hyderabad',
    startMonth: '2026-10',
    houses: [
      { id: 'h1', number: '101' },
      { id: 'h2', number: '102' },
    ],
    groups: DEFAULT_EXPENSE_GROUPS,
    categories: [
      { id: 'watchman', label: 'Watchman', group: 'common', fixedAmountCents: 0, usageUnit: '' },
      { id: 'tankers', label: 'Tankers', group: 'water', fixedAmountCents: 0, usageUnit: 'kL', useQuantityRate: true },
      { id: 'repairs', label: 'Repairs', group: 'others', fixedAmountCents: 0, usageUnit: '' },
    ],
    adminUid: 'admin-1',
    adminEmail: 'admin@example.com',
    adminName: 'Test Admin',
    status: 'active',
  };

  const bill: MonthlyBill = {
    month: '2026-11',
    comment: 'Pump serviced.',
    entries: {
      watchman: { h1: 5050, h2: 5050 },
      tankers: { h1: 2501, h2: 2500 },
      repairs: { h1: 1001, h2: 1000 },
    },
    totalsCents: { watchman: 10100, tankers: 5001, repairs: 2001 },
    usage: { tankers: { h1: 10, h2: 20 } },
    meterReadings: {
      water: {
        h1: { previous: 100, current: 110 },
        h2: { previous: 200, current: 220 },
      },
    },
    itemizedRates: {
      tankers: [
        { quantity: 2, unitCostCents: 150000 },
        { quantity: 1, unitCostCents: 200000 },
      ],
    },
    paid: { h1: true, h2: false },
    customColumns: [
      {
        id: 'generator',
        label: 'Generator',
        group: 'others',
        amountsCents: { h1: 501, h2: 500 },
      },
    ],
  };

  it('rounds cents up to whole rupees', () => {
    expect(roundUpRupees(1)).toBe(100);
    expect(roundUpRupees(100)).toBe(100);
    expect(roundUpRupees(101)).toBe(200);
  });

  it('builds a complete dynamic PDF model without mutating inputs', () => {
    const apartmentBefore = JSON.stringify(apartment);
    const billBefore = JSON.stringify(bill);
    const model = buildBillPdfModel(apartment, bill, new Date('2026-12-10T00:00:00'));

    expect(model.apartmentName).toBe('Trinayani Nilayam');
    expect(model.apartmentUrl).toBe('https://flatfolio2.web.app/apt-1');
    expect(model.billingMonth).toBe('2026-11');
    expect(model.comment).toBe('Pump serviced.');
    expect(model.commonExpenseTotalCents).toBe(10100);
    expect(model.exactCommonAverageCents).toBe(5050);
    expect(model.quantityRateTotalCents).toBe(500000);
    expect(model.waterSummary.totalConsumption).toBe(30);
    expect(model.waterSummary.totalPreviousReading).toBe(300);
    expect(model.waterSummary.totalCurrentReading).toBe(330);
    expect(model.waterSummary.previousMonth).toBe('Oct 2026');
    expect(model.additionalColumns.map((column) => column.label)).toEqual([
      'Generator',
      'Repairs',
    ]);
    expect(model.flatRows).toHaveLength(2);
    expect(model.flatRows[0].waterChargesCents).toBe(2501);
    expect(model.flatRows[0].commonChargesCents).toBe(5050);
    expect(model.flatRows[0].additionalChargesCents).toBe(1502);
    expect(model.flatRows[0].displayedMaintenanceCents).toBe(9100);
    expect(model.flatRows[1].displayedMaintenanceCents).toBe(9100);
    expect(model.footerTotals.waterChargesCents).toBe(5001);
    expect(model.footerTotals.commonChargesCents).toBe(10100);
    expect(model.footerTotals.additionalChargesCents).toBe(3002);
    expect(model.footerTotals.maintenanceCents).toBe(18200);
    expect(JSON.stringify(apartment)).toBe(apartmentBefore);
    expect(JSON.stringify(bill)).toBe(billBefore);
  });

  it('handles missing readings and custom-only additional groups', () => {
    const missing: MonthlyBill = {
      ...bill,
      meterReadings: undefined,
      customColumns: [],
    };
    const model = buildBillPdfModel(apartment, missing, new Date('2026-12-10T00:00:00'), 'https://example.com/');
    expect(model.apartmentUrl).toBe('https://example.com/apt-1');
    expect(model.flatRows[0].previousReading).toBe(0);
    expect(model.flatRows[0].currentReading).toBe(0);
    expect(model.flatRows[0].consumption).toBe(10);
    expect(model.flatRows[1].consumption).toBe(20);
  });

  it('formats PDF amounts without .00 on whole rupees and with 2 decimals when paise are non-zero', () => {
    expect(formatPdfAmount(10100)).toBe('101');
    expect(formatPdfAmount(5050)).toBe('50.50');
    expect(formatPdfAmount(2501)).toBe('25.01');
    expect(formatPdfAmount(18200, 0)).toBe('182');
  });

  it('formats meter readings cleanly without trailing decimals on whole numbers', () => {
    expect(formatPdfReading(100)).toBe('100');
    expect(formatPdfReading(100.5)).toBe('100.50');
    expect(formatPdfReading(Number.NaN)).toBe('0');
  });
});
