import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { UiPagePath } from './page-path';

@Component({
  imports: [UiPagePath],
  template: `<ui-page-path [parts]="parts()"><span>Muster GmbH</span></ui-page-path>`,
})
class Host {
  readonly parts = signal([
    { label: 'Invoices', link: ['/', 'invoices'], current: false },
    { label: 'RE-2026-0142', link: ['/', 'invoices', '42'], current: true },
  ]);
}

describe('UiPagePath', () => {
  it('links earlier parts and marks the last one as the page', () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const nav: HTMLElement = fixture.nativeElement.querySelector('nav');
    const items = Array.from(nav.querySelectorAll('li'));

    expect(nav.getAttribute('aria-label')).toBe('Path');
    expect(items.map((item) => item.textContent?.trim())).toEqual([
      'Muster GmbH',
      '/Invoices',
      '/RE-2026-0142',
    ]);
    expect(items[1].querySelector('a')?.getAttribute('href')).toBe('/invoices');
    expect(items[2].querySelector('a')).toBeNull();
    expect(items[2].querySelector('[aria-current="page"]')?.textContent).toBe('RE-2026-0142');
    expect(items[1].querySelector('[aria-hidden="true"]')?.textContent).toBe('/');
  });

  // Tailwind's max-sm: applies the classes below 640px; jsdom has no layout to measure.
  it('starts at the page on phones, unless there is only the organization', () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const items = () => Array.from(fixture.nativeElement.querySelectorAll('li')) as HTMLElement[];

    expect(items()[0].classList).toContain('max-sm:hidden');
    expect(items()[1].querySelector('[aria-hidden="true"]')?.classList).toContain('max-sm:hidden');
    expect(items()[2].querySelector('[aria-hidden="true"]')?.classList).not.toContain(
      'max-sm:hidden',
    );

    fixture.componentInstance.parts.set([]);
    fixture.detectChanges();
    expect(items()[0].classList).not.toContain('max-sm:hidden');
  });
});
