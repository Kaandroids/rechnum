import { ChangeDetectionStrategy, Component } from '@angular/core';

@Component({
  selector: 'ui-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block rounded-lg bg-surface p-10 shadow-card' },
  template: '<ng-content />',
})
export class UiCard {}
