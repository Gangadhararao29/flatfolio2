import { RecentApartmentsService } from './recent-apartments.service';
import { afterEach, beforeEach, vi } from 'vitest';

describe('recent apartments', () => {
  beforeEach(() => {
    const storedItems = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storedItems.get(key) ?? null,
      setItem: (key: string, value: string) => storedItems.set(key, value),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('moves a revisited apartment to the top without duplicating it', () => {
    const recentApartments = new RecentApartmentsService();

    recentApartments.recordVisit({ id: 'one', name: 'Apartment One' });
    recentApartments.recordVisit({ id: 'two', name: 'Apartment Two' });
    recentApartments.recordVisit({ id: 'one', name: 'Apartment One Updated' });

    expect(recentApartments.items()).toEqual([
      { id: 'one', name: 'Apartment One Updated' },
      { id: 'two', name: 'Apartment Two' },
    ]);
  });

  it('restores the visit order from local storage', () => {
    const recentApartments = new RecentApartmentsService();
    recentApartments.recordVisit({ id: 'one', name: 'Apartment One' });
    recentApartments.recordVisit({ id: 'two', name: 'Apartment Two' });

    expect(new RecentApartmentsService().items()).toEqual([
      { id: 'two', name: 'Apartment Two' },
      { id: 'one', name: 'Apartment One' },
    ]);
  });

  it('removes a deleted apartment from recent visits', () => {
    const recentApartments = new RecentApartmentsService();
    recentApartments.recordVisit({ id: 'deleted', name: 'Deleted apartment' });
    recentApartments.recordVisit({ id: 'kept', name: 'Kept apartment' });

    recentApartments.removeVisit('deleted');

    expect(recentApartments.items()).toEqual([
      { id: 'kept', name: 'Kept apartment' },
    ]);
  });

  it('persists optional location and flat count metadata when provided', () => {
    const recentApartments = new RecentApartmentsService();
    recentApartments.recordVisit({
      id: 'maple',
      name: 'Maple Residency',
      location: 'Indiranagar',
      flatCount: 12,
    });

    expect(new RecentApartmentsService().items()).toEqual([
      { id: 'maple', name: 'Maple Residency', location: 'Indiranagar', flatCount: 12 },
    ]);
  });
});
