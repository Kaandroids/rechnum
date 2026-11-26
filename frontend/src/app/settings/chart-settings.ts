import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { OrganizationChart } from '../api';
import { standardName } from '../chart/chart-format';
import { Organizations } from '../organization/organizations';
import { inject } from '@angular/core';

/**
 * The chart of accounts in use (#445, design canvas version 182): one of rechnum's standards or one of the
 * organization's copies, chosen, copied and adapted on the page "Kontenrahmen" (#457); here only what holds.
 */
@Component({
  selector: 'app-chart-settings',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <section
      aria-labelledby="chart-heading"
      class="flex flex-col rounded-lg border border-subtle bg-surface"
    >
      <div class="flex flex-col gap-1 border-b border-subtle px-5 py-4 sm:px-6">
        <h2 id="chart-heading" class="font-display text-xl font-extrabold" i18n>
          Chart of accounts
        </h2>
        <p class="max-w-2xl text-sm text-muted" i18n>
          The chart of accounts your company books with. The analysis proposes accounts from it.
        </p>
      </div>
      <div class="flex flex-col gap-3 px-5 py-5 sm:px-6">
        @if (name(); as name) {
          <div class="flex flex-col gap-0.5">
            <span class="font-bold wrap-anywhere">{{ name }}</span>
            <span class="text-sm text-muted">
              @if (initial().copy) {
                <ng-container i18n>Your copy</ng-container>
              } @else {
                <ng-container i18n>Standard of rechnum</ng-container>
              }
            </span>
          </div>
        } @else {
          <p class="text-sm text-muted" i18n>
            Not chosen yet: until then the analysis proposes no accounts.
          </p>
        }
        <a routerLink="/charts" class="self-start text-sm font-bold text-accent underline">
          @if (canEdit()) {
            <ng-container i18n>To the charts of accounts: choose, copy, adapt</ng-container>
          } @else {
            <ng-container i18n>To the charts of accounts</ng-container>
          }
        </a>
      </div>
    </section>
  `,
})
export class ChartSettings {
  private readonly organizations = inject(Organizations);

  /** As the server holds it when the page loaded. */
  readonly initial = input.required<OrganizationChart>();

  protected readonly canEdit = computed(() => this.organizations.can('UPDATE_ORGANIZATION'));
  protected readonly name = computed(() => {
    const inUse = this.initial();
    return inUse.copy?.name ?? (inUse.chart ? standardName(inUse.chart) : null);
  });
}
