import { ComponentFixture, TestBed } from '@angular/core/testing';
import { settle, text } from '../auth/testing';
import { organization, VIEWER } from '../organization/testing';
import {
  answerLoad,
  field,
  HAMBURG,
  openSection,
  renderSettings,
  site,
  SITES,
  type,
} from './testing';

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

  /** The site's menu items, opened from its actions button. */
  async function items(fixture: ComponentFixture<unknown>, site: string): Promise<HTMLElement[]> {
    await press(fixture, `Actions: ${site}`);
    // Every site has its menu in the page; only the one opened is shown.
    return Array.from(
      document.querySelectorAll<HTMLElement>('ui-menu:not(.hidden) [role="menuitem"]'),
    );
  }

  function dialog(): string {
    return document.querySelector('ui-confirm-dialog')?.textContent?.replace(/\s+/g, ' ') ?? '';
  }

  async function answer(fixture: ComponentFixture<unknown>, label: string) {
    Array.from(document.querySelectorAll<HTMLButtonElement>('ui-confirm-dialog button'))
      .find((each) => each.textContent?.trim() === label)!
      .click();
    await settle(fixture);
  }

  /** Removes a site, answering the question with Remove. */
  async function remove(fixture: ComponentFixture<unknown>, site: string) {
    await choose(fixture, site, 'Remove');
    await answer(fixture, 'Remove');
  }

  async function choose(fixture: ComponentFixture<unknown>, site: string, action: string) {
    const item = (await items(fixture, site)).find((each) => each.textContent?.trim() === action);
    item!.click();
    await settle(fixture);
  }

  it('lists every site, the head office marked in words', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http);
    await openSection(fixture, 'sites');

    const rows = section(fixture).querySelectorAll('li');
    expect(rows.length).toBe(2);
    // Cards of one size in two columns, adding as the last tile among them.
    const grid = rows[0].closest('ul')!.parentElement!;
    expect(grid.className).toContain('sm:grid-cols-2');
    expect(grid.lastElementChild?.id).toBe('sites-add');
    expect(grid.lastElementChild?.className).toContain('border-dashed');
    expect(section(fixture).querySelectorAll('#sites-add').length).toBe(1);
    expect(rows[0].textContent).toContain('Muster GmbH');
    expect(rows[0].textContent).toContain('Head office');
    expect(rows[0].textContent).toContain('10115 Berlin');
    expect(rows[1].textContent).not.toContain('Head office');
    // The head office is it already: only the others can be made it; it stays, so no Remove (#525).
    const texts = async (site: string) =>
      (await items(fixture, site)).map((item) => item.textContent?.trim());
    expect(await texts('Muster GmbH')).toEqual(['Edit']);
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle(fixture);
    expect(await texts('Lager Hamburg')).toContain('Make head office');
  });

  it('says there is none yet, and who can add one', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http, { sites: [] });
    await openSection(fixture, 'sites');
    expect(said(fixture)).toContain('No site yet');
    expect(said(fixture)).toContain('The first one becomes the head office.');
    // No grid without sites: adding is a button under the words.
    expect(section(fixture).querySelector('ul')).toBeNull();
    expect(section(fixture).querySelector('#sites-add')?.className).not.toContain('border-dashed');

    const viewer = await renderAgain(VIEWER, []);
    expect(said(viewer)).toContain('Owners and administrators can enter');
    expect(button(viewer, 'Add site')).toBeUndefined();
  });

  it('adds a site, says so and gives focus back to adding', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http, { sites: [site()] });
    await openSection(fixture, 'sites');

    await press(fixture, 'Add site');
    expect(document.activeElement).toBe(field(fixture, 'site-name'));
    // In its own panel: name and street full width, postcode a third and the city two thirds.
    const form = section(fixture).querySelector('form')!;
    expect(form.className).toContain('border');
    const width = (name: string) => field(fixture, name).closest('ui-form-field')!.className;
    expect(width('site-name')).toContain('sm:col-span-3');
    expect(width('site-street')).toContain('sm:col-span-3');
    expect(width('site-postcode')).not.toContain('col-span');
    expect(width('site-city')).toContain('sm:col-span-2');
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
    await openSection(fixture, 'sites');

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
    await openSection(fixture, 'sites');

    await choose(fixture, 'Lager Hamburg', 'Edit');
    expect(field(fixture, 'site-street').value).toBe('Hafenweg 12');
    await press(fixture, 'Cancel');
    expect(document.activeElement?.id).toBe('site-actions-site-2');

    await choose(fixture, 'Lager Hamburg', 'Edit');
    await type(fixture, 'site-street', 'Hafenweg 14');
    await press(fixture, 'Save');
    const request = http.expectOne({ url: `${SITES}/site-2`, method: 'PUT' });
    expect(request.request.body.street).toBe('Hafenweg 14');
    request.flush([site(), { ...HAMBURG, street: 'Hafenweg 14' }]);
    await settle(fixture);
    expect(said(fixture)).toContain('Hafenweg 14');
    expect(document.activeElement?.id).toBe('site-actions-site-2');
  });

  it('makes another site the head office, and says so', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http);
    await openSection(fixture, 'sites');

    await choose(fixture, 'Lager Hamburg', 'Make head office');
    http.expectOne({ url: `${SITES}/site-2/head-office`, method: 'POST' }).flush([
      { ...HAMBURG, headOffice: true },
      { ...site(), headOffice: false },
    ]);
    await settle(fixture);

    expect(section(fixture).querySelector('li')?.textContent).toContain('Lager Hamburg');
    expect(said(fixture)).toContain('Lager Hamburg is now the head office.');
    expect(document.activeElement?.id).toBe('site-actions-site-2');
  });

  // Removing asks first, saying what follows; cancelled, nothing is sent and focus goes back.
  it('asks before removing a site', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http);
    await openSection(fixture, 'sites');

    await choose(fixture, 'Lager Hamburg', 'Remove');
    expect(dialog()).toContain('Remove Lager Hamburg?');
    expect(dialog()).toContain('no longer count as addressed to your company.');
    expect(dialog()).not.toContain('becomes the head office');
    await answer(fixture, 'Cancel');
    http.expectNone({ url: `${SITES}/site-2`, method: 'DELETE' });
    expect(document.activeElement?.id).toBe('site-actions-site-2');
  });

  // The head office stays (#525): one made it meanwhile, by someone else, is refused, and said so.
  it('removes a site, and says the head office stays when it became it meanwhile', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http);
    await openSection(fixture, 'sites');

    await remove(fixture, 'Lager Hamburg');
    http
      .expectOne({ url: `${SITES}/site-2`, method: 'DELETE' })
      .flush(null, { status: 409, statusText: 'Conflict' });
    await settle(fixture);
    // The list shows which is the head office now, so the message can be followed.
    http.expectOne({ url: SITES, method: 'GET' }).flush([
      { ...HAMBURG, headOffice: true },
      { ...site(), headOffice: false },
    ]);
    await settle(fixture);
    expect(said(fixture)).toContain(
      'The head office stays: make another site the head office first.',
    );
    const first = section(fixture).querySelectorAll('li')[0].textContent;
    expect(first).toContain('Lager Hamburg');
    expect(first).toContain('Head office');

    await remove(fixture, 'Muster GmbH');
    http
      .expectOne({ url: `${SITES}/site-1`, method: 'DELETE' })
      .flush([{ ...HAMBURG, headOffice: true }]);
    await settle(fixture);
    expect(said(fixture)).toContain('Muster GmbH is removed.');
    expect(document.activeElement?.id).toBe('sites-add');
  });

  // The Remove buttons stay while a form is open: focus never falls back to the page.
  it('closes the form of a site removed, and keeps focus in the one still open', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http);
    await openSection(fixture, 'sites');

    await choose(fixture, 'Lager Hamburg', 'Edit');
    await remove(fixture, 'Lager Hamburg');
    http.expectOne({ url: `${SITES}/site-2`, method: 'DELETE' }).flush([site()]);
    await settle(fixture);
    expect(field(fixture, 'site-name')).toBeNull();
    expect(document.activeElement?.id).toBe('sites-add');

    // A site is added again, and removed while the form of another is open.
    await press(fixture, 'Add site');
    await type(fixture, 'site-name', 'Lager Hamburg');
    await press(fixture, 'Save');
    http.expectOne({ url: SITES, method: 'POST' }).flush([site(), HAMBURG]);
    await settle(fixture);
    await press(fixture, 'Add site');
    await remove(fixture, 'Lager Hamburg');
    http.expectOne({ url: `${SITES}/site-2`, method: 'DELETE' }).flush([site()]);
    await settle(fixture);
    expect(document.activeElement).toBe(field(fixture, 'site-name'));
  });

  // One form at a time: what is typed in it is not dropped for another, nor when another site is
  // found gone.
  it('keeps what is typed in an open form', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http);
    await openSection(fixture, 'sites');

    await press(fixture, 'Add site');
    await type(fixture, 'site-name', 'Büro München');
    // Edit while it is open: the open form keeps what is typed and takes focus.
    await choose(fixture, 'Lager Hamburg', 'Edit');
    expect(field(fixture, 'site-name').value).toBe('Büro München');
    expect(document.activeElement).toBe(field(fixture, 'site-name'));

    await choose(fixture, 'Lager Hamburg', 'Make head office');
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
    await openSection(fixture, 'sites');

    await choose(fixture, 'Lager Hamburg', 'Edit');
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
    await openSection(fixture, 'sites');

    await remove(fixture, 'Lager Hamburg');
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
    expect(button(fixture, 'Actions: Lager Hamburg')).toBeUndefined();
    expect(document.activeElement?.id).toBe('sites-failure');
  });

  it('says a site is too many, and an address the server refused', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http);
    await openSection(fixture, 'sites');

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
    await openSection(fixture, 'sites');

    expect(said(fixture)).toContain(long.name);
    expect(said(fixture)).toContain(long.street);
    expect(button(fixture, `Actions: ${long.name}`)).toBeDefined();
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
    await openSection(fixture, 'sites');
    return fixture;
  }
});
