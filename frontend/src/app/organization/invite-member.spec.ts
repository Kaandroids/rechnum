import { HttpTestingController } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { UserOrganization } from '../api';
import { authPageProviders, clickButton, findButton, settle, signIn, text } from '../auth/testing';
import { InviteMember } from './invite-member';
import { Organizations } from './organizations';
import { answerSelection } from './testing';

@Component({
  imports: [InviteMember],
  template: `<app-invite-member (sent)="sent = $event" (cancelled)="cancelled = true" />`,
})
class Host {
  sent: string | null = null;
  cancelled = false;
}

describe('InviteMember', () => {
  async function render(role: UserOrganization.RoleEnum = 'OWNER') {
    TestBed.configureTestingModule({ providers: authPageProviders });
    await signIn();
    const http = TestBed.inject(HttpTestingController);
    const selected = TestBed.inject(Organizations).selectAny();
    http.expectOne('/api/organizations').flush([
      {
        id: 'org-1',
        name: 'Muster GmbH',
        role,
        permissions:
          role === 'OWNER'
            ? ['VIEW_ORGANIZATION', 'MANAGE_MEMBERS', 'MANAGE_OWNERS']
            : ['VIEW_ORGANIZATION', 'MANAGE_MEMBERS'],
      },
    ]);
    await Promise.resolve();
    answerSelection('org-1');
    await selected;
    const fixture = TestBed.createComponent(Host);
    await settle(fixture);
    const root: HTMLElement = fixture.nativeElement;
    const email = root.querySelector<HTMLInputElement>('input')!;
    const select = root.querySelector<HTMLSelectElement>('select')!;
    const type = (value: string) => {
      email.value = value;
      email.dispatchEvent(new Event('input'));
      email.dispatchEvent(new Event('blur'));
      fixture.detectChanges();
    };
    const choose = (value: string) => {
      select.value = value;
      // Browsers fire both when a choice is made.
      select.dispatchEvent(new Event('input'));
      select.dispatchEvent(new Event('change'));
      fixture.detectChanges();
    };
    const send = async () => {
      clickButton(fixture, 'Send invitation');
      await settle(fixture);
    };
    return { fixture, http, email, select, type, choose, send };
  }

  it('starts in the email field with the accountant role and says what it may do', async () => {
    const { fixture, email, select } = await render();

    expect(document.activeElement).toBe(email);
    expect(select.value).toBe('ACCOUNTANT');
    expect(text(fixture)).toContain('Work with invoices.');
  });

  it('explains the role chosen', async () => {
    const { fixture, choose } = await render();

    choose('ADMIN');

    expect(text(fixture)).toContain(
      "Change the organization's details, invite and manage members.",
    );
  });

  it('offers owners every role and others every role but owner', async () => {
    const owner = await render('OWNER');
    expect(Array.from(owner.select.options).map((o) => o.value)).toEqual([
      'OWNER',
      'ADMIN',
      'ACCOUNTANT',
      'VIEWER',
    ]);
    TestBed.resetTestingModule();

    const admin = await render('ADMIN');
    expect(Array.from(admin.select.options).map((o) => o.value)).toEqual([
      'ADMIN',
      'ACCOUNTANT',
      'VIEWER',
    ]);
  });

  it('asks for the address before sending, at the field', async () => {
    const { fixture, http, email, send } = await render();
    (fixture.nativeElement as HTMLElement).querySelector('button')!.focus();

    await send();

    expect(text(fixture)).toContain('Enter the email address of the person to invite.');
    expect(document.activeElement).toBe(email);
    http.expectNone('/api/organizations/current/invitations');
  });

  it('does not send an address that begins as a formula', async () => {
    const { fixture, http, email, send } = await render();
    email.value = '=cmd@example.com';
    email.dispatchEvent(new Event('input'));

    await send();

    expect(text(fixture)).toContain(
      'Must not begin with an equals sign (=), plus (+), minus (-) or at sign (@), also after spaces.',
    );
    http.expectNone('/api/organizations/current/invitations');
  });

  it('sends the address and the role and reports it', async () => {
    const { fixture, http, type, choose, send } = await render();
    type('lea@muster.de');
    choose('VIEWER');

    await send();
    const request = http.expectOne('/api/organizations/current/invitations');
    request.flush(null, { status: 202, statusText: 'Accepted' });
    await settle(fixture);

    expect(request.request.body).toEqual({ email: 'lea@muster.de', role: 'VIEWER' });
    expect(fixture.componentInstance.sent).toBe('lea@muster.de');
  });

  it('keeps the button focusable while it sends, and sends once', async () => {
    const { fixture, http, type } = await render();
    type('lea@muster.de');
    const button = findButton(fixture, 'Send invitation')!;
    button.focus();

    button.click();
    await settle(fixture);
    button.click();
    await settle(fixture);

    expect(button.disabled).toBe(false);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(button);
    http.expectOne('/api/organizations/current/invitations');
  });

  it('says so at the field when the person is a member already, until the address changes', async () => {
    const { fixture, http, email, type, send } = await render();
    type('anna@muster.de');

    // As after a click on the button.
    (fixture.nativeElement as HTMLElement).querySelector('button')!.focus();
    await send();
    http
      .expectOne('/api/organizations/current/invitations')
      .flush(null, { status: 409, statusText: 'Conflict' });
    await settle(fixture);
    expect(text(fixture)).toContain('This person is already a member of the organization.');
    expect(fixture.componentInstance.sent).toBeNull();
    expect(document.activeElement).toBe(email);

    type('ANNA@muster.de');
    expect(text(fixture)).toContain('already a member');
    type('lea@muster.de');
    expect(text(fixture)).not.toContain('already a member');
  });

  it('reloads the rights when refused and says what may have caused it', async () => {
    const { fixture, http, type, send } = await render();
    type('lea@muster.de');

    await send();
    http
      .expectOne('/api/organizations/current/invitations')
      .flush(null, { status: 403, statusText: 'Forbidden' });
    await settle();
    http.expectOne('/api/organizations').flush([
      {
        id: 'org-1',
        name: 'Muster GmbH',
        role: 'OWNER',
        permissions: ['VIEW_ORGANIZATION', 'MANAGE_MEMBERS', 'MANAGE_OWNERS'],
      },
    ]);
    await settle(fixture);

    expect(text(fixture)).toContain(
      'You may not invite with this role, or this address has an open invitation with a role you may not change.',
    );
  });

  it('falls back to the accountant role when the chosen one is no longer offered', async () => {
    const { fixture, http, select, choose } = await render();
    choose('OWNER');

    const reload = TestBed.inject(Organizations).selectAny();
    http.expectOne('/api/organizations').flush([
      {
        id: 'org-1',
        name: 'Muster GmbH',
        role: 'ADMIN',
        permissions: ['VIEW_ORGANIZATION', 'MANAGE_MEMBERS'],
      },
    ]);
    await reload;
    await settle(fixture);

    expect(Array.from(select.options).map((o) => o.value)).not.toContain('OWNER');
    expect(select.value).toBe('ACCOUNTANT');
  });

  it('can be cancelled', async () => {
    const { fixture } = await render();

    clickButton(fixture, 'Cancel');

    expect(fixture.componentInstance.cancelled).toBe(true);
  });
});
