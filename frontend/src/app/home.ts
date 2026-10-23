import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Organizations } from './organization/organizations';
import { UiCard, UiHeading, UiMarker } from './ui';

/** The first page in an organization, until the organization pages exist. */
@Component({
  selector: 'app-home',
  imports: [UiCard, UiHeading, UiMarker],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ui-card class="max-w-xl">
      <h1 uiHeading="section" i18n>
        You are working in <mark uiMarker>{{ organizations.current()?.name }}.</mark>
      </h1>
    </ui-card>
  `,
})
export class Home {
  protected readonly organizations = inject(Organizations);
}
