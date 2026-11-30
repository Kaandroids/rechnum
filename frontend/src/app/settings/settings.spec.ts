import { ComponentFixture, TestBed } from '@angular/core/testing';
import { clickButton, settle, text } from '../auth/testing';
import { Session } from '../auth/session';
import { organization, VIEWER } from '../organization/testing';
import { Settings } from './settings';
import {
  answerLoad,
  field,
  HAMBURG,
  LINES,
  openSection,
  OWNER,
  renderSettings,
  saveOf,
  site,
  SITES,
  TAX_IDS,
  THRESHOLDS,
  thresholds,
  toggleOf,
  type,
} from './testing';

describe('Settings', () => {
  const render = renderSettings;
  const save = (fixture: ComponentFixture<unknown>) => saveOf(fixture, 'thresholds-heading');

  /** What a new organization has: rechnum's defaults, nothing else. */
  const NOTHING_SET = {
    thresholds: thresholds({ average: 85, minimum: 70, changedBy: undefined, changedAt: null }),
    taxIds: { vatId: null, taxNumber: null, smallBusiness: false },
    linesOfBusiness: { lines: [], main: null },
    sites: [],
  };

  function page(fixture: ComponentFixture<unknown>): HTMLElement {
    return fixture.nativeElement as HTMLElement;
  }

  /** What a section's row says, without what opens below it. */
  function row(fixture: ComponentFixture<unknown>, heading: string): string {
    const item = page(fixture).querySelector(`#${heading}`)!.closest('li')!;
    return (item.firstElementChild?.textContent ?? '').replace(/\s+/g, ' ').trim();
  }

  function panel(fixture: ComponentFixture<unknown>, section: string): HTMLElement {
    return page(fixture).querySelector(`#${section}-panel`)!;
  }

  function progress(fixture: ComponentFixture<unknown>): HTMLElement | null {
    return page(fixture).querySelector('[role="progressbar"]');
  }

  function nextStep(fixture: ComponentFixture<unknown>): HTMLButtonElement | null {
    return page(fixture).querySelector('#settings-next');
  }

  function dialog(): string {
    return document.querySelector('ui-confirm-dialog')?.textContent?.replace(/\s+/g, ' ') ?? '';
  }

  async function answer(fixture: ComponentFixture<unknown>, label: string) {
    Array.from(document.querySelectorAll<HTMLButtonElement>('ui-confirm-dialog button'))
      .find((each) => each.textContent?.trim() === label)!
      .click();
    await settle(fixture);
    await settle(fixture);
  }

  function cancelOf(fixture: ComponentFixture<unknown>, section: string): HTMLButtonElement {
    return Array.from(panel(fixture, section).querySelectorAll('button')).find(
      (button) => button.textContent?.trim() === 'Cancel',
    )!;
  }

  async function leave(fixture: ComponentFixture<unknown>): Promise<boolean | Promise<boolean>> {
    const asking = (fixture.componentInstance as Settings).mayLeave();
    await settle(fixture);
    return asking;
  }

  describe('as a setup with its progress', () => {
    it('shows what holds in every row, and nothing to set up when all is done', async () => {
      const { fixture, http } = await render();
      expect(text(fixture)).toContain('Loading the settings…');
      expect(page(fixture).querySelector('[aria-busy="true"]')).not.toBeNull();

      await answerLoad(fixture, http);

      expect(text(fixture)).toContain('What holds for Muster GmbH, and what is still missing.');
      expect(row(fixture, 'thresholds-heading')).toContain('90 % on average, 75 % for each value');
      expect(row(fixture, 'thresholds-heading')).toContain(
        'Last changed by Anna Neumann on Nov 20, 2026',
      );
      expect(row(fixture, 'tax-ids-heading')).toContain(
        'VAT id DE123456788 · Tax number 37/123/45678',
      );
      expect(row(fixture, 'lines-heading')).toContain('Wholesale, Online retail, Fahrradwerkstatt');
      expect(row(fixture, 'sites-heading')).toContain('Muster GmbH, Berlin · 1 further site');
      // Every mark says done, in words too.
      for (const heading of ['thresholds', 'tax-ids', 'lines', 'sites']) {
        expect(page(fixture).querySelector(`#${heading}-heading`)?.textContent).toContain('done');
      }
      expect(text(fixture)).not.toContain('Missing');
      // All done: no setup and no next step.
      expect(progress(fixture)).toBeNull();
      expect(text(fixture)).not.toContain('Setup:');
      expect(nextStep(fixture)).toBeNull();
      // Every row closed; each opens its own section.
      for (const section of ['thresholds', 'tax-ids', 'lines', 'sites']) {
        const toggle = toggleOf(fixture, section);
        expect(toggle.textContent?.trim()).toBe('Edit');
        expect(toggle.getAttribute('aria-expanded')).toBe('false');
        expect(toggle.getAttribute('aria-controls')).toBe(`${section}-panel`);
        expect(panel(fixture, section).hidden).toBe(true);
      }
      // The chart of accounts has its own page, not a row here.
      expect(page(fixture).querySelector('#chart-heading')).toBeNull();
      expect(text(fixture)).not.toContain('Chart of accounts');
      http.expectNone((request) => request.url.endsWith('/settings/chart'));
    });

    it('says what is missing for a new organization, and leads to the first step', async () => {
      const { fixture, http } = await render();
      await answerLoad(fixture, http, NOTHING_SET);

      expect(text(fixture)).toContain('Setup: 1 of 4 done');
      expect(progress(fixture)?.getAttribute('aria-valuenow')).toBe('1');
      expect(progress(fixture)?.getAttribute('aria-valuemin')).toBe('0');
      expect(progress(fixture)?.getAttribute('aria-valuemax')).toBe('4');
      expect(progress(fixture)?.getAttribute('aria-label')).toBe('Setup');
      expect(text(fixture)).toContain(
        'The more complete your details, the better the analysis assigns your invoices.',
      );
      expect(row(fixture, 'thresholds-heading')).toContain('85 % on average, 70 % for each value');
      expect(row(fixture, 'thresholds-heading')).toContain("rechnum's default");
      expect(row(fixture, 'tax-ids-heading')).toContain(
        'Missing · Without them rechnum cannot tell whether an invoice is addressed to your company.',
      );
      expect(row(fixture, 'lines-heading')).toContain(
        'Missing · Without them the analysis proposes accounts with no regard to your business.',
      );
      expect(row(fixture, 'sites-heading')).toContain('Missing · Add at least your head office.');
      expect(page(fixture).querySelector('#tax-ids-heading')?.textContent).toContain('missing');
      expect(toggleOf(fixture, 'tax-ids').textContent?.trim()).toBe('Set up');
      expect(toggleOf(fixture, 'thresholds').textContent?.trim()).toBe('Edit');

      expect(nextStep(fixture)?.textContent?.trim()).toBe('Enter the tax ids');
      nextStep(fixture)!.click();
      await settle(fixture);
      expect(toggleOf(fixture, 'tax-ids').getAttribute('aria-expanded')).toBe('true');
      expect(panel(fixture, 'tax-ids').hidden).toBe(false);
      expect(document.activeElement).toBe(field(fixture, 'vat-id'));
    });

    // Saved in a section: its row, the marks, the progress and the next step follow at once.
    it('updates the row and the progress with what a section saved', async () => {
      const { fixture, http } = await render();
      await answerLoad(fixture, http, NOTHING_SET);

      await openSection(fixture, 'tax-ids');
      await type(fixture, 'vat-id', 'DE123456788');
      saveOf(fixture, 'tax-ids-heading').click();
      await settle(fixture);
      http
        .expectOne({ url: TAX_IDS, method: 'PUT' })
        .flush({ vatId: 'DE123456788', taxNumber: null, smallBusiness: false });
      await settle(fixture);

      expect(row(fixture, 'tax-ids-heading')).toContain('VAT id DE123456788');
      expect(row(fixture, 'tax-ids-heading')).not.toContain('Tax number');
      expect(text(fixture)).toContain('Setup: 2 of 4 done');
      expect(progress(fixture)?.getAttribute('aria-valuenow')).toBe('2');
      expect(nextStep(fixture)?.textContent?.trim()).toBe('Choose lines of business');

      // The next step closes the open section, nothing being unsaved, and starts in its list.
      nextStep(fixture)!.click();
      await settle(fixture);
      expect(panel(fixture, 'tax-ids').hidden).toBe(true);
      expect(document.activeElement?.getAttribute('data-code')).toBe('RETAIL');
      (document.activeElement as HTMLButtonElement).click();
      await settle(fixture);
      saveOf(fixture, 'lines-heading').click();
      await settle(fixture);
      http.expectOne({ url: LINES, method: 'PUT' }).flush({ lines: [{ code: 'RETAIL' }], main: 0 });
      await settle(fixture);
      expect(row(fixture, 'lines-heading')).toContain('Retail');
      expect(text(fixture)).toContain('Setup: 3 of 4 done');

      expect(nextStep(fixture)?.textContent?.trim()).toBe('Add the head office');
      nextStep(fixture)!.click();
      await settle(fixture);
      // The site's form opens at once.
      expect(document.activeElement).toBe(field(fixture, 'site-name'));
      // Pressed again, it keeps what is typed in it.
      await type(fixture, 'site-name', 'Muster GmbH');
      nextStep(fixture)!.click();
      await settle(fixture);
      expect(field(fixture, 'site-name').value).toBe('Muster GmbH');
      expect(document.activeElement).toBe(field(fixture, 'site-name'));
      await type(fixture, 'site-city', 'Berlin');
      Array.from(panel(fixture, 'sites').querySelectorAll('button'))
        .find((button) => button.textContent?.trim() === 'Save')!
        .click();
      await settle(fixture);
      http.expectOne({ url: SITES, method: 'POST' }).flush([site()]);
      await settle(fixture);

      expect(row(fixture, 'sites-heading')).toContain('Muster GmbH, Berlin');
      expect(row(fixture, 'sites-heading')).not.toContain('further');
      // All done: the setup goes.
      expect(progress(fixture)).toBeNull();
      expect(nextStep(fixture)).toBeNull();
    });

    it('counts the further sites, and names the head office without a city', async () => {
      const { fixture, http } = await render();
      await answerLoad(fixture, http, {
        sites: [
          site({ city: '' }),
          HAMBURG,
          site({ id: 'site-3', name: 'Büro München', headOffice: false }),
        ],
      });

      expect(row(fixture, 'sites-heading')).toContain('Muster GmbH · 2 further sites');
    });

    it('keeps long names in their lines', async () => {
      const long = 'Muster Handels- und Dienstleistungsgesellschaft für Bürobedarf mbH & Co. KG';
      const { fixture, http } = await render(OWNER, long);
      await answerLoad(fixture, http, {
        thresholds: thresholds({
          changedBy: { firstName: 'Maximiliane-Theresa', lastName: 'von Oberhausen-Wittgenstein' },
        }),
        linesOfBusiness: { lines: [{ own: long }], main: 0 },
        sites: [site({ name: long })],
      });

      expect(text(fixture)).toContain(`What holds for ${long}`);
      expect(row(fixture, 'thresholds-heading')).toContain(
        'Maximiliane-Theresa von Oberhausen-Wittgenstein',
      );
      expect(row(fixture, 'lines-heading')).toContain(long);
      expect(row(fixture, 'sites-heading')).toContain(`${long}, Berlin`);
    });

    // Every member sees what holds; only owners and admins change it.
    it('shows a member who may not change them the same rows, to look at', async () => {
      const { fixture, http } = await render(VIEWER);
      // Nothing shown yet: no word on what holds.
      expect(text(fixture)).not.toContain('Only owners and administrators');
      await answerLoad(fixture, http, NOTHING_SET);

      expect(text(fixture)).toContain('Only owners and administrators can change the settings.');
      // Nothing to set up for them, even with steps missing.
      expect(progress(fixture)).toBeNull();
      expect(nextStep(fixture)).toBeNull();
      expect(row(fixture, 'tax-ids-heading')).toContain('Missing');
      for (const section of ['thresholds', 'tax-ids', 'lines', 'sites']) {
        expect(toggleOf(fixture, section).textContent?.trim()).toBe('Show');
      }

      await openSection(fixture, 'thresholds');
      expect(panel(fixture, 'thresholds').hidden).toBe(false);
      const value = (name: string) =>
        panel(fixture, 'thresholds')
          .querySelector(`[data-value="${name}"]`)
          ?.textContent?.replace(/\s+/g, ' ');
      expect(value('minimum')).toBe('70 %');
      expect(value('average')).toBe('85 %');
      const shown = panel(fixture, 'thresholds').textContent?.replace(/\s+/g, ' ') ?? '';
      expect(shown).toContain('At least for each value');
      expect(shown).toContain('Default: 70 %');
      expect(shown).toContain('Default: 85 %');
      expect(field(fixture, 'minimum')).toBeNull();
      expect(save(fixture)).toBeUndefined();
      expect(text(fixture)).not.toContain('Holds for invoices analysed after saving.');
    });

    it('says it when the settings cannot be loaded, and tries again', async () => {
      const { fixture, http } = await render();
      // One part missing is the page missing: it shows all or says it could not.
      http.expectOne(THRESHOLDS).flush(thresholds());
      http.expectOne(TAX_IDS).flush({ vatId: null, taxNumber: null, smallBusiness: false });
      http.expectOne(LINES).flush({ lines: [], main: null });
      http.expectOne(SITES).flush(null, { status: 500, statusText: 'Server Error' });
      await settle(fixture);
      expect(text(fixture)).toContain('The settings could not be loaded.');
      expect(text(fixture)).not.toContain('When you check an invoice');
      // Nothing known: no step offered.
      expect(nextStep(fixture)).toBeNull();

      clickButton(fixture, 'Try again');
      await settle(fixture);
      http.expectOne(THRESHOLDS).flush(null, { status: 500, statusText: 'Server Error' });
      http.expectOne(TAX_IDS).flush({ vatId: null, taxNumber: null, smallBusiness: false });
      http.expectOne(LINES).flush({ lines: [], main: null });
      http.expectOne(SITES).flush([]);
      await settle(fixture);
      // Failed again: trying again keeps focus.
      expect(document.activeElement?.id).toBe('settings-retry');

      clickButton(fixture, 'Try again');
      await settle(fixture);
      await answerLoad(fixture, http);
      expect(text(fixture)).toContain('When you check an invoice');
      expect(document.activeElement?.id).toBe('settings-heading');
    });
  });

  describe('one section at a time', () => {
    it('opens one, closing the other, and marks the open row', async () => {
      const { fixture, http } = await render();
      await answerLoad(fixture, http);

      await openSection(fixture, 'thresholds');
      const item = (section: string) => toggleOf(fixture, section).closest('li')!;
      expect(item('thresholds').classList).toContain('border-l-ink');
      expect(toggleOf(fixture, 'thresholds').getAttribute('aria-expanded')).toBe('true');

      await openSection(fixture, 'tax-ids');
      expect(panel(fixture, 'thresholds').hidden).toBe(true);
      expect(panel(fixture, 'tax-ids').hidden).toBe(false);
      expect(item('thresholds').classList).not.toContain('border-l-ink');
      expect(item('tax-ids').classList).toContain('border-l-ink');
      // Nothing changed: nothing asked.
      expect(dialog()).toBe('');

      // Its own button closes it again.
      await openSection(fixture, 'tax-ids');
      expect(panel(fixture, 'tax-ids').hidden).toBe(true);
      expect(toggleOf(fixture, 'tax-ids').getAttribute('aria-expanded')).toBe('false');
    });

    it('asks before another section drops unsaved changes', async () => {
      const { fixture, http } = await render();
      await answerLoad(fixture, http);
      await openSection(fixture, 'thresholds');
      await type(fixture, 'minimum', '80');

      await openSection(fixture, 'tax-ids');
      expect(dialog()).toContain('Unsaved changes');
      expect(dialog()).toContain('Your changes to when you check an invoice are not saved yet.');
      await answer(fixture, 'Keep editing');
      expect(panel(fixture, 'thresholds').hidden).toBe(false);
      expect(panel(fixture, 'tax-ids').hidden).toBe(true);
      expect(field(fixture, 'minimum').value).toBe('80');

      await openSection(fixture, 'tax-ids');
      await answer(fixture, 'Discard changes');
      expect(panel(fixture, 'tax-ids').hidden).toBe(false);
      expect(panel(fixture, 'thresholds').hidden).toBe(true);
      // Dropped: opened again, it holds what is saved.
      expect(field(fixture, 'minimum').value).toBe('75');
    });

    it('names the section whose changes would go', async () => {
      const { fixture, http } = await render();
      await answerLoad(fixture, http);

      await openSection(fixture, 'tax-ids');
      await type(fixture, 'tax-number', '1');
      await openSection(fixture, 'lines');
      expect(dialog()).toContain('Your changes to the tax ids are not saved yet.');
      await answer(fixture, 'Discard changes');

      await type(fixture, 'own', 'Imkerei');
      await openSection(fixture, 'sites');
      expect(dialog()).toContain('Your changes to the lines of business are not saved yet.');
      await answer(fixture, 'Discard changes');
      expect(field(fixture, 'own').value).toBe('');

      clickButton(fixture, 'Add site');
      await settle(fixture);
      await type(fixture, 'site-name', 'Büro');
      await openSection(fixture, 'sites');
      expect(dialog()).toContain('Your changes to the sites are not saved yet.');
      await answer(fixture, 'Discard changes');
      expect(field(fixture, 'site-name')).toBeNull();
    });

    it('asks on Cancel only with changes, and gives focus back to the row', async () => {
      const { fixture, http } = await render();
      await answerLoad(fixture, http);
      await openSection(fixture, 'tax-ids');

      cancelOf(fixture, 'tax-ids').click();
      await settle(fixture);
      expect(dialog()).toBe('');
      expect(panel(fixture, 'tax-ids').hidden).toBe(true);
      expect(document.activeElement).toBe(toggleOf(fixture, 'tax-ids'));

      await openSection(fixture, 'tax-ids');
      await type(fixture, 'vat-id', 'DE811111113');
      cancelOf(fixture, 'tax-ids').click();
      await settle(fixture);
      expect(dialog()).toContain('Your changes to the tax ids are not saved yet.');
      await answer(fixture, 'Keep editing');
      expect(panel(fixture, 'tax-ids').hidden).toBe(false);
      expect(field(fixture, 'vat-id').value).toBe('DE811111113');

      cancelOf(fixture, 'tax-ids').click();
      await settle(fixture);
      await answer(fixture, 'Discard changes');
      expect(panel(fixture, 'tax-ids').hidden).toBe(true);
      expect(field(fixture, 'vat-id').value).toBe('DE123456788');

      // The small-business choice is a change too, and goes back with the rest (#517).
      await openSection(fixture, 'tax-ids');
      field(fixture, 'small-business').click();
      await settle(fixture);
      cancelOf(fixture, 'tax-ids').click();
      await settle(fixture);
      expect(dialog()).toContain('Your changes to the tax ids are not saved yet.');
      await answer(fixture, 'Discard changes');
      expect(field(fixture, 'small-business').checked).toBe(false);
    });

    // The route's guard asks the page.
    it('asks before the page is left with unsaved changes, and not without', async () => {
      const { fixture, http } = await render();
      await answerLoad(fixture, http);
      expect(await leave(fixture)).toBe(true);

      await openSection(fixture, 'lines');
      expect(await leave(fixture)).toBe(true);
      page(fixture).querySelector<HTMLButtonElement>('[data-code="RETAIL"]')!.click();
      await settle(fixture);

      const staying = leave(fixture);
      await settle(fixture);
      expect(dialog()).toContain('Your changes to the lines of business are not saved yet.');
      await answer(fixture, 'Keep editing');
      expect(await await staying).toBe(false);

      const going = leave(fixture);
      await settle(fixture);
      await answer(fixture, 'Discard changes');
      expect(await await going).toBe(true);

      // Signed out meanwhile: nothing could be saved, nothing is asked.
      TestBed.inject(Session).end();
      expect((fixture.componentInstance as Settings).mayLeave()).toBe(true);
    });

    it('lets the browser ask before a reload drops unsaved changes', async () => {
      const { fixture, http } = await render();
      await answerLoad(fixture, http);
      const idle = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(idle);
      expect(idle.defaultPrevented).toBe(false);

      await openSection(fixture, 'thresholds');
      await type(fixture, 'average', '95');
      const busy = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(busy);
      expect(busy.defaultPrevented).toBe(true);
    });
  });

  describe('the thresholds', () => {
    async function opened() {
      const { fixture, http } = await render();
      await answerLoad(fixture, http);
      await openSection(fixture, 'thresholds');
      return { fixture, http };
    }

    function labelOf(fixture: ComponentFixture<unknown>, input: HTMLInputElement): string {
      return page(fixture).querySelector(`label[for="${input.id}"]`)?.textContent?.trim() ?? '';
    }

    /** What a screen reader says with the field: its hint, or its error. */
    function described(fixture: ComponentFixture<unknown>, input: HTMLInputElement): string {
      const id = input.getAttribute('aria-describedby');
      return (
        page(fixture).querySelector(`[id="${id}"]`)?.textContent?.replace(/\s+/g, ' ').trim() ?? ''
      );
    }

    function example(fixture: ComponentFixture<unknown>): string {
      return (
        page(fixture).querySelector('[data-example]')?.textContent?.replace(/\s+/g, ' ').trim() ??
        ''
      );
    }

    it('shows each in its labelled field with its default, and who changed them last', async () => {
      const { fixture } = await opened();

      const minimum = field(fixture, 'minimum');
      const average = field(fixture, 'average');
      expect(minimum.value).toBe('75');
      expect(average.value).toBe('90');
      expect(labelOf(fixture, minimum)).toBe('At least for each value');
      expect(labelOf(fixture, average)).toBe('Average of an invoice at least');
      expect(described(fixture, minimum)).toBe('Default: 70 %');
      expect(described(fixture, average)).toBe('Default: 85 %');
      expect(text(fixture)).toContain('Below one of these values an invoice needs your check.');
      expect(text(fixture)).toContain(
        'Higher values: more invoices come to you, fewer mistakes go unnoticed.',
      );
      expect(text(fixture)).toContain(
        'Holds for invoices analysed after saving. Invoices analysed before keep their status.',
      );
      expect(panel(fixture, 'thresholds').textContent).toContain(
        'Last changed by Anna Neumann on Nov 20, 2026',
      );
      // Nothing changed yet: nothing to save.
      expect(save(fixture).getAttribute('aria-disabled')).toBe('true');
    });

    // As the analysis judges a value (ADR 0041): 64 % is below a minimum of 70, not below 60.
    it('shows an example value judged by the minimum as it is typed', async () => {
      const { fixture } = await opened();
      expect(example(fixture)).toBe('Net total, 64 % sure → Action needed');

      await type(fixture, 'minimum', '70');
      expect(example(fixture)).toBe('Net total, 64 % sure → Action needed');
      expect(page(fixture).querySelector('[data-example] strong')?.className).toContain(
        'text-attention-ink',
      );

      await type(fixture, 'minimum', '60');
      expect(example(fixture)).toBe('Net total, 64 % sure → In order');
      const bar = page(fixture).querySelector('[data-example]')!.nextElementSibling!;
      expect(bar.getAttribute('aria-hidden')).toBe('true');
      expect(bar.textContent?.replace(/\s+/g, ' ')).toContain('60 %');

      // A wrong value: the example keeps the minimum saved.
      await type(fixture, 'minimum', 'x');
      expect(bar.textContent?.replace(/\s+/g, ' ')).toContain('75 %');
    });

    it('saves a change, says so, and the row follows', async () => {
      const { fixture, http } = await opened();

      await type(fixture, 'average', '95');
      // Something to save: Save is no longer held back.
      expect(save(fixture).hasAttribute('aria-disabled')).toBe(false);
      save(fixture).click();
      await settle(fixture);

      const request = http.expectOne({ url: THRESHOLDS, method: 'PUT' });
      expect(request.request.body).toEqual({ average: 95, minimum: 75 });
      request.flush(thresholds({ average: 95 }));
      await settle(fixture);
      expect(panel(fixture, 'thresholds').textContent).toContain('Saved.');
      expect(save(fixture).getAttribute('aria-disabled')).toBe('true');
      expect(row(fixture, 'thresholds-heading')).toContain('95 % on average, 75 % for each value');
    });

    // Whole percentages from 1 to 100, the minimum never above the average: said, and nothing sent.
    it('lets Save say what is wrong, where it is, before anything is sent', async () => {
      const { fixture, http } = await opened();

      await type(fixture, 'minimum', '95');
      expect(text(fixture)).toContain('The minimum may not be above the average.');
      await type(fixture, 'average', '0');
      expect(text(fixture)).toContain('Please enter a whole number from 1 to 100.');
      // Linked to the field, so a screen reader says it with it.
      const average = field(fixture, 'average');
      expect(average.getAttribute('aria-invalid')).toBe('true');
      expect(described(fixture, average)).toBe('Please enter a whole number from 1 to 100.');
      // Changed, though wrong: Save can be pressed, and says why it does not save.
      expect(save(fixture).hasAttribute('aria-disabled')).toBe(false);
      save(fixture).click();
      await settle(fixture);
      http.expectNone({ url: THRESHOLDS, method: 'PUT' });
      expect(document.activeElement).toBe(average);

      await type(fixture, 'average', '90');
      expect(average.hasAttribute('aria-invalid')).toBe(false);
      expect(described(fixture, field(fixture, 'minimum'))).toBe(
        'The minimum may not be above the average.',
      );
      save(fixture).click();
      await settle(fixture);
      expect(document.activeElement).toBe(field(fixture, 'minimum'));

      await type(fixture, 'minimum', '0');
      save(fixture).click();
      await settle(fixture);
      expect(document.activeElement).toBe(field(fixture, 'minimum'));
      http.expectNone({ url: THRESHOLDS, method: 'PUT' });
    });

    it('goes back to the defaults, to be saved', async () => {
      const { fixture, http } = await opened();

      clickButton(fixture, 'Back to the defaults');
      await settle(fixture);
      expect(field(fixture, 'average').value).toBe('85');
      expect(field(fixture, 'minimum').value).toBe('70');
      // At the defaults, the way back goes.
      expect(text(fixture)).not.toContain('Back to the defaults');
      expect(document.activeElement).toBe(field(fixture, 'minimum'));
      save(fixture).click();
      await settle(fixture);
      expect(http.expectOne({ url: THRESHOLDS, method: 'PUT' }).request.body).toEqual({
        average: 85,
        minimum: 70,
      });
    });

    it('turns read-only when the right to change was taken meanwhile', async () => {
      const { fixture, http } = await opened();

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
      expect(toggleOf(fixture, 'thresholds').textContent?.trim()).toBe('Show');
      // Save went with the right: why it did not save is still said, and has focus.
      expect(text(fixture)).toContain(
        'You may no longer change the settings of this organization.',
      );
      expect(document.activeElement?.id).toBe('thresholds-failure');
    });

    // Trying again would not help: what the server refused is said.
    it('says which values are allowed when the server refuses them', async () => {
      const { fixture, http } = await opened();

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

    it('says nobody changed them while they were never changed', async () => {
      const { fixture, http } = await render();
      await answerLoad(fixture, http, {
        thresholds: thresholds({ changedBy: undefined, changedAt: null }),
      });

      expect(text(fixture)).not.toContain('Last changed');
    });

    it('names no person for an account that no longer exists', async () => {
      const { fixture, http } = await render();
      await answerLoad(fixture, http, { thresholds: thresholds({ changedBy: undefined }) });

      expect(row(fixture, 'thresholds-heading')).toContain(
        'Last changed on Nov 20, 2026 by an account that no longer exists',
      );
    });
  });
});
