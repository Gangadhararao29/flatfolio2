import {
  Apartment,
  isQuantityRateCategory,
  MonthlyBill,
  RateQuantityItem,
} from '../../models/models';
import {
  calculateRoundedFlatTotalCents,
  calculateRoundedMaintenanceTotalCents,
  roundUpRupees,
} from '../bill-calculations';
import { BILL_PDF_LAYOUT } from './bill-pdf-layout';
import {
  BillPdfAdditionalColumn,
  BillPdfFlatRow,
  BillPdfModel,
  BillPdfQuantityRateRow,
} from './bill-pdf.model';

export { roundUpRupees };

function categoryAmount(bill: MonthlyBill, categoryId: string, houseId?: string): number {
  if (houseId) {
    return bill.entries?.[categoryId]?.[houseId] ?? 0;
  }
  return Object.values(bill.entries?.[categoryId] ?? {}).reduce(
    (total, amount) => total + amount,
    0,
  );
}

function customColumnAmount(
  bill: MonthlyBill,
  columnId: string,
  houseId?: string,
): number {
  const column = bill.customColumns?.find((item) => item.id === columnId);
  if (!column) {
    return 0;
  }
  if (houseId) {
    return column.amountsCents[houseId] ?? 0;
  }
  return Object.values(column.amountsCents).reduce((total, amount) => total + amount, 0);
}

function customColumnGroup(
  apartment: Apartment,
  bill: MonthlyBill,
  columnId: string,
): string {
  const column = bill.customColumns?.find((item) => item.id === columnId);
  if (column?.group) {
    return column.group;
  }
  const category = apartment.categories.find((item) => item.id === columnId);
  return category?.group ?? 'others';
}

function formatMonth(month: string): string {
  if (!/^\d{4}-\d{2}$/.test(month)) {
    return month;
  }
  const date = new Date(`${month}-01T00:00:00`);
  return new Intl.DateTimeFormat('en-IN', { month: 'short', year: 'numeric' }).format(date);
}

