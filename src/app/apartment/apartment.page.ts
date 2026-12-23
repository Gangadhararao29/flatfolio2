import {
  Component,
  computed,
  effect,
  ElementRef,
  OnDestroy,
  OnInit,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { GoogleAuthProvider, onAuthStateChanged, signInWithPopup, User } from 'firebase/auth';
import { Subscription } from 'rxjs';
import { SUPPORT_EMAIL } from '../app.config.constants';
import {
  allocateByUsage,
  allocateEqually,
  calculateMeterUsage,
  parseCentsInput,
  shouldReverseRemainders,
} from '../services/billing';
import { DataService } from '../services/data.service';
import { firebaseAuth } from '../services/firebase';
import { PermissionService } from '../services/permission.service';
import { RecentApartmentsService } from '../services/recent-apartments.service';
import {
  AllocationMethod,
  Apartment,
  ChargeCategory,
  ExpenseGroup,
  House,
  isQuantityRateCategory,
  MonthlyBill,
  OwnershipInvitation,
  OwnershipRequest,
} from '../models/models';
import { Timestamp } from 'firebase/firestore';
import {
  currentMonthId,
  isEditableMonthId,
  isValidMonthId,
  monthRangeDescending,
  nextBillMonthId,
  nextMonthId,
  previousMonthId,
} from '../services/month-utils';
import { ConfirmDialogComponent } from '../shared/confirm-dialog/confirm-dialog.component';
import { SiteHeaderComponent } from '../shared/site-header/site-header.component';
import { ToastComponent } from '../toast/toast.component';
import {
  calculateRoundedFlatTotalCents,
  calculateRoundedMaintenanceTotalCents,
  CollectionStats,
  computeCollectionStats,
  formatBillShareSummary,
  formatRateBreakdown,
  formatRoundedRupeeAmount,
  formatRupeeAmount,
  LiveAllocationPreview,
  parseRateItemDrafts,
  previewCategoryAllocation,
  previewRateItemDraftsTotalCents,
} from './bill-calculations';
import {
  BillEditorComponent,
  CategoryDraft,
  CustomColumnDraft,
  MeterReadingDraft,
} from './bill-editor/bill-editor.component';
import {
  BillSummaryComponent,
  GroupMeterSummaryView,
  SummaryGroupView,
} from './bill-summary/bill-summary.component';
import {
  FlatBillTableComponent,
  MeterReadingSummaryView,
} from './flat-bill-table/flat-bill-table.component';
import { BillPdfService } from './bill-pdf/bill-pdf.service';

interface PendingConfirm {
  title: string;
  message: string;
  confirmLabel: string;
  action: () => void | Promise<void>;
}

@Component({
  selector: 'app-apartment-page',
  imports: [
    FormsModule,
    RouterLink,
    SiteHeaderComponent,
    ConfirmDialogComponent,
    ToastComponent,
    BillSummaryComponent,
    FlatBillTableComponent,
    BillEditorComponent,
  ],
  templateUrl: './apartment.page.html',
  styleUrl: './apartment.page.scss',
})
export class ApartmentPage implements OnInit, OnDestroy {
  protected readonly supportEmail = SUPPORT_EMAIL;
  protected readonly apartment = signal<Apartment | null>(null);
  protected readonly months = signal<MonthlyBill[]>([]);
  protected readonly currentUser = signal<User | null>(firebaseAuth.currentUser);
  protected readonly isAppAdmin = computed(() =>
    this.permissions.canManageApartment(this.apartment(), this.currentUser()?.uid ?? null),
  );
  protected readonly isSuperAdminMode = computed(() => {
    const apt = this.apartment();
    const uid = this.currentUser()?.uid ?? null;
    return Boolean(apt && uid && this.permissions.isSuperAdmin(uid) && !this.permissions.isApartmentAdmin(apt, uid));
  });
  protected readonly showNonAdminModal = signal(false);
  protected readonly myPendingRequest = signal<OwnershipRequest | null>(null);
  protected readonly requestingOwnership = signal(false);
  protected readonly inviteIdParam = signal<string | null>(null);
  protected readonly activeInvitation = signal<OwnershipInvitation | null>(null);
  protected readonly invitationError = signal('');
  protected readonly acceptingInvitation = signal(false);
  protected readonly isInvitationExpired = computed(() => {
    const inv = this.activeInvitation();
    if (!inv || !inv.expiresAt) return false;
    const expMs = inv.expiresAt instanceof Timestamp ? inv.expiresAt.toMillis() : inv.expiresAt.getTime();
    return expMs <= Date.now();
  });
  protected readonly canAcceptActiveInvitation = computed(() => {
    const inv = this.activeInvitation();
    const user = this.currentUser();
    const apt = this.apartment();
    if (!inv || !user || !apt || apt.status !== 'active') return false;
    if (inv.status !== 'pending' || this.isInvitationExpired()) return false;
    if (!user.email || !user.emailVerified) return false;
    return user.email.trim().toLowerCase() === inv.invitedEmail.trim().toLowerCase();
  });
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
    const billsByMonth = new Map(this.months().map((bill) => [bill.month, bill]));
    const preparationMonth = this.billToPrepareMonth();

    return monthIds.map((month, index) => {
      const bill = billsByMonth.get(month);
      return {
        month,
        year: month.slice(0, 4),
        showYear: index === 0 || month.slice(0, 4) !== monthIds[index - 1].slice(0, 4),
        hasBill: Boolean(bill),
        totalCents: bill ? this.maintenanceTotal(bill) : null,
        canAdd: this.isAppAdmin() && ((month === preparationMonth && isEditableMonthId(month)) || this.permissions.isSuperAdmin(this.currentUser()?.uid ?? null)),
      };
    });
  });
  protected readonly selectedMonth = signal('');
  protected readonly loading = signal(true);
  protected readonly saving = signal(false);
  protected readonly pdfLoading = signal(false);
  protected readonly editing = signal(false);
  protected readonly editorDirty = signal(false);
  protected readonly error = signal('');
  protected readonly notice = signal('');
  protected readonly showGroupDetails = signal(false);
  protected readonly showMeterReadings = signal(false);
  protected readonly expandedMeterHelp = signal(new Set<string>());
  protected readonly expandedMonthHelp = signal(false);
  protected readonly pinnedFlatId = signal('');
  protected readonly pendingConfirm = signal<PendingConfirm | null>(null);

  protected categoryDrafts: Record<string, CategoryDraft> = {};
  protected meterReadingDrafts: Record<string, Record<string, MeterReadingDraft>> = {};
  protected customColumns: CustomColumnDraft[] = [];
  protected paidDraft: Record<string, boolean> = {};
  protected commentDraft = '';

  // Stable bound callbacks for child components
  protected readonly formatMoneyFn = (cents: number): string => this.money(cents);
  protected readonly formatRoundedMoneyFn = (cents: number): string => this.roundedMoney(cents);
  protected readonly formatMonthShortFn = (month: string): string => this.monthShortLabel(month);
  protected readonly categoryTotalFn = (bill: MonthlyBill, categoryId: string): number =>
    this.categoryTotal(bill, categoryId);
  protected readonly categoryBreakdownFn = (bill: MonthlyBill, categoryId: string): string =>
    formatRateBreakdown(bill.itemizedRates?.[categoryId], this.formatMoneyFn);
  protected readonly customColumnTotalFn = (column: MonthlyBill['customColumns'][number]): number =>
    this.customColumnTotal(column);
  protected readonly groupMeterSummaryFn = (
    bill: MonthlyBill,
    categories: ChargeCategory[],
  ): GroupMeterSummaryView | null => this.groupMeterSummary(bill, categories);
  protected readonly totalForHouseFn = (bill: MonthlyBill, houseId: string): number =>
    this.totalForHouse(bill, houseId);
  protected readonly amountForHouseFn = (
    bill: MonthlyBill,
    categoryId: string,
    houseId: string,
  ): number => this.amountForHouse(bill, categoryId, houseId);
  protected readonly groupAmountForHouseFn = (
    bill: MonthlyBill,
    categories: ChargeCategory[],
    houseId: string,
    customColumns: MonthlyBill['customColumns'] = [],
  ): number => this.groupAmountForHouse(bill, categories, houseId, customColumns);
  protected readonly categoriesForGroupFn = (groupId: string): ChargeCategory[] =>
    this.categoriesForGroup(groupId);
  protected readonly groupAllocationFn = (groupId: string): AllocationMethod | undefined =>
    this.groupAllocation(groupId);
  protected readonly allocationLabelFn = (allocation: AllocationMethod): string =>
    this.allocationLabel(allocation);
  protected readonly customColumnsForGroupFn = (groupId: string): CustomColumnDraft[] =>
    this.customColumnsForGroup(groupId);
  protected readonly meterRowErrorFn = (groupKey: string, houseId: string): string | null =>
    this.meterRowError(groupKey, houseId);
  protected readonly meterReadingUsageFn = (groupKey: string, houseId: string): string =>
    this.meterReadingUsage(groupKey, houseId);
  protected readonly isQuantityRateCategoryFn = (category: ChargeCategory): boolean =>
    isQuantityRateCategory(category);
  protected readonly ratePreviewFn = (
    category: ChargeCategory,
  ): { totalCents: number; totalQuantity: number; error: string | null } =>
    previewRateItemDraftsTotalCents(this.draftFor(category.id).rateItems);
  protected readonly liveCategoryPreviewFn = (category: ChargeCategory): LiveAllocationPreview =>
    this.liveCategoryPreview(category);

  private readonly confirmDialog = viewChild(ConfirmDialogComponent);
  private readonly nonAdminDialogRef = viewChild<ElementRef<HTMLDialogElement>>('nonAdminDialog');
  private readonly monthScrollRef = viewChild<ElementRef<HTMLElement>>('monthScroll');
  private routeSubscription?: Subscription;
  private authSubscription?: () => void;

  constructor(
    private readonly route: ActivatedRoute,
    private readonly data: DataService,
    private readonly recentApartments: RecentApartmentsService,
    private readonly billPdf: BillPdfService,
    protected readonly permissions: PermissionService,
  ) {
    effect(() => {
      const month = this.selectedMonth();
      const container = this.monthScrollRef()?.nativeElement;
      if (!month || !container) {
        return;
      }
      queueMicrotask(() => {
        const activeBtn = container.querySelector<HTMLElement>(`[data-month="${month}"]`);
        activeBtn?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
      });
    });
  }

  protected get expenseGroups(): ExpenseGroup[] {
    return this.apartment()?.groups ?? [];
  }

  ngOnInit(): void {
    this.authSubscription = onAuthStateChanged(firebaseAuth, (user) => {
      this.currentUser.set(user);
      const apt = this.apartment();
      if (user && apt && !this.permissions.isApartmentAdmin(apt, user.uid) && !this.permissions.isSuperAdmin(user.uid)) {
        void this.refreshMyPendingRequest(apt.id, user.uid);
        void this.refreshInvitationState(apt.id, user);
      } else {
        this.myPendingRequest.set(null);
        this.activeInvitation.set(null);
        this.invitationError.set('');
      }
    });

    this.inviteIdParam.set(this.route.snapshot.queryParamMap.get('invite'));
    this.routeSubscription = this.route.paramMap.subscribe((params) => {
      const apartmentId = params.get('apartmentId');
      if (apartmentId) {
        void this.loadApartment(apartmentId);
      }
    });
  }

  ngOnDestroy(): void {
    this.routeSubscription?.unsubscribe();
    this.authSubscription?.();
  }

  protected selectMonth(month: string): void {
    if (month === this.selectedMonth()) {
      return;
    }
    if (this.editing() && this.editorDirty()) {
      this.openConfirm({
        title: 'Discard unsaved edits?',
        message: `Switching to ${this.monthLabel(month)} will discard your unsaved changes for ${this.monthLabel(this.selectedMonth())}.`,
        confirmLabel: 'Switch month',
        action: () => this.applySelectMonth(month),
      });
      return;
    }
    this.applySelectMonth(month);
  }

  protected stepMonth(direction: -1 | 1): void {
    const selectable = this.monthOptions().filter((option) => option.hasBill || option.canAdd);
    const currentIndex = selectable.findIndex((option) => option.month === this.selectedMonth());
    if (currentIndex < 0) {
      return;
    }
    const target = selectable[currentIndex - direction];
    if (target) {
      this.selectMonth(target.month);
    }
  }

  protected canStepMonth(direction: -1 | 1): boolean {
    const selectable = this.monthOptions().filter((option) => option.hasBill || option.canAdd);
    const currentIndex = selectable.findIndex((option) => option.month === this.selectedMonth());
    if (currentIndex < 0) {
      return false;
    }
    return Boolean(selectable[currentIndex - direction]);
  }

  protected clearError(): void {
    this.error.set('');
  }

  protected clearNotice(): void {
    this.notice.set('');
  }

  protected markEditorDirty(): void {
    this.editorDirty.set(true);
  }

  protected billForSelectedMonth(): MonthlyBill | undefined {
    return this.months().find((bill) => bill.month === this.selectedMonth());
  }

  protected previousSavedBill(monthId: string): MonthlyBill | undefined {
    return this.months()
      .filter((bill) => isValidMonthId(bill.month) && bill.month < monthId)
      .sort((left, right) => right.month.localeCompare(left.month))[0];
  }

  protected monthDelta(bill: MonthlyBill): { deltaCents: number; previousMonth: string } | null {
    const previous = this.previousSavedBill(bill.month);
    if (!previous) {
      return null;
    }
    return {
      deltaCents: this.maintenanceTotal(bill) - this.maintenanceTotal(previous),
      previousMonth: previous.month,
    };
  }

  protected collectionStats(bill: MonthlyBill): CollectionStats | null {
    const apartment = this.apartment();
    if (!apartment) {
      return null;
    }
    return computeCollectionStats(bill, apartment, this.totalForHouseFn);
  }

  protected pinnedHouse(): House | undefined {
    const flatId = this.pinnedFlatId();
    return this.apartment()?.houses.find((house) => house.id === flatId);
  }

  protected pinnedFlatMeters(
    bill: MonthlyBill,
    houseId: string,
  ): Array<{ key: string; label: string; previous: number; current: number; usage: number; unitLabel: string }> {
    return this.meterReadingSummaries(bill).flatMap((group) => {
      const reading = group.readings[houseId];
      if (!reading) {
        return [];
      }
      const previous = reading.previous ?? 0;
      const current = reading.current ?? 0;
      return [{
        key: group.key,
        label: group.label,
        previous,
        current,
        usage: current - previous,
        unitLabel: group.unitLabel,
      }];
    });
  }

  protected setPinnedFlat(houseId: string): void {
    const apartment = this.apartment();
    this.pinnedFlatId.set(houseId);
    if (!apartment) {
      return;
    }
    try {
      const key = `flatfolio:pinned-flat:${apartment.id}`;
      if (houseId) {
        localStorage.setItem(key, houseId);
      } else {
        localStorage.removeItem(key);
      }
    } catch {
      // Ignore storage failures for non-essential flat pinning preference.
    }
  }

  protected setAllPaidStatus(paid: boolean): void {
    const apartment = this.apartment();
    if (!apartment) {
      return;
    }
    for (const house of apartment.houses) {
      this.paidDraft[house.id] = paid;
    }
    this.editorDirty.set(true);
  }

  protected draftPaidCount(): number {
    const houses = this.apartment()?.houses ?? [];
    return houses.filter((house) => Boolean(this.paidDraft[house.id])).length;
  }

  protected supportMailto(): string {
    const apt = this.apartment();
    const email = this.currentUser()?.email ?? '';
    const subject = encodeURIComponent(`Flatfolio Access Help — ${apt?.name ?? 'Apartment'}`);
    const body = encodeURIComponent(
      `Hello Flatfolio Support,\n\n`
      + `Apartment name: ${apt?.name ?? ''}\n`
      + `Apartment ID: ${apt?.id ?? ''}\n`
      + `Signed-in email: ${email}\n\n`
      + `Please help with administrator access.\n`,
    );
    return `mailto:${this.supportEmail}?subject=${subject}&body=${body}`;
  }

  protected async signInFromApartment(): Promise<void> {
    this.error.set('');
    this.notice.set('');
    try {
      const credential = await signInWithPopup(firebaseAuth, new GoogleAuthProvider());
      this.currentUser.set(credential.user);
      const apt = this.apartment();
      if (!apt) {
        return;
      }
      if (this.permissions.canManageApartment(apt, credential.user.uid)) {
        this.showNonAdminModal.set(false);
        this.notice.set('Signed in with administrator access.');
      } else {
        await Promise.all([
          this.refreshMyPendingRequest(apt.id, credential.user.uid),
          this.refreshInvitationState(apt.id, credential.user),
        ]);
        if (!this.activeInvitation()) {
          this.openNonAdminModal();
        }
      }
    } catch (error) {
      this.error.set(
        error instanceof Error ? `Google sign-in failed. ${error.message}` : 'Google sign-in failed.',
      );
    }
  }

  protected async startRequestAdminAccess(): Promise<void> {
    const apt = this.apartment();
    if (!apt) {
      return;
    }
    if (!this.currentUser()) {
      await this.signInFromApartment();
      return;
    }
    await this.refreshMyPendingRequest(apt.id, this.currentUser()!.uid);
    this.openNonAdminModal();
  }

  protected openNonAdminModal(): void {
    this.showNonAdminModal.set(true);
    queueMicrotask(() => {
      const dialog = this.nonAdminDialogRef()?.nativeElement;
      if (dialog && !dialog.open) {
        dialog.showModal();
      }
    });
  }

  protected closeNonAdminModal(): void {
    const dialog = this.nonAdminDialogRef()?.nativeElement;
    if (dialog?.open) {
      dialog.close();
    }
    this.showNonAdminModal.set(false);
  }

  protected async submitOwnershipRequest(): Promise<void> {
    const apt = this.apartment();
    if (!apt || !this.currentUser()) {
      return;
    }
    this.requestingOwnership.set(true);
    this.error.set('');
    try {
      await this.data.createOwnershipRequest(apt);
      await this.refreshMyPendingRequest(apt.id, this.currentUser()!.uid);
      this.notice.set('Admin access request submitted. The current administrator will review it.');
    } catch (error) {
      this.error.set(
        error instanceof Error ? error.message : 'Could not submit ownership request.',
      );
    } finally {
      this.requestingOwnership.set(false);
    }
  }

  protected async acceptActiveInvitation(): Promise<void> {
    const apt = this.apartment();
    const inv = this.activeInvitation();
    if (!apt || !inv) {
      return;
    }
    this.acceptingInvitation.set(true);
    this.error.set('');
    this.invitationError.set('');
    try {
      await this.data.acceptOwnershipInvitation(apt.id, inv.id);
      this.activeInvitation.set(null);
      this.notice.set('Invitation accepted. You are now the administrator of this apartment.');
      await this.loadApartment(apt.id);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Could not accept ownership invitation.';
      this.invitationError.set(msg);
      this.error.set(msg);
    } finally {
      this.acceptingInvitation.set(false);
    }
  }

  protected requestDeleteSelectedBill(bill: MonthlyBill): void {
    const apartment = this.apartment();
    if (!apartment || !this.isAppAdmin()) {
      return;
    }
    this.openConfirm({
      title: `Delete ${this.monthLabel(bill.month)} bill?`,
      message: `This permanently removes the saved monthly bill for ${this.monthLabel(bill.month)}. This action is recorded in audit history.`,
      confirmLabel: 'Delete bill',
      action: async () => {
        this.saving.set(true);
        try {
          await this.data.deleteMonth(apartment, bill.month);
          const months = await this.data.listMonths(apartment.id);
          this.months.set(months);
          this.notice.set(`Deleted ${this.monthLabel(bill.month)} bill.`);
        } catch (error) {
          this.error.set(error instanceof Error ? `Could not delete bill. ${error.message}` : 'Could not delete bill.');
        } finally {
          this.saving.set(false);
        }
      },
    });
  }

  protected copyApartmentLink(): void {
    const apartment = this.apartment();
    if (!apartment) {
      return;
    }
    const url = `${window.location.origin}/${apartment.id}`;
    this.writeClipboard(url, 'Apartment link copied.', 'Could not copy the apartment link.');
  }

  protected async shareOrCopyBillSummary(bill: MonthlyBill): Promise<void> {
    const apartment = this.apartment();
    if (!apartment) {
      return;
    }
    const url = `${window.location.origin}/${apartment.id}`;
    const text = formatBillShareSummary({
      apartment,
      bill,
      monthLabel: this.monthLabel(bill.month),
      url,
      formatMoney: this.formatMoneyFn,
      maintenanceTotalCents: this.maintenanceTotal(bill),
      groupSummaries: this.summaryGroups(bill).map((group) => ({
        label: group.label,
        totalCents: group.totalCents,
      })),
      totalForHouse: (houseId) => this.totalForHouse(bill, houseId),
    });

    await this.shareOrCopyText(
      `${apartment.name} — ${this.monthLabel(bill.month)} Maintenance`,
      text,
      url,
      'Bill summary copied for sharing.',
      'Could not copy the bill summary.',
    );
  }

  protected async shareBillAsPdf(bill: MonthlyBill): Promise<void> {
    const apartment = this.apartment();
    if (!apartment || this.pdfLoading()) {
      return;
    }
    this.error.set('');
    this.notice.set('');
    this.pdfLoading.set(true);
    try {
      const result = await this.billPdf.sharePdf(apartment, bill);
      if (result === 'shared') {
        this.notice.set('Maintenance bill PDF shared.');
      } else if (result === 'downloaded') {
        this.notice.set('Maintenance bill PDF downloaded.');
      }
    } catch (error) {
      console.error('Could not generate or share the maintenance bill PDF.', error);
      this.error.set(
        error instanceof Error
          ? `Could not generate the PDF. ${error.message}`
          : 'Could not generate the PDF.',
      );
    } finally {
      this.pdfLoading.set(false);
    }
  }

  protected async showEditor(monthId = currentMonthId()): Promise<void> {
    this.error.set('');
    this.notice.set('');
    const apartment = this.apartment();
    if (!apartment) {
      return;
    }

    if (!this.currentUser()) {
      await this.signInFromApartment();
      if (!this.isAppAdmin()) {
        return;
      }
    }

    if (!this.isAppAdmin()) {
      await this.refreshMyPendingRequest(apartment.id, this.currentUser()!.uid);
      this.openNonAdminModal();
      return;
    }

    if (!this.isEditableMonth(monthId)) {
      this.error.set('You can edit bills for the previous, current, or next month.');
      return;
    }

    this.selectedMonth.set(monthId);
    this.loadDraft(this.months().find((bill) => bill.month === monthId) ?? null);
    this.editing.set(true);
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
    this.editorDirty.set(true);
  }

  protected removeCustomColumn(columnId: string): void {
    this.customColumns = this.customColumns.filter((column) => column.id !== columnId);
    this.editorDirty.set(true);
  }

  protected addRateItem(categoryId: string): void {
    const draft = this.categoryDrafts[categoryId];
    if (!draft) {
      return;
    }
    draft.rateItems.push({ id: crypto.randomUUID(), quantity: '', unitCost: '' });
    this.editorDirty.set(true);
  }

  protected removeRateItem(categoryId: string, itemId: string): void {
    const draft = this.categoryDrafts[categoryId];
    if (!draft || draft.rateItems.length <= 1) {
      return;
    }
    draft.rateItems = draft.rateItems.filter((item) => item.id !== itemId);
    this.editorDirty.set(true);
  }

  protected requestCancelEditing(): void {
    if (this.editing() && this.editorDirty()) {
      this.openConfirm({
        title: 'Discard unsaved edits?',
        message: 'Leaving edit mode now will discard your unsaved changes for this month.',
        confirmLabel: 'Discard changes',
        action: () => this.cancelEditing(),
      });
      return;
    }
    this.cancelEditing();
  }

  protected cancelEditing(): void {
    this.editing.set(false);
    this.editorDirty.set(false);
    this.error.set('');
  }

  protected async saveMonth(): Promise<void> {
    const apartment = this.apartment();
    if (!apartment || !this.isAppAdmin()) {
      this.error.set('You do not have permission to save bills for this apartment.');
      return;
    }
    if (!this.isEditableMonth(this.selectedMonth())) {
      this.error.set('You can save bills for the previous, current, or next month.');
      return;
    }

    const isNewBill = this.isNewBillSelected();
    this.error.set('');
    this.notice.set('');
    this.saving.set(true);
    try {
      const bill = this.buildBill(apartment);
      await this.data.saveMonth(apartment, bill, isNewBill);
      const months = await this.data.listMonths(apartment.id);
      this.months.set(months);
      this.selectedMonth.set(bill.month);
      this.editing.set(false);
      this.editorDirty.set(false);
      this.notice.set(`The ${this.monthLabel(bill.month)} bill was saved.`);
    } catch (error) {
      console.error('Could not save monthly bill.', error);
      this.error.set(
        error instanceof Error
          ? `Could not save the bill. ${error.message}`
          : 'Could not save the bill.',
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
    return formatRupeeAmount(cents ?? 0, { currency: true });
  }

  protected roundedMoney(cents: number): string {
    return formatRoundedRupeeAmount(cents ?? 0, { currency: true });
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

  protected meterRowError(groupKey: string, houseId: string): string | null {
    const reading = this.meterReadingDrafts[groupKey]?.[houseId];
    if (!reading) {
      return null;
    }
    const prevRaw = reading.previous == null ? '' : String(reading.previous).trim();
    const currRaw = reading.current == null ? '' : String(reading.current).trim();
    const previous = prevRaw === '' ? 0 : Number(prevRaw);
    if (!Number.isFinite(previous) || previous < 0) {
      return 'Previous reading cannot be negative.';
    }
    if (currRaw === '') {
      return null;
    }
    const current = Number(currRaw);
    if (!Number.isFinite(current) || current < 0) {
      return 'Current reading must be a non-negative number.';
    }
    if (current < previous) {
      return 'Current reading cannot be less than previous.';
    }
    return null;
  }

  protected liveWaterUsageMap(): Record<string, number> | undefined {
    const apartment = this.apartment();
    const waterDrafts = this.meterReadingDrafts['water'];
    if (!apartment || !waterDrafts) {
      return undefined;
    }

    const result: Record<string, number> = {};
    for (const house of apartment.houses) {
      const reading = waterDrafts[house.id];
      const prevRaw = reading?.previous == null ? '' : String(reading.previous).trim();
      const currRaw = reading?.current == null ? '' : String(reading.current).trim();
      const previous = prevRaw === '' ? 0 : Number(prevRaw);
      const current = currRaw === '' ? previous : Number(currRaw);
      if (!Number.isFinite(previous) || !Number.isFinite(current) || current < previous || previous < 0) {
        return undefined;
      }
      result[house.id] = current - previous;
    }
    return result;
  }

  protected liveCategoryPreview(category: ChargeCategory): LiveAllocationPreview {
    const apartment = this.apartment();
    const allocation = this.groupAllocation(category.group) ?? 'equal';
    if (!apartment) {
      return { amounts: {}, totalCents: 0, error: null };
    }
    const draft = this.draftFor(category.id);
    const effectiveDraft = (allocation === 'equal' || allocation === 'usage') && isQuantityRateCategory(category)
      ? {
          ...draft,
          total: (previewRateItemDraftsTotalCents(draft.rateItems).totalCents / 100).toFixed(2),
        }
      : draft;
    return previewCategoryAllocation(
      category,
      allocation,
      effectiveDraft,
      apartment.houses.map((house) => house.id),
      this.liveWaterUsageMap(),
      shouldReverseRemainders(this.selectedMonth()),
    );
  }

  protected liveGrandTotalCents(): number {
    const apartment = this.apartment();
    if (!apartment) {
      return 0;
    }
    const categorySum = apartment.categories.reduce(
      (sum, category) => sum + this.liveCategoryPreview(category).totalCents,
      0,
    );
    const customSum = this.customColumns.reduce((sum, column) => {
      const allocation = this.groupAllocation(column.group) ?? 'equal';
      if (allocation === 'equal' || allocation === 'usage') {
        try {
          return sum + parseCentsInput(column.total, column.label || 'Expense');
        } catch {
          return sum;
        }
      }
      if (allocation === 'fixed') {
        try {
          return sum + parseCentsInput(column.fixedAmount, column.label || 'Expense') * apartment.houses.length;
        } catch {
          return sum;
        }
      }
      return sum + apartment.houses.reduce((colSum, house) => {
        try {
          return colSum + parseCentsInput(column.amounts[house.id] ?? '', column.label || 'Expense');
        } catch {
          return colSum;
        }
      }, 0);
    }, 0);
    return categorySum + customSum;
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

  protected amountForHouse(bill: MonthlyBill, categoryId: string, houseId: string): number {
    return bill.entries?.[categoryId]?.[houseId] ?? 0;
  }

  protected totalForHouse(bill: MonthlyBill, houseId: string): number {
    return calculateRoundedFlatTotalCents(bill, houseId);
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
    return this.summaryGroups(bill).some((group) => group.categories.length > 1 || group.customColumns.length > 0);
  }

  protected toggleGroupDetails(): void {
    this.showGroupDetails.update((showing) => !showing);
  }

  protected toggleMeterReadings(): void {
    this.showMeterReadings.update((showing) => !showing);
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
  ): GroupMeterSummaryView | null {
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
          (total, reading) => total + Math.max(0, (reading.current ?? 0) - (reading.previous ?? 0)),
          0,
        )
      : Object.values(savedUsage ?? {}).reduce(
          (total, units) => total + (Number.isFinite(units) ? units : 0),
          0,
        );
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

  protected meterReadingSummaries(bill: MonthlyBill): MeterReadingSummaryView[] {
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

  protected summaryGroups(bill: MonthlyBill): SummaryGroupView[] {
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
    return calculateRoundedMaintenanceTotalCents(bill, this.apartment()?.houses);
  }

  protected draftFor(categoryId: string): CategoryDraft {
    return this.categoryDrafts[categoryId] ?? { total: '', amounts: {}, usage: {}, rateItems: [] };
  }

  protected onConfirmed(): void {
    const current = this.pendingConfirm();
    this.pendingConfirm.set(null);
    current?.action();
  }

  protected onConfirmCancelled(): void {
    this.pendingConfirm.set(null);
  }

  private applySelectMonth(month: string): void {
    this.selectedMonth.set(month);
    this.editing.set(false);
    this.editorDirty.set(false);
  }

  private async shareOrCopyText(
    title: string,
    text: string,
    url: string,
    copiedMessage: string,
    errorMessage: string,
  ): Promise<void> {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title, text, url });
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') {
          return;
        }
      }
    }

    this.writeClipboard(text, copiedMessage, errorMessage);
  }

  private openConfirm(config: PendingConfirm): void {
    this.pendingConfirm.set(config);
    queueMicrotask(() => this.confirmDialog()?.open());
  }

  private writeClipboard(text: string, successMessage: string, errorMessage: string): void {
    if (!navigator.clipboard) {
      this.error.set('Clipboard access is unavailable in this browser.');
      return;
    }
    void navigator.clipboard.writeText(text).then(
      () => this.notice.set(successMessage),
      (error: unknown) => {
        console.error(errorMessage, error);
        this.error.set(errorMessage);
      },
    );
  }

  private requireGroupAllocation(groupId: string): AllocationMethod {
    const allocation = this.groupAllocation(groupId);
    if (!allocation) {
      throw new Error('Choose a valid expense group before saving the bill.');
    }
    return allocation;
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

  private async loadApartment(apartmentId: string): Promise<void> {
    this.loading.set(true);
    this.error.set('');
    this.notice.set('');
    this.apartment.set(null);
    this.pinnedFlatId.set('');
    this.showNonAdminModal.set(false);
    this.myPendingRequest.set(null);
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
      const normalized = { ...apartment, startMonth };
      this.apartment.set(normalized);
      const user = this.currentUser();
      if (user && !this.permissions.isApartmentAdmin(normalized, user.uid) && !this.permissions.isSuperAdmin(user.uid)) {
        void this.refreshMyPendingRequest(apartment.id, user.uid);
        void this.refreshInvitationState(apartment.id, user);
      }
      this.restorePinnedFlat(normalized);
      try {
        this.recentApartments.recordVisit({
          id: apartment.id,
          name: apartment.name,
          location: apartment.location,
          flatCount: apartment.houses.length,
        });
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
          : latestBill?.month ?? this.billToPrepareMonth(),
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

  private restorePinnedFlat(apartment: Apartment): void {
    const queryFlat = this.route.snapshot.queryParamMap.get('flat')?.trim().toLowerCase();
    if (queryFlat) {
      const match = apartment.houses.find(
        (house) => house.id === queryFlat || house.number.trim().toLowerCase() === queryFlat,
      );
      if (match) {
        this.setPinnedFlat(match.id);
        return;
      }
    }
    try {
      const saved = localStorage.getItem(`flatfolio:pinned-flat:${apartment.id}`);
      if (saved && apartment.houses.some((house) => house.id === saved)) {
        this.pinnedFlatId.set(saved);
      }
    } catch {
      // Ignore storage access errors.
    }
  }

  private loadDraft(bill: MonthlyBill | null): void {
    const apartment = this.apartment();
    if (!apartment) {
      return;
    }

    this.expandedMeterHelp.set(new Set());
    this.editorDirty.set(false);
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
      const totalCents = draftBill?.totalsCents?.[category.id]
        ?? Object.values(amounts).reduce((sum, amount) => sum + amount, 0);
      const savedRates = draftBill?.itemizedRates?.[category.id];
      const rateItems = savedRates && savedRates.length > 0
        ? savedRates.map((item) => ({
            id: crypto.randomUUID(),
            quantity: String(item.quantity),
            unitCost: (item.unitCostCents / 100).toFixed(2),
          }))
        : isQuantityRateCategory(category) && totalCents > 0
          ? [{ id: crypto.randomUUID(), quantity: '1', unitCost: (totalCents / 100).toFixed(2) }]
          : [{ id: crypto.randomUUID(), quantity: '', unitCost: '' }];
      this.categoryDrafts[category.id] = {
        total: (totalCents / 100).toFixed(2),
        amounts: Object.fromEntries(
          apartment.houses.map((house) => [house.id, ((amounts[house.id] ?? 0) / 100).toFixed(2)]),
        ),
        usage: Object.fromEntries(
          apartment.houses.map((house) => [house.id, String(usage[house.id] ?? '')]),
        ),
        rateItems,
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
    const selectedMonth = this.selectedMonth();
    const reverseRemainders = shouldReverseRemainders(selectedMonth);
    const entries: MonthlyBill['entries'] = {};
    const totalsCents: MonthlyBill['totalsCents'] = {};
    const usage: MonthlyBill['usage'] = {};
    const meterReadings: NonNullable<MonthlyBill['meterReadings']> = {};
    const itemizedRates: NonNullable<MonthlyBill['itemizedRates']> = {};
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
          let total: number;
          if (isQuantityRateCategory(category)) {
            const parsed = parseRateItemDrafts(draft.rateItems, category.label);
            total = parsed.totalCents;
            if (parsed.items.length > 0) {
              itemizedRates[category.id] = parsed.items;
            }
          } else {
            total = parseCentsInput(draft.total, `${category.label} total`);
          }
          amounts = allocateEqually(
            total,
            apartment.houses.map((house) => house.id),
            reverseRemainders,
          );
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
          let total: number;
          if (isQuantityRateCategory(category)) {
            const parsed = parseRateItemDrafts(draft.rateItems, category.label);
            total = parsed.totalCents;
            if (parsed.items.length > 0) {
              itemizedRates[category.id] = parsed.items;
            }
          } else {
            total = parseCentsInput(draft.total, `${category.label} invoice total`);
          }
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
          amounts = allocateByUsage(
            total,
            categoryUsage,
            apartment.houses.map((house) => house.id),
            reverseRemainders,
          );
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
      let columnUsage: Record<string, number> | undefined;

      switch (allocation) {
        case 'equal': {
          totalCents = parseCentsInput(column.total, `${label} total`);
          amountsCents = allocateEqually(
            totalCents,
            apartment.houses.map((house) => house.id),
            reverseRemainders,
          );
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
          columnUsage = column.group === 'water'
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
          amountsCents = allocateByUsage(
            totalCents,
            columnUsage,
            apartment.houses.map((house) => house.id),
            reverseRemainders,
          );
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
      if (columnUsage) {
        savedColumn.usage = columnUsage;
      }
      return savedColumn;
    });

    return {
      month: selectedMonth,
      comment: this.commentDraft.trim(),
      entries,
      totalsCents,
      usage,
      meterReadings,
      ...(Object.keys(itemizedRates).length > 0 ? { itemizedRates } : {}),
      paid: Object.fromEntries(
        apartment.houses.map((house) => [house.id, this.paidDraft[house.id] ?? false]),
      ),
      customColumns,
    };
  }

  private async refreshMyPendingRequest(apartmentId: string, uid: string): Promise<void> {
    try {
      this.myPendingRequest.set(await this.data.listMyPendingOwnershipRequest(apartmentId, uid));
    } catch {
      this.myPendingRequest.set(null);
    }
  }

  private async refreshInvitationState(apartmentId: string, user: User): Promise<void> {
    this.invitationError.set('');
    this.activeInvitation.set(null);
    const inviteId = this.inviteIdParam();
    const userEmail = user.email?.trim().toLowerCase() ?? '';
    try {
      if (inviteId) {
        try {
          const inv = await this.data.getOwnershipInvitation(apartmentId, inviteId);
          if (!inv) {
            this.invitationError.set('This ownership invitation could not be found.');
            return;
          }
          if (inv.status === 'accepted') {
            this.invitationError.set('This ownership invitation has already been accepted.');
            return;
          }
          if (inv.status === 'cancelled') {
            this.invitationError.set('This ownership invitation has been cancelled by the administrator.');
            return;
          }
          const expMs = inv.expiresAt instanceof Timestamp ? inv.expiresAt.toMillis() : inv.expiresAt?.getTime() ?? 0;
          if (inv.status === 'expired' || expMs <= Date.now()) {
            this.invitationError.set('This ownership invitation has expired.');
            return;
          }
          if (!user.emailVerified || userEmail !== inv.invitedEmail.toLowerCase()) {
            this.invitationError.set(
              `This invitation is for ${inv.invitedEmail}. Please sign in with that exact Google account to accept.`,
            );
            return;
          }
          this.activeInvitation.set(inv);
          return;
        } catch {
          this.invitationError.set(
            'You cannot accept this invitation with the currently signed-in Google account. Please sign in using the exact invited Google account.',
          );
          return;
        }
      }

      if (userEmail && user.emailVerified) {
        const inv = await this.data.listMyPendingInvitation(apartmentId, userEmail);
        if (inv && inv.status === 'pending') {
          this.activeInvitation.set(inv);
        }
      }
    } catch {
      // Non-blocking: visitors without matching invitations simply see normal public view.
    }
  }

  private isEditableMonth(month: string): boolean {
    return this.permissions.isSuperAdmin(this.currentUser()?.uid ?? null)
      ? isValidMonthId(month)
      : isEditableMonthId(month);
  }
}
