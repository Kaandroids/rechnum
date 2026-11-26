import { ComponentFixture, TestBed } from '@angular/core/testing';
import { settle, text } from '../auth/testing';
import { organization, VIEWER } from '../organization/testing';
import { answerLoad, field, HAMBURG, renderSettings, site, SITES, type } from './testing';

describe('SiteSettings', () => {
  function section(fixture: ComponentFixture<unknown>): HTMLElement {
    return (fixture.nativeElement as HTMLElement).querySelector(
      'section[aria-labelledby="sites-heading"]',
    )!;
  }

  function said(fixture: ComponentFixture<unknown>): string {
    return section(fixture).textContent?.replace(/\s+/g, ' ') ?? '';
  }

  function button(fixture: ComponentFixture<unknown>, label: string): HTMLButtonElement {
    return Array.from(section(fixture).querySelectorAll<HTMLButtonElement>('button')).find(
      (each) => each.getAttribute('aria-label') === label || each.textContent?.trim() === label,
    )!;
  }

  async function press(fixture: ComponentFixture<unknown>, label: string) {
    button(fixture, label).click();
    await settle(fixture);
  }

  it('lists every site, the head office marked in words', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http);

    const items = section(fixture).querySelectorAll('li');
    expect(items.length).toBe(2);
    expect(items[0].textContent).toContain('Muster GmbH');
    expect(items[0].textContent).toContain('Head office');
    expect(items[0].textContent).toContain('10115 Berlin');
    expect(items[1].textContent).not.toContain('Head office');
    // The head office is it already: only the others can be made it.
    expect(button(fixture, 'Make head office: Muster GmbH')).toBeUndefined();
    expect(button(fixture, 'Make head office: Lager Hamburg')).toBeDefined();
  });

  it('says there is none yet, and who can add one', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http, { sites: [] });
    expect(said(fixture)).toContain('No site yet');
    expect(said(fixture)).toContain('The first one becomes the head office.');

    const viewer = await renderAgain(VIEWER, []);
    expect(said(viewer)).toContain('Owners and administrators can enter');
    expect(button(viewer, 'Add site')).toBeUndefined();
  });

  it('adds a site, says so and gives focus back to adding', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http, { sites: [site()] });

    await press(fixture, 'Add site');
    expect(document.activeElement).toBe(field(fixture, 'site-name'));
    await type(fixture, 'site-name', ' Lager Hamburg ');
    await type(fixture, 'site-street', 'Hafenweg 12');
    await type(fixture, 'site-postcode', '20457');
    await type(fixture, 'site-city', 'Hamburg');
    await press(fixture, 'Save');

    const request = http.expectOne({ url: SITES, method: 'POST' });
    expect(request.request.body).toEqual({
      name: 'Lager Hamburg',
      street: 'Hafenweg 12',
      postcode: '20457',
      city: 'Hamburg',
    });
    request.flush([site(), HAMBURG]);
    await settle(fixture);
    expect(section(fixture).querySelectorAll('li').length).toBe(2);
    expect(said(fixture)).toContain('Saved.');
    expect(field(fixture, 'site-name')).toBeNull();
    expect(document.activeElement?.id).toBe('sites-add');
  });

  // A name always; a German postcode of five digits, or none: said once the person tries to save.
  it('says what is missing or wrong before anything is sent', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http);

    await press(fixture, 'Add site');
    expect(said(fixture)).not.toContain('Please enter the name.');
    await type(fixture, 'site-postcode', '1011');
    await press(fixture, 'Save');
    expect(said(fixture)).toContain('Please enter the name.');
    expect(said(fixture)).toContain('A German postcode has five digits.');
    expect(document.activeElement).toBe(field(fixture, 'site-name'));

    await type(fixture, 'site-name', 'Büro');
    await press(fixture, 'Save');
    expect(document.activeElement).toBe(field(fixture, 'site-postcode'));
    http.expectNone({ url: SITES, method: 'POST' });
  });

  it('changes a site, and cancelling goes back to its own Edit', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http);

    await press(fixture, 'Edit: Lager Hamburg');
    expect(field(fixture, 'site-street').value).toBe('Hafenweg 12');
    await press(fixture, 'Cancel');
    expect(document.activeElement?.id).toBe('site-edit-site-2');

    await press(fixture, 'Edit: Lager Hamburg');
    await type(fixture, 'site-street', 'Hafenweg 14');
    await press(fixture, 'Save');
    const request = http.expectOne({ url: `${SITES}/site-2`, method: 'PUT' });
    expect(request.request.body.street).toBe('Hafenweg 14');
    request.flush([site(), { ...HAMBURG, street: 'Hafenweg 14' }]);
    await settle(fixture);
    expect(said(fixture)).toContain('Hafenweg 14');
    expect(document.activeElement?.id).toBe('site-edit-site-2');
  });

  it('makes another site the head office, and says so', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http);

    await press(fixture, 'Make head office: Lager Hamburg');
    http.expectOne({ url: `${SITES}/site-2/head-office`, method: 'POST' }).flush([
      { ...HAMBURG, headOffice: true },
      { ...site(), headOffice: false },
    ]);
    await settle(fixture);

    expect(section(fixture).querySelector('li')?.textContent).toContain('Lager Hamburg');
    expect(said(fixture)).toContain('Lager Hamburg is now the head office.');
    expect(document.activeElement?.id).toBe('site-edit-site-2');
  });

  // Removing the head office makes the oldest left it: the server says which, the page says it.
  it('removes the head office and says which site is it now', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http);

    await press(fixture, 'Remove: Muster GmbH');
    http
      .expectOne({ url: `${SITES}/site-1`, method: 'DELETE' })
      .flush([{ ...HAMBURG, headOffice: true }]);
    await settle(fixture);

    expect(said(fixture)).toContain(
      'Muster GmbH is removed. The head office is now Lager Hamburg.',
    );
    expect(document.activeElement?.id).toBe('sites-add');

    await press(fixture, 'Remove: Lager Hamburg');
    http.expectOne({ url: `${SITES}/site-2`, method: 'DELETE' }).flush([]);
    await settle(fixture);
    expect(said(fixture)).toContain('Lager Hamburg is removed.');
    expect(said(fixture)).toContain('No site yet');
  });

  // The Remove buttons stay while a form is open: focus never falls back to the page.
  it('closes the form of a site removed, and keeps focus in the one still open', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http);

    await press(fixture, 'Edit: Lager Hamburg');
    await press(fixture, 'Remove: Lager Hamburg');
    http.expectOne({ url: `${SITES}/site-2`, method: 'DELETE' }).flush([site()]);
    await settle(fixture);
    expect(field(fixture, 'site-name')).toBeNull();
    expect(document.activeElement?.id).toBe('sites-add');

    await press(fixture, 'Add site');
    await press(fixture, 'Remove: Muster GmbH');
    http.expectOne({ url: `${SITES}/site-1`, method: 'DELETE' }).flush([]);
    await settle(fixture);
    expect(document.activeElement).toBe(field(fixture, 'site-name'));
  });

  // One form at a time: what is typed in it is not dropped for another, nor when another site is
  // found gone.
  it('keeps what is typed in an open form', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http);

    await press(fixture, 'Add site');
    await type(fixture, 'site-name', 'Büro München');
    expect(button(fixture, 'Edit: Lager Hamburg').getAttribute('aria-disabled')).toBe('true');
    await press(fixture, 'Edit: Lager Hamburg');
    expect(field(fixture, 'site-name').value).toBe('Büro München');

    await press(fixture, 'Make head office: Lager Hamburg');
    http
      .expectOne({ url: `${SITES}/site-2/head-office`, method: 'POST' })
      .flush(null, { status: 404, statusText: 'Not Found' });
    await settle(fixture);
    http.expectOne({ url: SITES, method: 'GET' }).flush([site()]);
    await settle(fixture);
    expect(field(fixture, 'site-name').value).toBe('Büro München');
  });

  it('shows what is there now when a site was removed meanwhile', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http);

    await press(fixture, 'Edit: Lager Hamburg');
    await press(fixture, 'Save');
    http
      .expectOne({ url: `${SITES}/site-2`, method: 'PUT' })
      .flush(null, { status: 404, statusText: 'Not Found' });
    await settle(fixture);
    http.expectOne({ url: SITES, method: 'GET' }).flush([site()]);
    await settle(fixture);

    expect(said(fixture)).toContain('This site was removed meanwhile.');
    expect(section(fixture).querySelectorAll('li').length).toBe(1);
    expect(document.activeElement?.id).toBe('sites-failure');
  });

  it('keeps saying why when the right to change was taken meanwhile', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http);

    await press(fixture, 'Remove: Lager Hamburg');
    http
      .expectOne({ url: `${SITES}/site-2`, method: 'DELETE' })
      .flush(null, { status: 403, statusText: 'Forbidden' });
    await settle(fixture);
    http
      .expectOne('/api/organizations')
      .flush([{ ...organization('org-1', 'Muster GmbH'), permissions: VIEWER }]);
    await settle(fixture);
    http.match('/api/auth/organization').forEach((request) => request.flush({}));
    await settle(fixture);

    expect(said(fixture)).toContain('You may no longer change the settings');
    expect(button(fixture, 'Remove: Lager Hamburg')).toBeUndefined();
    expect(document.activeElement?.id).toBe('sites-failure');
  });

  it('says a site is too many, and an address the server refused', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http);

    await press(fixture, 'Add site');
    await type(fixture, 'site-name', 'Noch eins');
    await press(fixture, 'Save');
    http
      .expectOne({ url: SITES, method: 'POST' })
      .flush(null, { status: 409, statusText: 'Conflict' });
    await settle(fixture);
    expect(said(fixture)).toContain('as many sites as rechnum keeps');

    await press(fixture, 'Save');
    http
      .expectOne({ url: SITES, method: 'POST' })
      .flush(null, { status: 400, statusText: 'Bad Request' });
    await settle(fixture);
    expect(said(fixture)).toContain('This address was not accepted');
  });

  it('keeps long names and addresses in their lines', async () => {
    const long = site({
      id: 'site-3',
      name: 'Muster Handels- und Dienstleistungsgesellschaft für Bürobedarf und Logistik mbH & Co. KG, Niederlassung Süd',
      street: 'Industriestraße 123–125, Gebäude C, 3. Obergeschoss, Wareneingang Tor 7',
      headOffice: false,
    });
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http, { sites: [site(), long] });

    expect(said(fixture)).toContain(long.name);
    expect(said(fixture)).toContain(long.street);
    expect(button(fixture, `Remove: ${long.name}`)).toBeDefined();
  });

  it('shows the sites without changing them to a member who may not', async () => {
    const fixture = await renderAgain(VIEWER, [site(), HAMBURG]);

    expect(said(fixture)).toContain('Lager Hamburg');
    expect(section(fixture).querySelectorAll('button').length).toBe(0);
    expect(text(fixture)).toContain('Only owners and administrators');
  });

  async function renderAgain(permissions: typeof VIEWER, sites: ReturnType<typeof site>[]) {
    // A second page in one test: the first one's module goes.
    TestBed.resetTestingModule();
    const { fixture, http } = await renderSettings(permissions);
    await answerLoad(fixture, http, { sites });
    return fixture;
  }
});
