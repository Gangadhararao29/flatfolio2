import { ApplicationRef, Component, inject, signal } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { SwUpdate, VersionReadyEvent } from '@angular/service-worker';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { filter, switchMap, take, timer } from 'rxjs';

@Component({
  imports: [RouterOutlet],
  selector: 'app-root',
  templateUrl: './app.html',
})
export class App {
  private readonly appRef = inject(ApplicationRef);
  private readonly swUpdate = inject(SwUpdate);
  protected readonly updateAvailable = signal(false);

  constructor() {
    if (!this.swUpdate.isEnabled) {
      return;
    }

    this.swUpdate.versionUpdates
      .pipe(
        filter((event): event is VersionReadyEvent => event.type === 'VERSION_READY'),
        takeUntilDestroyed(),
      )
      .subscribe(() => this.updateAvailable.set(true));

    this.appRef.isStable
      .pipe(
        filter(Boolean),
        take(1),
        switchMap(() => timer(0, 6 * 60 * 60 * 1000)),
        takeUntilDestroyed(),
      )
      .subscribe(() => {
        this.swUpdate.checkForUpdate().catch((error: unknown) => {
          console.error('Failed to check for an app update.', error);
        });
      });
  }

  protected reloadForUpdate(): void {
    window.location.reload();
  }
}
