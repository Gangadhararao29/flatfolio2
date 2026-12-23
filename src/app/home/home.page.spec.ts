import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { HomePage, parseApartmentLookupInput } from './home.page';

describe('apartment lookup parser', () => {
  it('accepts raw apartment IDs and extracts IDs from full URLs', () => {
    expect(parseApartmentLookupInput('Kuf9ARHdAqvcQX1E4Yrw')).toBe('Kuf9ARHdAqvcQX1E4Yrw');
    expect(parseApartmentLookupInput('https://flatfolio2.web.app/Kuf9ARHdAqvcQX1E4Yrw?flat=101')).toBe(
      'Kuf9ARHdAqvcQX1E4Yrw',
    );
    expect(parseApartmentLookupInput('/Kuf9ARHdAqvcQX1E4Yrw/')).toBe('Kuf9ARHdAqvcQX1E4Yrw');
  });

  it('rejects empty, reserved, or malformed inputs', () => {
    expect(parseApartmentLookupInput('')).toBeNull();
    expect(parseApartmentLookupInput('admin')).toBeNull();
    expect(parseApartmentLookupInput('https://flatfolio2.web.app/admin')).toBeNull();
    expect(parseApartmentLookupInput('bad id with spaces')).toBeNull();
  });
});

describe('HomePage', () => {
  beforeEach(async () => {
    const storedItems = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storedItems.get(key) ?? null,
      setItem: (key: string, value: string) => storedItems.set(key, value),
    });

    await TestBed.configureTestingModule({
      imports: [HomePage],
      providers: [provideRouter([])],
    }).compileComponents();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders hero, lookup form, sample preview, features, and header navigation', async () => {
    const fixture = TestBed.createComponent(HomePage);
    fixture.detectChanges();
    await fixture.whenStable();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('h1')?.textContent).toContain('Good neighbours deserve');
    expect(el.querySelectorAll('app-site-header .header-actions a')).toHaveLength(1);
    expect(el.querySelector('app-site-header a.admin-link')?.getAttribute('href')).toBe('/admin');
    expect(el.querySelector('a.btn-hero-demo')?.getAttribute('href')).toBe('/Kuf9ARHdAqvcQX1E4Yrw');
    expect(el.querySelector('a.btn-hero-demo')?.textContent).toContain('View demo');
    expect(el.querySelector('a.btn-hero-secondary')).toBeNull();
    expect(el.querySelector('input#apartment-lookup')).toBeTruthy();
    expect(el.querySelector('.preview-card')?.textContent).toContain('Maple Residency');
    expect(el.querySelectorAll('.feature-card')).toHaveLength(4);
  });

  it('shows validation feedback and focuses input on invalid submit, then navigates on valid input', async () => {
    const fixture = TestBed.createComponent(HomePage);
    const router = TestBed.inject(Router);
    const navigateSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);

    fixture.detectChanges();
    await fixture.whenStable();

    const el = fixture.nativeElement as HTMLElement;
    const form = el.querySelector('form.lookup-form') as HTMLFormElement;
    const input = el.querySelector('input#apartment-lookup') as HTMLInputElement;
    const focusSpy = vi.spyOn(input, 'focus');

    form.dispatchEvent(new Event('submit'));
    fixture.detectChanges();

    expect(el.querySelector('#lookup-error')?.textContent).toContain('Enter a valid apartment ID');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(focusSpy).toHaveBeenCalled();

    input.value = 'https://flatfolio2.web.app/Kuf9ARHdAqvcQX1E4Yrw';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    expect(el.querySelector('#lookup-error')).toBeNull();
    form.dispatchEvent(new Event('submit'));
    fixture.detectChanges();

    expect(navigateSpy).toHaveBeenCalledWith(['/', 'Kuf9ARHdAqvcQX1E4Yrw']);
  });
});
