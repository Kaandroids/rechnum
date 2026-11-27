import { clickButton, settle, text } from '../auth/testing';
import { organization, VIEWER } from '../organization/testing';
import {
  answerLoad,
  field,
  OWNER,
  renderSettings,
  saveOf,
  TAX_IDS,
  CHART,
  LINES,
  SITES,
  THRESHOLDS,
  thresholds,
  type,
} from './testing';

describe('Settings', () => {
  const render = renderSettings;
  const save = (fixture: Parameters<typeof saveOf>[0]) => saveOf(fixture, 'thresholds-heading');

  it('shows the thresholds side by side, what each means, and who changed them last', async () => {
    const { fixture, http } = await render();
    expect(text(fixture)).toContain('Loading the settings…');

    await answerLoad(fixture, http);
    await settle(fixture);

    expect(field(fixture, 'average').value).toBe('90');
    expect(field(fixture, 'minimum').value).toBe('75');
    expect(text(fixture)).toContain(
      'The mean confidence over all values of an invoice. Default: 85 %.',
    );
    expect(text(fixture)).toContain('Default: 70 %.');
    expect(text(fixture)).toContain('Last changed by Anna Neumann on Nov 20, 2026');
    expect(text(fixture)).toContain('A change holds for invoices analysed afterwards.');
    // Nothing changed yet: nothing to save.
    expect(save(fixture).getAttribute('aria-disabled')).toBe('true');
  });

  // Every member sees what holds; only owners and admins change it.
  it('shows the values as text to a member who may not change them', async () => {
    const { fixture, http } = await render(VIEWER);
    // Nothing shown yet: no word on what holds.
    expect(text(fixture)).not.toContain('Only owners and administrators');
    await answerLoad(fixture, http);
    await settle(fixture);

    expect(text(fixture)).toContain('Only owners and administrators can change the settings.');
    expect(text(fixture)).toContain('90 %');
    expect(field(fixture, 'average')).toBeNull();
    expect(save(fixture)).toBeUndefined();
  });

  it('saves a change and says so', async () => {
    const { fixture, http } = await render();
    await answerLoad(fixture, http);
    await settle(fixture);

    await type(fixture, 'average', '95');
    save(fixture).click();
    await settle(fixture);

    const request = http.expectOne({ url: THRESHOLDS, method: 'PUT' });
    expect(request.request.body).toEqual({ average: 95, minimum: 75 });
    request.flush(thresholds({ average: 95 }));
    await settle(fixture);
    expect(text(fixture)).toContain('Saved.');
    expect(save(fixture).getAttribute('aria-disabled')).toBe('true');
  });

  // Whole percentages from 1 to 100, the minimum never above the average: said, and nothing sent.
  it('says what is wrong with a value before anything is sent', async () => {
    const { fixture, http } = await render();
    await answerLoad(fixture, http);
    await settle(fixture);

    await type(fixture, 'minimum', '95');
    expect(text(fixture)).toContain('The minimum may not be above the average.');
    await type(fixture, 'average', '0');
    expect(text(fixture)).toContain('Please enter a whole number from 1 to 100.');
    save(fixture).click();
    await settle(fixture);
    http.expectNone({ url: THRESHOLDS, method: 'PUT' });
    // The field with the wrong value takes focus, so its error is read out.
    expect(document.activeElement).toBe(field(fixture, 'average'));
    await type(fixture, 'average', '90');
    save(fixture).click();
    await settle(fixture);
    expect(document.activeElement).toBe(field(fixture, 'minimum'));
  });

  it('goes back to the defaults, to be saved', async () => {
    const { fixture, http } = await render();
    await answerLoad(fixture, http);
    await settle(fixture);

    clickButton(fixture, 'Back to the defaults');
    await settle(fixture);
    expect(field(fixture, 'average').value).toBe('85');
    expect(field(fixture, 'minimum').value).toBe('70');
    // At the defaults, the way back goes.
    expect(text(fixture)).not.toContain('Back to the defaults');
    expect(document.activeElement).toBe(field(fixture, 'average'));
    save(fixture).click();
    await settle(fixture);
    expect(http.expectOne({ url: THRESHOLDS, method: 'PUT' }).request.body).toEqual({
      average: 85,
      minimum: 70,
    });
  });

  it('says it when the settings cannot be loaded, and tries again', async () => {
    const { fixture, http } = await render();
    // One part missing is the page missing: it shows all or says it could not.
    http.expectOne(THRESHOLDS).flush(thresholds());
    http.expectOne(TAX_IDS).flush({ vatId: null, taxNumber: null });
    http.expectOne(CHART).flush({ chart: 'SKR03' });
    http.expectOne(LINES).flush({ lines: [], main: null });
    http.expectOne(SITES).flush(null, { status: 500, statusText: 'Server Error' });
    await settle(fixture);
    expect(text(fixture)).toContain('The settings could not be loaded.');
    expect(text(fixture)).not.toContain('Checking the analysis');

    clickButton(fixture, 'Try again');
    await settle(fixture);
    http.expectOne(THRESHOLDS).flush(null, { status: 500, statusText: 'Server Error' });
    http.expectOne(TAX_IDS).flush({ vatId: null, taxNumber: null });
    http.expectOne(CHART).flush({ chart: 'SKR03' });
    http.expectOne(LINES).flush({ lines: [], main: null });
    http.expectOne(SITES).flush([]);
    await settle(fixture);
    // Failed again: trying again keeps focus.
    expect(document.activeElement?.id).toBe('settings-retry');

    clickButton(fixture, 'Try again');
    await settle(fixture);
    await answerLoad(fixture, http, {
      thresholds: thresholds({ changedBy: undefined, changedAt: null }),
    });
    expect(field(fixture, 'average').value).toBe('90');
    expect(document.activeElement?.id).toBe('settings-heading');
    // Never changed: no line saying who did.
    expect(text(fixture)).not.toContain('Last changed');
  });

  it('turns read-only when the right to change was taken meanwhile', async () => {
    const { fixture, http } = await render();
    await answerLoad(fixture, http);
    await settle(fixture);

    await type(fixture, 'average', '95');
    save(fixture).click();
    await settle(fixture);
    http.expectOne({ url: THRESHOLDS, method: 'PUT' }).flush(null, {
      status: 403,
      statusText: 'Forbidden',
    });
    await settle(fixture);
    http
      .expectOne('/api/organizations')
      .flush([{ ...organization('org-1', 'Muster GmbH'), permissions: VIEWER }]);
    await settle(fixture);
    http.match('/api/auth/organization').forEach((request) => request.flush({}));
    await settle(fixture);

    expect(text(fixture)).toContain('Only owners and administrators can change the settings.');
    // Save went with the right: why it did not save is still said, and has focus.
    expect(text(fixture)).toContain('You may no longer change the settings of this organization.');
    expect(document.activeElement?.id).toBe('thresholds-failure');
  });

  // Trying again would not help: what the server refused is said.
  it('says which values are allowed when the server refuses them', async () => {
    const { fixture, http } = await render();
    await answerLoad(fixture, http);
    await settle(fixture);

    await type(fixture, 'average', '95');
    save(fixture).click();
    await settle(fixture);
    http.expectOne({ url: THRESHOLDS, method: 'PUT' }).flush(null, {
      status: 400,
      statusText: 'Bad Request',
    });
    await settle(fixture);
    expect(text(fixture)).toContain('These values were not accepted');
  });

  it('keeps a long name of the organization and of the person in their lines', async () => {
    const long = 'Muster Handels- und Dienstleistungsgesellschaft für Bürobedarf mbH & Co. KG';
    const { fixture, http } = await render(OWNER, long);
    await answerLoad(fixture, http, {
      thresholds: thresholds({
        changedBy: { firstName: 'Maximiliane-Theresa', lastName: 'von Oberhausen-Wittgenstein' },
      }),
    });
    await settle(fixture);

    expect(text(fixture)).toContain(`What holds for ${long}`);
    expect(text(fixture)).toContain('Maximiliane-Theresa von Oberhausen-Wittgenstein');
  });
});
