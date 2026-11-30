import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { UiMarker } from '../ui';

/**
 * What the setup's answers are for, as a picture beside it: an invoice to the organization, with its
 * address and VAT id as rechnum finds them, and what rechnum makes of it. Decoration; the layout
 * hides it from assistive technology.
 */
@Component({
  selector: 'app-setup-sample',
  imports: [UiMarker],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex w-full max-w-md' },
  template: `
    <div class="flex w-full flex-col gap-4">
      <div class="flex -rotate-2 flex-col gap-3 rounded-lg bg-surface p-7 text-sm shadow-card">
        <div class="flex items-center justify-between gap-3">
          <span class="font-display text-lg font-bold">Papierwerk Berger KG</span>
          <span class="font-mono text-xs text-muted">RE-2026-0418</span>
        </div>
        <div class="h-px bg-line"></div>
        <div class="flex flex-col">
          <span class="font-mono text-xs tracking-wider text-muted uppercase" i18n>To</span>
          @if (street() || city()) {
            <mark uiMarker class="self-start wrap-anywhere">
              {{ name() || '…' }}<br />{{ street() || '…' }}<br />{{ postcode() }} {{ city() }}
            </mark>
          } @else {
            <span class="text-muted" i18n>Your address</span>
          }
        </div>
        <div class="h-px bg-line"></div>
        <div class="flex justify-between gap-3">
          <span i18n>Printer paper A4, 10 packs</span><span class="font-mono">42,90 €</span>
        </div>
        <div class="flex justify-between gap-3">
          <span i18n>VAT 19 %</span><span class="font-mono">8,15 €</span>
        </div>
        @if (vatId(); as id) {
          <div class="flex justify-between gap-3">
            <span i18n>Your VAT id</span><mark uiMarker class="font-mono">{{ id }}</mark>
          </div>
        }
      </div>
      <div class="ml-8 flex flex-col gap-2 text-sm font-semibold text-white">
        <div [class]="use(addressed())">
          <span [class]="mark(addressed())"></span>
          <span i18n>Addressed to your company</span>
        </div>
        <div [class]="use(line() !== null)">
          <span [class]="mark(line() !== null)"></span>
          @if (line(); as line) {
            <span class="wrap-anywhere" i18n>Account 4930 office supplies · {{ line }}</span>
          } @else {
            <span i18n>Account by your line of business …</span>
          }
        </div>
        <div [class]="use(step() === 4)">
          <span [class]="mark(step() === 4)"></span>
          @if (smallBusiness()) {
            <span i18n>Input tax not deductible (§ 19 UStG)</span>
          } @else {
            <span i18n>Input tax 8,15 € deductible</span>
          }
        </div>
      </div>
    </div>
  `,
})
export class SetupSample {
  readonly step = input.required<number>();
  readonly name = input.required<string>();
  readonly street = input.required<string>();
  readonly postcode = input.required<string>();
  readonly city = input.required<string>();
  /** The main line of business, none while none is chosen. */
  readonly line = input.required<string | null>();
  readonly vatId = input.required<string | null>();
  readonly smallBusiness = input.required<boolean>();

  /** Shown done once an address is entered, and from then on. */
  protected readonly addressed = computed(
    () => this.step() > 2 || !!(this.street() || this.city()),
  );

  // What the step answers is shown done; what is still to come, dashed.
  protected use(done: boolean): string {
    return done
      ? 'flex items-center gap-2.5 rounded-lg bg-night-raised px-4 py-3'
      : 'flex items-center gap-2.5 rounded-lg border border-dashed border-night-raised px-4 py-3';
  }

  protected mark(done: boolean): string {
    return done
      ? 'size-2.5 shrink-0 rounded-full bg-marker'
      : 'size-2.5 shrink-0 rounded-full border-2 border-marker';
  }
}
