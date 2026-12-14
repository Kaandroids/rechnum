import { InteractivityChecker } from '@angular/cdk/a11y';
import { Dialog } from '@angular/cdk/dialog';
import { HttpTestingController } from '@angular/common/http/testing';
import { DATE_PIPE_DEFAULT_OPTIONS } from '@angular/common';
import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ChartAccount, InvoiceDetail, InvoiceSummary, InvoiceValue, Permission } from '../api';
import { accessToken, authPageProviders, settle, signIn } from '../auth/testing';
import { OpenedPdf, PdfRenderer } from '../document/pdf-renderer';
import { Organizations } from '../organization/organizations';
import { ACCOUNTANT, answerSelection, organization, VIEWER } from '../organization/testing';
import { openInvoiceWindow } from './invoice-window';
import { stopsOf } from './testing';

const INVOICE = '/api/organizations/current/invoices/inv-1';
const FILE = '/api/organizations/current/documents/doc-1/file';

const SUMMARY: InvoiceSummary = {
  id: 'inv-1',
  documentId: 'doc-1',
  arrivedAt: '2026-11-18T09:12:00Z',
  status: 'ANALYSED',
  checked: false,
  kind: 'RECHNUNG',
  number: 'RE-2026-11-4711',
  invoiceDate: '2026-11-16',
  sender: 'Kaiser Bürobedarf GmbH',
  payment: 'OPEN',
};

// The API sends null for a value without a place; the generated type calls it undefined.
const PLACE = { page: 1, x: 0.5, y: 0.2, width: 0.1, height: 0.01 };

function value(
  field: string,
  printed: string | null,
  details: Partial<InvoiceValue> = {},
): InvoiceValue {
  // Each value its own place, so marks of different values never fall together; the number at PLACE.
  const place =
    field === 'identity.invoiceNumber'
      ? PLACE
      : {
          ...PLACE,
          y: 0.3 + ([...field].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 60) / 100,
        };
  return {
    field,
    printed,
    value: printed,
    confidence: 98,
    doubts: [],
    place,
    ...details,
    stops: details.stops ?? stopsOf(details.doubts ?? []),
  };
}

function detail(details: Partial<InvoiceDetail> = {}): InvoiceDetail {
  return {
    id: 'inv-1',
    documentId: 'doc-1',
    fileName: 'RE-2026-11-4711_Kaiser_Buerobedarf.pdf',
    arrivedAt: '2026-11-18T09:12:00Z',
    status: 'ANALYSED',
    averageConfidence: 97,
    averageThreshold: 85,
    minimumThreshold: 70,
    changes: [],
    computed: [],
    accountAssignment: 'NONE',
    accounts: [],
    openDoubts: [],
    missing: [],
    enteredByHand: false,
    service: { date: null, from: '2026-11-02', to: '2026-11-13', rule: 'PERIOD' },
    values: [
      value('document.kind', null, { value: 'RECHNUNG', place: undefined, confidence: 99 }),
      value('document.severalDocuments', null, {
        value: 'false',
        place: undefined,
        confidence: 99,
      }),
      value('identity.invoiceNumber', 'RE-2026-11-4711'),
      value('identity.invoiceDate', '16.11.2026', { value: '2026-11-16' }),
      value('identity.servicePeriodStart', '02.11.2026', { value: '2026-11-02' }),
      value('identity.servicePeriodEnd', '13.11.2026', { value: '2026-11-13' }),
      value('sender.name', 'Kaiser Bürobedarf GmbH'),
      value('sender.postcode', '20095'),
      value('sender.city', 'Hamburg'),
      value('sender.vatId', 'DE811111113'),
      value('recipient.name', 'Muster GmbH'),
    ],
    ...details,
  };
}

/** The invoice with call B's values: one rate, a wrong sum, a cash discount computed, the tax case. */
function amounts(): InvoiceDetail {
  const invoice = detail({
    status: 'ACTION_NEEDED',
    computed: [
      {
        field: 'payment.discountAmount',
        value: '30.94',
        rule: 'DISCOUNT_OF_TOTAL',
        from: ['payment.discountRate', 'amounts.gross'],
        doubts: [],
        stops: [],
      },
    ],
    taxCase: {
      taxCase: 'REGULAR',
      reasons: [
        { reason: 'TAX_SHOWN', field: 'amounts.tax' },
        { reason: 'SENDER_IN_GERMANY', field: 'sender.vatId', country: 'DE' },
      ],
    },
  });
  return {
    ...invoice,
    values: [
      ...invoice.values,
      value('amounts.currency', '€', { value: 'EUR' }),
      value('amounts.rates[0].rate', '19 %', { value: '19' }),
      value('amounts.rates[0].net', '1.242,90 €', { value: '1242.90' }),
      value('amounts.rates[0].tax', '236,15 €', { value: '236.15' }),
      value('amounts.net', '1.242,90 €', { value: '1242.90' }),
      value('amounts.tax', '236,15 €', { value: '236.15' }),
      value('amounts.gross', '1.546,97 €', {
        value: '1546.97',
        doubts: ['NET_AND_TAX_ARE_NOT_GROSS'],
      }),
      value('payment.discountRate', '2 %', { value: '2' }),
      value('payment.method', 'Konto', { value: 'TRANSFER' }),
    ],
  };
}

/** The invoice with its positions (#451): one read in full, one whose amount a rule computed, their sum. */
function positions(sumDoubts: string[] = []): InvoiceDetail {
  const invoice = amounts();
  return {
    ...invoice,
    values: [
      ...invoice.values,
      value('amountsAre', 'netto', { value: 'NET' }),
      value('positions[0].description', 'Kopierpapier A4, 80 g/m², 500 Blatt'),
      value('positions[0].quantity', '10', { value: '10' }),
      value('positions[0].unit', 'Pak.'),
      value('positions[0].unitPrice', '4,29 €', { value: '4.29' }),
      value('positions[0].amount', '42,90 €', { value: '42.90' }),
      value('positions[0].rate', '19 %', { value: '19' }),
      value('positions[1].description', 'Lenovo ThinkPad E14 Gen 6, 16 GB RAM, 512 GB SSD'),
      value('positions[1].quantity', '1', {
        value: '1',
        confidence: 60,
        doubts: ['LOW_CONFIDENCE'],
      }),
      value('positions[1].unitPrice', '1.200,00 €', { value: '1200.00' }),
    ],
    computed: [
      ...(invoice.computed ?? []),
      {
        field: 'positions[1].amount',
        value: '1200.00',
        rule: 'QUANTITY_TIMES_PRICE',
        from: ['positions[1].quantity', 'positions[1].unitPrice'],
        doubts: [],
        stops: [],
      },
      {
        field: 'positionsSum',
        value: '1242.90',
        rule: 'SUM_OF_POSITIONS',
        from: ['positions[0].amount', 'positions[1].amount'],
        doubts: sumDoubts,
        stops: stopsOf(sumDoubts),
      },
    ],
  };
}

/** The invoice without these values, as one whose document does not print them. */
function without(...fields: string[]): InvoiceDetail {
  const invoice = detail();
  return { ...invoice, values: invoice.values.filter((each) => !fields.includes(each.field)) };
}

/** The invoice with these values read, as printed; the kind as the model names it. */
function withValues(
  read: Record<string, string>,
  details: Partial<InvoiceDetail> = {},
): InvoiceDetail {
  const invoice = detail(details);
  return {
    ...invoice,
    values: invoice.values.map((each) =>
      read[each.field] === undefined
        ? each
        : each.field === 'document.kind'
          ? { ...each, value: read[each.field] }
          : { ...each, printed: read[each.field], value: read[each.field] },
    ),
  };
}

class FakeRenderer {
  async open(): Promise<OpenedPdf> {
    return {
      pageCount: 1,
      draw: async () => undefined,
      pageWidth: async () => 794,
      close: () => undefined,
    };
  }
}

