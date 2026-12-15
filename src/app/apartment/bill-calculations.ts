import {
  AllocationMethod,
  Apartment,
  ChargeCategory,
  MonthlyBill,
  RateQuantityItem,
} from '../models/models';
import { allocateByUsage, allocateEqually, parseCentsInput } from '../services/billing';

export function roundUpRupees(cents: number): number {
  if (!Number.isFinite(cents)) {
    return 0;
  }
  return Math.max(0, Math.ceil(cents / 100) * 100);
}

export function formatRupeeAmount(
  cents: number,
  options: { currency?: boolean; fractionDigits?: number } = {},
): string {
  const safeCents = Number.isFinite(cents) ? cents : 0;
  const roundedCents = Math.round(safeCents);
  const normalizedCents = roundedCents === 0 ? 0 : roundedCents;
  const fractionDigits = options.fractionDigits ?? (normalizedCents % 100 === 0 ? 0 : 2);
  const value = options.fractionDigits === undefined ? normalizedCents / 100 : safeCents / 100;

  return new Intl.NumberFormat('en-IN', {
    ...(options.currency ? { style: 'currency' as const, currency: 'INR' } : {}),
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }).format(value === 0 ? 0 : value);
}

export function formatRoundedRupeeAmount(
  cents: number,
  options: { currency?: boolean } = {},
): string {
  return formatRupeeAmount(roundUpRupees(cents), {
    ...options,
    fractionDigits: 0,
  });
}

export function calculateRoundedFlatTotalCents(bill: MonthlyBill, houseId: string): number {
  const categoryTotal = Object.values(bill.entries ?? {}).reduce(
    (total, amounts) => total + (amounts[houseId] ?? 0),
    0,
  );
  const customTotal = (bill.customColumns ?? []).reduce(
    (total, column) => total + (column.amountsCents[houseId] ?? 0),
    0,
  );
  return roundUpRupees(categoryTotal + customTotal);
}

export function calculateRoundedMaintenanceTotalCents(
  bill: MonthlyBill,
  houses: Apartment['houses'] = [],
): number {
  if (houses.length > 0) {
    return houses.reduce(
      (total, house) => total + calculateRoundedFlatTotalCents(bill, house.id),
      0,
    );
  }
  const categoryTotal = Object.values(bill.entries ?? {}).reduce(
    (total, amounts) => total + Object.values(amounts).reduce((sum, amount) => sum + amount, 0),
    0,
  );
  const customTotal = (bill.customColumns ?? []).reduce(
    (total, column) =>
      total + Object.values(column.amountsCents).reduce((sum, amount) => sum + amount, 0),
    0,
  );
  return roundUpRupees(categoryTotal + customTotal);
}

export interface RateItemDraft {
  id: string;
  quantity: string | number | null;
  unitCost: string | number | null;
}

export function parseRateItemDrafts(
  items: RateItemDraft[],
  fieldLabel: string,
): { items: RateQuantityItem[]; totalCents: number } {
  const parsed: RateQuantityItem[] = [];
  let totalCents = 0;

  for (const row of items) {
    const qtyRaw = row.quantity == null ? '' : String(row.quantity).trim();
    const costRaw = row.unitCost == null ? '' : String(row.unitCost).trim();
    if (!qtyRaw && !costRaw) {
      continue;
    }
    if (!qtyRaw || !costRaw) {
      throw new Error(`Enter both count and per-unit cost for ${fieldLabel}.`);
    }

    const quantity = Number(qtyRaw);
    if (!Number.isFinite(quantity) || quantity < 0) {
      throw new Error(`${fieldLabel} count must be a non-negative number.`);
    }
    const unitCostCents = parseCentsInput(costRaw, `${fieldLabel} unit cost`);
    const rowTotalCents = Math.round(quantity * unitCostCents);
    if (!Number.isSafeInteger(rowTotalCents)) {
      throw new Error(`${fieldLabel} total is too large.`);
    }
    parsed.push({ quantity, unitCostCents });
    totalCents += rowTotalCents;
  }

  return { items: parsed, totalCents };
}

export function previewRateItemDraftsTotalCents(items: RateItemDraft[]): {
  totalCents: number;
  totalQuantity: number;
  error: string | null;
} {
  try {
    const parsed = parseRateItemDrafts(items, 'Rate');
    return {
      totalCents: parsed.totalCents,
      totalQuantity: parsed.items.reduce((sum, item) => sum + item.quantity, 0),
      error: null,
    };
  } catch (error) {
    return {
      totalCents: 0,
      totalQuantity: 0,
      error: error instanceof Error ? error.message : 'Check count and cost inputs.',
    };
  }
}

export function formatRateBreakdown(
  items: RateQuantityItem[] | undefined,
  formatMoney: (cents: number) => string,
): string {
  if (!items || items.length === 0) {
    return '';
  }
  return items
    .map((item) => `${item.quantity} × ${formatMoney(item.unitCostCents)}`)
    .join(' + ');
}

export interface CollectionStats {
  paidCount: number;
  unpaidCount: number;
  totalHouses: number;
  collectedCents: number;
  pendingCents: number;
  totalCents: number;
}

export interface LiveAllocationPreview {
  amounts: Record<string, number>;
  totalCents: number;
  error: string | null;
}

export interface MonthlyTrendPoint {
  month: string;
  totalCents: number;
  heightPercent: number;
  isSelected: boolean;
}

