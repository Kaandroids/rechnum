import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  Choice,
  UiChoiceGroup,
  UiFilterBar,
  UiFilterChip,
  UiFilterMenu,
  UiSearchField,
} from './filter-bar';
import { UiSegment, UiSegmented } from './segmented';

@Component({
  imports: [
    UiChoiceGroup,
    UiFilterBar,
    UiFilterChip,
    UiFilterMenu,
    UiSearchField,
    UiSegment,
    UiSegmented,
  ],
  template: `
    <ui-filter-bar label="Search documents">
      <ui-segmented label="View" [hideLabel]="true">
        <button [uiSegment]="true">All</button>
      </ui-segmented>
      <ui-search-field label="Search file names" placeholder="Search…" [(value)]="query" />
      <ui-filter-menu [active]="person() === 'all' ? 0 : 1">
        <ui-choice-group label="Uploaded by" [choices]="people" [(value)]="person" />
      </ui-filter-menu>
      @if (person() !== 'all') {
        <ui-filter-chip chips [label]="person()" (remove)="person.set('all')" />
      }
    </ui-filter-bar>
  `,
})
class Host {
  readonly query = signal('');
  readonly person = signal('all');
  readonly people: Choice[] = [
    { value: 'all', label: 'Everyone' },
    { value: 'Anna Neumann', label: 'Anna Neumann' },
  ];
}

describe('UiFilterBar', () => {
  // The CDK attaches the panel after the current task.
  const settle = () => new Promise((resolve) => setTimeout(resolve));

  function render() {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    return { fixture, element, host: fixture.componentInstance };
  }

  afterEach(() => document.querySelectorAll('.cdk-overlay-container').forEach((c) => c.remove()));

  it('is a named search landmark around its views, search and filters', () => {
    const { element } = render();

    const bar = element.querySelector('[role="search"]')!;
    expect(bar.getAttribute('aria-label')).toBe('Search documents');
    expect(bar.querySelector('ui-segmented')).not.toBeNull();
    expect(bar.querySelector('input[type="search"]')?.getAttribute('aria-label')).toBe(
      'Search file names',
    );
  });

  it('hands what is typed to the page', () => {
    const { fixture, element, host } = render();
    const input = element.querySelector<HTMLInputElement>('input[type="search"]')!;

    input.value = 'kaiser';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    expect(host.query()).toBe('kaiser');
  });

  it('opens its filters from a button that says how many are on', async () => {
    const { fixture, element, host } = render();
    const button = element.querySelector<HTMLButtonElement>('ui-filter-menu button')!;
    expect(button.textContent?.replace(/\s+/g, ' ').trim()).toBe('Filter');
    expect(button.getAttribute('aria-expanded')).toBe('false');

    button.click();
    fixture.detectChanges();
    await settle();
    expect(button.getAttribute('aria-expanded')).toBe('true');
    const panel = document.querySelector('ui-popover[role="dialog"]')!;
    expect(panel.querySelector('legend')?.textContent?.trim()).toBe('Uploaded by');
    panel.querySelectorAll<HTMLInputElement>('input[type="radio"]')[1].click();
    fixture.detectChanges();

    expect(host.person()).toBe('Anna Neumann');
    // Seen as a number, heard as words.
    expect(button.textContent?.replace(/\s+/g, ' ').trim()).toBe('Filter1, 1 active');
  });

  it('shows an active filter below the bar, as a button that takes it off', () => {
    const { fixture, element, host } = render();
    host.person.set('Anna Neumann');
    fixture.detectChanges();

    const chip = element.querySelector<HTMLButtonElement>('ui-filter-chip button')!;
    // Below the bar, not in it.
    expect(chip.closest('[role="search"]')).toBeNull();
    expect(chip.type).toBe('button');
    expect(chip.getAttribute('aria-label')).toBe('Remove filter: Anna Neumann');
    chip.click();
    fixture.detectChanges();

    expect(host.person()).toBe('all');
    expect(element.querySelector('ui-filter-chip')).toBeNull();
  });
});
