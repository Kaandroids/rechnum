import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AlertTone, UiAlert } from './alert';

@Component({
  imports: [UiAlert],
  template: '<ui-alert [tone]="tone()">Message</ui-alert>',
})
class Host {
  readonly tone = signal<AlertTone>('danger');
}

describe('UiAlert', () => {
  it('announces errors immediately and information politely', () => {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const alert: HTMLElement = fixture.nativeElement.querySelector('ui-alert');

    expect(alert.getAttribute('role')).toBe('alert');

    fixture.componentInstance.tone.set('info');
    fixture.detectChanges();

    expect(alert.getAttribute('role')).toBe('status');
    expect(alert.textContent).toContain('Message');
  });
});
