import { parseApartmentLookupInput } from './home.page';

describe('apartment lookup parser', () => {
  it('accepts raw apartment IDs and extracts IDs from full URLs', () => {
    expect(parseApartmentLookupInput('rCb5gkFF5cLcWC6hgWR8')).toBe('rCb5gkFF5cLcWC6hgWR8');
    expect(parseApartmentLookupInput('https://flatfolio2.web.app/rCb5gkFF5cLcWC6hgWR8?flat=101')).toBe(
      'rCb5gkFF5cLcWC6hgWR8',
    );
    expect(parseApartmentLookupInput('/rCb5gkFF5cLcWC6hgWR8/')).toBe('rCb5gkFF5cLcWC6hgWR8');
  });

  it('rejects empty, reserved, or malformed inputs', () => {
    expect(parseApartmentLookupInput('')).toBeNull();
    expect(parseApartmentLookupInput('admin')).toBeNull();
    expect(parseApartmentLookupInput('https://flatfolio2.web.app/admin')).toBeNull();
    expect(parseApartmentLookupInput('bad id with spaces')).toBeNull();
  });
});