function previousMonthId(month: string): string {
  if (!/^\d{4}-\d{2}$/.test(month)) {
    return '';
  }
  const [year, monthNumber] = month.split('-').map(Number);
  const date = new Date(year, monthNumber - 2, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function safeFilenamePart(value: string): string {
  return value
    .trim()
    .replace(/[^a-z0-9]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
}

export function buildBillPdfModel(
  apartment: Apartment,
  bill: MonthlyBill,
  exportDate = new Date(),
  baseUrl = BILL_PDF_LAYOUT.appUrl,
): BillPdfModel {
  const groupLabel = (groupId: string): string =>
    apartment.groups.find((group) => group.id === groupId)?.label ?? groupId;

  const expenseRows = apartment.categories.map((category) => ({
    groupId: category.group,
    groupLabel: groupLabel(category.group),
    categoryLabel: category.label,
    amountCents: categoryAmount(bill, category.id),
    isCustomColumn: false,
  }));

  for (const column of bill.customColumns ?? []) {
    expenseRows.push({
      groupId: customColumnGroup(apartment, bill, column.id),
      groupLabel: groupLabel(customColumnGroup(apartment, bill, column.id)),
      categoryLabel: column.label,
      amountCents: customColumnAmount(bill, column.id),
      isCustomColumn: true,
    });
  }

  const expenseGroupTotals = apartment.groups.map((group) => {
    const categoryCents = apartment.categories
      .filter((category) => category.group === group.id)
      .reduce((total, category) => total + categoryAmount(bill, category.id), 0);
    const customCents = (bill.customColumns ?? [])
      .filter((column) => customColumnGroup(apartment, bill, column.id) === group.id)
      .reduce((total, column) => total + customColumnAmount(bill, column.id), 0);
    return { id: group.id, label: group.label, amountCents: categoryCents + customCents };
  });

  const commonGroup = apartment.groups.find((group) => group.id === 'common');
  const commonGroupId = commonGroup?.id ?? 'common';
  const commonExpenseTotalCents = apartment.categories
    .filter((category) => category.group === commonGroupId)
    .reduce((total, category) => total + categoryAmount(bill, category.id), 0)
    + (bill.customColumns ?? [])
      .filter((column) => customColumnGroup(apartment, bill, column.id) === commonGroupId)
      .reduce((total, column) => total + customColumnAmount(bill, column.id), 0);
  const exactCommonAverageCents = apartment.houses.length
    ? commonExpenseTotalCents / apartment.houses.length
    : 0;

  const quantityRateRows: BillPdfQuantityRateRow[] = [];
  const quantityRateItems: Record<string, RateQuantityItem[]> = {};
  for (const category of apartment.categories) {
    if (!isQuantityRateCategory(category)) {
      continue;
    }
    const items = bill.itemizedRates?.[category.id] ?? [];
    quantityRateItems[category.id] = items;
    for (const item of items) {
      quantityRateRows.push({
        categoryLabel: category.label,
        quantity: item.quantity,
        unitCostCents: item.unitCostCents,
        totalCents: Math.round(item.quantity * item.unitCostCents),
      });
    }
  }
  const quantityRateTotalCents = quantityRateRows.reduce(
    (total, row) => total + row.totalCents,
    0,
  );

  const waterGroup = apartment.groups.find((group) => group.allocation === 'usage')
    ?? apartment.groups.find((group) => group.id === 'water');
  const waterGroupId = waterGroup?.id ?? 'water';
  const waterCategories = apartment.categories.filter(
    (category) => category.group === waterGroupId,
  );
  const usageCategory = waterCategories.find((category) => category.usageUnit)
    ?? waterCategories[0];
  const waterUnitLabel = usageCategory?.usageUnit || 'units';

  const readings = bill.meterReadings?.[waterGroupId];
  let totalConsumption = 0;
  let totalPreviousReading = 0;
  let totalCurrentReading = 0;
  if (readings) {
    for (const reading of Object.values(readings)) {
      const previous = Number.isFinite(reading.previous) ? reading.previous : 0;
      const current = Number.isFinite(reading.current) ? reading.current : 0;
      totalPreviousReading += previous;
      totalCurrentReading += current;
      totalConsumption += Math.max(0, current - previous);
    }
  } else if (usageCategory) {
    totalConsumption = Object.values(bill.usage?.[usageCategory.id] ?? {}).reduce(
      (total, units) => total + (Number.isFinite(units) ? units : 0),
      0,
    );
  }

  const totalWaterChargesCents = waterCategories.reduce(
    (total, category) => total + categoryAmount(bill, category.id),
    0,
  ) + (bill.customColumns ?? [])
    .filter((column) => customColumnGroup(apartment, bill, column.id) === waterGroupId)
    .reduce((total, column) => total + customColumnAmount(bill, column.id), 0);

  const additionalColumns: BillPdfAdditionalColumn[] = [];
  for (const column of bill.customColumns ?? []) {
    if (
      customColumnGroup(apartment, bill, column.id) !== commonGroupId
      && customColumnGroup(apartment, bill, column.id) !== waterGroupId
    ) {
      additionalColumns.push({
        id: column.id,
        label: column.label,
        amountsCents: Object.fromEntries(
          apartment.houses.map((house) => [
            house.id,
            column.amountsCents[house.id] ?? 0,
          ]),
        ),
      });
    }
  }
  for (const category of apartment.categories) {
    if (
      category.group !== commonGroupId
      && category.group !== waterGroupId
      && !additionalColumns.some((column) => column.id === category.id)
    ) {
      additionalColumns.push({
        id: category.id,
        label: category.label,
        amountsCents: Object.fromEntries(
          apartment.houses.map((house) => [
            house.id,
            categoryAmount(bill, category.id, house.id),
          ]),
        ),
      });
    }
  }

  const flatRows: BillPdfFlatRow[] = apartment.houses.map((house, index) => {
    const reading = readings?.[house.id];
    const previousReading = reading?.previous ?? 0;
    const currentReading = reading?.current ?? 0;
    const fallbackUsage = usageCategory ? bill.usage?.[usageCategory.id]?.[house.id] : undefined;
    const consumption = readings
      ? Math.max(0, currentReading - previousReading)
      : Number.isFinite(fallbackUsage)
        ? Math.max(0, fallbackUsage as number)
        : 0;

    const waterChargesCents = waterCategories.reduce(
      (total, category) => total + categoryAmount(bill, category.id, house.id),
      0,
    ) + (bill.customColumns ?? [])
      .filter((column) => customColumnGroup(apartment, bill, column.id) === waterGroupId)
      .reduce(
        (total, column) => total + customColumnAmount(bill, column.id, house.id),
        0,
      );

    const commonChargesCents = apartment.categories
      .filter((category) => category.group === commonGroupId)
      .reduce(
        (total, category) => total + categoryAmount(bill, category.id, house.id),
        0,
      ) + (bill.customColumns ?? [])
        .filter((column) => customColumnGroup(apartment, bill, column.id) === commonGroupId)
        .reduce(
          (total, column) => total + customColumnAmount(bill, column.id, house.id),
          0,
        );

    const additionalColumnsForFlat = additionalColumns.map((column) => ({
      ...column,
      amountsCents: {
        [house.id]: column.amountsCents[house.id] ?? 0,
      },
    }));
    const additionalChargesCents = additionalColumnsForFlat.reduce(
      (total, column) => total + (column.amountsCents[house.id] ?? 0),
      0,
    );
    const displayedMaintenanceCents = calculateRoundedFlatTotalCents(bill, house.id);

    return {
      serial: index + 1,
      flatId: house.id,
      flatNumber: house.number,
      previousReading,
      currentReading,
      consumption,
      waterUnitRateCents: totalConsumption > 0
        ? totalWaterChargesCents / totalConsumption
        : null,
      waterChargesCents,
      commonChargesCents,
      additionalColumns: additionalColumnsForFlat,
      additionalChargesCents,
      displayedMaintenanceCents,
    };
  });

  const exportDateText = new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(exportDate);
  const monthText = formatMonth(bill.month);
  const apartmentSlug = safeFilenamePart(apartment.name) || 'apartment';
  const monthSlug = safeFilenamePart(monthText) || safeFilenamePart(bill.month) || 'bill';
  const normalizedBaseUrl = (baseUrl || BILL_PDF_LAYOUT.appUrl).replace(/\/+$/, '');
  const apartmentUrl = apartment.id ? `${normalizedBaseUrl}/${apartment.id}` : normalizedBaseUrl;
  const totalMaintenanceCents = apartment.houses.length > 0
    ? calculateRoundedMaintenanceTotalCents(bill, apartment.houses)
    : 0;

  return {
    apartmentName: apartment.name,
    apartmentLocation: apartment.location,
    apartmentUrl,
    billingMonth: bill.month,
    exportDate: exportDateText,
    documentTitle: `${apartment.name} - ${monthText} Maintenance Bill`,
    filename: `${apartmentSlug}-${monthSlug}-maintenance.pdf`,
    comment: bill.comment?.trim() || null,
    expenseRows,
    expenseGroupTotals,
    commonExpenseTotalCents,
    exactCommonAverageCents,
    quantityRateRows,
    quantityRateTotalCents,
    waterSummary: {
      previousMonth: formatMonth(previousMonthId(bill.month)),
      currentMonth: monthText,
      totalPreviousReading,
      totalCurrentReading,
      totalConsumption,
      totalChargesCents: totalWaterChargesCents,
      effectiveUnitRateCents: totalConsumption > 0
        ? totalWaterChargesCents / totalConsumption
        : null,
      unitLabel: waterUnitLabel,
    },
    additionalColumns,
    flatRows,
    footerTotals: {
      waterChargesCents: flatRows.reduce(
        (total, flat) => total + flat.waterChargesCents,
        0,
      ),
      commonChargesCents: flatRows.reduce(
        (total, flat) => total + flat.commonChargesCents,
        0,
      ),
      additionalChargesCents: flatRows.reduce(
        (total, flat) => total + flat.additionalChargesCents,
        0,
      ),
      maintenanceCents: totalMaintenanceCents,
    },
    quantityRateItems,
  };
}
