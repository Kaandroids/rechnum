import { NgComponentOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { UiHeading } from '../ui';
import { SCREENS } from './screens';

/** One screen in one state, inside the shell (ADR 0029). */
@Component({
  selector: 'app-gallery-state',
  imports: [NgComponentOutlet, RouterLink, UiHeading],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (found(); as found) {
      <ng-container *ngComponentOutlet="found.screen.view; inputs: { state: found.state.state }" />
    } @else {
      <div class="flex flex-col gap-3">
        <h1 uiHeading>No such state</h1>
        <a routerLink="/mock-ui">All screen states</a>
      </div>
    }
  `,
})
export class GalleryState {
  /** From the route: `/mock-ui/<screen>/<state>`. */
  readonly screen = input.required<string>();
  readonly state = input.required<string>();

  protected readonly found = computed(() => {
    const screen = SCREENS.find((each) => each.key === this.screen());
    const state = screen?.states.find((each) => each.key === this.state());
    return screen && state ? { screen, state } : null;
  });
}
