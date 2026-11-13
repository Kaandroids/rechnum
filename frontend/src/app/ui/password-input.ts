import {
  ChangeDetectionStrategy,
  Component,
  contentChild,
  effect,
  ElementRef,
  signal,
} from '@angular/core';
import { UiInput } from './input';

/**
 * Wraps a password `uiInput` with a button that shows the password while typing. The input stays a native element, so
 * forms, autofill and password managers keep working.
 */
@Component({
  selector: 'ui-password-input',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'relative block' },
  template: `
    <ng-content />
    <button
      type="button"
      class="absolute inset-y-0 right-0 flex w-12 cursor-pointer items-center justify-center rounded-r-md text-muted hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
      [attr.aria-label]="label"
      [attr.aria-pressed]="visible()"
      (click)="visible.set(!visible())"
    >
      <svg
        width="20"
        height="20"
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
        aria-hidden="true"
      >
        <path d="M1.5 10S4.5 4 10 4s8.5 6 8.5 6-3 6-8.5 6-8.5-6-8.5-6Z" />
        <circle cx="10" cy="10" r="2.5" />
        @if (visible()) {
          <path d="M3 17 17 3" />
        }
      </svg>
    </button>
  `,
})
export class UiPasswordInput {
  private readonly input = contentChild.required(UiInput, { read: ElementRef });

  protected readonly visible = signal(false);
  protected readonly label = $localize`Show password`;

  constructor() {
    effect(() => {
      const input: HTMLInputElement = this.input().nativeElement;
      // Room for the button, so the text does not run under it.
      input.classList.add('pr-12');
      input.type = this.visible() ? 'text' : 'password';
    });
  }
}
