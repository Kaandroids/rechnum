import { ComponentFixture } from '@angular/core/testing';
import { VIEWER } from '../organization/testing';
import { answerLoad, renderSettings } from './testing';

describe('ChartSettings', () => {
  function section(fixture: ComponentFixture<unknown>): HTMLElement {
    return (fixture.nativeElement as HTMLElement).querySelector(
      'section[aria-labelledby="chart-heading"]',
    )!;
  }

  function text(fixture: ComponentFixture<unknown>): string {
    return section(fixture).textContent?.replace(/\s+/g, ' ') ?? '';
  }

  // Chosen on the page "Kontenrahmen" (#457): here only what holds, and the way there.
  it('shows the standard in use and leads to the charts', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http);

    expect(text(fixture)).toContain('SKR 03');
    expect(text(fixture)).toContain('Standard of rechnum');
    const link = section(fixture).querySelector('a')!;
    expect(link.getAttribute('href')).toBe('/charts');
    expect(link.textContent?.trim()).toBe('To the charts of accounts: choose, copy, adapt');
    expect(section(fixture).querySelector('input')).toBeNull();
  });

  it('names the copy in use', async () => {
    const { fixture, http } = await renderSettings(VIEWER);
    await answerLoad(fixture, http, {
      chart: { chart: null, copy: { id: 'copy-1', name: 'SKR 03 Fahrradwerkstatt' } },
    });

    expect(text(fixture)).toContain('SKR 03 Fahrradwerkstatt');
    expect(text(fixture)).toContain('Your copy');
    expect(section(fixture).querySelector('a')?.textContent?.trim()).toBe(
      'To the charts of accounts',
    );
  });

  it('says none is chosen, and that no accounts are proposed until then', async () => {
    const { fixture, http } = await renderSettings();
    await answerLoad(fixture, http, { chart: { chart: null } });

    expect(text(fixture)).toContain(
      'Not chosen yet: until then the analysis proposes no accounts.',
    );
  });
});
