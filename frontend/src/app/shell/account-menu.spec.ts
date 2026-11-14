import { HttpTestingController } from '@angular/common/http/testing';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { authPageProviders, settle, signIn } from '../auth/testing';
import { AccountMenu } from './account-menu';

@Component({
  imports: [AccountMenu],
  template: `<app-account-menu [signingOut]="signingOut()" (signOut)="signedOut = true" />`,
})
class Host {
  readonly signingOut = signal(false);
  signedOut = false;
}

describe('AccountMenu', () => {
  async function render(answer: (request: ReturnType<HttpTestingController['expectOne']>) => void) {
    TestBed.configureTestingModule({ providers: authPageProviders });
    await signIn();
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    answer(TestBed.inject(HttpTestingController).expectOne('/api/account'));
    await settle(fixture);
    const trigger = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(
      'button[aria-haspopup]',
    )!;
    // The open menu sits in an overlay, outside the component.
    const signOutItem = () => document.querySelector<HTMLElement>('[role="menuitem"]')!;
    const open = () => {
      trigger.click();
      fixture.detectChanges();
    };
    return { fixture, trigger, signOutItem, open };
  }

  it('shows the name with its initials, and the email address in the menu', async () => {
    const { trigger, open } = await render((request) =>
      request.flush({ email: 'anna@muster-gmbh.de', firstName: 'Anna', lastName: 'Neumann' }),
    );

    expect(trigger.querySelector('[aria-hidden="true"]')?.textContent).toBe('AN');
    // Screen readers hear the address with the name; the eye sees it in the open menu.
    expect(trigger.textContent?.replace(/\s+/g, ' ').trim()).toBe(
      'ANAnna Neumann (anna@muster-gmbh.de)',
    );
    expect(trigger.querySelector('.sr-only')?.textContent).toBe('(anna@muster-gmbh.de)');
    open();
    const header = document.querySelector('[role="menu"] [aria-hidden="true"]');
    expect(header?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
      'ANAnna Neumannanna@muster-gmbh.de',
    );
  });

  it('starts the name and the address at the same place in the menu', async () => {
    const { open } = await render((request) =>
      request.flush({ email: 'a@b.de', firstName: 'Anna', lastName: 'Neumann' }),
    );

    open();

    // The HTML attribute "align" right-aligns text in the browser; jsdom does not lay out.
    expect(document.querySelector('ui-menu')?.hasAttribute('align')).toBe(false);
    // A long address wraps rather than being cut, since the header is the only place it shows.
    expect(document.querySelector('ui-menu .text-muted')?.classList).toContain('break-all');
  });

  it('shows the email address with its first letter for an account without a name', async () => {
    const { trigger, open } = await render((request) =>
      request.flush({ email: 'anna@muster-gmbh.de' }),
    );

    expect(trigger.querySelector('[aria-hidden="true"]')?.textContent).toBe('A');
    expect(trigger.textContent?.replace(/\s+/g, ' ').trim()).toBe('Aanna@muster-gmbh.de');
    open();
    const header = document.querySelector('[role="menu"] [aria-hidden="true"]');
    expect(header?.textContent?.replace(/\s+/g, ' ').trim()).toBe('Aanna@muster-gmbh.de');
  });

  it('still offers to sign out when the account could not be loaded', async () => {
    const { trigger, signOutItem, open } = await render((request) =>
      request.flush(null, { status: 503, statusText: 'Unavailable' }),
    );

    expect(trigger.textContent?.trim()).toBe('Account');
    open();
    expect(signOutItem().textContent?.trim()).toBe('Sign out');
  });

  it('signs out from the menu', async () => {
    const { fixture, trigger, signOutItem, open } = await render((request) =>
      request.flush({ email: 'anna@muster-gmbh.de' }),
    );

    open();
    signOutItem().click();
    fixture.detectChanges();

    expect(fixture.componentInstance.signedOut).toBe(true);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });

  it('does not sign out twice while signing out', async () => {
    const { fixture, signOutItem, open } = await render((request) =>
      request.flush({ email: 'anna@muster-gmbh.de' }),
    );
    fixture.componentInstance.signingOut.set(true);
    fixture.detectChanges();

    open();
    signOutItem().click();

    expect(signOutItem().getAttribute('aria-disabled')).toBe('true');
    expect(fixture.componentInstance.signedOut).toBe(false);
  });
});
