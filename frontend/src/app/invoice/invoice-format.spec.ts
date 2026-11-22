import { calendarDay, kindLabel } from './invoice-format';

// A day is no moment: the time zone of the machine must not move it to the day before.
describe('calendarDay', () => {
  it('shows the day as given, in the language of the page', () => {
    // The German build carries its own locale data; the tests run in English.
    expect(calendarDay('2026-11-16', 'en')).toBe('Nov 16, 2026');
    expect(calendarDay('2026-01-01', 'en')).toBe('Jan 1, 2026');
  });
});

describe('kindLabel', () => {
  it('names every kind call A gives as people read it', () => {
    expect(
      [
        'RECHNUNG',
        'ABSCHLAGSRECHNUNG',
        'SCHLUSSRECHNUNG',
        'ANZAHLUNGSRECHNUNG',
        'RECHNUNGSKORREKTUR',
        'GUTSCHRIFT',
        'QUITTUNG',
        'MAHNUNG',
        'ANGEBOT',
        'AUFTRAGSBESTAETIGUNG',
        'LIEFERSCHEIN',
        'PROFORMA',
        'SONSTIGES',
      ].map(kindLabel),
    ).toEqual([
      'Invoice',
      'Partial invoice',
      'Final invoice',
      'Advance payment invoice',
      'Corrective invoice',
      'Credit note',
      'Receipt',
      'Reminder',
      'Quotation',
      'Order confirmation',
      'Delivery note',
      'Pro forma invoice',
      'other document',
    ]);
  });

  // One the app does not know yet shows as it comes, rather than as nothing.
  it('shows an unknown kind as it comes, and none as none', () => {
    expect(kindLabel('KASSENBON')).toBe('KASSENBON');
    expect(kindLabel(null)).toBeNull();
    expect(kindLabel(undefined)).toBeNull();
  });
});
