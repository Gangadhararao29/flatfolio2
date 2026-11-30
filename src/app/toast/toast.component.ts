import { Component, EventEmitter, Input, OnChanges, OnDestroy, Output, SimpleChanges } from '@angular/core';

@Component({
  selector: 'app-toast',
  templateUrl: './toast.component.html',
})
export class ToastComponent implements OnChanges, OnDestroy {
  @Input() message = '';
  @Input() kind: 'error' | 'success' = 'success';
  @Output() readonly dismissed = new EventEmitter<void>();

  private dismissTimer?: ReturnType<typeof setTimeout>;

  ngOnChanges(changes: SimpleChanges): void {
    if (!changes['message']) {
      return;
    }

    this.clearDismissTimer();
    if (this.message) {
      this.dismissTimer = setTimeout(
        () => this.dismissed.emit(),
        this.kind === 'error' ? 7000 : 4000,
      );
    }
  }

  ngOnDestroy(): void {
    this.clearDismissTimer();
  }

  protected dismiss(): void {
    this.clearDismissTimer();
    this.dismissed.emit();
  }

  private clearDismissTimer(): void {
    if (this.dismissTimer) {
      clearTimeout(this.dismissTimer);
      this.dismissTimer = undefined;
    }
  }
}
