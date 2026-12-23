import { Apartment, DEFAULT_EXPENSE_GROUPS, MonthlyBill } from '../../models/models';
import { BillPdfService } from './bill-pdf.service';

describe('BillPdfService', () => {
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
      {
        id: 'tankers',
        label: 'Tankers',
        group: 'water',
        fixedAmountCents: 0,
        usageUnit: 'kL',
        useQuantityRate: true,
      },
      { id: 'repairs', label: 'Repairs', group: 'others', fixedAmountCents: 0, usageUnit: '' },
    ],
    adminUid: 'admin-1',
    adminEmail: 'admin@example.com',
    adminName: 'Test Admin',
    status: 'active',
  };

  const bill: MonthlyBill = {
    month: '2026-11',
    comment: 'Pump serviced and sump cleaned.',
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
      tankers: [{ quantity: 2, unitCostCents: 250000 }],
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

  function createServiceWithStubbedFont(): BillPdfService {
    const service = new BillPdfService();
    vi.spyOn(
      service as unknown as { getRupeeFontBase64: () => Promise<string> },
      'getRupeeFontBase64',
    ).mockResolvedValue('');
    vi.spyOn(
      service as unknown as {
        createDoc: (
          JsPdf: new (options: unknown) => unknown,
          _model: unknown,
          _font: string,
          options: unknown,
        ) => unknown;
      },
      'createDoc',
    ).mockImplementation((JsPdf, _model, _font, options) => new JsPdf(options));
    return service;
  }

  async function readBlobText(blob: Blob): Promise<string> {
    if (typeof blob.text === 'function') {
      return blob.text();
    }
    return new Response(blob).text();
  }

  it('generates a PDF with footer brand logo text, clickable apartment URL, and no payment status', async () => {
    const service = createServiceWithStubbedFont();
    const blob = await service.generateBlob(apartment, bill);

    expect(blob.type).toBe('application/pdf');
    expect(blob.size).toBeGreaterThan(1000);

    const pdfContent = await readBlobText(blob);
    expect(pdfContent.startsWith('%PDF-')).toBe(true);
    expect(pdfContent).toContain('flatfolio');
    expect(pdfContent).toContain('https://flatfolio2.web.app/apt-1');
    expect(pdfContent).toContain('/URI (https://flatfolio2.web.app/apt-1)');
    expect(pdfContent).toContain('2 x 2,500 = 5,000');
    expect(pdfContent).toContain('50.50');
    expect(pdfContent).toContain('25.01');
    expect(pdfContent).toContain('101');
    expect(pdfContent).not.toContain('101.00');
    expect(pdfContent).not.toContain('Status');
    expect(pdfContent).not.toContain('Pending');
    expect(pdfContent).not.toContain('pending');
  });

  it('handles bills without water meter readings, comments, or paid flats', async () => {
    const service = createServiceWithStubbedFont();
    const minimalBill: MonthlyBill = {
      month: '2026-11',
      entries: { watchman: { h1: 5000, h2: 5000 } },
      totalsCents: { watchman: 10000 },
      usage: {},
      paid: {},
      customColumns: [],
    };

    const blob = await service.generateBlob(apartment, minimalBill);
    const pdfContent = await readBlobText(blob);
    expect(pdfContent.startsWith('%PDF-')).toBe(true);
    expect(pdfContent).not.toContain('Water meter summary');
  });

  it('paginates cleanly across multiple pages for large apartments and long names', async () => {
    const service = createServiceWithStubbedFont();
    const houses = Array.from({ length: 36 }, (_, index) => ({
      id: `h${index + 1}`,
      number: `${101 + index}`,
    }));
    const largeApartment: Apartment = {
      ...apartment,
      name: 'Sri Venkateswara Residency Phase II Apartment Owners Welfare Association',
      houses,
    };
    const largeEntries = Object.fromEntries(houses.map((house) => [house.id, 10000]));
    const largeBill: MonthlyBill = {
      month: '2026-11',
      comment: 'Long monthly maintenance note '.repeat(12).trim(),
      entries: { watchman: largeEntries },
      totalsCents: { watchman: 360000 },
      usage: {},
      paid: Object.fromEntries(houses.map((house, i) => [house.id, i % 2 === 0])),
      customColumns: [],
    };

    const blob = await service.generateBlob(largeApartment, largeBill);
    const pdfContent = await readBlobText(blob);
    expect(pdfContent.startsWith('%PDF-')).toBe(true);
    expect(pdfContent).toContain('Page 2 of 2');
  });

  it('generates a mobile table-oriented PDF with aligned rounding and all sections', async () => {
    const service = createServiceWithStubbedFont();
    const blob = await service.generateBlob(apartment, bill, { layout: 'mobile' });

    expect(blob.type).toBe('application/pdf');
    expect(blob.size).toBeGreaterThan(1000);

    const pdfContent = await readBlobText(blob);
    expect(pdfContent.startsWith('%PDF-')).toBe(true);
    expect(pdfContent).toContain('flatfolio');
    expect(pdfContent).toContain('Expense summary');
    expect(pdfContent).toContain('Water meter summary');
    expect(pdfContent).toContain('Flat-wise maintenance');
    expect(pdfContent).toContain('All flats');
    expect(pdfContent).toContain('2 x 2,500 = 5,000');
    expect(pdfContent).toContain('50.50');
    expect(pdfContent).toContain('25.01');
    expect(pdfContent).toContain('182');
    expect(pdfContent).not.toContain('101.00');
  });

  it('handles large mobile bills with many flats and categories without missing rows', async () => {
    const service = createServiceWithStubbedFont();
    const houses = Array.from({ length: 40 }, (_, index) => ({
      id: `h${index + 1}`,
      number: `${101 + index}`,
    }));
    const categories = [
      { id: 'watchman', label: 'Watchman & Security Services', group: 'common', fixedAmountCents: 0, usageUnit: '' },
      { id: 'cleaning', label: 'Housekeeping & Waste Disposal', group: 'common', fixedAmountCents: 0, usageUnit: '' },
      { id: 'lift', label: 'Lift Annual Maintenance Contract', group: 'common', fixedAmountCents: 0, usageUnit: '' },
      { id: 'tankers', label: 'Water Tankers', group: 'water', fixedAmountCents: 0, usageUnit: 'kL' },
      { id: 'repairs', label: 'Electrical & Plumbing Repairs', group: 'others', fixedAmountCents: 0, usageUnit: '' },
      { id: 'garden', label: 'Gardening & Landscaping', group: 'others', fixedAmountCents: 0, usageUnit: '' },
    ];
    const largeApartment: Apartment = {
      ...apartment,
      name: 'Sri Venkateswara Residency Phase II Owners Welfare Association',
      houses,
      categories,
    };
    const entries: Record<string, Record<string, number>> = {};
    const totalsCents: Record<string, number> = {};
    for (const cat of categories) {
      entries[cat.id] = Object.fromEntries(houses.map((house) => [house.id, 12500]));
      totalsCents[cat.id] = houses.length * 12500;
    }
    const largeBill: MonthlyBill = {
      month: '2026-11',
      comment: 'Detailed monthly maintenance update for all 40 flats including scheduled lift inspection and tank cleaning.',
      entries,
      totalsCents,
      usage: { tankers: Object.fromEntries(houses.map((house, i) => [house.id, 10 + i])) },
      meterReadings: {
        water: Object.fromEntries(
          houses.map((house, i) => [house.id, { previous: 100 + i * 5, current: 110 + i * 6 }]),
        ),
      },
      paid: {},
      customColumns: [
        {
          id: 'festival',
          label: 'Festival Fund',
          group: 'others',
          amountsCents: Object.fromEntries(houses.map((house) => [house.id, 5000])),
        },
      ],
    };

    const blob = await service.generateBlob(largeApartment, largeBill, { layout: 'mobile' });
    const pdfContent = await readBlobText(blob);
    expect(pdfContent.startsWith('%PDF-')).toBe(true);
    expect(pdfContent).toContain('101');
    expect(pdfContent).toContain('140');
    expect(pdfContent).toContain('All flats');
    expect(pdfContent).toContain('Monthly comments');
    expect(pdfContent).toContain('Watchman & Security Services');
  });
});
