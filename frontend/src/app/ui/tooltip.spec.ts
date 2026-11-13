import { createOverlayRef } from '@angular/cdk/overlay';
import { DomPortal } from '@angular/cdk/portal';
import { Component, Injector, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { UiTooltip } from './tooltip';

@Component({
  imports: [UiTooltip],
  template: `<a href="#" aria-label="Members" [uiTooltip]="text()" tooltipSide="end">M</a>`,
})
class Host {
  readonly text = signal('Members');
}

describe('UiTooltip', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function setup() {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const link: HTMLElement = fixture.nativeElement.querySelector('a');
    const panel = () => document.querySelector('ui-tooltip-panel');
    const fire = (target: EventTarget, type: string) => {
      target.dispatchEvent(new Event(type));
      fixture.detectChanges();
    };
    const wait = (ms: number) => {
      vi.advanceTimersByTime(ms);
      fixture.detectChanges();
    };
    return { fixture, link, panel, fire, wait };
  }

  it('shows after a short hover, hidden from screen readers', () => {
    const { link, panel, fire, wait } = setup();

    fire(link, 'mouseenter');
    wait(200);
    expect(panel()).toBeNull();
    wait(100);

    expect(panel()?.textContent?.trim()).toBe('Members');
    expect(panel()?.getAttribute('aria-hidden')).toBe('true');
  });

  it('does not show when the pointer only passes over', () => {
    const { link, panel, fire, wait } = setup();

    fire(link, 'mouseenter');
    wait(100);
    fire(link, 'mouseleave');
    wait(500);

    expect(panel()).toBeNull();
  });

  it('stays while the pointer moves onto it and hides after it leaves', () => {
    const { link, panel, fire, wait } = setup();

    fire(link, 'mouseenter');
    wait(300);
    fire(link, 'mouseleave');
    fire(panel()!.parentElement!, 'mouseenter');
    wait(500);
    expect(panel()).not.toBeNull();

    fire(panel()!.parentElement!, 'mouseleave');
    wait(100);
    expect(panel()).toBeNull();
  });

  it('hides on Escape and leaves an overlay below it, such as a dialog, open', () => {
    const { link, panel, fire, wait } = setup();
    const dialog = createOverlayRef(TestBed.inject(Injector));
    dialog.attach(new DomPortal(document.body.appendChild(document.createElement('div'))));
    const dialogKeys = vi.fn();
    dialog.keydownEvents().subscribe(dialogKeys);

    fire(link, 'mouseenter');
    wait(300);
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

    expect(panel()).toBeNull();
    expect(dialogKeys).not.toHaveBeenCalled();
    dialog.dispose();
  });

  it('shows at once on keyboard focus and keeps it while focused, but not after a click', () => {
    const { link, panel, fire, wait } = setup();
    const focusVisible = vi.spyOn(link, 'matches').mockReturnValue(true);

    fire(link, 'focusin');
    wait(0);
    expect(panel()).not.toBeNull();
    fire(link, 'mouseenter');
    fire(link, 'mouseleave');
    wait(500);
    expect(panel()).not.toBeNull();
    fire(link, 'focusout');
    expect(panel()).toBeNull();

    focusVisible.mockReturnValue(false);
    fire(link, 'focusin');
    wait(0);
    expect(panel()).toBeNull();
  });

  it('turns off with an empty text and follows a changed one', () => {
    const { fixture, link, panel, fire, wait } = setup();

    fire(link, 'mouseenter');
    wait(300);
    fixture.componentInstance.text.set('Team');
    fixture.detectChanges();
    expect(panel()?.textContent?.trim()).toBe('Team');

    fixture.componentInstance.text.set('');
    fixture.detectChanges();
    expect(panel()).toBeNull();
    fire(link, 'mouseenter');
    wait(300);
    expect(panel()).toBeNull();
  });
});
