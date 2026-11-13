import { ChangeDetectionStrategy, Component } from '@angular/core';

@Component({
  selector: 'ui-logo',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex items-center gap-2.5 font-display text-2xl font-extrabold tracking-tight' },
  template: `
    <span class="flex size-8 shrink-0 items-center justify-center rounded-md bg-ink text-marker">
      <svg
        width="16"
        height="16"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        stroke-width="2.25"
        aria-hidden="true"
      >
        <path d="M3 8.5l3 3 7-7" />
      </svg>
    </span>
    rechnum
  `,
})
export class UiLogo {}
