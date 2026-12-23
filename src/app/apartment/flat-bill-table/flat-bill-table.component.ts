import { Component, input, output } from '@angular/core';
import { Apartment, ChargeCategory, MonthlyBill } from '../../models/models';
import { CollectionStats } from '../bill-calculations';
import { SummaryGroupView } from '../bill-summary/bill-summary.component';

export interface MeterReadingSummaryView {
  key: string;
  label: string;
  unitLabel: string;
  readings: Record<string, { previous: number; current: number }>;
  amountsCents: Record<string, number>;
}

@Component({
  selector: 'app-flat-bill-table',
  templateUrl: './flat-bill-table.component.html',
  styleUrl: './flat-bill-table.component.scss',
})
export class FlatBillTableComponent {
  readonly apartment = input.required<Apartment>();
  readonly bill = input.required<MonthlyBill>();
  readonly summaryGroups = input.required<SummaryGroupView[]>();
  readonly meterReadingSummaries = input.required<MeterReadingSummaryView[]>();
  readonly collectionStats = input<CollectionStats | null>(null);
  readonly pinnedFlatId = input('');
  readonly hasGroupedDetails = input(false);
  readonly showGroupDetails = input(false);
  readonly showMeterReadings = input(false);
  readonly formatMoney = input.required<(cents: number) => string>();
  readonly formatRoundedMoney = input<(cents: number) => string>();
  readonly totalForHouseFn = input.required<(bill: MonthlyBill, houseId: string) => number>();
  readonly amountForHouseFn = input.required<
    (bill: MonthlyBill, categoryId: string, houseId: string) => number
  >();
  readonly groupAmountForHouseFn = input.required<
    (
      bill: MonthlyBill,
      categories: ChargeCategory[],
      houseId: string,
      customColumns: MonthlyBill['customColumns'],
    ) => number
  >();

  readonly toggleDetailsClicked = output<void>();
  readonly toggleMeterReadingsClicked = output<void>();

  protected roundedMoney(cents: number): string {
    return (this.formatRoundedMoney() ?? this.formatMoney())(cents);
  }
}
