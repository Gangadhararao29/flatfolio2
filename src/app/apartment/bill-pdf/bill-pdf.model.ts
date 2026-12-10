import { RateQuantityItem } from '../../models/models';

export interface BillPdfExpenseRow {
  groupId: string;
  groupLabel: string;
  categoryLabel: string;
  amountCents: number;
  isCustomColumn: boolean;
}

export interface BillPdfQuantityRateRow {
  categoryLabel: string;
  quantity: number;
  unitCostCents: number;
  totalCents: number;
}

export interface BillPdfWaterSummary {
  previousMonth: string;
  currentMonth: string;
  totalPreviousReading: number;
  totalCurrentReading: number;
  totalConsumption: number;
  totalChargesCents: number;
  effectiveUnitRateCents: number | null;
  unitLabel: string;
}

export interface BillPdfAdditionalColumn {
  id: string;
  label: string;
  amountsCents: Record<string, number>;
}

export interface BillPdfFlatRow {
  serial: number;
  flatId: string;
  flatNumber: string;
  previousReading: number;
  currentReading: number;
  consumption: number;
  waterUnitRateCents: number | null;
  waterChargesCents: number;
  commonChargesCents: number;
  additionalColumns: BillPdfAdditionalColumn[];
  additionalChargesCents: number;
  displayedMaintenanceCents: number;
}

export interface BillPdfModel {
  apartmentName: string;
  apartmentLocation: string;
  apartmentUrl: string;
  billingMonth: string;
  exportDate: string;
  documentTitle: string;
  filename: string;
  comment: string | null;
  expenseRows: BillPdfExpenseRow[];
  expenseGroupTotals: Array<{ id: string; label: string; amountCents: number }>;
  commonExpenseTotalCents: number;
  exactCommonAverageCents: number;
  quantityRateRows: BillPdfQuantityRateRow[];
  quantityRateTotalCents: number;
  waterSummary: BillPdfWaterSummary;
  additionalColumns: BillPdfAdditionalColumn[];
  flatRows: BillPdfFlatRow[];
  footerTotals: {
    waterChargesCents: number;
    commonChargesCents: number;
    additionalChargesCents: number;
    maintenanceCents: number;
  };
  quantityRateItems: Record<string, RateQuantityItem[]>;
}
