import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { settle, text } from '../auth/testing';
import { VIEWER } from '../organization/testing';
import { ChartView } from './chart-view';
import {
  account,
  ACCOUNTS,
  CHART_IN_USE,
  CHARTS,
  charts,
  COPY_ACCOUNTS,
  OWNER,
  renderPage,
} from './testing';

describe('ChartView', () => {
  const COPY = `${CHARTS}/copies/copy-1`;

  async function standard(permissions = OWNER, inUse: object = { chart: 'SKR03' }) {
    const opened = await renderPage(ChartView, permissions, { chart: 'SKR03' });
    opened.http.expectOne(CHARTS).flush(charts());
    opened.http.expectOne(`${CHARTS}/standards/SKR03/accounts`).flush(ACCOUNTS);
    opened.http.expectOne(CHART_IN_USE).flush(inUse);
    await settle(opened.fixture);
    return opened;
  }

  async function copy(
    permissions = OWNER,
    inUse: object = { chart: 'SKR03' },
    accounts = COPY_ACCOUNTS,
  ) {
    const opened = await renderPage(ChartView, permissions, { id: 'copy-1' });
    opened.http.expectOne(CHARTS).flush(charts());
    opened.http.expectOne(`${COPY}/accounts`).flush(accounts);
    opened.http.expectOne(CHART_IN_USE).flush(inUse);
    await settle(opened.fixture);
    return opened;
  }

  function host(fixture: ComponentFixture<unknown>): HTMLElement {
    return fixture.nativeElement as HTMLElement;
  }

  function button(
    fixture: ComponentFixture<unknown>,
    label: string,
  ): HTMLButtonElement | undefined {
    return Array.from(host(fixture).querySelectorAll('button')).find(
      (each) => each.getAttribute('aria-label') === label || each.textContent?.trim() === label,
    );
  }

  function line(fixture: ComponentFixture<unknown>, number: string): HTMLButtonElement {
    return host(fixture).querySelector(`[data-account="${number}"]`)!;
  }

  async function menu(fixture: ComponentFixture<unknown>, trigger: HTMLElement, item: string) {
    trigger.click();
    await settle(fixture);
    Array.from(document.querySelectorAll<HTMLElement>('[uimenuitem], [role=menuitem]'))
      .find((each) => each.textContent?.trim() === item)!
      .click();
    await settle(fixture);
  }

  // An account's actions are under its line, once it is opened.
  async function act(fixture: ComponentFixture<unknown>, number: string, label: string) {
    if (!host(fixture).querySelector(`#account-${number}`)) {
      line(fixture, number).click();
      await settle(fixture);
    }
    Array.from(host(fixture).querySelectorAll<HTMLButtonElement>(`#account-${number} button`))
      .find((each) => each.textContent?.trim() === label)!
      .click();
    await settle(fixture);
  }

  // A standard is read only: opened, an account says what the analysis reads of it.
  it('shows a standard read only, an account opening under its line', async () => {
    const { fixture } = await standard();

    expect(text(fixture)).toContain('The standard of rechnum cannot be changed.');
    expect(text(fixture)).toContain('Your company uses it');
    expect(button(fixture, 'Add an account')).toBeUndefined();
    expect(button(fixture, 'Actions: 4930 Bürobedarf')).toBeUndefined();
    expect(button(fixture, 'Use as chart of accounts')).toBeUndefined();
    // The category is said in the line itself too, for a screen without its column.
    expect(line(fixture, '4930').querySelector('.md\\:hidden')?.textContent?.trim()).toBe(
      'Expense',
    );

    line(fixture, '4930').click();
    await settle(fixture);
    expect(line(fixture, '4930').getAttribute('aria-expanded')).toBe('true');
    // Its parts are headings under one of the account's own, below the page's.
    expect(host(fixture).querySelector('#account-4930 h2')?.textContent).toBe('4930 Bürobedarf');
    const details = host(fixture).querySelector('#account-4930')!.textContent!.replace(/\s+/g, ' ');
    expect(details).toContain('Verbrauchsmaterial für das Büro.');
    expect(details).toContain('Papier');
    expect(details).toContain('Toner');
    expect(details).toContain('Drucker über 800 €');
    expect(details).toContain(
      'Proposed for incoming invoices: invoice, final invoice, receipt, self-billing credit note.',
    );
    expect(details).toContain('From the standard SKR 03');
    line(fixture, '4930').click();
    await settle(fixture);
    expect(host(fixture).querySelector('#account-4930')).toBeNull();
  });

  it('searches by number or name and filters by category', async () => {
    const { fixture } = await standard();
    const search = host(fixture).querySelector<HTMLInputElement>('input[type=search]')!;

    search.value = 'büro';
    search.dispatchEvent(new Event('input'));
    await settle(fixture);
    expect(text(fixture)).toContain('2 of 4 accounts');
    search.value = '84';
    search.dispatchEvent(new Event('input'));
    await settle(fixture);
    expect(text(fixture)).toContain('Erlöse 19 % USt');
    search.value = 'Reise';
    search.dispatchEvent(new Event('input'));
    await settle(fixture);
    expect(text(fixture)).toContain('No account fits this search.');

    search.value = '';
    search.dispatchEvent(new Event('input'));
    // Each of rechnum's categories, with how many accounts it holds.
    const choices = await categoryChoices(fixture);
    expect(choices.map((choice) => choice.closest('label')!.textContent!.trim())).toEqual([
      'All categories (4)',
      'Expense (1)',
      'Fixed assets (1)',
      'Revenue (1)',
      'Prepayments made (0)',
      'Prepayments received (0)',
      'Reductions received (0)',
      'Reductions granted (0)',
      'Other assets and liabilities (0)',
      'Not for positions (1)',
    ]);
    await pickFilter(fixture, 'REVENUE');
    await settle(fixture);
    expect(text(fixture)).toContain('1 of 4 accounts');
  });

  it('uses a chart not in use', async () => {
    const { fixture, http } = await standard(OWNER, {
      chart: null,
      copy: { id: 'copy-1', name: 'Werkstatt' },
    });

    button(fixture, 'Use as chart of accounts')!.click();
    await settle(fixture);
    const request = http.expectOne({ url: CHART_IN_USE, method: 'PUT' });
    expect(request.request.body).toEqual({ chart: 'SKR03' });
    request.flush({ chart: 'SKR03' });
    await settle(fixture);

    expect(button(fixture, 'Use as chart of accounts')).toBeUndefined();
    expect(text(fixture)).toContain('SKR 03 is in use now.');
    // For invoices assigned afterwards; the others are assigned again on request (#538).
    expect(text(fixture)).toContain(
      'under “More on the invoice” (⋯) › “Assign the accounts again”',
    );
  });

  // An automatic account says its tax is in the account; an account without examples says so.
  it('says an automatic account and examples it has none of', async () => {
    const { fixture } = await copy(OWNER, { chart: 'SKR03' }, [
      account({ number: '4990', name: 'Leer', fitsFor: [], notFor: [], automatic: true }),
    ]);

    line(fixture, '4990').click();
    await settle(fixture);
    const details = host(fixture).querySelector('#account-4990')!.textContent!.replace(/\s+/g, ' ');
    expect(details).toContain('Yes, the VAT is in the account');
    expect(details.match(/–/g)).toHaveLength(2);
  });

  // A copy is taken into use from its menu, as its other actions; the header keeps one button.
  it('uses a copy from its menu', async () => {
    const { fixture, http } = await copy();
    expect(host(fixture).querySelector('#use-chart')).toBeNull();

    await menu(
      fixture,
      host(fixture).querySelector<HTMLButtonElement>('#copy-actions')!,
      'Use as chart of accounts',
    );
    const request = http.expectOne({ url: CHART_IN_USE, method: 'PUT' });
    expect(request.request.body).toEqual({ copy: 'copy-1' });
    request.flush({ chart: 'SKR03', copy: { id: 'copy-1', name: 'SKR 03 Fahrradwerkstatt' } });
    await settle(fixture);
    expect(document.activeElement).toBe(host(fixture).querySelector('#chart-heading'));
  });

  // A copy's accounts marked; changed in a dialog, the answer replacing the line.
  it('changes an account of a copy in a dialog', async () => {
    const { fixture, http } = await copy();
    expect(text(fixture)).toContain('Changed');
    expect(text(fixture)).toContain('Own account');
    expect(text(fixture)).toContain('Not used');

    line(fixture, '4930').click();
    await settle(fixture);
    button(fixture, 'Edit: 4930 Bürobedarf und Druckerzubehör')!.click();
    await settle(fixture);
    const dialog = document.querySelector('app-account-dialog')!;
    const description = dialog.querySelector<HTMLTextAreaElement>('[data-field="description"]')!;
    description.value = 'Nur Druckerzubehör.';
    description.dispatchEvent(new Event('input'));
    dialog.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
    await settle(fixture);

    const request = http.expectOne({ url: `${COPY}/accounts/4930`, method: 'PUT' });
    expect(request.request.body).toEqual({
      name: 'Bürobedarf und Druckerzubehör',
      category: 'EXPENSE',
      description: 'Nur Druckerzubehör.',
      fitsFor: ['Papier', 'Toner'],
      notFor: ['Drucker über 800 €'],
    });
    request.flush(
      account({
        name: 'Bürobedarf und Druckerzubehör',
        description: 'Nur Druckerzubehör.',
        changed: true,
      }),
    );
    await settle(fixture);
    await settle(fixture);
    expect(document.querySelector('app-account-dialog')).toBeNull();
    expect(host(fixture).querySelector('#account-4930')?.textContent).toContain(
      'Nur Druckerzubehör.',
    );
  });

  it('adds an account of its own, its number once', async () => {
    const { fixture, http } = await copy();

    button(fixture, 'Add an account')!.click();
    await settle(fixture);
    const dialog = document.querySelector('app-account-dialog')!;
    dialog.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
    await settle(fixture);
    expect(dialog.textContent).toContain('Please give a four-digit account number.');
    http.expectNone(`${COPY}/accounts`);

    const type = (field: string, value: string) => {
      const input = dialog.querySelector<HTMLInputElement | HTMLTextAreaElement>(
        `[data-field="${field}"]`,
      )!;
      input.value = value;
      input.dispatchEvent(new Event('input'));
    };
    type('number', '4989');
    type('name', 'Ketten');
    type('description', 'Ketten für Fahrräder.');
    type('fits-for', 'Kette 8-fach\n\nKettenschloss');
    dialog.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
    await settle(fixture);

    const request = http.expectOne({ url: `${COPY}/accounts`, method: 'POST' });
    expect(request.request.body).toEqual({
      number: '4989',
      name: 'Ketten',
      category: 'EXPENSE',
      description: 'Ketten für Fahrräder.',
      fitsFor: ['Kette 8-fach', 'Kettenschloss'],
      notFor: [],
    });
    request.flush(null, { status: 409, statusText: 'Conflict' });
    await settle(fixture);
    await settle(fixture);
    expect(dialog.textContent).toContain('This copy has this account number already.');
  });

  it('marks an account as not used, sets one back to the standard, and removes one of its own after asking', async () => {
    const { fixture, http } = await copy();

    await act(fixture, '4985', 'Use again');
    const used = http.expectOne({ url: `${COPY}/accounts/4985/unused`, method: 'PUT' });
    expect(used.request.body).toEqual({ unused: false });
    used.flush(account({ number: '4985', name: 'Werkzeuge' }));
    await settle(fixture);
    expect(text(fixture)).toContain('4985 is proposed again.');
    // The button pressed stays, its words turned: focus stays on it.
    expect(document.activeElement?.textContent?.trim()).toBe('Do not use');

    await act(fixture, '4930', 'Back to the standard');
    http.expectOne({ url: `${COPY}/accounts/4930/changes`, method: 'DELETE' }).flush(account());
    await settle(fixture);
    expect(text(fixture)).toContain('4930 is as the standard again.');

    await act(fixture, '4989', 'Remove');
    const asking = document.querySelector('ui-confirm-dialog')!;
    expect(asking.textContent).toContain('Remove account 4989?');
    Array.from(asking.querySelectorAll('button'))
      .find((each) => each.textContent?.trim() === 'Remove')!
      .click();
    await settle(fixture);
    http
      .expectOne({ url: `${COPY}/accounts/4989`, method: 'DELETE' })
      .flush(null, { status: 204, statusText: 'No Content' });
    await settle(fixture);
    await settle(fixture);
    expect(line(fixture, '4989')).toBeNull();
  });

  it('renames the copy, copies it, and deletes it after asking', async () => {
    const { fixture, http } = await copy();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const actions = () => host(fixture).querySelector<HTMLButtonElement>('#copy-actions')!;

    await menu(fixture, actions(), 'Rename');
    const name = document.querySelector<HTMLInputElement>('[data-field="copy-name"]')!;
    name.value = 'Werkstatt Berlin';
    name.dispatchEvent(new Event('input'));
    document.querySelector<HTMLButtonElement>('app-copy-name-dialog button[type=submit]')!.click();
    await settle(fixture);
    http
      .expectOne({ url: COPY, method: 'PUT' })
      .flush({ ...charts().copies[0], name: 'Werkstatt Berlin' });
    await settle(fixture);
    await settle(fixture);
    expect(host(fixture).querySelector('h1')?.textContent).toContain('Werkstatt Berlin');

    await menu(fixture, actions(), 'Delete');
    Array.from(document.querySelectorAll<HTMLButtonElement>('ui-confirm-dialog button'))
      .find((each) => each.textContent?.trim() === 'Delete')!
      .click();
    await settle(fixture);
    http
      .expectOne({ url: COPY, method: 'DELETE' })
      .flush(null, { status: 204, statusText: 'No Content' });
    await settle(fixture);
    await settle(fixture);
    expect(navigate).toHaveBeenCalledWith(['/charts']);
  });

  // The copy in use is not deleted; a member who may not change it views it only.
  it('offers no delete of the copy in use, and no change to a member who may not', async () => {
    const inUse = await copy(OWNER, {
      chart: null,
      copy: { id: 'copy-1', name: 'SKR 03 Fahrradwerkstatt' },
    });
    expect(text(inUse.fixture)).toContain('The chart in use cannot be deleted.');
    inUse.fixture.destroy();
    TestBed.resetTestingModule();

    const viewer = await copy(VIEWER);
    expect(button(viewer.fixture, 'Add an account')).toBeUndefined();
    expect(button(viewer.fixture, 'Actions: 4930 Bürobedarf und Druckerzubehör')).toBeUndefined();
  });

  it('keeps a long name on its line, and says a chart that is gone', async () => {
    const long =
      'Aufwendungen für Kleinteile, Verschleißmaterial und Ersatzteile der Werkstatt für Lastenräder';
    const shown = await copy(OWNER, { chart: 'SKR03' }, [
      ...COPY_ACCOUNTS,
      account({ number: '4998', name: long, own: true }),
    ]);
    expect(text(shown.fixture)).toContain(long);
    shown.fixture.destroy();
    TestBed.resetTestingModule();

    const { fixture, http } = await renderPage(ChartView, OWNER, { id: 'copy-9' });
    http.expectOne(CHARTS).flush(charts());
    http
      .expectOne(`${CHARTS}/copies/copy-9/accounts`)
      .flush(null, { status: 404, statusText: 'Not Found' });
    http.expectOne(CHART_IN_USE).flush({ chart: 'SKR03' });
    await settle(fixture);
    expect(text(fixture)).toContain('This chart of accounts does not exist, or it was deleted.');
  });

  // A copy not in use says so; copied, it is copied with what it changed.
  it('says a copy not in use, filters what it changed, and copies it with its changes', async () => {
    const { fixture, http } = await copy();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

    expect(text(fixture)).toContain('Your company does not use it; changes count once you use it.');
    await pickFilter(fixture, 'CHANGED_OR_OWN');
    await settle(fixture);
    expect(text(fixture)).toContain('2 of 5 accounts');
    line(fixture, '4989').click();
    await settle(fixture);
    expect(host(fixture).querySelector('#account-4989')?.textContent).toContain(
      'Account of your own',
    );

    await menu(fixture, host(fixture).querySelector<HTMLButtonElement>('#copy-actions')!, 'Copy');
    expect(document.querySelector<HTMLInputElement>('[data-field="copy-name"]')!.value).toBe(
      'SKR 03 Fahrradwerkstatt – copy',
    );
    document.querySelector<HTMLButtonElement>('app-copy-name-dialog button[type=submit]')!.click();
    await settle(fixture);
    const request = http.expectOne({ url: `${CHARTS}/copies`, method: 'POST' });
    expect(request.request.body).toEqual({
      fromCopy: 'copy-1',
      name: 'SKR 03 Fahrradwerkstatt – copy',
    });
    request.flush({ ...charts().copies[0], id: 'copy-2' });
    await settle(fixture);
    expect(navigate).toHaveBeenCalledWith(['/charts/copies', 'copy-2']);
  });

  // What went wrong, said where it happened: rights gone, the copy in use, or the server.
  it('says why a change was not saved', async () => {
    const { fixture, http } = await copy();
    const toast = () => host(fixture).querySelector('#chart-failure')?.textContent ?? '';

    button(fixture, 'Use as chart of accounts')!.click();
    await settle(fixture);
    http
      .expectOne({ url: CHART_IN_USE, method: 'PUT' })
      .flush(null, { status: 403, statusText: 'Forbidden' });
    await settle(fixture);
    expect(toast()).toContain(
      'You may no longer change the charts of accounts of this organization.',
    );

    await menu(fixture, host(fixture).querySelector<HTMLButtonElement>('#copy-actions')!, 'Delete');
    Array.from(document.querySelectorAll<HTMLButtonElement>('ui-confirm-dialog button'))
      .find((each) => each.textContent?.trim() === 'Delete')!
      .click();
    await settle(fixture);
    http
      .expectOne({ url: COPY, method: 'DELETE' })
      .flush(null, { status: 409, statusText: 'Conflict' });
    await settle(fixture);
    await settle(fixture);
    expect(toast()).toContain('The chart in use cannot be deleted.');

    await act(fixture, '4930', 'Back to the standard');
    http
      .expectOne(`${COPY}/accounts/4930/changes`)
      .flush(null, { status: 500, statusText: 'Server Error' });
    await settle(fixture);
    expect(toast()).toContain('The change could not be saved.');

    await act(fixture, '4989', 'Remove');
    Array.from(document.querySelectorAll<HTMLButtonElement>('ui-confirm-dialog button'))
      .find((each) => each.textContent?.trim() === 'Remove')!
      .click();
    await settle(fixture);
    http
      .expectOne({ url: `${COPY}/accounts/4989`, method: 'DELETE' })
      .flush(null, { status: 500, statusText: 'Server Error' });
    await settle(fixture);
    await settle(fixture);
    expect(line(fixture, '4989')).not.toBeNull();
  });

  // A failure stays where it is read, focused; the next change clears it.
  it('keeps why a change was not saved in an alert, focused, until the next change', async () => {
    const { fixture, http } = await copy();
    const alert = () => host(fixture).querySelector<HTMLElement>('#chart-failure');

    await act(fixture, '4985', 'Use again');
    http
      .expectOne(`${COPY}/accounts/4985/unused`)
      .flush(null, { status: 404, statusText: 'Not Found' });
    await settle(fixture);
    expect(alert()?.getAttribute('role')).toBe('alert');
    expect(alert()?.textContent).toContain('This copy or account no longer exists.');
    expect(document.activeElement).toBe(alert());

    await act(fixture, '4985', 'Use again');
    http
      .expectOne(`${COPY}/accounts/4985/unused`)
      .flush(null, { status: 400, statusText: 'Bad Request' });
    await settle(fixture);
    expect(alert()?.textContent).toContain('rechnum could not take these texts.');

    await act(fixture, '4985', 'Use again');
    expect(alert()).toBeNull();
    http
      .expectOne(`${COPY}/accounts/4985/unused`)
      .flush(account({ number: '4985', name: 'Werkzeuge' }));
    await settle(fixture);
    expect(alert()).toBeNull();
  });

  // Focus never falls to the page when the control acted on goes.
  it('moves focus to what stays when the control acted on is gone', async () => {
    const { fixture, http } = await copy();

    await act(fixture, '4985', 'Edit');
    document
      .querySelector<HTMLButtonElement>('app-account-dialog button[aria-label="Close"]')!
      .click();
    await settle(fixture);
    await act(fixture, '4989', 'Remove');
    Array.from(document.querySelectorAll<HTMLButtonElement>('ui-confirm-dialog button'))
      .find((each) => each.textContent?.trim() === 'Remove')!
      .click();
    await settle(fixture);
    http
      .expectOne({ url: `${COPY}/accounts/4989`, method: 'DELETE' })
      .flush(null, { status: 204, statusText: 'No Content' });
    await settle(fixture);
    await settle(fixture);
    // The last line: on to the one before it.
    expect(document.activeElement).toBe(line(fixture, '4985'));

    // Set back to the standard, a line leaves the filter "Changed or own".
    await pickFilter(fixture, 'CHANGED_OR_OWN');
    await settle(fixture);
    await act(fixture, '4930', 'Back to the standard');
    http.expectOne(`${COPY}/accounts/4930/changes`).flush(account());
    await settle(fixture);
    expect(document.activeElement).toBe(host(fixture).querySelector('#add-account'));

    button(fixture, 'Use as chart of accounts')!.click();
    await settle(fixture);
    http
      .expectOne({ url: CHART_IN_USE, method: 'PUT' })
      .flush({ chart: null, copy: { id: 'copy-1', name: 'x' } });
    await settle(fixture);
    expect(document.activeElement).toBe(host(fixture).querySelector('#chart-heading'));
  });

  // Another chart opened meanwhile: an answer for the one before is not applied to it.
  it('drops an answer for the chart shown before', async () => {
    const { fixture, http } = await copy();

    await act(fixture, '4985', 'Use again');
    fixture.componentRef.setInput('id', 'copy-2');
    await settle(fixture);
    http
      .expectOne(`${COPY}/accounts/4985/unused`)
      .flush(account({ number: '4985', name: 'Werkzeuge' }));
    await settle(fixture);
    expect(text(fixture)).toContain('Loading the chart of accounts…');

    http
      .expectOne(CHARTS)
      .flush(charts({ copies: [{ ...charts().copies[0], id: 'copy-2', name: 'Zweite' }] }));
    http.expectOne(`${CHARTS}/copies/copy-2/accounts`).flush(ACCOUNTS);
    http.expectOne(CHART_IN_USE).flush({ chart: 'SKR03' });
    await settle(fixture);
    expect(line(fixture, '4985')).toBeNull();
    expect(text(fixture)).not.toContain('4985 is proposed again.');
    expect(document.activeElement).toBe(host(fixture).querySelector('#chart-heading'));
  });

  it('says in the dialog how many examples it takes', async () => {
    const { fixture, http } = await copy();

    button(fixture, 'Add an account')!.click();
    await settle(fixture);
    const dialog = document.querySelector('app-account-dialog')!;
    const type = (field: string, value: string) => {
      const input = dialog.querySelector<HTMLInputElement | HTMLTextAreaElement>(
        `[data-field="${field}"]`,
      )!;
      input.value = value;
      input.dispatchEvent(new Event('input'));
    };
    type('number', '4989');
    type('name', 'Ketten');
    type('description', 'Ketten.');
    type('not-for', 'x'.repeat(301));
    dialog.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
    await settle(fixture);
    expect(dialog.textContent).toContain('At most 30 examples of up to 300 characters each.');
    expect(document.activeElement).toBe(dialog.querySelector('[data-field="not-for"]'));
    type('not-for', '');
    type('fits-for', Array.from({ length: 31 }, (_, index) => `Kette ${index}`).join('\n'));
    dialog.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
    await settle(fixture);
    expect(document.activeElement).toBe(dialog.querySelector('[data-field="fits-for"]'));
    http.expectNone(`${COPY}/accounts`);
  });

  it('says it when a standard cannot be loaded', async () => {
    const { fixture, http } = await renderPage(ChartView, OWNER, { chart: 'SKR03' });
    http.expectOne(CHARTS).flush(charts());
    http
      .expectOne(`${CHARTS}/standards/SKR03/accounts`)
      .flush(null, { status: 500, statusText: 'Server Error' });
    http.expectOne(CHART_IN_USE).flush({ chart: 'SKR03' });
    await settle(fixture);
    expect(text(fixture)).toContain('The chart of accounts could not be loaded.');

    button(fixture, 'Try again')!.click();
    await settle(fixture);
    http.expectOne(CHARTS).flush(charts());
    http
      .expectOne(`${CHARTS}/standards/SKR03/accounts`)
      .flush(null, { status: 500, statusText: 'No' });
    http
      .expectOne(CHART_IN_USE)
      .flush({ chart: null, copy: { id: 'copy-1', name: 'SKR 03 Fahrradwerkstatt' } });
    await settle(fixture);
    expect(document.activeElement).toBe(host(fixture).querySelector('#retry-chart'));

    button(fixture, 'Try again')!.click();
    await settle(fixture);
    http.expectOne(CHARTS).flush(charts());
    http.expectOne(`${CHARTS}/standards/SKR03/accounts`).flush(ACCOUNTS);
    http
      .expectOne(CHART_IN_USE)
      .flush({ chart: null, copy: { id: 'copy-1', name: 'SKR 03 Fahrradwerkstatt' } });
    await settle(fixture);
    expect(text(fixture)).toContain('Your company uses another chart of accounts.');
    expect(document.activeElement).toBe(host(fixture).querySelector('#chart-heading'));
  });

  // The dialog says where an account comes from, and what it needs before it is sent.
  it('says in the dialog where an account comes from and what it needs', async () => {
    const { fixture } = await copy();

    line(fixture, '4989').click();
    await settle(fixture);
    button(fixture, 'Edit: 4989 Fahrradzubehör Werkstatt')!.click();
    await settle(fixture);
    let dialog = document.querySelector('app-account-dialog')!;
    expect(dialog.textContent).toContain('An account of your own.');
    const name = dialog.querySelector<HTMLInputElement>('[data-field="name"]')!;
    name.value = ' ';
    name.dispatchEvent(new Event('input'));
    const description = dialog.querySelector<HTMLTextAreaElement>('[data-field="description"]')!;
    description.value = '';
    description.dispatchEvent(new Event('input'));
    const category = dialog.querySelector<HTMLSelectElement>('[data-field="category"]')!;
    category.value = 'REVENUE';
    category.dispatchEvent(new Event('change'));
    dialog.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
    await settle(fixture);
    expect(dialog.textContent).toContain('Please give the name.');
    expect(dialog.textContent).toContain(
      'Proposed for outgoing invoices: invoice, final invoice, receipt, self-billing credit note.',
    );
    name.value = 'Ketten';
    name.dispatchEvent(new Event('input'));
    dialog.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
    await settle(fixture);
    expect(dialog.textContent).toContain('Please say what the account is for.');
    dialog.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click();
    await settle(fixture);

    line(fixture, '1576').click();
    await settle(fixture);
    button(fixture, 'Edit: 1576 Abziehbare Vorsteuer 19 %')!.click();
    await settle(fixture);
    dialog = document.querySelector('app-account-dialog')!;
    expect(dialog.textContent).toContain('From the standard.');
    expect(dialog.textContent).toContain('Yes. The VAT is in the account');
    expect(dialog.textContent).toContain('Never proposed for a position');
  });
});

// The category filter's choices, in the panel the filter button opens.
async function categoryChoices(fixture: ComponentFixture<unknown>): Promise<HTMLInputElement[]> {
  const panel = () =>
    document.querySelector<HTMLElement>('ui-popover[role="dialog"] [data-part="category-filter"]');
  if (!panel()) {
    (fixture.nativeElement as HTMLElement)
      .querySelector<HTMLButtonElement>('ui-filter-menu button')!
      .click();
    fixture.detectChanges();
    await settle(fixture);
  }
  return Array.from(panel()!.querySelectorAll<HTMLInputElement>('input[type="radio"]'));
}

async function pickFilter(fixture: ComponentFixture<unknown>, value: string): Promise<void> {
  (await categoryChoices(fixture)).find((choice) => choice.value === value)!.click();
  fixture.detectChanges();
}
