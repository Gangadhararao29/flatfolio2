import { Component, computed, inject, OnInit, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Timestamp } from 'firebase/firestore';
import { Apartment, ApartmentStatus } from '../models/models';
import { DataService } from '../services/data.service';
import { formatPaiseAsRupees } from '../services/fund-utils';
import { PermissionService } from '../services/permission.service';
import { ConfirmDialogComponent } from '../shared/confirm-dialog/confirm-dialog.component';
import { SiteHeaderComponent } from '../shared/site-header/site-header.component';
import { ToastComponent } from '../toast/toast.component';

interface ApartmentRow {
  apartment: Apartment;
  latestFundYear: number | null;
  latestFundTotalPaise: number;
  latestActivity: Timestamp | Date | null;
}

interface PendingConfirm {
  title: string;
  message: string;
  confirmLabel: string;
  destructive: boolean;
  action: () => void | Promise<void>;
}

@Component({
  selector: 'app-super-admin-page',
  imports: [FormsModule, RouterLink, SiteHeaderComponent, ConfirmDialogComponent, ToastComponent],
  templateUrl: './super-admin.page.html',
  styleUrl: './super-admin.page.scss',
})
export class SuperAdminPage implements OnInit {
  private readonly data = inject(DataService);
  protected readonly permissions = inject(PermissionService);

  protected readonly rows = signal<ApartmentRow[]>([]);
  protected readonly loading = signal(true);
  protected readonly saving = signal(false);
  protected readonly error = signal('');
  protected readonly notice = signal('');
  protected readonly searchTerm = signal('');
  protected readonly statusFilter = signal<'all' | ApartmentStatus>('all');
  protected readonly pendingConfirm = signal<PendingConfirm | null>(null);

  protected readonly transferTarget = signal<Apartment | null>(null);
  protected transferUid = '';
  protected transferEmail = '';
  protected transferName = '';

  protected readonly totalApartments = computed(() => this.rows().length);
  protected readonly activeApartments = computed(() =>
    this.rows().filter((r) => r.apartment.status === 'active').length,
  );
  protected readonly suspendedApartments = computed(() =>
    this.rows().filter((r) => r.apartment.status === 'suspended').length,
  );
  protected readonly totalFlats = computed(() =>
    this.rows().reduce((sum, r) => sum + r.apartment.houses.length, 0),
  );
  protected readonly totalFundPaise = computed(() =>
    this.rows().reduce((sum, r) => sum + r.latestFundTotalPaise, 0),
  );

  protected readonly filteredRows = computed(() => {
    const term = this.searchTerm().trim().toLowerCase();
    const status = this.statusFilter();
    return this.rows().filter(({ apartment }) => {
      if (status !== 'all' && apartment.status !== status) {
        return false;
      }
      if (!term) {
        return true;
      }
      return [apartment.name, apartment.location, apartment.id, apartment.adminEmail, apartment.adminName]
        .some((v) => (v ?? '').toLowerCase().includes(term));
    });
  });

  private readonly confirmDialog = viewChild(ConfirmDialogComponent);

  ngOnInit(): void {
    void this.loadDashboard();
  }

  protected formatPaise(paise: number): string {
    return formatPaiseAsRupees(paise, { currency: true });
  }

  protected formatDate(value: Timestamp | Date | null | undefined): string {
    if (!value) {
      return '—';
    }
    const d = value instanceof Timestamp ? value.toDate() : value;
    return new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }).format(d);
  }

  protected requestStatusChange(apartment: Apartment, nextStatus: ApartmentStatus): void {
    const label = nextStatus === 'suspended' ? 'Suspend' : nextStatus === 'archived' ? 'Archive' : 'Reactivate';
    this.pendingConfirm.set({
      title: `${label} ${apartment.name}?`,
      message: nextStatus === 'active'
        ? `Reactivating ${apartment.name} will restore write access for its administrator.`
        : `Changing ${apartment.name} to ${nextStatus} will block normal administrator edits. Public viewing remains available.`,
      confirmLabel: label,
      destructive: nextStatus !== 'active',
      action: async () => {
        this.saving.set(true);
        try {
          await this.data.updateApartmentStatus(apartment, nextStatus);
          this.notice.set(`${apartment.name} is now ${nextStatus}.`);
          await this.loadDashboard();
        } catch (err) {
          this.showError('Could not update apartment status.', err);
        } finally {
          this.saving.set(false);
        }
      },
    });
    queueMicrotask(() => this.confirmDialog()?.open());
  }

  protected openTransferDialog(apartment: Apartment): void {
    this.transferTarget.set(apartment);
    this.transferUid = '';
    this.transferEmail = '';
    this.transferName = '';
  }

  protected closeTransferDialog(): void {
    this.transferTarget.set(null);
  }

  protected async submitDirectTransfer(): Promise<void> {
    const apartment = this.transferTarget();
    if (!apartment) {
      return;
    }
    if (!this.transferUid.trim() || !this.transferEmail.trim()) {
      this.error.set('Enter the new administrator Firebase UID and email.');
      return;
    }
    this.pendingConfirm.set({
      title: `Transfer ownership of ${apartment.name}?`,
      message: 'Approving this transfer will immediately move apartment ownership to the specified user and remove the previous administrator’s access.',
      confirmLabel: 'Transfer ownership',
      destructive: true,
      action: async () => {
        this.saving.set(true);
        try {
          await this.data.transferOwnershipDirect(apartment, {
            uid: this.transferUid,
            email: this.transferEmail,
            name: this.transferName || this.transferEmail,
          });
          this.transferTarget.set(null);
          this.notice.set(`Ownership transferred for ${apartment.name}.`);
          await this.loadDashboard();
        } catch (err) {
          this.showError('Could not transfer ownership.', err);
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

  private async loadDashboard(): Promise<void> {
    this.loading.set(true);
    this.error.set('');
    try {
      const apartments = await this.data.listApartments();
      const rows = await Promise.all(apartments.map(async (apartment): Promise<ApartmentRow> => {
        const [fundYears, logs] = await Promise.all([
          this.data.listFundYears(apartment.id).catch(() => []),
          this.data.listAuditLogs(apartment.id).catch(() => []),
        ]);
        const latestFund = fundYears[0] ?? null;
        return {
          apartment,
          latestFundYear: latestFund?.year ?? null,
          latestFundTotalPaise: latestFund?.totalAmountPaise ?? 0,
          latestActivity: logs[0]?.timestamp ?? apartment.updatedAt ?? apartment.createdAt ?? null,
        };
      }));
      this.rows.set(rows);
    } catch (err) {
      this.showError('Could not load Super Admin dashboard.', err);
    } finally {
      this.loading.set(false);
    }
  }

  private showError(message: string, err: unknown): void {
    console.error(message, err);
    this.error.set(`${message} ${err instanceof Error ? err.message : 'Please try again.'}`);
  }
}
