import { Component, computed, OnDestroy, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Subscription } from 'rxjs';
import {
  allocateByUsage,
  allocateEqually,
  calculateMeterUsage,
  parseCentsInput,
} from '../services/billing';
import { DataService } from '../services/data.service';
import { RecentApartmentsService } from '../services/recent-apartments.service';
import {
  AllocationMethod,
  Apartment,
  ChargeCategory,
  ExpenseGroup,
  MonthlyBill,
} from '../models/models';
import {
  currentMonthId,
  isEditableMonthId,
  isValidMonthId,
  monthRangeDescending,
  nextBillMonthId,
  nextMonthId,
  previousMonthId,
} from '../services/month-utils';
import { ToastComponent } from '../toast/toast.component';

interface CategoryDraft {
  total: string | number | null;
  amounts: Record<string, string | number | null>;
  usage: Record<string, string | number | null>;
}

interface CustomColumnDraft {
  id: string;
  label: string;
  group: string;
  total: string | number | null;
  fixedAmount: string | number | null;
  usage: Record<string, string | number | null>;
  amounts: Record<string, string | number | null>;
}

interface MeterReadingDraft {
  previous: string | number | null;
  current: string | number | null;
}

interface MeterReadingSummary {
  key: string;
  label: string;
  unitLabel: string;
  readings: Record<string, { previous: number; current: number }>;
  amountsCents: Record<string, number>;
}

@Component({
  selector: 'app-apartment-page',
  imports: [FormsModule, RouterLink, ToastComponent],
  templateUrl: './apartment.page.html',
  styleUrl: './apartment.page.scss',
})
export class ApartmentPage implements OnInit, OnDestroy {
  protected readonly apartment = signal<Apartment | null>(null);
  protected readonly months = signal<MonthlyBill[]>([]);
  protected readonly monthOptions = computed(() => {
    const apartment = this.apartment();
    if (!apartment) {
      return [];
    }

    const currentMonth = currentMonthId();
    const nextMonth = nextMonthId();
    const startMonth = apartment.startMonth
      || this.months().map((bill) => bill.month).filter(isValidMonthId).sort()[0]
      || currentMonth;
    const monthIds = monthRangeDescending(startMonth, nextMonth);
    const monthsWithBills = new Set(this.months().map((bill) => bill.month));
    const preparationMonth = this.billToPrepareMonth();

    return monthIds.map((month, index) => ({
      month,
      year: month.slice(0, 4),
      showYear: index === 0 || month.slice(0, 4) !== monthIds[index - 1].slice(0, 4),
      hasBill: monthsWithBills.has(month),
      canAdd: month === preparationMonth && isEditableMonthId(month),
    }));
  });
  protected readonly selectedMonth = signal('');
  protected readonly loading = signal(true);
  protected readonly saving = signal(false);
  protected readonly showingTokenForm = signal(false);
  protected readonly editing = signal(false);
  protected readonly error = signal('');
  protected readonly notice = signal('');
  protected readonly showGroupDetails = signal(false);
  protected readonly expandedMeterHelp = signal(new Set<string>());
  protected readonly expandedMonthHelp = signal(false);

  protected editorToken = '';
  protected categoryDrafts: Record<string, CategoryDraft> = {};
  protected meterReadingDrafts: Record<string, Record<string, MeterReadingDraft>> = {};
  protected customColumns: CustomColumnDraft[] = [];
  protected paidDraft: Record<string, boolean> = {};
  protected commentDraft = '';

  private routeSubscription?: Subscription;

  constructor(
    private readonly route: ActivatedRoute,
    private readonly data: DataService,
    private readonly recentApartments: RecentApartmentsService,
  ) {}

  protected get expenseGroups(): ExpenseGroup[] {
    return this.apartment()?.groups ?? [];
  }

  ngOnInit(): void {
    this.routeSubscription = this.route.paramMap.subscribe((params) => {
      const apartmentId = params.get('apartmentId');
      if (apartmentId) {
        void this.loadApartment(apartmentId);
      }
    });
  }

  ngOnDestroy(): void {
    this.routeSubscription?.unsubscribe();
  }

  protected selectMonth(month: string): void {
    this.selectedMonth.set(month);
    this.editing.set(false);
    this.showingTokenForm.set(false);
  }

  protected clearError(): void {
    this.error.set('');
  }

  protected clearNotice(): void {
    this.notice.set('');
  }

