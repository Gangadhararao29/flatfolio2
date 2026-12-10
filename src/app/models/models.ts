export type AllocationMethod = 'equal' | 'manual' | 'fixed' | 'usage';
export interface ExpenseGroup {
  id: string;
  label: string;
  allocation: AllocationMethod;
}

export const DEFAULT_EXPENSE_GROUPS: ExpenseGroup[] = [
  { id: 'common', label: 'Common', allocation: 'equal' },
  { id: 'water', label: 'Water', allocation: 'usage' },
  { id: 'others', label: 'Others', allocation: 'manual' },
];

export function isAllocationMethod(value: unknown): value is AllocationMethod {
  return value === 'equal' || value === 'manual' || value === 'fixed' || value === 'usage';
}

export function isExpenseGroup(value: unknown): value is ExpenseGroup {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const group = value as Record<string, unknown>;
  return typeof group['id'] === 'string'
    && Boolean(group['id'].trim())
    && typeof group['label'] === 'string'
    && isAllocationMethod(group['allocation']);
}

export interface House {
  id: string;
  number: string;
}

export interface ChargeCategory {
  id: string;
  label: string;
  group: string;
  fixedAmountCents: number;
  usageUnit: string;
  useQuantityRate?: boolean;
}

export function isQuantityRateCategory(category: ChargeCategory): boolean {
  return category.useQuantityRate ?? (category.id === 'tankers' || /\btankers?\b/i.test(category.label));
}

export interface RateQuantityItem {
  quantity: number;
  unitCostCents: number;
}

export interface Apartment {
  id: string;
  uniqueId: string;
  name: string;
  location: string;
  startMonth: string;
  houses: House[];
  groups: ExpenseGroup[];
  categories: ChargeCategory[];
  editorTokenVersion: number;
}

export interface MonthlyBill {
  month: string;
  comment?: string;
  entries: Record<string, Record<string, number>>;
  totalsCents: Record<string, number>;
  usage: Record<string, Record<string, number>>;
  meterReadings?: Record<string, Record<string, { previous: number; current: number }>>;
  itemizedRates?: Record<string, RateQuantityItem[]>;
  paid: Record<string, boolean>;
  customColumns: Array<{
    id: string;
    label: string;
    group?: string;
    totalCents?: number;
    fixedAmountCents?: number;
    usage?: Record<string, number>;
    amountsCents: Record<string, number>;
  }>;
  proofId?: string;
  proofNonce?: string;
}

export const DEFAULT_CATEGORIES: ChargeCategory[] = [
  { id: 'watchman', label: 'Watchman salary', group: 'common', fixedAmountCents: 0, usageUnit: '' },
  { id: 'garbage', label: 'Garbage collection', group: 'common', fixedAmountCents: 0, usageUnit: '' },
  { id: 'common-maintenance', label: 'maintenance', group: 'common', fixedAmountCents: 0, usageUnit: '' },
  { id: 'manjeera-water', label: 'Manjeera water', group: 'water', fixedAmountCents: 0, usageUnit: 'units' },
  { id: 'common-electricity', label: 'Electricity', group: 'common', fixedAmountCents: 0, usageUnit: '' },
  { id: 'tankers', label: 'Tankers', group: 'water', fixedAmountCents: 0, usageUnit: 'units' },
  { id: 'other', label: 'Other charges', group: 'others', fixedAmountCents: 0, usageUnit: '' },
];
