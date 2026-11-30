import { Component, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  AllocationMethod,
  Apartment,
  ChargeCategory,
  ExpenseGroup,
  DEFAULT_EXPENSE_GROUPS,
  House,
  isExpenseGroup,
} from '../models/models';
import { DataService } from '../services/data.service';
import { currentMonthId, isValidMonthId } from '../services/month-utils';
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

@Component({
  selector: 'app-apartment-admin-page',
  imports: [FormsModule, RouterLink, ToastComponent],
  templateUrl: './apartment-admin.page.html',
  styleUrl: './apartment-admin.page.scss',
})
export class ApartmentAdminPage implements OnInit {
  protected readonly defaultGroups = DEFAULT_EXPENSE_GROUPS;
  protected readonly apartment = signal<Apartment | null>(null);
  protected readonly groups = signal<ExpenseGroup[]>([]);
  protected readonly categories = signal<ChargeCategory[]>([]);
  protected readonly loading = signal(false);
  protected readonly saving = signal(false);
  protected readonly error = signal('');
  protected readonly notice = signal('');

  protected name = '';
  protected location = '';
  protected startMonth = '';
  protected maxStartMonth = '';
  protected houses: House[] = [];
  protected floorCount = 5;
  protected housesPerFloor = 2;
  protected includeGroundFloor = false;
  protected generateAcrossFloors = true;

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
      await this.data.createApartment({
        name: this.name,
        location: this.location,
        startMonth: this.startMonth,
        houses,
      });
      await this.router.navigate(['/admin']);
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
      await this.data.updateApartment(apartment.id, {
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
      this.notice.set(`Apartment details saved for ${this.name.trim()}.`);
    } catch (error) {
      this.showError('Could not save apartment details.', error);
    } finally {
      this.saving.set(false);
    }
  }

  protected addHouse(): void {
    this.houses = [...this.houses, { id: crypto.randomUUID(), number: '' }];
  }

  protected removeHouse(houseId: string): void {
    this.houses = this.houses.filter((house) => house.id !== houseId);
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
      await this.data.updateCategories(apartment.id, savedGroups, savedCategories);
      this.groups.set(savedGroups);
      this.categories.set(savedCategories);
      this.apartment.set({ ...apartment, groups: savedGroups, categories: savedCategories });
      this.notice.set(`Billing setup saved for ${apartment.name}.`);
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
  }

  protected updateGroupAllocation(groupId: string, allocation: AllocationMethod): void {
    this.groups.update((groups) => groups.map(
      (group) => group.id === groupId ? { ...group, allocation } : group,
    ));
  }

  protected addGroup(): void {
    this.groups.update((groups) => [
      ...groups,
      { id: crypto.randomUUID(), label: '', allocation: 'equal' },
    ]);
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
  }

  protected updateCategoryGroup(categoryId: string, groupId: string): void {
    this.updateCategory(categoryId, (category) => ({ ...category, group: groupId }));
  }

  protected removeCategory(categoryId: string): void {
    this.categories.update((categories) => categories.filter((category) => category.id !== categoryId));
  }

  protected updateFixedAmount(categoryId: string, amount: string): void {
    const value = Number(amount);
    if (Number.isFinite(value) && value >= 0) {
      this.updateCategory(categoryId, (category) => ({
        ...category,
        fixedAmountCents: Math.round(value * 100),
      }));
    }
  }

  protected updateUsageUnit(categoryId: string, unit: string): void {
    this.updateCategory(categoryId, (category) => ({ ...category, usageUnit: unit }));
  }

  protected async rotateToken(): Promise<void> {
    const apartment = this.apartment();
    if (!apartment) {
      return;
    }

    this.error.set('');
    this.notice.set('');
    this.saving.set(true);
    try {
      await this.data.rotateEditorToken(apartment.id);
      this.notice.set('Access code rotated. Return to the portfolio to view or copy the new code.');
    } catch (error) {
      this.showError('Could not rotate the access code.', error);
    } finally {
      this.saving.set(false);
    }
  }

  protected moneyInput(cents: number): string {
    return (cents / 100).toFixed(2);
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
  }

  private async loadApartment(apartmentId: string): Promise<void> {
    this.loading.set(true);
    try {
      const [apartment, months] = await Promise.all([
        this.data.getApartment(apartmentId),
        this.data.listMonths(apartmentId),
      ]);
      if (!apartment) {
        this.error.set('This apartment could not be found.');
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
