import { Component, viewChild } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { UiToast } from './toast';

@Component({
  imports: [UiToast],
  template: `<div class="relative"><ui-toast /></div>`,
})
class Host {
  readonly toast = viewChild.required(UiToast);
}

describe('UiToast', () => {
  afterEach(() => vi.useRealTimers());

  it('says a note in a live region for three seconds, the latest one in full', () => {
    vi.useFakeTimers();
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const region = fixture.nativeElement.querySelector('ui-toast') as HTMLElement;
    expect(region.getAttribute('role')).toBe('status');

    fixture.componentInstance.toast().say('First');
    vi.advanceTimersByTime(2000);
    fixture.componentInstance.toast().say('Second');
    fixture.detectChanges();
    expect(region.textContent?.trim()).toBe('Second');

    vi.advanceTimersByTime(2000);
    fixture.detectChanges();
    expect(region.textContent?.trim()).toBe('Second');

    vi.advanceTimersByTime(1000);
    fixture.detectChanges();
    expect(region.textContent?.trim()).toBe('');
  });

  // A live region reads out what changes: the same note again comes as a new element.
  it('says the same note again', () => {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const toast = fixture.componentInstance.toast();

    toast.say('Not on the document.');
    fixture.detectChanges();
    const first = fixture.nativeElement.querySelector('ui-toast p');
    toast.say('Not on the document.');
    fixture.detectChanges();
    const second = fixture.nativeElement.querySelector('ui-toast p');

    expect(second.textContent.trim()).toBe('Not on the document.');
    expect(second).not.toBe(first);
  });
});