  protected billForSelectedMonth(): MonthlyBill | undefined {
    return this.months().find((bill) => bill.month === this.selectedMonth());
  }

  protected async showEditor(monthId = currentMonthId()): Promise<void> {
    this.error.set('');
    this.notice.set('');
    const apartment = this.apartment();
    if (!apartment) {
      return;
    }

    if (!this.isEditableMonth(monthId)) {
      this.error.set('You can edit bills for the previous, current, or next month.');
      return;
    }

    this.selectedMonth.set(monthId);
    this.editorToken = '';
    this.editing.set(false);
    const savedToken = this.readEditorToken(apartment.id);
    if (!savedToken) {
      this.showingTokenForm.set(true);
      return;
    }

    this.saving.set(true);
    try {
      await this.data.verifyEditorToken(apartment.id, savedToken, monthId);
      this.editorToken = savedToken;
      this.loadDraft(this.months().find((bill) => bill.month === monthId) ?? null);
      this.showingTokenForm.set(false);
      this.editing.set(true);
    } catch (error) {
      console.error('Could not verify the saved editor code.', error);
      this.removeEditorToken(apartment.id);
      this.showingTokenForm.set(true);
      this.error.set('The saved editor code could not be verified. Enter the current code again or retry when connected.');
    } finally {
      this.saving.set(false);
    }
  }

  protected async prepareNextBill(): Promise<void> {
    await this.showEditor(this.billToPrepareMonth());
  }

  protected billToPrepareMonth(): string {
    return nextBillMonthId(
      this.months().map((bill) => bill.month),
      this.apartment()?.startMonth ?? currentMonthId(),
    );
  }

  protected billToPrepareHasBill(): boolean {
    return this.months().some((bill) => bill.month === this.billToPrepareMonth());
  }

  protected isNewBillSelected(): boolean {
    return !this.months().some((bill) => bill.month === this.selectedMonth());
  }

  protected toggleMonthHelp(): void {
    this.expandedMonthHelp.update((expanded) => !expanded);
  }

  protected canEditSelectedMonth(): boolean {
    return this.isEditableMonth(this.selectedMonth());
  }

  protected async unlockEditor(): Promise<void> {
    const token = this.editorToken.trim().toLowerCase();
    if (!/^[a-f0-9]{48}$/.test(token)) {
      this.error.set('Enter the 48-character editor token supplied by the apartment admin.');
      return;
    }

    const apartment = this.apartment();
    if (!apartment) {
      return;
    }

    const monthId = this.selectedMonth();
    if (!this.isEditableMonth(monthId)) {
      this.error.set('You can edit bills for the previous, current, or next month.');
      return;
    }

    this.saving.set(true);
    this.error.set('');
    try {
      await this.data.verifyEditorToken(apartment.id, token, monthId);
      this.editorToken = token;
      this.saveEditorToken(apartment.id, token);
      this.loadDraft(this.months().find((bill) => bill.month === monthId) ?? null);
      this.showingTokenForm.set(false);
      this.editing.set(true);
    } catch (error) {
      console.error('Editor token verification failed.', error);
      this.error.set(
        error instanceof Error
          ? `The editor token was rejected or Firebase is unavailable. ${error.message}`
          : 'The editor token was rejected or Firebase is unavailable.',
      );
    } finally {
      this.saving.set(false);
    }
  }

  protected addCustomColumn(): void {
    this.customColumns.push({
      id: crypto.randomUUID(),
      label: '',
      group: this.defaultCustomColumnGroup(),
      total: '',
      fixedAmount: '',
      usage: {},
      amounts: {},
    });
  }

  protected removeCustomColumn(columnId: string): void {
    this.customColumns = this.customColumns.filter((column) => column.id !== columnId);
  }

  protected cancelEditing(): void {
    this.editing.set(false);
    this.showingTokenForm.set(false);
    this.editorToken = '';
    this.error.set('');
  }

