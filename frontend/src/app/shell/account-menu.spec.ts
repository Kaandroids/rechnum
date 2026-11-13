import { HttpTestingController } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Account } from '../auth/account';
import { authPageProviders, signIn } from '../auth/testing';
import { AccountMenu } from './account-menu';

@Component({
  imports: [AccountMenu],
  template: `<app-account-menu (signOut)="signedOut = true" />`,
})
class Host {
  signedOut = false;
}

describe('AccountMenu', () => {
  async function render(email?: string) {
    TestBed.configureTestingModule({ providers: authPageProviders });
    await signIn();
    if (email) {
      const load = TestBed.inject(Account).load();
      TestBed.inject(HttpTestingController).expectOne('/api/account').flush({ email });
      await load;
    }
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const trigger = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(
      'button[aria-haspopup]',
    )!;
    return { fixture, trigger };
  }

  it('shows the email address with its first letter as avatar', async () => {
    const { trigger } = await render('anna@muster-gmbh.de');

    expect(trigger.querySelector('[aria-hidden="true"]')?.textContent).toBe('A');
    expect(trigger.textContent).toContain('anna@muster-gmbh.de');
  });

  it('still opens the menu when the account could not be loaded', async () => {
    const { trigger } = await render();

    expect(trigger.textContent?.trim()).toBe('Account');
  });

  it('signs out from the menu', async () => {
    const { fixture, trigger } = await render('anna@muster-gmbh.de');

    trigger.click();
    fixture.detectChanges();
    // The open menu sits in an overlay, outside the component.
    const signOut = document.querySelector<HTMLElement>('[role="menuitem"]')!;
    expect(signOut.textContent?.trim()).toBe('Sign out');
    signOut.click();
    fixture.detectChanges();

    expect(fixture.componentInstance.signedOut).toBe(true);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });
});
