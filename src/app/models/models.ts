export type AllocationMethod = 'equal' | 'manual' | 'fixed' | 'usage';

export interface House {
  id: string;
  number: string;
}

export interface ChargeCategory {
  id: string;
  label: string;
  groupLabel: string;
  allocation: AllocationMethod;
  fixedAmountCents: number;
  usageUnit: string;
}

export interface Apartment {
  id: string;
  uniqueId: string;
  name: string;
  location: string;
  startMonth: string;
  houses: House[];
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
  paid: Record<string, boolean>;
  customColumns: Array<{
    id: string;
    label: string;
    amountsCents: Record<string, number>;
  }>;
  proofId?: string;
  proofNonce?: string;
}

export const DEFAULT_CATEGORIES: ChargeCategory[] = [
  { id: 'watchman', label: 'Watchman salary', groupLabel: '', allocation: 'equal', fixedAmountCents: 0, usageUnit: '' },
  { id: 'garbage', label: 'Garbage collection', groupLabel: '', allocation: 'equal', fixedAmountCents: 0, usageUnit: '' },
  { id: 'common-maintenance', label: 'Common maintenance', groupLabel: '', allocation: 'equal', fixedAmountCents: 0, usageUnit: '' },
  { id: 'manjeera-water', label: 'Manjeera water', groupLabel: 'Water', allocation: 'usage', fixedAmountCents: 0, usageUnit: 'units' },
  { id: 'common-electricity', label: 'Common electricity', groupLabel: '', allocation: 'equal', fixedAmountCents: 0, usageUnit: '' },
  { id: 'tankers', label: 'Water tankers', groupLabel: 'Water', allocation: 'usage', fixedAmountCents: 0, usageUnit: 'units' },
  { id: 'special', label: 'Special charges', groupLabel: '', allocation: 'manual', fixedAmountCents: 0, usageUnit: '' },
];
