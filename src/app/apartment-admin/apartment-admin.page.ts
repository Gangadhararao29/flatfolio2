import { Component, computed, ElementRef, inject, OnInit, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Timestamp } from 'firebase/firestore';
import {
  AllocationMethod,
  Apartment,
  AuditLog,
  ChargeCategory,
  ExpenseGroup,
  DEFAULT_EXPENSE_GROUPS,
  House,
  isExpenseGroup,
  isQuantityRateCategory,
  OwnershipInvitation,
  OwnershipRequest,
} from '../models/models';
import { DataService, isValidEmailFormat, normalizeEmail } from '../services/data.service';
import { currentMonthId, isValidMonthId } from '../services/month-utils';
import { PermissionService } from '../services/permission.service';
import { ConfirmDialogComponent } from '../shared/confirm-dialog/confirm-dialog.component';
import { SiteHeaderComponent } from '../shared/site-header/site-header.component';
import { ToastComponent } from '../toast/toast.component';

export type HouseNumberOrder = 'floor' | 'position';

export function generateHouseNumbersForFloors(
  floorCount: number,
  housesPerFloor: number,
  includeGroundFloor: boolean,
  order: HouseNumberOrder = 'floor',
): string[] {
  if (
    !Number.isInteger(floorCount)
    || floorCount < 0
    || !Number.isInteger(housesPerFloor)
    || housesPerFloor < 1
  ) {
    throw new Error('Enter a whole number of floors and at least one house per floor.');
  }
  if (floorCount === 0 && !includeGroundFloor) {
    throw new Error('Include the ground floor or add at least one upper floor.');
  }

  const totalHouses = (floorCount + (includeGroundFloor ? 1 : 0)) * housesPerFloor;
  if (totalHouses > 500) {
    throw new Error('House generation is limited to 500 houses at a time.');
  }

  const numbers: string[] = [];
  if (includeGroundFloor) {
    for (let house = 1; house <= housesPerFloor; house += 1) {
      numbers.push(`G${String(house).padStart(2, '0')}`);
    }
  }
  if (order === 'position') {
    for (let house = 1; house <= housesPerFloor; house += 1) {
      for (let floor = 1; floor <= floorCount; floor += 1) {
        numbers.push(`${floor}${String(house).padStart(2, '0')}`);
      }
    }
  } else {
    for (let floor = 1; floor <= floorCount; floor += 1) {
      for (let house = 1; house <= housesPerFloor; house += 1) {
        numbers.push(`${floor}${String(house).padStart(2, '0')}`);
      }
    }
  }
  return numbers;
}

interface PendingConfirm {
  title: string;
  message: string;
  confirmLabel: string;
  destructive: boolean;
  action: () => void | Promise<void>;
}

@Component({
  selector: 'app-apartment-admin-page',
  imports: [FormsModule, RouterLink, SiteHeaderComponent, ConfirmDialogComponent, ToastComponent],
  templateUrl: './apartment-admin.page.html',
  styleUrl: './apartment-admin.page.scss',
})
export class ApartmentAdminPage implements OnInit {
  protected readonly permissions = inject(PermissionService);
  protected readonly defaultGroups = DEFAULT_EXPENSE_GROUPS;
  protected readonly isQuantityRateCategory = isQuantityRateCategory;
  protected readonly apartment = signal<Apartment | null>(null);
  protected readonly groups = signal<ExpenseGroup[]>([]);
  protected readonly categories = signal<ChargeCategory[]>([]);
  protected readonly ownershipRequests = signal<OwnershipRequest[]>([]);
  protected readonly ownershipInvitations = signal<OwnershipInvitation[]>([]);
  protected readonly showDirectInviteForm = signal(false);
  protected inviteEmail = '';
  protected inviteConfirmed = false;
  protected readonly inviteEmailError = signal('');
  protected readonly auditLogs = signal<AuditLog[]>([]);
  protected readonly expandedGroups = signal<Set<string>>(new Set());
  protected readonly unauthorized = signal(false);
  protected readonly loading = signal(false);
  protected readonly saving = signal(false);
  protected readonly error = signal('');
  protected readonly notice = signal('');
  protected readonly detailsDirty = signal(false);
  protected readonly billingDirty = signal(false);
  protected readonly pendingConfirm = signal<PendingConfirm | null>(null);

