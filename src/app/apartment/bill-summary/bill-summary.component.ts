import { Component, input, output } from '@angular/core';
import { Apartment, ChargeCategory, MonthlyBill } from '../../models/models';
import { CollectionStats } from '../bill-calculations';

export interface SummaryGroupView {
  key: string;
  label: string;
  categories: ChargeCategory[];
  customColumns: MonthlyBill['customColumns'];
  totalCents: number;
}

export interface GroupMeterSummaryView {
  totalUnits: number;
  unitPriceCents: number | null;
  unitLabel: string;
}

export interface CategoryRateLineView {
  formula: string;
  amountText: string;
}

@Component({
  selector: 'app-bill-summary',
  templateUrl: './bill-summary.component.html',
  styleUrl: './bill-summary.component.scss',
})
export class BillSummaryComponent {
  private readonly compactCurrencyFormatter = new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    notation: 'compact',
    maximumFractionDigits: 1,
  });

  readonly apartment = input.required<Apartment>();
  readonly bill = input.required<MonthlyBill>();
  readonly summaryGroups = input.required<SummaryGroupView[]>();
  readonly collectionStats = input<CollectionStats | null>(null);
  readonly monthDelta = input<{ deltaCents: number; previousMonth: string } | null>(null);
  readonly maintenanceTotalCents = input.required<number>();
  readonly pdfLoading = input(false);
  readonly formatMoney = input.required<(cents: number) => string>();
  readonly formatRoundedMoney = input<(cents: number) => string>();
  readonly formatMonthShort = input.required<(month: string) => string>();
  readonly categoryTotalFn = input.required<(bill: MonthlyBill, categoryId: string) => number>();
  readonly categoryBreakdownFn = input.required<(bill: MonthlyBill, categoryId: string) => string>();
  readonly customColumnTotalFn = input.required<
    (column: MonthlyBill['customColumns'][number]) => number
  >();
  readonly groupMeterSummaryFn = input.required<
    (bill: MonthlyBill, categories: ChargeCategory[]) => GroupMeterSummaryView | null
  >();

  readonly sharePdfClicked = output<void>();
  readonly exportCsvClicked = output<void>();

  protected compactMoney(cents: number): string {
    return this.compactCurrencyFormatter.format((cents ?? 0) / 100);
  }

  protected roundedMoney(cents: number): string {
    return (this.formatRoundedMoney() ?? this.formatMoney())(cents);
  }

  protected categoryRateLines(categoryId: string): CategoryRateLineView[] {
    const currentBill = this.bill();
    const items = currentBill.itemizedRates?.[categoryId];
    if (items && items.length > 0) {
      const format = this.formatMoney();
      return items.map((item) => ({
        formula: `${item.quantity} × ${format(item.unitCostCents)}`,
        amountText: items.length > 1 ? format(Math.round(item.quantity * item.unitCostCents)) : '',
      }));
    }

    const fallback = this.categoryBreakdownFn()(currentBill, categoryId).trim();
    if (!fallback) {
      return [];
    }

    return fallback.split(/\s+\+\s+/).map((formula) => ({
      formula,
      amountText: '',
    }));
  }

  protected hasCategoryBreakdown(categories: ChargeCategory[]): boolean {
    return categories.some((category) => this.categoryRateLines(category.id).length > 0);
  }
}
