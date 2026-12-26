import { Component, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  AllocationMethod,
  Apartment,
  ChargeCategory,
  ExpenseGroup,
} from '../../models/models';
import { LiveAllocationPreview, RateItemDraft } from '../bill-calculations';
import { parseCentsInput } from '../../services/billing';

export interface CategoryDraft {
  total: string | number | null;
  amounts: Record<string, string | number | null>;
  usage: Record<string, string | number | null>;
  rateItems: RateItemDraft[];
}

export interface CustomColumnDraft {
  id: string;
  label: string;
  group: string;
  total: string | number | null;
  fixedAmount: string | number | null;
  usage: Record<string, string | number | null>;
  amounts: Record<string, string | number | null>;
}

export interface MeterReadingDraft {
  previous: string | number | null;
  current: string | number | null;
}

export type EditorSectionTab = string;

@Component({
  selector: 'app-bill-editor',
  imports: [FormsModule],
  templateUrl: './bill-editor.component.html',
  styleUrl: './bill-editor.component.scss',
})
export class BillEditorComponent {
  readonly apartment = input.required<Apartment>();
  readonly monthLabel = input.required<string>();
  readonly isAdminDirectEdit = input(false);
  readonly isNewBill = input(false);
  readonly saving = input(false);
  readonly expenseGroups = input.required<ExpenseGroup[]>();
  readonly meterGroups = input.required<Array<{ key: string; label: string }>>();
  readonly expandedMeterHelp = input.required<Set<string>>();
  readonly categoryDrafts = input.required<Record<string, CategoryDraft>>();
  readonly meterReadingDrafts = input.required<Record<string, Record<string, MeterReadingDraft>>>();
  readonly customColumns = input.required<CustomColumnDraft[]>();
  readonly paidDraft = input.required<Record<string, boolean>>();
  readonly commentDraft = input('');
  readonly liveGrandTotalCents = input.required<number>();

  readonly categoriesForGroupFn = input.required<(groupId: string) => ChargeCategory[]>();
  readonly groupAllocationFn = input.required<(groupId: string) => AllocationMethod | undefined>();
  readonly allocationLabelFn = input.required<(allocation: AllocationMethod) => string>();
  readonly customColumnsForGroupFn = input.required<(groupId: string) => CustomColumnDraft[]>();
  readonly meterRowErrorFn = input.required<(groupKey: string, houseId: string) => string | null>();
  readonly meterReadingUsageFn = input.required<(groupKey: string, houseId: string) => string>();
  readonly isQuantityRateCategoryFn = input.required<(category: ChargeCategory) => boolean>();
  readonly ratePreviewFn = input.required<
    (category: ChargeCategory) => { totalCents: number; totalQuantity: number; error: string | null }
  >();
  readonly liveCategoryPreviewFn = input<((category: ChargeCategory) => LiveAllocationPreview) | null>(null);
  readonly formatMoney = input.required<(cents: number) => string>();

  readonly commentDraftChange = output<string>();
  readonly dirtyChange = output<void>();
  readonly toggleMeterHelpClicked = output<string>();
  readonly addCustomColumnClicked = output<void>();
  readonly removeCustomColumnClicked = output<string>();
  readonly addRateItemClicked = output<string>();
  readonly removeRateItemClicked = output<{ categoryId: string; itemId: string }>();
  readonly setAllPaidClicked = output<boolean>();
  readonly cancelClicked = output<void>();
  readonly saveClicked = output<void>();

  protected readonly activeSection = signal<EditorSectionTab>('all');

  protected rateRowTotalCents(row: RateItemDraft): number | null {
    const qtyRaw = row.quantity == null ? '' : String(row.quantity).trim();
    const costRaw = row.unitCost == null ? '' : String(row.unitCost).trim();
    if (!qtyRaw && !costRaw) {
      return null;
    }
    if (!qtyRaw || !costRaw) {
      return null;
    }
    const quantity = Number(qtyRaw);
    if (!Number.isFinite(quantity) || quantity < 0) {
      return null;
    }
    try {
      const unitCostCents = parseCentsInput(costRaw, 'Unit cost');
      const total = Math.round(quantity * unitCostCents);
      return Number.isSafeInteger(total) ? total : null;
    } catch {
      return null;
    }
  }

  protected showExpenseGroup(groupId: string): boolean {
    const tab = this.activeSection();
    return tab === 'all' || tab === groupId;
  }

  protected showMonthOnlyExpenses(): boolean {
    const tab = this.activeSection();
    return tab === 'all' || this.customColumnsForGroupFn()(tab).length > 0;
  }

  protected showMonthOnlyGroup(groupId: string): boolean {
    const tab = this.activeSection();
    return (tab === 'all' || tab === groupId) && this.customColumnsForGroupFn()(groupId).length > 0;
  }

  protected paidCount(): number {
    const paid = this.paidDraft();
    return this.apartment().houses.filter((house) => Boolean(paid[house.id])).length;
  }

  protected previewAmountForHouse(category: ChargeCategory, houseId: string): string {
    const previewFn = this.liveCategoryPreviewFn();
    if (!previewFn) {
      return 'Calculated on save';
    }
    const preview = previewFn(category);
    if (preview.error) {
      return '—';
    }
    return this.formatMoney()(preview.amounts[houseId] ?? 0);
  }

  protected previewErrorForCategory(category: ChargeCategory): string | null {
    const previewFn = this.liveCategoryPreviewFn();
    return previewFn ? previewFn(category).error : null;
  }

  protected showPaymentsSection(): boolean {
    const tab = this.activeSection();
    return tab === 'all' || tab === 'payments';
  }
}
