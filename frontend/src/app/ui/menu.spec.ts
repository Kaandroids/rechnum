import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { UiMenu, UiMenuItem, UiMenuTrigger } from './menu';

@Component({
  imports: [UiMenu, UiMenuItem, UiMenuTrigger],
  template: `
    <button type="button" [uiMenuTrigger]="actions">Actions</button>
    <ui-menu #actions="ngMenu" (itemSelected)="picked.set($event)">
      <button uiMenuItem type="button" value="resend">Resend</button>
      <button uiMenuItem type="button" value="copy">Copy link</button>
      <button uiMenuItem type="button" value="role" [disabled]="true">Change role</button>
    </ui-menu>
    <button type="button">Elsewhere</button>
  `,
})
class Host {
  readonly picked = signal<string | undefined>(undefined);
}

describe('UiMenu', () => {
  afterEach(() => document.querySelector('.cdk-overlay-container')?.remove());

  function setup() {
    const fixture = TestBed.createComponent(Host);
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
    const [trigger, elsewhere] = Array.from<HTMLButtonElement>(
      fixture.nativeElement.querySelectorAll('button:not([uiMenuItem])'),
    );
    const menu = document.querySelector<HTMLElement>('ui-menu')!;
    const items = Array.from(menu.querySelectorAll<HTMLElement>('[uiMenuItem]'));
    const press = (key: string) => {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      fixture.detectChanges();
    };
    const open = () => {
      trigger.click();
      fixture.detectChanges();
    };
    return { fixture, trigger, elsewhere, menu, items, press, open };
  }

  it('links the button to a closed menu', () => {
    const { trigger, menu } = setup();

    expect(trigger.getAttribute('aria-haspopup')).toBe('true');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.getAttribute('aria-controls')).toBe(menu.id);
    expect(menu.getAttribute('role')).toBe('menu');
    expect(menu.dataset['visible']).toBe('false');
  });

  it('opens in an overlay with focus on the first item', () => {
    const { trigger, menu, items, open } = setup();

    open();

    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(menu.dataset['visible']).toBe('true');
    expect(menu.closest('.cdk-overlay-pane')).not.toBeNull();
    expect(document.activeElement).toBe(items[0]);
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
});
