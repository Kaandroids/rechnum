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

@Component({
  imports: [UiAlert],
  // As in the inbox: an action that comes and goes, beside one that stays.
  template: `<ui-alert tone="success"
    >Done.
    @if (undoable) {
      <button data-alert-action>Undo</button>
    }
    <button data-alert-action>Close</button></ui-alert
  >`,
})
class WithAction {
  readonly undoable = true;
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

  it('draws each tone with its own surface, border, icon and text color', () => {
    const { fixture, alert } = render();

    for (const tone of ['info', 'attention', 'danger', 'success'] as const) {
      fixture.componentInstance.tone.set(tone);
      fixture.detectChanges();

      expect(alert.classList).toContain(`bg-${tone}-surface`);
      expect(alert.classList).toContain(`border-${tone}-line`);
      expect(alert.classList).toContain(`[&>svg]:text-${tone}-mark`);
      expect(alert.classList).toContain(`text-${tone}-ink`);
    }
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

  // Beside the text, not inside it, so the text wraps and the buttons keep their place.
  it('puts its actions after the text', () => {
    const fixture = TestBed.createComponent(WithAction);
    fixture.detectChanges();
    const alert: HTMLElement = fixture.nativeElement.querySelector('ui-alert');

    expect(Array.from(alert.children, (child) => child.tagName)).toEqual([
      'UI-ICON',
      'DIV',
      'BUTTON',
      'BUTTON',
    ]);
    expect(alert.querySelector('div')!.textContent?.trim()).toBe('Done.');
  });
});