  protected readonly isSuperAdminMode = computed(() => {
    const apt = this.apartment();
    return Boolean(apt && this.permissions.isSuperAdmin() && !this.permissions.isApartmentAdmin(apt));
  });

  protected readonly pendingOwnershipRequests = computed(() =>
    this.ownershipRequests().filter((req) => req.status === 'pending'),
  );
  protected readonly pendingOwnershipInvitations = computed(() =>
    this.ownershipInvitations().filter((inv) => inv.status === 'pending'),
  );

  protected name = '';
  protected location = '';
  protected startMonth = '';
  protected maxStartMonth = '';
  protected houses: House[] = [];
  protected floorCount = 5;
  protected housesPerFloor = 2;
  protected includeGroundFloor = false;
  protected generateAcrossFloors = true;

  private readonly confirmDialog = viewChild(ConfirmDialogComponent);
  private readonly auditDialogRef = viewChild<ElementRef<HTMLDialogElement>>('auditDialog');

  constructor(
    private readonly route: ActivatedRoute,
    private readonly router: Router,
    private readonly data: DataService,
  ) {
    this.maxStartMonth = currentMonthId();
    this.startMonth = this.maxStartMonth;
  }

  protected get isCreateMode(): boolean {
    return this.route.snapshot.data['mode'] === 'create';
  }

  protected clearError(): void {
    this.error.set('');
  }

  protected clearNotice(): void {
    this.notice.set('');
  }

  ngOnInit(): void {
    if (!this.isCreateMode) {
      const apartmentId = this.route.snapshot.paramMap.get('apartmentId');
      if (apartmentId) {
        void this.loadApartment(apartmentId);
      } else {
        this.error.set('No apartment was selected.');
      }
    }
  }

  protected markDetailsDirty(): void {
    this.detailsDirty.set(true);
  }

  protected navigateBackToPortfolio(event: Event): void {
    if (!this.detailsDirty() && !this.billingDirty()) {
      return;
    }
    event.preventDefault();
    this.openConfirm({
      title: 'Discard unsaved changes?',
      message: 'You have unsaved changes on this page. Leaving now will discard them.',
      confirmLabel: 'Discard changes',
      destructive: true,
      action: () => {
        this.detailsDirty.set(false);
        this.billingDirty.set(false);
        void this.router.navigate(['/admin']);
      },
    });
  }

  protected async submitDetailsForm(): Promise<void> {
    if (this.isCreateMode) {
      await this.createApartment();
    } else {
      await this.saveApartment();
    }
  }

  protected async createApartment(): Promise<void> {
    this.error.set('');
    this.notice.set('');
    const houses = this.houses.map((house) => house.number.trim());

    if (
      !this.name.trim()
      || !this.location.trim()
      || !houses.length
      || houses.some((number) => !number)
      || !this.isStartMonthValid()
    ) {
      this.error.set('Enter the apartment name, location, a valid start month, and at least one flat number.');
      return;
    }
    if (new Set(houses.map((number) => number.toLowerCase())).size !== houses.length) {
      this.error.set('Flat numbers must be unique.');
      return;
    }

    this.saving.set(true);
    try {
      const created = await this.data.createApartment({
        name: this.name,
        location: this.location,
        startMonth: this.startMonth,
        houses,
      });
      this.detailsDirty.set(false);
      await this.router.navigate(['/admin/apartments', created.apartmentId]);
    } catch (error) {
      this.showError('Could not create the apartment.', error);
    } finally {
      this.saving.set(false);
    }
  }

