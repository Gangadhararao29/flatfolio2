import { DEFAULT_CATEGORIES } from '../models/models';
import { normalizeApartment } from './data.service';

describe('apartment data normalization', () => {
  it('fills defaults for legacy records without houses or categories', () => {
    const apartment = normalizeApartment('legacy-id', { name: 'Legacy apartment' });

    expect(apartment.id).toBe('legacy-id');
    expect(apartment.name).toBe('Legacy apartment');
    expect(apartment.startMonth).toBe('');
    expect(apartment.houses).toEqual([]);
    expect(apartment.categories).toEqual(DEFAULT_CATEGORIES);
    expect(apartment.adminUid).toBe('');
    expect(apartment.status).toBe('active');
  });

  it('keeps a valid configured start month', () => {
    const apartment = normalizeApartment('current-id', { startMonth: '2026-11' });

    expect(apartment.startMonth).toBe('2026-11');
  });

  it('preserves an explicitly empty category list', () => {
    const apartment = normalizeApartment('empty-id', { categories: [] });

    expect(apartment.categories).toEqual([]);
  });


  it('maps legacy categories to groups and applies each group default allocation', () => {
    const apartment = normalizeApartment('legacy-water', {
      categories: [
        { id: 'manjeera-water', label: 'Manjeera', allocation: 'usage' },
        { id: 'tankers', label: 'Tankers', allocation: 'equal' },
        { id: 'other', label: 'Other charges', allocation: 'manual' },
        { id: 'electricity', label: 'Electricity', allocation: 'equal', groupLabel: 'Utilities' },
      ],
    });

    expect(apartment.categories.map((category) => category.group)).toEqual([
      'water',
      'water',
      'others',
      'common',
    ]);
    expect(apartment.groups.map((group) => group.allocation)).toEqual(['equal', 'usage', 'manual']);
    expect(apartment.categories.every((category) => !('allocation' in category))).toBe(true);
  });

  it('preserves valid saved expense groups and their shared allocation methods', () => {
    const apartment = normalizeApartment('grouped-id', {
      groups: [
        { id: 'water', label: 'Water', allocation: 'equal' },
        { id: 'repairs', label: 'Repairs', allocation: 'fixed' },
      ],
      categories: [
        { id: 'water-fee', label: 'Water fee', group: 'water', allocation: 'usage' },
        { id: 'repair', label: 'Repair', group: 'repairs', allocation: 'manual' },
      ],
    });

    expect(apartment.categories.map((category) => category.group)).toEqual(['water', 'repairs']);
    expect(apartment.groups.find((group) => group.id === 'water')?.allocation).toBe('equal');
    expect(apartment.groups.find((group) => group.id === 'repairs')?.allocation).toBe('fixed');
  });
});
