import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { UiSegment, UiSegmented } from './segmented';

@Component({
  imports: [UiSegment, UiSegmented],
  template: `
    <ui-segmented label="Area">
      @for (area of areas; track area) {
        <button [uiSegment]="chosen() === area" (click)="chosen.set(area)">{{ area }}</button>
      }
    </ui-segmented>
  `,
})
class Host {
  readonly areas = ['All', 'Members'];
  readonly chosen = signal('All');
}

@Component({
  imports: [UiSegment, UiSegmented],
  template: `
    <ui-segmented label="View" [hideLabel]="true">
      <button [uiSegment]="true">All</button>
    </ui-segmented>
  `,
})
class Hidden {}

@Component({
  imports: [UiSegment, UiSegmented],
  template: `
    <ui-segmented label="Part" [hideLabel]="true" size="small">
      <button [uiSegment]="true">Invoice</button>
    </ui-segmented>
  `,
})
class Small {}

describe('UiSegmented', () => {
  function render() {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    const buttons = Array.from(element.querySelectorAll('button'));
    return { fixture, element, buttons };
  }

  it('names the group by its visible label', () => {
    const { element } = render();

    const group = element.querySelector('[role="group"]')!;
    const label = element.querySelector(`#${group.getAttribute('aria-labelledby')}`);
    expect(label?.textContent?.trim()).toBe('Area');
  });

  it('keeps a hidden label for screen readers', () => {
    const fixture = TestBed.createComponent(Hidden);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;

    const group = element.querySelector('[role="group"]')!;
    const label = element.querySelector(`#${group.getAttribute('aria-labelledby')}`);
    expect(label?.textContent?.trim()).toBe('View');
    expect(label?.classList).toContain('sr-only');
  });

  it('says which choice is on, and moves it with a click', () => {
    const { fixture, buttons } = render();
    expect(buttons.map((button) => button.getAttribute('aria-pressed'))).toEqual(['true', 'false']);
    expect(buttons.every((button) => button.type === 'button')).toBe(true);

    buttons[1].click();
    fixture.detectChanges();

    expect(buttons.map((button) => button.getAttribute('aria-pressed'))).toEqual(['false', 'true']);
    // Filled in ink, far apart from the others (WCAG 1.4.11).
    expect(buttons[1].className).toContain('bg-ink');
    expect(buttons[0].className).not.toContain('bg-ink');
  });

  it('is smaller and framed when small, still big enough to tap', () => {
    const fixture = TestBed.createComponent(Small);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;

    expect(element.querySelector('[role="group"]')!.className).toContain('border-subtle');
    expect(element.querySelector('button')!.className).toContain('h-8');
    const { buttons } = render();
    expect(buttons[0].className).toContain('h-10');
  });
});