  protected async saveApartment(): Promise<void> {
    const apartment = this.apartment();
    if (!apartment) {
      return;
    }

    const houses = this.houses.map((house) => ({
      ...house,
      number: house.number.trim(),
    }));
    if (
      !this.name.trim()
      || !this.location.trim()
      || !houses.length
      || houses.some((house) => !house.number)
      || !this.isStartMonthValid()
    ) {
      this.error.set('Enter the apartment name, location, a valid start month, and at least one flat number.');
      return;
    }
    if (new Set(houses.map((house) => house.number.toLowerCase())).size !== houses.length) {
      this.error.set('Flat numbers must be unique.');
      return;
    }

    this.saving.set(true);
    this.error.set('');
    this.notice.set('');
    try {
      await this.data.updateApartment(apartment, {
        name: this.name.trim(),
        location: this.location.trim(),
        startMonth: this.startMonth,
        houses,
      });
      this.houses = houses;
      this.apartment.set({
        ...apartment,
        name: this.name.trim(),
        location: this.location.trim(),
        startMonth: this.startMonth,
        houses,
      });
      this.detailsDirty.set(false);
      this.notice.set(`Apartment details saved for ${this.name.trim()}.`);
      await this.refreshAuditLogs(apartment.id);
    } catch (error) {
      this.showError('Could not save apartment details.', error);
    } finally {
      this.saving.set(false);
    }
  }

  protected addHouse(): void {
    this.houses = [...this.houses, { id: crypto.randomUUID(), number: '' }];
    this.detailsDirty.set(true);
  }

  protected removeHouse(houseId: string): void {
    this.houses = this.houses.filter((house) => house.id !== houseId);
    this.detailsDirty.set(true);
  }

  protected moveHouse(index: number, delta: -1 | 1): void {
    const target = index + delta;
    if (target < 0 || target >= this.houses.length) {
      return;
    }
    const copy = this.houses.slice();
    [copy[index], copy[target]] = [copy[target], copy[index]];
    this.houses = copy;
    this.detailsDirty.set(true);
  }

  protected requestGenerateHouses(): void {
    if (!this.isCreateMode && this.houses.length > 0) {
      this.openConfirm({
        title: 'Replace existing flat list?',
        message: 'Generating flat numbers replaces the current list. Flats whose numbers change will get new IDs and may no longer match older bill rows.',
        confirmLabel: 'Replace flats',
        destructive: true,
        action: () => this.generateHouses(),
      });
      return;
    }
    this.generateHouses();
  }

