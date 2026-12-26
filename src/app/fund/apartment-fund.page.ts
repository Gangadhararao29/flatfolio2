import { Component, computed, inject, OnDestroy, OnInit, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Timestamp } from 'firebase/firestore';
import { Subscription } from 'rxjs';
import { Apartment, ApartmentFundCharge, ApartmentFundYear } from '../models/models';
import { DataService } from '../services/data.service';
import {
  calculateRemainingFundPaise,
  formatPaiseAsRupees,
  parseRupeesToPaise,
  sumFundChargesPaise,
} from '../services/fund-utils';
import { PermissionService } from '../services/permission.service';
import { ConfirmDialogComponent } from '../shared/confirm-dialog/confirm-dialog.component';
import { SiteHeaderComponent } from '../shared/site-header/site-header.component';
import { ToastComponent } from '../toast/toast.component';

interface PendingConfirm {
  title: string;
  message: string;
  confirmLabel: string;
  action: () => void | Promise<void>;
}

@Component({
  selector: 'app-apartment-fund-page',
  imports: [FormsModule, RouterLink, SiteHeaderComponent, ConfirmDialogComponent, ToastComponent],
  templateUrl: './apartment-fund.page.html',
  styleUrl: './apartment-fund.page.scss',
})
export class ApartmentFundPage implements OnInit, OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly data = inject(DataService);
  protected readonly permissions = inject(PermissionService);

  protected readonly apartment = signal<Apartment | null>(null);
  protected readonly years = signal<ApartmentFundYear[]>([]);
  protected readonly selectedYearId = signal<string>('');
  protected readonly charges = signal<ApartmentFundCharge[]>([]);
  protected readonly loading = signal(true);
  protected readonly saving = signal(false);
  protected readonly error = signal('');
  protected readonly notice = signal('');
  protected readonly pendingConfirm = signal<PendingConfirm | null>(null);

  // Forms
  protected readonly showYearForm = signal(false);
  protected yearInput = new Date().getFullYear();
  protected totalFundInput = '';
  protected isEditingYear = false;

  protected readonly editingChargeId = signal<string | null>(null);
  protected readonly showChargeForm = signal(false);
  protected chargeDateInput = this.todayIso();
  protected chargeSummaryInput = '';
  protected chargeAmountInput = '';

  protected readonly canEdit = computed(() =>
    this.permissions.canManageApartment(this.apartment()),
  );

  protected readonly isSuperAdminMode = computed(() => {
    const apt = this.apartment();
    return Boolean(apt && this.permissions.isSuperAdmin() && !this.permissions.isApartmentAdmin(apt));
  });

  protected readonly selectedYear = computed(() =>
    this.years().find((y) => y.id === this.selectedYearId()) ?? null,
  );

  protected readonly totalChargesPaise = computed(() =>
    sumFundChargesPaise(this.charges()),
  );

  protected readonly remainingPaise = computed(() => {
    const year = this.selectedYear();
    if (!year) {
      return 0;
    }
    return calculateRemainingFundPaise(year.totalAmountPaise, this.charges());
  });

  private readonly confirmDialog = viewChild(ConfirmDialogComponent);
  private routeSubscription?: Subscription;

  ngOnInit(): void {
    this.routeSubscription = this.route.paramMap.subscribe((params) => {
      const apartmentId = params.get('apartmentId');
      if (apartmentId) {
        void this.loadFund(apartmentId);
      }
    });
  }

  ngOnDestroy(): void {
    this.routeSubscription?.unsubscribe();
  }

  protected formatPaise(paise: number): string {
    return formatPaiseAsRupees(paise, { currency: true });
  }

  protected formatChargeDate(date: Timestamp | Date): string {
    const jsDate = date instanceof Timestamp ? date.toDate() : date;
    return new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short' }).format(jsDate);
  }

  protected selectYear(yearId: string): void {
    if (yearId === this.selectedYearId()) {
      return;
    }
    this.selectedYearId.set(yearId);
    this.showChargeForm.set(false);
    this.editingChargeId.set(null);
    const apartment = this.apartment();
    if (apartment) {
      void this.loadCharges(apartment.id, yearId);
    }
  }

  protected openAddYearForm(): void {
    const latest = this.years()[0]?.year;
    this.yearInput = latest ? latest + 1 : new Date().getFullYear();
    this.totalFundInput = '';
    this.isEditingYear = false;
    this.showYearForm.set(true);
  }

  protected openEditYearForm(): void {
    const year = this.selectedYear();
    if (!year) {
      return;
    }
    this.yearInput = year.year;
    this.totalFundInput = (year.totalAmountPaise / 100).toFixed(2).replace(/\.00$/, '');
    this.isEditingYear = true;
    this.showYearForm.set(true);
  }

  protected async saveYear(): Promise<void> {
    const apartment = this.apartment();
    if (!apartment) {
      return;
    }
    this.error.set('');
    this.notice.set('');

    const year = Number(this.yearInput);
    if (!Number.isInteger(year) || year < 2000 || year > 2100) {
      this.error.set('Enter a valid 4-digit year.');
      return;
    }

    let totalAmountPaise: number;
    try {
      totalAmountPaise = parseRupeesToPaise(this.totalFundInput);
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'Enter a valid fund amount.');
      return;
    }

    const exists = this.years().some((y) => y.id === String(year));
    if (!this.isEditingYear && exists) {
      this.error.set(`A fund record for ${year} already exists. Select ${year} to edit its total.`);
      return;
    }
    this.saving.set(true);
    try {
      await this.data.upsertFundYear(apartment, year, totalAmountPaise, !exists);
      const years = await this.data.listFundYears(apartment.id);
      this.years.set(years);
      this.selectedYearId.set(String(year));
      await this.loadCharges(apartment.id, String(year));
      this.showYearForm.set(false);
      this.notice.set(`Apartment Fund for ${year} saved.`);
    } catch (err) {
      this.showError('Could not save fund year.', err);
    } finally {
      this.saving.set(false);
    }
  }

  protected openAddChargeForm(): void {
    this.editingChargeId.set(null);
    this.chargeDateInput = this.todayIso();
    this.chargeSummaryInput = '';
    this.chargeAmountInput = '';
    this.showChargeForm.set(true);
  }

  protected openEditChargeForm(charge: ApartmentFundCharge): void {
    this.editingChargeId.set(charge.id);
    const jsDate = charge.date instanceof Timestamp ? charge.date.toDate() : charge.date;
    this.chargeDateInput = this.toIsoDate(jsDate);
    this.chargeSummaryInput = charge.summary;
    this.chargeAmountInput = (charge.amountPaise / 100).toFixed(2).replace(/\.00$/, '');
    this.showChargeForm.set(true);
  }

  protected cancelChargeForm(): void {
    this.showChargeForm.set(false);
    this.editingChargeId.set(null);
  }

  protected async saveCharge(): Promise<void> {
    const apartment = this.apartment();
    const yearId = this.selectedYearId();
    if (!apartment || !yearId) {
      return;
    }
    this.error.set('');
    this.notice.set('');

    const summary = this.chargeSummaryInput.trim();
    if (!summary) {
      this.error.set('Enter a summary for this charge.');
      return;
    }
    const parsedDate = new Date(`${this.chargeDateInput}T00:00:00`);
    if (Number.isNaN(parsedDate.getTime())) {
      this.error.set('Choose a valid date.');
      return;
    }

    let amountPaise: number;
    try {
      amountPaise = parseRupeesToPaise(this.chargeAmountInput);
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'Enter a valid charge amount.');
      return;
    }

    this.saving.set(true);
    try {
      const chargeId = this.editingChargeId();
      if (chargeId) {
        await this.data.updateFundCharge(apartment, yearId, chargeId, {
          date: parsedDate,
          summary,
          amountPaise,
        });
        this.notice.set('Fund charge updated.');
      } else {
        await this.data.addFundCharge(apartment, yearId, {
          date: parsedDate,
          summary,
          amountPaise,
        });
        this.notice.set('Fund charge added.');
      }
      await this.loadCharges(apartment.id, yearId);
      this.showChargeForm.set(false);
      this.editingChargeId.set(null);
    } catch (err) {
      this.showError('Could not save fund charge.', err);
    } finally {
      this.saving.set(false);
    }
  }

  protected requestDeleteCharge(charge: ApartmentFundCharge): void {
    const apartment = this.apartment();
    const yearId = this.selectedYearId();
    if (!apartment || !yearId) {
      return;
    }
    this.pendingConfirm.set({
      title: 'Delete fund charge?',
      message: `Remove "${charge.summary}" (${this.formatPaise(charge.amountPaise)}) from the ${yearId} Apartment Fund?`,
      confirmLabel: 'Delete charge',
      action: async () => {
        this.saving.set(true);
        try {
          await this.data.deleteFundCharge(apartment, yearId, charge.id, charge.summary);
          await this.loadCharges(apartment.id, yearId);
          this.notice.set('Fund charge deleted.');
        } catch (err) {
          this.showError('Could not delete fund charge.', err);
        } finally {
          this.saving.set(false);
        }
      },
    });
    queueMicrotask(() => this.confirmDialog()?.open());
  }

  protected async onConfirmed(): Promise<void> {
    const pending = this.pendingConfirm();
    this.pendingConfirm.set(null);
    if (pending) {
      await pending.action();
    }
  }

  protected onConfirmCancelled(): void {
    this.pendingConfirm.set(null);
  }

  protected clearError(): void {
    this.error.set('');
  }

  protected clearNotice(): void {
    this.notice.set('');
  }

  private async loadFund(apartmentId: string): Promise<void> {
    this.loading.set(true);
    this.error.set('');
    this.notice.set('');
    this.showYearForm.set(false);
    this.showChargeForm.set(false);
    this.editingChargeId.set(null);
    this.apartment.set(null);
    try {
      const [apartment, years] = await Promise.all([
        this.data.getApartment(apartmentId),
        this.data.listFundYears(apartmentId),
      ]);
      if (!apartment) {
        this.error.set('This apartment could not be found.');
        return;
      }
      this.apartment.set(apartment);
      this.years.set(years);
      if (years.length > 0) {
        this.selectedYearId.set(years[0].id);
        await this.loadCharges(apartmentId, years[0].id);
      } else {
        this.selectedYearId.set('');
        this.charges.set([]);
      }
    } catch (err) {
      this.showError('Could not load Apartment Fund.', err);
    } finally {
      this.loading.set(false);
    }
  }

  private async loadCharges(apartmentId: string, yearId: string): Promise<void> {
    const charges = await this.data.listFundCharges(apartmentId, yearId);
    this.charges.set(charges);
  }

  private todayIso(): string {
    return this.toIsoDate(new Date());
  }

  private toIsoDate(date: Date): string {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  private showError(message: string, err: unknown): void {
    console.error(message, err);
    this.error.set(`${message} ${err instanceof Error ? err.message : 'Please try again.'}`);
  }
}
