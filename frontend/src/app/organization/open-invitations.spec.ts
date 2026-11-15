import { DATE_PIPE_DEFAULT_OPTIONS } from '@angular/common';
import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { OpenInvitation } from '../api';
import { authPageProviders, settle } from '../auth/testing';
import { OpenInvitations } from './open-invitations';

const LIST = '/api/organizations/current/invitations';

function invitation(id: string, email: string, expiresAt: string): OpenInvitation {
  return { id, email, role: 'ACCOUNTANT', expiresAt, createdAt: '2026-11-01T09:00:00Z' };
}

describe('OpenInvitations', () => {
  const open = invitation('inv-1', 'moritz@muster.de', '2999-11-21T12:00:00Z');
  const expired = invitation('inv-2', 'extern@beispiel.de', '2020-11-01T12:00:00Z');

  async function render(invitations: OpenInvitation[] = [open, expired]) {
    TestBed.configureTestingModule({
      providers: [
        ...authPageProviders,
        // The dates below are UTC; without this they would shift with the machine's time zone.
        { provide: DATE_PIPE_DEFAULT_OPTIONS, useValue: { timezone: 'UTC' } },
      ],
    });
    const fixture = TestBed.createComponent(OpenInvitations);
    const http = TestBed.inject(HttpTestingController);
    http.expectOne(LIST).flush(invitations);
    await settle(fixture);
    const root = fixture.nativeElement as HTMLElement;
    const rows = () =>
      Array.from(root.querySelectorAll('li')).map((row) =>
        Array.from(row.children)
          .map((cell) => cell.textContent?.replace(/\s+/g, ' ').trim())
          .join(' | '),
      );
    const button = (label: string) =>
      root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
    const notice = () => root.querySelector('[role="status"]')?.textContent?.trim();
    /** The confirmation dialog's button. */
    const confirm = (label: string) =>
      Array.from(document.querySelectorAll<HTMLButtonElement>('ui-confirm-dialog button'))
        .find((b) => b.textContent?.trim() === label)!
        .click();
    return { fixture, http, root, rows, button, notice, confirm };
  }

  it('lists who is invited with which role and until when, marking expired ones', async () => {
    const { rows, root } = await render();

    expect(rows()).toEqual([
      'moritz@muster.de | Accountant | Valid until Nov 21, 2999 | Send again Withdraw',
      'extern@beispiel.de | Accountant | Expired on Nov 1, 2020 | Renew Withdraw',
    ]);
    // Not by color alone: the tag says it in words and has its own mark.
    expect(root.querySelector('ui-status')?.textContent?.trim()).toBe('Expired on Nov 1, 2020');
  });

  it('says so when nobody is invited', async () => {
    const { root } = await render([]);

    expect(root.textContent).toContain('No open invitations.');
  });

  it('names each button with the address it acts on', async () => {
    const { button } = await render();

    expect(button('Send the invitation to moritz@muster.de again')).not.toBeNull();
    expect(button('Renew the invitation for extern@beispiel.de')).not.toBeNull();
    expect(button('Withdraw the invitation for moritz@muster.de')).not.toBeNull();
  });

  it('renews an expired invitation and shows the list as it is now', async () => {
    const { fixture, http, button, notice, rows } = await render();

    button('Renew the invitation for extern@beispiel.de').click();
    await settle(fixture);
    http
      .expectOne({ method: 'POST', url: `${LIST}/inv-2/resend` })
      .flush(null, { status: 202, statusText: 'Accepted' });
    await settle(fixture);
    http.expectOne(LIST).flush([open, { ...expired, expiresAt: '2999-11-22T12:00:00Z' }]);
    await settle(fixture);

    expect(notice()).toBe('We have sent the invitation to extern@beispiel.de again.');
    expect(rows()[1]).toContain('Valid until Nov 22, 2999 | Send again');
  });

  it('sends once, however often the button is pressed', async () => {
    const { fixture, http, button } = await render();

    button('Send the invitation to moritz@muster.de again').click();
    button('Send the invitation to moritz@muster.de again').click();
    await settle(fixture);

    expect(http.match({ method: 'POST', url: `${LIST}/inv-1/resend` })).toHaveLength(1);
  });

  it('withdraws after asking and moves focus to the section, as the row goes', async () => {
    const { fixture, http, button, notice, rows, confirm } = await render();
    button('Withdraw the invitation for moritz@muster.de').focus();

    button('Withdraw the invitation for moritz@muster.de').click();
    await settle(fixture);
    expect(document.querySelector('ui-confirm-dialog')?.textContent).toContain(
      'The link stops working. To join later, moritz@muster.de needs a new invitation.',
    );
    http.expectNone({ method: 'DELETE', url: `${LIST}/inv-1` });
    confirm('Withdraw');
    await settle(fixture);
    http
      .expectOne({ method: 'DELETE', url: `${LIST}/inv-1` })
      .flush(null, { status: 204, statusText: 'No Content' });
    await settle(fixture);
    http.expectOne(LIST).flush([expired]);
    await settle(fixture);
    await settle(fixture);

    expect(notice()).toBe('The invitation for moritz@muster.de was withdrawn.');
    expect(rows()).toHaveLength(1);
    expect(document.activeElement?.textContent?.trim()).toBe('Open invitations');
  });

  it('keeps the invitation when withdrawing is cancelled', async () => {
    const { fixture, http, button, confirm } = await render();

    button('Withdraw the invitation for moritz@muster.de').click();
    await settle(fixture);
    confirm('Cancel');
    await settle(fixture);

    http.expectNone({ method: 'DELETE', url: `${LIST}/inv-1` });
    expect(
      button('Withdraw the invitation for moritz@muster.de').getAttribute('aria-disabled'),
    ).toBeNull();
  });

  it('says so and shows the list as it is when the invitation was answered meanwhile', async () => {
    const { fixture, http, button, root } = await render();

    button('Send the invitation to moritz@muster.de again').click();
    await settle(fixture);
    http
      .expectOne({ method: 'POST', url: `${LIST}/inv-1/resend` })
      .flush(null, { status: 404, statusText: 'Not Found' });
    await settle(fixture);
    http.expectOne(LIST).flush([expired]);
    await settle(fixture);

    expect(root.querySelector('ui-alert')?.textContent).toContain(
      'This invitation was answered or withdrawn meanwhile.',
    );
    expect(root.textContent).not.toContain('moritz@muster.de');
  });

  it('says why when the list cannot be loaded', async () => {
    TestBed.configureTestingModule({ providers: authPageProviders });
    const fixture = TestBed.createComponent(OpenInvitations);
    TestBed.inject(HttpTestingController)
      .expectOne(LIST)
      .flush(null, { status: 503, statusText: 'Unavailable' });
    await settle(fixture);

    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('ui-alert')?.textContent).toContain(
      'Something went wrong on our side.',
    );
    expect(root.textContent).not.toContain('Loading invitations');
  });

  it('ignores answers that arrive after the page is gone', async () => {
    TestBed.configureTestingModule({ providers: authPageProviders });
    const fixture = TestBed.createComponent(OpenInvitations);
    const request = TestBed.inject(HttpTestingController).expectOne(LIST);

    fixture.destroy();
    request.flush([open]);
    await settle();

    expect(fixture.componentInstance['invitations']()).toBeNull();
  });

  it('keeps the busy state from an earlier press out of the next one after a failure', async () => {
    const { fixture, http, button } = await render();
    button('Send the invitation to moritz@muster.de again').click();
    await settle(fixture);
    http.expectOne({ method: 'POST', url: `${LIST}/inv-1/resend` }).flush(null, {
      status: 429,
      statusText: 'Too Many Requests',
      headers: { 'Retry-After': '600' },
    });
    await settle(fixture);
    http.expectOne(LIST).flush([open, expired]);
    await settle(fixture);

    expect(fixture.nativeElement.textContent).toContain('Too many attempts.');
    expect(
      button('Send the invitation to moritz@muster.de again').getAttribute('aria-disabled'),
    ).toBeNull();
  });
});
