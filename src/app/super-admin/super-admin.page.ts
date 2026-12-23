import { Component, computed, ElementRef, inject, OnInit, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Timestamp } from 'firebase/firestore';
import { Apartment, ApartmentStatus, AuditLog, OwnershipInvitation, OwnershipRequest } from '../models/models';
import { DataService, isValidEmailFormat, normalizeEmail } from '../services/data.service';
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
  pendingRequests: OwnershipRequest[];
  pendingInvitations: OwnershipInvitation[];
  auditLogs: AuditLog[];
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
  protected readonly detailsRow = signal<ApartmentRow | null>(null);
  protected inviteEmail = '';
  protected inviteConfirmed = false;

  protected readonly totalApartments = computed(() => this.rows().length);
  protected readonly activeApartments = computed(() =>
    this.rows().filter((r) => r.apartment.status === 'active').length,
  );
  protected readonly archivedApartments = computed(() =>
    this.rows().filter((r) => r.apartment.status === 'archived').length,
  );
  protected readonly suspendedApartments = computed(() =>
    this.rows().filter((r) => r.apartment.status === 'suspended').length,
  );
  protected readonly totalPendingRequests = computed(() =>
    this.rows().reduce((sum, r) => sum + r.pendingRequests.length, 0),
  );
  protected readonly totalPendingInvitations = computed(() =>
    this.rows().reduce((sum, r) => sum + r.pendingInvitations.length, 0),
  );
  protected readonly transferEmailError = signal('');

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
  private readonly auditDialogRef = viewChild<ElementRef<HTMLDialogElement>>('auditDialog');
  private readonly transferDialogRef = viewChild<ElementRef<HTMLDialogElement>>('transferDialog');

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
    this.inviteEmail = '';
    this.inviteConfirmed = false;
    this.transferEmailError.set('');
    queueMicrotask(() => {
      const dialog = this.transferDialogRef()?.nativeElement;
      if (dialog && !dialog.open) {
        dialog.showModal();
      }
    });
  }

  protected closeTransferDialog(): void {
    this.transferDialogRef()?.nativeElement.close();
    this.transferTarget.set(null);
    this.transferEmailError.set('');
  }

  protected openDetails(row: ApartmentRow): void {
    this.detailsRow.set(row);
    queueMicrotask(() => {
      const dialog = this.auditDialogRef()?.nativeElement;
      if (dialog && !dialog.open) {
        dialog.showModal();
      }
    });
  }

  protected closeDetails(): void {
    this.auditDialogRef()?.nativeElement.close();
    this.detailsRow.set(null);
  }

  protected hasActiveFilters(): boolean {
    return Boolean(this.searchTerm().trim()) || this.statusFilter() !== 'all';
  }

  protected clearFilters(): void {
    this.searchTerm.set('');
    this.statusFilter.set('all');
  }

  protected closeActionMenu(event: Event): void {
    const el = (event.target as HTMLElement | null)?.closest('details');
    if (el) {
      el.removeAttribute('open');
    }
  }

  protected requestAssignToSelf(apartment: Apartment): void {
    if (!this.permissions.isSuperAdmin()) {
      return;
    }
    this.closeTransferDialog();
    this.pendingConfirm.set({
      title: `Assign ${apartment.name} to yourself?`,
      message: 'This immediately replaces the current administrator with your Super Admin account.',
      confirmLabel: 'Assign to me',
      destructive: true,
      action: async () => {
        this.saving.set(true);
        try {
          await this.data.assignApartmentToSuperAdmin(apartment);
          this.notice.set(`Assigned ownership of ${apartment.name} to your account.`);
          await this.loadDashboard();
        } catch (err) {
          this.showError('Could not assign ownership to yourself.', err);
        } finally {
          this.saving.set(false);
        }
      },
    });
    queueMicrotask(() => this.confirmDialog()?.open());
  }

  protected async submitInviteTransfer(): Promise<void> {
    const apartment = this.transferTarget();
    if (!apartment) {
      return;
    }
    const email = normalizeEmail(this.inviteEmail);
    if (!isValidEmailFormat(email)) {
      this.transferEmailError.set('Enter a valid Gmail/email address.');
      return;
    }
    if (!this.inviteConfirmed) {
      this.transferEmailError.set('Please confirm the ownership transfer warning before creating the invitation.');
      return;
    }
    this.transferEmailError.set('');
    this.saving.set(true);
    this.error.set('');
    try {
      await this.data.createOwnershipInvitation(apartment, email);
      this.closeTransferDialog();
      this.notice.set(`Direct ownership invitation created for ${email}. Ownership transfers only after recipient acceptance.`);
      await this.loadDashboard();
    } catch (err) {
      this.showError('Could not create ownership invitation.', err);
    } finally {
      this.saving.set(false);
    }
  }

  protected requestDeleteApartment(apartment: Apartment): void {
    this.pendingConfirm.set({
      title: `Permanently delete ${apartment.name}?`,
      message: 'This recursively deletes the apartment and ALL nested bills, fund years, charges, requests, invitations, and audit logs. This cannot be undone.',
      confirmLabel: 'Permanently delete',
      destructive: true,
      action: async () => {
        this.saving.set(true);
        try {
          await this.data.deleteApartment(apartment.id);
          if (this.detailsRow()?.apartment.id === apartment.id) {
            this.detailsRow.set(null);
          }
          this.notice.set(`Permanently deleted ${apartment.name}.`);
          await this.loadDashboard();
        } catch (err) {
          this.showError('Could not delete apartment.', err);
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
        const [fundYears, logs, requests, invitations] = await Promise.all([
          this.data.listFundYears(apartment.id).catch(() => []),
          this.data.listAuditLogs(apartment.id).catch(() => []),
          this.data.listOwnershipRequests(apartment.id).catch(() => []),
          this.data.listOwnershipInvitations(apartment.id).catch(() => []),
        ]);
        const latestFund = fundYears[0] ?? null;
        return {
          apartment,
          latestFundYear: latestFund?.year ?? null,
          latestFundTotalPaise: latestFund?.totalAmountPaise ?? 0,
          latestActivity: logs[0]?.timestamp ?? apartment.updatedAt ?? apartment.createdAt ?? null,
          pendingRequests: requests.filter((r) => r.status === 'pending'),
          pendingInvitations: invitations.filter((i) => i.status === 'pending'),
          auditLogs: logs.slice(0, 20),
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
