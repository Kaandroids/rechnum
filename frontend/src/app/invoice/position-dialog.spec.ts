import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ChartAccount } from '../api';
import { decimal, PositionDialog, PositionDialogData } from './position-dialog';

function chartAccount(
  number: string,
  name: string,
  details: Partial<ChartAccount> = {},
): ChartAccount {
  return {
    number,
    name,
    automatic: false,
    category: 'EXPENSE',
    changed: false,
    description: '',
    fitsFor: [],
    notFor: [],
    own: false,
    unused: false,
    ...details,
  };
}

const CHART = new Map(
  [
    chartAccount('3400', 'Wareneingang 19 % Vorsteuer', { automatic: true }),
    chartAccount('4930', 'Bürobedarf'),
    chartAccount('4931', 'Büromaterial alt', { unused: true }),
    chartAccount('4980', 'Sonstiger Betriebsbedarf'),
    chartAccount('6815', 'Bürobedarf (SKR 04)'),
  ].map((account) => [account.number, account]),
);

describe('PositionDialog', () => {
  function open(details: Partial<PositionDialogData> = {}) {
    const close = vi.fn();
    const save = vi.fn<PositionDialogData['save']>().mockResolvedValue(true);
    TestBed.configureTestingModule({
      providers: [
        {
          provide: DIALOG_DATA,
          useValue: {
            number: 3,
            standing: {
              description: 'Pauschale',
              quantity: '',
              unit: '',
              unitPrice: '',
              discount: '',
              rate: '16%',
            },
            amount: '175,00 €',
            gross: false,
            currency: 'EUR',
            locale: 'de',
            save,
            ...details,
          } satisfies PositionDialogData,
        },
        { provide: DialogRef, useValue: { close } },
      ],
    });
    const fixture = TestBed.createComponent(PositionDialog);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    const part = (name: string) =>
      element.querySelector<HTMLInputElement>(`[data-part="${name}"]`)!;
    return {
      element,
      fixture,
      save,
      close,
      part,
      type: (name: string, text: string) => {
        part(name).value = text;
        part(name).dispatchEvent(new Event('input'));
        fixture.detectChanges();
      },
      submit: async () => {
        element.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
        await fixture.whenStable();
        fixture.detectChanges();
      },
      text: () => element.textContent!.replace(/\s+/g, ' '),
    };
  }

  describe('its account and booking key (#463)', () => {
    const NOTE = 'Chosen before for a similar position of this supplier';
    const PROPOSED = [
      { number: '4930', name: 'Bürobedarf', similarity: 71, earlier: false },
      { number: '4980', name: 'Sonstiger Betriebsbedarf', similarity: 55, earlier: false },
    ];

    // Each account offered, as "4930 Bürobedarf".
    function offered(element: HTMLElement): string[] {
      return Array.from(element.querySelectorAll('[role=radiogroup] label')).map((label) =>
        // Each text once: a span that holds others is read through them.
        Array.from(label.querySelectorAll('span'))
          .filter((span) => !span.querySelector('span') || span.classList.contains('tabular-nums'))
          .filter((span) => !span.classList.contains('sr-only'))
          .map((span) => span.textContent!.replace(/\s+/g, ' ').trim())
          .join(' '),
      );
    }

    function radio(element: HTMLElement, number: string): HTMLInputElement {
      return element.querySelector<HTMLInputElement>(`input[type=radio][value="${number}"]`)!;
    }

    // The line in a card, the account in another, as in the invoice's edit dialogs.
    // The line, its price and its account each a card, as in the invoice's edit dialogs; the
    // hints beside the unit, the account and the key are gone (design canvas "Position bearbeiten").
    it('groups the line, its price and its account into cards', () => {
      const dialog = open({
        account: {
          number: '6815',
          key: '',
          candidates: PROPOSED,
          chart: signal(CHART),
          earlierNote: NOTE,
        },
      });
      const cards = [...dialog.element.querySelectorAll('.rounded-lg.border')];

      expect(cards).toHaveLength(3);
      expect(cards[0].querySelector('h4')!.textContent!.trim()).toBe('Position');
      expect(cards[0].contains(dialog.part('unit'))).toBe(true);
      expect(cards[1].querySelector('h4')!.textContent!.trim()).toBe('Price');
      expect(cards[1].contains(dialog.part('unitPrice'))).toBe(true);
      expect(cards[2].querySelector('legend')!.textContent!.trim()).toBe('Account');
      expect(cards[2].contains(dialog.element.querySelector('[data-part="key"]'))).toBe(true);
      expect(dialog.text()).not.toContain('Choose, or type as printed');
      expect(dialog.text()).not.toContain('Set by rule');
    });

    // An account the analysis chose outside its proposals shows among them, as chosen.
    it('shows the account as it stands among the proposals, and a key rechnum does not name', () => {
      const dialog = open({
        account: {
          number: '6815',
          key: '999',
          candidates: PROPOSED,
          chart: signal(CHART),
          earlierNote: NOTE,
        },
      });

      expect(radio(dialog.element, '6815').checked).toBe(true);
      expect(offered(dialog.element)[0]).toBe('6815 Bürobedarf (SKR 04)');
      expect(dialog.part('key').value).toBe('999');
    });

    it('searches by number first, then by name, never an account not used', () => {
      const dialog = open({
        account: {
          number: null,
          key: null,
          candidates: [],
          chart: signal(CHART),
          earlierNote: NOTE,
        },
      });
      expect(dialog.text()).toContain(
        'Without a choice, the analysis proposes an account once the position is saved.',
      );

      dialog.type('search', '49');
      expect(offered(dialog.element)).toEqual(['4930 Bürobedarf', '4980 Sonstiger Betriebsbedarf']);
      dialog.type('search', 'büro');
      expect(offered(dialog.element)).toEqual(['4930 Bürobedarf', '6815 Bürobedarf (SKR 04)']);
      expect(dialog.text()).toContain('2 accounts fit.');
      dialog.type('search', 'nichts');
      expect(dialog.text()).toContain('No other account of your chart fits “nichts”.');
    });

    it('sends the account and key chosen, and none while they stand', async () => {
      const dialog = open({
        account: {
          number: '4930',
          key: '401',
          candidates: PROPOSED,
          chart: signal(CHART),
          earlierNote: NOTE,
        },
      });
      await dialog.submit();
      expect(dialog.save).toHaveBeenLastCalledWith({}, null, {});

      radio(dialog.element, '4980').click();
      await dialog.submit();
      expect(dialog.save).toHaveBeenLastCalledWith({}, { account: '4980', bookingKey: '401' }, {});
    });

    it('takes the key away for an automatic account', async () => {
      const dialog = open({
        account: {
          number: '4930',
          key: '401',
          candidates: PROPOSED,
          chart: signal(CHART),
          earlierNote: NOTE,
        },
      });
      dialog.type('search', '3400');
      radio(dialog.element, '3400').click();
      await dialog.submit();

      expect(dialog.save).toHaveBeenLastCalledWith({}, { account: '3400', bookingKey: null }, {});
    });

    // Each account once: a proposal is not found again, the two lists are two groups.
    it('leaves the proposals out of what a search finds, and says a list cut short', () => {
      const many = new Map(CHART);
      for (let number = 4900; number < 4912; number++) {
        many.set(String(number), chartAccount(String(number), `Konto ${number}`));
      }
      const dialog = open({
        account: {
          number: '4930',
          key: '401',
          candidates: PROPOSED,
          chart: signal(many),
          earlierNote: NOTE,
        },
      });

      dialog.type('search', 'büro');
      expect(offered(dialog.element)).toEqual([
        '4930 Bürobedarf similarity 71 %',
        '4980 Sonstiger Betriebsbedarf similarity 55 %',
        '6815 Bürobedarf (SKR 04)',
      ]);
      expect(dialog.text()).toContain('1 account fits.');
      const names = Array.from(
        dialog.element.querySelectorAll<HTMLInputElement>('input[type=radio]'),
      ).map((each) => each.name);
      expect(new Set(names)).toEqual(new Set(['proposed-account', 'chart-account']));

      dialog.type('search', '49');
      expect(dialog.text()).toContain(
        '12 accounts fit, the first 8 shown: please search more precisely.',
      );
      expect(offered(dialog.element).length).toBe(2 + 8);
    });

    // A person's earlier choice for a similar position of the supplier comes first, whatever its similarity, and
    // says so; the other proposals follow, the nearest five.
    it('offers a person’s earlier choice first, saying so', () => {
      const many = Array.from({ length: 6 }, (_, index) => ({
        number: String(4900 + index),
        name: `Konto ${4900 + index}`,
        similarity: 70 - index,
        earlier: false,
      }));
      const dialog = open({
        account: {
          number: '4900',
          key: '401',
          candidates: [
            ...many,
            { number: '4980', name: 'Sonstiger Betriebsbedarf', similarity: null, earlier: true },
          ],
          chart: signal(CHART),
          earlierNote: NOTE,
        },
      });

      const shown = offered(dialog.element);
      expect(shown[0]).toBe(
        '4980 Sonstiger Betriebsbedarf Chosen before for a similar position of this supplier',
      );
      expect(shown.length).toBe(1 + 5);
      // Under the name, not beside it: a narrow row leaves the name its width (WCAG 1.4.10).
      const note = Array.from(dialog.element.querySelectorAll('span')).find(
        (span) =>
          span.textContent?.trim() === 'Chosen before for a similar position of this supplier',
      )!;
      expect(note.parentElement!.classList).toContain('flex-col');
      expect(note.parentElement!.textContent).toContain('Sonstiger Betriebsbedarf');
    });

    // A key goes with an account: none to choose before one is, and none set is said.
    it('asks for the account before the key, and says when no key is set', () => {
      const dialog = open({
        account: {
          number: null,
          key: null,
          candidates: PROPOSED,
          chart: signal(CHART),
          earlierNote: NOTE,
        },
      });
      expect(dialog.part('key').disabled).toBe(true);
      expect(dialog.text()).toContain('Choose the account first: the key goes with it.');

      radio(dialog.element, '4980').click();
      dialog.type('search', '');
      expect(dialog.part('key').disabled).toBe(false);
      expect(dialog.text()).toContain(
        'No key is set: please choose one, unless the position owes no tax.',
      );
    });

    // A dialog opened before the chart came gets its search once it does.
    it('offers the search once the chart loads', () => {
      const chart = signal<ReadonlyMap<string, ChartAccount> | null>(null);
      const dialog = open({
        account: { number: '4930', key: '401', candidates: PROPOSED, chart, earlierNote: NOTE },
      });
      expect(dialog.part('search')).toBeNull();

      chart.set(CHART);
      dialog.type('key', '401');
      expect(dialog.part('search')).not.toBeNull();
    });

    // Without the chart, the proposals stand alone: no search.
    it('offers the proposals alone without the chart', () => {
      const dialog = open({
        account: {
          number: '4930',
          key: null,
          candidates: PROPOSED,
          chart: signal(null),
          earlierNote: NOTE,
        },
      });

      expect(dialog.part('search')).toBeNull();
      // Shown as chosen in its list, nothing said beside it (design canvas "Position bearbeiten").
      expect(dialog.text()).not.toContain('Chosen:');
    });
  });

  // A lump sum prints only its amount: that stands until a quantity and a price are given, and a rate
  // printed otherwise than the three stays a choice as it stands.
  it('keeps a line without quantity and price as it stands, with its own rate', async () => {
    const dialog = open();

    expect(dialog.text()).toMatch(/Net\s?175,00 €/);
    // None, German VAT's three, and another typed beside them (#526): 2020's 16 % is another.
    const rate = dialog.element.querySelector<HTMLSelectElement>('[data-field="position-rate"]')!;
    expect(Array.from(rate.options).map((each) => each.value)).toEqual([
      '',
      '19 %',
      '7 %',
      '0 %',
      'other',
    ]);
    expect(rate.value).toBe('other');
    expect(
      dialog.element.querySelector<HTMLInputElement>('[data-field="position-rate-own"]')!.value,
    ).toBe('16');
    dialog.type('description', 'Anfahrtspauschale');
    await dialog.submit();

    expect(dialog.save).toHaveBeenCalledWith({ description: 'Anfahrtspauschale' }, null, {});
    expect(dialog.close).toHaveBeenCalled();
  });

  // Either given asks for the other: the amount comes from both.
  it('asks for the unit price once a quantity is given', async () => {
    const dialog = open();

    dialog.type('quantity', '1');
    await dialog.submit();

    expect(dialog.text()).toContain('Please give the unit price as a number, such as 58,90.');
    expect(dialog.save).not.toHaveBeenCalled();
    dialog.type('unitPrice', '175');
    await dialog.submit();
    expect(dialog.save).toHaveBeenCalledWith(
      { quantity: '1', unitPrice: '175', amount: null },
      null,
      {},
    );
  });

  // Said before it is saved, also to a screen reader: a new position needs them all.
  it('marks what a new position needs', () => {
    const adding = open({ number: null });
    const required = (name: string) => adding.part(name).getAttribute('aria-required');

    expect(required('description')).toBe('true');
    expect(required('quantity')).toBe('true');
    expect(required('unitPrice')).toBe('true');
    expect(required('unit')).toBeNull();
  });

  it('marks only the description as needed for a position read', () => {
    const dialog = open();

    expect(dialog.part('quantity').getAttribute('aria-required')).toBeNull();
  });

  // Less the discount, a percent or an amount off, as the analysis computes it.
  it('takes off the discount from the amount it computes', async () => {
    const dialog = open({
      standing: {
        description: 'Monitor',
        quantity: '3',
        unit: '',
        unitPrice: '58,90',
        discount: '10 %',
        rate: '19 %',
      },
      amount: '159,03 €',
    });

    expect(dialog.text()).toMatch(/Net\s?159,03 €/);
    expect(dialog.part('discount').value).toBe('10');
    expect(dialog.part('discountKind').value).toBe('%');
    dialog.part('discountKind').value = 'amount';
    dialog.part('discountKind').dispatchEvent(new Event('change'));
    dialog.type('discount', '5,00');
    expect(dialog.text()).toMatch(/Net\s?171,70 €/);
    dialog.type('discount', 'viel');
    await dialog.submit();
    expect(dialog.text()).toContain('Please give the discount as a number, such as 10 or 5,00.');
    dialog.type('discount', '5,00');
    await dialog.submit();
    expect(dialog.save).toHaveBeenCalledWith({ discount: '5,00', amount: null }, null, {});
  });

  // "10%" as printed and "10 %" as given are the same discount: nothing to send.
  it('takes a discount given as printed as unchanged', async () => {
    const dialog = open({
      standing: {
        description: 'Monitor',
        quantity: '3',
        unit: '',
        unitPrice: '58,90',
        discount: '10%',
        rate: '19 %',
      },
      amount: '159,03 €',
    });

    dialog.type('description', 'Monitor 27"');
    await dialog.submit();

    expect(dialog.save).toHaveBeenCalledWith({ description: 'Monitor 27"' }, null, {});
  });

  // Nothing to compute it from: the printed amount stays.
  it('keeps the printed amount when quantity and unit price are taken away', async () => {
    const dialog = open({
      standing: {
        description: 'Pauschale',
        quantity: '1',
        unit: '',
        unitPrice: '500',
        discount: '',
        rate: '19 %',
      },
      amount: '500,00 €',
    });

    dialog.type('quantity', '');
    dialog.type('unitPrice', '');
    await dialog.submit();

    expect(dialog.save).toHaveBeenCalledWith({ quantity: null, unitPrice: null }, null, {});
  });

  it('offers common units, and takes any typed as printed', () => {
    const dialog = open();

    const units = Array.from(dialog.element.querySelectorAll('#position-units option')).map(
      (each) => each.getAttribute('value'),
    );
    expect(units).toContain('Stk.');
    expect(units).toContain('Std.');
    expect(dialog.part('unit').getAttribute('list')).toBe('position-units');
  });

  // An amount off as printed, in the invoice's own currency; taken away, it is not on the document.
  it('keeps an amount off as one, and takes it away', async () => {
    const dialog = open({
      standing: {
        description: 'Kabel',
        quantity: '3',
        unit: '',
        unitPrice: '10,00',
        discount: '5,00',
        rate: '19 %',
      },
      amount: '25,00',
      currency: 'CHF',
    });

    expect(dialog.part('discountKind').value).toBe('amount');
    expect(dialog.part('discountKind').textContent).toContain('CHF');
    dialog.type('discount', '');
    await dialog.submit();

    expect(dialog.save).toHaveBeenCalledWith({ discount: null, amount: null }, null, {});
  });

  it('names the price and the amount gross where the lines are', () => {
    const dialog = open({ gross: true });

    expect(dialog.text()).toContain('Unit price gross');
    expect(dialog.text()).toContain('Gross');
  });

  it('says what keeps it from being saved, and stays open', async () => {
    const dialog = open({
      save: vi
        .fn<PositionDialogData['save']>()
        .mockResolvedValue('The changes could not be saved.'),
    });

    dialog.type('description', 'Anfahrt');
    await dialog.submit();

    expect(dialog.text()).toContain('The changes could not be saved.');
    expect(dialog.close).not.toHaveBeenCalled();
  });

  // Another rate is typed beside the list (#526): a foreign 17 % is one; what is none is said there.
  it('takes another rate typed beside the list, and says one that is none', async () => {
    const dialog = open();
    const own = () =>
      dialog.element.querySelector<HTMLInputElement>('[data-field="position-rate-own"]')!;

    own().value = 'siebzehn';
    own().dispatchEvent(new Event('input'));
    dialog.fixture.detectChanges();
    await dialog.submit();
    expect(dialog.save).not.toHaveBeenCalled();
    expect(dialog.text()).toContain('Please give the rate in percent, such as 17 or 5,5.');
    expect(own().getAttribute('aria-invalid')).toBe('true');

    own().value = '17';
    own().dispatchEvent(new Event('input'));
    dialog.fixture.detectChanges();
    await dialog.submit();
    expect(dialog.save).toHaveBeenCalledWith({ rate: '17 %' }, null, {});
  });

  // The unit price a number, the invoice's currency beside it: an unchanged one, printed with its
  // sign, is no change; a new one is sent as the number typed (#527).
  it("takes the unit price as a number in the invoice's currency", async () => {
    const dialog = open({
      standing: {
        description: 'Kopierpapier',
        quantity: '10',
        unit: 'Pack',
        unitPrice: '4,29 CHF',
        discount: '',
        rate: '19 %',
      },
      currency: 'CHF',
    });
    const price = dialog.element.querySelector<HTMLInputElement>('[data-part="unitPrice"]')!;

    expect(price.value).toBe('4,29');
    expect(price.parentElement!.querySelector('span')!.textContent!.trim()).toBe('CHF');
    // Said with its label to a screen reader, which the sign beside it is hidden from.
    expect(
      dialog.element.querySelector(`label[for="${price.id}"]`)!.textContent!.replace(/\s+/g, ' '),
    ).toContain('Unit price net, in Swiss franc');
    dialog.type('description', 'Kopierpapier A4');
    await dialog.submit();
    expect(dialog.save).toHaveBeenLastCalledWith({ description: 'Kopierpapier A4' }, null, {});

    dialog.type('unitPrice', '4,49');
    await dialog.submit();
    expect(dialog.save).toHaveBeenLastCalledWith(
      { description: 'Kopierpapier A4', unitPrice: '4,49', amount: null },
      null,
      {},
    );
  });

  // On an invoice in dollars: a discount off printed with its currency shows as its number, and a
  // unit price as printed that is no number stops nothing while unchanged; one typed with a sign
  // other than the invoice's is refused, as the number is taken in the invoice's currency (#527).
  it('takes printed amounts in any currency as they stand, and a new one as a number alone', async () => {
    const dialog = open({
      standing: {
        description: 'Toner',
        quantity: '2',
        unit: 'Stk.',
        unitPrice: '$4.29/Stk.',
        discount: '5,00 USD',
        rate: '19 %',
      },
      currency: 'USD',
    });
    const price = dialog.element.querySelector<HTMLInputElement>('[data-part="unitPrice"]')!;

    expect(price.parentElement!.querySelector('span')!.textContent!.trim()).toBe('$');
    expect(price.maxLength).toBe(20);
    expect(dialog.part('discount').value).toBe('5,00');
    dialog.type('description', 'Toner schwarz');
    await dialog.submit();
    expect(dialog.save).toHaveBeenLastCalledWith({ description: 'Toner schwarz' }, null, {});

    dialog.type('unitPrice', '4,49 €');
    await dialog.submit();
    expect(dialog.save).toHaveBeenCalledTimes(1);
    expect(dialog.text()).toContain('Please give the unit price as a number');
  });

  // Net, VAT and gross together, whichever the document prints the lines in: the gross from the net
  // on lines printed net, the net from the gross on lines printed gross.
  it('shows the net, the VAT and the gross of the line', () => {
    const net = open({
      standing: {
        description: 'Mittagsmenü',
        quantity: '8',
        unit: 'Pers.',
        unitPrice: '32,50 €',
        discount: '',
        rate: '7 %',
      },
      amount: '260,00 €',
      locale: 'de',
    });
    const totals = () =>
      net.element.querySelector('[data-part="totals"]')!.textContent!.replace(/\s+/g, ' ');
    expect(totals()).toContain('260,00');
    expect(totals()).toContain('18,20');
    expect(totals()).toContain('278,20');
    // Each amount on a line of its own where the dialog is narrow.
    expect(net.element.querySelector('[data-part="totals"]')!.className).toContain('flex-wrap');
    TestBed.resetTestingModule();

    const gross = open({
      standing: {
        description: 'Wein',
        quantity: '1',
        unit: 'Fl.',
        unitPrice: '119,00 €',
        discount: '',
        rate: '19 %',
      },
      amount: '119,00 €',
      gross: true,
      locale: 'de',
    });
    const grossTotals = gross.element.querySelector('[data-part="totals"]')!.textContent!;
    expect(grossTotals).toContain('100,00');
    expect(grossTotals).toContain('19,00');
    expect(grossTotals).toContain('119,00');
  });

  // The rate as the language writes it, as the amounts beside it.
  it('writes the rate of the totals as the language does', () => {
    const dialog = open({
      standing: {
        description: 'Buch',
        quantity: '1',
        unit: '',
        unitPrice: '100,00',
        discount: '',
        rate: '7,5 %',
      },
      locale: 'en-US',
    });
    expect(dialog.element.querySelector('[data-part="totals"]')!.textContent).toContain('7.5%');
  });

  // Why, as for a group's values: with "Other reason" only once the person's words are given.
  it('saves the reason with the change, the own words with "Other reason" only', async () => {
    const dialog = open();
    const reason = dialog.element.querySelector<HTMLButtonElement>('[data-field="reason"]')!;
    expect(reason.textContent!.trim()).toBe('Give a reason');

    dialog.type('description', 'Anfahrt');
    reason.click();
    await dialog.fixture.whenStable();
    const chooser = document.querySelector('app-reason-dialog')!;
    chooser.querySelector<HTMLInputElement>('input[type=radio][value="OTHER"]')!.click();
    await dialog.fixture.whenStable();
    const apply = () =>
      Array.from(chooser.querySelectorAll('button'))
        .find((each) => each.textContent?.trim() === 'Apply')!
        .click();
    apply();
    await dialog.fixture.whenStable();
    expect(chooser.textContent).toContain('Please describe the reason in your own words.');

    const words = chooser.querySelector<HTMLInputElement>('[data-field="reason-words"]')!;
    words.value = 'Mit dem Lieferanten geklärt';
    words.dispatchEvent(new Event('input'));
    apply();
    await dialog.fixture.whenStable();
    dialog.fixture.detectChanges();
    // "Grund" small above the reason given.
    expect(reason.querySelector('span')!.textContent!.trim()).toBe('Reason');
    expect(reason.textContent).toContain('Other reason');
    await dialog.submit();
    expect(dialog.save).toHaveBeenCalledWith({ description: 'Anfahrt' }, null, {
      reason: 'OTHER',
      reasonText: 'Mit dem Lieferanten geklärt',
    });
  });

  // A rate read in words it does not take is not sent unless changed, so it stops nothing (#526).
  it('saves other changes beside a rate read that is no number in percent', async () => {
    const dialog = open({
      standing: {
        description: 'Pauschale',
        quantity: '',
        unit: '',
        unitPrice: '',
        discount: '',
        rate: '19 % MwSt.',
      },
    });

    dialog.type('description', 'Anfahrtspauschale');
    await dialog.submit();

    expect(dialog.text()).not.toContain('Please give the rate in percent');
    expect(dialog.save).toHaveBeenCalledWith({ description: 'Anfahrtspauschale' }, null, {});
  });

  it('a rate picked as none is not on the document', async () => {
    const dialog = open();

    const rate = dialog.element.querySelector<HTMLSelectElement>('[data-field="position-rate"]')!;
    rate.value = '';
    rate.dispatchEvent(new Event('change'));
    await dialog.submit();

    expect(dialog.save).toHaveBeenCalledWith({ rate: null }, null, {});
  });
});

describe('decimal', () => {
  it('reads a number as a person types it, in German or English', () => {
    expect(decimal('3')).toBe(3);
    expect(decimal('2,5')).toBe(2.5);
    // A number alone: the currency is the invoice's, shown beside the field (#527).
    expect(decimal('58,90 €')).toBeNull();
    expect(decimal('1.234,50')).toBe(1234.5);
    expect(decimal('1.234.567')).toBe(1234567);
    expect(decimal('1,234.50')).toBe(1234.5);
    expect(decimal('2.5')).toBe(2.5);
    expect(decimal('-5,00')).toBe(-5);
  });

  it('reads nothing else', () => {
    expect(decimal('')).toBeNull();
    expect(decimal('zwei')).toBeNull();
    expect(decimal('.,')).toBeNull();
    expect(decimal('3 Stk.')).toBeNull();
    // A thousand in one language, a fraction in the other: the analysis doubts it, so it is refused.
    expect(decimal('1.234')).toBeNull();
    expect(decimal('1,234')).toBeNull();
  });
});