  protected async saveMonth(): Promise<void> {
    const apartment = this.apartment();
    if (!apartment || !this.editorToken) {
      this.error.set('Enter an editor token before saving.');
      return;
    }
    if (!this.isEditableMonth(this.selectedMonth())) {
      this.error.set('You can save bills for the previous, current, or next month.');
      return;
    }

    this.error.set('');
    this.notice.set('');
    this.saving.set(true);
    try {
      const bill = this.buildBill(apartment);
      await this.data.saveMonth(apartment.id, this.editorToken, bill);
      const months = await this.data.listMonths(apartment.id);
      this.months.set(months);
      this.selectedMonth.set(bill.month);
      this.editorToken = '';
      this.editing.set(false);
      this.notice.set(`The ${this.monthLabel(bill.month)} bill was saved.`);
    } catch (error) {
      console.error('Could not save monthly bill.', error);
      this.error.set(
        error instanceof Error
          ? `Could not save the bill. Check the editor token and Firestore setup. ${error.message}`
          : 'Could not save the bill. Check the editor token and Firestore setup.',
      );
    } finally {
      this.saving.set(false);
    }
  }

  protected monthLabel(month: string): string {
    if (!isValidMonthId(month)) {
      return month;
    }
    const date = new Date(`${month}-01T00:00:00`);
    return new Intl.DateTimeFormat('en-IN', { month: 'short', year: 'numeric' }).format(date);
  }

  protected monthShortLabel(month: string): string {
    if (!isValidMonthId(month)) {
      return month;
    }
    const [year, monthNumber] = month.split('-').map(Number);
    return new Intl.DateTimeFormat('en-IN', { month: 'short' }).format(new Date(year, monthNumber - 1, 1));
  }

