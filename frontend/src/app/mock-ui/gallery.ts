import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { UiHeading } from '../ui';
import { SCREENS } from './screens';

/** The list of screens and their states (ADR 0029); development builds only. */
@Component({
  selector: 'app-gallery',
  imports: [RouterLink, UiHeading],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="mx-auto flex max-w-5xl flex-col gap-10 px-6 py-14">
      <div class="flex flex-col gap-2">
        <h1 uiHeading>Screen states</h1>
        <p class="text-muted">
          Each screen in each of its states, drawn by its real view with fixed data. Open the
          gallery in a tab of its own: it signs in as a fixed user in this tab.
        </p>
      </div>
      @for (screen of screens; track screen.key) {
        <section class="flex flex-col gap-3" [attr.aria-labelledby]="'screen-' + screen.key">
          <h2 [id]="'screen-' + screen.key" class="font-display text-xl font-extrabold">
            {{ screen.label }}
          </h2>
          <ul class="flex flex-wrap gap-2">
            @for (state of screen.states; track state.key) {
              <li>
                <a
                  class="inline-flex h-9 items-center rounded-md border border-line bg-surface px-3 text-sm font-bold"
                  [routerLink]="[screen.key, state.key]"
                  >{{ state.label }}</a
                >
              </li>
            }
          </ul>
        </section>
      } @empty {
        <p class="text-muted">No screens yet.</p>
      }
    </main>
  `,
})
export class Gallery {
  protected readonly screens = SCREENS;
}
