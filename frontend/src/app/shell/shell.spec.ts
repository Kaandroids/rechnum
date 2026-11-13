import { HttpTestingController } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { authPageProviders, clickButton, text, settle, signIn } from '../auth/testing';
import { Session } from '../auth/session';
import { answerSelection, organization } from '../organization/testing';
import { Shell } from './shell';

describe('Shell', () => {
  // Through the account menu as users do: open it, then choose the item in its overlay.
  function signOutFromMenu(fixture: ComponentFixture<Shell>) {
    (fixture.nativeElement as HTMLElement)
      .querySelector<HTMLButtonElement>('app-account-menu button[aria-haspopup]')!
      .click();
    fixture.detectChanges();
    document.querySelector<HTMLElement>('[role="menuitem"]')!.click();
  }

  beforeEach(() => localStorage.clear());

  async function render() {
    TestBed.configureTestingModule({ providers: authPageProviders });
    await signIn();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    const fixture = TestBed.createComponent(Shell);
    fixture.detectChanges();
    return { fixture, navigate, http: TestBed.inject(HttpTestingController) };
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

  it('signs out and goes to the login', async () => {
    const { fixture, navigate } = await render();
    vi.spyOn(TestBed.inject(Session), 'logout').mockResolvedValue();

    signOutFromMenu(fixture);
    await settle(fixture);

    expect(navigate).toHaveBeenCalledWith('/login');
  });

  it('stays and says so when signing out failed', async () => {
    const { fixture, navigate } = await render();
    vi.spyOn(TestBed.inject(Session), 'logout').mockRejectedValue(new Error('offline'));

    signOutFromMenu(fixture);
    await settle(fixture);

    expect(text(fixture)).toContain('We could not sign you out.');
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

  it('lets keyboard users skip to the page from the first stop', async () => {
    const { fixture } = await render();
    const root: HTMLElement = fixture.nativeElement;
    const first = root.querySelector('a, button')!;

    expect(first.textContent?.trim()).toBe('Skip to content');
    clickButton(fixture, 'Skip to content');

    expect(document.activeElement).toBe(root.querySelector('main'));
  });
});
