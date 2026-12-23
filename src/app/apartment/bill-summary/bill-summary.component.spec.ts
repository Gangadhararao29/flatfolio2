import { TestBed } from '@angular/core/testing';
import { Apartment, MonthlyBill } from '../../models/models';
import { BillSummaryComponent, SummaryGroupView } from './bill-summary.component';

describe('BillSummaryComponent', () => {
  const apartment: Apartment = {
    id: 'apt-1',
    uniqueId: 'apt-1',
    name: 'Green Meadows',
    location: 'Hyderabad',
    startMonth: '2026-01',
    houses: [
      { id: 'h1', number: '101' },
      { id: 'h2', number: '102' },
    ],
    groups: [
      { id: 'common', label: 'Common', allocation: 'equal' },
      { id: 'water', label: 'Water', allocation: 'usage' },
    ],
    categories: [
      { id: 'watchman', label: 'Watchman salary', group: 'common', fixedAmountCents: 0, usageUnit: '' },
      { id: 'manjeera-water', label: 'Manjeera water', group: 'water', fixedAmountCents: 0, usageUnit: 'kL' },
      { id: 'tankers', label: 'Tankers', group: 'water', fixedAmountCents: 0, usageUnit: 'kL', useQuantityRate: true },
    ],
    adminUid: 'admin-1',
    adminEmail: 'admin@example.com',
    adminName: 'Test Admin',
    status: 'active',
  };

  const bill: MonthlyBill = {
    month: '2026-11',
    entries: {
      watchman: { h1: 250000, h2: 250000 },
      'manjeera-water': { h1: 75000, h2: 75000 },
      tankers: { h1: 425000, h2: 425000 },
    },
    totalsCents: {
      watchman: 500000,
      'manjeera-water': 150000,
      tankers: 850000,
    },
    usage: {
      'manjeera-water': { h1: 10, h2: 10 },
      tankers: { h1: 10, h2: 10 },
    },
    itemizedRates: {
      tankers: [
        { quantity: 3, unitCostCents: 150000 },
        { quantity: 2, unitCostCents: 200000 },
      ],
    },
    paid: { h1: true, h2: false },
    customColumns: [],
  };

  const summaryGroups: SummaryGroupView[] = [
    {
      key: 'common',
      label: 'Common',
      categories: [apartment.categories[0]],
      customColumns: [],
      totalCents: 500000,
    },
    {
      key: 'water',
      label: 'Water',
      categories: [apartment.categories[1], apartment.categories[2]],
      customColumns: [],
      totalCents: 1000000,
    },
  ];

  const formatMoney = (cents: number): string => `₹${(cents / 100).toFixed(2)}`;
  const formatRoundedMoney = (cents: number): string => `₹${Math.round(cents / 100)}`;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [BillSummaryComponent],
    }).compileComponents();
  });

  it('renders group headers, category rows, and itemized tanker sub-lines on separate lines', async () => {
    const fixture = TestBed.createComponent(BillSummaryComponent);
    fixture.componentRef.setInput('apartment', apartment);
    fixture.componentRef.setInput('bill', bill);
    fixture.componentRef.setInput('summaryGroups', summaryGroups);
    fixture.componentRef.setInput('maintenanceTotalCents', 1500000);
    fixture.componentRef.setInput('formatMoney', formatMoney);
    fixture.componentRef.setInput('formatRoundedMoney', formatRoundedMoney);
    fixture.componentRef.setInput('formatMonthShort', (m: string) => m);
    fixture.componentRef.setInput(
      'categoryTotalFn',
      (currentBill: MonthlyBill, categoryId: string) => currentBill.totalsCents[categoryId] ?? 0,
    );
    fixture.componentRef.setInput('categoryBreakdownFn', () => '');
    fixture.componentRef.setInput('customColumnTotalFn', () => 0);
    fixture.componentRef.setInput('groupMeterSummaryFn', () => ({
      totalUnits: 20,
      unitPriceCents: 50000,
      unitLabel: 'kL',
    }));

    fixture.detectChanges();
    await fixture.whenStable();

    const el = fixture.nativeElement as HTMLElement;
    const headers = Array.from(el.querySelectorAll('.summary-card-header')).map((node) => ({
      title: node.querySelector('.summary-card-title')?.textContent?.trim(),
      total: node.querySelector('.summary-card-total')?.textContent?.trim(),
    }));
    expect(headers).toEqual([
      { title: 'Common', total: '₹5000.00' },
      { title: 'Water', total: '₹10000.00' },
      { title: 'Total maintenance', total: '₹15000' },
    ]);

    const sublines = Array.from(el.querySelectorAll('.summary-subline')).map((node) =>
      Array.from(node.querySelectorAll('span')).map((span) => span.textContent?.trim()),
    );
    expect(sublines).toEqual([
      ['3 × ₹1500.00', '₹4500.00'],
      ['2 × ₹2000.00', '₹4000.00'],
    ]);
  });

  it('shows single-category breakdown on a new line without duplicating single-item amount', async () => {
    const singleItemBill: MonthlyBill = {
      ...bill,
      totalsCents: { ...bill.totalsCents, tankers: 450000 },
      itemizedRates: {
        tankers: [{ quantity: 3, unitCostCents: 150000 }],
      },
    };
    const singleGroup: SummaryGroupView[] = [
      {
        key: 'water',
        label: 'Water',
        categories: [apartment.categories[2]],
        customColumns: [],
        totalCents: 450000,
      },
    ];

    const fixture = TestBed.createComponent(BillSummaryComponent);
    fixture.componentRef.setInput('apartment', apartment);
    fixture.componentRef.setInput('bill', singleItemBill);
    fixture.componentRef.setInput('summaryGroups', singleGroup);
    fixture.componentRef.setInput('maintenanceTotalCents', 450000);
    fixture.componentRef.setInput('formatMoney', formatMoney);
    fixture.componentRef.setInput('formatRoundedMoney', formatRoundedMoney);
    fixture.componentRef.setInput('formatMonthShort', (m: string) => m);
    fixture.componentRef.setInput(
      'categoryTotalFn',
      (currentBill: MonthlyBill, categoryId: string) => currentBill.totalsCents[categoryId] ?? 0,
    );
    fixture.componentRef.setInput('categoryBreakdownFn', () => '');
    fixture.componentRef.setInput('customColumnTotalFn', () => 0);
    fixture.componentRef.setInput('groupMeterSummaryFn', () => null);

    fixture.detectChanges();
    await fixture.whenStable();

    const el = fixture.nativeElement as HTMLElement;
    const sublineSpans = Array.from(el.querySelectorAll('.summary-subline span')).map((s) =>
      s.textContent?.trim(),
    );
    expect(sublineSpans).toEqual(['3 × ₹1500.00']);
  });
});
