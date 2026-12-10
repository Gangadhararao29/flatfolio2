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

@Component({
  selector: 'app-bill-summary',
  templateUrl: './bill-summary.component.html',
  styleUrl: './bill-summary.component.scss',
})
export class BillSummaryComponent {
  readonly apartment = input.required<Apartment>();
  readonly bill = input.required<MonthlyBill>();
  readonly summaryGroups = input.required<SummaryGroupView[]>();
  readonly collectionStats = input<CollectionStats | null>(null);
  readonly monthDelta = input<{ deltaCents: number; previousMonth: string } | null>(null);
  readonly maintenanceTotalCents = input.required<number>();
  readonly pdfLoading = input(false);
  readonly formatMoney = input.required<(cents: number) => string>();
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

  protected hasCategoryBreakdown(categories: ChargeCategory[]): boolean {
    const currentBill = this.bill();
    return categories.some((category) => Boolean(this.categoryBreakdownFn()(currentBill, category.id)));
  }
}
