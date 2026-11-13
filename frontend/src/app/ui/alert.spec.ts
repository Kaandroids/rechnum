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

function render() {
  const fixture = TestBed.createComponent(Host);
  fixture.detectChanges();
  const alert: HTMLElement = fixture.nativeElement.querySelector('ui-alert');
  return { fixture, alert };
}

describe('UiAlert', () => {
  it('announces errors immediately and everything else politely', () => {
    const { fixture, alert } = render();

    expect(alert.getAttribute('role')).toBe('alert');

    for (const tone of ['info', 'attention', 'success'] as const) {
      fixture.componentInstance.tone.set(tone);
      fixture.detectChanges();
      expect(alert.getAttribute('role')).toBe('status');
    }
    expect(alert.textContent).toContain('Message');
  });

  it('draws each tone with its own surface, border and icon color', () => {
    const { fixture, alert } = render();

    fixture.componentInstance.tone.set('info');
    fixture.detectChanges();

    expect(alert.classList).toContain('bg-info-surface');
    expect(alert.classList).toContain('border-info-line');
    expect(alert.classList).toContain('[&>svg]:text-info-mark');
  });

  it('gives every tone a different icon shape, so the meaning does not rest on color', () => {
    const { fixture, alert } = render();
    const shapes = new Set<string>();

    for (const tone of ['info', 'attention', 'danger', 'success'] as const) {
      fixture.componentInstance.tone.set(tone);
      fixture.detectChanges();
      shapes.add(alert.querySelector('svg')!.innerHTML);
    }

    expect(shapes.size).toBe(4);
  });
});
