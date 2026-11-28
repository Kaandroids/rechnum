import { Router } from '@angular/router';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { settle, text } from '../auth/testing';
import { VIEWER } from '../organization/testing';
import { Charts } from './charts';
import { CHART_IN_USE, CHARTS, charts, renderPage } from './testing';

describe('Charts', () => {
  async function loaded(
    details: Parameters<typeof charts>[0] = {},
    inUse: object = { chart: 'SKR03' },
    permissions?: Parameters<typeof renderPage>[1],
  ) {
    const opened = await renderPage(Charts, permissions);
    opened.http.expectOne(CHARTS).flush(charts(details));
    opened.http.expectOne(CHART_IN_USE).flush(inUse);
    await settle(opened.fixture);
    return opened;
  }

  function button(fixture: ComponentFixture<unknown>, label: string): HTMLElement | undefined {
    return Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('a, button'),
    ).find(
      (each) => each.getAttribute('aria-label') === label || each.textContent?.trim() === label,
    );
  }

  it('lists the standards and the copies, the one in use marked', async () => {
    const { fixture } = await loaded(
      {},
      { chart: null, copy: { id: 'copy-1', name: 'SKR 03 Fahrradwerkstatt' } },
    );

    expect(text(fixture)).toContain('Standards of rechnum');
    expect(text(fixture)).toContain('1,101 accounts, not changed.');
    expect(text(fixture)).toContain('Coming soon');
    expect(text(fixture)).toContain('Copy of SKR 03 · 1 changed · 1 of your own · 1 not used');
    expect(link(fixture, '/charts/copies/copy-1')?.textContent).toContain(
      'SKR 03 Fahrradwerkstatt',
    );
    expect(link(fixture, '/charts/standards/SKR03')?.textContent).toContain('SKR 03');
    // Not offered yet: no link to it.
    expect(link(fixture, '/charts/standards/SKR04')).toBeNull();
    // SKR 04 has no standard yet: neither viewed nor copied.
    const used = (fixture.nativeElement as HTMLElement).querySelectorAll('.bg-ink');
    expect(used.length).toBe(1);
  });

  // Each chart is one link, named by what it shows: which is in use is heard as well as seen.
  it('names each chart link by its content, the one in use included', async () => {
    const { fixture } = await loaded();
    const link = (fixture.nativeElement as HTMLElement).querySelector<HTMLAnchorElement>(
      'a[href="/charts/standards/SKR03"]',
    )!;

    expect(link.hasAttribute('aria-label')).toBe(false);
    expect(link.textContent?.replace(/\s+/g, ' ')).toContain('SKR 03');
    expect(link.textContent).toContain('In use');
  });

  // Nothing to copy yet: no button that would do nothing.
  it('offers no copy while no standard is offered', async () => {
    const { fixture } = await loaded({
      standards: [{ chart: 'SKR04', offered: false, accounts: 0 }],
    });

    expect(copyButton(fixture)).toBeNull();
  });

  it('says there is no copy yet', async () => {
    const { fixture } = await loaded({ copies: [] });

    expect(text(fixture)).toContain(
      'No copy yet. Copy a standard to adapt accounts or add your own.',
    );
  });

  // Which standard is copied is asked in the dialog the header's button opens; one not offered yet
  // cannot be picked.
  it('asks which standard to copy, one not offered yet not to be picked', async () => {
    const { fixture } = await loaded({ copies: [] });

    copyButton(fixture).click();
    await settle(fixture);
    const dialog = document.querySelector('app-copy-name-dialog')!;
    expect(dialog.textContent).toContain('Which chart do you copy?');
    const standards = Array.from(dialog.querySelectorAll<HTMLInputElement>('input[type=radio]'));
    expect(standards.map((each) => [each.value, each.checked, each.disabled])).toEqual([
      ['SKR03', true, false],
      ['SKR04', false, true],
    ]);
    expect(standards[1].closest('label')?.textContent).toContain('Coming soon');
  });

  // The name follows the standard chosen while it is the one proposed; a name of one's own stays.
  it('copies the standard chosen, the proposed name following it', async () => {
    const { fixture, http } = await loaded({
      standards: [
        { chart: 'SKR03', offered: true, accounts: 1101 },
        { chart: 'SKR04', offered: true, accounts: 1200 },
      ],
      copies: [],
    });

    copyButton(fixture).click();
    await settle(fixture);
    const dialog = document.querySelector('app-copy-name-dialog')!;
    const name = dialog.querySelector<HTMLInputElement>('[data-field="copy-name"]')!;
    const pick = (chart: string) => {
      dialog.querySelector<HTMLInputElement>(`input[type=radio][value="${chart}"]`)!.click();
      fixture.detectChanges();
    };
    pick('SKR04');
    await settle(fixture);
    expect(name.value).toBe('SKR 04 – copy');
    name.value = 'Werkstatt';
    name.dispatchEvent(new Event('input'));
    pick('SKR03');
    await settle(fixture);
    expect(name.value).toBe('Werkstatt');
    pick('SKR04');
    dialog.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
    await settle(fixture);

    const request = http.expectOne({ url: `${CHARTS}/copies`, method: 'POST' });
    expect(request.request.body).toEqual({ fromStandard: 'SKR04', name: 'Werkstatt' });
  });

  it('copies a standard with a name of its own, then opens the copy', async () => {
    const { fixture, http } = await loaded({ copies: [] });
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

    copyButton(fixture).click();
    await settle(fixture);
    const dialog = document.querySelector('app-copy-name-dialog')!;
    const name = dialog.querySelector<HTMLInputElement>('[data-field="copy-name"]')!;
    expect(name.value).toBe('SKR 03 – copy');
    name.value = 'Werkstatt';
    name.dispatchEvent(new Event('input'));
    dialog.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
    await settle(fixture);

    const request = http.expectOne({ url: `${CHARTS}/copies`, method: 'POST' });
    expect(request.request.body).toEqual({ fromStandard: 'SKR03', name: 'Werkstatt' });
    request.flush({
      id: 'copy-2',
      name: 'Werkstatt',
      standard: 'SKR03',
      changed: 0,
      own: 0,
      unused: 0,
    });
    await settle(fixture);
    expect(navigate).toHaveBeenCalledWith(['/charts/copies', 'copy-2']);
  });

  it('says a name another copy has, and keeps the dialog open', async () => {
    const { fixture, http } = await loaded();

    copyButton(fixture).click();
    await settle(fixture);
    document.querySelector<HTMLButtonElement>('app-copy-name-dialog button[type=submit]')!.click();
    await settle(fixture);
    http.expectOne(`${CHARTS}/copies`).flush(null, { status: 409, statusText: 'Conflict' });
    await settle(fixture);
    await settle(fixture);

    expect(document.querySelector('app-copy-name-dialog')?.textContent).toContain(
      'Another copy has this name.',
    );
  });

  it('offers a member who may not change them to view only', async () => {
    const { fixture } = await loaded({}, { chart: 'SKR03' }, VIEWER);

    expect(copyButton(fixture)).toBeNull();
    expect(link(fixture, '/charts/copies/copy-1')).not.toBeNull();
  });

  it('says it when the charts cannot be loaded, and tries again', async () => {
    const { fixture, http } = await renderPage(Charts);
    expect(text(fixture)).toContain('Loading the charts of accounts…');
    http.expectOne(CHARTS).flush(null, { status: 500, statusText: 'Server Error' });
    http
      .expectOne(CHART_IN_USE)
      .flush({ chart: null, copy: { id: 'copy-1', name: 'SKR 03 Fahrradwerkstatt' } });
    await settle(fixture);
    expect(text(fixture)).toContain('The charts of accounts could not be loaded.');

    button(fixture, 'Try again')!.click();
    await settle(fixture);
    http.expectOne(CHARTS).flush(null, { status: 500, statusText: 'Server Error' });
    http
      .expectOne(CHART_IN_USE)
      .flush({ chart: null, copy: { id: 'copy-1', name: 'SKR 03 Fahrradwerkstatt' } });
    await settle(fixture);
    expect(document.activeElement?.id).toBe('retry-charts');

    button(fixture, 'Try again')!.click();
    await settle(fixture);
    http.expectOne(CHARTS).flush(charts());
    http.expectOne(CHART_IN_USE).flush({ chart: 'SKR03' });
    await settle(fixture);
    expect(text(fixture)).toContain('Your copies');
    expect(document.activeElement?.id).toBe('charts-heading');
  });

  it('says a copy not changed yet, and why a copy could not be made', async () => {
    const { fixture, http } = await loaded({
      copies: [{ id: 'copy-3', name: 'Neu', standard: 'SKR03', changed: 0, own: 0, unused: 0 }],
    });
    expect(text(fixture)).toContain('Copy of SKR 03 · Not changed yet');

    for (const [status, said] of [
      [403, 'You may no longer change the charts of accounts of this organization.'],
      [500, 'The copy could not be saved.'],
    ] as const) {
      copyButton(fixture).click();
      await settle(fixture);
      const dialog = document.querySelector('app-copy-name-dialog')!;
      const name = dialog.querySelector<HTMLInputElement>('[data-field="copy-name"]')!;
      name.value = ' ';
      name.dispatchEvent(new Event('input'));
      dialog.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
      await settle(fixture);
      expect(dialog.textContent).toContain('Please give a name.');
      name.value = 'Werkstatt';
      name.dispatchEvent(new Event('input'));
      dialog.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
      await settle(fixture);
      http.expectOne(`${CHARTS}/copies`).flush(null, { status, statusText: 'No' });
      await settle(fixture);
      await settle(fixture);
      expect(dialog.textContent).toContain(said);
      dialog.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click();
      await settle(fixture);
    }
  });
});

function copyButton(fixture: ComponentFixture<unknown>): HTMLButtonElement {
  return (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('#copy-chart')!;
}

function link(fixture: ComponentFixture<unknown>, href: string): HTMLAnchorElement | null {
  return (fixture.nativeElement as HTMLElement).querySelector<HTMLAnchorElement>(
    `a[href="${href}"]`,
  );
}
