import { TestBed } from '@angular/core/testing';
import { SwUpdate, VersionEvent } from '@angular/service-worker';
import { Subject } from 'rxjs';
import { App } from './app';

describe('App', () => {
  let versionUpdates: Subject<VersionEvent>;

  beforeEach(async () => {
    versionUpdates = new Subject<VersionEvent>();
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [
        {
          provide: SwUpdate,
          useValue: {
            isEnabled: true,
            versionUpdates,
            checkForUpdate: () => Promise.resolve(false),
          },
        },
      ],
    })
      .compileComponents();
  });

  afterEach(() => versionUpdates.complete());

  it('should create the app', () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    expect(app).toBeTruthy();
  });

  it('should render the router outlet', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('router-outlet')).toBeTruthy();
  });

  it('should show a reload action when a new app version is ready', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();

    versionUpdates.next({
      type: 'VERSION_READY',
      currentVersion: { hash: 'current' },
      latestVersion: { hash: 'latest' },
    });
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Reload to update');
  });
});
