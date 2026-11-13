import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { UiMenu, UiMenuItem, UiMenuTrigger } from './menu';

@Component({
  imports: [UiMenu, UiMenuItem, UiMenuTrigger],
  template: `
    @if (shown()) {
      <button type="button" [uiMenuTrigger]="actions">Actions</button>
      <ui-menu #actions="ngMenu" (itemSelected)="picked.set($event)">
        <button uiMenuItem type="button" value="resend">Resend</button>
        <button uiMenuItem type="button" value="copy">Copy link</button>
        <button uiMenuItem type="button" value="role" [disabled]="true">Change role</button>
      </ui-menu>
    }
    <button type="button">Elsewhere</button>
  `,
})
class Host {
  readonly picked = signal<string | undefined>(undefined);
  readonly shown = signal(true);
}

describe('UiMenu', () => {
  function setup() {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    const [trigger, elsewhere] = Array.from(
      root.querySelectorAll<HTMLButtonElement>('button:not([uiMenuItem])'),
    );
    const menu = root.querySelector<HTMLElement>('ui-menu')!;
    const items = Array.from(menu.querySelectorAll<HTMLElement>('[uiMenuItem]'));
    const press = (key: string) => {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      fixture.detectChanges();
    };
    const open = () => {
      trigger.click();
      fixture.detectChanges();
    };
    return { fixture, root, trigger, elsewhere, menu, items, press, open };
  }

  it('links the button to a closed menu', () => {
    const { trigger, menu } = setup();

    expect(trigger.getAttribute('aria-haspopup')).toBe('true');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.getAttribute('aria-controls')).toBe(menu.id);
    expect(menu.getAttribute('role')).toBe('menu');
    expect(menu.dataset['visible']).toBe('false');
  });

  // Its place right after the button needs the popover API, which jsdom lacks; checked in Chrome.
  it('opens in an overlay with focus on the first item', () => {
    const { trigger, menu, items, open } = setup();

    open();

    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(menu.classList).not.toContain('hidden');
    expect(menu.closest('.cdk-overlay-pane')).not.toBeNull();
    expect(document.activeElement).toBe(items[0]);
  });

  it('jumps to the item that starts with a typed letter', () => {
    const { items, press, open } = setup();

    open();
    press('c');

    expect(document.activeElement).toBe(items[1]);
  });

  it('moves with the arrow keys and closes on Escape, back on the button', () => {
    const { trigger, menu, items, press, open } = setup();

    open();
    press('ArrowDown');
    expect(document.activeElement).toBe(items[1]);
    press('ArrowUp');
    expect(document.activeElement).toBe(items[0]);
    press('Escape');

    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(menu.closest('.cdk-overlay-pane')).toBeNull();
    expect(menu.classList).toContain('hidden');
    expect(document.activeElement).toBe(trigger);
  });

  it('reports the chosen value and closes', () => {
    const { fixture, trigger, items, press, open } = setup();

    open();
    press('ArrowDown');
    press('Enter');

    expect(fixture.componentInstance.picked()).toBe('copy');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);

    open();
    items[0].click();
    fixture.detectChanges();
    expect(fixture.componentInstance.picked()).toBe('resend');
  });

  it('does not choose a disabled item', () => {
    const { fixture, items, open } = setup();

    open();
    items[2].click();
    fixture.detectChanges();

    expect(items[2].getAttribute('aria-disabled')).toBe('true');
    expect(fixture.componentInstance.picked()).toBeUndefined();
  });

  it('closes when focus leaves it, such as by a click outside', () => {
    const { fixture, trigger, elsewhere, items, open } = setup();

    open();
    items[0].dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: elsewhere }));
    fixture.detectChanges();

    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });

  // Like a member row that goes away after "Remove" was chosen in its menu.
  it('leaves nothing behind when removed while open', () => {
    const { fixture, root, open } = setup();

    open();
    fixture.componentInstance.shown.set(false);
    fixture.detectChanges();

    expect(root.querySelector('ui-menu')).toBeNull();
  });
});
