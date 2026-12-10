import { Component, ElementRef, input, output, viewChild } from '@angular/core';

let nextDialogId = 0;

@Component({
  selector: 'app-confirm-dialog',
  templateUrl: './confirm-dialog.component.html',
  styleUrl: './confirm-dialog.component.scss',
})
export class ConfirmDialogComponent {
  readonly title = input.required<string>();
  readonly message = input.required<string>();
  readonly confirmLabel = input('Confirm');
  readonly cancelLabel = input('Cancel');
  readonly destructive = input(false);
  readonly confirmed = output<void>();
  readonly cancelled = output<void>();

  protected readonly titleId = `confirm-dialog-title-${++nextDialogId}`;
  private readonly dialogRef = viewChild<ElementRef<HTMLDialogElement>>('dialogEl');

  open(): void {
    const dialog = this.dialogRef()?.nativeElement;
    if (!dialog || dialog.open) {
      return;
    }
    dialog.returnValue = '';
    dialog.showModal();
  }

  protected onClose(): void {
    const dialog = this.dialogRef()?.nativeElement;
    if (!dialog) {
      return;
    }
    const result = dialog.returnValue;
    dialog.returnValue = '';
    if (result === 'confirm') {
      this.confirmed.emit();
    } else {
      this.cancelled.emit();
    }
  }
}
