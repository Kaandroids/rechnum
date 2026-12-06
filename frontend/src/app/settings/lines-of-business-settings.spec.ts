import { ComponentFixture } from '@angular/core/testing';
import { settle } from '../auth/testing';
import { organization, VIEWER } from '../organization/testing';
import { answerLoad, field, LINES, openSection, renderSettings, saveOf, type } from './testing';

describe('LinesOfBusinessSettings', () => {
  const save = (fixture: ComponentFixture<unknown>) => saveOf(fixture, 'lines-heading');
  const LONG = 'Herstellung und Vertrieb nachhaltiger Verpackungen für Lebensmittel und Kosmetik';

  function host(fixture: ComponentFixture<unknown>): HTMLElement {
    return (fixture.nativeElement as HTMLElement).querySelector(
      'section[aria-labelledby="lines-heading"]',
    )!;
  }

  function section(fixture: ComponentFixture<unknown>): string {
    return host(fixture).textContent?.replace(/\s+/g, ' ') ?? '';
  }

  function chip(fixture: ComponentFixture<unknown>, code: string): HTMLButtonElement {
    return host(fixture).querySelector(`[data-code="${code}"]`)!;
  }

  function button(fixture: ComponentFixture<unknown>, label: string): HTMLButtonElement {
    return Array.from(host(fixture).querySelectorAll('button')).find(
      (each) => each.getAttribute('aria-label') === label || each.textContent?.trim() === label,
    )!;
  }

  function main(fixture: ComponentFixture<unknown>): HTMLSelectElement {
    return host(fixture).querySelector('[data-field="main"]')!;
  }

  it('shows the lines chosen, own words removable, and the main one', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http);
    await openSection(fixture, 'lines');

    expect(chip(fixture, 'WHOLESALE').getAttribute('aria-pressed')).toBe('true');
    expect(chip(fixture, 'RETAIL').getAttribute('aria-pressed')).toBe('false');
    expect(button(fixture, 'Remove Fahrradwerkstatt')).toBeDefined();
    expect(Array.from(main(fixture).options).map((option) => option.textContent?.trim())).toEqual([
      'Wholesale',
      'Online retail',
      'Fahrradwerkstatt',
    ]);
    expect(main(fixture).value).toBe('WHOLESALE');
    expect(save(fixture).getAttribute('aria-disabled')).toBe('true');
    // rechnum's list as tiles in one grid, the own words listed apart under it, no intro.
    const grid = host(fixture).querySelector('[role="group"]')!;
    expect(grid.className).toContain('lg:grid-cols-3');
    expect(grid.querySelectorAll('button[aria-pressed]').length).toBe(17);
    expect(grid.textContent).not.toContain('Fahrradwerkstatt');
    expect(host(fixture).querySelector('ul li')?.textContent).toContain('Fahrradwerkstatt');
    expect(section(fixture)).not.toContain('What your company earns its money with');
    expect(host(fixture).querySelector('[data-chosen]')?.textContent?.trim()).toBe('3 chosen');
  });

  // None yet: chosen from the list, one alone is the main without a choice of it.
  it('chooses from the list where none is given, and saves', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http, { linesOfBusiness: { lines: [], main: null } });
    await openSection(fixture, 'lines');

    expect(section(fixture)).toContain(
      'No line of business chosen: the analysis then assigns without one.',
    );
    // Nothing is assigned again by itself (#538): said while changed, and once saved, by a region
    // that was there before.
    expect(host(fixture).querySelector('[data-assignment-note]')).toBeNull();
    expect(host(fixture).querySelector('[data-assignment-said]')?.textContent?.trim()).toBe('');
    chip(fixture, 'CRAFTS').click();
    await settle(fixture);
    expect(host(fixture).querySelector('[data-assignment-note]')?.textContent).toContain(
      'and for an invoice with accounts once it is changed.',
    );
    expect(host(fixture).querySelector('[data-assignment-said]')?.textContent).toContain(
      'Counts for invoices whose accounts are assigned afterwards,',
    );
    expect(host(fixture).querySelector('[data-chosen]')?.textContent?.trim()).toBe('1 chosen');
    expect(section(fixture)).not.toContain('No line of business chosen');
    expect(main(fixture)).toBeNull();
    save(fixture).click();
    await settle(fixture);

    const request = http.expectOne({ url: LINES, method: 'PUT' });
    expect(request.request.body).toEqual({ lines: [{ code: 'CRAFTS' }], main: 0 });
    request.flush({ lines: [{ code: 'CRAFTS' }], main: 0 });
    await settle(fixture);
    expect(section(fixture)).toContain('Saved.');
    expect(host(fixture).querySelector('[data-assignment-note]')).not.toBeNull();
    expect(save(fixture).getAttribute('aria-disabled')).toBe('true');
  });

  // Several ways of writing one are one; words that name a listed one choose it.
  it('adds own words once, and takes a listed one as such', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http);
    await openSection(fixture, 'lines');

    button(fixture, 'Add').click();
    await settle(fixture);
    expect(section(fixture)).toContain('Please describe the line of business.');
    expect(document.activeElement).toBe(field(fixture, 'own'));
    // Typing takes it back.
    await type(fixture, 'own', 'F');
    expect(section(fixture)).not.toContain('Please describe the line of business.');

    await type(fixture, 'own', '  fahrradWERKSTATT ');
    button(fixture, 'Add').click();
    await settle(fixture);
    expect(section(fixture)).toContain('This line of business is chosen already.');

    await type(fixture, 'own', 'retail');
    button(fixture, 'Add').click();
    await settle(fixture);
    expect(chip(fixture, 'RETAIL').getAttribute('aria-pressed')).toBe('true');

    await type(fixture, 'own', `  ${LONG} `);
    button(fixture, 'Add').click();
    await settle(fixture);
    expect(field(fixture, 'own').value).toBe('');
    expect(section(fixture)).toContain(LONG);
    // Said, as a chip alone shows nothing to a screen reader.
    expect(host(fixture).querySelector('span[role=status].text-muted')?.textContent).toContain(
      `${LONG} added.`,
    );
  });

  // The button that removed it goes: focus goes to the next own one, else the field.
  it('keeps focus in the list when an own line is removed', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http, {
      linesOfBusiness: { lines: [{ own: 'Imkerei' }, { own: 'Fahrradwerkstatt' }], main: 0 },
    });
    await openSection(fixture, 'lines');

    button(fixture, 'Remove Imkerei').click();
    await settle(fixture);
    expect(document.activeElement).toBe(button(fixture, 'Remove Fahrradwerkstatt'));
    expect(host(fixture).querySelector('span[role=status].text-muted')?.textContent).toContain(
      'Imkerei removed.',
    );

    button(fixture, 'Remove Fahrradwerkstatt').click();
    await settle(fixture);
    expect(document.activeElement).toBe(field(fixture, 'own'));
  });

  // Focus is on the field already when Enter adds: the error is said at once, also a second time.
  it('says what keeps own words from being added, each time', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http);
    await openSection(fixture, 'lines');
    const alert = () => host(fixture).querySelector('[role=alert]')?.textContent?.trim();

    button(fixture, 'Add').click();
    await settle(fixture);
    expect(alert()).toBe('Please describe the line of business.');
    // Written anew, so a screen reader says it again, though the words are the same.
    const writes: MutationRecord[] = [];
    const watching = new MutationObserver((records) => writes.push(...records));
    watching.observe(host(fixture).querySelector('[role=alert]')!, {
      childList: true,
      characterData: true,
      subtree: true,
    });
    button(fixture, 'Add').click();
    await settle(fixture);
    watching.disconnect();
    expect(writes.length).toBeGreaterThan(0);
    expect(alert()).toBe('Please describe the line of business.');
  });

  // The main one picked; removed, the first left takes its place.
  it('saves the main one picked, and takes the first when it is removed', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http);
    await openSection(fixture, 'lines');

    main(fixture).value = 'own:fahrradwerkstatt';
    main(fixture).dispatchEvent(new Event('change'));
    await settle(fixture);
    save(fixture).click();
    await settle(fixture);
    const request = http.expectOne({ url: LINES, method: 'PUT' });
    expect(request.request.body).toEqual({
      lines: [{ code: 'WHOLESALE' }, { code: 'ONLINE_RETAIL' }, { own: 'Fahrradwerkstatt' }],
      main: 2,
    });
    request.flush({
      lines: [{ code: 'WHOLESALE' }, { code: 'ONLINE_RETAIL' }, { own: 'Fahrradwerkstatt' }],
      main: 2,
    });
    await settle(fixture);
    expect(section(fixture)).toContain('Saved.');
    // Another main one is a change: no longer saved.
    main(fixture).value = 'WHOLESALE';
    main(fixture).dispatchEvent(new Event('change'));
    await settle(fixture);
    expect(section(fixture)).not.toContain('Saved.');

    button(fixture, 'Remove Fahrradwerkstatt').click();
    await settle(fixture);
    expect(main(fixture).value).toBe('WHOLESALE');
    expect(save(fixture).getAttribute('aria-disabled')).toBeNull();
  });

  // At least one stays, as the setup requires one (#525): none is not sent, and said why.
  it('keeps at least one line of business, saying why', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http);
    await openSection(fixture, 'lines');

    chip(fixture, 'WHOLESALE').click();
    chip(fixture, 'ONLINE_RETAIL').click();
    button(fixture, 'Remove Fahrradwerkstatt').click();
    await settle(fixture);
    save(fixture).click();
    await settle(fixture);

    http.expectNone({ url: LINES, method: 'PUT' });
    expect(document.activeElement?.id).toBe('lines-none');
    expect(document.activeElement?.textContent).toContain(
      'Choose at least one line of business: rechnum proposes the accounts by it.',
    );
    // Said before Save too, where the count stands, not that none is fine.
    expect(host(fixture).querySelector('[data-chosen]')?.textContent).toContain(
      'Choose at least one line of business',
    );

    // One chosen again: the requirement is met and no longer said; none again is said only at Save.
    chip(fixture, 'RETAIL').click();
    await settle(fixture);
    expect(host(fixture).querySelector('#lines-none')).toBeNull();
    expect(host(fixture).querySelector('[data-chosen]')?.textContent?.trim()).toBe('1 chosen');
    chip(fixture, 'RETAIL').click();
    await settle(fixture);
    expect(host(fixture).querySelector('#lines-none')).toBeNull();
  });

  // At most as many as the server takes, said where the person adds.
  it('takes at most 30, and says so where one is added', async () => {
    const { fixture, http } = await renderSettings();
    const own = Array.from({ length: 30 }, (_, index) => ({ own: `Branche ${index + 1}` }));
    await answerLoad(fixture, http, { linesOfBusiness: { lines: own, main: 0 } });
    await openSection(fixture, 'lines');

    chip(fixture, 'RETAIL').click();
    await settle(fixture);
    expect(chip(fixture, 'RETAIL').getAttribute('aria-pressed')).toBe('false');
    expect(section(fixture)).toContain('At most 30 lines of business.');
    await type(fixture, 'own', 'Imkerei');
    button(fixture, 'Add').click();
    await settle(fixture);
    expect(section(fixture)).not.toContain('Imkerei');
  });

  // Own words written anew in other case are a change to save.
  it('saves a change of the case alone', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http, {
      linesOfBusiness: { lines: [{ own: 'fahrradwerkstatt' }], main: 0 },
    });
    await openSection(fixture, 'lines');

    button(fixture, 'Remove fahrradwerkstatt').click();
    await settle(fixture);
    await type(fixture, 'own', 'Fahrradwerkstatt');
    button(fixture, 'Add').click();
    await settle(fixture);

    expect(save(fixture).getAttribute('aria-disabled')).toBeNull();
  });

  // Changed again while it was saved: kept, and still to save, not dropped for the answer.
  it('keeps what was changed while saving', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http);
    await openSection(fixture, 'lines');
    chip(fixture, 'RETAIL').click();
    await settle(fixture);
    save(fixture).click();
    await settle(fixture);
    const request = http.expectOne({ url: LINES, method: 'PUT' });

    chip(fixture, 'CONSTRUCTION').click();
    await settle(fixture);
    request.flush({ ...request.request.body });
    await settle(fixture);

    expect(chip(fixture, 'CONSTRUCTION').getAttribute('aria-pressed')).toBe('true');
    expect(section(fixture)).not.toContain('Saved.');
    expect(save(fixture).getAttribute('aria-disabled')).toBeNull();
  });

  it('says it when they could not be saved', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http);
    await openSection(fixture, 'lines');
    chip(fixture, 'RETAIL').click();
    await settle(fixture);
    save(fixture).click();
    await settle(fixture);

    http
      .expectOne({ url: LINES, method: 'PUT' })
      .flush(null, { status: 400, statusText: 'Bad Request' });
    await settle(fixture);

    expect(section(fixture)).toContain('These lines of business were not accepted');
    expect(chip(fixture, 'RETAIL').getAttribute('aria-pressed')).toBe('true');
  });

  it('turns read-only when the right to change them is gone', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http);
    await openSection(fixture, 'lines');
    chip(fixture, 'RETAIL').click();
    await settle(fixture);
    save(fixture).click();
    await settle(fixture);

    http
      .expectOne({ url: LINES, method: 'PUT' })
      .flush(null, { status: 403, statusText: 'Forbidden' });
    await settle(fixture);
    http
      .expectOne('/api/organizations')
      .flush([{ ...organization('org-1', 'Muster GmbH'), permissions: VIEWER }]);
    await settle(fixture);
    http.match('/api/auth/organization').forEach((request) => request.flush({}));
    await settle(fixture);

    expect(document.activeElement?.id).toBe('lines-failure');
    expect(chip(fixture, 'RETAIL')).toBeNull();
  });

  it('shows them as a list with the main one, to a member who may not change them', async () => {
    const { fixture, http } = await renderSettings(VIEWER);
    await answerLoad(fixture, http, {
      linesOfBusiness: { lines: [{ code: 'WHOLESALE' }, { own: LONG }], main: 1 },
    });
    await openSection(fixture, 'lines');

    const items = Array.from(host(fixture).querySelectorAll('li')).map((each) =>
      each.textContent?.replace(/\s+/g, ' ').trim(),
    );
    expect(items).toEqual(['Wholesale', `${LONG} · Main line of business`]);
    expect(chip(fixture, 'WHOLESALE')).toBeNull();
    expect(save(fixture)).toBeUndefined();
  });

  it('says none is given, to a member who may not change them', async () => {
    const { fixture, http } = await renderSettings(VIEWER);
    await answerLoad(fixture, http, { linesOfBusiness: { lines: [], main: null } });
    await openSection(fixture, 'lines');

    expect(section(fixture)).toContain('No line of business given yet.');
  });
});
