import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { form } from '@angular/forms/signals';
import { spreadsheetSafe } from './spreadsheet-safe';

describe('spreadsheetSafe', () => {
  function valid(value: string): boolean {
    return TestBed.runInInjectionContext(() => {
      const checked = form(signal({ text: value }), (path) => spreadsheetSafe(path.text));
      return checked.text().valid();
    });
  }

  // As the backend's SpreadsheetSafe judges it (#245).
  it('refuses what begins as a formula, also after spaces', () => {
    for (const value of [
      '=1',
      '+49 30',
      '-1',
      '@SUM(1)',
      '\t=1',
      '\r=1',
      '\tAnna',
      '\rAnna',
      '  =1',
      ' +1',
    ]) {
      expect(valid(value), JSON.stringify(value)).toBe(false);
    }
  });

  it('allows these characters anywhere else, and leaves an empty value to other rules', () => {
    for (const value of ['Anna-Lena', 'anna+rechnum@example.com', 'Müller & Söhne', '', '   ']) {
      expect(valid(value), JSON.stringify(value)).toBe(true);
    }
  });
});