export function computeMonthlyTrend(
  bills: MonthlyBill[],
  selectedMonth: string,
  maintenanceTotalFn: (bill: MonthlyBill) => number,
  limit = 6,
): MonthlyTrendPoint[] {
  const recent = bills
    .slice()
    .sort((left, right) => left.month.localeCompare(right.month))
    .slice(-limit);
  if (recent.length < 2) {
    return [];
  }

  const totals = recent.map((bill) => maintenanceTotalFn(bill));
  const maxTotal = Math.max(...totals, 1);

  return recent.map((bill, index) => ({
    month: bill.month,
    totalCents: totals[index],
    heightPercent: Math.max(12, Math.round((totals[index] / maxTotal) * 100)),
    isSelected: bill.month === selectedMonth,
  }));
}

export function computeCollectionStats(
  bill: MonthlyBill,
  apartment: Apartment,
  totalForHouseFn: (bill: MonthlyBill, houseId: string) => number,
): CollectionStats {
  let paidCount = 0;
  let collectedCents = 0;
  let pendingCents = 0;

  for (const house of apartment.houses) {
    const amount = totalForHouseFn(bill, house.id);
    if (bill.paid?.[house.id]) {
      paidCount += 1;
      collectedCents += amount;
    } else {
      pendingCents += amount;
    }
  }

  return {
    paidCount,
    unpaidCount: apartment.houses.length - paidCount,
    totalHouses: apartment.houses.length,
    collectedCents,
    pendingCents,
    totalCents: collectedCents + pendingCents,
  };
}

export function previewCategoryAllocation(
  category: ChargeCategory,
  allocation: AllocationMethod,
  draft: {
    total: string | number | null;
    amounts: Record<string, string | number | null>;
    usage: Record<string, string | number | null>;
  },
  houseIds: string[],
  waterUsage?: Record<string, number>,
  reverseRemainders = false,
): LiveAllocationPreview {
  if (houseIds.length === 0) {
    return { amounts: {}, totalCents: 0, error: null };
  }

  try {
    switch (allocation) {
      case 'fixed': {
        const amounts = Object.fromEntries(houseIds.map((id) => [id, category.fixedAmountCents]));
        const totalCents = category.fixedAmountCents * houseIds.length;
        return { amounts, totalCents, error: null };
      }
      case 'equal': {
        const totalCents = parseCentsInput(draft.total, `${category.label} total`);
        return {
          amounts: allocateEqually(totalCents, houseIds, reverseRemainders),
          totalCents,
          error: null,
        };
      }
      case 'manual': {
        const amounts = Object.fromEntries(
          houseIds.map((id) => [id, parseCentsInput(draft.amounts[id] ?? '', category.label)]),
        );
        const totalCents = Object.values(amounts).reduce((sum, val) => sum + val, 0);
        return { amounts, totalCents, error: null };
      }
      case 'usage': {
        const totalCents = parseCentsInput(draft.total, `${category.label} total`);
        if (totalCents === 0) {
          return {
            amounts: Object.fromEntries(houseIds.map((id) => [id, 0])),
            totalCents: 0,
            error: null,
          };
        }
        const usageMap = category.group === 'water' && waterUsage
          ? waterUsage
          : Object.fromEntries(
              houseIds.map((id) => {
                const raw = draft.usage[id];
                const value = raw == null || String(raw).trim() === '' ? 0 : Number(raw);
                if (!Number.isFinite(value) || value < 0) {
                  throw new Error('Enter valid non-negative usage values.');
                }
                return [id, value];
              }),
            );
        const amounts = allocateByUsage(totalCents, usageMap, houseIds, reverseRemainders);
        return { amounts, totalCents, error: null };
      }
    }
  } catch (error) {
    return {
      amounts: {},
      totalCents: 0,
      error: error instanceof Error ? error.message : 'Check inputs to preview split.',
    };
  }
}

export function formatBillShareSummary(input: {
  apartment: Apartment;
  bill: MonthlyBill;
  monthLabel: string;
  url: string;
  formatMoney: (cents: number) => string;
  maintenanceTotalCents: number;
  groupSummaries: Array<{ label: string; totalCents: number }>;
  totalForHouse: (houseId: string) => number;
}): string {
  const { apartment, bill, monthLabel, url, formatMoney, maintenanceTotalCents, groupSummaries, totalForHouse } = input;
  const unpaidFlats = apartment.houses.filter((house) => !bill.paid?.[house.id]);
  const paidCount = apartment.houses.length - unpaidFlats.length;

  const lines: string[] = [
    `*${apartment.name}* — ${monthLabel} Maintenance`,
    `Total: *${formatMoney(maintenanceTotalCents)}* (${paidCount}/${apartment.houses.length} flats paid)`,
    '',
    ...groupSummaries.map((group) => `• ${group.label}: ${formatMoney(group.totalCents)}`),
  ];

  if (unpaidFlats.length > 0) {
    lines.push('');
    lines.push('Pending flats:');
    for (const flat of unpaidFlats) {
      lines.push(`• Flat ${flat.number}: ${formatMoney(totalForHouse(flat.id))}`);
    }
  } else {
    lines.push('');
    lines.push('All flats paid.');
  }

  if (bill.comment?.trim()) {
    lines.push('');
    lines.push(`Note: ${bill.comment.trim()}`);
  }

  lines.push('');
  lines.push(`View full breakdown: ${url}`);
  return lines.join('\n');
}
