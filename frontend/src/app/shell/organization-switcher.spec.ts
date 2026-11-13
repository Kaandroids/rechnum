import { HttpTestingController } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { UserOrganization } from '../api';
import { authPageProviders, settle, signIn } from '../auth/testing';
import { Organizations } from '../organization/organizations';
import { answerSelection, organization } from '../organization/testing';
import { initials, OrganizationSwitcher } from './organization-switcher';

@Component({
  imports: [OrganizationSwitcher],
  template: `<app-organization-switcher
    (picked)="picked = $event"
    (linkFollowed)="followed = followed + 1"
  />`,
})
class Host {
  picked: UserOrganization | null = null;
  followed = 0;
}

describe('OrganizationSwitcher', () => {
  // jsdom does no layout, so it has no scrollIntoView.
  let scrolled: HTMLElement[];
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    scrolled = [];
    Element.prototype.scrollIntoView = function (this: HTMLElement) {
      // Only a list on screen scrolls.
      if (!this.closest('ui-popover.hidden')) {
        scrolled.push(this);
      }
    };
  });

  /** Works in Zeta AG, with Muster GmbH opened before it. */
  async function render() {
    localStorage.setItem(
      'rechnum.recent-organizations',
      JSON.stringify({ user: 'user-1', ids: ['org-2', 'org-1'] }),
    );
    TestBed.configureTestingModule({ providers: authPageProviders });
    await signIn();
    const selected = TestBed.inject(Organizations).selectAny();
    TestBed.inject(HttpTestingController)
      .expectOne('/api/organizations')
      .flush([
        { ...organization('org-2', 'Zeta AG'), role: 'VIEWER' },
        organization('org-1', 'Muster GmbH'),
        organization('org-3', 'Müller Bau GmbH'),
        organization('org-4', 'Bäckerei Schmidt'),
        organization('org-5', 'Neumann Holding UG'),
      ]);
    await Promise.resolve();
    answerSelection('org-2');
    await selected;
    const fixture = TestBed.createComponent(Host);
    await settle(fixture);
    const card = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(
      'button[aria-haspopup="dialog"]',
    )!;
    // The open panel sits in an overlay, outside the component.
    const search = () => document.querySelector<HTMLInputElement>('input[role="combobox"]')!;
    const names = () =>
      Array.from(document.querySelectorAll('[role="option"] .break-words')).map(
        (n) => n.textContent,
      );
    const activeName = () =>
      document
        .getElementById(search().getAttribute('aria-activedescendant')!)
        ?.querySelector('.break-words')?.textContent;
    const open = async () => {
      card.click();
      await settle(fixture);
    };
    const type = (text: string) => {
      search().value = text;
      search().dispatchEvent(new Event('input'));
      fixture.detectChanges();
    };
    const press = (key: string) => {
      search().dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
      );
      fixture.detectChanges();
    };
    return { fixture, card, search, names, activeName, open, type, press };
  }

  it("shows the current organization with its initials and the user's role", async () => {
    const { card } = await render();

    expect(card.querySelector('[aria-hidden="true"]')?.textContent?.trim()).toBe('ZA');
    expect(card.textContent).toContain('Organization: Zeta AG');
    expect(card.textContent).toContain('Read-only');
  });

  it('lists the recently opened organizations first, then the others A–Z', async () => {
    const { names, activeName, search, open } = await render();

    await open();

    const groups = Array.from(document.querySelectorAll('[role="group"]')).map((group) =>
      document.getElementById(group.getAttribute('aria-labelledby')!)?.textContent?.trim(),
    );
    expect(groups).toEqual(['Recently opened', 'More organizations']);
    expect(names()).toEqual([
      'Zeta AG',
      'Muster GmbH',
      'Bäckerei Schmidt',
      'Müller Bau GmbH',
      'Neumann Holding UG',
    ]);
    // At 400 % zoom the screen is short; the panel fits it and its list scrolls.
    expect(document.querySelector('ui-popover')?.classList).toContain('max-h-[calc(100dvh-2rem)]');
    expect(document.querySelector('[role="listbox"]')?.classList).toContain('min-h-0');
    expect(document.activeElement).toBe(search());
    expect(activeName()).toBe('Zeta AG');
    expect(scrolled.at(-1)?.querySelector('.break-words')?.textContent).toBe('Zeta AG');
    // Selected is where Enter goes; current is where the user works.
    expect(document.querySelector('[aria-selected="true"] .break-words')?.textContent).toBe(
      'Zeta AG',
    );
    expect(document.querySelector('[aria-current="true"]')?.textContent).toContain('(current)');
  });

  it('finds organizations regardless of case and accents', async () => {
    const { names, activeName, open, type } = await render();
    await open();

    type('MULLER');

    expect(names()).toEqual(['Müller Bau GmbH']);
    expect(activeName()).toBe('Müller Bau GmbH');
    expect(document.querySelector('[role="status"]')?.textContent?.trim()).toBe(
      '1 organization found',
    );
  });

  it("finds organizations whatever the browser's language", async () => {
    const { names, open, type } = await render();
    // A Turkish browser lowercases "I" to a dotless "ı".
    const turkish = vi.spyOn(String.prototype, 'toLocaleLowerCase').mockImplementation(function (
      this: string,
    ) {
      return this.replace(/I/g, 'ı').toLowerCase();
    });
    await open();

    type('BÄCKEREI');

    expect(names()).toEqual(['Bäckerei Schmidt']);
    turkish.mockRestore();
  });

  it('says so when nothing matches', async () => {
    const { names, open, type } = await render();
    await open();

    type('zzz');

    expect(names()).toEqual([]);
    expect(document.querySelector('[role="status"]')?.textContent?.trim()).toBe('Nothing found.');
  });

  it('moves with the arrow keys and picks with Enter', async () => {
    const { fixture, activeName, open, press, search } = await render();
    await open();

    press('ArrowDown');
    press('ArrowDown');
    press('ArrowUp');
    expect(activeName()).toBe('Muster GmbH');
    expect(
      document.getElementById(search().getAttribute('aria-activedescendant')!)?.classList,
    ).toContain('outline-accent');
    expect(document.querySelector('[aria-selected="true"] .break-words')?.textContent).toBe(
      'Muster GmbH',
    );
    // Kept in view in a long list.
    expect(scrolled.at(-1)?.querySelector('.break-words')?.textContent).toBe('Muster GmbH');
    press('Enter');

    expect(fixture.componentInstance.picked?.id).toBe('org-1');
    expect(document.querySelector<HTMLElement>('ui-popover')?.classList).toContain('hidden');
  });

  it('leaves Enter to an input method while it composes', async () => {
    const { fixture, open, press, search } = await render();
    await open();
    press('ArrowDown');

    search().dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }),
    );
    fixture.detectChanges();
    expect(fixture.componentInstance.picked).toBeNull();

    press('Enter');
    expect(fixture.componentInstance.picked?.id).toBe('org-1');
  });

  it('closes without a switch when the current organization is picked', async () => {
    const { fixture, open } = await render();
    await open();

    document.querySelector<HTMLElement>('[role="option"][aria-current="true"]')!.click();
    fixture.detectChanges();

    expect(fixture.componentInstance.picked).toBeNull();
    expect(document.querySelector<HTMLElement>('ui-popover')?.classList).toContain('hidden');
  });

  it('offers to create an organization and returns focus to the card', async () => {
    const { fixture, card, open } = await render();
    vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    await open();
    const create = document.querySelector<HTMLAnchorElement>('ui-popover a')!;
    expect(create.getAttribute('href')).toBe('/organizations/new');

    create.dispatchEvent(new MouseEvent('click', { metaKey: true, cancelable: true }));
    expect(fixture.componentInstance.followed).toBe(0);

    create.click();
    fixture.detectChanges();
    expect(fixture.componentInstance.followed).toBe(1);
    expect(document.activeElement).toBe(card);
  });

  it('shortens names to two initials, skipping numbers and small words', () => {
    expect(initials('Müller Bau GmbH')).toBe('MB');
    expect(initials('1. FC Köln e. V.')).toBe('FK');
    expect(initials('rechnum')).toBe('R');
    expect(initials('42')).toBe('4');
    expect(initials('🚀')).toBe('🚀');
  });
});
