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
    expect(apartment.editorTokenVersion).toBe(0);
  });

  it('keeps a valid configured start month', () => {
    const apartment = normalizeApartment('current-id', { startMonth: '2026-11' });

    expect(apartment.startMonth).toBe('2026-11');
  });

  it('preserves an explicitly empty category list', () => {
    const apartment = normalizeApartment('empty-id', { categories: [] });

    expect(apartment.categories).toEqual([]);
  });

  it('adds water grouping to legacy water categories', () => {
    const apartment = normalizeApartment('legacy-water', {
      categories: [
        { id: 'manjeera-water', label: 'Manjeera', allocation: 'usage' },
        { id: 'tankers', label: 'Tankers', allocation: 'equal' },
      ],
    });

    expect(apartment.categories.map((category) => category.groupLabel)).toEqual(['Water', 'Water']);
  });
});
