import { MediaMatcher } from '@angular/cdk/layout';
import { HttpTestingController } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { accessToken, authPageProviders, clickButton, text, settle, signIn } from '../auth/testing';
import { Session } from '../auth/session';
import { answerSelection, organization } from '../organization/testing';
import { Organizations } from '../organization/organizations';
import { UploadsUnderWay } from '../document/uploads-under-way';
import { Shell } from './shell';

/** A screen of a given width, answering min-width queries in rem as the browser would. */
class FakeScreen {
  private readonly lists: {
    query: string;
    matches: boolean;
    listeners: ((list: unknown) => void)[];
  }[] = [];

  constructor(private width: number) {}

  matchMedia(query: string) {
    const list = { query, matches: this.fits(query), listeners: [] as ((l: unknown) => void)[] };
    this.lists.push(list);
    return {
      get matches() {
        return list.matches;
      },
      media: query,
      addListener: (listener: (l: unknown) => void) => list.listeners.push(listener),
      removeListener: (listener: (l: unknown) => void) => {
        const index = list.listeners.indexOf(listener);
        if (index >= 0) {
          list.listeners.splice(index, 1);
        }
      },
    };
  }

  resize(width: number) {
    this.width = width;
    for (const list of this.lists) {
      list.matches = this.fits(list.query);
      list.listeners.forEach((listener) => listener(list));
    }
  }

  private fits(query: string) {
    const rem = Number(/min-width: ([\d.]+)rem/.exec(query)?.[1]);
    return this.width >= rem * 16;
  }
}

