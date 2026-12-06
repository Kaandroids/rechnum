import { HttpTestingController } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { Session } from '../auth/session';
import {
  authPageProviders,
  clickButton,
  findButton,
  settle,
  signIn,
  text,
  type,
} from '../auth/testing';
import { CreateOrganization } from './create-organization';
import { answerSelection, organization } from './testing';

describe('CreateOrganization', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  afterEach(() => document.body.replaceChildren());

  async function render() {
    TestBed.configureTestingModule({ providers: authPageProviders });
    await signIn();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    const fixture = TestBed.createComponent(CreateOrganization);
    // In the page, so where focus goes can be seen.
    document.body.append(fixture.nativeElement);
    fixture.detectChanges();
    return { fixture, navigate, http: TestBed.inject(HttpTestingController) };
  }

  const field = (fixture: ComponentFixture<unknown>, name: string) =>
    (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>(
      `[data-field="${name}"]`,
    )!;
  const chip = (fixture: ComponentFixture<unknown>, code: string) =>
    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(
      `[data-code="${code}"]`,
    )!;
  const heading = (fixture: ComponentFixture<unknown>) =>
    (fixture.nativeElement as HTMLElement).querySelector('h1')!.textContent!.replace(/\s+/g, ' ');

  async function next(fixture: ComponentFixture<unknown>, label = 'Next') {
    clickButton(fixture, label);
    await settle(fixture);
    await settle(fixture);
  }

  async function company(fixture: ComponentFixture<unknown>, name = 'Nordlicht Studio GmbH') {
    type(fixture, '[data-field="name"]', name);
    type(fixture, '[data-field="street"]', ' Lindenallee 4 ');
    type(fixture, '[data-field="postcode"]', '50667');
    type(fixture, '[data-field="city"]', 'Köln');
    fixture.detectChanges();
  }

  /** Up to the tax ids, with a company, its head office and two lines of business. */
  async function upToTaxIds(fixture: ComponentFixture<unknown>) {
    await next(fixture);
    await company(fixture);
    await next(fixture);
    chip(fixture, 'MARKETING_AND_MEDIA').click();
    chip(fixture, 'IT_AND_SOFTWARE').click();
    fixture.detectChanges();
    await next(fixture);
  }

  it('sets up the organization with all four steps in one request and works in it', async () => {
    const { fixture, http, navigate } = await render();

    expect(text(fixture)).toContain('Step 1 of 4');
    await upToTaxIds(fixture);
    expect(text(fixture)).toContain('Step 4 of 4');
    type(fixture, '[data-field="vat-id"]', 'de 123 456 788');
    type(fixture, '[data-field="tax-number"]', ' 214/5678/1234 ');
    // Named by its question, described by what it means.
    const small = field(fixture, 'small-business');
    expect(
      document.getElementById(small.getAttribute('aria-labelledby')!)!.textContent!.trim(),
    ).toBe('We are a small business under § 19 UStG');
    expect(document.getElementById(small.getAttribute('aria-describedby')!)!.textContent).toContain(
      'Then you show no VAT',
    );
    small.click();
    fixture.detectChanges();
    clickButton(fixture, 'Create organization');
    const creation = http.expectOne('/api/organizations');
    creation.flush(organization('org-1', 'Nordlicht Studio GmbH'));
    await settle(fixture);
    answerSelection('org-1');
    await settle(fixture);

    expect(creation.request.body).toEqual({
      name: 'Nordlicht Studio GmbH',
      type: 'COMPANY',
      headOffice: { street: 'Lindenallee 4', postcode: '50667', city: 'Köln' },
      linesOfBusiness: [{ code: 'MARKETING_AND_MEDIA' }, { code: 'IT_AND_SOFTWARE' }],
      mainLineOfBusiness: 0,
      taxIds: { vatId: 'DE123456788', taxNumber: '214/5678/1234', smallBusiness: true },
    });
    expect(TestBed.inject(Session).organizationId()).toBe('org-1');
    expect(navigate).toHaveBeenCalledWith('/');
  });

  it('sends no tax ids that were left empty, as they are optional', async () => {
    const { fixture, http } = await render();

    await upToTaxIds(fixture);
    clickButton(fixture, 'Create organization');

    expect(http.expectOne('/api/organizations').request.body.taxIds).toEqual({
      vatId: null,
      taxNumber: null,
      smallBusiness: false,
    });
  });

  it('offers only the company: the advisor firm is shown as coming soon and cannot be chosen', async () => {
    const { fixture } = await render();
    const [company, advisor] = Array.from<HTMLInputElement>(
      fixture.nativeElement.querySelectorAll('input[type="radio"]'),
    );

    expect(heading(fixture)).toContain('What do you use rechnum for?');
    expect(company.checked).toBe(true);
    expect(advisor.disabled).toBe(true);
    expect(document.getElementById(advisor.getAttribute('aria-describedby')!)!.textContent).toBe(
      'Coming soon',
    );
  });

  it('moves focus to the heading of each step it goes to', async () => {
    const { fixture } = await render();

    await next(fixture);

    const h1 = fixture.nativeElement.querySelector('h1') as HTMLElement;
    expect(document.activeElement).toBe(h1);
    expect(heading(fixture)).toContain('Your company.');
    // Said with the heading: which step it is.
    expect(document.getElementById(h1.getAttribute('aria-describedby')!)!.textContent!.trim()).toBe(
      'Step 2 of 4',
    );
  });

  it('says at each field what the company step lacks, with focus on the first', async () => {
    const { fixture, http } = await render();
    await next(fixture);

    type(fixture, '[data-field="postcode"]', '5066');
    await next(fixture);

    expect(text(fixture)).toContain('Step 2 of 4');
    expect(text(fixture)).toContain('Enter the name of the organization.');
    expect(text(fixture)).toContain('Enter the street and number.');
    expect(text(fixture)).toContain('A German postcode has five digits.');
    expect(text(fixture)).toContain('Enter the city.');
    expect(field(fixture, 'name').getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(field(fixture, 'name'));
    http.expectNone('/api/organizations');
  });

  it('takes an error back as its field is typed in', async () => {
    const { fixture } = await render();
    await next(fixture);
    await next(fixture);

    type(fixture, '[data-field="city"]', 'Köln');
    fixture.detectChanges();

    expect(text(fixture)).not.toContain('Enter the city.');
    expect(text(fixture)).toContain('Enter the street and number.');
  });

  it('asks for a name of at most 200 characters, and for more than spaces', async () => {
    const { fixture } = await render();
    await next(fixture);
    await company(fixture, 'a'.repeat(201));

    await next(fixture);
    expect(text(fixture)).toContain('This name is too long.');

    type(fixture, '[data-field="name"]', '   ');
    await next(fixture);
    expect(text(fixture)).toContain('Enter the name of the organization.');
  });

  it('keeps what was entered when going back and forth', async () => {
    const { fixture } = await render();
    await upToTaxIds(fixture);
    type(fixture, '[data-field="vat-id"]', 'DE123456788');

    clickButton(fixture, 'Back');
    await settle(fixture);
    expect(chip(fixture, 'MARKETING_AND_MEDIA').getAttribute('aria-pressed')).toBe('true');
    clickButton(fixture, 'Back');
    await settle(fixture);
    expect(field(fixture, 'street').value).toBe(' Lindenallee 4 ');
    clickButton(fixture, 'Back');
    await settle(fixture);
    expect(findButton(fixture, 'Back')).toBeUndefined();

    await next(fixture);
    await next(fixture);
    await next(fixture);
    expect(field(fixture, 'vat-id').value).toBe('DE123456788');
  });

  it('asks for at least one line of business, said at the list with focus on it', async () => {
    const { fixture } = await render();
    await next(fixture);
    await company(fixture);
    await next(fixture);

    expect(text(fixture)).toContain('0 chosen');
    await next(fixture);

    const error = 'Choose at least one line of business: rechnum proposes the accounts by it.';
    expect(text(fixture)).toContain('Step 3 of 4');
    expect(document.getElementById('lines-error')!.textContent).toBe(error);
    expect(document.activeElement).toBe(chip(fixture, 'RETAIL'));
    // Read with the chip focus lands on, as the group's description may not be.
    expect(chip(fixture, 'RETAIL').getAttribute('aria-describedby')).toBe('lines-error');

    chip(fixture, 'CRAFTS').click();
    fixture.detectChanges();
    expect(text(fixture)).not.toContain(error);
    expect(text(fixture)).toContain('1 chosen');
  });

  it('adds lines of business in own words, and takes them away again', async () => {
    const { fixture, http } = await render();
    await next(fixture);
    await company(fixture);
    await next(fixture);

    type(fixture, '[data-field="own"]', '  Erklärvideos   für Schulen ');

    fixture.detectChanges();
    clickButton(fixture, 'Add');
    fixture.detectChanges();
    expect(field(fixture, 'own').value).toBe('');
    expect(text(fixture)).toContain('Erklärvideos für Schulen added.');

    // Words that name a listed one choose it; one already chosen is not added twice.
    type(fixture, '[data-field="own"]', 'crafts');
    fixture.detectChanges();
    field(fixture, 'own').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    fixture.detectChanges();
    expect(chip(fixture, 'CRAFTS').getAttribute('aria-pressed')).toBe('true');
    type(fixture, '[data-field="own"]', 'Erklärvideos für schulen');
    fixture.detectChanges();
    clickButton(fixture, 'Add');
    await settle(fixture);
    expect(text(fixture)).toContain('This line of business is chosen already.');
    expect(document.activeElement).toBe(field(fixture, 'own'));
    // Said at once, as focus stays on the field.
    expect(fixture.nativeElement.querySelector('[role="alert"]').textContent).toBe(
      'This line of business is chosen already.',
    );
    type(fixture, '[data-field="own"]', ' ');
    fixture.detectChanges();
    clickButton(fixture, 'Add');
    fixture.detectChanges();
    expect(text(fixture)).toContain('Please describe the line of business.');
    // Typing takes it back.
    type(fixture, '[data-field="own"]', 'F');
    fixture.detectChanges();
    expect(text(fixture)).not.toContain('Please describe the line of business.');

    // With several, one is the main.
    const main = fixture.nativeElement.querySelector('[data-field="main"]') as HTMLSelectElement;
    main.value = 'CRAFTS';
    main.dispatchEvent(new Event('change'));
    fixture.detectChanges();

    const remove = fixture.nativeElement.querySelector('[data-remove="0"]') as HTMLButtonElement;
    expect(remove.getAttribute('aria-label')).toBe('Remove Erklärvideos für Schulen');
    type(fixture, '[data-field="own"]', 'Fotostudio');
    fixture.detectChanges();
    clickButton(fixture, 'Add');
    fixture.detectChanges();
    remove.click();
    await settle(fixture);
    expect(text(fixture)).toContain('Erklärvideos für Schulen removed.');
    // Focus goes to the next own one.
    expect(document.activeElement!.getAttribute('aria-label')).toBe('Remove Fotostudio');
    (fixture.nativeElement.querySelector('[data-remove="0"]') as HTMLButtonElement).click();
    await settle(fixture);
    expect(document.activeElement).toBe(field(fixture, 'own'));
    expect(fixture.nativeElement.querySelector('[data-field="main"]')).toBeNull();

    await next(fixture);
    clickButton(fixture, 'Create organization');
    const body = http.expectOne('/api/organizations').request.body;
    expect(body.linesOfBusiness).toEqual([{ code: 'CRAFTS' }]);
    expect(body.mainLineOfBusiness).toBe(0);
  });

  it('sends the main line of business by its place', async () => {
    const { fixture, http } = await render();
    await next(fixture);
    await company(fixture);
    await next(fixture);
    chip(fixture, 'RETAIL').click();
    fixture.detectChanges();
    type(fixture, '[data-field="own"]', 'Fahrradwerkstatt');
    fixture.detectChanges();
    clickButton(fixture, 'Add');
    fixture.detectChanges();
    const main = fixture.nativeElement.querySelector('[data-field="main"]') as HTMLSelectElement;
    main.value = 'own:fahrradwerkstatt';
    main.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    await next(fixture);
    clickButton(fixture, 'Create organization');

    const body = http.expectOne('/api/organizations').request.body;
    expect(body.linesOfBusiness).toEqual([{ code: 'RETAIL' }, { own: 'Fahrradwerkstatt' }]);
    expect(body.mainLineOfBusiness).toBe(1);
  });

  it('takes at most as many lines of business as the server keeps', async () => {
    const { fixture } = await render();
    await next(fixture);
    await company(fixture);
    await next(fixture);

    for (let each = 0; each < 30; each++) {
      type(fixture, '[data-field="own"]', `Branche ${each}`);
      fixture.detectChanges();
      clickButton(fixture, 'Add');
    }
    fixture.detectChanges();
    chip(fixture, 'RETAIL').focus();
    chip(fixture, 'RETAIL').click();
    await settle(fixture);
    // Said at the list where it was pressed, focus staying there.
    expect(document.getElementById('lines-error')!.textContent).toBe(
      'At most 30 lines of business.',
    );
    expect(document.activeElement).toBe(chip(fixture, 'RETAIL'));
    type(fixture, '[data-field="own"]', 'Noch eine');
    fixture.detectChanges();
    clickButton(fixture, 'Add');
    fixture.detectChanges();

    expect(chip(fixture, 'RETAIL').getAttribute('aria-pressed')).toBe('false');
    expect(text(fixture)).toContain('At most 30 lines of business.');
    expect(text(fixture)).toContain('30 chosen');
  });

  it('says what is wrong with tax ids that are given, with focus on the first', async () => {
    const { fixture, http } = await render();
    await upToTaxIds(fixture);

    type(fixture, '[data-field="vat-id"]', 'DE31234');
    type(fixture, '[data-field="tax-number"]', '12/345');
    await next(fixture, 'Create organization');

    expect(text(fixture)).toContain('A VAT id is not built like this; for example DE123456788.');
    expect(text(fixture)).toContain(
      'A tax number has 10, 11 or 13 digits; for example 37/123/45678.',
    );
    expect(document.activeElement).toBe(field(fixture, 'vat-id'));
    http.expectNone('/api/organizations');
  });

  it('shows that it creates, and lets nothing change meanwhile', async () => {
    const { fixture, http } = await render();
    await upToTaxIds(fixture);

    clickButton(fixture, 'Create organization');
    fixture.detectChanges();

    const create = fixture.nativeElement.querySelector('[data-next]') as HTMLButtonElement;
    expect(create.textContent).toContain('Creating …');
    expect(create.getAttribute('aria-disabled')).toBe('true');
    expect(fixture.nativeElement.querySelector('fieldset').disabled).toBe(true);
    create.click();
    clickButton(fixture, 'Back');
    fixture.detectChanges();
    expect(text(fixture)).toContain('Step 4 of 4');
    expect(http.match('/api/organizations')).toHaveLength(1);
  });

  it('keeps everything entered when creating fails, said at the top of the step', async () => {
    const { fixture, http, navigate } = await render();
    await upToTaxIds(fixture);
    type(fixture, '[data-field="vat-id"]', 'DE123456788');

    clickButton(fixture, 'Create organization');
    http.expectOne('/api/organizations').flush(null, { status: 503, statusText: 'Unavailable' });
    await settle(fixture);
    await settle(fixture);

    const alert = document.getElementById('setup-failure')!;
    expect(alert.textContent).toContain(
      'The organization could not be created. Something went wrong on our side. Please try again in a few minutes. What you entered is kept.',
    );
    expect(document.activeElement).toBe(alert);
    // At the top of the step, under its heading, as the design canvas shows it.
    expect(
      fixture.nativeElement.querySelector('h1').compareDocumentPosition(alert) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(field(fixture, 'vat-id').compareDocumentPosition(alert)).toBe(
      Node.DOCUMENT_POSITION_PRECEDING,
    );
    expect(field(fixture, 'vat-id').value).toBe('DE123456788');
    expect(fixture.nativeElement.querySelector('fieldset').disabled).toBe(false);
    expect(navigate).not.toHaveBeenCalled();

    clickButton(fixture, 'Create organization');
    http.expectOne('/api/organizations').flush(organization('org-1', 'Nordlicht Studio GmbH'));
    await settle(fixture);
    answerSelection('org-1');
    await settle(fixture);
    expect(navigate).toHaveBeenCalledWith('/');
  });

  it('asks to check the details when the server refuses them', async () => {
    const { fixture, http } = await render();
    await upToTaxIds(fixture);

    clickButton(fixture, 'Create organization');
    http.expectOne('/api/organizations').flush(null, { status: 400, statusText: 'Bad Request' });
    await settle(fixture);

    expect(text(fixture)).toContain(
      'These details were not accepted. Please check them and try again.',
    );
  });

  it('does not create a second organization when it tries again', async () => {
    const { fixture, http, navigate } = await render();
    await upToTaxIds(fixture);
    clickButton(fixture, 'Create organization');
    http.expectOne('/api/organizations').flush(organization('org-1', 'Nordlicht Studio GmbH'));
    await settle(fixture);
    http
      .expectOne('/api/auth/organization')
      .flush(null, { status: 503, statusText: 'Unavailable' });
    await settle(fixture);
    expect(text(fixture)).toContain(
      'Your organization has been created, but we could not open it.',
    );
    // Created already: what it was created with no longer changes, and the notice stays.
    expect(fixture.nativeElement.querySelector('fieldset').disabled).toBe(true);
    clickButton(fixture, 'Back');
    await settle(fixture);
    expect(text(fixture)).toContain('Step 4 of 4');
    expect(text(fixture)).toContain(
      'Your organization has been created, but we could not open it.',
    );

    clickButton(fixture, 'Create organization');
    await settle(fixture);
    answerSelection('org-1');
    await settle(fixture);

    http.expectNone('/api/organizations');
    expect(navigate).toHaveBeenCalledWith('/');
  });

  it('applies no failure once the page is gone', async () => {
    const { fixture, http } = await render();
    await upToTaxIds(fixture);

    clickButton(fixture, 'Create organization');
    fixture.destroy();
    http.expectOne('/api/organizations').flush(null, { status: 503, statusText: 'Unavailable' });
    await settle();

    expect(document.getElementById('setup-failure')).toBeNull();
  });

  it('breaks long names, addresses and own lines of business instead of overflowing', async () => {
    const { fixture } = await render();
    const long = 'Nordlicht Kommunikationsdesign und Medienproduktion GmbH & Co. KG';
    await next(fixture);
    await company(fixture, long);
    fixture.detectChanges();

    // The picture beside shows the address as invoices print it.
    const address = fixture.nativeElement.querySelector('app-setup-sample mark') as HTMLElement;
    expect(address.textContent).toContain(long);
    expect(address.classList).toContain('wrap-anywhere');

    await next(fixture);
    type(fixture, '[data-field="own"]', 'Produktion von Erklärvideos und Animationen für Schulen');
    fixture.detectChanges();
    clickButton(fixture, 'Add');
    fixture.detectChanges();
    const own = fixture.nativeElement.querySelector('[data-remove="0"]') as HTMLElement;
    expect(own.classList).toContain('wrap-anywhere');
    expect(text(fixture)).toContain(
      'Account 4930 office supplies · Produktion von Erklärvideos und Animationen für Schulen',
    );
  });

  it('shows in the picture beside what the answers are for', async () => {
    const { fixture } = await render();
    const sample = () => fixture.nativeElement.querySelector('app-setup-sample').textContent;

    expect(sample()).toContain('Your address');
    const done = () =>
      Array.from<HTMLElement>(
        fixture.nativeElement.querySelectorAll('app-setup-sample .bg-night-raised'),
      ).map((use) => use.textContent!.trim());
    expect(done()).toEqual([]);
    await next(fixture);
    type(fixture, '[data-field="city"]', 'Köln');
    fixture.detectChanges();
    expect(done()).toEqual(['Addressed to your company']);
    clickButton(fixture, 'Back');
    await settle(fixture);
    expect(sample()).toContain('Account by your line of business …');
    await upToTaxIds(fixture);
    type(fixture, '[data-field="vat-id"]', 'de123456788');
    field(fixture, 'small-business').click();
    fixture.detectChanges();

    expect(sample()).toContain('Lindenallee 4');
    expect(sample()).toContain('Account 4930 office supplies · Marketing and media');
    expect(sample()).toContain('DE123456788');
    expect(sample()).toContain('Input tax not deductible (§ 19 UStG)');
  });

  it('does not sign out while the organization is created', async () => {
    const { fixture, http } = await render();
    const logout = vi.spyOn(TestBed.inject(Session), 'logout').mockResolvedValue();
    await upToTaxIds(fixture);

    clickButton(fixture, 'Create organization');
    fixture.detectChanges();
    expect(findButton(fixture, 'Sign out')!.getAttribute('aria-disabled')).toBe('true');
    clickButton(fixture, 'Sign out');
    await settle(fixture);

    expect(logout).not.toHaveBeenCalled();
    http.expectOne('/api/organizations');
  });

  it('applies no created organization once the page is gone', async () => {
    const { fixture, http, navigate } = await render();
    await upToTaxIds(fixture);

    clickButton(fixture, 'Create organization');
    fixture.destroy();
    http.expectOne('/api/organizations').flush(organization('org-1', 'Nordlicht Studio GmbH'));
    await settle();

    http.expectNone('/api/auth/organization');
    expect(navigate).not.toHaveBeenCalled();
  });

  it('keeps focus on the create button when the last step is sent from a field', async () => {
    const { fixture } = await render();
    await upToTaxIds(fixture);
    field(fixture, 'tax-number').focus();

    fixture.nativeElement
      .querySelector('form')
      .dispatchEvent(new Event('submit', { cancelable: true }));
    fixture.detectChanges();

    const create = fixture.nativeElement.querySelector('[data-next]') as HTMLButtonElement;
    expect(document.activeElement).toBe(create);
    expect(create.textContent).toContain('Creating …');
  });

  it('signs out a user who signed in with the wrong account', async () => {
    const { fixture, navigate } = await render();
    vi.spyOn(TestBed.inject(Session), 'logout').mockResolvedValue();

    clickButton(fixture, 'Sign out');
    await settle(fixture);

    expect(navigate).toHaveBeenCalledWith('/login');
  });

  it('says when signing out fails', async () => {
    const { fixture, navigate } = await render();
    vi.spyOn(TestBed.inject(Session), 'logout').mockRejectedValue(new Error('offline'));

    clickButton(fixture, 'Sign out');
    await settle(fixture);

    expect(navigate).not.toHaveBeenCalled();
    expect(text(fixture)).toContain('We could not sign you out. Please try again.');
  });
});
