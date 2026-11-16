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
  it('refuses what begins as a formula', () => {
    for (const value of ['=1', '+49 30', '-1', '@SUM(1)']) {
      expect(valid(value), JSON.stringify(value)).toBe(false);
    }
  });

  // Judged as the backend stores it: stripped, so what follows whitespace in front is the start.
  it('refuses a formula after whitespace in front', () => {
    for (const value of ['  =1', ' +1', '\t=1', '\r\n=1', '\u001c=1']) {
      expect(valid(value), JSON.stringify(value)).toBe(false);
    }
  });

  it('allows these characters anywhere else, and leaves an empty value to other rules', () => {
    for (const value of [
      'Anna-Lena',
      'anna+rechnum@example.com',
      'Müller & Söhne',
      '\tAnna',
      '',
      '   ',
    ]) {
      expect(valid(value), JSON.stringify(value)).toBe(true);
    }
  });
});
