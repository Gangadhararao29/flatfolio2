import { Injectable, signal } from '@angular/core';

export interface RecentlyViewedApartment {
  id: string;
  name: string;
}

@Injectable({ providedIn: 'root' })
export class RecentApartmentsService {
  private readonly storageKey = 'flatfolio:recent-apartments';
  private readonly itemsSignal = signal<RecentlyViewedApartment[]>([]);
  readonly items = this.itemsSignal.asReadonly();
  readonly storageError = signal('');

  constructor() {
    this.itemsSignal.set(this.readFromStorage());
  }

  recordVisit(apartment: RecentlyViewedApartment): void {
    const updatedItems = [
      apartment,
      ...this.itemsSignal().filter((item) => item.id !== apartment.id),
    ];

    try {
      localStorage.setItem(this.storageKey, JSON.stringify(updatedItems));
    } catch (error) {
      console.error('Could not save recently viewed apartments.', error);
      this.storageError.set('Could not save this apartment to your recent list on this device.');
      throw new Error('Could not save this apartment to your recent list.');
    }

    this.itemsSignal.set(updatedItems);
    this.storageError.set('');
  }

  removeVisit(apartmentId: string): void {
    const updatedItems = this.itemsSignal().filter((item) => item.id !== apartmentId);
    try {
      localStorage.setItem(this.storageKey, JSON.stringify(updatedItems));
      this.itemsSignal.set(updatedItems);
      this.storageError.set('');
    } catch (error) {
      console.error('Could not remove the apartment from recent visits.', error);
      this.storageError.set('Could not update the recent apartments list on this device.');
    }
  }

  private readFromStorage(): RecentlyViewedApartment[] {
    try {
      const savedItems = localStorage.getItem(this.storageKey);
      if (!savedItems) {
        return [];
      }

      const parsedItems: unknown = JSON.parse(savedItems);
      if (!Array.isArray(parsedItems)) {
        throw new Error('Recently viewed apartments must be stored as an array.');
      }

      const seenIds = new Set<string>();
      return parsedItems.flatMap((item): RecentlyViewedApartment[] => {
        if (typeof item !== 'object' || item === null) {
          return [];
        }

        const record = item as Record<string, unknown>;
        const id = typeof record['id'] === 'string' ? record['id'].trim() : '';
        const name = typeof record['name'] === 'string' ? record['name'].trim() : '';
        if (!id || !name || seenIds.has(id)) {
          return [];
        }

        seenIds.add(id);
        return [{ id, name }];
      });
    } catch (error) {
      console.error('Could not read recently viewed apartments.', error);
      this.storageError.set('Recently viewed apartments could not be loaded from this device.');
      return [];
    }
  }
}
