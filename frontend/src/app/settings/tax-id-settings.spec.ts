import { HttpTestingController } from '@angular/common/http/testing';
import { ComponentFixture } from '@angular/core/testing';
import { settle, text } from '../auth/testing';
import { organization, VIEWER } from '../organization/testing';
import { answerLoad, field, openSection, renderSettings, saveOf, TAX_IDS, type } from './testing';

describe('TaxIdSettings', () => {
  const save = (fixture: ComponentFixture<unknown>) => saveOf(fixture, 'tax-ids-heading');

  function section(fixture: ComponentFixture<unknown>): string {
    return (
      (fixture.nativeElement as HTMLElement)
        .querySelector('section[aria-labelledby="tax-ids-heading"]')
        ?.textContent?.replace(/\s+/g, ' ') ?? ''
    );
  }

  it('shows both side by side, nothing to save until one changes', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http);
    await openSection(fixture, 'tax-ids');

    expect(field(fixture, 'vat-id').value).toBe('DE123456788');
    expect(field(fixture, 'tax-number').value).toBe('37/123/45678');
    expect(save(fixture).getAttribute('aria-disabled')).toBe('true');
  });

  it('saves them as written, and says so', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http, {
      taxIds: { vatId: null, taxNumber: null, smallBusiness: false },
    });
    await openSection(fixture, 'tax-ids');

    await type(fixture, 'vat-id', 'de 811 111 113');
    await type(fixture, 'tax-number', ' 2893081508152 ');
    save(fixture).click();
    await settle(fixture);

    const request = http.expectOne({ url: TAX_IDS, method: 'PUT' });
    expect(request.request.body).toEqual({
      vatId: 'de 811 111 113',
      taxNumber: '2893081508152',
      smallBusiness: null,
    });
    request.flush({ vatId: 'DE811111113', taxNumber: '2893081508152', smallBusiness: false });
    await settle(fixture);
    expect(section(fixture)).toContain('Saved.');
    expect(field(fixture, 'vat-id').value).toBe('DE811111113');
    expect(save(fixture).getAttribute('aria-disabled')).toBe('true');
  });

  // A German organization's: DE with a fitting check digit; a tax number with its digits.
  it('says what is wrong before anything is sent, where it is', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http);
    await openSection(fixture, 'tax-ids');

    await type(fixture, 'vat-id', 'DE123456789');
    await type(fixture, 'tax-number', '12345');
    // Not on every keystroke: once the person tries to save.
    expect(section(fixture)).not.toContain('A VAT id is not built like this');
    save(fixture).click();
    await settle(fixture);
    expect(section(fixture)).toContain('A VAT id is not built like this');
    expect(section(fixture)).toContain('A tax number has 10, 11 or 13 digits');
    http.expectNone({ url: TAX_IDS, method: 'PUT' });
    expect(document.activeElement).toBe(field(fixture, 'vat-id'));

    await type(fixture, 'vat-id', 'DE123456788');
    save(fixture).click();
    await settle(fixture);
    expect(document.activeElement).toBe(field(fixture, 'tax-number'));
  });

  // Said once the person goes on, not while they type; Save stays to be pressed with it.
  it('says a wrong one once its field is left', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http, {
      taxIds: { vatId: null, taxNumber: null, smallBusiness: false },
    });
    await openSection(fixture, 'tax-ids');

    await type(fixture, 'vat-id', 'DE1');
    expect(section(fixture)).not.toContain('A VAT id is not built like this');
    expect(save(fixture).hasAttribute('aria-disabled')).toBe(false);
    field(fixture, 'vat-id').dispatchEvent(new Event('blur'));
    await settle(fixture);
    expect(section(fixture)).toContain('A VAT id is not built like this');
    expect(field(fixture, 'vat-id').getAttribute('aria-invalid')).toBe('true');
    // The other field is not judged before it is left.
    await type(fixture, 'tax-number', '12');
    expect(section(fixture)).not.toContain('A tax number has');
    field(fixture, 'tax-number').dispatchEvent(new Event('blur'));
    await settle(fixture);
    expect(section(fixture)).toContain('A tax number has 10, 11 or 13 digits');
  });

  // Saved: what is typed next shows its errors again only once saving is tried.
  it('starts afresh after a save', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http, {
      taxIds: { vatId: null, taxNumber: null, smallBusiness: false },
    });
    await openSection(fixture, 'tax-ids');

    await type(fixture, 'vat-id', 'DE1');
    save(fixture).click();
    await settle(fixture);
    expect(section(fixture)).toContain('A VAT id is not built like this');
    await type(fixture, 'vat-id', 'DE123456788');
    save(fixture).click();
    await settle(fixture);
    http
      .expectOne({ url: TAX_IDS, method: 'PUT' })
      .flush({ vatId: 'DE123456788', taxNumber: null, smallBusiness: false });
    await settle(fixture);

    await type(fixture, 'tax-number', '1');
    expect(section(fixture)).not.toContain('A tax number has');
  });

  it('takes one away when it is emptied', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http);
    await openSection(fixture, 'tax-ids');

    await type(fixture, 'vat-id', ' ');
    save(fixture).click();
    await settle(fixture);
    expect(http.expectOne({ url: TAX_IDS, method: 'PUT' }).request.body).toEqual({
      vatId: null,
      taxNumber: '37/123/45678',
      smallBusiness: null,
    });
  });

  it('says what the server refused, and why a refusal for want of the right', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http);
    await openSection(fixture, 'tax-ids');

    await type(fixture, 'tax-number', '3712345679');
    save(fixture).click();
    await settle(fixture);
    http
      .expectOne({ url: TAX_IDS, method: 'PUT' })
      .flush(null, { status: 400, statusText: 'Bad Request' });
    await settle(fixture);
    expect(section(fixture)).toContain('These tax ids were not accepted');

    save(fixture).click();
    await settle(fixture);
    await refuse(fixture, http);
    expect(section(fixture)).toContain('You may no longer change the settings');
    expect(document.activeElement?.id).toBe('tax-ids-failure');
    expect(field(fixture, 'vat-id')).toBeNull();
  });

  it('shows them as text, or that none is given, to a member who may not change them', async () => {
    const { fixture, http } = await renderSettings(VIEWER);
    await answerLoad(fixture, http, {
      taxIds: { vatId: 'DE123456788', taxNumber: null, smallBusiness: false },
    });
    await openSection(fixture, 'tax-ids');

    expect(section(fixture)).toContain('DE123456788');
    expect(section(fixture)).toContain('Not given');
    expect(field(fixture, 'vat-id')).toBeNull();
    expect(save(fixture)).toBeUndefined();
  });

  // Whether the organization is a small business (§ 19 UStG, #517): asked as in the setup, saved with the tax ids,
  // and said to count for the accounts assigned afterwards only (ADR 0066).
  it('changes whether the organization is a small business, saying what that changes', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http);
    await openSection(fixture, 'tax-ids');
    const small = field(fixture, 'small-business');
    const note = () =>
      fixture.nativeElement.querySelector('#small-business-note') as HTMLElement | null;

    expect(small.checked).toBe(false);
    // Named by its question, described by what it means.
    expect(
      document.getElementById(small.getAttribute('aria-labelledby')!)!.textContent!.trim(),
    ).toBe('We are a small business under § 19 UStG');
    expect(small.getAttribute('aria-describedby')).toBe('small-business-hint');
    const status = () =>
      Array.from<HTMLElement>(
        fixture.nativeElement.querySelectorAll('[role="status"]:not([aria-hidden="true"])'),
      )
        .map((each) => each.textContent!.trim())
        .join(' ');
    expect(note()).toBeNull();
    small.click();
    await settle(fixture);
    expect(save(fixture).getAttribute('aria-disabled')).toBeNull();
    expect(note()!.textContent).toContain(
      'Counts for invoices whose accounts are assigned afterwards,',
    );
    expect(small.getAttribute('aria-describedby')).toBe('small-business-hint small-business-note');
    // Read out by a region that was there before.
    expect(status()).toContain('Counts for invoices whose accounts are assigned afterwards,');
    expect(status()).toContain('under “More on the invoice” (⋯) › “Assign the accounts again”');
    // Taken back, nothing is left to save or to say.
    small.click();
    await settle(fixture);
    expect(note()).toBeNull();
    expect(save(fixture).getAttribute('aria-disabled')).toBe('true');

    small.click();
    await settle(fixture);
    save(fixture).click();
    await settle(fixture);
    const request = http.expectOne({ url: TAX_IDS, method: 'PUT' });
    expect(request.request.body).toEqual({
      vatId: 'DE123456788',
      taxNumber: '37/123/45678',
      smallBusiness: true,
    });
    request.flush({ vatId: 'DE123456788', taxNumber: '37/123/45678', smallBusiness: true });
    await settle(fixture);

    expect(section(fixture)).toContain('Saved.');
    // Saved, what it changes is still said, until it is chosen again.
    expect(note()).not.toBeNull();
    expect(field(fixture, 'small-business').checked).toBe(true);
    const row = fixture.nativeElement
      .querySelector('#tax-ids-heading')
      .closest('li').firstElementChild;
    expect(row.textContent.replace(/\s+/g, ' ')).toContain(
      'VAT id DE123456788 · Tax number 37/123/45678 · Small business (§ 19 UStG)',
    );
  });

  // Left out unless it changed, so a choice another admin saved meanwhile is not set back.
  it('sends the small-business choice only when it changed', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http);
    await openSection(fixture, 'tax-ids');

    await type(fixture, 'vat-id', 'DE811111113');
    save(fixture).click();
    await settle(fixture);

    expect(http.expectOne({ url: TAX_IDS, method: 'PUT' }).request.body.smallBusiness).toBeNull();
  });

  it('says a small business beside tax ids still missing, as it is no tax id', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http, {
      taxIds: { vatId: null, taxNumber: null, smallBusiness: true },
    });

    const row = fixture.nativeElement
      .querySelector('#tax-ids-heading')
      .closest('li').firstElementChild;
    expect(row.textContent.replace(/\s+/g, ' ')).toContain('Missing');
    expect(row.textContent.replace(/\s+/g, ' ')).toContain('Small business (§ 19 UStG)');
  });

  it('shows a member whether the organization is a small business', async () => {
    const { fixture, http } = await renderSettings(VIEWER);
    await answerLoad(fixture, http, {
      taxIds: { vatId: null, taxNumber: null, smallBusiness: true },
    });
    await openSection(fixture, 'tax-ids');
    const said = () =>
      (fixture.nativeElement.querySelector('[data-small-business]') as HTMLElement)
        .textContent!.replace(/\s+/g, ' ')
        .trim();

    expect(said()).toContain('Small business under § 19 UStG');
    expect(said()).toContain('Yes: no VAT charged, no input tax deducted');
    expect(field(fixture, 'small-business')).toBeNull();
  });

  it('says a member that the organization is no small business', async () => {
    const { fixture, http } = await renderSettings(VIEWER);
    await answerLoad(fixture, http);
    await openSection(fixture, 'tax-ids');

    const said = (
      fixture.nativeElement.querySelector('[data-small-business]') as HTMLElement
    ).lastElementChild!.textContent!.trim();
    expect(said).toBe('No');
  });

  async function refuse(fixture: ComponentFixture<unknown>, http: HttpTestingController) {
    http
      .expectOne({ url: TAX_IDS, method: 'PUT' })
      .flush(null, { status: 403, statusText: 'Forbidden' });
    await settle(fixture);
    http
      .expectOne('/api/organizations')
      .flush([{ ...organization('org-1', 'Muster GmbH'), permissions: VIEWER }]);
    await settle(fixture);
    http.match('/api/auth/organization').forEach((request) => request.flush({}));
    await settle(fixture);
    expect(text(fixture)).toContain('Only owners and administrators can change the settings.');
  }
});