  protected generateHouses(): void {
    this.error.set('');
    try {
      const generatedNumbers = generateHouseNumbersForFloors(
        this.floorCount,
        this.housesPerFloor,
        this.includeGroundFloor,
        this.generateAcrossFloors ? 'floor' : 'position',
      );
      const existingByNumber = new Map(
        this.houses.map((house) => [house.number.trim().toLowerCase(), house]),
      );
      this.houses = generatedNumbers.map((number) => ({
        id: existingByNumber.get(number.toLowerCase())?.id ?? crypto.randomUUID(),
        number,
      }));
      this.detailsDirty.set(true);
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : 'Could not generate house numbers.');
    }
  }

  protected async saveCategories(): Promise<void> {
    const apartment = this.apartment();
    const groups = this.groups();
    const categories = this.categories();
    if (!apartment) {
      return;
    }
    if (groups.some((group) => !isExpenseGroup(group) || !group.label.trim())) {
      this.error.set('Each expense group needs a name and allocation method.');
      return;
    }
    if (new Set(groups.map((group) => group.label.trim().toLocaleLowerCase())).size !== groups.length) {
      this.error.set('Expense group names must be unique.');
      return;
    }
    if (categories.some((category) => !category.label.trim())) {
      this.error.set('Each expense label needs a name.');
      return;
    }
    if (categories.some((category) => !groups.some((group) => group.id === category.group))) {
      this.error.set('Choose a group for every expense label.');
      return;
    }
    if (categories.some((category) => (
      groups.find((group) => group.id === category.group)?.allocation === 'fixed'
      && category.fixedAmountCents < 0
    ))) {
      this.error.set('Fixed category amounts cannot be negative.');
      return;
    }

    this.saving.set(true);
    this.error.set('');
    this.notice.set('');
    try {
      const savedGroups = groups.map((group) => ({ ...group, label: group.label.trim() }));
      const savedCategories = categories.map((category) => ({
        ...category,
        label: category.label.trim(),
      }));
      await this.data.updateCategories(apartment, savedGroups, savedCategories);
      this.groups.set(savedGroups);
      this.categories.set(savedCategories);
      this.apartment.set({ ...apartment, groups: savedGroups, categories: savedCategories });
      this.billingDirty.set(false);
      this.notice.set(`Billing setup saved for ${apartment.name}.`);
      await this.refreshAuditLogs(apartment.id);
    } catch (error) {
      this.showError('Could not save billing setup.', error);
    } finally {
      this.saving.set(false);
    }
  }

  protected updateCategoryLabel(categoryId: string, label: string): void {
    this.updateCategory(categoryId, (category) => ({ ...category, label }));
  }

  protected categoriesForGroup(groupId: string): ChargeCategory[] {
    return this.categories().filter((category) => category.group === groupId);
  }

  protected updateGroupLabel(groupId: string, label: string): void {
    this.groups.update((groups) => groups.map(
      (group) => group.id === groupId ? { ...group, label } : group,
    ));
    this.billingDirty.set(true);
  }

  protected updateGroupAllocation(groupId: string, allocation: AllocationMethod): void {
    this.groups.update((groups) => groups.map(
      (group) => group.id === groupId ? { ...group, allocation } : group,
    ));
    this.billingDirty.set(true);
  }

  protected openAuditModal(): void {
    const dialog = this.auditDialogRef()?.nativeElement;
    if (dialog && !dialog.open) {
      dialog.showModal();
    }
  }

  protected closeAuditModal(): void {
    this.auditDialogRef()?.nativeElement.close();
  }

  protected toggleGroupCollapsed(groupId: string): void {
    this.expandedGroups.update((current) => {
      const next = new Set(current);
      if (next.has(groupId)) {
        next.delete(groupId);
      } else {
        next.add(groupId);
      }
      return next;
    });
  }

  protected isGroupExpanded(groupId: string): boolean {
    return this.expandedGroups().has(groupId);
  }

  protected addGroup(): void {
    const newId = crypto.randomUUID();
    this.groups.update((groups) => [
      ...groups,
      { id: newId, label: '', allocation: 'equal' },
    ]);
    this.expandedGroups.update((current) => new Set(current).add(newId));
    this.billingDirty.set(true);
  }

  protected requestRemoveGroup(group: ExpenseGroup): void {
    if (this.isDefaultGroup(group.id)) {
      return;
    }
    const groupCategories = this.categoriesForGroup(group.id);
    if (groupCategories.length === 0) {
      this.removeGroup(group.id);
      return;
    }
    const fallbackGroup = this.groups().find((candidate) => candidate.id === 'others')
      ?? this.groups().find((candidate) => candidate.id !== group.id);
    this.openConfirm({
      title: `Remove ${group.label || 'custom group'}?`,
      message: `${groupCategories.length} expense(s) in this group will be moved to ${fallbackGroup?.label ?? 'Others'}.`,
      confirmLabel: 'Remove group',
      destructive: true,
      action: () => this.removeGroup(group.id, fallbackGroup?.id),
    });
  }

  protected isDefaultGroup(groupId: string): boolean {
    return this.defaultGroups.some((group) => group.id === groupId);
  }

  protected addCategory(groupId: string): void {
    this.categories.update((categories) => [
      ...categories,
      {
        id: crypto.randomUUID(),
        label: '',
        group: groupId,
        fixedAmountCents: 0,
        usageUnit: '',
      },
    ]);
    this.expandedGroups.update((current) => new Set(current).add(groupId));
    this.billingDirty.set(true);
  }

  protected updateCategoryGroup(categoryId: string, groupId: string): void {
    this.updateCategory(categoryId, (category) => ({ ...category, group: groupId }));
  }

  protected removeCategory(categoryId: string): void {
    this.categories.update((categories) => categories.filter((category) => category.id !== categoryId));
    this.billingDirty.set(true);
  }

  protected updateFixedAmount(categoryId: string, amount: string | number | null): void {
    const raw = amount == null ? '' : String(amount).trim();
    const value = raw === '' ? 0 : Number(raw);
    if (Number.isFinite(value)) {
      this.updateCategory(categoryId, (category) => ({
        ...category,
        fixedAmountCents: Math.round(value * 100),
      }));
    }
  }

  protected updateUsageUnit(categoryId: string, unit: string): void {
    this.updateCategory(categoryId, (category) => ({ ...category, usageUnit: unit }));
  }

  protected updateUseQuantityRate(categoryId: string, useQuantityRate: boolean): void {
    this.updateCategory(categoryId, (category) => ({ ...category, useQuantityRate }));
  }

  protected requestApproveOwnership(request: OwnershipRequest): void {
    const apartment = this.apartment();
    if (!apartment) {
      return;
    }
    this.openConfirm({
      title: `Approve ownership transfer to ${request.requesterName}?`,
      message: 'Approving this request will transfer apartment ownership to the selected user. Your administrator access will be removed immediately.',
      confirmLabel: 'Approve transfer',
      destructive: true,
      action: () => this.reviewOwnership(request, 'approved'),
    });
  }

  protected requestRejectOwnership(request: OwnershipRequest): void {
    const apartment = this.apartment();
    if (!apartment) {
      return;
    }
    this.openConfirm({
      title: `Reject request from ${request.requesterName}?`,
      message: 'This user will not receive administrator access to this apartment.',
      confirmLabel: 'Reject request',
      destructive: true,
      action: () => this.reviewOwnership(request, 'rejected'),
    });
  }

  protected formatTimestamp(value: Timestamp | Date | null | undefined): string {
    if (!value) {
      return '—';
    }
    const date = value instanceof Timestamp ? value.toDate() : value;
    return new Intl.DateTimeFormat('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
  }

  protected isInvitationExpired(inv: OwnershipInvitation): boolean {
    if (!inv.expiresAt) return false;
    const expMs = inv.expiresAt instanceof Timestamp ? inv.expiresAt.toMillis() : inv.expiresAt.getTime();
    return expMs <= Date.now();
  }

  protected openDirectInviteForm(): void {
    this.showDirectInviteForm.set(true);
    this.inviteEmail = '';
    this.inviteConfirmed = false;
    this.inviteEmailError.set('');
  }

  protected closeDirectInviteForm(): void {
    this.showDirectInviteForm.set(false);
    this.inviteEmail = '';
    this.inviteConfirmed = false;
    this.inviteEmailError.set('');
  }

  protected async submitDirectEmailInvite(): Promise<void> {
    const apartment = this.apartment();
    if (!apartment) {
      return;
    }
    const normalized = normalizeEmail(this.inviteEmail);
    if (!isValidEmailFormat(normalized)) {
      this.inviteEmailError.set('Enter a valid Gmail/email address.');
      return;
    }
    if (!this.inviteConfirmed) {
      this.inviteEmailError.set('Please confirm that you have verified the email address and understand the warning.');
      return;
    }
    this.inviteEmailError.set('');
    this.error.set('');
    this.notice.set('');
    this.saving.set(true);
    try {
      await this.data.createOwnershipInvitation(apartment, normalized);
      this.closeDirectInviteForm();
      this.notice.set(
        `Invitation created for ${normalized}. Ownership will not transfer until they sign in with that exact Google account and accept.`,
      );
      await this.refreshOwnershipData(apartment.id);
    } catch (error) {
      this.showError('Could not create ownership invitation.', error);
    } finally {
      this.saving.set(false);
    }
  }

  protected copyInvitationLink(invitation: OwnershipInvitation): void {
    const apartment = this.apartment();
    if (!apartment) {
      return;
    }
    const url = `${window.location.origin}/${apartment.id}?invite=${invitation.id}`;
    this.copyText(url, 'Invitation link copied. Share it with the invited recipient.');
  }

  protected requestCancelInvitation(invitation: OwnershipInvitation): void {
    const apartment = this.apartment();
    if (!apartment) {
      return;
    }
    this.openConfirm({
      title: `Cancel invitation for ${invitation.invitedEmail}?`,
      message: 'The recipient will no longer be able to use this invitation to accept ownership.',
      confirmLabel: 'Cancel invitation',
      destructive: true,
      action: async () => {
        this.saving.set(true);
        try {
          await this.data.cancelOwnershipInvitation(apartment, invitation.id);
          this.notice.set(`Cancelled invitation for ${invitation.invitedEmail}.`);
          await this.refreshOwnershipData(apartment.id);
        } catch (error) {
          this.showError('Could not cancel invitation.', error);
        } finally {
          this.saving.set(false);
        }
      },
    });
  }

  protected async markInvitationExpired(invitation: OwnershipInvitation): Promise<void> {
    const apartment = this.apartment();
    if (!apartment) {
      return;
    }
    this.saving.set(true);
    try {
      await this.data.markOwnershipInvitationExpired(apartment, invitation.id);
      this.notice.set(`Marked invitation for ${invitation.invitedEmail} as expired.`);
      await this.refreshOwnershipData(apartment.id);
    } catch (error) {
      this.showError('Could not update invitation status.', error);
    } finally {
      this.saving.set(false);
    }
  }

  protected requestDeleteApartment(): void {
    const apartment = this.apartment();
    if (!apartment) {
      return;
    }
    this.openConfirm({
      title: `Delete ${apartment.name}?`,
      message: 'This permanently deletes the apartment and all saved monthly bills. This cannot be undone.',
      confirmLabel: 'Delete apartment',
      destructive: true,
      action: () => this.deleteApartment(),
    });
  }

  protected copyResidentLink(apartmentId: string): void {
    const url = `${window.location.origin}/${apartmentId}`;
    this.copyText(url, 'Resident link copied.');
  }

  protected moneyInput(cents: number): string {
    return (cents / 100).toFixed(2);
  }

  protected async onConfirmed(): Promise<void> {
    const current = this.pendingConfirm();
    this.pendingConfirm.set(null);
    if (current) {
      await current.action();
    }
  }

  protected onConfirmCancelled(): void {
    this.pendingConfirm.set(null);
  }

  private removeGroup(groupId: string, fallbackGroupId?: string): void {
    if (fallbackGroupId) {
      this.categories.update((categories) => categories.map(
        (category) => category.group === groupId ? { ...category, group: fallbackGroupId } : category,
      ));
    }
    this.groups.update((groups) => groups.filter((group) => group.id !== groupId));
    this.billingDirty.set(true);
  }

  private async reviewOwnership(request: OwnershipRequest, decision: 'approved' | 'rejected'): Promise<void> {
    const apartment = this.apartment();
    if (!apartment) {
      return;
    }
    this.error.set('');
    this.notice.set('');
    this.saving.set(true);
    try {
      await this.data.reviewOwnershipRequest(apartment, request.id, decision);
      if (decision === 'approved' && !this.permissions.isSuperAdmin()) {
        this.notice.set('Ownership transferred. Redirecting to apartment view.');
        await this.router.navigate(['/', apartment.id]);
        return;
      }
      this.notice.set(
        decision === 'approved'
          ? `Ownership transferred to ${request.requesterEmail || request.requesterName}.`
          : `Rejected ownership request from ${request.requesterEmail || request.requesterName}.`,
      );
      await this.loadApartment(apartment.id);
    } catch (error) {
      this.showError('Could not process ownership request.', error);
    } finally {
      this.saving.set(false);
    }
  }

  private async refreshOwnershipData(apartmentId: string): Promise<void> {
    const [requests, invitations, logs] = await Promise.all([
      this.data.listOwnershipRequests(apartmentId).catch(() => []),
      this.data.listOwnershipInvitations(apartmentId).catch(() => []),
      this.data.listAuditLogs(apartmentId).catch(() => []),
    ]);
    this.ownershipRequests.set(requests);
    this.ownershipInvitations.set(invitations);
    this.auditLogs.set(logs);
  }

  private async refreshAuditLogs(apartmentId: string): Promise<void> {
    try {
      this.auditLogs.set(await this.data.listAuditLogs(apartmentId));
    } catch {
      // Non-blocking refresh
    }
  }

  private async deleteApartment(): Promise<void> {
    const apartment = this.apartment();
    if (!apartment) {
      return;
    }

    this.error.set('');
    this.notice.set('');
    this.saving.set(true);
    try {
      await this.data.deleteApartment(apartment.id);
      this.detailsDirty.set(false);
      this.billingDirty.set(false);
      await this.router.navigate(['/admin']);
    } catch (error) {
      this.showError('Could not delete the apartment.', error);
    } finally {
      this.saving.set(false);
    }
  }

  private openConfirm(config: PendingConfirm): void {
    this.pendingConfirm.set(config);
    queueMicrotask(() => this.confirmDialog()?.open());
  }

  private copyText(text: string, successMessage: string): void {
    if (!navigator.clipboard) {
      this.error.set('Clipboard access is unavailable in this browser.');
      return;
    }
    void navigator.clipboard.writeText(text).then(
      () => this.notice.set(successMessage),
      (error: unknown) => this.showError('Could not copy to clipboard.', error),
    );
  }

  private isStartMonthValid(): boolean {
    return isValidMonthId(this.startMonth) && this.startMonth <= this.maxStartMonth;
  }

  private updateCategory(
    categoryId: string,
    update: (category: ChargeCategory) => ChargeCategory,
  ): void {
    this.categories.update((categories) => categories.map(
      (category) => category.id === categoryId ? update(category) : category,
    ));
    this.billingDirty.set(true);
  }

  private async loadApartment(apartmentId: string): Promise<void> {
    this.loading.set(true);
    this.unauthorized.set(false);
    try {
      await this.permissions.waitForAuth();
      const [apartment, months] = await Promise.all([
        this.data.getApartment(apartmentId),
        this.data.listMonths(apartmentId),
      ]);
      if (!apartment) {
        this.error.set('This apartment could not be found.');
        return;
      }
      if (!this.permissions.canManageApartment(apartment)) {
        this.unauthorized.set(true);
        this.error.set(
          apartment.status !== 'active'
            ? `This apartment is ${apartment.status} and cannot be edited right now.`
            : 'Only the apartment administrator or Super Admin can edit these settings.',
        );
        return;
      }
      const legacyStartMonth = months
        .map((bill) => bill.month)
        .filter(isValidMonthId)
        .sort()[0] ?? this.maxStartMonth;
      const startMonth = apartment.startMonth || legacyStartMonth;
      this.apartment.set({ ...apartment, startMonth });
      this.groups.set(apartment.groups.map((group) => ({ ...group })));
      this.categories.set(apartment.categories.map((category) => ({ ...category })));
      this.name = apartment.name;
      this.location = apartment.location;
      this.startMonth = startMonth;
      this.houses = apartment.houses.map((house) => ({ ...house }));
      this.detailsDirty.set(false);
      this.billingDirty.set(false);

      const [requests, invitations, logs] = await Promise.all([
        this.data.listOwnershipRequests(apartmentId).catch(() => []),
        this.data.listOwnershipInvitations(apartmentId).catch(() => []),
        this.data.listAuditLogs(apartmentId).catch(() => []),
      ]);
      this.ownershipRequests.set(requests);
      this.ownershipInvitations.set(invitations);
      this.auditLogs.set(logs);
    } catch (error) {
      this.showError('Could not load the apartment.', error);
    } finally {
      this.loading.set(false);
    }
  }

  private showError(message: string, error: unknown): void {
    console.error(message, error);
    this.error.set(`${message} ${error instanceof Error ? error.message : 'Please try again.'}`);
  }
}
