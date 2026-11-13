import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { UiPopover } from './popover';

@Component({
  imports: [UiPopover],
  template: `
    <button #button type="button" (click)="panel.toggle(button)">Open</button>
    <ui-popover #panel="uiPopover" label="Switch organization" (closed)="closed = closed + 1">
      <button type="button">First</button>
      <input data-autofocus aria-label="Search" />
    </ui-popover>
    <button type="button" id="elsewhere">Elsewhere</button>
  `,
})
class Host {
  closed = 0;
}

describe('UiPopover', () => {
  function render() {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    const button = root.querySelector<HTMLButtonElement>('button')!;
    const panel = () => document.querySelector<HTMLElement>('ui-popover')!;
    const open = async () => {
      button.click();
      await fixture.whenStable();
      fixture.detectChanges();
    };
    return { fixture, root, button, panel, open };
  }

  const isOpen = (panel: HTMLElement) => !panel.classList.contains('hidden');

  it('opens as a named dialog and focuses the marked element', async () => {
    const { panel, open } = render();
    expect(isOpen(panel())).toBe(false);

    await open();

    expect(isOpen(panel())).toBe(true);
    expect(panel().getAttribute('role')).toBe('dialog');
    expect(panel().getAttribute('aria-label')).toBe('Switch organization');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Search');
  });

  it('closes with Esc and returns focus to the button', async () => {
    const { fixture, button, panel, open } = render();
    await open();

    panel()
      .querySelector('input')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();

    expect(isOpen(panel())).toBe(false);
    expect(document.activeElement).toBe(button);
    expect(fixture.componentInstance.closed).toBe(1);
  });

  it('closes when focus leaves it, but not when it moves inside', async () => {
    const { fixture, root, panel, open } = render();
    await open();
    const input = panel().querySelector('input')!;

    input.dispatchEvent(
      new FocusEvent('focusout', { bubbles: true, relatedTarget: panel().querySelector('button') }),
    );
    fixture.detectChanges();
    expect(isOpen(panel())).toBe(true);

    input.dispatchEvent(
      new FocusEvent('focusout', {
        bubbles: true,
        relatedTarget: root.querySelector('#elsewhere'),
      }),
    );
    fixture.detectChanges();
    expect(isOpen(panel())).toBe(false);
  });

  it('toggles from its button', async () => {
    const { fixture, button, panel, open } = render();
    await open();

    button.click();
    fixture.detectChanges();

    expect(isOpen(panel())).toBe(false);
  });
});