  protected money(cents: number): string {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      maximumFractionDigits: 2,
    }).format((cents ?? 0) / 100);
  }

  protected allocationLabel(allocation: AllocationMethod): string {
    const labels: Record<AllocationMethod, string> = {
      equal: 'Equal split',
      manual: 'Flat-wise',
      fixed: 'Fixed per flat',
      usage: 'Usage based',
    };
    return labels[allocation];
  }

  protected categoriesForGroup(groupId: string): ChargeCategory[] {
    return this.apartment()?.categories.filter((category) => category.group === groupId) ?? [];
  }

  protected groupAllocation(groupId: string): AllocationMethod | undefined {
    return this.apartment()?.groups.find((group) => group.id === groupId)?.allocation;
  }

  private requireGroupAllocation(groupId: string): AllocationMethod {
    const allocation = this.groupAllocation(groupId);
    if (!allocation) {
      throw new Error('Choose a valid expense group before saving the bill.');
    }
    return allocation;
  }

  protected expenseGroupLabel(groupId: string): string {
    return this.apartment()?.groups.find((group) => group.id === groupId)?.label ?? 'Others';
  }

  protected customColumnsForGroup(groupId: string): CustomColumnDraft[] {
    return this.customColumns.filter((column) => column.group === groupId);
  }

  protected customColumnGroup(column: MonthlyBill['customColumns'][number]): string {
    const groups = this.apartment()?.groups ?? [];
    const groupId = column.group;
    return groupId && groups.some((group) => group.id === groupId)
      ? groupId
      : this.defaultCustomColumnGroup();
  }

  protected customColumnTotal(column: MonthlyBill['customColumns'][number]): number {
    return Object.values(column.amountsCents).reduce((total, amount) => total + amount, 0);
  }

  protected exportExpenseSummary(bill: MonthlyBill): void {
    const apartment = this.apartment();
    if (!apartment) {
      return;
    }

    const rows: Array<Array<string | number>> = [
      ['Apartment', apartment.name],
      ['Location', apartment.location],
      ['Number of flats', apartment.houses.length],
      ['Month', this.monthLabel(bill.month)],
      ['Comment', bill.comment?.trim() || ''],
      [],
      ['Expense Summary', 'Amount (₹)'],
    ];

    for (const group of this.summaryGroups(bill)) {
      rows.push([group.label, this.rupees(group.totalCents)]);
      for (const category of group.categories) {
        rows.push([`  ${category.label}`, this.rupees(this.categoryTotal(bill, category.id))]);
      }
      for (const column of group.customColumns) {
        rows.push([`  ${column.label}`, this.rupees(this.customColumnTotal(column))]);
      }
    }
    rows.push(['Total maintenance', this.rupees(this.maintenanceTotal(bill))]);

    rows.push([]);
    rows.push(['Category Details']);
    rows.push(['Category', 'Group', 'Allocation', 'Usage unit', 'Amount (₹)']);
    for (const category of apartment.categories) {
      rows.push([
        category.label,
        this.expenseGroupLabel(category.group),
        this.requireGroupAllocation(category.group),
        category.usageUnit || '',
        this.rupees(this.categoryTotal(bill, category.id)),
      ]);
    }
    for (const column of bill.customColumns ?? []) {
      rows.push([
        column.label,
        this.expenseGroupLabel(this.customColumnGroup(column)),
        this.requireGroupAllocation(this.customColumnGroup(column)),
        '',
        this.rupees(
          Object.values(column.amountsCents).reduce((total, amount) => total + amount, 0),
        ),
      ]);
    }

    rows.push([]);
    rows.push(['Flat-wise Bill']);
    const flatHeaders: Array<string | number> = [
      'Flat no.',
      ...apartment.categories.map((category) => category.label),
    ];
    for (const column of bill.customColumns ?? []) {
      flatHeaders.push(column.label);
    }
    flatHeaders.push('Total', 'Status');
    rows.push(flatHeaders);

    for (const house of apartment.houses) {
      const flatRow: Array<string | number> = [house.number];
      for (const category of apartment.categories) {
        flatRow.push(this.rupees(this.amountForHouse(bill, category.id, house.id)));
      }
      for (const column of bill.customColumns ?? []) {
        flatRow.push(this.rupees(column.amountsCents[house.id] ?? 0));
      }
      flatRow.push(
        this.rupees(this.totalForHouse(bill, house.id)),
        bill.paid?.[house.id] ? 'Paid' : 'Unpaid',
      );
      rows.push(flatRow);
    }

    const meterSummaries = this.meterReadingSummaries(bill);
    if (meterSummaries.length > 0) {
      rows.push([]);
      rows.push(['Meter Details']);
      rows.push([
        'Meter group',
        'Flat no.',
        'Previous',
        'Current',
        'Difference',
        'Usage unit',
        'Total amount (₹)',
      ]);
      for (const meterGroup of meterSummaries) {
        for (const house of apartment.houses) {
          const reading = meterGroup.readings[house.id];
          const previous = reading?.previous ?? 0;
          const current = reading?.current ?? 0;
          rows.push([
            meterGroup.label,
            house.number,
            previous,
            current,
            current - previous,
            meterGroup.unitLabel,
            this.rupees(meterGroup.amountsCents[house.id] ?? 0),
          ]);
        }
      }
    }

    const csv = rows
      .map((row) => row.map((value) => this.escapeCsvCell(value)).join(','))
      .join('\r\n');
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const monthName = bill.month.replace(/[^0-9-]/g, '');
    const apartmentName = apartment.name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'apartment';
    link.href = url;
    link.download = `${apartmentName}-${monthName}-expense-summary.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  private rupees(cents: number): string {
    return ((cents ?? 0) / 100).toFixed(2);
  }

  private escapeCsvCell(value: string | number): string {
    const text = String(value ?? '');
    const safeText = /^[=+\-@]/.test(text) ? `'${text}` : text;
    return /[",\r\n]/.test(safeText)
      ? `"${safeText.replace(/"/g, '""')}"`
      : safeText;
  }

  private defaultCustomColumnGroup(): string {
    const apartment = this.apartment();
    const groups = apartment?.groups ?? [];
    const otherChargesCategory = apartment?.categories.find((category) => (
      category.id === 'other'
      || category.label.trim().toLocaleLowerCase() === 'other charges'
    ));
    if (otherChargesCategory && groups.some((group) => group.id === otherChargesCategory.group)) {
      return otherChargesCategory.group;
    }

    return groups.find((group) => group.id === 'others')?.id ?? groups[0]?.id ?? '';
  }

  protected amountForHouse(bill: MonthlyBill, categoryId: string, houseId: string): number {
    return bill.entries?.[categoryId]?.[houseId] ?? 0;
  }

  protected totalForHouse(bill: MonthlyBill, houseId: string): number {
    const categoryTotal = Object.values(bill.entries ?? {}).reduce(
      (total, amounts) => total + (amounts[houseId] ?? 0),
      0,
    );
    const customTotal = (bill.customColumns ?? []).reduce(
      (total, column) => total + (column.amountsCents[houseId] ?? 0),
      0,
    );
    return categoryTotal + customTotal;
  }

  protected categoryTotal(bill: MonthlyBill, categoryId: string): number {
    return Object.values(bill.entries?.[categoryId] ?? {}).reduce((total, amount) => total + amount, 0);
  }

  protected groupAmountForHouse(
    bill: MonthlyBill,
    categories: ChargeCategory[],
    houseId: string,
    customColumns: MonthlyBill['customColumns'] = [],
  ): number {
    const categoryTotal = categories.reduce(
      (total, category) => total + this.amountForHouse(bill, category.id, houseId),
      0,
    );
    return categoryTotal + customColumns.reduce(
      (total, column) => total + (column.amountsCents[houseId] ?? 0),
      0,
    );
  }

  protected hasGroupedDetails(bill: MonthlyBill): boolean {
    return this.summaryGroups(bill).some((group) => group.categories.length > 1)
      || Object.keys(bill.meterReadings ?? {}).length > 0;
  }

  protected toggleGroupDetails(): void {
    this.showGroupDetails.update((showing) => !showing);
  }

  protected toggleMeterHelp(groupKey: string): void {
    this.expandedMeterHelp.update((expanded) => {
      const next = new Set(expanded);
      if (next.has(groupKey)) {
        next.delete(groupKey);
      } else {
        next.add(groupKey);
      }
      return next;
    });
  }

  protected groupMeterSummary(
    bill: MonthlyBill,
    categories: ChargeCategory[],
  ): { totalUnits: number; unitPriceCents: number | null; unitLabel: string } | null {
    if (
      this.groupAllocation('water') !== 'usage'
      || !categories.some((category) => category.group === 'water')
    ) {
      return null;
    }

    const usageCategory = categories.find((category) => category.group === 'water');
    const groupKey = 'water';
    const readings = bill.meterReadings?.[groupKey];
    const savedUsage = usageCategory ? bill.usage?.[usageCategory.id] : undefined;
    const totalUnits = readings
      ? Object.values(readings).reduce(
          (total, reading) => total + reading.current - reading.previous,
          0,
        )
      : Object.values(savedUsage ?? {}).reduce((total, units) => total + units, 0);
    const totalCents = categories.reduce(
      (total, category) => total + this.categoryTotal(bill, category.id),
      0,
    ) + (bill.customColumns ?? [])
      .filter((column) => this.customColumnGroup(column) === groupKey)
      .reduce((total, column) => total + this.customColumnTotal(column), 0);

    return {
      totalUnits,
      unitPriceCents: totalUnits > 0 ? totalCents / totalUnits : null,
      unitLabel: usageCategory?.usageUnit || 'units',
    };
  }

  protected meterReadingSummaries(bill: MonthlyBill): MeterReadingSummary[] {
    const apartment = this.apartment();
    const categories = apartment?.categories ?? [];
    return this.meterReadingGroups().flatMap((group) => {
      const readings = bill.meterReadings?.[group.key];
      if (!readings) {
        return [];
      }

      const groupCategories = categories.filter(
        (category) => category.group === group.key,
      );
      const usageCategory = categories.find(
        (category) => category.group === group.key && category.usageUnit,
      );
      return [{
        ...group,
        readings,
        unitLabel: usageCategory?.usageUnit || 'units',
        amountsCents: Object.fromEntries(
          (apartment?.houses ?? []).map((house) => [
            house.id,
            this.groupAmountForHouse(bill, groupCategories, house.id)
              + (bill.customColumns ?? [])
                .filter((column) => this.customColumnGroup(column) === group.key)
                .reduce(
                  (total, column) => total + (column.amountsCents[house.id] ?? 0),
                  0,
                ),
          ]),
        ),
      }];
    });
  }

  protected summaryGroups(bill: MonthlyBill): Array<{
    key: string;
    label: string;
    categories: ChargeCategory[];
    customColumns: MonthlyBill['customColumns'];
    totalCents: number;
  }> {
    const apartment = this.apartment();
    if (!apartment) {
      return [];
    }

    return apartment.groups.map(({ id, label }) => {
      const categories = apartment.categories.filter((category) => category.group === id);
      const customColumns = (bill.customColumns ?? []).filter(
        (column) => this.customColumnGroup(column) === id,
      );
      return {
        key: id,
        label,
        categories,
        customColumns,
        totalCents: categories.reduce(
          (total, category) => total + this.categoryTotal(bill, category.id),
          0,
        ) + customColumns.reduce(
          (total, column) => total + this.customColumnTotal(column),
          0,
        ),
      };
    });
  }

  protected meterReadingGroups(): Array<{ key: string; label: string }> {
    const apartment = this.apartment();
    const waterGroup = apartment?.groups.find((group) => group.id === 'water');
    return waterGroup?.allocation === 'usage'
      ? [{ key: waterGroup.id, label: waterGroup.label }]
      : [];
  }

  protected meterReadingUsage(groupKey: string, houseId: string): string {
    const reading = this.meterReadingDrafts[groupKey]?.[houseId];
    if (!reading) {
      return '—';
    }
    const previous = reading.previous == null || String(reading.previous).trim() === ''
      ? 0
      : Number(reading.previous);
    const current = reading.current == null || String(reading.current).trim() === ''
      ? 0
      : Number(reading.current);
    return Number.isFinite(previous) && Number.isFinite(current) && current >= previous
      ? (current - previous).toFixed(2)
      : '—';
  }

  protected maintenanceTotal(bill: MonthlyBill): number {
    const categoryTotal = Object.values(bill.entries ?? {}).reduce(
      (total, amounts) => total + Object.values(amounts).reduce((sum, amount) => sum + amount, 0),
      0,
    );
    const customTotal = (bill.customColumns ?? []).reduce(
      (total, column) =>
        total + Object.values(column.amountsCents).reduce((sum, amount) => sum + amount, 0),
      0,
    );
    return categoryTotal + customTotal;
  }

  protected draftFor(categoryId: string): CategoryDraft {
    return this.categoryDrafts[categoryId] ?? { total: '', amounts: {}, usage: {} };
  }

  protected customAmount(column: CustomColumnDraft, houseId: string): string | number {
    return column.amounts[houseId] ?? '';
  }

  private async loadApartment(apartmentId: string): Promise<void> {
    this.loading.set(true);
    this.error.set('');
    this.notice.set('');
    this.apartment.set(null);
    try {
      const [apartment, months] = await Promise.all([
        this.data.getApartment(apartmentId),
        this.data.listMonths(apartmentId),
      ]);
      if (!apartment) {
        this.recentApartments.removeVisit(apartmentId);
        this.error.set('This apartment could not be found.');
        return;
      }
      const currentMonth = currentMonthId();
      const legacyStartMonth = months
        .map((bill) => bill.month)
        .filter(isValidMonthId)
        .sort()[0] ?? currentMonth;
      const startMonth = apartment.startMonth || legacyStartMonth;
      this.apartment.set({ ...apartment, startMonth });
      try {
        this.recentApartments.recordVisit(apartment);
      } catch (error) {
        this.error.set(error instanceof Error ? error.message : 'Could not save this apartment to your recent list.');
      }
      this.months.set(months);
      const visibleMonths = new Set(monthRangeDescending(startMonth, nextMonthId()));
      const latestBill = months.find((bill) => visibleMonths.has(bill.month));
      const editableMonths = [previousMonthId(), currentMonth, nextMonthId()];
      this.selectedMonth.set(
        latestBill && editableMonths.includes(latestBill.month)
          ? latestBill.month
          : this.billToPrepareMonth(),
      );
    } catch (error) {
      console.error('Could not load apartment details.', error);
      this.error.set(
        error instanceof Error ? `Could not load apartment details. ${error.message}` : 'Could not load apartment details.',
      );
    } finally {
      this.loading.set(false);
    }
  }

  private loadDraft(bill: MonthlyBill | null): void {
    const apartment = this.apartment();
    if (!apartment) {
      return;
    }

    this.expandedMeterHelp.set(new Set());
    this.categoryDrafts = {};
    const targetMonth = bill?.month ?? this.selectedMonth();
    const previousBill = this.months()
      .filter((month) => isValidMonthId(month.month) && month.month < targetMonth)
      .sort((left, right) => right.month.localeCompare(left.month))[0];
    const copyForwardBill = !bill ? previousBill : undefined;
    const draftBill = bill ?? copyForwardBill;
    const refreshPreviousReadings = targetMonth === nextMonthId()
      || (targetMonth === currentMonthId() && previousBill?.month === previousMonthId());
    this.meterReadingDrafts = {};
    for (const group of this.meterReadingGroups()) {
      const savedReadings = bill?.meterReadings?.[group.key] ?? {};
      const previousReadings = previousBill?.meterReadings?.[group.key] ?? {};
      this.meterReadingDrafts[group.key] = Object.fromEntries(
        apartment.houses.map((house) => {
          const saved = savedReadings[house.id];
          const inheritedReading = previousReadings[house.id]?.current;
          return [house.id, {
            previous: refreshPreviousReadings
              ? inheritedReading ?? 0
              : saved?.previous ?? inheritedReading ?? 0,
            current: saved?.current ?? '',
          }];
        }),
      );
    }
    for (const category of apartment.categories) {
      const amounts = draftBill?.entries?.[category.id] ?? {};
      const usage = draftBill?.usage?.[category.id] ?? {};
      this.categoryDrafts[category.id] = {
        total: ((draftBill?.totalsCents?.[category.id] ?? Object.values(amounts).reduce((sum, amount) => sum + amount, 0)) / 100).toFixed(2),
        amounts: Object.fromEntries(
          apartment.houses.map((house) => [house.id, ((amounts[house.id] ?? 0) / 100).toFixed(2)]),
        ),
        usage: Object.fromEntries(
          apartment.houses.map((house) => [house.id, String(usage[house.id] ?? '')]),
        ),
      };
    }
    this.customColumns = (draftBill?.customColumns ?? []).map((column) => {
      const amounts = column.amountsCents ?? {};
      return {
        id: column.id,
        label: column.label,
        group: this.customColumnGroup(column),
        total: ((column.totalCents
          ?? Object.values(amounts).reduce((sum, amount) => sum + amount, 0)) / 100).toFixed(2),
        fixedAmount: ((column.fixedAmountCents
          ?? Object.values(amounts)[0]
          ?? 0) / 100).toFixed(2),
        usage: Object.fromEntries(
          apartment.houses.map((house) => [house.id, String(column.usage?.[house.id] ?? '')]),
        ),
        amounts: Object.fromEntries(
          apartment.houses.map((house) => [
            house.id,
            ((amounts[house.id] ?? 0) / 100).toFixed(2),
          ]),
        ),
      };
    });
    this.paidDraft = Object.fromEntries(
      apartment.houses.map((house) => [house.id, bill?.paid?.[house.id] ?? false]),
    );
    this.commentDraft = bill?.comment?.trim() ?? '';
  }

  private buildBill(apartment: Apartment): MonthlyBill {
    const entries: MonthlyBill['entries'] = {};
    const totalsCents: MonthlyBill['totalsCents'] = {};
    const usage: MonthlyBill['usage'] = {};
    const meterReadings: NonNullable<MonthlyBill['meterReadings']> = {};
    const groupedUsage: Record<string, Record<string, number>> = {};

    for (const group of this.meterReadingGroups()) {
      const groupReadings: Record<string, { previous: number; current: number }> = {};
      const groupUsage: Record<string, number> = {};
      for (const house of apartment.houses) {
        const reading = this.meterReadingDrafts[group.key]?.[house.id] ?? {
          previous: 0,
          current: '',
        };
        const field = `flat ${house.number}`;
        groupUsage[house.id] = calculateMeterUsage(reading.previous, reading.current, field);
        const previous = reading.previous == null || String(reading.previous).trim() === ''
          ? 0
          : Number(reading.previous);
        groupReadings[house.id] = {
          previous,
          current: Number(reading.current),
        };
      }
      meterReadings[group.key] = groupReadings;
      groupedUsage[group.key] = groupUsage;
    }

    for (const category of apartment.categories) {
      const draft = this.draftFor(category.id);
      let amounts: Record<string, number>;
      const allocation = this.requireGroupAllocation(category.group);

      switch (allocation) {
        case 'equal': {
          const total = parseCentsInput(draft.total, `${category.label} total`);
          amounts = allocateEqually(total, apartment.houses.map((house) => house.id));
          totalsCents[category.id] = total;
          break;
        }
        case 'manual': {
          amounts = Object.fromEntries(
            apartment.houses.map((house) => [
              house.id,
              parseCentsInput(draft.amounts[house.id] ?? '', `${category.label} for flat ${house.number}`),
            ]),
          );
          totalsCents[category.id] = Object.values(amounts).reduce((sum, amount) => sum + amount, 0);
          break;
        }
        case 'fixed': {
          amounts = Object.fromEntries(
            apartment.houses.map((house) => [house.id, category.fixedAmountCents]),
          );
          totalsCents[category.id] = Object.values(amounts).reduce((sum, amount) => sum + amount, 0);
          break;
        }
        case 'usage': {
          const total = parseCentsInput(draft.total, `${category.label} invoice total`);
          const usageValues = category.group === 'water'
            ? groupedUsage['water']
            : undefined;
          const categoryUsage = usageValues ?? Object.fromEntries(
            apartment.houses.map((house) => {
              const value = Number(draft.usage[house.id] ?? '');
              if (!Number.isFinite(value) || value < 0) {
                throw new Error(`Enter valid ${category.usageUnit || 'usage'} for flat ${house.number}.`);
              }
              return [house.id, value];
            }),
          );
          amounts = allocateByUsage(total, categoryUsage, apartment.houses.map((house) => house.id));
          usage[category.id] = categoryUsage;
          totalsCents[category.id] = total;
          break;
        }
      }

      entries[category.id] = amounts;
    }

    const customColumns = this.customColumns.map((column) => {
      const label = column.label.trim();
      if (!label) {
        throw new Error('Every month-only column needs a label.');
      }
      if (!apartment.groups.some((group) => group.id === column.group)) {
        throw new Error(`Choose a group for the ${label} month-only column.`);
      }
      const allocation = this.requireGroupAllocation(column.group);
      let amountsCents: Record<string, number>;
      let totalCents: number | undefined;
      let fixedAmountCents: number | undefined;
      let usage: Record<string, number> | undefined;

      switch (allocation) {
        case 'equal': {
          totalCents = parseCentsInput(column.total, `${label} total`);
          amountsCents = allocateEqually(totalCents, apartment.houses.map((house) => house.id));
          break;
        }
        case 'manual': {
          amountsCents = Object.fromEntries(
            apartment.houses.map((house) => [
              house.id,
              parseCentsInput(column.amounts[house.id] ?? '', `${label} for flat ${house.number}`),
            ]),
          );
          break;
        }
        case 'fixed': {
          const fixedAmount = parseCentsInput(column.fixedAmount, `${label} amount per flat`);
          fixedAmountCents = fixedAmount;
          amountsCents = Object.fromEntries(
            apartment.houses.map((house) => [house.id, fixedAmount]),
          );
          break;
        }
        case 'usage': {
          totalCents = parseCentsInput(column.total, `${label} invoice total`);
          usage = column.group === 'water'
            ? groupedUsage['water']
            : Object.fromEntries(
              apartment.houses.map((house) => {
                const value = Number(column.usage[house.id] ?? '');
                if (!Number.isFinite(value) || value < 0) {
                  throw new Error(`Enter valid usage for flat ${house.number} for ${label}.`);
                }
                return [house.id, value];
              }),
            );
          amountsCents = allocateByUsage(totalCents, usage, apartment.houses.map((house) => house.id));
          break;
        }
      }

      const savedColumn: MonthlyBill['customColumns'][number] = {
        id: column.id,
        label,
        group: column.group,
        amountsCents,
      };
      if (totalCents !== undefined) {
        savedColumn.totalCents = totalCents;
      }
      if (fixedAmountCents !== undefined) {
        savedColumn.fixedAmountCents = fixedAmountCents;
      }
      if (usage) {
        savedColumn.usage = usage;
      }
      return savedColumn;
    });

    return {
      month: this.selectedMonth(),
      comment: this.commentDraft.trim(),
      entries,
      totalsCents,
      usage,
      meterReadings,
      paid: Object.fromEntries(
        apartment.houses.map((house) => [house.id, this.paidDraft[house.id] ?? false]),
      ),
      customColumns,
    };
  }

  private editorTokenStorageKey(apartmentId: string): string {
    return `flatfolio:editor-token:${apartmentId}`;
  }

  private isEditableMonth(month: string): boolean {
    return isEditableMonthId(month);
  }

  private readEditorToken(apartmentId: string): string | null {
    try {
      const token = localStorage.getItem(this.editorTokenStorageKey(apartmentId));
      if (token && /^[a-f0-9]{48}$/.test(token)) {
        return token;
      }
      if (token) {
        this.removeEditorToken(apartmentId);
      }
      return null;
    } catch (error) {
      console.error('Could not read the saved editor code.', error);
      this.notice.set('Could not access saved editor code in this browser. You may need to enter it again.');
      return null;
    }
  }

  private saveEditorToken(apartmentId: string, token: string): void {
    try {
      localStorage.setItem(this.editorTokenStorageKey(apartmentId), token);
    } catch (error) {
      console.error('Could not save the editor code in this browser.', error);
      this.notice.set('The editor code is verified, but could not be saved on this device. You may need to enter it again.');
    }
  }

  private removeEditorToken(apartmentId: string): void {
    try {
      localStorage.removeItem(this.editorTokenStorageKey(apartmentId));
    } catch (error) {
      console.error('Could not remove the saved editor code.', error);
      this.notice.set('Could not clear the saved editor code from this browser.');
    }
  }
}