describe('Shell', () => {
  // Through the account menu as users do: open it, then choose the item in its overlay.
  function signOutFromMenu(fixture: ComponentFixture<Shell>) {
    (fixture.nativeElement as HTMLElement)
      .querySelector<HTMLButtonElement>('app-account-menu button[aria-haspopup]')!
      .click();
    fixture.detectChanges();
    document.querySelector<HTMLElement>('[role="menuitem"]')!.click();
  }

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    // jsdom does no layout, so it has no scrollIntoView; the organization switcher calls it.
    Element.prototype.scrollIntoView = () => undefined;
  });

  async function render(width = 1440) {
    const screen = new FakeScreen(width);
    TestBed.configureTestingModule({
      providers: [...authPageProviders, { provide: MediaMatcher, useValue: screen }],
    });
    await signIn();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    const fixture = TestBed.createComponent(Shell);
    fixture.detectChanges();
    return { fixture, navigate, screen, http: TestBed.inject(HttpTestingController) };
  }

  it('works in the first organization of the user', async () => {
    const { fixture, http } = await render();

    http
      .expectOne('/api/organizations')
      .flush([organization('org-1', 'Muster GmbH'), organization('org-2', 'Zeta AG')]);
    await settle(fixture);
    answerSelection('org-1');
    await settle(fixture);

    expect(TestBed.inject(Session).organizationId()).toBe('org-1');
    expect(text(fixture)).toContain('Muster GmbH');
  });

  it('sends a user without an organization to create one', async () => {
    const { fixture, http, navigate } = await render();

    http.expectOne('/api/organizations').flush([]);
    await settle(fixture);

    expect(navigate).toHaveBeenCalledWith('/organizations/new');
  });

  it('stays where the user went while the organizations were loading', async () => {
    const { fixture, http, navigate } = await render();

    fixture.destroy();
    http.expectOne('/api/organizations').flush([]);
    await settle();

    expect(navigate).not.toHaveBeenCalled();
  });

  it('offers to try again when the organizations could not be loaded', async () => {
    const { fixture, http } = await render();
    http.expectOne('/api/organizations').flush(null, { status: 503, statusText: 'Unavailable' });
    await settle(fixture);
    expect(text(fixture)).toContain('We could not load your organizations.');

    clickButton(fixture, 'Try again');
    http.expectOne('/api/organizations').flush([organization('org-1', 'Muster GmbH')]);
    await settle(fixture);
    answerSelection('org-1');
    await settle(fixture);

    expect(text(fixture)).not.toContain('We could not load your organizations.');
    expect(text(fixture)).toContain('Muster GmbH');
  });

  it('works in another organization when the user was removed from the selected one', async () => {
    const { fixture, http } = await render();
    http
      .expectOne('/api/organizations')
      .flush([organization('org-1', 'Muster GmbH'), organization('org-2', 'Zeta AG')]);
    await settle(fixture);
    answerSelection('org-1');
    await settle(fixture);

    const refresh = TestBed.inject(Session).refresh();
    await Promise.resolve();
    http.expectOne('/api/auth/refresh').flush(null, { status: 403, statusText: 'Forbidden' });
    await Promise.resolve();
    await Promise.resolve();
    http.expectOne('/api/auth/refresh').flush({ accessToken: 'access-2', expiresIn: 900 });
    await refresh;
    fixture.detectChanges();
    http.expectOne('/api/organizations').flush([organization('org-2', 'Zeta AG')]);
    await settle(fixture);
    answerSelection('org-2');
    await settle(fixture);

    expect(text(fixture)).toContain('Zeta AG');
  });

  it('works in another organization after leaving one, without saying access was lost', async () => {
    const { fixture, http } = await render();
    http
      .expectOne('/api/organizations')
      .flush([organization('org-1', 'Muster GmbH'), organization('org-2', 'Zeta AG')]);
    await settle(fixture);
    answerSelection('org-1');
    await settle(fixture);

    const left = TestBed.inject(Organizations).leaveCurrent();
    http
      .expectOne({ method: 'POST', url: '/api/organizations/current/leave' })
      .flush(null, { status: 204, statusText: 'No Content' });
    await settle(fixture);
    http.expectOne('/api/auth/refresh').flush({ accessToken: 'access-2', expiresIn: 900 });
    await left;
    await settle(fixture);
    http.expectOne('/api/organizations').flush([organization('org-2', 'Zeta AG')]);
    await settle(fixture);
    answerSelection('org-2');
    await settle(fixture);

    expect(text(fixture)).toContain('Zeta AG');
    expect(text(fixture)).not.toContain('You no longer have access');
  });

  it('offers to create an organization after leaving the last one', async () => {
    const { fixture, http, navigate } = await render();
    http.expectOne('/api/organizations').flush([organization('org-1', 'Muster GmbH')]);
    await settle(fixture);
    answerSelection('org-1');
    await settle(fixture);

    const left = TestBed.inject(Organizations).leaveCurrent();
    http
      .expectOne({ method: 'POST', url: '/api/organizations/current/leave' })
      .flush(null, { status: 204, statusText: 'No Content' });
    await settle(fixture);
    http.expectOne('/api/auth/refresh').flush({ accessToken: 'access-2', expiresIn: 900 });
    await left;
    await settle(fixture);
    http.expectOne('/api/organizations').flush([]);
    await settle(fixture);

    expect(navigate).toHaveBeenCalledWith('/organizations/new');
  });

  it('signs out and goes to the login', async () => {
    const { fixture, navigate } = await render();
    vi.spyOn(TestBed.inject(Session), 'logout').mockResolvedValue();

    signOutFromMenu(fixture);
    await settle(fixture);

    expect(navigate).toHaveBeenCalledWith('/login');
  });

  it('forgets the recently opened organizations when the user signs out', async () => {
    localStorage.setItem(
      'rechnum.recent-organizations',
      JSON.stringify({ user: 'user-1', ids: ['org-1'] }),
    );
    const { fixture } = await render();
    vi.spyOn(TestBed.inject(Session), 'logout').mockResolvedValue();

    signOutFromMenu(fixture);
    await settle(fixture);

    expect(localStorage.getItem('rechnum.recent-organizations')).toBeNull();
    expect(TestBed.inject(Organizations).recent()).toEqual([]);
  });

  it('stays and says so when signing out failed', async () => {
    localStorage.setItem(
      'rechnum.recent-organizations',
      JSON.stringify({ user: 'user-1', ids: ['org-1'] }),
    );
    const { fixture, navigate } = await render();
    vi.spyOn(TestBed.inject(Session), 'logout').mockRejectedValue(new Error('offline'));

    signOutFromMenu(fixture);
    await settle(fixture);

    expect(text(fixture)).toContain('We could not sign you out.');
    // Still signed in, so the user keeps their recently opened organizations.
    expect(localStorage.getItem('rechnum.recent-organizations')).not.toBeNull();
    expect(navigate).not.toHaveBeenCalled();
  });

  describe('sidebar', () => {
    const railButton = (fixture: { nativeElement: HTMLElement }) =>
      fixture.nativeElement.querySelector<HTMLButtonElement>('app-sidebar button')!;
    const sidebar = (fixture: { nativeElement: HTMLElement }) =>
      fixture.nativeElement.querySelector('app-sidebar')!;

    it('collapses with its button and remembers the choice', async () => {
      const { fixture } = await render();
      expect(railButton(fixture).getAttribute('aria-label')).toBe('Collapse sidebar');

      railButton(fixture).click();
      fixture.detectChanges();

      expect(sidebar(fixture).classList).toContain('w-18');
      expect(railButton(fixture).getAttribute('aria-label')).toBe('Expand sidebar');
      expect(localStorage.getItem('rechnum.sidebar-collapsed')).toBe('true');
    });

    it('starts collapsed when it was collapsed before', async () => {
      localStorage.setItem('rechnum.sidebar-collapsed', 'true');
      const { fixture } = await render();

      expect(sidebar(fixture).classList).toContain('w-18');
    });

    it('collapses and expands with the keyboard shortcut', async () => {
      const { fixture } = await render();
      const press = (keys: KeyboardEventInit = {}) => {
        const event = new KeyboardEvent('keydown', {
          key: '\\',
          ctrlKey: true,
          cancelable: true,
          ...keys,
        });
        document.dispatchEvent(event);
        fixture.detectChanges();
        return event;
      };

      expect(press().defaultPrevented).toBe(true);
      expect(sidebar(fixture).classList).toContain('w-18');
      press();
      expect(sidebar(fixture).classList).toContain('w-58');
    });

    it('leaves AltGr alone, which types a backslash on German keyboards', async () => {
      const { fixture } = await render();
      const altGr = new KeyboardEvent('keydown', {
        key: '\\',
        ctrlKey: true,
        altKey: true,
        cancelable: true,
      });

      document.dispatchEvent(altGr);
      fixture.detectChanges();

      expect(altGr.defaultPrevented).toBe(false);
      expect(sidebar(fixture).classList).toContain('w-58');
    });

    it('starts collapsed on a medium screen until the user chooses', async () => {
      const medium = await render(1100);
      expect(sidebar(medium.fixture).classList).toContain('w-18');
      TestBed.resetTestingModule();

      localStorage.setItem('rechnum.sidebar-collapsed', 'false');
      const chosen = await render(1100);
      expect(sidebar(chosen.fixture).classList).toContain('w-58');
    });

    it('follows the width until the user chooses', async () => {
      const { fixture, screen } = await render(1100);

      screen.resize(1440);
      await new Promise((resolve) => setTimeout(resolve));
      fixture.detectChanges();

      expect(sidebar(fixture).classList).toContain('w-58');
    });

    it('ignores the shortcut where the sidebar is hidden', async () => {
      const { fixture } = await render(390);
      const event = new KeyboardEvent('keydown', { key: '\\', ctrlKey: true, cancelable: true });

      document.dispatchEvent(event);
      fixture.detectChanges();

      expect(event.defaultPrevented).toBe(false);
      expect(localStorage.getItem('rechnum.sidebar-collapsed')).toBeNull();
    });

    it('ignores the shortcut while a key repeats or a page handled it', async () => {
      const { fixture } = await render();
      const repeated = new KeyboardEvent('keydown', { key: '\\', ctrlKey: true, repeat: true });
      const handled = new KeyboardEvent('keydown', { key: '\\', ctrlKey: true, cancelable: true });
      handled.preventDefault();

      document.dispatchEvent(repeated);
      document.dispatchEvent(handled);
      fixture.detectChanges();

      expect(sidebar(fixture).classList).toContain('w-58');
    });
  });

  describe('drawer', () => {
    const menuButton = (fixture: ComponentFixture<Shell>) =>
      (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(
        'header button[aria-haspopup="dialog"]',
      )!;
    const drawer = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Menu"]');

    async function open(width = 390) {
      const rendered = await render(width);
      menuButton(rendered.fixture).click();
      rendered.fixture.detectChanges();
      return rendered;
    }

    it('opens the areas from the menu button', async () => {
      const { fixture } = await open();

      expect(menuButton(fixture).getAttribute('aria-expanded')).toBe('true');
      expect(drawer()?.getAttribute('aria-label')).toBe('Menu');
      expect(document.activeElement?.getAttribute('aria-label')).toBe('Close menu');
      expect(drawer()?.querySelector('app-sidebar a')?.textContent?.trim()).toBe('Overview');
      // Always open in the drawer: no fold button.
      expect(drawer()?.querySelector('[aria-keyshortcuts]')).toBeNull();
    });

    it('closes when the user follows a link', async () => {
      const { fixture } = await open();

      drawer()!.querySelector<HTMLAnchorElement>('app-sidebar a')!.click();
      fixture.detectChanges();

      expect(drawer()).toBeNull();
      expect(menuButton(fixture).getAttribute('aria-expanded')).toBe('false');
    });

    it('names the organization, which phones leave out of the header', async () => {
      const { fixture, http } = await render(390);
      http.expectOne('/api/organizations').flush([organization('org-1', 'Muster GmbH')]);
      await settle(fixture);
      answerSelection('org-1');
      await settle(fixture);

      menuButton(fixture).click();
      fixture.detectChanges();

      expect(drawer()?.textContent).toContain('Muster GmbH');
    });

    it('stays open when the logo opens in a new tab', async () => {
      const { fixture } = await open();
      const logo = drawer()!.querySelector<HTMLAnchorElement>('a[aria-label="rechnum"]')!;

      logo.dispatchEvent(new MouseEvent('click', { metaKey: true, cancelable: true }));
      fixture.detectChanges();
      expect(drawer()).not.toBeNull();

      logo.click();
      fixture.detectChanges();
      expect(drawer()).toBeNull();
    });

    it('closes with its close button', async () => {
      const { fixture } = await open();

      drawer()!.querySelector<HTMLButtonElement>('button[aria-label="Close menu"]')!.click();
      fixture.detectChanges();

      expect(drawer()).toBeNull();
    });

    it('closes when the screen grows to show the sidebar', async () => {
      const { fixture, screen } = await open();

      screen.resize(1440);
      await new Promise((resolve) => setTimeout(resolve));
      fixture.detectChanges();

      expect(drawer()).toBeNull();
      // The menu button is hidden on a large screen.
      expect(document.activeElement).toBe(fixture.nativeElement.querySelector('main'));
    });

    it('closes when the shell goes, e.g. when the session ends', async () => {
      const { fixture } = await open();

      fixture.destroy();

      expect(drawer()).toBeNull();
    });
  });

  describe('switching organizations', () => {
    async function inMuster(width = 1440) {
      const rendered = await render(width);
      rendered.http
        .expectOne('/api/organizations')
        .flush([organization('org-1', 'Muster GmbH'), organization('org-2', 'Zeta AG')]);
      await settle(rendered.fixture);
      answerSelection('org-1');
      await settle(rendered.fixture);
      return rendered;
    }

    function pick(fixture: ComponentFixture<Shell>, name: string) {
      (fixture.nativeElement as HTMLElement)
        .querySelector<HTMLButtonElement>('header app-organization-switcher button')!
        .click();
      fixture.detectChanges();
      Array.from(document.querySelectorAll<HTMLElement>('[role="option"]'))
        .find((item) => item.textContent?.includes(name) && !item.closest('ui-popover.hidden'))!
        .click();
      fixture.detectChanges();
    }

    const outlet = (fixture: ComponentFixture<Shell>) =>
      (fixture.nativeElement as HTMLElement).querySelector('main router-outlet');

    it('works in the picked organization and starts the page anew', async () => {
      const { fixture } = await inMuster();
      const before = outlet(fixture);

      pick(fixture, 'Zeta AG');
      answerSelection('org-2');
      await settle(fixture);

      expect(TestBed.inject(Session).organizationId()).toBe('org-2');
      expect(outlet(fixture)).not.toBeNull();
      expect(outlet(fixture)).not.toBe(before);
    });

    // The upload page starts anew too: files still to upload would be dropped.
    it('asks before a switch drops files still to upload, and stays if the member wants', async () => {
      const { fixture, http } = await inMuster();
      TestBed.inject(UploadsUnderWay).watch(signal([{ name: 'a.pdf', detail: 'Waiting…' }]));

      pick(fixture, 'Zeta AG');
      await settle(fixture);
      const warning = document.querySelector('[role="alertdialog"]')!;
      expect(warning.textContent).toContain(
        'If you switch to “Zeta AG” now, it will not be uploaded.',
      );
      Array.from(warning.querySelectorAll('button'))
        .find((button) => button.textContent?.trim() === 'Keep uploading')!
        .click();
      await settle(fixture);

      http.expectNone('/api/auth/organization');
      expect(TestBed.inject(Session).organizationId()).toBe('org-1');
      TestBed.inject(UploadsUnderWay).watch(null);
    });

    it('asks again after a switch the member went on with failed', async () => {
      const { fixture, http } = await inMuster();
      TestBed.inject(UploadsUnderWay).watch(signal([{ name: 'a.pdf', detail: 'Waiting…' }]));

      pick(fixture, 'Zeta AG');
      await settle(fixture);
      Array.from(document.querySelectorAll('[role="alertdialog"] button'))
        .find((button) => button.textContent?.trim() === 'Switch anyway')!
        .dispatchEvent(new Event('click'));
      await settle(fixture);
      http
        .expectOne('/api/auth/organization')
        .flush(null, { status: 503, statusText: 'Unavailable' });
      await settle(fixture);

      // Still on the page, still uploading: the next switch asks again.
      pick(fixture, 'Zeta AG');
      await settle(fixture);
      expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
      TestBed.inject(UploadsUnderWay).watch(null);
    });

    it('drops the answer when the organization changed while it was asked', async () => {
      const { fixture, http } = await inMuster();
      TestBed.inject(UploadsUnderWay).watch(signal([{ name: 'a.pdf', detail: 'Waiting…' }]));

      pick(fixture, 'Zeta AG');
      await settle(fixture);
      // Such as the app moving on after the membership was lost.
      const moved = TestBed.inject(Session).selectOrganization('org-2');
      answerSelection('org-2');
      await moved;
      Array.from(document.querySelectorAll('[role="alertdialog"] button'))
        .find((button) => button.textContent?.trim() === 'Switch anyway')!
        .dispatchEvent(new Event('click'));
      await settle(fixture);

      http.expectNone('/api/auth/organization');
      TestBed.inject(UploadsUnderWay).watch(null);
    });

    // The question belongs to the session it was asked in.
    it('closes the question and switches nothing when the session ends meanwhile', async () => {
      const { fixture, http } = await inMuster();
      TestBed.inject(UploadsUnderWay).watch(signal([{ name: 'a.pdf', detail: 'Waiting…' }]));

      pick(fixture, 'Zeta AG');
      await settle(fixture);
      TestBed.inject(Session).end();

      // At once: the login page may replace the shell before the next change detection.
      expect(document.querySelector('[role="alertdialog"]')).toBeNull();
      await settle(fixture);
      http.expectNone('/api/auth/organization');
      TestBed.inject(UploadsUnderWay).watch(null);
    });

    it('stays and says so when the switch failed', async () => {
      const { fixture, http } = await inMuster();

      pick(fixture, 'Zeta AG');
      http
        .expectOne('/api/auth/organization')
        .flush(null, { status: 503, statusText: 'Unavailable' });
      await settle(fixture);

      expect(text(fixture)).toContain('We could not switch to Zeta AG. Please try again.');
      expect(TestBed.inject(Session).organizationId()).toBe('org-1');
    });

    it('takes one switch at a time and keeps the card enabled for focus', async () => {
      const { fixture, http } = await inMuster();

      pick(fixture, 'Zeta AG');
      pick(fixture, 'Zeta AG');

      expect(
        (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(
          'header app-organization-switcher button',
        )!.disabled,
      ).toBe(false);
      http.expectOne('/api/auth/organization');
    });

    it('lists the organizations anew when the user lost access to the picked one', async () => {
      const { fixture, http } = await inMuster();

      pick(fixture, 'Zeta AG');
      http
        .expectOne('/api/auth/organization')
        .flush(null, { status: 403, statusText: 'Forbidden' });
      await settle(fixture);
      http.expectOne('/api/organizations').flush([organization('org-1', 'Muster GmbH')]);
      await settle(fixture);

      expect(text(fixture)).toContain('You no longer have access to Zeta AG.');
      expect(TestBed.inject(Organizations).all()).toHaveLength(1);
    });

    it('closes the drawer after a failed switch, so the alert shows', async () => {
      const { fixture, http } = await inMuster(390);
      (fixture.nativeElement as HTMLElement)
        .querySelector<HTMLButtonElement>('header button[aria-haspopup="dialog"]')!
        .click();
      fixture.detectChanges();
      document
        .querySelector<HTMLButtonElement>(
          '[role="dialog"][aria-label="Menu"] app-organization-switcher button',
        )!
        .click();
      fixture.detectChanges();
      // The drawer's panel, the open one; jsdom has no popover, so it opens outside the drawer.
      Array.from(document.querySelectorAll<HTMLElement>('[role="option"]'))
        .find(
          (item) => item.textContent?.includes('Zeta AG') && !item.closest('ui-popover.hidden'),
        )!
        .click();

      http
        .expectOne('/api/auth/organization')
        .flush(null, { status: 503, statusText: 'Unavailable' });
      await settle(fixture);

      expect(document.querySelector('[role="dialog"][aria-label="Menu"]')).toBeNull();
      expect(text(fixture)).toContain('We could not switch to Zeta AG.');
    });

    it('closes the drawer when the user goes to create an organization', async () => {
      const { fixture } = await inMuster(390);
      (fixture.nativeElement as HTMLElement)
        .querySelector<HTMLButtonElement>('header button[aria-haspopup="dialog"]')!
        .click();
      fixture.detectChanges();
      document
        .querySelector<HTMLButtonElement>(
          '[role="dialog"][aria-label="Menu"] app-organization-switcher button',
        )!
        .click();
      await settle(fixture);

      Array.from(document.querySelectorAll<HTMLAnchorElement>('ui-popover a'))
        .find((link) => !link.closest('ui-popover.hidden'))!
        .click();
      fixture.detectChanges();

      expect(document.querySelector('[role="dialog"][aria-label="Menu"]')).toBeNull();
    });

    it('lists all organizations when only a new one is known, e.g. after a reload', async () => {
      TestBed.configureTestingModule({
        providers: [
          ...authPageProviders,
          { provide: MediaMatcher, useValue: new FakeScreen(1440) },
        ],
      });
      await signIn();
      const http = TestBed.inject(HttpTestingController);
      const created = TestBed.inject(Organizations).create({ name: 'Zeta AG' });
      http.expectOne('/api/organizations').flush(organization('org-2', 'Zeta AG'));
      await created;
      const selection = TestBed.inject(Session).selectOrganization('org-2');
      answerSelection('org-2');
      await selection;

      const fixture = TestBed.createComponent(Shell);
      fixture.detectChanges();
      http
        .expectOne('/api/organizations')
        .flush([organization('org-1', 'Muster GmbH'), organization('org-2', 'Zeta AG')]);
      await settle(fixture);

      expect(TestBed.inject(Organizations).all()).toHaveLength(2);
      expect(TestBed.inject(Session).organizationId()).toBe('org-2');
    });

    it('offers to try again when the full list could not be loaded', async () => {
      TestBed.configureTestingModule({
        providers: [
          ...authPageProviders,
          { provide: MediaMatcher, useValue: new FakeScreen(1440) },
        ],
      });
      await signIn();
      const http = TestBed.inject(HttpTestingController);
      const created = TestBed.inject(Organizations).create({ name: 'Zeta AG' });
      http.expectOne('/api/organizations').flush(organization('org-2', 'Zeta AG'));
      await created;
      const selection = TestBed.inject(Session).selectOrganization('org-2');
      answerSelection('org-2');
      await selection;

      const fixture = TestBed.createComponent(Shell);
      fixture.detectChanges();
      http.expectOne('/api/organizations').flush(null, { status: 503, statusText: 'Unavailable' });
      await settle(fixture);

      expect(text(fixture)).toContain('We could not load your organizations.');
    });
  });

  it('says so when a reload finds the organization of the tab refused, until the user moves on', async () => {
    // A reload in a tab that worked in org-1, from which the user was removed meanwhile.
    localStorage.setItem('rechnum.had-session', '1');
    sessionStorage.setItem(
      'rechnum.organization',
      JSON.stringify({ user: 'user-1', organizationId: 'org-1' }),
    );
    TestBed.configureTestingModule({
      providers: [...authPageProviders, { provide: MediaMatcher, useValue: new FakeScreen(1440) }],
    });
    const http = TestBed.inject(HttpTestingController);
    const restore = TestBed.inject(Session).restore();
    await Promise.resolve();
    http.expectOne('/api/auth/refresh').flush(null, { status: 403, statusText: 'Forbidden' });
    await Promise.resolve();
    await Promise.resolve();
    http
      .expectOne('/api/auth/refresh')
      .flush({ accessToken: accessToken('user-1'), expiresIn: 900 });
    await restore;
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);

    const fixture = TestBed.createComponent(Shell);
    fixture.detectChanges();
    http.expectOne('/api/organizations').flush([organization('org-2', 'Zeta AG')]);
    await settle(fixture);
    answerSelection('org-2');
    await settle(fixture);

    expect(text(fixture)).toContain(
      'You no longer have access to the organization this tab worked in. You are now working in Zeta AG.',
    );
    // At the top of the page, next to the notice, rather than lost with the old page.
    expect(document.activeElement).toBe(
      (fixture.nativeElement as HTMLElement).querySelector('main'),
    );

    navigate.mockRestore();
    await TestBed.inject(Router)
      .navigateByUrl('/elsewhere')
      .catch(() => undefined);
    await settle(fixture);
    expect(text(fixture)).not.toContain('You no longer have access');
  });

  it('still says so when the replacement could only be selected on a second try', async () => {
    // A reload in a tab that worked in org-1, from which the user was removed meanwhile.
    localStorage.setItem('rechnum.had-session', '1');
    sessionStorage.setItem(
      'rechnum.organization',
      JSON.stringify({ user: 'user-1', organizationId: 'org-1' }),
    );
    TestBed.configureTestingModule({
      providers: [...authPageProviders, { provide: MediaMatcher, useValue: new FakeScreen(1440) }],
    });
    const http = TestBed.inject(HttpTestingController);
    const restore = TestBed.inject(Session).restore();
    await Promise.resolve();
    http.expectOne('/api/auth/refresh').flush(null, { status: 403, statusText: 'Forbidden' });
    await Promise.resolve();
    await Promise.resolve();
    http
      .expectOne('/api/auth/refresh')
      .flush({ accessToken: accessToken('user-1'), expiresIn: 900 });
    await restore;
    vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);

    const fixture = TestBed.createComponent(Shell);
    fixture.detectChanges();
    http.expectOne('/api/organizations').flush(null, { status: 503, statusText: 'Unavailable' });
    await settle(fixture);
    clickButton(fixture, 'Try again');
    http.expectOne('/api/organizations').flush([organization('org-2', 'Zeta AG')]);
    await settle(fixture);
    answerSelection('org-2');
    await settle(fixture);

    expect(text(fixture)).toContain(
      'You no longer have access to the organization this tab worked in. You are now working in Zeta AG.',
    );
  });

  it('lets keyboard users skip to the page from the first stop', async () => {
    const { fixture } = await render();
    const root: HTMLElement = fixture.nativeElement;
    const first = root.querySelector('a, button')!;

    expect(first.textContent?.trim()).toBe('Skip to content');
    clickButton(fixture, 'Skip to content');

    expect(document.activeElement).toBe(root.querySelector('main'));
  });
});
