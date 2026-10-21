import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { UiAlert, UiButton, UiHeading } from '../ui';
import { EmailLinkRequest } from './email-link-request';

/** "Check your inbox" after a link was emailed; the page projects what the link is for. */
@Component({
  selector: 'app-inbox-notice',
  imports: [UiAlert, UiButton, UiHeading],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-6' },
  template: `
    <h1 uiHeading i18n>Check your inbox</h1>
    <p class="text-muted"><ng-content /></p>
    @if (request().resent()) {
      <ui-alert tone="info" i18n>We have sent you a new link.</ui-alert>
    }
    @if (request().failure(); as message) {
      <ui-alert>{{ message }}</ui-alert>
    }
    <p class="text-sm text-muted" i18n>No email? Check your spam folder or send it again.</p>
    <div class="flex flex-wrap gap-3">
      <button
        uiButton="secondary"
        type="button"
        [disabled]="request().sending()"
        (click)="request().resend()"
        i18n
      >
        Send again
      </button>
      <button uiButton="text" type="button" (click)="request().reset()" i18n>
        Use a different email
      </button>
    </div>
  `,
})
export class InboxNotice {
  readonly request = input.required<EmailLinkRequest>();
}
