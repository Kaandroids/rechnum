import { ComponentFixture } from '@angular/core/testing';
import { settle } from '../auth/testing';
import { organization, VIEWER } from '../organization/testing';
import { answerLoad, CHART, renderSettings, saveOf } from './testing';

describe('ChartSettings', () => {
  const save = (fixture: ComponentFixture<unknown>) => saveOf(fixture, 'chart-heading');

  function section(fixture: ComponentFixture<unknown>): string {
    return (
      (fixture.nativeElement as HTMLElement)
        .querySelector('section[aria-labelledby="chart-heading"]')
        ?.textContent?.replace(/\s+/g, ' ') ?? ''
    );
  }

  function radio(fixture: ComponentFixture<unknown>, chart: string): HTMLInputElement {
    return (fixture.nativeElement as HTMLElement).querySelector(`[data-chart="${chart}"]`)!;
  }

  it('shows the chart chosen, SKR 04 as coming, nothing to save', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http);

    expect(radio(fixture, 'SKR03').checked).toBe(true);
    // rechnum has no standard SKR 04 yet (ADR 0055).
    expect(radio(fixture, 'SKR04').disabled).toBe(true);
    expect(section(fixture)).toContain('Coming soon.');
    expect(save(fixture).getAttribute('aria-disabled')).toBe('true');
    expect(section(fixture)).not.toContain('Not chosen yet');
  });

  // None until chosen: the page says no accounts are proposed until then.
  it('chooses SKR 03 where none is chosen, and says so', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http, { chart: { chart: null } });

    expect(section(fixture)).toContain(
      'Not chosen yet: until then the analysis proposes no accounts.',
    );
    expect(save(fixture).getAttribute('aria-disabled')).toBe('true');
    radio(fixture, 'SKR03').click();
    await settle(fixture);
    save(fixture).click();
    await settle(fixture);

    const request = http.expectOne({ url: CHART, method: 'PUT' });
    expect(request.request.body).toEqual({ chart: 'SKR03' });
    request.flush({ chart: 'SKR03' });
    await settle(fixture);
    expect(section(fixture)).toContain('Saved.');
    expect(section(fixture)).not.toContain('Not chosen yet');
    expect(save(fixture).getAttribute('aria-disabled')).toBe('true');
  });

  it('says it when the chart could not be saved, and keeps the choice', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http, { chart: { chart: null } });
    radio(fixture, 'SKR03').click();
    await settle(fixture);
    save(fixture).click();
    await settle(fixture);

    http.expectOne({ url: CHART, method: 'PUT' }).flush(null, {
      status: 500,
      statusText: 'Server Error',
    });
    await settle(fixture);

    expect(section(fixture)).toContain('The settings could not be saved.');
    expect(radio(fixture, 'SKR03').checked).toBe(true);
    expect(save(fixture).getAttribute('aria-disabled')).toBeNull();
  });

  // The rights went meanwhile: read-only now, and the message stays where it is read.
  it('turns read-only when the right to change it is gone', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http, { chart: { chart: null } });
    radio(fixture, 'SKR03').click();
    await settle(fixture);
    save(fixture).click();
    await settle(fixture);

    http
      .expectOne({ url: CHART, method: 'PUT' })
      .flush(null, { status: 403, statusText: 'Forbidden' });
    await settle(fixture);
    http
      .expectOne('/api/organizations')
      .flush([{ ...organization('org-1', 'Muster GmbH'), permissions: VIEWER }]);
    await settle(fixture);
    http.match('/api/auth/organization').forEach((request) => request.flush({}));
    await settle(fixture);

    expect(section(fixture)).toContain(
      'You may no longer change the settings of this organization.',
    );
    expect(document.activeElement?.id).toBe('chart-failure');
    expect(radio(fixture, 'SKR03')).toBeNull();
  });

  it('shows the chart as text, or that none is chosen, to a member who may not change it', async () => {
    const { fixture, http } = await renderSettings(VIEWER);
    await answerLoad(fixture, http, { chart: { chart: null } });

    expect(section(fixture)).toContain('Not chosen');
    expect(radio(fixture, 'SKR03')).toBeNull();
    expect(save(fixture)).toBeUndefined();
  });

  it('shows SKR 03 as text to a member who may not change it', async () => {
    const { fixture, http } = await renderSettings(VIEWER);
    await answerLoad(fixture, http);

    expect(section(fixture)).toContain('SKR 03');
    expect(section(fixture)).not.toContain('Not chosen');
  });

  // A copy chosen on the page "Kontenrahmen" (#456): named, not as none.
  it('names the copy in use', async () => {
    const { fixture, http } = await renderSettings(VIEWER);
    await answerLoad(fixture, http, {
      chart: { chart: null, copy: { id: 'copy-1', name: 'SKR 03 Fahrradwerkstatt' } },
    });

    expect(section(fixture)).toContain('SKR 03 Fahrradwerkstatt');
    expect(section(fixture)).not.toContain('Not chosen');
  });

  it('says the copy in use to a member who may change the chart', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http, {
      chart: { chart: null, copy: { id: 'copy-1', name: 'SKR 03 Fahrradwerkstatt' } },
    });

    // Read with the group, where no option is checked while a copy is in use.
    expect((fixture.nativeElement as HTMLElement).querySelector('fieldset')?.textContent).toContain(
      'In use: SKR 03 Fahrradwerkstatt, your copy.',
    );
    expect(section(fixture)).not.toContain('Not chosen yet');
  });
});