describe('InvoiceWindow', () => {
  afterEach(() => {
    document.querySelectorAll('.cdk-overlay-container').forEach((each) => each.remove());
  });

  async function open(summary: InvoiceSummary = SUMMARY, permissions: Permission[] = VIEWER) {
    const isButton = (element: Element) => element instanceof HTMLButtonElement;
    TestBed.configureTestingModule({
      providers: [
        ...authPageProviders,
        { provide: PdfRenderer, useValue: new FakeRenderer() },
        // jsdom has no layout, so the CDK would see every button as invisible.
        {
          provide: InteractivityChecker,
          useValue: {
            isFocusable: isButton,
            isTabbable: isButton,
            isVisible: () => true,
            isDisabled: () => false,
          },
        },
      ],
    });
    await signIn('user-1');
    const http = TestBed.inject(HttpTestingController);
    const selected = TestBed.inject(Organizations).selectAny();
    http
      .expectOne('/api/organizations')
      .flush([{ ...organization('org-1', 'Muster GmbH'), permissions }]);
    await Promise.resolve();
    answerSelection('org-1');
    await selected;
    const ref = openInvoiceWindow(TestBed.inject(Dialog), summary);
    await settle();
    return { http, ref };
  }

  async function loaded(http: HttpTestingController, invoice: InvoiceDetail = detail()) {
    http.expectOne(INVOICE).flush(invoice);
    await settle();
    http.expectOne(FILE).flush(new Blob(['%PDF-1.7'], { type: 'application/pdf' }));
    await settle();
    await settle();
  }

  function window(): HTMLElement {
    return document.querySelector('app-invoice-window')!;
  }

  /** Gives a reason by the button beside Save and its dialog; "Other reason" with the words. */
  async function giveReason(reason: string, words = ''): Promise<void> {
    document.querySelector<HTMLButtonElement>('[data-field="reason"]')!.click();
    await settle();
    const chooser = document.querySelector('app-reason-dialog')!;
    chooser.querySelector<HTMLInputElement>(`input[type=radio][value="${reason}"]`)!.click();
    await settle();
    if (words) {
      const input = chooser.querySelector<HTMLInputElement>('[data-field="reason-words"]')!;
      input.value = words;
      input.dispatchEvent(new Event('input'));
    }
    Array.from(chooser.querySelectorAll('button'))
      .find((each) => each.textContent?.trim() === 'Apply')!
      .click();
    await settle();
  }

  function text(element: Element = window()): string {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const pieces: string[] = [];
    while (walker.nextNode()) {
      pieces.push(walker.currentNode.textContent ?? '');
    }
    return pieces.join(' ').replace(/\s+/g, ' ').trim();
  }

  function button(label: string): HTMLButtonElement {
    const find = () =>
      Array.from(window().querySelectorAll('button')).find(
        (each) =>
          each.getAttribute('aria-label') === label ||
          each.textContent?.replace(/\s+/g, ' ').trim() === label ||
          // A stacked button by its action, below the word that says how things stand (#532).
          each.lastElementChild?.textContent?.trim() === label,
      )!;
    // The values' buttons are on their tab, on one of its sides: the window opens on what to check
    // while any is open.
    const values = tab('values');
    if (!find() && values && values.getAttribute('aria-selected') !== 'true') {
      values.click();
      TestBed.inject(ApplicationRef).tick();
    }
    const other = window().querySelector<HTMLButtonElement>('[id^="side-"][aria-pressed="false"]');
    if (!find() && other) {
      other.click();
      TestBed.inject(ApplicationRef).tick();
    }
    return find();
  }

  /** Opens the window's "⋯" menu and picks an item there. */
  async function fromMenu(label: string): Promise<void> {
    document.getElementById('invoice-menu')!.click();
    await settle();
    Array.from(document.querySelectorAll<HTMLButtonElement>('ui-menu [uimenuitem]'))
      .find((each) => text(each) === label)!
      .click();
    await settle();
  }

  function tab(key: string): HTMLButtonElement {
    return document.getElementById(`tab-${key}`) as HTMLButtonElement;
  }

  /** Shows a group: the positions on their tab, the other groups on their side of the values. */
  function show(group: string): void {
    const on = tab(group === 'positions' ? 'positions' : 'values');
    if (on && on.getAttribute('aria-selected') !== 'true') {
      on.click();
      TestBed.inject(ApplicationRef).tick();
    }
    const side = document.getElementById(
      `side-${['amounts', 'payment', 'tax'].includes(group) ? 'amounts' : 'invoice'}`,
    );
    if (group !== 'positions' && side && side.getAttribute('aria-pressed') !== 'true') {
      side.click();
      TestBed.inject(ApplicationRef).tick();
    }
  }

  /** A group's card heading, on its tab and side. */
  function head(group: string): HTMLElement {
    show(group);
    return document.getElementById(`head-${group}`)!;
  }

  /** A group's card, on its tab and side. */
  function card(group: string): HTMLElement {
    return head(group).closest('section')!;
  }

  /** A position's card, or their sum, opened and marked from its button. */
  function line(key: string): HTMLButtonElement {
    return document.querySelector<HTMLButtonElement>(`#value-${key} > button`)!;
  }

  /** A row's text: a value's button with what is said under it, or a position's line. */
  function row(key: string): string {
    const element = document.getElementById(`value-${key}`)!;
    return text(element instanceof HTMLButtonElement ? element.parentElement! : element);
  }

  // Call C's positions (#451; design canvas "Rechnung, Beträge, Positionen", Positionen C): a card
  // each, opened to what they charge for.
  describe('the positions', () => {
    it('shows each position as a card with its amount, and their sum under them', async () => {
      const { http } = await open();
      await loaded(http, positions());

      tab('positions').click();
      await settle();

      // Only what is to check is marked; how sure the analysis was is in the opened position.
      expect(row('position-0')).toBe(
        'Position 1 Kopierpapier A4, 80 g/m², 500 Blatt 42,90 € 10 Pak. × 4,29 € · 19 %',
      );
      // A quantity read with little confidence is information: no mark on the card (ADR 0062).
      expect(row('position-1')).toBe(
        'Position 2 Lenovo ThinkPad E14 Gen 6, 16 GB RAM, 512 GB SSD €1,200.00 1 × 1.200,00 €',
      );
      // Under the list, net as the positions are printed.
      expect(row('positionsSum')).toBe('Net sum €1,242.90 =');
      // The card's head over a line across it, the amount large beside the description.
      const head = line('position-0').firstElementChild!;
      expect(text(head)).toBe('Position 1');
      expect(head.className).toContain('border-b');
      expect(line('position-0').querySelector('.text-lg')?.textContent?.trim()).toBe('42,90 €');
      // No second heading over them: the tab names them.
      expect(text(window().querySelector('[role=tabpanel]')!)).not.toMatch(/^Positions/);
      // A long description takes two lines at most; opened, it is there in full.
      expect(line('position-1').querySelector('span.line-clamp-2')?.textContent?.trim()).toBe(
        'Lenovo ThinkPad E14 Gen 6, 16 GB RAM, 512 GB SSD',
      );
    });

    it('rings the position held in the colour of what is pointed at', async () => {
      const { http } = await open();
      await loaded(http, positions());
      tab('positions').click();
      await settle();

      const card = document.getElementById('value-position-0')!;
      expect(card.className).toContain('ring-subtle');
      line('position-0').click();
      await settle();

      expect(card.className).toContain('ring-info-mark');
      expect(card.className).toContain('ring-2');
      expect(document.getElementById('value-position-1')!.className).not.toContain(
        'ring-info-mark',
      );
    });

    it('opens a position to what it charges for, and marks its line on the document', async () => {
      const { http } = await open();
      await loaded(http, positions());
      tab('positions').click();
      await settle();

      const line = document.querySelector<HTMLButtonElement>('#value-position-0 button')!;
      expect(line.getAttribute('aria-expanded')).toBe('false');
      line.click();
      await settle();

      expect(line.getAttribute('aria-expanded')).toBe('true');
      expect(text(document.getElementById('details-position-0')!)).toBe(
        'Description · Position 1 Kopierpapier A4, 80 g/m², 500 Blatt Quantity 10 Pak. Unit price 4,29 € VAT 19 % Net 42,90 €',
      );
      // Its line by what tells it apart: description, unit price and amount (#466).
      expect(window().querySelectorAll('[data-mark][data-kind="held"]').length).toBe(3);
      line.click();
      await settle();
      expect(document.getElementById('details-position-0')).toBeNull();
    });

    it('shows a position on the document from a double-click or L, as the other values', async () => {
      const { http } = await open();
      await loaded(http, positions());
      tab('positions').click();
      await settle();
      const line = document.querySelector<HTMLButtonElement>('#value-position-0 button')!;
      expect(line.getAttribute('aria-keyshortcuts')).toBe('L');

      line.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      await settle();
      expect(window().querySelectorAll('[data-mark][data-kind="focus"]').length).toBe(3);
      expect(text(window().querySelector('p[role=status].sr-only')!)).toBe('Marked on page 1.');

      document
        .querySelector<HTMLButtonElement>('#value-position-1 button')!
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'l', bubbles: true }));
      await settle();
      expect(window().querySelectorAll('[data-mark][data-kind="focus"]').length).toBeGreaterThan(0);
    });

    it('says what is to check on a position and on their sum, and counts it on the invoice', async () => {
      const { http } = await open();
      await loaded(http, positions(['POSITIONS_DO_NOT_ADD_UP']));

      // The tab of what to check lists them, before the positions are opened; the quantity read
      // with little confidence apart, as information (ADR 0062).
      expect(text(tab('check'))).toBe('Check ◆ 2 2 to check · 1 1 note');
      tab('positions').click();
      await settle();
      // Each marked where it stands: their sum; the position only says its information inside.
      expect(text(line('position-1'))).not.toContain('Please check');
      expect(text(line('position-0'))).not.toContain('Please check');
      expect(text(line('positionsSum'))).toContain('Please check');
      document.querySelector<HTMLButtonElement>('#value-position-1 button')!.click();
      await settle();

      expect(text(document.getElementById('details-position-1')!)).toContain(
        'Quantity: The analysis is not sure enough here',
      );
      expect(text(document.getElementById('details-position-1')!)).toContain(
        'computed: quantity times unit price',
      );
      document.querySelector<HTMLButtonElement>('#value-positionsSum button')!.click();
      await settle();
      expect(text(document.getElementById('details-positionsSum')!)).toContain(
        "The positions add up to €1,242.90, which does not make the invoice's amounts",
      );
      // As any value (#452): call B's wrong sum and their sum; the quantity for information.
      expect(text(tab('check'))).toBe('Check ◆ 2 2 to check · 1 1 note');
    });

    // Changed, added and removed in the window (#452, design canvas version 177).
    describe('changing them', () => {
      const VALUES = `${INVOICE}/values`;

      async function editor(invoice: InvoiceDetail = positions()) {
        const opened = await open(SUMMARY, ACCOUNTANT);
        await loaded(opened.http, invoice);
        tab('positions').click();
        await settle();
        return opened;
      }

      function dialog(): HTMLElement | null {
        return document.querySelector('app-position-dialog');
      }

      function part(name: string): HTMLInputElement {
        return dialog()!.querySelector<HTMLInputElement>(`[data-part="${name}"]`)!;
      }

      function typeInto(name: string, text: string) {
        part(name).value = text;
        part(name).dispatchEvent(new Event('input'));
      }

      async function saveDialog() {
        dialog()!.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
        await settle();
      }

      // Closed with Cancel: the dialog has no close button of its own.
      function cancelDialog() {
        Array.from(dialog()!.querySelectorAll('button'))
          .find((each) => each.textContent?.trim() === 'Cancel')!
          .click();
      }

      async function openLine(index: number) {
        document.querySelector<HTMLButtonElement>(`#value-position-${index} button`)!.click();
        await settle();
      }

      it('changes a position in a dialog, sending only what changed', async () => {
        const { http } = await editor();
        await openLine(0);

        button('Edit position 1: Kopierpapier A4, 80 g/m², 500 Blatt').click();
        await settle();

        expect(text(dialog()!)).toContain('Change position 1');
        expect(part('description').value).toBe('Kopierpapier A4, 80 g/m², 500 Blatt');
        // A number, the invoice's currency beside it (#527).
        expect(dialog()!.querySelector('button[aria-label="Close"]')).toBeNull();
        expect(part('unitPrice').value).toBe('4,29');
        expect(text(part('unitPrice').parentElement!.querySelector('span')!)).toBe('€');
        expect(
          dialog()!.querySelector<HTMLSelectElement>('[data-field="position-rate"]')!.value,
        ).toBe('19 %');
        typeInto('quantity', '12');
        await settle();
        // Computed as the analysis computes one the document leaves out.
        expect(text(dialog()!)).toContain('€51.48');
        await saveDialog();

        const request = http.expectOne({ url: VALUES, method: 'PATCH' });
        // A new quantity takes the amount from it: the printed one no longer belongs to the line.
        expect(request.request.body).toEqual({
          values: { 'positions[0].quantity': '12', 'positions[0].amount': '' },
        });
        request.flush(positions());
        await settle();
        await settle();

        expect(dialog()).toBeNull();
        expect(text(window().querySelector('p[role=status].sr-only')!)).toBe(
          'The position is saved.',
        );
      });

      // In the values column's place, as a group's (#507, design canvas "Bearbeiten im Dialog").
      it('opens the position in place of the column, the pages beside it, and Esc leaves it', async () => {
        await editor();
        await openLine(0);
        const pencil = button('Edit position 1: Kopierpapier A4, 80 g/m², 500 Blatt');
        // From the keyboard, which is where focus is to come back to.
        pencil.focus();
        pencil.click();
        await settle();

        const panel = window().querySelector('[role="dialog"]#position-panel')!;
        expect(panel.contains(dialog())).toBe(true);
        expect(
          document.getElementById(panel.getAttribute('aria-labelledby')!)!.textContent,
        ).toContain('Change position 1');
        expect(document.activeElement).toBe(part('description'));
        expect(window().querySelector('[role="tablist"]')!.closest('[inert]')).not.toBeNull();
        expect(window().querySelector('[role="region"]')!.closest('[inert]')).toBeNull();

        part('description').dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
        );
        await settle();
        expect(dialog()).toBeNull();
        expect(window()).toBeTruthy();
        expect(document.activeElement).toBe(pencil);
        expect(window().querySelector('[role="tablist"]')!.closest('[inert]')).toBeNull();
      });

      it('adds a position after every one there, once its description, quantity and price are given', async () => {
        const { http } = await editor();

        button('Add a position').click();
        await settle();
        expect(text(dialog()!)).toContain('Add a position');
        await saveDialog();

        expect(text(dialog()!)).toContain('Please give the description.');
        expect(text(dialog()!)).toContain('Please give the quantity as a number, such as 3.');
        expect(text(dialog()!)).toContain('Please give the unit price as a number, such as 58,90.');
        expect(document.activeElement).toBe(part('description'));
        http.expectNone(VALUES);

        typeInto('description', 'Toner');
        typeInto('quantity', '2');
        typeInto('unitPrice', 'zwei');
        await saveDialog();
        expect(text(dialog()!)).toContain('Please give the unit price as a number, such as 58,90.');
        typeInto('unitPrice', '1.234,50');
        await saveDialog();

        expect(http.expectOne(VALUES).request.body).toEqual({
          values: {
            'positions[2].description': 'Toner',
            'positions[2].quantity': '2',
            'positions[2].unitPrice': '1.234,50',
          },
        });
      });

      it('removes a position after asking, as not on the invoice', async () => {
        const { http } = await editor();
        await openLine(1);

        button('Remove position 2: Lenovo ThinkPad E14 Gen 6, 16 GB RAM, 512 GB SSD').click();
        await settle();
        const asking = document.querySelector('ui-confirm-dialog')!;
        expect(text(asking)).toContain('Remove position 2?');
        Array.from(asking.querySelectorAll('button'))
          .find((each) => each.textContent?.trim() === 'Remove')!
          .click();
        await settle();

        const request = http.expectOne(VALUES);
        expect(request.request.body).toEqual({
          values: {
            'positions[1].description': '',
            'positions[1].quantity': '',
            'positions[1].unit': '',
            'positions[1].unitPrice': '',
            'positions[1].discount': '',
            'positions[1].amount': '',
            'positions[1].rate': '',
          },
        });
        request.flush(positions());
        await settle();
        await settle();
        expect(text(window().querySelector('p[role=status].sr-only')!)).toBe(
          'The position is removed.',
        );
      });

      it('says the position is added once it is saved', async () => {
        const { http } = await editor();
        button('Add a position').click();
        await settle();
        typeInto('description', 'Toner');
        typeInto('quantity', '2');
        typeInto('unitPrice', '5,00');
        await saveDialog();

        http.expectOne(VALUES).flush(positions());
        await settle();
        await settle();

        expect(dialog()).toBeNull();
        expect(text(window().querySelector('p[role=status].sr-only')!)).toBe(
          'The position is added.',
        );
      });

      // Checked by someone else meanwhile: read again, and focus where the check is said.
      it('reads the invoice again when it was checked meanwhile, and says so', async () => {
        const { http } = await editor();
        await openLine(1);
        button('Remove position 2: Lenovo ThinkPad E14 Gen 6, 16 GB RAM, 512 GB SSD').click();
        await settle();
        Array.from(document.querySelectorAll<HTMLButtonElement>('ui-confirm-dialog button'))
          .find((each) => each.textContent?.trim() === 'Remove')!
          .click();
        await settle();

        http.expectOne(VALUES).flush(null, { status: 409, statusText: 'Conflict' });
        await settle();
        await settle();
        http.expectOne(INVOICE).flush({
          ...positions(),
          checked: { by: { firstName: 'Anna', lastName: 'Neumann' }, at: '2026-11-24T10:00:00Z' },
        });
        await settle();
        await settle();

        expect(text(window().querySelector('ui-toast')!)).toBe(
          'Someone else marked the invoice as checked meanwhile, so the changes were not saved.',
        );
        expect(document.getElementById('add-position')).toBeNull();
      });

      it('sends nothing when asked not to remove it', async () => {
        const { http } = await editor();
        await openLine(1);

        button('Remove position 2: Lenovo ThinkPad E14 Gen 6, 16 GB RAM, 512 GB SSD').click();
        await settle();
        Array.from(document.querySelectorAll<HTMLButtonElement>('ui-confirm-dialog button'))
          .find((each) => each.textContent?.trim() === 'Cancel')!
          .click();
        await settle();

        http.expectNone(VALUES);
      });

      it('keeps what was typed when it cannot be saved, and says why', async () => {
        const { http } = await editor();
        await openLine(0);
        button('Edit position 1: Kopierpapier A4, 80 g/m², 500 Blatt').click();
        await settle();
        typeInto('description', 'Druckerpapier');
        await saveDialog();

        http.expectOne(VALUES).flush(null, { status: 500, statusText: 'Server Error' });
        await settle();
        await settle();

        expect(text(dialog()!)).toContain(
          'The changes could not be saved. Please try again in a few minutes.',
        );
        expect(part('description').value).toBe('Druckerpapier');
      });

      // The buttons that opened it go with the rights: focus goes to the tab, not to nothing.
      it('takes focus to the tab when the rights to change are gone meanwhile', async () => {
        const { http } = await editor();
        await openLine(0);
        button('Edit position 1: Kopierpapier A4, 80 g/m², 500 Blatt').click();
        await settle();
        typeInto('description', 'Druckerpapier');
        await saveDialog();

        http.expectOne(VALUES).flush(null, { status: 403, statusText: 'Forbidden' });
        await settle();
        await settle();
        http
          .expectOne('/api/organizations')
          .flush([{ ...organization('org-1', 'Muster GmbH'), permissions: VIEWER }]);
        await settle();
        await settle();
        await settle();

        expect(dialog()).toBeNull();
        expect(text(window().querySelector('ui-toast')!)).toBe(
          'You may no longer change invoices in this organization.',
        );
        expect(document.activeElement?.id).toBe('tab-positions');
      });

      it('changes a position from its card, without opening it first', async () => {
        await editor();

        // The pencil in the card's head, as the groups of values have theirs.
        const pencil = document.querySelector<HTMLButtonElement>(
          '#value-position-0 > button[aria-label^="Edit position 1"]',
        )!;
        pencil.click();
        await settle();

        expect(text(dialog()!)).toContain('Change position 1');
        expect(document.getElementById('details-position-0')).toBeNull();
      });

      // One way to edit a position, its pencil: a second in its details would say the same twice.
      it('edits a position from the pencil in its head alone', async () => {
        await editor();
        await openLine(0);

        const edits = Array.from(window().querySelectorAll('button')).filter(
          (each) =>
            each.getAttribute('aria-label') ===
            'Edit position 1: Kopierpapier A4, 80 g/m², 500 Blatt',
        );
        expect(edits.length).toBe(1);
        expect(document.getElementById('details-position-0')!.contains(edits[0])).toBe(false);
        expect(
          text(document.getElementById('details-position-0')!.querySelector('.ml-auto')!),
        ).toBe('Remove');
        edits[0].click();
        await settle();

        expect(text(dialog()!)).toContain('Change position 1');
      });

      it('goes back to the button that opened it', async () => {
        await editor();
        await openLine(0);
        const edit = button('Edit position 1: Kopierpapier A4, 80 g/m², 500 Blatt');
        edit.focus();
        edit.click();
        await settle();
        // A browser refuses focus inside an inert part, which jsdom does not: asked here.
        let inertWhenFocused: boolean | null = null;
        edit.focus = function (this: HTMLElement) {
          inertWhenFocused = this.closest('[inert]') !== null;
          HTMLElement.prototype.focus.call(this);
        };
        cancelDialog();
        await settle();
        await settle();

        expect(document.activeElement).toBe(edit);
        expect(inertWhenFocused).toBe(false);
      });

      it('moves focus once when a save ends after the dialog was closed', async () => {
        const { http } = await editor();
        await openLine(0);
        button('Edit position 1: Kopierpapier A4, 80 g/m², 500 Blatt').click();
        await settle();
        typeInto('quantity', '12');
        await saveDialog();
        cancelDialog();
        await settle();
        // The person goes on elsewhere while the save is still under way.
        tab('values').focus();

        http.expectOne({ url: VALUES, method: 'PATCH' }).flush(positions());
        await settle();
        await settle();

        expect(document.activeElement).toBe(tab('values'));
      });

      it('saves nothing when nothing changed', async () => {
        const { http } = await editor();
        await openLine(0);
        button('Edit position 1: Kopierpapier A4, 80 g/m², 500 Blatt').click();
        await settle();
        await saveDialog();

        http.expectNone(VALUES);
        expect(dialog()).toBeNull();
        expect(text(window().querySelector('ui-toast')!)).toBe(
          'Nothing has changed, so nothing was saved.',
        );
      });

      it('marks a position a person changed, without how sure the analysis was', async () => {
        const invoice = positions();
        await editor({
          ...invoice,
          changes: [
            {
              field: 'positions[0].description',
              changedAt: '2026-11-25T10:00:00Z',
              changedBy: { firstName: 'Anna', lastName: 'Neumann' },
              enteredByHand: false,
            },
          ],
        });

        expect(row('position-0')).toBe(
          'Position 1 ✎ Changed by hand Kopierpapier A4, 80 g/m², 500 Blatt 42,90 € 10 Pak. × 4,29 € · 19 %',
        );
      });

      it('offers a viewer no change, nor anyone on a checked invoice', async () => {
        const { http } = await open(SUMMARY, VIEWER);
        await loaded(http, positions());
        tab('positions').click();
        await settle();
        await openLine(0);

        expect(document.getElementById('add-position')).toBeNull();
        expect(text(document.getElementById('details-position-0')!)).not.toContain('Edit');
        // As the other groups' edit, the positions have no group-wide one.
        expect(document.getElementById('edit-positions')).toBeNull();
      });

      it('offers no change on a checked invoice', async () => {
        await editor({
          ...positions(),
          checked: { by: { firstName: 'Anna', lastName: 'Neumann' }, at: '2026-11-24T10:00:00Z' },
        });
        await openLine(0);

        expect(document.getElementById('add-position')).toBeNull();
        expect(text(document.getElementById('details-position-0')!)).not.toContain('Remove');
      });

      it('shows the group once call C read the document, though it found none, to add them', async () => {
        const invoice = amounts();
        await editor({
          ...invoice,
          computed: [
            ...(invoice.computed ?? []),
            {
              field: 'positionsSum',
              value: '0.00',
              rule: 'SUM_OF_POSITIONS',
              from: [],
              doubts: [],
              stops: [],
            },
          ],
        });

        expect(text(window().querySelector('[role=tabpanel]')!)).toContain(
          'The analysis read no positions.',
        );
        expect(document.getElementById('value-positionsSum')).toBeNull();
        expect(document.getElementById('add-position')).not.toBeNull();
      });

      // Two changes at once would each come back without the other.
      it('offers no other change while one is saved', async () => {
        const { http } = await editor();
        await openLine(0);
        button('Edit position 1: Kopierpapier A4, 80 g/m², 500 Blatt').click();
        await settle();
        typeInto('description', 'Druckerpapier');
        await saveDialog();

        expect(document.getElementById('add-position')).toBeNull();
        http.expectOne(VALUES).flush(positions());
        await settle();
        await settle();
        expect(document.getElementById('add-position')).not.toBeNull();
      });

      // Its row goes with it, yet the group still says who changed it.
      it('says who removed a position under the heading', async () => {
        await editor({
          ...positions(),
          changes: [
            {
              field: 'positions[5].description',
              changedAt: '2026-11-25T10:00:00Z',
              changedBy: { firstName: 'Anna', lastName: 'Neumann' },
              enteredByHand: false,
            },
          ],
        });

        expect(text(window().querySelector('[role=tabpanel]')!)).toContain(
          'Changed by hand by Anna Neumann · without a reason',
        );
      });
    });

    it('has no tab of positions for an invoice read before call C', async () => {
      const { http } = await open();
      await loaded(http, amounts());

      expect(tab('positions')).toBeNull();
    });
  });

  // Call B's values (design canvas version 137): read, computed with "=", and the tax case as a hint.
  it('shows the amounts, the payment and the tax', async () => {
    const { http } = await open();
    await loaded(http, amounts());

    show('amounts');
    await settle();
    expect(row('net')).toBe('Net total 1.242,90 €');
    expect(row('tax')).toBe('VAT 19 % 236,15 €');
    // The gross total large, its label beside it; its doubt in the strip at the card's bottom.
    expect(row('gross')).toBe('Gross total 1.546,97 € ◆ 98 % sure, please check');
    expect(text(card('amounts'))).toContain('Net total and VAT do not add up to the gross total');

    expect(row('discountAmount')).toBe(
      // Said once: the mark has no words of its own.
      'Cash discount amount €30.94 = computed: 2 % of 1.546,97 €',
    );
    expect(row('method')).toContain('Transfer chosen from: Transfer');

    expect(row('case')).toContain('Regular taxation, 19 %');
    expect(row('case')).toContain('because: VAT shown · sender in Germany.');
    expect(row('note')).toBe('Tax note — not on the document');
    // The card says how many of its values to check.
    expect(text(head('amounts'))).toBe('Amounts ◆ 1 1 to check');
  });

  // Design canvas "Rechnung, Beträge, Positionen": the amounts depend on each other, so their doubts
  // are said once, under them, and the card stands out.
  it('rings the amounts with doubts and says them in a strip at the bottom of the card', async () => {
    const { http } = await open();
    await loaded(http, amounts());

    const amountsCard = card('amounts');
    expect(amountsCard.className).toContain('ring-2');
    expect(amountsCard.className).toContain('ring-attention-line');
    const strip = document.getElementById('doubts-amounts')!;
    expect(amountsCard.lastElementChild).toBe(strip);
    expect(text(strip)).toBe(
      '◆ Net total and VAT do not add up to the gross total: one of them is misread or miscalculated.',
    );
    // Said there, once: not under the value too, which points at it.
    expect(text(document.getElementById('value-gross')!.parentElement!)).not.toContain(
      'do not add up',
    );
    expect(document.getElementById('value-gross')!.getAttribute('aria-describedby')).toBe(
      'doubts-amounts',
    );
    // A card without doubts has neither.
    expect(card('payment').className).not.toContain('ring-2');
    expect(card('payment').querySelector('[id^="doubts-"]')).toBeNull();
  });

  it('says no strip and no ring on the amounts without doubts', async () => {
    const { http } = await open();
    const invoice = amounts();
    await loaded(http, {
      ...invoice,
      status: 'ANALYSED',
      values: invoice.values.map((each) => ({ ...each, doubts: [], stops: [] })),
    });

    expect(card('amounts').className).not.toContain('ring-2');
    expect(document.getElementById('doubts-amounts')).toBeNull();
  });

  // ADR 0049: where it came from, only when a person entered it.
  it('says in the head that a person entered the invoice', async () => {
    const { http } = await open();
    await loaded(http, detail({ enteredByHand: true }));

    const header = window().querySelector('#invoice-window-title')!.parentElement!.parentElement!;
    expect(text(header)).toContain('To check Entered by hand · Invoice RE-2026-11-4711');
  });

  it('shows the sender, the status, the kind, number and date, and the document', async () => {
    const { http } = await open();
    await loaded(http);

    const header = window().querySelector('#invoice-window-title')!.parentElement!.parentElement!;
    expect(text(header)).toContain('Kaiser Bürobedarf GmbH');
    // What is next, not where it came from (product owner, 2026-11-25).
    expect(text(header)).toContain('To check');
    expect(text(header)).toContain('Invoice RE-2026-11-4711 of Nov 16, 2026');
    expect(text(header)).not.toContain('Entered by hand');
    expect(window().querySelector('app-pdf-pages')).not.toBeNull();
    // The pages scroll on their own here: the toolbar above them does not stick over the values.
    expect(window().querySelector('app-page-toolbar')!.className).not.toContain('sticky');
    expect(text()).toContain('RE-2026-11-4711_Kaiser_Buerobedarf.pdf');
    expect(button('Download the original')).toBeDefined();
  });

  // Design canvas "Rechnung, Beträge, Positionen": the values on two sides, each group a card with its
  // main value large under its head, the others two to a row.
  it('shows the values of the invoice as cards, each with its main value large', async () => {
    const { http } = await open();
    await loaded(http);

    expect(tab('values').getAttribute('aria-selected')).toBe('true');
    // Nothing to check: the invoice's side.
    expect(document.getElementById('side-invoice')!.getAttribute('aria-pressed')).toBe('true');
    expect(text(document.getElementById('side-invoice')!)).toBe('Invoice');
    expect(text(document.getElementById('side-amounts')!)).toBe('Amounts');
    const cards = Array.from(window().querySelectorAll('section h4')).map((each) => text(each));
    expect(cards).toEqual(['Document', 'Identity', 'Sender', 'Recipient']);
    // No group folds away any more.
    expect(window().querySelector('[role=tabpanel] [aria-expanded]')).toBeNull();
    // The head over a line across the card, then the main value large, its label for screen readers.
    const identity = card('identity');
    expect(identity.firstElementChild!.className).toContain('border-b');
    expect(identity.firstElementChild!.className).toContain('-mx-3.5');
    expect(row('invoiceNumber')).toBe('Invoice number RE-2026-11-4711');
    const number = document.getElementById('value-invoiceNumber')!;
    expect(number.querySelector('.text-lg')?.textContent?.trim()).toBe('RE-2026-11-4711');
    expect(number.querySelector('.sr-only')?.textContent?.trim()).toBe('Invoice number');
    expect(row('kind')).toBe('Kind Invoice');
    expect(document.getElementById('value-kind')!.querySelector('.text-lg')).not.toBeNull();
    expect(row('several')).toBe('One document in the file Yes');
    expect(document.getElementById('value-senderName')!.querySelector('.text-lg')).not.toBeNull();
    expect(
      document.getElementById('value-recipientName')!.querySelector('.text-lg'),
    ).not.toBeNull();

    // The others under it, two to a row; a long one, or one with words under it, across the card.
    expect(row('servicePeriod')).toBe('Service period 02.11.2026 – 13.11.2026');
    expect(document.getElementById('value-invoiceDate')!.parentElement!.className).not.toContain(
      'col-span-2',
    );
    expect(row('service')).toBe(
      'Service provided Nov 2, 2026 – Nov 13, 2026 derived: from the service period',
    );
    expect(document.getElementById('value-service')!.parentElement!.className).toContain(
      'col-span-2',
    );
    // Not printed: shown as such, without a confidence or a mark.
    expect(row('deliveryDate')).toBe('Delivery date — not on the document');
    expect(document.getElementById('value-correctedInvoiceNumber')).toBeNull();
    expect(row('senderPlace')).toBe('Postcode and city 20095 Hamburg');
    expect(document.getElementById('value-senderPlace')!.parentElement!.className).toContain(
      'col-span-2',
    );
    // The amounts are on the other side.
    expect(document.getElementById('value-gross')).toBeNull();
  });

  it('gives a long value the whole width of its card', async () => {
    const { http } = await open();
    await loaded(
      http,
      withValues({ 'sender.vatId': 'DE811111113 (laut Handelsregister Hamburg)' }),
    );

    expect(document.getElementById('value-senderVatId')!.parentElement!.className).toContain(
      'col-span-2',
    );
    expect(row('senderVatId')).toBe('VAT ID DE811111113 (laut Handelsregister Hamburg)');
  });

  it('switches to the amounts, the payment and the tax, and back', async () => {
    const { http } = await open();
    await loaded(http);

    document.getElementById('side-amounts')!.click();
    await settle();

    expect(document.getElementById('side-amounts')!.getAttribute('aria-pressed')).toBe('true');
    expect(Array.from(window().querySelectorAll('section h4')).map((each) => text(each))).toEqual([
      'Amounts',
      'Payment',
      'Tax',
    ]);
    expect(document.getElementById('value-invoiceNumber')).toBeNull();
    // The due date large with its label beside it, as a date says little alone.
    expect(row('due')).toBe('Due on — not on the document');

    document.getElementById('side-invoice')!.click();
    await settle();
    expect(document.getElementById('value-invoiceNumber')).not.toBeNull();
  });

  it('opens the values on the side with doubts, and counts them on the switch and the tab', async () => {
    const { http } = await open();
    await loaded(http, amounts());

    expect(text(tab('values'))).toBe('Values ◆ 1 1 to check');
    tab('values').click();
    await settle();

    expect(document.getElementById('side-amounts')!.getAttribute('aria-pressed')).toBe('true');
    expect(text(document.getElementById('side-amounts')!)).toBe('Amounts ◆ 1 1 to check');
    expect(text(document.getElementById('side-invoice')!)).toBe('Invoice');
    // In the ink of the tone on the side not shown; on the one shown it is white on ink.
    document.getElementById('side-invoice')!.click();
    await settle();
    expect(
      document.getElementById('side-amounts')!.querySelector('.text-attention-ink'),
    ).not.toBeNull();
  });

  it('opens the values on the invoice side while both sides have doubts', async () => {
    const { http } = await open();
    const invoice = amounts();
    await loaded(http, {
      ...invoice,
      values: invoice.values.map((each) =>
        each.field === 'identity.invoiceDate'
          ? { ...each, doubts: ['NOT_A_DATE'], stops: ['NOT_A_DATE'] }
          : each,
      ),
    });

    tab('values').click();
    await settle();

    expect(document.getElementById('side-invoice')!.getAttribute('aria-pressed')).toBe('true');
    expect(text(document.getElementById('side-invoice')!)).toBe('Invoice ◆ 1 1 to check');
    expect(text(tab('values'))).toBe('Values ◆ 2 2 to check');
  });

  it('goes to a value to check on the other side, switching to it', async () => {
    const { http } = await open();
    const invoice = amounts();
    await loaded(http, {
      ...invoice,
      values: invoice.values.map((each) =>
        each.field === 'identity.invoiceDate'
          ? { ...each, doubts: ['NOT_A_DATE'], stops: ['NOT_A_DATE'] }
          : each,
      ),
    });
    tab('values').click();
    await settle();
    expect(document.getElementById('side-invoice')!.getAttribute('aria-pressed')).toBe('true');

    tab('check').click();
    await settle();
    Array.from(window().querySelectorAll<HTMLButtonElement>('[role=tabpanel] li button'))
      .find((each) => text(each).includes('Gross total'))!
      .click();
    await settle();

    expect(document.getElementById('side-amounts')!.getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement?.id).toBe('value-gross');
  });

  // Design "Hinweise und Aufhalter", option A: what must be cleared, then what is for information.
  it('says what holds the invoice apart from what is for information, and goes to each', async () => {
    const { http } = await open({ ...SUMMARY, status: 'ACTION_NEEDED' });
    const invoice = detail({ status: 'ACTION_NEEDED' });
    invoice.values = invoice.values.map((each) =>
      each.field === 'identity.invoiceDate'
        ? {
            ...each,
            confidence: 62,
            doubts: ['LOW_CONFIDENCE', 'AFTER_THE_DOCUMENT_ARRIVED'],
            stops: [],
          }
        : each.field === 'sender.vatId'
          ? { ...each, doubts: ['VAT_ID_CHECK_DIGIT'], stops: [], place: undefined }
          : each.field === 'sender.name'
            ? { ...each, doubts: ['PAGE_WITHOUT_TEXT'], stops: ['PAGE_WITHOUT_TEXT'] }
            : each,
    );
    await loaded(http, invoice);

    expect(text()).toContain('Action needed');
    // The window opens on what to check; the tab counts both apart.
    expect(tab('check').getAttribute('aria-selected')).toBe('true');
    expect(text(tab('check'))).toBe('Check ◆ 1 1 to check · 2 2 notes');
    expect(text(document.getElementById('section-stops')!)).toBe('Must be cleared · 1');
    expect(text(document.getElementById('section-notes')!)).toBe('For information · 2');
    const items = Array.from(
      window().querySelectorAll<HTMLButtonElement>('[role=tabpanel] li button'),
    );
    expect(items.map((each) => text(each))).toEqual([
      '◆ Sender Name The page is a picture, such as a scan: rechnum cannot find the place on it yet.',
      'i Identity · Invoice date Read with only 62 % confidence. The invoice date is after the day the document arrived (Nov 18, 2026).',
      'i Sender · VAT ID The check digit of this VAT ID does not fit: please compare it with the document.',
    ]);
    // Information in a plain card, not in the attention tone.
    expect(items[1].className).toContain('bg-surface');
    expect(items[1].className).not.toContain('attention');
    expect(text()).not.toContain('Nothing holds the invoice back.');

    // One goes to the value on its tab and side.
    items[2].click();
    await settle();
    expect(tab('values').getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement?.id).toBe('value-senderVatId');
    expect(text(tab('values'))).toBe('Values ◆ 1 1 to check · 2 2 notes');
    // The card counts and rings only what holds the invoice.
    expect(text(head('sender'))).toContain('1 to check');
    expect(card('sender').className).toContain('ring-2');
    expect(text(head('identity'))).not.toContain('to check');
    expect(card('identity').className).not.toContain('ring-2');
    // Information under the value in grey, how sure as a grey pill, without the mark.
    expect(row('invoiceDate')).toBe(
      'Invoice date 16.11.2026 62 % sure, for information ⓘ The invoice date is after the day the document arrived (Nov 18, 2026).',
    );
    const date = document.getElementById('value-invoiceDate')!;
    expect(date.className).not.toContain('bg-attention-surface');
    expect(date.parentElement!.className).not.toContain('bg-attention-surface');
    expect(row('senderName')).toContain('◆');
    expect(document.getElementById('value-senderName')!.parentElement!.className).toContain(
      'bg-attention-surface',
    );
  });

  // Only information: nothing holds the invoice, said on top, the information under it (ADR 0062).
  it('says nothing holds an invoice that has only information, and counts it in grey', async () => {
    const { http } = await open(SUMMARY, ACCOUNTANT);
    const invoice = detail({ averageConfidence: 82 });
    invoice.values = invoice.values.map((each) =>
      each.field === 'sender.vatId' ? { ...each, doubts: ['VAT_ID_CHECK_DIGIT'], stops: [] } : each,
    );
    await loaded(http, invoice);

    expect(text()).toContain('To check');
    expect(text()).not.toContain('Action needed');
    expect(tab('check').getAttribute('aria-selected')).toBe('true');
    expect(text(tab('check'))).toBe('Check · 2 2 notes');
    expect(document.getElementById('section-stops')).toBeNull();
    const panel = text(window().querySelector('[role=tabpanel]')!);
    expect(panel).toBe(
      '✓ Nothing holds the invoice back. For information · 2 i Read with only 82 % confidence on average. i Sender · VAT ID The check digit of this VAT ID does not fit: please compare it with the document.',
    );
    // The bar: information holds nothing, and no word of accounts to follow.
    // Notes hold nothing: the word above the check says so (#532).
    expect(text(document.querySelector('[data-check-line]')!)).toBe('✓ Ready');
    expect(text()).not.toContain('Accounts follow');
    expect(text(tab('values'))).toBe('Values · 1 1 note');
  });

  // § 14 UStG (ADR 0062): a value the law requires is missing: a row where it belongs, in its card.
  it('shows a value the law requires that the document does not show, and why it holds', async () => {
    const { http } = await open({ ...SUMMARY, status: 'ACTION_NEEDED' });
    await loaded(http, {
      ...without('recipient.name'),
      status: 'ACTION_NEEDED',
      missing: ['recipient.name'],
      openDoubts: [{ field: 'recipient.name', doubt: 'REQUIRED_MISSING' }],
    });

    expect(text(tab('check'))).toBe('Check ◆ 1 1 to check');
    const [item] = Array.from(
      window().querySelectorAll<HTMLButtonElement>('[role=tabpanel] li button'),
    );
    expect(text(item)).toBe(
      '◆ Recipient Name Missing on the document An invoice must state this (§ 14 UStG). Please ask the sender for a corrected invoice, or add the value.',
    );
    item.click();
    await settle();
    expect(row('recipientName')).toBe(
      'Name missing on the document ◆ Please check ◆ Required by § 14 UStG',
    );
    expect(card('recipient').className).toContain('ring-2');
    expect(text(head('recipient'))).toContain('1 to check');
  });

  // A value the law requires that a rule computes from others is still missing on the document.
  it('shows a computed value the law requires as missing, its computed value as a hint', async () => {
    const { http } = await open();
    const invoice = amounts();
    await loaded(http, {
      ...invoice,
      status: 'ACTION_NEEDED',
      values: [
        ...invoice.values.filter(
          (each) => !each.field.startsWith('amounts.rates') && each.field !== 'amounts.tax',
        ),
      ].map((each) => (each.field === 'amounts.gross' ? { ...each, doubts: [], stops: [] } : each)),
      computed: [
        ...(invoice.computed ?? []),
        {
          field: 'amounts.tax',
          value: '304.07',
          rule: 'GROSS_LESS_NET',
          from: ['amounts.gross', 'amounts.net'],
          doubts: [],
          stops: [],
        },
      ],
      missing: ['amounts.tax'],
      openDoubts: [{ field: 'amounts.tax', doubt: 'REQUIRED_MISSING' }],
    });

    expect(text(tab('check'))).toBe('Check ◆ 1 1 to check');
    const items = Array.from(
      window().querySelectorAll<HTMLButtonElement>('[role=tabpanel] li button'),
    );
    expect(items.map((each) => text(each))).toEqual([
      '◆ Amounts VAT Missing on the document An invoice must state this (§ 14 UStG). Please ask the sender for a corrected invoice, or add the value.',
    ]);
    show('amounts');
    expect(row('tax')).toBe(
      'VAT missing on the document ◆ Please check €304.07, computed: gross total less net total',
    );
    expect(text(document.getElementById('doubts-amounts')!)).toContain('Required by § 14 UStG');
  });

  // A rate's amounts printed, but not its rate: where the rate belongs, among the amounts.
  it('shows a rate the law requires as missing beside its amounts', async () => {
    const { http } = await open();
    const invoice = amounts();
    await loaded(http, {
      ...invoice,
      values: invoice.values.filter((each) => each.field !== 'amounts.rates[0].rate'),
      missing: ['amounts.rates[0].rate'],
      openDoubts: [{ field: 'amounts.rates[0].rate', doubt: 'REQUIRED_MISSING' }],
    });

    const items = Array.from(
      window().querySelectorAll<HTMLButtonElement>('[role=tabpanel] li button'),
    ).map((each) => text(each));
    expect(items).toContain(
      '◆ Amounts VAT rate Missing on the document An invoice must state this (§ 14 UStG). Please ask the sender for a corrected invoice, or add the value.',
    );
    show('amounts');
    expect(row('rate')).toBe('VAT rate missing on the document ◆ Please check');
  });

  // The backend's answer decides whether anything stops the invoice, not only the rows mapped.
  it('never says nothing holds an invoice the backend says something stops', async () => {
    const { http } = await open(SUMMARY, ACCOUNTANT);
    const invoice = detail({
      status: 'ACTION_NEEDED',
      openDoubts: [{ field: 'identity.orderNumber', doubt: 'NOT_A_NUMBER' }],
    });
    invoice.values = invoice.values.map((each) =>
      each.field === 'sender.vatId' ? { ...each, doubts: ['VAT_ID_CHECK_DIGIT'], stops: [] } : each,
    );
    await loaded(http, invoice);

    expect(tab('check').getAttribute('aria-selected')).toBe('true');
    const panel = text(window().querySelector('[role=tabpanel]')!);
    expect(panel).toContain(
      '◆ Something holds the invoice back that this window cannot show yet: Identity · Order number.',
    );
    expect(panel).not.toContain('Nothing holds the invoice back.');
    expect(panel).not.toContain('Nothing open');
    expect(text()).not.toContain('Notes do not hold the invoice back.');
  });

  it('says something holds an invoice whose status needs action, also without open doubts', async () => {
    const { http } = await open();
    await loaded(http, detail({ status: 'ACTION_NEEDED' }));

    expect(text(window().querySelector('[role=tabpanel]')!)).toBe(
      '◆ Something holds the invoice back that this window cannot show yet.',
    );
  });

  // Of the postcode and the city, which is missing: the row shows the other.
  it('says which part of the postcode and city is missing', async () => {
    const { http } = await open();
    await loaded(http, {
      ...without('sender.postcode'),
      status: 'ACTION_NEEDED',
      missing: ['sender.postcode'],
      openDoubts: [{ field: 'sender.postcode', doubt: 'REQUIRED_MISSING' }],
    });

    const [item] = Array.from(
      window().querySelectorAll<HTMLButtonElement>('[role=tabpanel] li button'),
    );
    expect(text(item)).toBe(
      '◆ Sender Postcode and city Postcode missing on the document An invoice must state this (§ 14 UStG). Please ask the sender for a corrected invoice, or add the value.',
    );
    show('sender');
    expect(row('senderPlace')).toBe(
      'Postcode and city Hamburg ◆ 98 % sure, please check ◆ Postcode missing on the document · Required by § 14 UStG',
    );
  });

  // § 14 Abs. 4 Nr. 2 UStG: the VAT ID or the tax number, either is enough.
  it('shows neither VAT ID nor tax number as one finding, both rows marked', async () => {
    const { http } = await open();
    await loaded(http, {
      ...without('sender.vatId'),
      status: 'ACTION_NEEDED',
      missing: ['sender.vatId', 'sender.taxNumber'],
      openDoubts: [
        { field: 'sender.vatId', doubt: 'REQUIRED_MISSING' },
        { field: 'sender.taxNumber', doubt: 'REQUIRED_MISSING' },
      ],
    });

    expect(text(tab('check'))).toBe('Check ◆ 1 1 to check');
    const items = Array.from(
      window().querySelectorAll<HTMLButtonElement>('[role=tabpanel] li button'),
    ).map((each) => text(each));
    expect(items).toEqual([
      "◆ Sender VAT ID or tax number Missing on the document An invoice must state its sender's VAT ID or tax number (§ 14 UStG); either is enough. Please ask the sender for a corrected invoice, or add one of them.",
    ]);
    show('sender');
    for (const key of ['senderVatId', 'senderTaxNumber']) {
      expect(row(key)).toContain(
        'missing on the document ◆ Please check ◆ Required by § 14 UStG: the VAT ID or the tax number, either is enough',
      );
    }
    expect(text(head('sender'))).toContain('1 to check');
  });

  it('explains the marks in a small window, with the organization’s thresholds', async () => {
    const { http } = await open();
    await loaded(http);

    button('What the marks mean').click();
    await settle();

    const dialog = document.querySelector('ui-inform-dialog')!;
    expect(text(dialog)).toContain('What the marks mean');
    expect(text(dialog)).toContain('A double-click, or L on the value, goes there.');
    expect(text(dialog)).not.toContain('found on the document');
    expect(text(dialog)).toContain('at least 70 % for each value, 85 % on average');
  });

  it('shows a skeleton while the invoice loads', async () => {
    const { http } = await open();

    // Read out from its content: a live region does not read its name.
    expect(window().querySelector('[role="status"]')?.textContent?.trim()).toBe(
      'Loading the invoice',
    );
    expect(window().querySelector('[aria-label="What the marks mean"]')).toBeNull();
    http.expectOne(INVOICE).flush(detail());
  });

  it('says when the invoice cannot be loaded, and loads it again on request', async () => {
    const { http } = await open();
    http.expectOne(INVOICE).flush(null, { status: 500, statusText: 'Server Error' });
    // An error's body is read before it is told.
    await settle();
    await settle();

    expect(text()).toContain('The invoice could not be loaded. Please try again in a few minutes.');
    button('Try again').click();
    await settle();
    http.expectOne(INVOICE).flush(null, { status: 500, statusText: 'Server Error' });
    await settle();
    await settle();
    await settle();
    // Focus never falls back to the page: back on the button after a second failure.
    expect(document.activeElement?.id).toBe('invoice-retry');

    button('Try again').click();
    await settle();
    await loaded(http);
    expect(text()).toContain('Values');
  });

  // Deleted, or its document put in the trash, meanwhile: trying again cannot help.
  it('says when the invoice is gone, without offering to try again', async () => {
    const { http } = await open();
    http.expectOne(INVOICE).flush(null, { status: 404, statusText: 'Not Found' });
    await settle();
    await settle();

    expect(text()).toContain('This invoice no longer exists, or its document is in the trash.');
    expect(button('Try again')).toBeUndefined();
  });

  it('says when the document cannot be shown, and keeps the values', async () => {
    const { http } = await open();
    http.expectOne(INVOICE).flush(detail());
    await settle();
    http.expectOne(FILE).flush(null, { status: 500, statusText: 'Server Error' });
    await settle();
    await settle();

    expect(text()).toContain(
      'The document cannot be shown here. Download the original to open it.',
    );
    expect(text()).toContain('Values');
    expect(window().querySelector('app-page-toolbar')).toBeNull();
  });

  it('wraps a long sender, number and file name instead of cutting them off', async () => {
    const sender =
      'Generalunternehmer Bau- und Projektentwicklungsgesellschaft Musterstadt-Süd mbH & Co. KG';
    const number = 'AR-2026/000781/Abschlag-07-von-12/Baustelle-Musterstraße-123';
    const { http } = await open({ ...SUMMARY, sender, number, kind: 'ABSCHLAGSRECHNUNG' });
    const fileName =
      'Eingangsrechnung_Generalunternehmer_Baustelle_Musterstraße_123_Abschlagszahlung_Nr_7_von_12.pdf';
    await loaded(
      http,
      withValues(
        {
          'sender.name': sender,
          'identity.invoiceNumber': number,
          'document.kind': 'ABSCHLAGSRECHNUNG',
        },
        { fileName },
      ),
    );

    const title = window().querySelector('#invoice-window-title')!;
    expect(title.textContent).toContain(sender);
    expect(title.getAttribute('title')).toBe(sender);
    expect(title.classList).toContain('wrap-anywhere');
    expect(text()).toContain(`Partial invoice ${number} of Nov 16, 2026`);
    expect(text()).toContain(fileName);
  });

  it('names what the document does not say in the header', async () => {
    const { http } = await open({ ...SUMMARY, sender: null, number: null, invoiceDate: null });
    await loaded(http, without('sender.name', 'identity.invoiceNumber', 'identity.invoiceDate'));

    expect(window().querySelector('#invoice-window-title')!.textContent?.trim()).toBe(
      'Sender not found',
    );
    expect(text()).toContain('Invoice without a number');
  });

  it('downloads the file it shows without fetching it again', async () => {
    const { http } = await open();
    await loaded(http);
    // Without a failure to say, its line takes no room under the head, yet stays a live region
    // that is followed: one hidden while empty would say nothing once it is filled.
    const line = window().querySelector('p[aria-live="polite"].text-danger-ink')!;
    expect(line.className).not.toMatch(/(^|\s)(hidden|py-2|px-5|border-b)(\s|$)/);
    expect(text(line)).toBe('');
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:file');
    try {
      await fromMenu('Download the original');

      http.expectNone(FILE);
      expect(click).toHaveBeenCalledOnce();
      expect((click.mock.contexts[0] as HTMLAnchorElement).download).toBe(
        'RE-2026-11-4711_Kaiser_Buerobedarf.pdf',
      );
    } finally {
      // Mocked on the prototype: left in place, they would act in every later test.
      click.mockRestore();
      create.mockRestore();
    }
  });

  it('fetches the file again to download it when it could not be shown, and says when that fails', async () => {
    const { http } = await open();
    http.expectOne(INVOICE).flush(detail());
    await settle();
    http.expectOne(FILE).flush(null, { status: 500, statusText: 'Server Error' });
    await settle();
    await settle();
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:file');
    try {
      await fromMenu('Download the original');
      http.expectOne(FILE).flush(new Blob(['%PDF-1.7']));
      await settle();
      expect(click).toHaveBeenCalledOnce();

      await fromMenu('Download the original');
      http.expectOne(FILE).flush(null, { status: 503, statusText: 'Service Unavailable' });
      await settle();
      await settle();
      const line = window().querySelector('p[aria-live="polite"].text-danger-ink')!;
      expect(text(line)).toBe(
        'Something went wrong on our side. Please try again in a few minutes.',
      );
      // With a failure to say, it has the room of a line under the head.
      expect(line.className).toContain('border-b');
      expect(line.className).toContain('py-2');
    } finally {
      click.mockRestore();
      create.mockRestore();
    }
  });

  it('names the number alone, or the date alone, when the document says only that', async () => {
    const { http } = await open({ ...SUMMARY, invoiceDate: null });
    await loaded(http, without('identity.invoiceDate'));
    expect(text()).toContain('Invoice · RE-2026-11-4711');
  });

  it('names the date alone when the document has no number', async () => {
    const { http } = await open({ ...SUMMARY, number: null });
    await loaded(http, without('identity.invoiceNumber'));
    expect(text()).toContain('Invoice of Nov 16, 2026');
  });

  it('goes to the one value to check', async () => {
    const { http } = await open({ ...SUMMARY, status: 'ACTION_NEEDED' });
    const invoice = detail({ status: 'ACTION_NEEDED' });
    invoice.values = invoice.values.map((each) =>
      each.field === 'recipient.name'
        ? { ...each, doubts: ['NOT_ON_THE_DOCUMENT'], place: undefined }
        : each,
    );
    await loaded(http, invoice);

    window().querySelector<HTMLButtonElement>('[role=tabpanel] li button')!.click();
    await settle();
    expect(document.activeElement?.id).toBe('value-recipientName');
  });

  // The bar under the pages went: the file and what is done with it as a whole are in the head's menu.
  describe('the menu of the invoice', () => {
    const DISCARD = '/api/organizations/current/documents/doc-1/discard';

    function items(): string[] {
      return Array.from(document.querySelectorAll('ui-menu [uimenuitem]')).map((each) =>
        text(each),
      );
    }

    function confirmDialog(): HTMLElement | null {
      return document.querySelector('ui-confirm-dialog');
    }

    /** A conflict as the backend sends it, with the detail that tells it apart (DocumentDecisions). */
    function conflict(detail: string) {
      return { type: 'about:blank', title: 'Conflict', status: 409, detail };
    }

    function answer(label: string) {
      Array.from(confirmDialog()!.querySelectorAll('button'))
        .find((each) => text(each) === label)!
        .click();
    }

    it('names the file and offers the download, and the trash to members who may edit', async () => {
      const { http } = await open(SUMMARY, ACCOUNTANT);
      await loaded(http);

      const trigger = document.getElementById('invoice-menu')!;
      expect(trigger.getAttribute('aria-label')).toBe('More on the invoice');
      // Before the explanation of the marks and the close button.
      expect(trigger.nextElementSibling?.tagName).toBe('UI-MENU');
      expect(text(document.getElementById('invoice-menu-file')!)).toBe(
        'RE-2026-11-4711_Kaiser_Buerobedarf.pdf',
      );
      expect(document.getElementById('invoice-menu-file')!.className).toContain('wrap-anywhere');
      expect(document.querySelector('ui-menu')!.getAttribute('aria-label')).toBe(
        'RE-2026-11-4711_Kaiser_Buerobedarf.pdf',
      );
      expect(items()).toEqual([
        'Download the original',
        'Assign the accounts again',
        'Put in the trash with its document',
      ]);
      expect(document.querySelector('ui-menu hr')).not.toBeNull();
      // No bar under the pages any more.
      expect(text(window().querySelector('section[aria-label=Document]')!)).not.toContain(
        'RE-2026-11-4711_Kaiser_Buerobedarf.pdf',
      );
    });

    it('offers no trash to a member who may only see', async () => {
      const { http } = await open(SUMMARY, VIEWER);
      await loaded(http);

      expect(items()).toEqual(['Download the original']);
      expect(document.querySelector('ui-menu hr')).toBeNull();
    });

    // ADR 0046: a checked invoice's document stays until the check is taken back.
    it('offers no trash for a checked invoice', async () => {
      const { http } = await open(SUMMARY, ACCOUNTANT);
      await loaded(
        http,
        detail({
          checked: { by: { firstName: 'Anna', lastName: 'Neumann' }, at: '2026-11-24T10:00:00Z' },
        }),
      );

      expect(items()).toEqual(['Download the original']);
    });

    it('offers no trash in full screen', async () => {
      const { http } = await open(SUMMARY, ACCOUNTANT);
      await loaded(http);

      button('Full screen').click();
      await settle();

      expect(items()).toEqual(['Download the original', 'Assign the accounts again']);
    });

    // After a setting the accounts depend on changed, nothing assigns them again by itself (#538,
    // design canvas "Konten neu zuordnen"): a person asks in the menu, and the window reads the
    // invoice again to show the run.
    it('assigns the accounts again from the menu, and says what stays', async () => {
      const ASSIGN = '/api/organizations/current/documents/doc-1/analysis/assign-accounts';
      const { http } = await open(SUMMARY, ACCOUNTANT);
      await loaded(http);

      await fromMenu('Assign the accounts again');
      http.expectOne({ url: ASSIGN, method: 'POST' }).flush(null);
      await settle();
      http.expectOne(INVOICE).flush(detail({ accountAssignment: 'RUNNING' }));
      await settle();
      await settle();
      expect(text(window().querySelector('ui-toast')!)).toBe(
        'The accounts are being assigned again. Accounts you chose yourself stay.',
      );

      // Checked meanwhile, or given a doubt: said, and shown as it now is.
      await fromMenu('Assign the accounts again');
      http
        .expectOne({ url: ASSIGN, method: 'POST' })
        .flush(conflict('The invoice is checked, or its reading has a doubt'), {
          status: 409,
          statusText: 'Conflict',
        });
      await settle();
      http.expectOne(INVOICE).flush(detail());
      await settle();
      await settle();
      expect(text(window().querySelector('ui-toast')!)).toBe(
        'The invoice was checked meanwhile, or its reading has a doubt: its accounts stay.',
      );
    });

    // Put in the trash by someone else meanwhile: nothing is left to assign, and the window says so.
    it('says when the invoice went to the trash before its accounts could be assigned again', async () => {
      const { http } = await open(SUMMARY, ACCOUNTANT);
      await loaded(http);

      await fromMenu('Assign the accounts again');
      http
        .expectOne({
          url: '/api/organizations/current/documents/doc-1/analysis/assign-accounts',
          method: 'POST',
        })
        .flush(conflict('The document is in the trash'), { status: 409, statusText: 'Conflict' });
      await settle();
      await settle();

      expect(text(window())).toContain(
        'Someone else put the document in the trash meanwhile, with its invoice.',
      );
      expect(document.activeElement?.id).toBe('invoice-window-close');
      http.expectNone(INVOICE);
    });

    // Only for an invoice not checked whose reading has no stopping doubt, and for whoever may edit.
    it('offers to assign the accounts again only where it can', async () => {
      // A viewer and a checked invoice see only the download (above).
      const waiting = await open(SUMMARY, ACCOUNTANT);
      await loaded(waiting.http, detail({ status: 'ACTION_NEEDED' }));
      expect(items()).not.toContain('Assign the accounts again');
    });

    it('sends nothing when the trash is not confirmed', async () => {
      const { http } = await open(SUMMARY, ACCOUNTANT);
      await loaded(http);

      await fromMenu('Put in the trash with its document');
      expect(text(confirmDialog()!)).toContain('Put the invoice and its document in the trash?');
      expect(text(confirmDialog()!)).toContain(
        'The document “RE-2026-11-4711_Kaiser_Buerobedarf.pdf” and the invoice read from it go to the trash. You can restore them there.',
      );
      // In the tone of what cannot be taken lightly.
      expect(confirmDialog()!.querySelector('.bg-danger-surface')).not.toBeNull();
      answer('Cancel');
      await settle();

      http.expectNone(DISCARD);
      expect(window()).not.toBeNull();
    });

    it('puts the invoice in the trash with its document, closes, and says something changed', async () => {
      const { http, ref } = await open(SUMMARY, ACCOUNTANT);
      await loaded(http);
      const closed = new Promise((resolve) => ref.closed.subscribe(resolve));
      const instance = ref.componentInstance!;

      await fromMenu('Put in the trash with its document');
      answer('Put in the trash');
      await settle();
      http
        .expectOne({ url: DISCARD, method: 'POST' })
        .flush({ id: 'doc-1', fileName: 'RE-2026-11-4711_Kaiser_Buerobedarf.pdf' });
      await settle();

      // Closed with the document as the trash has it, for the window under it to close too.
      await expect(closed).resolves.toEqual({
        discarded: { id: 'doc-1', fileName: 'RE-2026-11-4711_Kaiser_Buerobedarf.pdf' },
      });
      // The list that opened it reads again.
      expect(instance.changed()).toBe(true);
    });

    it('says when someone else put the document in the trash meanwhile, with nothing left to do', async () => {
      const { http, ref } = await open(SUMMARY, ACCOUNTANT);
      await loaded(http);
      let closed = false;
      ref.closed.subscribe(() => (closed = true));

      await fromMenu('Put in the trash with its document');
      answer('Put in the trash');
      await settle();
      http
        .expectOne(DISCARD)
        .flush(conflict('Already in the trash'), { status: 409, statusText: 'Conflict' });
      await settle();
      await settle();

      expect(closed).toBe(false);
      expect(text(window().querySelector('ui-alert')!)).toBe(
        'Someone else put the document in the trash meanwhile, with its invoice.',
      );
      // Nothing to decide on or try again: no values, no menu, no button to try again.
      expect(window().querySelector('#invoice-values')).toBeNull();
      expect(document.getElementById('invoice-menu')).toBeNull();
      expect(document.getElementById('invoice-retry')).toBeNull();
      expect(document.activeElement?.id).toBe('invoice-window-close');
      // The list that opened it reads again.
      expect(ref.componentInstance!.changed()).toBe(true);
      http.expectNone(INVOICE);
    });

    it('says when the invoice is gone meanwhile', async () => {
      const { http, ref } = await open(SUMMARY, ACCOUNTANT);
      await loaded(http);

      await fromMenu('Put in the trash with its document');
      answer('Put in the trash');
      await settle();
      http.expectOne(DISCARD).flush(null, { status: 404, statusText: 'Not Found' });
      await settle();
      await settle();

      expect(text(window().querySelector('ui-alert')!)).toBe(
        'This invoice no longer exists, or its document is in the trash.',
      );
      expect(document.activeElement?.id).toBe('invoice-window-close');
      expect(ref.componentInstance!.changed()).toBe(true);
    });

    it('says when someone else changed the document meanwhile, and shows the invoice as it is', async () => {
      const { http, ref } = await open(SUMMARY, ACCOUNTANT);
      await loaded(http);
      let closed = false;
      ref.closed.subscribe(() => (closed = true));

      await fromMenu('Put in the trash with its document');
      answer('Put in the trash');
      await settle();
      http.expectOne(DISCARD).flush(conflict('Changed by someone else meanwhile'), {
        status: 409,
        statusText: 'Conflict',
      });
      await settle();
      await settle();
      http.expectOne(INVOICE).flush(detail());
      await settle();
      await settle();

      expect(closed).toBe(false);
      expect(text(window().querySelector('ui-toast')!)).toBe(
        'Someone else changed the document meanwhile. The invoice shows it as it is now.',
      );
      // Still there to try again.
      expect(items()).toEqual([
        'Download the original',
        'Assign the accounts again',
        'Put in the trash with its document',
      ]);
      expect(document.activeElement?.id).toBe('invoice-menu');
    });

    it('says when the invoice was checked meanwhile, and stays open', async () => {
      const { http, ref } = await open(SUMMARY, ACCOUNTANT);
      await loaded(http);
      let closed = false;
      ref.closed.subscribe(() => (closed = true));

      await fromMenu('Put in the trash with its document');
      answer('Put in the trash');
      await settle();
      http
        .expectOne(DISCARD)
        .flush(conflict('Its invoice is checked'), { status: 409, statusText: 'Conflict' });
      await settle();
      await settle();
      http.expectOne(INVOICE).flush(
        detail({
          checked: { by: { firstName: 'Anna', lastName: 'Neumann' }, at: '2026-11-29T10:00:00Z' },
        }),
      );
      await settle();
      await settle();

      expect(closed).toBe(false);
      expect(text(window().querySelector('ui-toast')!)).toBe(
        'Someone else marked the invoice as checked meanwhile, so it stays with its document.',
      );
      expect(items()).toEqual(['Download the original']);
      expect(document.activeElement?.id).toBe('invoice-menu');
    });

    it('says when the trash fails otherwise, and stays open', async () => {
      const { http, ref } = await open(SUMMARY, ACCOUNTANT);
      await loaded(http);
      let closed = false;
      ref.closed.subscribe(() => (closed = true));

      await fromMenu('Put in the trash with its document');
      answer('Put in the trash');
      await settle();
      http.expectOne(DISCARD).flush(null, { status: 500, statusText: 'Server Error' });
      await settle();
      await settle();

      expect(closed).toBe(false);
      expect(text(window().querySelector('ui-toast')!)).toBe(
        'Something went wrong on our side. Please try again in a few minutes.',
      );
      expect(ref.componentInstance!.changed()).toBe(false);
      http.expectNone(INVOICE);
    });
  });

  it('closes with its close button', async () => {
    const { http, ref } = await open();
    await loaded(http);
    const closed = new Promise((resolve) => ref.closed.subscribe(resolve));

    button('Close').click();

    await expect(closed).resolves.toBeUndefined();
  });

  // A download waits for the file the window is loading, and asks for it only once however often it is pressed.
  it('downloads the file it is loading once it is there, and only once', async () => {
    const { http } = await open();
    http.expectOne(INVOICE).flush(detail());
    await settle();
    await settle();
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:file');
    try {
      await fromMenu('Download the original');
      // Pressed again while it waits: no second request.
      await fromMenu('Download the original');
      http.expectOne(FILE).flush(new Blob(['%PDF-1.7']));
      await settle();
      await settle();

      expect(click).toHaveBeenCalledOnce();
    } finally {
      click.mockRestore();
      create.mockRestore();
    }
  });

  // The invoice may have been analysed again since the list was read: the head follows the invoice.
  it('takes the head from the invoice once it is loaded', async () => {
    const { http } = await open();
    const invoice = detail({ status: 'ACTION_NEEDED' });
    invoice.values = invoice.values.map((each) =>
      each.field === 'sender.name' ? { ...each, printed: 'Kaiser Büro GmbH' } : each,
    );
    await loaded(http, invoice);

    expect(window().querySelector('#invoice-window-title')!.textContent?.trim()).toBe(
      'Kaiser Büro GmbH',
    );
    expect(text(window().querySelector('ui-status')!)).toBe('Action needed');
  });

  it('closes the explanation of the marks with the window', async () => {
    const { http, ref } = await open();
    await loaded(http);
    button('What the marks mean').click();
    await settle();
    expect(document.querySelector('ui-inform-dialog')).not.toBeNull();

    ref.close();
    await settle();

    expect(document.querySelector('ui-inform-dialog')).toBeNull();
  });

  // Access lost meanwhile: trying again cannot help, and the permissions are loaded again.
  it('says when invoices may no longer be seen, and loads the permissions again', async () => {
    const { http } = await open();
    http.expectOne(INVOICE).flush(null, { status: 403, statusText: 'Forbidden' });
    await settle();
    http.expectOne('/api/organizations').flush([organization('org-1', 'Muster GmbH')]);
    await settle();
    http
      .match('/api/auth/organization')
      .forEach((request) =>
        request.flush({ accessToken: accessToken('user-1', 'org-1'), expiresIn: 900 }),
      );
    await settle();
    await settle();

    expect(text()).toContain('You may no longer see invoices in this organization.');
    expect(button('Try again')).toBeUndefined();
  });

  // The average below its threshold is information too, beside what stops (ADR 0062).
  it('says a low average for information beside what holds the invoice', async () => {
    const { http } = await open();
    const invoice = detail({ status: 'ACTION_NEEDED', averageConfidence: 70 });
    invoice.values = invoice.values.map((each) =>
      each.field === 'identity.invoiceDate'
        ? { ...each, doubts: ['NOT_A_DATE'], stops: ['NOT_A_DATE'] }
        : each,
    );
    await loaded(http, invoice);

    expect(text(tab('check'))).toBe('Check ◆ 1 1 to check · 1 1 note');
    expect(text()).toContain('Read with only 70 % confidence on average.');
    expect(text()).not.toContain('Nothing holds the invoice back.');
  });

  // Each position's account and booking key, why, and choosing another (#463, design canvas
  // version 191, "Rechnung · Positionen und Konten").
  describe('the accounts of the positions (#463)', () => {
    const CHART = '/api/organizations/current/settings/chart';
    const SKR03 = '/api/organizations/current/charts/standards/SKR03/accounts';
    const VALUES = `${INVOICE}/values`;
    const ACCOUNT = `${INVOICE}/positions/1/account`;

    function chartAccount(number: string, name: string, automatic = false): ChartAccount {
      return {
        number,
        name,
        automatic,
        category: 'EXPENSE',
        changed: false,
        description: '',
        fitsFor: [],
        notFor: [],
        own: false,
        unused: false,
      };
    }

    const ACCOUNTS: ChartAccount[] = [
      chartAccount('0420', 'Büroeinrichtung'),
      chartAccount('0490', 'Sonstige Betriebs- und Geschäftsausstattung'),
      chartAccount('3400', 'Wareneingang 19 % Vorsteuer', true),
      chartAccount('4930', 'Bürobedarf'),
      chartAccount('4980', 'Sonstiger Betriebsbedarf'),
    ];

    function accounted(details: Partial<InvoiceDetail> = {}): InvoiceDetail {
      return {
        ...positions(),
        accountAssignment: 'DONE',
        accounts: [
          {
            place: 0,
            account: '4930',
            bookingKey: '401',
            confidence: 96,
            reason: 'Verbrauchsmaterial fürs Büro.',
            description: 'Papier für Drucker und Kopierer.',
            candidates: [
              { account: '4930', similarity: 71, earlier: false },
              { account: '4980', similarity: 55, earlier: false },
            ],
            doubts: [],
            stops: [],
            chosenByPerson: false,
          },
          {
            place: 1,
            account: '0420',
            bookingKey: '401',
            confidence: 68,
            // The model's words are text, never markup.
            reason: 'Ein Arbeitsgerät <b>über 800 €</b> ist Anlagevermögen.',
            description: 'Ein Notebook für die Büroarbeit.',
            candidates: [
              { account: '0420', similarity: 62, earlier: false },
              { account: '0490', similarity: 58, earlier: false },
            ],
            // A code stored before it was renamed stops, as the backend says (ADR 0063).
            doubts: ['A_CODE_SINCE_RENAMED'],
            stops: ['A_CODE_SINCE_RENAMED'],
            chosenByPerson: false,
          },
        ],
        ...details,
      };
    }

    async function shown(invoice: InvoiceDetail = accounted(), permissions = ACCOUNTANT) {
      const opened = await open(SUMMARY, permissions);
      await loaded(opened.http, invoice);
      opened.http.expectOne(CHART).flush({ chart: 'SKR03' });
      await settle();
      opened.http.expectOne(SKR03).flush(ACCOUNTS);
      await settle();
      tab('positions').click();
      await settle();
      return opened;
    }

    async function openLine(index: number) {
      document.querySelector<HTMLButtonElement>(`#value-position-${index} button`)!.click();
      await settle();
    }

    function dialog(): HTMLElement | null {
      return document.querySelector('app-position-dialog');
    }

    it('shows each line with its account and key, and a doubtful one to check', async () => {
      await shown();

      expect(row('position-0')).toContain('Account 4930');
      expect(row('position-0')).toContain('Booking key 401');
      expect(row('position-0')).not.toContain('Please check');
      expect(row('position-1')).toContain('Account 0420');
      expect(row('position-1')).toContain('Please check');
    });

    // Design canvas "Rechnung, Beträge, Positionen", Positionen C: the account at the card's bottom.
    it('shows the account at the bottom of each card, and why it needs a look', async () => {
      await shown();

      const kept = document.getElementById('account-position-0')!;
      expect(document.getElementById('value-position-0')!.lastElementChild).toBe(kept);
      expect(text(kept)).toBe('Account 4930 Bürobedarf · Booking key 401');
      expect(kept.className).toContain('bg-ground');
      const doubtful = document.getElementById('account-position-1')!;
      expect(text(doubtful)).toBe(
        'Account 0420 Büroeinrichtung · Booking key 401 ◆ Account: Please check this value.',
      );
      expect(doubtful.className).toContain('bg-attention-surface');
    });

    // An account chosen with little confidence, or a key the rule assumed, is information: said in
    // grey on the card, it holds neither the card's mark nor the check (ADR 0062).
    it('says the information of an account in grey, and lets the invoice be checked', async () => {
      const invoice = accounted();
      await shown({
        ...invoice,
        accounts: [
          invoice.accounts![0],
          {
            ...invoice.accounts![1],
            doubts: ['LOW_CONFIDENCE', 'KEY_RATE_ASSUMED'],
            stops: [],
          },
        ],
      });

      const noted = document.getElementById('account-position-1')!;
      expect(text(noted)).toBe(
        'Account 0420 Büroeinrichtung · Booking key 401 ⓘ Account: The analysis is not sure enough here: your organization asks for at least 70 %. ⓘ Booking key: The invoice prints no German rate: the key assumes 19 %.',
      );
      expect(noted.className).toContain('bg-ground');
      expect(row('position-1')).not.toContain('Please check');
      expect(document.getElementById('check-block')).toBeNull();
      expect(button('Mark as checked').getAttribute('aria-disabled')).toBeNull();
      // Its reading still has a ◆: the bar does not say that nothing but notes are left.
      expect(text()).not.toContain('Notes do not hold the invoice back.');
    });

    it('says in the card that its account waits for the doubts', async () => {
      const opened = await open(SUMMARY, ACCOUNTANT);
      await loaded(opened.http, accounted({ accountAssignment: 'WAITING', accounts: [] }));
      opened.http.expectOne(CHART).flush({ chart: 'SKR03' });
      await settle();
      opened.http.expectOne(SKR03).flush(ACCOUNTS);
      await settle();
      tab('positions').click();
      await settle();

      const strip = document.getElementById('account-position-0')!;
      expect(text(strip)).toBe('Account follows once what holds the invoice is cleared');
      expect(strip.className).toContain('bg-ground');
    });

    it('shows no account strip on an invoice whose positions get no accounts', async () => {
      const { http } = await open();
      await loaded(http, positions());
      tab('positions').click();
      await settle();

      expect(document.getElementById('account-position-0')).toBeNull();
      // Without accounts, nothing to filter by.
      expect(document.getElementById('filter-unassigned')).toBeNull();
    });

    it('lists all positions or those without an account, with their counts', async () => {
      const invoice = accounted();
      await shown({ ...invoice, accounts: [invoice.accounts![0]] });

      expect(text(document.getElementById('filter-all')!)).toBe('All 2');
      expect(text(document.getElementById('filter-unassigned')!)).toBe('Without account 1');
      expect(document.getElementById('filter-all')!.getAttribute('aria-pressed')).toBe('true');
      expect(document.getElementById('value-position-0')).not.toBeNull();
      expect(document.getElementById('value-positionsSum')).not.toBeNull();

      document.getElementById('filter-unassigned')!.click();
      await settle();

      expect(document.getElementById('filter-unassigned')!.getAttribute('aria-pressed')).toBe(
        'true',
      );
      expect(document.getElementById('value-position-0')).toBeNull();
      expect(document.getElementById('value-position-1')).not.toBeNull();
      // Their sum is of all of them: not under a part.
      expect(document.getElementById('value-positionsSum')).toBeNull();
      expect(document.getElementById('positions-empty')).toBeNull();

      document.getElementById('filter-all')!.click();
      await settle();
      expect(document.getElementById('value-position-0')).not.toBeNull();
    });

    it('says when every position has an account', async () => {
      const invoice = accounted();
      await shown({
        ...invoice,
        accounts: [invoice.accounts![0], { ...invoice.accounts![1], doubts: [], stops: [] }],
      });

      expect(text(document.getElementById('filter-unassigned')!)).toBe('Without account 0');
      document.getElementById('filter-unassigned')!.click();
      await settle();

      expect(text(document.getElementById('positions-empty')!)).toBe(
        'Every position has an account.',
      );
      expect(window().querySelector('[id^="value-position"]')).toBeNull();
    });

    it('goes to a position to check with every position listed', async () => {
      await shown();
      document.getElementById('filter-unassigned')!.click();
      await settle();
      expect(document.getElementById('value-position-1')).toBeNull();

      tab('check').click();
      await settle();
      Array.from(window().querySelectorAll<HTMLButtonElement>('[role=tabpanel] li button'))
        .find((each) => text(each).includes('Lenovo'))!
        .click();
      await settle();

      expect(document.getElementById('filter-all')!.getAttribute('aria-pressed')).toBe('true');
      expect(document.activeElement).toBe(line('position-1'));
      expect(line('position-1').getAttribute('aria-expanded')).toBe('true');
    });

    it('opens a position to its account, key and confidence, with the doubt said', async () => {
      await shown();
      await openLine(1);

      const details = text(document.getElementById('details-position-1')!);
      expect(details).toContain('Account: Please check this value.');
      expect(details).toContain('Account 0420 Büroeinrichtung');
      expect(details).toContain('Booking key 401 · Input tax 19 %');
      expect(details).toContain('Confidence 68 %');
    });

    it('says why: the description, the reason as text, and the accounts considered', async () => {
      await shown();
      await openLine(1);
      const why = button('Why?');
      expect(why.getAttribute('aria-expanded')).toBe('false');

      why.click();
      await settle();

      expect(why.getAttribute('aria-expanded')).toBe('true');
      const panel = document.getElementById('why-position-1')!;
      expect(text(panel)).toContain('What is it? Ein Notebook für die Büroarbeit.');
      expect(text(panel)).toContain(
        'Reason Ein Arbeitsgerät <b>über 800 €</b> ist Anlagevermögen.',
      );
      expect(panel.querySelector('b')).toBeNull();
      expect(text(panel)).toContain('Accounts considered · 2');
      expect(text(panel)).toContain('0420 Büroeinrichtung Chosen similarity 62 %');
      expect(text(panel)).not.toContain('Chosen before');
      expect(text(panel)).toContain(
        '0490 Sonstige Betriebs- und Geschäftsausstattung similarity 58 %',
      );
    });

    it('closes why again, names amounts gross as printed, and says a position has no key', async () => {
      const invoice = accounted();
      await shown({
        ...invoice,
        values: [
          ...invoice.values.filter((each) => each.field !== 'amountsAre'),
          value('amountsAre', 'brutto', { value: 'GROSS' }),
          value('positions[0].discount', '10 %', { value: '10' }),
        ],
        accounts: [{ ...invoice.accounts![0], bookingKey: null }, invoice.accounts![1]],
      });
      await openLine(0);

      const details = text(document.getElementById('details-position-0')!);
      expect(details).toContain('Gross');
      expect(details).toContain('discount 10 %');
      expect(details).toContain('Booking key none');
      button('Why?').click();
      await settle();
      expect(document.getElementById('why-position-0')).not.toBeNull();
      button('Why?').click();
      await settle();
      expect(document.getElementById('why-position-0')).toBeNull();
    });

    it('offers no proposals in Edit for a position without an account', async () => {
      const invoice = accounted();
      await shown({ ...invoice, accounts: [invoice.accounts![0]] });
      await openLine(1);
      button('Edit position 2: Lenovo ThinkPad E14 Gen 6, 16 GB RAM, 512 GB SSD').click();
      await settle();

      const dialog = document.querySelector('app-position-dialog')!;
      expect(text(dialog)).not.toContain('Proposals');
      expect(text(dialog)).toContain(
        'Without a choice, the analysis proposes an account once the position is saved.',
      );
    });

    // A person's earlier choice first, saying so; one no search compares shows no made-up similarity.
    it('marks an account a person chose before for a similar position of the supplier', async () => {
      const invoice = accounted();
      await shown({
        ...invoice,
        accounts: [
          {
            ...invoice.accounts![0],
            candidates: [
              { account: '4930', similarity: 71, earlier: false },
              { account: '4980', similarity: 0, earlier: true },
            ],
          },
          invoice.accounts![1],
        ],
      });
      await openLine(0);
      button('Why?').click();
      await settle();

      const items = Array.from(document.querySelectorAll('#why-position-0 li')).map((item) =>
        text(item),
      );
      expect(items).toEqual([
        '4980 Sonstiger Betriebsbedarf Chosen before for a similar position of this supplier',
        '4930 Bürobedarf Chosen similarity 71 %',
      ]);
    });

    // On a self-billing credit note the counterparty learning knows is the customer.
    it('says customer for an earlier choice on a credit note', async () => {
      const invoice = accounted();
      await shown({
        ...invoice,
        values: invoice.values.map((each) =>
          each.field === 'document.kind' ? { ...each, value: 'GUTSCHRIFT' } : each,
        ),
        accounts: [
          {
            ...invoice.accounts![0],
            candidates: [{ account: '4980', similarity: 64, earlier: true }],
          },
          invoice.accounts![1],
        ],
      });
      await openLine(0);
      button('Why?').click();
      await settle();

      expect(text(document.getElementById('why-position-0')!)).toContain(
        'Chosen before for a similar position of this customer similarity 64 %',
      );
    });

    // Only an account that stops counts in the bar: one with information beside it does not (ADR 0062).
    it('counts in the bar only the positions whose account stops the check', async () => {
      const invoice = accounted();
      await shown({
        ...invoice,
        accounts: [
          { ...invoice.accounts![0], doubts: ['LOW_CONFIDENCE'], stops: [] },
          invoice.accounts![1],
        ],
      });

      expect(text(document.getElementById('check-block')!)).toBe(
        '1 position needs your check before the invoice can be checked.',
      );
    });

    it('holds the check back while a position needs a look, and says so', async () => {
      const { http } = await shown();
      const check = button('Mark as checked');

      expect(check.getAttribute('aria-disabled')).toBe('true');
      expect(text(document.getElementById('check-block')!)).toBe(
        '1 position needs your check before the invoice can be checked.',
      );
      expect(check.getAttribute('aria-describedby')).toBe('check-block');
      // Short above the action (#532).
      expect(text(document.querySelector('[data-check-line]')!)).toBe('◆ Check the account');
      // Readable on the waiting button (4.5:1); the mark alone in its own colour.
      const line = document.querySelector('[data-check-line]')!;
      expect(line.className).toContain('text-attention-ink');
      expect(line.querySelector('.text-attention-mark')!.textContent!.trim()).toBe('◆');
      // A word for the eye: the button's name stays its action, the reason its description.
      expect(line.getAttribute('aria-hidden')).toBe('true');
      check.click();
      await settle();
      await settle();
      http.expectNone({ url: `${INVOICE}/check`, method: 'POST' });
      expect(text()).toContain('1 position needs your check before the invoice can be checked.');
    });

    it('counts a position the assignment left without an account as one to check', async () => {
      const invoice = accounted();
      await shown({ ...invoice, accounts: [invoice.accounts![0]] });

      expect(text(document.getElementById('account-position-1')!)).toBe(
        '◆ Account: No proposed account fits: please choose one.',
      );
      expect(row('position-1')).toContain('Please check');
      await openLine(1);
      expect(text(document.getElementById('details-position-1')!)).toContain(
        'Account: No proposed account fits: please choose one.',
      );
    });

    it('shows a person’s account as chosen, and an automatic one with its A', async () => {
      const invoice = accounted();
      await shown({
        ...invoice,
        accounts: [
          { ...invoice.accounts![0], account: '3400', bookingKey: null },
          { ...invoice.accounts![1], doubts: [], stops: [], chosenByPerson: true },
        ],
      });

      expect(row('position-0')).toContain('Booking key A');
      await openLine(0);
      expect(text(document.getElementById('details-position-0')!)).toContain(
        'Booking key A · automatic account, input tax in the account',
      );
      await openLine(1);
      const details = text(document.getElementById('details-position-1')!);
      // Who chose it is in the log: the details show the account and key alone.
      expect(details).not.toContain('Chosen');
      expect(details).not.toContain('Confidence');
      expect(button('Mark as checked').getAttribute('aria-disabled')).toBeNull();
    });

    it('says while the accounts are chosen, and asks again until they are', async () => {
      const opened = await open(SUMMARY, ACCOUNTANT);
      await loaded(opened.http, accounted({ accountAssignment: 'RUNNING', accounts: [] }));
      opened.http.expectOne(CHART).flush({ chart: 'SKR03' });
      await settle();
      opened.http.expectOne(SKR03).flush(ACCOUNTS);
      await settle();
      tab('positions').click();
      await settle();

      expect(text()).toContain('The accounts are being chosen…');
      expect(text(document.getElementById('account-position-0')!)).toBe(
        'The account is being chosen…',
      );
      expect(text(document.querySelector('[data-check-line]')!)).toBe('Accounts in progress');
      expect(text(document.getElementById('check-block')!)).toBe(
        'The accounts are being chosen. The invoice can be checked once they are.',
      );
      expect(row('position-0')).not.toContain('Please check');

      await new Promise((resolve) => setTimeout(resolve, 3100));
      opened.http.expectOne(INVOICE).flush(accounted());
      await settle();
      await settle();
      expect(row('position-0')).toContain('Account 4930');
      expect(text()).not.toContain('The accounts are being chosen…');
      // Said once they are there: the line that said they are being chosen is gone.
      await settle();
      expect(text(window().querySelector('p[role=status].sr-only')!)).toBe(
        '1 position needs your check before the invoice can be checked.',
      );
    });

    it('asks again after a read that failed while the accounts are chosen', async () => {
      const opened = await open(SUMMARY, ACCOUNTANT);
      await loaded(opened.http, accounted({ accountAssignment: 'RUNNING', accounts: [] }));
      opened.http.expectOne(CHART).flush({ chart: 'SKR03' });
      await settle();
      opened.http.expectOne(SKR03).flush(ACCOUNTS);
      await settle();

      await new Promise((resolve) => setTimeout(resolve, 3100));
      opened.http.expectOne(INVOICE).flush(null, { status: 503, statusText: 'Unavailable' });
      await settle();
      await new Promise((resolve) => setTimeout(resolve, 3100));
      opened.http.expectOne(INVOICE).flush(accounted());
      await settle();
      tab('positions').click();
      await settle();
      expect(row('position-0')).toContain('Account 4930');
    }, 10_000);

    // A save answered while a poll was under way is newer than what the poll read.
    it('drops a read from before a save that answered meanwhile', async () => {
      const opened = await open(SUMMARY, ACCOUNTANT);
      const running = accounted({ accountAssignment: 'RUNNING', accounts: [] });
      await loaded(opened.http, running);
      opened.http.expectOne(CHART).flush({ chart: 'SKR03' });
      await settle();
      opened.http.expectOne(SKR03).flush(ACCOUNTS);
      await settle();
      tab('positions').click();
      await settle();
      await openLine(1);
      await new Promise((resolve) => setTimeout(resolve, 3100));
      const poll = opened.http.expectOne(INVOICE);

      button('Remove position 2: Lenovo ThinkPad E14 Gen 6, 16 GB RAM, 512 GB SSD').click();
      await settle();
      Array.from(document.querySelector('ui-confirm-dialog')!.querySelectorAll('button'))
        .find((each) => each.textContent?.trim() === 'Remove')!
        .click();
      await settle();
      opened.http
        .expectOne({ url: `${INVOICE}/values`, method: 'PATCH' })
        .flush(accounted({ accountAssignment: 'DONE' }));
      await settle();
      await settle();
      poll.flush(running);
      await settle();
      await settle();

      expect(text()).not.toContain('The accounts are being chosen…');
    });

    it('says the accounts wait for the values to check, or that none could be proposed', async () => {
      const opened = await open(SUMMARY, ACCOUNTANT);
      await loaded(opened.http, accounted({ accountAssignment: 'WAITING', accounts: [] }));
      opened.http.expectOne(CHART).flush({ chart: 'SKR03' });
      await settle();
      opened.http.expectOne(SKR03).flush(ACCOUNTS);
      await settle();
      tab('positions').click();
      await settle();
      // Short and small at the bottom: what the doubts are is on the tab of what to check.
      const block = document.getElementById('check-block')!;
      expect(text(block)).toBe('Accounts follow once what holds the invoice is cleared.');
      // Said in full to a screen reader with the button; the word above it is short (#532).
      expect(block.className).toContain('sr-only');
      expect(text(document.querySelector('[data-check-line]')!)).toBe('◆ Action needed');
    });

    it('says when no accounts could be proposed', async () => {
      await shown(accounted({ accountAssignment: 'FAILED', accounts: [] }));

      expect(text()).toContain(
        'No accounts could be proposed for the positions. Please choose them under Edit.',
      );
      expect(button('Mark as checked').getAttribute('aria-disabled')).toBe('true');
      // Each position it left without one is to check, so the way to it is there.
      expect(row('position-0')).toContain('Please check');
      expect(text(document.getElementById('check-block')!)).toBe(
        '2 positions need your check before the invoice can be checked.',
      );
      expect(text(document.querySelector('[data-check-line]')!)).toBe('◆ Check the accounts');
    });

    it('shows the numbers alone when the chart cannot be loaded', async () => {
      const opened = await open(SUMMARY, ACCOUNTANT);
      await loaded(opened.http, accounted());
      opened.http.expectOne(CHART).flush(null, { status: 500, statusText: 'Server Error' });
      await settle();
      tab('positions').click();
      await settle();
      await openLine(1);

      expect(text(document.getElementById('details-position-1')!)).toContain(
        'Account 0420 Booking key',
      );
    });

    it('reads a copy’s accounts where the organization uses a copy', async () => {
      const opened = await open(SUMMARY, ACCOUNTANT);
      await loaded(opened.http, accounted());
      opened.http
        .expectOne(CHART)
        .flush({ chart: null, copy: { id: 'copy-1', name: 'Unser SKR' } });
      await settle();
      opened.http
        .expectOne('/api/organizations/current/charts/copies/copy-1/accounts')
        .flush([chartAccount('0420', 'Büromöbel')]);
      await settle();
      tab('positions').click();
      await settle();
      await openLine(1);

      expect(text(document.getElementById('details-position-1')!)).toContain('0420 Büromöbel');
    });

    describe('choosing another in Edit', () => {
      async function edit() {
        const opened = await shown();
        await openLine(1);
        button('Edit position 2: Lenovo ThinkPad E14 Gen 6, 16 GB RAM, 512 GB SSD').click();
        await settle();
        return opened;
      }

      function radio(number: string): HTMLInputElement {
        return dialog()!.querySelector<HTMLInputElement>(`input[type=radio][value="${number}"]`)!;
      }

      function part(name: string): HTMLInputElement {
        return dialog()!.querySelector<HTMLInputElement>(`[data-part="${name}"]`)!;
      }

      async function save() {
        dialog()!.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
        await settle();
      }

      it('offers the proposals first, then any account of the chart, and saves the choice', async () => {
        const { http } = await edit();

        expect(radio('0420').checked).toBe(true);
        expect(text(dialog()!)).toContain('Proposals 0420');
        expect(text(dialog()!)).toContain(
          '0490 Sonstige Betriebs- und Geschäftsausstattung similarity 58 %',
        );
        part('search').value = 'büro';
        part('search').dispatchEvent(new Event('input'));
        await settle();
        expect(text(dialog()!)).toContain('4930 Bürobedarf');
        radio('4930').click();
        await settle();
        expect(radio('4930').checked).toBe(true);
        await save();

        http.expectNone(VALUES);
        const request = http.expectOne({ url: ACCOUNT, method: 'PUT' });
        expect(request.request.body).toEqual({ account: '4930', bookingKey: '401' });
        const invoice = accounted();
        request.flush({
          ...invoice,
          status: 'ANALYSED',
          accounts: [
            invoice.accounts![0],
            {
              ...invoice.accounts![1],
              account: '4930',
              doubts: [],
              stops: [],
              chosenByPerson: true,
            },
          ],
        });
        await settle();
        await settle();
        expect(dialog()).toBeNull();
        expect(row('position-1')).toContain('Account 4930');
        expect(button('Mark as checked').getAttribute('aria-disabled')).toBeNull();
      });

      it('sends the values first, then the account for the position as it then says', async () => {
        const { http } = await edit();
        part('description').value = 'Lenovo ThinkPad E14';
        part('description').dispatchEvent(new Event('input'));
        part('key').value = '402';
        part('key').dispatchEvent(new Event('change'));
        await settle();
        await save();

        http.expectNone({ url: ACCOUNT, method: 'PUT' });
        http
          .expectOne({ url: VALUES, method: 'PATCH' })
          .flush(accounted({ accountAssignment: 'RUNNING' }));
        await settle();
        const request = http.expectOne({ url: ACCOUNT, method: 'PUT' });
        expect(request.request.body).toEqual({ account: '0420', bookingKey: '402' });
        request.flush(accounted());
        await settle();
        await settle();
        expect(dialog()).toBeNull();
      });

      // The reason given in the bar goes with both: the values and the account.
      it('sends the reason with the values and with the account', async () => {
        const { http } = await edit();
        part('description').value = 'Lenovo ThinkPad E14';
        part('description').dispatchEvent(new Event('input'));
        part('key').value = '402';
        part('key').dispatchEvent(new Event('change'));
        await giveReason('WRONGLY_READ');
        await save();

        const values = http.expectOne({ url: VALUES, method: 'PATCH' });
        expect(values.request.body.reason).toBe('WRONGLY_READ');
        values.flush(accounted({ accountAssignment: 'RUNNING' }));
        await settle();
        const account = http.expectOne({ url: ACCOUNT, method: 'PUT' });
        expect(account.request.body).toEqual({
          account: '0420',
          bookingKey: '402',
          reason: 'WRONGLY_READ',
        });
        account.flush(accounted());
        await settle();
        await settle();
      });

      // While the position is changed, the window's head asks before it drops what is unsaved, then
      // does what was pressed; nothing unsaved, it does it at once.
      it('asks before the head leaves a change unsaved', async () => {
        const { ref } = await edit();
        let closed = false;
        ref.closed.subscribe(() => (closed = true));
        part('description').value = 'Lenovo ThinkPad E14';
        part('description').dispatchEvent(new Event('input'));
        await settle();

        document.getElementById('invoice-window-close')!.click();
        await settle();
        const confirm = () => document.querySelector('ui-confirm-dialog');
        expect(text(confirm()!)).toContain('Your changes to position 2 are not saved yet.');
        Array.from(confirm()!.querySelectorAll('button'))
          .find((each) => text(each) === 'Keep editing')!
          .click();
        await settle();
        expect(dialog()).not.toBeNull();
        expect(closed).toBe(false);

        document.getElementById('invoice-window-close')!.click();
        await settle();
        Array.from(confirm()!.querySelectorAll('button'))
          .find((each) => text(each) === 'Discard changes')!
          .click();
        await settle();
        await settle();
        expect(dialog()).toBeNull();
        expect(closed).toBe(true);
      });

      it('takes no key on an automatic account', async () => {
        const { http } = await edit();
        part('search').value = '3400';
        part('search').dispatchEvent(new Event('input'));
        await settle();
        radio('3400').click();
        await settle();

        expect(part('key').disabled).toBe(true);
        expect(text(dialog()!)).toContain(
          'The account computes the input tax itself: it takes no key.',
        );
        await save();
        expect(http.expectOne({ url: ACCOUNT, method: 'PUT' }).request.body).toEqual({
          account: '3400',
          bookingKey: null,
        });
      });

      it('says when the chart no longer has the account, and keeps the dialog', async () => {
        const { http } = await edit();
        radio('0490').click();
        await settle();
        await save();

        http
          .expectOne({ url: ACCOUNT, method: 'PUT' })
          .flush(null, { status: 422, statusText: 'Unprocessable Content' });
        await settle();
        await settle();
        expect(text(dialog()!)).toContain(
          'Your chart of accounts has no such account to use: please choose another.',
        );
      });

      it('says when the position was saved but its account was not', async () => {
        const { http } = await edit();
        part('description').value = 'Lenovo';
        part('description').dispatchEvent(new Event('input'));
        radio('0490').click();
        await settle();
        await save();

        http.expectOne({ url: VALUES, method: 'PATCH' }).flush(accounted());
        await settle();
        http
          .expectOne({ url: ACCOUNT, method: 'PUT' })
          .flush(null, { status: 422, statusText: 'Unprocessable Content' });
        await settle();
        await settle();
        expect(text(dialog()!)).toContain(
          'The position is saved, but not its account: Your chart of accounts has no such account to use: please choose another.',
        );
      });

      it('saves nothing when nothing changed', async () => {
        const { http } = await edit();
        await save();
        http.expectNone({ url: ACCOUNT, method: 'PUT' });
        http.expectNone(VALUES);
        expect(dialog()).toBeNull();
      });
    });

    // Nothing may stop a checked invoice (#531): a stopping doubt open, though every account is
    // right and was chosen before it arose, holds the check, and the bar says how to go on.
    it('holds the check back while a stopping doubt is open, whatever the accounts', async () => {
      const invoice = accounted();
      const { http } = await shown({
        ...invoice,
        accounts: invoice.accounts!.map((each) => ({ ...each, doubts: [], stops: [] })),
        openDoubts: [{ field: 'amounts.gross', doubt: 'NET_AND_TAX_ARE_NOT_GROSS' }],
      });
      const check = button('Mark as checked');

      expect(check.getAttribute('aria-disabled')).toBe('true');
      expect(text(document.getElementById('check-block')!)).toBe(
        'Clear what holds the invoice, or analyse it anyway, before it is checked.',
      );
      expect(check.getAttribute('aria-describedby')).toBe('check-block');
      check.click();
      await settle();
      await settle();
      http.expectNone({ url: `${INVOICE}/check`, method: 'POST' });
    });

    it('says when a doubt arose meanwhile as the invoice is checked', async () => {
      const invoice = accounted();
      const fine = {
        ...invoice,
        accounts: invoice.accounts!.map((each) => ({ ...each, doubts: [], stops: [] })),
      };
      const { http } = await shown(fine);

      button('Mark as checked').click();
      await settle();
      // As the refusal names it, whatever the invoice read again says: here continued past meanwhile.
      http
        .expectOne({ url: `${INVOICE}/check`, method: 'POST' })
        .flush(
          { type: 'urn:rechnum:problem:open-doubts' },
          { status: 422, statusText: 'Unprocessable Content' },
        );
      await settle();
      await settle();
      http.expectOne(INVOICE).flush(fine);
      await settle();
      await settle();

      expect(text()).toContain(
        'A doubt holds the invoice: correct it or analyse it anyway first. The invoice shows it as it is now.',
      );
    });

    // An answer after the window closed is not applied to it.
    it('says nothing when the window closed while a refused check was read again', async () => {
      const invoice = accounted();
      const fine = {
        ...invoice,
        accounts: invoice.accounts!.map((each) => ({ ...each, doubts: [], stops: [] })),
      };
      const { http, ref } = await shown(fine);

      button('Mark as checked').click();
      await settle();
      http
        .expectOne({ url: `${INVOICE}/check`, method: 'POST' })
        .flush(
          { type: 'urn:rechnum:problem:open-doubts' },
          { status: 422, statusText: 'Unprocessable Content' },
        );
      await settle();
      ref.close();
      await settle();
      http.match(INVOICE).forEach((request) => request.flush(fine));
      await settle();
      await settle();

      expect(document.querySelector('app-invoice-window')).toBeNull();
    });

    it('says when an account changed meanwhile as the invoice is checked', async () => {
      const invoice = accounted();
      const fine = {
        ...invoice,
        accounts: invoice.accounts!.map((each) => ({ ...each, doubts: [], stops: [] })),
      };
      const { http } = await shown(fine);

      button('Mark as checked').click();
      await settle();
      http
        .expectOne({ url: `${INVOICE}/check`, method: 'POST' })
        .flush(null, { status: 422, statusText: 'Unprocessable Content' });
      await settle();
      await settle();
      http.expectOne(INVOICE).flush(invoice);
      await settle();
      await settle();

      expect(text()).toContain(
        'A position’s account needs your check first. The invoice shows it as it is now.'.replace(
          '’',
          "'",
        ),
      );
      expect(row('position-1')).toContain('Please check');
    });
  });

  describe('marks where a value stands on the document', () => {
    function marks(): { kind: string | null; left: string; top: string }[] {
      return Array.from(window().querySelectorAll<HTMLElement>('[data-mark]'), (mark) => ({
        kind: mark.getAttribute('data-kind'),
        left: mark.style.left,
        top: mark.style.top,
      }));
    }

    function valueRow(key: string): HTMLElement {
      return document.getElementById(`value-${key}`)!;
    }

    it('outlines the place of a value pointed at, and lets it go', async () => {
      const { http } = await open();
      await loaded(http);
      show('identity');
      await settle();

      valueRow('invoiceNumber').dispatchEvent(new MouseEvent('mouseenter'));
      await settle();
      expect(marks()).toEqual([{ kind: 'hover', left: 'calc(50% - 4px)', top: 'calc(20% - 2px)' }]);

      valueRow('invoiceNumber').dispatchEvent(new MouseEvent('mouseleave'));
      await settle();
      expect(marks()).toEqual([]);
    });

    it('outlines every value of a group whose heading is pointed at', async () => {
      const { http } = await open();
      await loaded(http);

      const heading = head('identity').parentElement!;
      heading.dispatchEvent(new MouseEvent('mouseenter'));
      await settle();
      // Number, date, and the period's start and end; the service derived from the period is
      // drawn on the same places, not a second time.
      expect(marks().length).toBe(4);
      heading.dispatchEvent(new MouseEvent('mouseleave'));
      await settle();
      expect(marks()).toEqual([]);
    });

    it('outlines every value of a group whose edit button is in focus', async () => {
      const { http } = await open(SUMMARY, ACCOUNTANT);
      await loaded(http);

      // The keyboard reaches the group through its pencil, as the form it opens numbers them all.
      const edit = document.getElementById('edit-identity')!;
      edit.dispatchEvent(new FocusEvent('focus'));
      await settle();
      expect(marks().length).toBe(4);
      edit.dispatchEvent(new FocusEvent('blur'));
      await settle();
      expect(marks()).toEqual([]);
    });

    it('keeps the place of a value clicked, and lets it go on a second click', async () => {
      const { http } = await open();
      await loaded(http);
      show('identity');
      await settle();

      // A button that says whether it holds, so Enter and Space do as a click, and it is read out.
      expect(valueRow('invoiceNumber').getAttribute('aria-pressed')).toBe('false');
      valueRow('invoiceNumber').click();
      await settle();
      expect(marks()).toEqual([{ kind: 'held', left: 'calc(50% - 4px)', top: 'calc(20% - 2px)' }]);
      expect(valueRow('invoiceNumber').getAttribute('aria-pressed')).toBe('true');

      valueRow('invoiceNumber').click();
      await settle();
      expect(marks()).toEqual([]);
      expect(valueRow('invoiceNumber').getAttribute('aria-pressed')).toBe('false');
    });

    it('goes to the place of a value and marks it strongly, from a double-click or L', async () => {
      const scroll = vi.fn();
      Element.prototype.scrollIntoView = scroll;
      const { http } = await open();
      await loaded(http);
      show('identity');
      await settle();

      valueRow('invoiceNumber').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      await settle();
      expect(marks()).toEqual([{ kind: 'focus', left: 'calc(50% - 4px)', top: 'calc(20% - 2px)' }]);
      expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ block: 'center' }));
      expect(text(window().querySelector('p[role=status].sr-only')!)).toBe('Marked on page 1.');

      expect(valueRow('invoiceDate').getAttribute('aria-keyshortcuts')).toBe('L');
      valueRow('invoiceDate').dispatchEvent(
        new KeyboardEvent('keydown', { key: 'l', bubbles: true }),
      );
      await settle();
      expect(marks().map((mark) => mark.kind)).toEqual(['focus']);
      expect(scroll).toHaveBeenCalledTimes(2);
    });

    it('says why a value has no place to show, and marks nothing', async () => {
      const { http } = await open();
      await loaded(http);
      show('sender');
      await settle();
      valueRow('senderStreet').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      await settle();
      expect(text(window().querySelector('ui-toast')!)).toBe(
        'This value is not printed on the document.',
      );
      expect(marks()).toEqual([]);

      valueRow('kind').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      await settle();
      expect(text(window().querySelector('ui-toast')!)).toBe(
        "This is the analysis's judgement; it is not printed on the document as a value.",
      );
    });

    it('draws a place pointed at and held once, as held', async () => {
      const { http } = await open();
      await loaded(http);
      show('identity');
      await settle();

      valueRow('invoiceNumber').click();
      head('identity').parentElement!.dispatchEvent(new MouseEvent('mouseenter'));
      await settle();
      expect(marks().length).toBe(4);
      expect(marks().filter((mark) => mark.top === 'calc(20% - 2px)')).toEqual([
        { kind: 'held', left: 'calc(50% - 4px)', top: 'calc(20% - 2px)' },
      ]);
    });

    // A tap points at the row as well, and no pointer leaves it afterwards.
    it('lets a tapped value go entirely on a second tap', async () => {
      const { http } = await open();
      await loaded(http);
      show('identity');
      await settle();

      valueRow('invoiceNumber').dispatchEvent(new MouseEvent('mouseenter'));
      valueRow('invoiceNumber').click();
      valueRow('invoiceNumber').click();
      await settle();
      expect(marks()).toEqual([]);
    });

    it('does not scroll back to a place jumped to when other marks come and go', async () => {
      const scroll = vi.fn();
      Element.prototype.scrollIntoView = scroll;
      const { http } = await open();
      await loaded(http);
      show('identity');
      await settle();

      valueRow('invoiceNumber').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      await settle();
      valueRow('invoiceDate').dispatchEvent(new MouseEvent('mouseenter'));
      await settle();
      valueRow('invoiceDate').dispatchEvent(new MouseEvent('mouseleave'));
      await settle();
      expect(scroll).toHaveBeenCalledTimes(1);
    });

    it('says when the document cannot be shown, rather than marking nothing', async () => {
      const { http } = await open();
      http.expectOne(INVOICE).flush(detail());
      await settle();
      http.expectOne(FILE).flush(null, { status: 500, statusText: 'Server Error' });
      await settle();
      show('identity');
      await settle();

      valueRow('invoiceNumber').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      await settle();
      expect(text(window().querySelector('ui-toast')!)).toBe(
        'The document cannot be shown here, so nothing can be marked on it.',
      );
    });
  });

  describe('editing a group (#352)', () => {
    const VALUES = `${INVOICE}/values`;

    async function editor() {
      const opened = await open(SUMMARY, ACCOUNTANT);
      await loaded(opened.http);
      return opened;
    }

    function field(name: string): HTMLInputElement {
      return window().querySelector<HTMLInputElement>(`[data-field="${name}"]`)!;
    }

    function typeInto(name: string, text: string) {
      const input = field(name);
      input.value = text;
      input.dispatchEvent(new Event('input'));
    }

    function marks(): (string | null)[] {
      return Array.from(window().querySelectorAll<HTMLElement>('[data-mark]'), (mark) =>
        mark.getAttribute('data-kind'),
      );
    }

    // The numbers beside the marks, with where they stand.
    function tags(): { label: string; left: string; top: string }[] {
      return Array.from(window().querySelectorAll<HTMLElement>('[data-mark-label]'), (tag) => ({
        label: tag.textContent?.trim() ?? '',
        left: tag.style.left,
        top: tag.style.top,
      }));
    }

    function editDialog(): HTMLElement | null {
      return window().querySelector('[role="dialog"]#edit-dialog');
    }

    function dialogName(): string {
      const title = editDialog()!.getAttribute('aria-labelledby')!;
      return document.getElementById(title)!.textContent!.trim();
    }

    function inert(selector: string): boolean {
      return window().querySelector(selector)!.closest('[inert]') !== null;
    }

    // In the column's place, the document beside it to compare with (#507, design canvas "Bearbeiten
    // im Dialog", version "v2 Vereinbart: B").
    it('edits a group in a dialog in place of the column, the pages beside it', async () => {
      await editor();
      button('Edit Identity').click();
      await settle();

      expect(dialogName()).toBe('Edit Identity');
      expect(editDialog()!.getAttribute('aria-modal')).toBeNull();
      expect(editDialog()!.contains(field('identity.invoiceNumber'))).toBe(true);
      expect(editDialog()!.contains(button('Save'))).toBe(true);
      // The card stays behind it, out of reach, as do the tabs, the check and the window's head.
      expect(inert('#head-identity')).toBe(true);
      expect(inert('[role="tablist"]')).toBe(true);
      expect(inert('#check')).toBe(true);
      // The head is not inert: its buttons ask first when something is unsaved.
      expect(inert('#invoice-window-title')).toBe(false);
      // The pages can still be paged and zoomed.
      expect(inert('[role="region"]')).toBe(false);
      expect(tags().length).toBeGreaterThan(0);

      button('Cancel').click();
      await settle();
      expect(editDialog()).toBeNull();
      expect(inert('#check')).toBe(false);
      expect(document.activeElement?.id).toBe('edit-identity');
    });

    function screenWidth(width: number) {
      Object.defineProperty(globalThis.window, 'innerWidth', { configurable: true, value: width });
      globalThis.window.dispatchEvent(new Event('resize'));
    }

    it('covers the screen on a phone, with the pages out of reach and no numbers', async () => {
      const wide = globalThis.window.innerWidth;
      try {
        await editor();
        button('Edit Identity').click();
        await settle();
        // On the pages beside it, as when comparing; then zoomed in past md.
        window().querySelector<HTMLElement>('[role="region"]')!.focus();
        screenWidth(390);
        await settle();

        expect(editDialog()!.getAttribute('aria-modal')).toBe('true');
        expect(inert('[role="region"]')).toBe(true);
        expect(window().querySelector('#edit-dialog [aria-pressed]')).toBeNull();
        expect(text(editDialog()!)).not.toContain('The numbers show where');
        // Focus does not fall back to the page with the pages gone inert: it goes into the dialog.
        expect(editDialog()!.contains(document.activeElement)).toBe(true);

        // Turned to landscape, wide enough: the pages come back beside it.
        screenWidth(1024);
        await settle();
        expect(editDialog()!.getAttribute('aria-modal')).toBeNull();
        expect(inert('[role="region"]')).toBe(false);
      } finally {
        screenWidth(wide);
      }
    });

    // Full screen would take the dialog away with the column; Esc works from the pages too.
    it('keeps the page toolbar out of reach while a group is edited, and Esc on the pages leaves it', async () => {
      const { ref } = await editor();
      button('Edit Identity').click();
      await settle();

      expect(window().querySelector('app-page-toolbar')!.hasAttribute('inert')).toBe(true);
      window()
        .querySelector('[role="region"]')!
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await settle();

      expect(editDialog()).toBeNull();
      expect(ref.disableClose).toBe(false);
      expect(window().querySelector('app-page-toolbar')!.hasAttribute('inert')).toBe(false);
    });

    it('offers to edit the groups a person can change, to members who may edit', async () => {
      await editor();

      expect(button('Edit Identity')).toBeTruthy();
      expect(button('Edit Sender')).toBeTruthy();
      // What the gate decided by is not changed here.
      expect(button('Edit Document')).toBeUndefined();
    });

    it('offers no editing to a member who may only see', async () => {
      const { http } = await open();
      await loaded(http);

      expect(button('Edit Identity')).toBeUndefined();
    });

    it('shows each field of the group with its text, numbered as its place on the page', async () => {
      await editor();

      button('Edit Identity').click();
      await settle();

      expect(field('identity.invoiceNumber').value).toBe('RE-2026-11-4711');
      // A field the document does not print is empty, to be filled in.
      expect(field('identity.deliveryDate').value).toBe('');
      expect(document.activeElement).toBe(field('identity.invoiceNumber'));
      expect(editDialog()).not.toBeNull();
      // Each value with a place, lightly and numbered; the field in focus strongly.
      expect(
        tags()
          .map((tag) => tag.label)
          .sort(),
      ).toEqual(['1', '2', '3', '4']);
      expect(marks().filter((kind) => kind === 'focus').length).toBe(1);
    });

    // Another tab would take the form away, and its Save with it (review of #498).
    it('keeps the tab of the form while a group is edited', async () => {
      await editor();
      button('Edit Identity').click();
      await settle();

      // Out of reach behind the dialog, rather than disabled one by one.
      expect(tab('history').closest('[inert]')).not.toBeNull();
      expect(tab('values').getAttribute('aria-selected')).toBe('true');
      expect(window().querySelector('form#group-identity')).not.toBeNull();
      expect(button('Save')).toBeDefined();
    });

    // An invoice read again, here after a save that makes a value to check, keeps the tab shown.
    it('stays on the tab shown when the invoice read again has a value to check', async () => {
      const { http } = await editor();
      expect(tab('values').getAttribute('aria-selected')).toBe('true');
      button('Edit Identity').click();
      await settle();
      typeInto('identity.invoiceNumber', 'RE-2026-11-4712');
      await giveReason('WRONGLY_READ');
      button('Save').click();
      await settle();

      const changed = detail({ status: 'ACTION_NEEDED' });
      changed.values = changed.values.map((each) =>
        each.field === 'identity.invoiceDate'
          ? { ...each, doubts: ['NOT_A_DATE'], stops: ['NOT_A_DATE'] }
          : each,
      );
      http.expectOne({ url: VALUES, method: 'PATCH' }).flush(changed);
      await settle();
      await settle();

      expect(text(tab('check'))).toBe('Check ◆ 1 1 to check');
      expect(tab('values').getAttribute('aria-selected')).toBe('true');
      expect(document.activeElement?.id).toBe('edit-identity');
    });

    // The doubts decided the side shown only as the window opened: a save that clears them keeps the
    // card edited, and focus on it, where it was (review of #505).
    it('stays on the side shown when a save clears the doubts that chose it', async () => {
      const opened = await open(SUMMARY, ACCOUNTANT);
      await loaded(opened.http, amounts());
      tab('values').click();
      await settle();
      expect(document.getElementById('side-amounts')!.getAttribute('aria-pressed')).toBe('true');
      document.getElementById('edit-amounts')!.click();
      await settle();
      typeInto('amounts.gross', '1.479,05');
      button('Save').click();
      await settle();

      const cleared = amounts();
      cleared.status = 'ANALYSED';
      cleared.values = cleared.values.map((each) => ({ ...each, doubts: [], stops: [] }));
      opened.http.expectOne({ url: VALUES, method: 'PATCH' }).flush(cleared);
      await settle();
      await settle();

      expect(document.getElementById('side-amounts')!.getAttribute('aria-pressed')).toBe('true');
      expect(document.activeElement?.id).toBe('edit-amounts');
    });

    // Digits typed or a day picked, as wherever a day is entered (#419, design canvas "Datumsauswahl").
    it('takes a day as digits or from the calendar, the day the document arrived marked', async () => {
      const { http } = await editor();
      button('Edit Identity').click();
      await settle();

      const delivery = field('identity.deliveryDate');
      delivery.value = '12112026';
      delivery.dispatchEvent(new InputEvent('input', { bubbles: true }));
      await settle();
      expect(delivery.value).toBe('12.11.2026');

      button('Open the calendar: Service period end').click();
      await settle();
      const day = (label: string) =>
        [...document.querySelectorAll<HTMLButtonElement>('ui-popover [data-day]')].find((each) =>
          each.getAttribute('aria-label')!.startsWith(label),
        )!;
      // Opened on its day, the period shaded from its start, the arrival marked.
      expect(document.activeElement).toBe(day('Friday, November 13, 2026'));
      expect(day('Monday, November 9, 2026').classList).toContain('bg-info-surface');
      expect(
        [...document.querySelectorAll('ui-popover [data-day]')].some((each) =>
          each.getAttribute('aria-label')!.endsWith('The document arrived'),
        ),
      ).toBe(true);
      day('Saturday, November 14, 2026').click();
      await settle();
      expect(document.activeElement).toBe(field('identity.servicePeriodEnd'));

      button('Save').click();
      await settle();
      expect(http.expectOne({ url: VALUES, method: 'PATCH' }).request.body).toEqual({
        values: {
          'identity.deliveryDate': '12.11.2026',
          'identity.servicePeriodEnd': '14.11.2026',
        },
      });
    });

    it('saves what changed with the reason, and shows who changed it and why', async () => {
      const { http } = await editor();
      button('Edit Identity').click();
      await settle();

      typeInto('identity.invoiceNumber', 'RE-2026-11-4712');
      await giveReason('WRONGLY_READ');
      button('Save').click();
      await settle();

      const request = http.expectOne({ url: VALUES, method: 'PATCH' });
      // Only what changed: the other fields stand as they are.
      expect(request.request.body).toEqual({
        values: { 'identity.invoiceNumber': 'RE-2026-11-4712' },
        reason: 'WRONGLY_READ',
      });
      const changed = detail();
      changed.values = changed.values.map((each) =>
        each.field === 'identity.invoiceNumber'
          ? {
              ...each,
              printed: 'RE-2026-11-4712',
              value: 'RE-2026-11-4712',
              confidence: 100,
              place: undefined,
            }
          : each,
      );
      changed.changes = [
        {
          field: 'identity.invoiceNumber',
          changedBy: { firstName: 'Anna', lastName: 'Neumann' },
          changedAt: '2026-11-24T10:00:00Z',
          reason: 'WRONGLY_READ',
          enteredByHand: false,
        },
      ];
      request.flush(changed);
      await settle();
      await settle();
      // Back on the group's button, which the window stays on.
      expect(document.activeElement?.id).toBe('edit-identity');
      show('identity');
      await settle();

      expect(text()).toContain('Changed by hand by Anna Neumann · Reason: Wrongly read');
      expect(row('invoiceNumber')).toBe('Invoice number RE-2026-11-4712 changed');
      expect(row('invoiceNumber')).not.toContain('%');
      expect(text()).toContain('The changes are saved.');
    });

    it("asks for the person's words with the other reason, before anything is sent", async () => {
      const { http } = await editor();
      button('Edit Identity').click();
      await settle();

      typeInto('identity.invoiceNumber', 'RE-2026-11-4712');
      // "Other reason" without words is not taken: said in the reason's dialog, which stays.
      await giveReason('OTHER');
      expect(text(document.querySelector('app-reason-dialog')!)).toContain(
        'Please describe the reason in your own words.',
      );
      Array.from(document.querySelector('app-reason-dialog')!.querySelectorAll('button'))
        .find((each) => each.textContent?.trim() === 'Cancel')!
        .click();
      await settle();
      http.expectNone(VALUES);

      await giveReason('OTHER', 'Mit Frau Weber geklärt');
      // The button says the reason given.
      expect(text(document.querySelector('[data-field="reason"]')!)).toBe('Reason Other reason');
      button('Save').click();
      await settle();
      expect(http.expectOne(VALUES).request.body).toEqual({
        values: { 'identity.invoiceNumber': 'RE-2026-11-4712' },
        reason: 'OTHER',
        reasonText: 'Mit Frau Weber geklärt',
      });
    });

    it('sends nothing when nothing changed, and goes back to the group when cancelled', async () => {
      const { http } = await editor();
      button('Edit Identity').click();
      await settle();

      // Typed and typed back: no change either.
      typeInto('identity.invoiceNumber', 'RE-2026-11-4712');
      typeInto('identity.invoiceNumber', 'RE-2026-11-4711 ');
      button('Save').click();
      await settle();
      http.expectNone(VALUES);
      expect(window().querySelector('form')).toBeNull();

      button('Edit Identity').click();
      await settle();
      typeInto('identity.invoiceNumber', 'RE-2026-11-4712');
      button('Cancel').click();
      await settle();
      http.expectNone(VALUES);
      expect(document.activeElement?.id).toBe('edit-identity');
      show('identity');
      await settle();
      expect(row('invoiceNumber')).toContain('RE-2026-11-4711');
    });

    it('keeps what was typed and says so when saving fails', async () => {
      const { http } = await editor();
      button('Edit Identity').click();
      await settle();
      typeInto('identity.invoiceNumber', 'RE-2026-11-4712');

      button('Save').click();
      await settle();
      http.expectOne(VALUES).flush(null, { status: 500, statusText: 'Server Error' });
      await settle();
      await settle();

      // At the top of the dialog, which stays open; read out once, by the alert alone.
      expect(editDialog()!.querySelector('ui-alert')!.closest('[aria-live]')).toBeNull();
      expect(editDialog()!.querySelector('ui-alert[role="alert"]')?.textContent?.trim()).toBe(
        'The changes could not be saved. Please try again in a few minutes.',
      );
      expect(field('identity.invoiceNumber').value).toBe('RE-2026-11-4712');
    });

    it('says when the invoice is gone meanwhile', async () => {
      const { http } = await editor();
      button('Edit Identity').click();
      await settle();
      typeInto('identity.invoiceNumber', 'RE-2026-11-4712');

      button('Save').click();
      await settle();
      http.expectOne(VALUES).flush(null, { status: 404, statusText: 'Not Found' });
      await settle();
      await settle();

      expect(text()).toContain(
        'The invoice is gone meanwhile, or its document was put in the trash.',
      );
    });

    it('loads the permissions again when changing is no longer allowed', async () => {
      const { http } = await editor();
      button('Edit Identity').click();
      await settle();
      typeInto('identity.invoiceNumber', 'RE-2026-11-4712');

      button('Save').click();
      await settle();
      http.expectOne(VALUES).flush(null, { status: 403, statusText: 'Forbidden' });
      await settle();
      await settle();
      http
        .expectOne('/api/organizations')
        .flush([{ ...organization('org-1', 'Muster GmbH'), permissions: VIEWER }]);
      await settle();
      await settle();

      expect(text(window().querySelector('ui-toast')!)).toBe(
        'You may no longer change invoices in this organization.',
      );
    });

    it('keeps the side of the group while it is edited, and leaves the edit with Esc, not the window', async () => {
      const { ref } = await editor();
      button('Edit Sender').click();
      await settle();

      // The other side would take the form away, and its Save with it: out of reach behind it.
      expect(document.getElementById('side-amounts')!.closest('[inert]')).not.toBeNull();
      expect(document.getElementById('side-invoice')!.getAttribute('aria-pressed')).toBe('true');
      expect(window().querySelector('form#group-sender')).not.toBeNull();
      // A click beside the window does not lose what was typed.
      expect(ref.disableClose).toBe(true);

      field('sender.name').dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
      await settle();
      expect(window().querySelector('form')).toBeNull();
      expect(window()).toBeTruthy();
      expect(document.activeElement?.id).toBe('edit-sender');
      expect(ref.disableClose).toBe(false);
    });

    it('says so when nothing changed, though a reason was chosen', async () => {
      const { http } = await editor();
      button('Edit Identity').click();
      await settle();

      await giveReason('WRONGLY_READ');
      button('Save').click();
      await settle();

      http.expectNone(VALUES);
      expect(text(window().querySelector('ui-toast')!)).toBe(
        'Nothing has changed, so nothing was saved.',
      );
    });

    it('applies no answer to an edit begun after the one it is for', async () => {
      const { http } = await editor();
      button('Edit Identity').click();
      await settle();
      typeInto('identity.invoiceNumber', 'RE-2026-11-4712');
      button('Save').click();
      await settle();
      const request = http.expectOne(VALUES);

      button('Cancel').click();
      await settle();
      button('Edit Sender').click();
      await settle();
      typeInto('sender.name', 'Kaiser Büro AG');
      request.flush(null, { status: 500, statusText: 'Server Error' });
      await settle();
      await settle();

      // The sender is still being edited, as typed, and hears nothing of the other save.
      expect(field('sender.name').value).toBe('Kaiser Büro AG');
      expect(text()).not.toContain('could not be saved');
    });

    it('says when a change cannot be saved at all', async () => {
      const { http } = await editor();
      button('Edit Identity').click();
      await settle();
      typeInto('identity.invoiceNumber', 'RE-2026-11-4712');

      button('Save').click();
      await settle();
      http.expectOne(VALUES).flush(null, { status: 400, statusText: 'Bad Request' });
      await settle();
      await settle();

      expect(text()).toContain('This change cannot be saved: close the invoice and open it again.');
    });

    it('closes the form when changing is no longer allowed, and stays in the window', async () => {
      const { http } = await editor();
      button('Edit Identity').click();
      await settle();
      typeInto('identity.invoiceNumber', 'RE-2026-11-4712');

      button('Save').click();
      await settle();
      http.expectOne(VALUES).flush(null, { status: 403, statusText: 'Forbidden' });
      await settle();
      http
        .expectOne('/api/organizations')
        .flush([{ ...organization('org-1', 'Muster GmbH'), permissions: VIEWER }]);
      await settle();
      await settle();

      expect(window().querySelector('form')).toBeNull();
      expect(document.getElementById('edit-identity')).toBeNull();
      // On the group's heading: its Edit button went with the right.
      expect(document.activeElement?.id).toBe('head-identity');
    });

    it('offers to add what the group shows only when the document prints it', async () => {
      await editor();
      button('Edit Identity').click();
      await settle();

      expect(field('identity.correctedInvoiceNumber').value).toBe('');
      expect(field('identity.serviceDateNote')).toBeTruthy();
    });

    // Where the page is crowded, a number on it can be turned off from the form, and on again.
    it('turns a number on the page off and on from its field', async () => {
      await editor();
      button('Edit Identity').click();
      await settle();

      const number = button('Number 1 on the document: Invoice number');
      expect(number.getAttribute('aria-pressed')).toBe('true');
      number.click();
      await settle();
      expect(number.getAttribute('aria-pressed')).toBe('false');
      expect(
        tags()
          .map((tag) => tag.label)
          .sort(),
      ).toEqual(['2', '3', '4']);
      // Its value stays marked, without the number.
      expect(marks().length).toBe(4);

      number.click();
      await settle();
      expect(
        tags()
          .map((tag) => tag.label)
          .sort(),
      ).toEqual(['1', '2', '3', '4']);
    });

    // Each part a card named by its heading, fields that belong together side by side; a label of
    // its own where the card says the rest (design canvas "Kennung und Zahlung gruppiert").
    it('groups the identity into cards', async () => {
      await editor();
      button('Edit Identity').click();
      await settle();
      const cards = [...editDialog()!.querySelectorAll('[role="group"][aria-labelledby]')];
      const card = (title: string) =>
        cards.find((each) => text(each.querySelector('h4')!) === title)!;

      expect(cards.map((each) => text(each.querySelector('h4')!))).toEqual([
        'Invoice',
        'Supply',
        'References',
      ]);
      expect(card('Invoice').contains(field('identity.invoiceDate'))).toBe(true);
      // A field with a number leaves its label room for it, in a narrow column too.
      expect(field('identity.invoiceNumber').closest('.relative')!.className).toContain(
        '[&>ui-form-field>div:first-child]:pr-8',
      );
      // Start and end of the service period on one line, named short.
      const start = field('identity.servicePeriodStart');
      expect(card('Supply').contains(start)).toBe(true);
      // Side by side once the form is wide enough, not the screen: it shares the window with the pages.
      expect(start.closest('.grid')!.className).toContain('@md:grid-cols-2');
      expect(editDialog()!.querySelector('form')!.className).toContain('@container');
      expect(text(editDialog()!.querySelector(`label[for="${start.id}"]`)!)).toBe(
        'Service period start',
      );
      expect(card('References').contains(field('identity.customerNumber'))).toBe(true);
      // Its numbers run as the form shows the fields, top to bottom.
      const numbers = [
        ...editDialog()!.querySelectorAll('button[aria-pressed][aria-label^="Number"]'),
      ].map((each) => Number(each.textContent!.trim()));
      expect(numbers).toEqual([...numbers].sort((a, b) => a - b));
    });

    // The sender and the recipient alike: the name and address, the postcode narrow beside the city,
    // then the tax ids.
    it('groups the sender and the recipient into cards', async () => {
      await editor();
      for (const [group, ids] of [
        ['Sender', ['sender.vatId', 'sender.taxNumber']],
        ['Recipient', ['recipient.vatId']],
      ] as const) {
        button(`Edit ${group}`).click();
        await settle();
        const cards = [...editDialog()!.querySelectorAll('[role="group"][aria-labelledby]')];
        const who = group.toLowerCase();

        expect(cards.map((each) => text(each.querySelector('h4')!))).toEqual([
          'Address',
          'Tax details',
        ]);
        expect(cards[0].contains(field(`${who}.name`))).toBe(true);
        expect(field(`${who}.postcode`).closest('.grid')!.className).toContain(
          '@md:grid-cols-[8rem_minmax(0,1fr)]',
        );
        expect(
          field(`${who}.postcode`)
            .closest('.grid')!
            .contains(field(`${who}.city`)),
        ).toBe(true);
        for (const id of ids) {
          expect(cards[1].contains(field(id))).toBe(true);
        }
        button('Cancel').click();
        await settle();
      }
    });

    // A cash discount of "2 %" stands as 2, its unit beside it and said with its label; unchanged it
    // is no change, a new one is sent as the number typed.
    it('takes days and percents of the payment as numbers with their unit', async () => {
      const opened = await open(SUMMARY, ACCOUNTANT);
      const invoice = amounts();
      await loaded(opened.http, {
        ...invoice,
        values: [
          ...invoice.values,
          // One it could not read: as printed, in a field of its own.
          value('payment.dueDays', 'binnen einer Woche', { value: null }),
          // As the analysis is told to give days back: "10 Tagen", read as 10.
          value('payment.discountDays', '10 Tagen', { value: '10' }),
        ],
      });
      button('Edit Payment').click();
      await settle();
      const rate = field('payment.discountRate');

      expect(rate.value).toBe('2');
      expect(text(rate.parentElement!.querySelector('span')!)).toBe('%');
      expect(editDialog()!.querySelector(`label[for="${rate.id}"]`)!.textContent).toBe(
        'Rate, Cash discount, in percent',
      );
      expect(field('payment.discountDays').value).toBe('10');
      expect(text(field('payment.discountDays').parentElement!.querySelector('span')!)).toBe(
        'days',
      );
      expect(field('payment.dueDays').value).toBe('binnen einer Woche');
      expect(field('payment.dueDays').hasAttribute('uiamount')).toBe(false);
      // A short label says its card to a screen reader; one that names the unit is not said twice.
      const said = (name: string) =>
        editDialog()!.querySelector(`label[for="${field(name).id}"]`)!.textContent;
      expect(said('payment.discountDate')).toBe('Until, Cash discount');
      expect(said('payment.discountDays')).toBe('In days, Cash discount');
      // The reason in the bar beside the buttons, fixed as the form scrolls.
      const reason = editDialog()!.querySelector('[data-field="reason"]')!;
      expect(reason.closest('form')).toBeNull();
      expect(text(reason)).toBe('Give a reason');
      // What is none is said at the field before anything is sent.
      typeInto('payment.discountDays', '10,5');
      typeInto('payment.discountRate', '3');
      await settle();
      button('Save').click();
      await settle();
      opened.http.expectNone({ url: VALUES, method: 'PATCH' });
      expect(text(editDialog()!)).toContain('Please give the days as a whole number, such as 14.');
      expect(document.activeElement).toBe(field('payment.discountDays'));
      // Changed, the number is shown beside what the document printed.
      expect(text(editDialog()!)).toContain('On the document: 2 %');

      typeInto('payment.discountDays', '10');
      await settle();
      button('Save').click();
      await settle();
      // A percent keeps its sign, as what is computed from it says it.
      expect(opened.http.expectOne({ url: VALUES, method: 'PATCH' }).request.body.values).toEqual({
        'payment.discountRate': '3 %',
      });
    });

    // Nothing unsaved: the head's close button leaves the edit and closes the window at once. The
    // form keeps what overflows inside it, so the dialog itself does not scroll as a second bar.
    it('closes from the head at once when nothing is unsaved', async () => {
      const opened = await open(SUMMARY, ACCOUNTANT);
      await loaded(opened.http);
      let closed = false;
      opened.ref.closed.subscribe(() => (closed = true));
      button('Edit Identity').click();
      await settle();
      expect(editDialog()!.querySelector('form')!.className).toContain('relative');

      document.getElementById('invoice-window-close')!.click();
      await settle();
      await settle();

      expect(document.querySelector('ui-confirm-dialog')).toBeNull();
      expect(closed).toBe(true);
    });

    // An arrow key on the close button is no press; Enter is. On a phone the edit covers the head,
    // which is inert there. The own words follow the reason's choice, so Tab reaches them next.
    it('takes only a press of a head button, and none on a phone', async () => {
      const wide = globalThis.window.innerWidth;
      try {
        const opened = await open(SUMMARY, ACCOUNTANT);
        await loaded(opened.http);
        let closed = false;
        opened.ref.closed.subscribe(() => (closed = true));
        button('Edit Identity').click();
        await settle();
        const close = document.getElementById('invoice-window-close')!;

        close.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
        // Space presses by the click that follows, caught as any: its key alone leaves the edit open.
        close.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
        await settle();
        expect(editDialog()).not.toBeNull();
        expect(closed).toBe(false);

        // The reason's own words, in its dialog, are marked as needed.
        editDialog()!.querySelector<HTMLButtonElement>('[data-field="reason"]')!.click();
        await settle();
        const chooser = document.querySelector('app-reason-dialog')!;
        chooser.querySelector<HTMLInputElement>('input[type=radio][value="OTHER"]')!.click();
        await settle();
        expect(
          chooser.querySelector('[data-field="reason-words"]')!.getAttribute('aria-required'),
        ).toBe('true');
        Array.from(chooser.querySelectorAll('button'))
          .find((each) => each.textContent?.trim() === 'Cancel')!
          .click();
        await settle();

        screenWidth(390);
        await settle();
        expect(close.closest('[inert]')).not.toBeNull();
      } finally {
        screenWidth(wide);
      }
    });

    // In the head, in place of a close button: every number off at once, and on again; the values
    // stay marked.
    it('turns every number off and on at once from the head', async () => {
      await editor();
      button('Edit Identity').click();
      await settle();
      const toggle = document.getElementById('toggle-numbers') as HTMLButtonElement;

      expect(editDialog()!.querySelector('button[aria-label="Close"]')).toBeNull();
      expect(text(document.getElementById('edit-hint')!)).toBe('Change what was read wrongly.');
      expect(text(editDialog()!)).not.toContain('The numbers show where');
      expect(text(toggle)).toBe('Hide numbers');
      toggle.click();
      await settle();
      expect(tags()).toEqual([]);
      expect(marks().length).toBe(4);
      expect(button('Number 1 on the document: Invoice number').getAttribute('aria-pressed')).toBe(
        'false',
      );
      expect(text(toggle)).toBe('Show numbers');
      // Its words say what it does: no pressed state beside them that would say the opposite.
      expect(toggle.hasAttribute('aria-pressed')).toBe(false);

      toggle.click();
      await settle();
      expect(
        tags()
          .map((tag) => tag.label)
          .sort(),
      ).toEqual(['1', '2', '3', '4']);
    });

    // Values on one line, as a period's start and end, keep their numbers apart: side by side,
    // left of the line's first value, also when one of them is turned off.
    it('puts the numbers of one line side by side, left of its first value', async () => {
      const { http } = await open(SUMMARY, ACCOUNTANT);
      const invoice = detail();
      invoice.values = invoice.values.map((each) =>
        each.field === 'identity.servicePeriodStart'
          ? { ...each, place: { page: 1, x: 0.5, y: 0.6, width: 0.1, height: 0.01 } }
          : each.field === 'identity.servicePeriodEnd'
            ? { ...each, place: { page: 1, x: 0.62, y: 0.6, width: 0.1, height: 0.01 } }
            : each,
      );
      await loaded(http, invoice);
      button('Edit Identity').click();
      await settle();

      const period = tags().filter((tag) => ['3', '4'].includes(tag.label));
      expect(period.map((tag) => tag.left)).toEqual(['calc(50% - 25px)', 'calc(50% - 6px)']);
      expect(new Set(period.map((tag) => tag.top)).size).toBe(1);

      button('Number 3 on the document: Service period: start').click();
      await settle();
      expect(tags().find((tag) => tag.label === '4')?.left).toBe('calc(50% - 6px)');
    });

    // A choice is picked among its options and sent as its option (ADR 0050).
    it('changes the payment method by choosing it', async () => {
      const opened = await open(SUMMARY, ACCOUNTANT);
      await loaded(opened.http, amounts());
      button('Edit Payment').click();
      await settle();

      const method = window().querySelector<HTMLSelectElement>('[data-field="payment.method"]')!;
      expect(method.value).toBe('TRANSFER');
      method.value = 'CASH';
      method.dispatchEvent(new Event('change'));
      button('Save').click();
      await settle();

      expect(opened.http.expectOne({ url: VALUES, method: 'PATCH' }).request.body.values).toEqual({
        'payment.method': 'CASH',
      });
    });

    // What a rule computed and the tax case are not typed: they follow.
    it('offers the amounts to change, not what was computed', async () => {
      const opened = await open(SUMMARY, ACCOUNTANT);
      await loaded(opened.http, amounts());
      button('Edit Amounts').click();
      await settle();

      expect(window().querySelector('[data-field="amounts.gross"]')).not.toBeNull();
      expect(window().querySelector('[data-field="payment.discountAmount"]')).toBeNull();
      expect(dialogName()).toBe('Edit Amounts');
    });

    // A rate is chosen (#526): German VAT's three, or another typed beside them, which is said where
    // it is when it is none, before anything is sent.
    // The currency first, chosen once; each amount a number with it beside it, what was printed said
    // where the number now differs, and one that is no number said there before anything is sent (#527).
    it('takes the amounts as numbers in the currency chosen once', async () => {
      const opened = await open(SUMMARY, ACCOUNTANT);
      await loaded(opened.http, amounts());
      button('Edit Amounts').click();
      await settle();
      const dialog = document.getElementById('edit-dialog')!;
      const currency = dialog.querySelector<HTMLSelectElement>('[data-field="amounts.currency"]')!;
      const net = dialog.querySelector<HTMLInputElement>('[data-field="amounts.net"]')!;
      const sign = () => text(net.parentElement!.querySelector('span')!);

      // No close button of its own: Cancel below closes it.
      expect(dialog.querySelector('button[aria-label="Close"]')).toBeNull();
      // Before every other field.
      expect(dialog.querySelector('[data-field]')).toBe(currency);
      expect(currency.value).toBe('EUR');
      // Each part a card named by its heading, inside the dialog's title (design canvas "Kennung
      // und Zahlung gruppiert"); the reason in a card of its own.
      const cards = [...dialog.querySelectorAll('[role="group"][aria-labelledby]')];
      expect(cards.map((card) => text(card.querySelector('h4')!))).toEqual([
        'Currency',
        'VAT rate 1',
        'Totals',
      ]);
      expect(cards[0].contains(currency)).toBe(true);
      // The numbers run as the form shows the fields: the currency, at the top, is the first.
      expect(
        currency
          .closest('.relative')!
          .querySelector('button[aria-label^="Number"]')!
          .textContent!.trim(),
      ).toBe('1');
      expect(cards[2].contains(net)).toBe(true);
      expect(text(dialog)).toContain('Applies to every amount of this invoice.');
      expect(net.value).not.toContain('€');
      expect(sign()).toBe('€');
      currency.value = 'CHF';
      currency.dispatchEvent(new Event('change'));
      await settle();
      expect(sign()).toBe('CHF');
      expect(text(dialog.querySelector(`label[for="${net.id}"]`)!)).toContain(', in Swiss franc');

      const printed = net.value;
      net.value = '1.234,5x';
      net.dispatchEvent(new Event('input'));
      await settle();
      expect(text(dialog)).toContain(`On the document: ${printed} €`);
      button('Save').click();
      await settle();
      opened.http.expectNone({ url: VALUES, method: 'PATCH' });
      expect(text(dialog)).toContain('Please give the amount as a number, such as 1.234,56.');
      expect(document.activeElement).toBe(net);

      net.value = '1.234,50';
      net.dispatchEvent(new Event('input'));
      await settle();
      button('Save').click();
      await settle();
      expect(opened.http.expectOne({ url: VALUES, method: 'PATCH' }).request.body.values).toEqual({
        'amounts.currency': 'CHF',
        'amounts.net': '1.234,50',
      });
    });

    // An amount given as a number has no sign left to take the currency from: where the document
    // printed none of its own, the one shown goes with it (#527). What stands as read in another
    // notation, "$1,479.05" or a rate in words, is not sent and stops nothing (#526).
    it('sends the currency taken from the total with an amount, and judges only what is given', async () => {
      const opened = await open(SUMMARY, ACCOUNTANT);
      const invoice = amounts();
      await loaded(opened.http, {
        ...invoice,
        values: invoice.values
          .filter((each) => each.field !== 'amounts.currency')
          .map((each) =>
            each.field === 'amounts.gross'
              ? { ...each, printed: '$1,479.05' }
              : each.field === 'amounts.rates[0].rate'
                ? { ...each, printed: '19 % USt' }
                : each,
          ),
        computed: [
          ...(invoice.computed ?? []),
          {
            field: 'amounts.currency',
            value: 'EUR',
            rule: 'CURRENCY_OF_THE_TOTAL',
            from: ['amounts.gross'],
            doubts: [],
            stops: [],
          },
        ],
      });
      button('Edit Amounts').click();
      await settle();
      const dialog = document.getElementById('edit-dialog')!;
      const field = (name: string) =>
        dialog.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-field="${name}"]`)!;
      expect(field('amounts.currency').value).toBe('EUR');

      field('amounts.net').value = '1.300,00';
      field('amounts.net').dispatchEvent(new Event('input'));
      await settle();
      button('Save').click();
      await settle();

      expect(text(dialog)).not.toContain('Please give');
      expect(opened.http.expectOne({ url: VALUES, method: 'PATCH' }).request.body.values).toEqual({
        'amounts.net': '1.300,00',
        'amounts.currency': 'EUR',
      });
    });

    // The window asks again while the accounts are chosen: what it reads keeps a rate added in the
    // form open meanwhile, rather than hide it with what was typed there still to be sent.
    it('keeps a rate added in the form when the invoice is read again', async () => {
      const opened = await open(SUMMARY, ACCOUNTANT);
      const running = { ...amounts(), accountAssignment: 'RUNNING' as const, accounts: [] };
      await loaded(opened.http, running);
      button('Edit Amounts').click();
      await settle();
      const groups = () =>
        document.querySelectorAll('#edit-dialog [role="group"][aria-labelledby^="rate-group-"]');
      document.getElementById('add-rate')!.click();
      await settle();
      expect(groups()).toHaveLength(2);
      // An added rate stands at none, shown empty as a field left empty is: no word cut short.
      const added = document.querySelector<HTMLSelectElement>(
        '[data-field="amounts.rates[1].rate"]',
      )!;
      expect([added.value, added.selectedOptions[0].text.trim()]).toEqual(['', '']);

      await new Promise((resolve) => setTimeout(resolve, 3100));
      opened.http.expectOne(INVOICE).flush(structuredClone(running));
      await settle();
      await settle();

      expect(groups()).toHaveLength(2);
    });

    // Only the rates the invoice has, each a group of its rate, net amount and VAT; another added, up
    // to three; one removed lets the next move up, and the last one shown is none (#528).
    it('shows the rates of the invoice as groups, adds one and removes one', async () => {
      const opened = await open(SUMMARY, ACCOUNTANT);
      const invoice = amounts();
      await loaded(opened.http, {
        ...invoice,
        values: [
          ...invoice.values,
          value('amounts.rates[1].rate', '7 %', { value: '7' }),
          value('amounts.rates[1].net', '100,00 €', { value: '100.00' }),
          value('amounts.rates[1].tax', '7,00 €', { value: '7.00' }),
        ],
      });
      button('Edit Amounts').click();
      await settle();
      const groups = () =>
        Array.from(
          document.querySelectorAll('#edit-dialog [role="group"][aria-labelledby^="rate-group-"]'),
        );
      const field = (name: string) =>
        document.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-field="${name}"]`);

      expect(groups().map((group) => text(group.querySelector('h4')!))).toEqual([
        'VAT rate 1',
        'VAT rate 2',
      ]);
      expect(text(groups()[0])).toContain('Net amount');
      expect(field('amounts.rates[2].rate')).toBeNull();
      expect(text(document.getElementById('edit-dialog')!)).toContain('Totals');

      button('+ Add a VAT rate').click();
      await settle();
      expect(groups()).toHaveLength(3);
      expect(document.activeElement).toBe(field('amounts.rates[2].rate'));
      // At most three, as the backend takes them.
      expect(button('+ Add a VAT rate')).toBeUndefined();

      // The first removed: the second moves up, the third shown is none.
      button('Remove VAT rate 1').click();
      await settle();
      expect(groups()).toHaveLength(2);
      expect(field('amounts.rates[0].rate')!.value).toBe('7 %');
      expect(field('amounts.rates[0].net')!.value).toBe('100,00');
      button('Save').click();
      await settle();
      expect(opened.http.expectOne({ url: VALUES, method: 'PATCH' }).request.body.values).toEqual({
        'amounts.rates[0].rate': '7 %',
        'amounts.rates[0].net': '100,00',
        'amounts.rates[0].tax': '7,00',
        'amounts.rates[1].rate': '',
        'amounts.rates[1].net': '',
        'amounts.rates[1].tax': '',
      });
    });

    // Typed key by key: "7" on the way to "7,5" is no choice of 7 %, and an emptied field stays, with
    // focus in it (#526). Named with its rate, as each rate has one.
    it('keeps the field of another rate while it is typed, named with its rate', async () => {
      const opened = await open(SUMMARY, ACCOUNTANT);
      await loaded(opened.http, amounts());
      button('Edit Amounts').click();
      await settle();
      const rate = window().querySelector<HTMLSelectElement>(
        '[data-field="amounts.rates[0].rate"]',
      )!;
      rate.value = 'other';
      rate.dispatchEvent(new Event('change'));
      await settle();
      const own = () =>
        window().querySelector<HTMLInputElement>('[data-field="amounts.rates[0].rate-own"]');
      // In the group of its rate, named by its heading.
      expect(own()!.getAttribute('aria-label')).toBe('VAT rate, other rate in percent');
      const group = own()!.closest('[role="group"]')!;
      expect(text(document.getElementById(group.getAttribute('aria-labelledby')!)!)).toBe(
        'VAT rate 1',
      );
      own()!.focus();

      // Its own percent signs are left out for the one it gets.
      for (const text of ['', '7', '7,', '7,5', '7,5%%']) {
        own()!.value = text;
        own()!.dispatchEvent(new Event('input'));
        await settle();
        expect(own()).not.toBeNull();
        expect(document.activeElement).toBe(own());
        expect(rate.value).toBe('other');
      }
      button('Save').click();
      await settle();
      expect(opened.http.expectOne({ url: VALUES, method: 'PATCH' }).request.body.values).toEqual({
        'amounts.rates[0].rate': '7,5 %',
      });
    });

    // A rate written otherwise is the same rate: back to it, nothing is sent for it (#526).
    it('sends no change for a rate chosen as it stands, however it is printed', async () => {
      const opened = await open(SUMMARY, ACCOUNTANT);
      const invoice = amounts();
      await loaded(opened.http, {
        ...invoice,
        values: invoice.values.map((each) =>
          each.field === 'amounts.rates[0].rate' ? { ...each, printed: '19%' } : each,
        ),
      });
      button('Edit Amounts').click();
      await settle();
      const rate = window().querySelector<HTMLSelectElement>(
        '[data-field="amounts.rates[0].rate"]',
      )!;
      expect(rate.value).toBe('19 %');
      rate.value = '7 %';
      rate.dispatchEvent(new Event('change'));
      rate.value = '19 %';
      rate.dispatchEvent(new Event('change'));
      await settle();
      button('Save').click();
      await settle();

      opened.http.expectNone({ url: VALUES, method: 'PATCH' });
    });

    it('chooses a rate, or takes another typed beside the list', async () => {
      const opened = await open(SUMMARY, ACCOUNTANT);
      await loaded(opened.http, amounts());
      button('Edit Amounts').click();
      await settle();
      const rate = window().querySelector<HTMLSelectElement>(
        '[data-field="amounts.rates[0].rate"]',
      )!;
      const own = () =>
        window().querySelector<HTMLInputElement>('[data-field="amounts.rates[0].rate-own"]');

      expect(rate.value).toBe('19 %');
      expect(own()).toBeNull();
      rate.value = 'other';
      rate.dispatchEvent(new Event('change'));
      await settle();
      own()!.value = 'siebzehn';
      own()!.dispatchEvent(new Event('input'));
      await settle();
      button('Save').click();
      await settle();
      opened.http.expectNone({ url: VALUES, method: 'PATCH' });
      expect(text(document.getElementById('edit-dialog')!)).toContain(
        'Please give the rate in percent, such as 17 or 5,5.',
      );
      expect(document.activeElement).toBe(own());

      // Still none as it is typed on: still said.
      own()!.value = 'siebzehnx';
      own()!.dispatchEvent(new Event('input'));
      await settle();
      expect(text(document.getElementById('edit-dialog')!)).toContain(
        'Please give the rate in percent, such as 17 or 5,5.',
      );
      own()!.value = '17';
      own()!.dispatchEvent(new Event('input'));
      await settle();
      expect(text(document.getElementById('edit-dialog')!)).not.toContain(
        'Please give the rate in percent',
      );
      button('Save').click();
      await settle();
      expect(opened.http.expectOne({ url: VALUES, method: 'PATCH' }).request.body.values).toEqual({
        'amounts.rates[0].rate': '17 %',
      });
    });
  });

  describe('checking an invoice (#349)', () => {
    const CHECK = `${INVOICE}/check`;
    const CHECKED: InvoiceDetail['checked'] = {
      by: { firstName: 'Anna', lastName: 'Neumann' },
      at: '2026-11-24T10:00:00Z',
    };

    function toast(): string {
      return text(window().querySelector('ui-toast')!);
    }

    it('marks the invoice as checked, which leaves it read-only, and says who checked it', async () => {
      const { http, ref } = await open(SUMMARY, ACCOUNTANT);
      await loaded(http);
      const check = button('Mark as checked');
      check.focus();

      check.click();
      await settle();
      http.expectOne({ url: CHECK, method: 'POST' }).flush(detail({ checked: CHECKED }));
      await settle();
      await settle();

      expect(text(window().querySelector('ui-status')!)).toContain('Checked');
      expect(button('Edit Identity')).toBeUndefined();
      expect(text()).toContain('Checked by Anna Neumann on Nov 24, 2026');
      // In the head: the bar keeps one line, as tall as the row under the pages.
      expect(text(window().querySelector('[role="group"][aria-label="Check"]')!)).toBe(
        '✓ Checked Take back the check',
      );
      expect(text()).toContain('The invoice is marked as checked. It can no longer be changed.');
      // The same button, now to take the check back: focus stays on it.
      expect(document.activeElement).toBe(button('Take back the check'));
      expect(ref.componentInstance?.changed()).toBe(true);
    });

    it('takes the check back, and the invoice can be changed again', async () => {
      const { http } = await open(SUMMARY, ACCOUNTANT);
      await loaded(http, detail({ checked: CHECKED }));
      expect(button('Edit Identity')).toBeUndefined();

      button('Take back the check').click();
      await settle();
      http.expectOne({ url: CHECK, method: 'DELETE' }).flush(detail());
      await settle();
      await settle();

      expect(button('Edit Identity')).toBeTruthy();
      expect(button('Mark as checked')).toBeTruthy();
      expect(text()).not.toContain('Checked by');
      expect(text()).toContain('The check is taken back. The invoice can be changed again.');
    });

    // On a phone the bar sticks to the bottom: a focused control is scrolled clear of it.
    it('keeps room under a focused control for the bar, for members who may check', async () => {
      const { http } = await open(SUMMARY, ACCOUNTANT);
      await loaded(http);

      expect(window().classList).toContain('max-md:scroll-pb-32');
    });

    // A form opened while the check is under way could only fail to save once it is checked.
    it('offers no editing while the check is under way', async () => {
      const { http } = await open(SUMMARY, ACCOUNTANT);
      await loaded(http);

      button('Mark as checked').click();
      await settle();

      expect(button('Edit Identity')).toBeUndefined();
      http.expectOne(CHECK).flush(null, { status: 500, statusText: 'Server Error' });
      await settle();
      await settle();
      expect(button('Edit Identity')).toBeTruthy();
    });

    // As the rest of the app shows times: in the organization's time zone, not the browser's.
    it('dates the check in the time zone the app shows times in', async () => {
      TestBed.overrideProvider(DATE_PIPE_DEFAULT_OPTIONS, { useValue: { timezone: '-1000' } });
      const { http } = await open(SUMMARY, ACCOUNTANT);
      await loaded(http, detail({ checked: { ...CHECKED, at: '2026-11-24T05:00:00Z' } }));

      expect(text()).toContain('Checked by Anna Neumann on Nov 23, 2026');
    });

    // A taller head would push the bar at the bottom out of sight on a phone: there it stands
    // over the values, in the head on wider screens.
    it('says who checked in the head on wide screens and over the values on a phone', async () => {
      const { http } = await open(SUMMARY, ACCOUNTANT);
      await loaded(http, detail({ checked: CHECKED }));

      const notes = Array.from(window().querySelectorAll('span, p')).filter((each) =>
        each.textContent?.includes('Checked by Anna Neumann'),
      );
      expect(notes.map((each) => each.className)).toEqual([
        'max-md:hidden',
        'text-sm text-muted md:hidden',
      ]);
    });

    it('names a deleted account as such', async () => {
      const { http } = await open(SUMMARY, ACCOUNTANT);
      await loaded(http, detail({ checked: { by: {}, at: '2026-11-24T10:00:00Z' } }));

      expect(text()).toContain('Checked by a deleted account on Nov 24, 2026');
    });

    it('shows a checked invoice as checked also to a member who may only see, without the bar', async () => {
      const { http } = await open();
      await loaded(http, detail({ checked: CHECKED }));

      expect(text(window().querySelector('ui-status')!)).toContain('Checked');
      expect(button('Take back the check')).toBeUndefined();
      expect(button('Mark as checked')).toBeUndefined();
    });

    it('shows the invoice as it now is when someone else changed the check meanwhile', async () => {
      const { http } = await open(SUMMARY, ACCOUNTANT);
      await loaded(http);

      button('Mark as checked').click();
      await settle();
      http.expectOne(CHECK).flush(null, { status: 409, statusText: 'Conflict' });
      await settle();
      http.expectOne(INVOICE).flush(detail({ checked: CHECKED }));
      await settle();
      await settle();

      expect(text()).toContain(
        'Someone else changed the check meanwhile. The invoice shows it as it is now.',
      );
      expect(text()).toContain('Checked by Anna Neumann');
      expect(button('Take back the check')).toBeTruthy();
    });

    it('says when the invoice is gone, or the check could not be saved', async () => {
      const { http } = await open(SUMMARY, ACCOUNTANT);
      await loaded(http);

      button('Mark as checked').click();
      await settle();
      http.expectOne(CHECK).flush(null, { status: 404, statusText: 'Not Found' });
      await settle();
      await settle();
      expect(text()).toContain(
        'The invoice is gone meanwhile, or its document was put in the trash.',
      );

      button('Mark as checked').click();
      await settle();
      http.expectOne(CHECK).flush(null, { status: 500, statusText: 'Server Error' });
      await settle();
      await settle();
      expect(text()).toContain('The check could not be saved. Please try again in a few minutes.');
      expect(button('Mark as checked')).toBeTruthy();
    });

    it('sends one request for a second click while the first is under way', async () => {
      const { http } = await open(SUMMARY, ACCOUNTANT);
      await loaded(http);

      button('Mark as checked').click();
      button('Mark as checked').click();
      await settle();

      http.expectOne(CHECK).flush(detail({ checked: CHECKED }));
      await settle();
      http.verify();
    });

    it('loads the permissions again when checking is no longer allowed', async () => {
      const { http } = await open(SUMMARY, ACCOUNTANT);
      await loaded(http);

      button('Mark as checked').click();
      await settle();
      http.expectOne(CHECK).flush(null, { status: 403, statusText: 'Forbidden' });
      await settle();
      await settle();
      http
        .expectOne('/api/organizations')
        .flush([{ ...organization('org-1', 'Muster GmbH'), permissions: VIEWER }]);
      await settle();
      await settle();

      expect(toast()).toBe('You may no longer check invoices in this organization.');
      expect(button('Mark as checked')).toBeUndefined();
      // Not back on the page: the button in focus is gone, focus is on the tab shown.
      expect(document.activeElement?.id).toBe('tab-values');
    });

    it("ends an edit that someone else's check made unsaveable, and says so", async () => {
      const { http } = await open(SUMMARY, ACCOUNTANT);
      await loaded(http);
      button('Edit Identity').click();
      await settle();
      const input = window().querySelector<HTMLInputElement>(
        '[data-field="identity.invoiceNumber"]',
      )!;
      input.value = 'RE-2026-11-4712';
      input.dispatchEvent(new Event('input'));

      button('Save').click();
      await settle();
      http.expectOne(`${INVOICE}/values`).flush(null, { status: 409, statusText: 'Conflict' });
      await settle();
      http.expectOne(INVOICE).flush(detail({ checked: CHECKED }));
      await settle();
      await settle();

      expect(toast()).toBe(
        'Someone else marked the invoice as checked meanwhile, so the changes were not saved.',
      );
      expect(window().querySelector('form')).toBeNull();
      expect(document.activeElement).toBe(button('Take back the check'));
    });

    // The person went on meanwhile: what they are in now keeps the focus.
    it('leaves focus where it is when a new edit began while the invoice was read again', async () => {
      const { http } = await open(SUMMARY, ACCOUNTANT);
      await loaded(http);
      button('Edit Identity').click();
      await settle();
      const input = window().querySelector<HTMLInputElement>(
        '[data-field="identity.invoiceNumber"]',
      )!;
      input.value = 'RE-2026-11-4712';
      input.dispatchEvent(new Event('input'));
      button('Save').click();
      await settle();
      http.expectOne(`${INVOICE}/values`).flush(null, { status: 409, statusText: 'Conflict' });
      await settle();

      await settle();
      button('Edit Sender').click();
      await settle();
      button('Cancel').click();
      await settle();
      await settle();
      expect(document.activeElement?.id).toBe('edit-sender');
      http.expectOne(INVOICE).flush(detail());
      await settle();
      await settle();

      expect(document.activeElement?.id).toBe('edit-sender');
    });
  });

  // The right column's parts (design 4B): what to check, the values, the positions, what people did.
  // 90 % of the screen wide, the values column as wide as a person drags it (product owner, 2026-11-29).
  describe('the width of the window and its values', () => {
    const KEY = 'rechnum.invoice-column-width';

    function splitter(): HTMLElement {
      return document.getElementById('column-splitter')!;
    }

    function column(): string {
      return document.getElementById('invoice-values')!.style.getPropertyValue('--column');
    }

    function press(key: string) {
      splitter().dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
      );
    }

    beforeEach(() => {
      localStorage.removeItem(KEY);
      Object.defineProperty(globalThis.window, 'innerWidth', { configurable: true, value: 2000 });
    });

    afterEach(() => {
      localStorage.removeItem(KEY);
      Object.defineProperty(globalThis.window, 'innerWidth', { configurable: true, value: 1024 });
    });

    it('takes 90 % of the screen beside a phone, and keeps its gutter', async () => {
      const { http } = await open();
      await loaded(http);

      expect(window().className).toContain('md:w-[90vw]');
      expect(window().className).toContain('w-[calc(100vw-1.5rem)]');
      expect(window().className).toContain('max-w-[calc(100vw-1.5rem)]');
      expect(window().className).not.toContain('w-320');
    });

    it('has a splitter that says the width of the values, hidden on a phone', async () => {
      const { http } = await open();
      await loaded(http);

      const bar = splitter();
      expect(bar.getAttribute('role')).toBe('separator');
      expect(bar.getAttribute('aria-orientation')).toBe('vertical');
      expect(bar.getAttribute('aria-label')).toBe('Resize the values column');
      expect(bar.getAttribute('aria-controls')).toBe('invoice-values');
      expect(bar.tabIndex).toBe(0);
      expect(bar.getAttribute('aria-valuenow')).toBe('544');
      // In words too: the pixels say little, and grow to the left.
      expect(bar.getAttribute('aria-valuetext')).toBe('Values 30 % wide');
      expect(bar.getAttribute('aria-valuemin')).toBe('512');
      // 60 % of a window 90 % of the screen wide.
      expect(bar.getAttribute('aria-valuemax')).toBe('1080');
      expect(column()).toBe('544px');
      expect(bar.className).toContain('hidden');
      expect(bar.className).toContain('md:flex');
      expect(document.getElementById('invoice-values')!.className).toContain('md:w-(--column)');
    });

    it('widens and narrows the values with the arrows, to its limits, and remembers it', async () => {
      const { http } = await open();
      await loaded(http);

      press('ArrowLeft');
      await settle();
      expect(splitter().getAttribute('aria-valuenow')).toBe('576');
      expect(splitter().getAttribute('aria-valuetext')).toBe('Values 32 % wide');
      expect(column()).toBe('576px');
      expect(localStorage.getItem(KEY)).toBe('576');
      press('ArrowRight');
      press('ArrowRight');
      await settle();
      expect(splitter().getAttribute('aria-valuenow')).toBe('512');
      press('ArrowRight');
      await settle();
      expect(splitter().getAttribute('aria-valuenow')).toBe('512');
      press('End');
      await settle();
      expect(splitter().getAttribute('aria-valuenow')).toBe('1080');
      press('Home');
      await settle();
      expect(splitter().getAttribute('aria-valuenow')).toBe('512');
      // Other keys are the page's.
      const other = new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true });
      splitter().dispatchEvent(other);
      expect(other.defaultPrevented).toBe(false);
    });

    it('follows the pointer while dragged, and keeps the width once let go', async () => {
      const { http } = await open();
      await loaded(http);
      const measure = vi
        .spyOn(document.getElementById('invoice-values')!, 'getBoundingClientRect')
        .mockReturnValue({ right: 1800 } as DOMRect);
      // jsdom knows no pointer the test presses, so it would refuse to capture one.
      const capture = vi.spyOn(splitter(), 'setPointerCapture').mockImplementation(() => undefined);
      const release = vi
        .spyOn(splitter(), 'releasePointerCapture')
        .mockImplementation(() => undefined);
      const pointer = (type: string, clientX: number, button = 0) =>
        splitter().dispatchEvent(
          new PointerEvent(type, { bubbles: true, clientX, button, pointerId: 7 }),
        );

      // Moved without being held: nothing.
      pointer('pointermove', 1000);
      await settle();
      expect(splitter().getAttribute('aria-valuenow')).toBe('544');
      // Not with another button either.
      pointer('pointerdown', 1200, 2);
      pointer('pointermove', 1000);
      await settle();
      expect(splitter().getAttribute('aria-valuenow')).toBe('544');

      pointer('pointerdown', 1256);
      pointer('pointermove', 1100);
      await settle();
      expect(splitter().getAttribute('aria-valuenow')).toBe('700');
      // Not past its limits.
      pointer('pointermove', 1500);
      await settle();
      expect(splitter().getAttribute('aria-valuenow')).toBe('512');
      pointer('pointermove', 1000);
      pointer('pointerup', 1000);
      await settle();
      expect(splitter().getAttribute('aria-valuenow')).toBe('800');
      expect(localStorage.getItem(KEY)).toBe('800');
      // The splitter keeps the pointer while dragged, also when it leaves the splitter.
      expect(capture).toHaveBeenCalledExactlyOnceWith(7);
      expect(release).toHaveBeenCalledExactlyOnceWith(7);
      // Measured once as the drag began, not on every move.
      expect(measure).toHaveBeenCalledTimes(1);
      pointer('pointermove', 1500);
      await settle();
      expect(splitter().getAttribute('aria-valuenow')).toBe('800');
    });

    it('opens with the width a viewer chose before', async () => {
      localStorage.setItem(KEY, '700');
      const { http } = await open();
      await loaded(http);

      expect(splitter().getAttribute('aria-valuenow')).toBe('700');
    });

    it('works without the browser storage', async () => {
      const read = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new Error('blocked');
      });
      const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('blocked');
      });
      try {
        const { http } = await open();
        await loaded(http);
        expect(splitter().getAttribute('aria-valuenow')).toBe('544');
        press('ArrowLeft');
        await settle();
        expect(splitter().getAttribute('aria-valuenow')).toBe('576');
      } finally {
        read.mockRestore();
        write.mockRestore();
      }
    });

    it('narrows the most the values may take with the screen', async () => {
      const { http } = await open();
      await loaded(http);

      Object.defineProperty(globalThis.window, 'innerWidth', { configurable: true, value: 1200 });
      globalThis.window.dispatchEvent(new Event('resize'));
      await settle();

      expect(splitter().getAttribute('aria-valuemax')).toBe('648');
    });

    // Beside a phone the window is 90 % of the screen: at 768 px the values take half of its 691,
    // and the splitter has room to move either way (review of #505).
    it('gives the document half of a narrow window, and the splitter room to move', async () => {
      Object.defineProperty(globalThis.window, 'innerWidth', { configurable: true, value: 768 });
      const { http } = await open();
      await loaded(http);

      expect(splitter().getAttribute('aria-valuemin')).toBe('346');
      expect(splitter().getAttribute('aria-valuenow')).toBe('346');
      expect(splitter().getAttribute('aria-valuemax')).toBe('415');
      expect(splitter().getAttribute('aria-valuetext')).toBe('Values 50 % wide');
      press('ArrowLeft');
      await settle();
      expect(splitter().getAttribute('aria-valuenow')).toBe('378');
      press('Home');
      await settle();
      expect(splitter().getAttribute('aria-valuenow')).toBe('346');
    });

    it('has no splitter in full screen, which shows the pages alone', async () => {
      const { http } = await open();
      await loaded(http);

      button('Full screen').click();
      await settle();

      expect(document.getElementById('column-splitter')).toBeNull();
    });
  });

  // ADR 0061, design canvas "Trotzdem fortsetzen", option B: a person confirms once for the invoice
  // that its open reading doubts stand so on the document.
  describe('continuing despite doubts', () => {
    const CONTINUE = `${INVOICE}/continue`;
    const BY = { firstName: 'Anna', lastName: 'Neumann' };

    /** The invoice with call B's wrong sum, its doubts open to confirm as the backend names them. */
    function doubtful(): InvoiceDetail {
      const invoice = amounts();
      return {
        ...invoice,
        openDoubts: invoice.values.flatMap((value) =>
          value.doubts.map((doubt) => ({ field: value.field, doubt })),
        ),
      };
    }

    function continueButton(): HTMLButtonElement | null {
      return document.getElementById('continue') as HTMLButtonElement | null;
    }

    function dialog(): HTMLElement | null {
      return document.querySelector('app-continue-dialog');
    }

    function box(): HTMLInputElement {
      return dialog()!.querySelector<HTMLInputElement>('input[type=checkbox]')!;
    }

    async function tickBox() {
      box().checked = true;
      box().dispatchEvent(new Event('change'));
      await settle();
    }

    function note(): HTMLTextAreaElement {
      return dialog()!.querySelector<HTMLTextAreaElement>('[data-field="note"]')!;
    }

    function submit(): HTMLButtonElement {
      return dialog()!.querySelector<HTMLButtonElement>('button[type=submit]')!;
    }

    /** The invoice with call B's wrong sum, continued despite it: to check, the doubt still marked. */
    function continued(details: Partial<NonNullable<InvoiceDetail['continued']>> = {}) {
      return {
        ...amounts(),
        status: 'ANALYSED' as const,
        continued: {
          by: BY,
          at: '2026-11-29T10:14:00Z',
          note: 'Rechnungssteller hat sich verrechnet, Gutschrift angefragt',
          doubts: [{ field: 'amounts.gross', doubt: 'NET_AND_TAX_ARE_NOT_GROSS' }],
          ...details,
        },
      };
    }

    async function asking() {
      const opened = await open(SUMMARY, ACCOUNTANT);
      await loaded(opened.http, doubtful());
      continueButton()!.focus();
      continueButton()!.click();
      await settle();
      return opened;
    }

    it('offers to continue an invoice that needs action for its reading, to members who may edit', async () => {
      const { http } = await open(SUMMARY, ACCOUNTANT);
      await loaded(http, doubtful());

      expect(text(continueButton()!)).toBe('◆ 1 doubt Analyse anyway');

      expect(continueButton()!.getAttribute('aria-haspopup')).toBe('dialog');
      // Before the check, which then needs no margin of its own.
      expect(continueButton()!.nextElementSibling?.id).toBe('check');
      expect(document.getElementById('check')!.className).not.toContain('ml-auto');
    });

    it('counts several doubts on the way past them', async () => {
      const { http } = await open(SUMMARY, ACCOUNTANT);
      const invoice = doubtful();
      await loaded(http, {
        ...invoice,
        openDoubts: [
          ...invoice.openDoubts,
          { field: 'amounts.net', doubt: 'NET_AND_TAX_ARE_NOT_GROSS' },
        ],
      });

      expect(text(continueButton()!)).toBe('◆ 2 doubts Analyse anyway');
    });

    // The backend names the doubts no one confirmed: once all are, nothing is left to continue for.
    it('offers no continuing again once every doubt is confirmed, and again for a new one', async () => {
      const { http } = await open(SUMMARY, ACCOUNTANT);
      await loaded(http, { ...continued(), status: 'ACTION_NEEDED' });
      expect(continueButton()).toBeNull();
      TestBed.resetTestingModule();

      const again = await open(SUMMARY, ACCOUNTANT);
      await loaded(again.http, {
        ...continued(),
        status: 'ACTION_NEEDED',
        openDoubts: [{ field: 'amounts.net', doubt: 'NET_AND_TAX_ARE_NOT_GROSS' }],
      });
      expect(continueButton()).not.toBeNull();
    });

    it('offers no continuing to a member who may only see', async () => {
      const { http } = await open(SUMMARY, VIEWER);
      await loaded(http, doubtful());

      expect(continueButton()).toBeNull();
    });

    it('offers no continuing on a checked invoice, nor on one with nothing to check', async () => {
      const { http } = await open(SUMMARY, ACCOUNTANT);
      await loaded(http, {
        ...amounts(),
        checked: { by: BY, at: '2026-11-24T10:00:00Z' },
      });
      expect(continueButton()).toBeNull();
      TestBed.resetTestingModule();

      const again = await open(SUMMARY, ACCOUNTANT);
      await loaded(again.http, detail());
      expect(continueButton()).toBeNull();
      expect(document.getElementById('check')!.className).toContain('ml-auto');
    });

    // A position's account is chosen, not read: its doubt is cleared by choosing one.
    it('offers no continuing when only accounts need a look', async () => {
      const invoice = positions();
      const { http } = await open(SUMMARY, ACCOUNTANT);
      await loaded(http, {
        ...invoice,
        status: 'ACTION_NEEDED',
        values: invoice.values.map((each) => ({ ...each, doubts: [], stops: [] })),
        accountAssignment: 'DONE',
        accounts: [
          {
            place: 0,
            account: '4930',
            bookingKey: '401',
            confidence: 50,
            reason: '',
            candidates: [],
            doubts: ['LOW_CONFIDENCE'],
            stops: stopsOf(['LOW_CONFIDENCE']),
            chosenByPerson: false,
          },
          {
            place: 1,
            account: '4930',
            bookingKey: '401',
            confidence: 50,
            reason: '',
            candidates: [],
            // A code stored before it was renamed stops, as the backend says (ADR 0063).
            doubts: ['A_CODE_SINCE_RENAMED'],
            stops: ['A_CODE_SINCE_RENAMED'],
            chosenByPerson: false,
          },
        ],
      });
      http.expectOne('/api/organizations/current/settings/chart').flush({ chart: 'SKR03' });
      await settle();
      http.expectOne('/api/organizations/current/charts/standards/SKR03/accounts').flush([]);
      await settle();

      expect(text(tab('check'))).toContain('◆');
      expect(continueButton()).toBeNull();
    });

    it('asks first, listing the open doubts by their value, with the box to tick and a note', async () => {
      const { http } = await asking();

      expect(text(dialog()!.querySelector('h2')!)).toBe('Analyse anyway?');
      expect(text(dialog()!)).toContain(
        'These doubts stay open. The accounts are sought all the same, and the invoice can be checked afterwards.',
      );
      expect(
        Array.from(dialog()!.querySelectorAll('#continue-dialog-doubts li')).map((each) =>
          text(each),
        ),
      ).toEqual(['◆ Amounts · Gross total']);
      expect(text(box().parentElement!)).toBe(
        'I compared these values with the document. They stand so on the document.',
      );
      expect(note().getAttribute('placeholder')).toBe(
        'Such as: the sender miscalculated, credit note requested',
      );
      expect(note().getAttribute('maxlength')).toBe('500');
      expect(text(dialog()!)).toContain('Note (optional)');
      // Focus starts on the box; the action looks disabled until it is ticked.
      expect(document.activeElement).toBe(box());
      expect(submit().getAttribute('aria-disabled')).toBe('true');
      http.expectNone(CONTINUE);
    });

    it('says why at the box when continued without ticking it, and sends nothing', async () => {
      const { http } = await asking();
      note().focus();

      submit().click();
      await settle();

      const error = document.getElementById('continue-dialog-box-error')!;
      expect(text(error)).toBe('Please confirm that you compared the values with the document.');
      expect(box().getAttribute('aria-invalid')).toBe('true');
      expect(box().getAttribute('aria-describedby')).toBe('continue-dialog-box-error');
      expect(document.activeElement).toBe(box());
      http.expectNone(CONTINUE);

      await tickBox();
      expect(document.getElementById('continue-dialog-box-error')).toBeNull();
      expect(submit().getAttribute('aria-disabled')).toBeNull();
    });

    it('counts the note near its limit', async () => {
      await asking();
      // The limit is said with the field from the start; the count is for the eye.
      const hint = document.getElementById(note().getAttribute('aria-describedby')!)!;
      expect(text(hint)).toBe('At most 500 characters.');

      note().value = 'a'.repeat(399);
      note().dispatchEvent(new Event('input'));
      await settle();
      expect(text(dialog()!)).not.toContain('of 500 characters');

      note().value = 'a'.repeat(420);
      note().dispatchEvent(new Event('input'));
      await settle();
      expect(text(dialog()!)).toContain('420 of 500 characters');
    });

    it('continues with the note, shows the invoice as it comes back and says so', async () => {
      const { http } = await asking();
      await tickBox();
      note().value = '  Rechnungssteller hat sich verrechnet, Gutschrift angefragt  ';
      note().dispatchEvent(new Event('input'));
      await settle();

      submit().click();
      await settle();
      // Busy while it is sent: a second press sends nothing more.
      expect(submit().getAttribute('aria-disabled')).toBe('true');
      submit().click();
      await settle();
      const request = http.expectOne({ url: CONTINUE, method: 'POST' });
      expect(request.request.body).toEqual({
        note: 'Rechnungssteller hat sich verrechnet, Gutschrift angefragt',
      });
      request.flush(continued());
      await settle();
      await settle();

      expect(dialog()).toBeNull();
      expect(text(window().querySelector('p[role=status].sr-only')!)).toBe(
        'Continued. The accounts are being sought.',
      );
      // To check now: nothing more to continue; focus where the button was, on the check.
      expect(continueButton()).toBeNull();
      expect(document.activeElement?.id).toBe('check');
      expect(text(window())).toContain('To check');
    });

    it('sends no note when none is given', async () => {
      const { http } = await asking();
      await tickBox();

      submit().click();
      await settle();

      expect(http.expectOne(CONTINUE).request.body).toEqual({ note: null });
    });

    it('says when the invoice has no doubts to confirm any more, and shows it as it now is', async () => {
      const { http } = await asking();
      await tickBox();
      submit().click();
      await settle();

      http.expectOne(CONTINUE).flush(null, { status: 422, statusText: 'Unprocessable' });
      await settle();
      http.expectOne(INVOICE).flush(detail());
      await settle();
      await settle();

      expect(text(dialog()!.querySelector('ui-alert')!)).toBe(
        'The invoice has no doubts any more that need confirming.',
      );
      expect(continueButton()).toBeNull();
    });

    it('says when the invoice was checked meanwhile, and shows it as it now is', async () => {
      const { http } = await asking();
      await tickBox();
      submit().click();
      await settle();

      http.expectOne(CONTINUE).flush(null, { status: 409, statusText: 'Conflict' });
      await settle();
      http
        .expectOne(INVOICE)
        .flush({ ...amounts(), checked: { by: BY, at: '2026-11-29T10:00:00Z' } });
      await settle();
      await settle();

      expect(text(dialog()!.querySelector('ui-alert')!)).toBe(
        'The invoice has been checked meanwhile.',
      );
      expect(continueButton()).toBeNull();
      // Closed, focus goes where the button that opened it was: it is gone.
      dialog()!.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click();
      await settle();
      await settle();
      expect(document.activeElement?.id).toBe('check');
    });

    it('loads the permissions again when continuing is no longer allowed, and closes the dialog', async () => {
      const { http } = await asking();
      await tickBox();
      submit().click();
      await settle();

      http.expectOne(CONTINUE).flush(null, { status: 403, statusText: 'Forbidden' });
      await settle();
      http
        .expectOne('/api/organizations')
        .flush([{ ...organization('org-1', 'Muster GmbH'), permissions: VIEWER }]);
      await settle();
      await settle();
      await settle();

      expect(dialog()).toBeNull();
      expect(text(window().querySelector('ui-toast')!)).toBe(
        'You may no longer change invoices in this organization.',
      );
      // The bar went with the right, the button that opened the dialog with it: focus waits on the tab.
      expect(continueButton()).toBeNull();
      expect(document.getElementById('check')).toBeNull();
      expect(document.activeElement?.id).toBe('tab-check');
    });

    it('says when continuing fails otherwise, and keeps the dialog to try again', async () => {
      const { http } = await asking();
      await tickBox();
      submit().click();
      await settle();

      http.expectOne(CONTINUE).flush(null, { status: 500, statusText: 'Server Error' });
      await settle();
      await settle();

      expect(text(dialog()!.querySelector('ui-alert')!)).toBe(
        'Something went wrong on our side. Please try again in a few minutes.',
      );
      expect(box().checked).toBe(true);
      expect(submit().getAttribute('aria-disabled')).toBeNull();
      http.expectNone(INVOICE);
    });

    it('sends nothing when cancelled, and goes back to the button', async () => {
      const { http } = await asking();

      Array.from(dialog()!.querySelectorAll('button'))
        .find((each) => text(each) === 'Cancel')!
        .click();
      await settle();
      await settle();

      expect(dialog()).toBeNull();
      http.expectNone(CONTINUE);
      expect(document.activeElement).toBe(continueButton());
    });

    it('says above the doubts who continued despite them, when, and the note', async () => {
      const { http } = await open(SUMMARY, ACCOUNTANT);
      await loaded(http, continued());
      tab('check').click();
      await settle();

      const banner = document.getElementById('continued')!;
      // In the time zone the app shows times in.
      expect(text(banner)).toMatch(
        /^Continued despite 1 doubt by Anna Neumann on Nov 29, 2026, \d{1,2}:14 [AP]M “Rechnungssteller hat sich verrechnet, Gutschrift angefragt”$/,
      );
      expect(banner.className).toContain('bg-info-surface');
      // Above the doubts, which keep their marks.
      expect(text(banner.nextElementSibling!)).toBe('Must be cleared · 1');
      expect(text(banner.nextElementSibling!.nextElementSibling!)).toContain(
        '◆ Amounts Gross total',
      );
    });

    it('says it without a note, with the count of several doubts, and a deleted account as such', async () => {
      const { http } = await open(SUMMARY, ACCOUNTANT);
      await loaded(
        http,
        continued({
          note: null,
          by: undefined as unknown as NonNullable<InvoiceDetail['continued']>['by'],
          doubts: [
            { field: 'amounts.gross', doubt: 'NET_AND_TAX_ARE_NOT_GROSS' },
            { field: 'amounts.net', doubt: 'NET_AND_TAX_ARE_NOT_GROSS' },
          ],
        }),
      );
      tab('check').click();
      await settle();

      expect(text(document.getElementById('continued')!)).toMatch(
        /^Continued despite 2 doubts by a deleted account on Nov 29, 2026, \d{1,2}:14 [AP]M$/,
      );
    });

    it('says nothing of continuing on an invoice no one continued', async () => {
      const { http } = await open(SUMMARY, ACCOUNTANT);
      await loaded(http, doubtful());

      expect(document.getElementById('continued')).toBeNull();
    });
  });

  describe('the tabs', () => {
    it('opens on the values when nothing is to check, and moves between the tabs with the arrows', async () => {
      const { http } = await open();
      const invoice = { ...positions(), status: 'ANALYSED' as const };
      invoice.values = invoice.values.map((each) => ({ ...each, doubts: [], stops: [] }));
      await loaded(http, invoice);

      expect(Array.from(window().querySelectorAll('[role=tab]')).map((each) => text(each))).toEqual(
        ['Check', 'Values', 'Positions 2', 'Depreciation', 'History'],
      );
      expect(tab('values').getAttribute('aria-selected')).toBe('true');
      expect(tab('values').tabIndex).toBe(0);
      expect(tab('check').tabIndex).toBe(-1);
      expect(window().querySelector('[role=tabpanel]')!.getAttribute('aria-labelledby')).toBe(
        'tab-values',
      );
      expect(document.getElementById('value-position-0')).toBeNull();

      tab('values').dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
      );
      await settle();
      expect(tab('positions').getAttribute('aria-selected')).toBe('true');
      expect(document.activeElement?.id).toBe('tab-positions');
      // The positions are the tab's whole content.
      expect(document.getElementById('value-position-0')).not.toBeNull();
      expect(document.getElementById('head-identity')).toBeNull();
      tab('positions').dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
      );
      await settle();
      expect(document.activeElement?.id).toBe('tab-afa');

      tab('positions').dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
      await settle();
      expect(document.activeElement?.id).toBe('tab-history');
      tab('history').dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
      );
      await settle();
      expect(document.activeElement?.id).toBe('tab-check');
      tab('check').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
      await settle();
      expect(document.activeElement?.id).toBe('tab-history');
      tab('history').dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
      await settle();
      expect(document.activeElement?.id).toBe('tab-check');
      // Other keys are the page's, as Tab out of the list.
      const other = new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true });
      tab('check').dispatchEvent(other);
      await settle();
      expect(other.defaultPrevented).toBe(false);
      expect(tab('check').getAttribute('aria-selected')).toBe('true');
    });

    // The panel scrolls under the tabs: its scrollbar starts below them, and they stay in view.
    it('keeps the tabs above the part that scrolls', async () => {
      const { http } = await open();
      await loaded(http, positions());

      const list = window().querySelector('[role=tablist]')!;
      const panel = window().querySelector('[role=tabpanel]')!;
      expect(panel.className).toContain('md:overflow-y-auto');
      expect(panel.contains(list)).toBe(false);
      // On wide screens the panel scrolls; on a phone the window scrolls as a whole.
      expect(list.closest('.md\\:overflow-y-auto')).toBeNull();
      expect(panel.matches('.md\\:overflow-y-auto')).toBe(true);
      // Its own row of the column, which does not shrink; the panel takes the rest.
      expect(list.parentElement).toBe(panel.parentElement);
      expect(list.className).toContain('shrink-0');
      expect(list.className).not.toContain('-top-5');
      expect(panel.className).toContain('flex-1');
    });

    // All five, with their counts in German, fit the column in one line; narrower, as on a phone or
    // zoomed in, they wrap: none is out of sight with nothing to say it is there.
    it('wraps the tabs where they do not fit, rather than scrolling them', async () => {
      const { http } = await open();
      await loaded(http, positions());

      const list = window().querySelector<HTMLElement>('[role=tablist]')!;
      expect(list.className).toContain('flex-wrap');
      expect(list.className).not.toContain('overflow-x-auto');
      expect(list.className).not.toContain('[scrollbar-width:none]');
    });

    it('says the doubts on the tabs in words, and the number of positions as it is', async () => {
      const { http } = await open();
      await loaded(http, positions());

      for (const key of ['check', 'values']) {
        const count = tab(key).querySelector('.font-mono')!;
        // The mark and the bare number for the eye; to a screen reader, what the number counts.
        const shown = count.querySelector('[aria-hidden=true]')!;
        const said = count.querySelector('.sr-only')!;
        expect(text(shown)).toMatch(/^◆ \d+$/);
        expect(text(said)).toBe(`${text(shown).slice(2)} to check`);
        expect(
          Array.from(count.childNodes).filter(
            (node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim(),
          ),
        ).toEqual([]);
      }
      expect(text(tab('positions'))).toBe('Positions 2');
      expect(tab('positions').querySelector('[aria-hidden=true], .sr-only')).toBeNull();
    });

    it('shows that depreciation follows, on a tab of its own', async () => {
      const { http } = await open();
      await loaded(http, positions());

      tab('afa').click();
      await settle();

      expect(tab('afa').getAttribute('aria-selected')).toBe('true');
      const empty = document.getElementById('afa-empty')!;
      expect(text(empty)).toBe(
        'Depreciation follows The positions written off over several years will show here, with their useful life.',
      );
      // A neutral picture, no colour of a tone.
      expect(empty.querySelector('ui-icon')).not.toBeNull();
      expect(empty.innerHTML).not.toMatch(/attention|danger|success|info-/);
      expect(window().querySelector('[role=tabpanel]')!.id).toBe('panel-afa');
    });

    it('says there is nothing to check, or that the invoice is checked', async () => {
      const first = await open();
      await loaded(first.http);
      tab('check').click();
      await settle();
      expect(text(window().querySelector('[role=tabpanel]')!)).toBe(
        '✓ Nothing open. You can mark the invoice as checked.',
      );
      TestBed.resetTestingModule();
      document.querySelectorAll('.cdk-overlay-container').forEach((each) => each.remove());

      const second = await open();
      await loaded(
        second.http,
        detail({
          checked: { by: { firstName: 'Anna', lastName: 'Neumann' }, at: '2026-11-24T10:00:00Z' },
        }),
      );
      tab('check').click();
      await settle();
      expect(text(window().querySelector('[role=tabpanel]')!)).toContain(
        '✓ The invoice is checked.',
      );
    });

    it('lists what people did, the latest first, with who, when and why', async () => {
      // In the time zone the app shows times in, not the machine's.
      TestBed.overrideProvider(DATE_PIPE_DEFAULT_OPTIONS, { useValue: { timezone: 'UTC' } });
      const { http } = await open();
      await loaded(
        http,
        detail({
          checked: { by: {}, at: '2026-11-26T10:00:00Z' },
          changes: [
            {
              field: 'identity.invoiceNumber',
              changedAt: '2026-11-24T10:00:00Z',
              changedBy: { firstName: 'Ben', lastName: 'Kraus' },
              reason: 'WRONGLY_READ',
              enteredByHand: false,
            },
            {
              field: 'positions[1].quantity',
              changedAt: '2026-11-25T10:00:00Z',
              changedBy: {},
              reason: 'OTHER',
              reasonText: 'Lieferschein geprüft',
              enteredByHand: false,
            },
            {
              field: 'sender.name',
              changedAt: '2026-11-23T10:00:00Z',
              changedBy: { firstName: 'Ben', lastName: 'Kraus' },
              enteredByHand: true,
            },
            {
              field: 'notes.internal',
              changedAt: '2026-11-22T10:00:00Z',
              changedBy: { firstName: 'Ben', lastName: 'Kraus' },
              reason: 'OTHER',
              enteredByHand: false,
            },
          ],
        }),
      );

      tab('history').click();
      await settle();
      expect(
        Array.from(window().querySelectorAll('[role=tabpanel] li')).map((each) => text(each)),
      ).toEqual([
        'Marked as checked a deleted account · 11/26/26, 10:00 AM',
        'Position 2 changed a deleted account · 11/25/26, 10:00 AM · Lieferschein geprüft',
        'Identity · Invoice number changed Ben Kraus · 11/24/26, 10:00 AM · Wrongly read',
        'Sender · Name entered by hand Ben Kraus · 11/23/26, 10:00 AM',
        // A field the window no longer shows keeps its own name.
        'notes.internal changed Ben Kraus · 11/22/26, 10:00 AM · Other reason',
      ]);
    });

    it('says when no person has done anything yet', async () => {
      const { http } = await open();
      await loaded(http);

      tab('history').click();
      await settle();
      expect(text(window().querySelector('[role=tabpanel]')!)).toBe(
        'No person has changed or checked this invoice yet.',
      );
    });
  });
});
