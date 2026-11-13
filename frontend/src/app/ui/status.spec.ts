import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { StatusShape, StatusTone, UiStatus } from './status';

@Component({
  imports: [UiStatus],
  template: '<ui-status [tone]="tone()" [shape]="shape()">Paid twice</ui-status>',
})
class Host {
  readonly tone = signal<StatusTone>('danger');
  readonly shape = signal<StatusShape | undefined>(undefined);
}

function render() {
  const fixture = TestBed.createComponent(Host);
  fixture.detectChanges();
  const status: HTMLElement = fixture.nativeElement.querySelector('ui-status');
  return { fixture, status };
}

describe('UiStatus', () => {
  it('says the state in words and hides the mark from screen readers', () => {
    const { status } = render();

    expect(status.textContent?.trim()).toBe('Paid twice');
    expect(status.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true');
  });

  it('picks the mark shape from the tone unless the page sets one', () => {
    const { fixture, status } = render();
    const mark = () => status.querySelector('svg')!.innerHTML;

    const cross = mark();
    fixture.componentInstance.tone.set('attention');
    fixture.detectChanges();
    const diamond = mark();
    fixture.componentInstance.tone.set('neutral');
    fixture.componentInstance.shape.set('ring');
    fixture.detectChanges();
    const ring = mark();

    expect(new Set([cross, diamond, ring]).size).toBe(3);
    expect(status.querySelector('circle[fill="none"]')).not.toBeNull();
    expect(status.classList).toContain('bg-ground');
  });
});
