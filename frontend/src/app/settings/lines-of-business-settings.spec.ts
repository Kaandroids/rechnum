import { ComponentFixture } from '@angular/core/testing';
import { settle } from '../auth/testing';
import { organization, VIEWER } from '../organization/testing';
import { answerLoad, field, LINES, renderSettings, saveOf, type } from './testing';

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

    expect(chip(fixture, 'WHOLESALE').getAttribute('aria-pressed')).toBe('true');
    expect(chip(fixture, 'RETAIL').getAttribute('aria-pressed')).toBe('false');
    expect(button(fixture, 'Remove: Fahrradwerkstatt')).toBeDefined();
    expect(Array.from(main(fixture).options).map((option) => option.textContent?.trim())).toEqual([
      'Wholesale',
      'Online retail',
      'Fahrradwerkstatt',
    ]);
    expect(main(fixture).value).toBe('WHOLESALE');
    expect(save(fixture).getAttribute('aria-disabled')).toBe('true');
  });

  // None yet: chosen from the list, one alone is the main without a choice of it.
  it('chooses from the list where none is given, and saves', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http, { linesOfBusiness: { lines: [], main: null } });

    expect(section(fixture)).toContain(
      'No line of business chosen: the analysis then assigns without one.',
    );
    chip(fixture, 'CRAFTS').click();
    await settle(fixture);
    expect(main(fixture)).toBeNull();
    save(fixture).click();
    await settle(fixture);

    const request = http.expectOne({ url: LINES, method: 'PUT' });
    expect(request.request.body).toEqual({ lines: [{ code: 'CRAFTS' }], main: 0 });
    request.flush({ lines: [{ code: 'CRAFTS' }], main: 0 });
    await settle(fixture);
    expect(section(fixture)).toContain('Saved.');
    expect(save(fixture).getAttribute('aria-disabled')).toBe('true');
  });

  // Several ways of writing one are one; words that name a listed one choose it.
  it('adds own words once, and takes a listed one as such', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http);

    button(fixture, 'Add').click();
    await settle(fixture);
    expect(section(fixture)).toContain('Please describe the line of business.');
    expect(document.activeElement).toBe(field(fixture, 'own'));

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
  });

  // The main one picked; removed, the first left takes its place.
  it('saves the main one picked, and takes the first when it is removed', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http);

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

    button(fixture, 'Remove: Fahrradwerkstatt').click();
    await settle(fixture);
    expect(main(fixture).value).toBe('WHOLESALE');
    expect(save(fixture).getAttribute('aria-disabled')).toBeNull();
  });

  it('says it when they could not be saved', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http);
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

    expect(section(fixture)).toContain('No line of business given yet.');
  });
});
