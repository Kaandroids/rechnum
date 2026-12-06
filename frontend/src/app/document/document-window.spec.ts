import { Dialog } from '@angular/cdk/dialog';
import { WritableSignal } from '@angular/core';
import { DATE_PIPE_DEFAULT_OPTIONS } from '@angular/common';
import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { DocumentSummary, Permission, AnalysisResult, InvoiceDetail } from '../api';
import { accessToken, authPageProviders, settle, signIn } from '../auth/testing';
import { Organizations } from '../organization/organizations';
import { ACCOUNTANT, answerSelection, organization, OWNER, VIEWER } from '../organization/testing';
import { openDocumentWindow } from './document-window';
import { OpenedPdf, PdfRenderer } from './pdf-renderer';

const DOCUMENTS = '/api/organizations/current/documents';

function summary(id: string, fileName: string, details: Partial<DocumentSummary> = {}) {
  return {
    id,
    fileName,
    size: 182_000,
    sha256: '9f2c41e8' + '0'.repeat(48) + 'b07d33a1',
    uploadedBy: { firstName: 'Tobias', lastName: 'Weber', email: null },
    uploadedAt: '2026-11-15T17:03:00Z',
    state: 'RECEIVED',
    duplicateOf: null,
    discardedAt: null,
    invoiceChecked: false,
    ...details,
  } satisfies DocumentSummary;
}

const LONG_NAME =
  'Eingangsrechnung_Generalunternehmer_Baustelle_Musterstraße_123_Abschlagszahlung_Nr_7_von_12_November_2026.pdf';

/** The analysis of a document that repeats the invoice of doc-1. */
const REPEATS: AnalysisResult = {
  documentId: 'doc-1',
  state: 'REPEATS_INVOICE',
  invoiceId: 'inv-1',
  number: 'RE-2026-11-4711',
  repeatsGone: false,
  repeatsDocumentId: 'doc-1',
};

const INVOICES = '/api/organizations/current/invoices';

const COPY = summary('doc-3', 'RE-2026-11-4711 (1).pdf', {
  state: 'NEEDS_ATTENTION',
  duplicateOf: 'doc-1',
});
const ORIGINAL = summary('doc-1', 'RE-2026-11-4711.pdf', {
  uploadedBy: { firstName: 'Anna', lastName: 'Neumann', email: null },
  uploadedAt: '2026-11-16T09:12:00Z',
});

/** Draws nothing: PDF.js needs a real browser. Counts what it was asked to draw. */
class FakeRenderer {
  readonly drawn: number[] = [];
  readonly widths: number[] = [];
  failing = false;
  failingPage: number | null = null;

  async open(): Promise<OpenedPdf> {
    if (this.failing) {
      throw new Error('Invalid PDF structure');
    }
    return {
      pageCount: 2,
      draw: async (page, _canvas, width) => {
        if (page === this.failingPage) {
          throw new Error('Bad page');
        }
        this.drawn.push(page);
        this.widths.push(width);
      },
      pageWidth: async () => 794,
      close: () => undefined,
    };
  }
}

describe('DocumentWindow', () => {
  let renderer: FakeRenderer;

  afterEach(() => {
    document.querySelectorAll('.cdk-overlay-container').forEach((each) => each.remove());
  });

  async function open(
    document: DocumentSummary,
    permissions: Permission[] = OWNER,
    analysis?: AnalysisResult,
  ) {
    renderer = new FakeRenderer();
    TestBed.configureTestingModule({
      providers: [
        ...authPageProviders,
        { provide: PdfRenderer, useValue: renderer },
        { provide: DATE_PIPE_DEFAULT_OPTIONS, useValue: { timezone: 'UTC' } },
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
    // As the inbox opens it, with its overlay's settings.
    const ref = openDocumentWindow(TestBed.inject(Dialog), document, analysis);
    const closed = firstValueFrom(ref.closed);
    await settle();
    return { http, closed, window: ref.componentInstance! };
  }

  function window(): HTMLElement {
    return document.querySelector('app-document-window')!;
  }

  // Each piece of text on its own, as it is read: a label and its value are two.
  function text(): string {
    const walker = document.createTreeWalker(window(), NodeFilter.SHOW_TEXT);
    const pieces: string[] = [];
    while (walker.nextNode()) {
      pieces.push(walker.currentNode.textContent ?? '');
    }
    return pieces.join(' ').replace(/\s+/g, ' ');
  }

  function button(label: string): HTMLButtonElement | undefined {
    return Array.from(window().querySelectorAll('button')).find(
      (each) => each.textContent?.replace(/\s+/g, ' ').trim() === label,
    );
  }

  function file(http: HttpTestingController, id: string) {
    http.expectOne(`${DOCUMENTS}/${id}/file`).flush(new Blob(['%PDF-1.7']), {
      headers: { 'Content-Disposition': `attachment; filename="${id}.pdf"` },
    });
  }

  it('draws every page of the document and says what is known about it', async () => {
    const { http } = await open(ORIGINAL);
    expect(text()).toContain('Loading the document…');

    file(http, 'doc-1');
    await settle();
    await settle();

    expect(window().querySelectorAll('canvas').length).toBe(2);
    expect(renderer.drawn).toEqual([1, 2]);
    const page = window().querySelector('canvas')!;
    expect(page.getAttribute('aria-label')).toBe('Page 1 of 2');
    // A page is an image: the way to its text is said too.
    expect(document.getElementById(page.getAttribute('aria-describedby')!)?.textContent).toContain(
      'Download the original to read its text.',
    );
    expect(text()).toContain('Received PDF · 182 KB · 2 pages');
    expect(text()).toContain(
      'Archive Uploaded by Anna Neumann On 11/16/2026, 09:12 AM File RE-2026-11-4711.pdf Size 182 KB · 2 pages',
    );
    expect(text()).toContain('The original stays archived unchanged.');
    // The checksum is behind its button, not in the list.
    expect(window().querySelector('aside')!.textContent).not.toContain('9f2c41e8');
    // Without an analysis, as the inbox shows no line then, nothing is said about a result.
    expect(text()).not.toContain('Recognised from it');
    // The file's actions in the header, the trash last before closing; no bar without a decision.
    const header = window().firstElementChild!;
    expect(
      Array.from(header.querySelectorAll('button'))
        .filter((each) => !each.closest('ui-popover'))
        .map((each) => each.getAttribute('aria-label') ?? each.textContent?.trim()),
    ).toEqual(['Checksum', 'Download the original', 'Put in the trash', 'Close']);
    expect(window().querySelector('[role="group"][aria-label="Decisions"]')).toBeNull();
    expect(button('Restore')).toBeUndefined();
    // The details scroll on their own: the keyboard reaches them to scroll.
    expect(window().querySelector('aside')!.getAttribute('tabindex')).toBe('0');
  });

  // A document the analysis did not take as an invoice says so, with what it took it for.
  it('says why a document needs action, with the kind the analysis read', async () => {
    const { http } = await open({ ...ORIGINAL, actionReason: 'NOT_AN_INVOICE' });
    file(http, 'doc-1');
    http
      .expectOne((request) => request.url === `${DOCUMENTS}/analysis`)
      .flush([{ documentId: 'doc-1', state: 'NOT_AN_INVOICE', kind: 'LIEFERSCHEIN' }]);
    await settle();
    await settle();

    expect(text()).toContain('Action needed PDF');
    expect(text()).toContain('Action needed Not an invoice: Delivery note');
    expect(text()).not.toContain('Possibly a duplicate');
  });

  it('says why a file of several documents needs action, without asking the analysis', async () => {
    const { http } = await open({ ...ORIGINAL, actionReason: 'SEVERAL_DOCUMENTS' });
    file(http, 'doc-1');
    await settle();
    await settle();

    expect(text()).toContain(
      'Action needed Several documents in one file: please upload them one by one',
    );
    http.expectNone((request) => request.url === `${DOCUMENTS}/analysis`);
  });

  // #343: listed as a duplicate, naming the invoice it repeats when the inbox gave its analysis.
  it('says a document repeats an invoice, naming it when its analysis is given', async () => {
    const repeats = { ...ORIGINAL, actionReason: 'REPEATS_INVOICE' as const };
    const { http } = await open(repeats, OWNER, {
      documentId: 'doc-1',
      state: 'REPEATS_INVOICE',
      invoiceId: 'inv-1',
      number: 'RE-2026-11-4711',
      repeatsGone: false,
    });
    file(http, 'doc-1');
    await settle();
    await settle();

    expect(text()).toContain('Duplicate PDF');
    expect(text()).toContain(
      'Action needed The same invoice as RE-2026-11-4711, which is here already',
    );
  });

  it('asks for the invoice a document repeats when not given, and says the reason until then', async () => {
    const { http } = await open({ ...ORIGINAL, actionReason: 'REPEATS_INVOICE' });
    file(http, 'doc-1');
    await settle();
    expect(text()).toContain(
      'Action needed This invoice is here already: the same sender, number and date',
    );

    http.expectOne((request) => request.url === `${DOCUMENTS}/analysis`).flush([REPEATS]);
    await settle();

    expect(text()).toContain('Duplicate PDF');
    expect(text()).toContain(
      'Action needed The same invoice as RE-2026-11-4711, which is here already',
    );
    expect(button('Compare with the original')).toBeTruthy();
  });

  // #343: the same invoice in another file is compared with the document of the invoice it repeats.
  it('compares a document with the invoice it repeats, with its own decisions only', async () => {
    const { http } = await open(
      { ...COPY, state: 'RECEIVED', duplicateOf: null, actionReason: 'REPEATS_INVOICE' },
      OWNER,
      {
        ...REPEATS,
        documentId: 'doc-3',
      },
    );
    file(http, 'doc-3');
    await settle();

    button('Compare with the original')!.click();
    await settle();
    http.expectOne(`${DOCUMENTS}/doc-1`).flush(ORIGINAL);
    file(http, 'doc-1');
    await settle();
    await settle();

    expect(window().querySelector('#comparison')).not.toBeNull();
    // Said to open a question, as outside the comparison.
    expect(button('Take as an invoice')!.getAttribute('aria-haspopup')).toBe('dialog');
    expect(button('Put the new file in the trash')).toBeTruthy();
    expect(button('Keep the new file')).toBeUndefined();
    // The invoice it repeats is decided on in its own window.
    await existing('Open the existing file');
    expect(menuItems()).toEqual(['Open the existing file']);
  });

  // Decided on in its own window: what the analysis says of it is read anew afterwards.
  it('reads the repeat anew after the existing file changed in its own window', async () => {
    const repeating = {
      ...COPY,
      state: 'RECEIVED' as const,
      duplicateOf: null,
      actionReason: 'REPEATS_INVOICE' as const,
    };
    const { http } = await open(repeating, OWNER, { ...REPEATS, documentId: 'doc-3' });
    file(http, 'doc-3');
    await settle();
    button('Compare with the original')!.click();
    await settle();
    http.expectOne(`${DOCUMENTS}/doc-1`).flush(ORIGINAL);
    file(http, 'doc-1');
    await settle();
    await settle();

    (await existing('Open the existing file'))!.click();
    await settle();
    file(http, 'doc-1');
    await settle();
    const windows = document.querySelectorAll('app-document-window');
    const inner = windows[windows.length - 1] as HTMLElement;
    Array.from(inner.querySelectorAll('button'))
      .find((each) => each.textContent?.trim() === 'Put in the trash')!
      .click();
    await settle();
    http
      .expectOne({ url: `${DOCUMENTS}/doc-1/discard`, method: 'POST' })
      .flush({ ...ORIGINAL, discardedAt: '2026-11-24T10:00:00Z' });
    await settle();
    await settle();

    http
      .expectOne((request) => request.url === `${DOCUMENTS}/analysis`)
      .flush([{ ...REPEATS, documentId: 'doc-3', repeatsGone: true }]);
    await settle();

    // The question says so: taken now, it is booked instead, not twice.
    button('Take as an invoice')!.click();
    await settle();
    expect(document.querySelector('[role="alertdialog"]')!.textContent).toContain(
      'which is in the trash. Take it if it is to be booked instead.',
    );
  });

  // The document stays stopped: not "a document of its own" as a copy becomes.
  it('closes saying so when the existing file is deleted for good from its own window', async () => {
    const repeating = {
      ...COPY,
      state: 'RECEIVED' as const,
      duplicateOf: null,
      actionReason: 'REPEATS_INVOICE' as const,
    };
    const { http, closed } = await open(repeating, OWNER, { ...REPEATS, documentId: 'doc-3' });
    file(http, 'doc-3');
    await settle();
    button('Compare with the original')!.click();
    await settle();
    const trashed = { ...ORIGINAL, discardedAt: '2026-11-24T10:00:00Z' };
    http.expectOne(`${DOCUMENTS}/doc-1`).flush(trashed);
    file(http, 'doc-1');
    await settle();
    await settle();

    (await existing('Open the existing file'))!.click();
    await settle();
    file(http, 'doc-1');
    await settle();
    const windows = document.querySelectorAll('app-document-window');
    const inner = windows[windows.length - 1] as HTMLElement;
    Array.from(inner.querySelectorAll('button'))
      .find((each) => each.textContent?.trim() === 'Delete for good…')!
      .click();
    await settle();
    const dialog = document.querySelector('[role="alertdialog"]') as HTMLElement;
    dialog.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
    await settle();
    Array.from(dialog.querySelectorAll('button'))
      .find((each) => each.textContent?.trim() === 'Delete for good')!
      .click();
    await settle();
    http
      .expectOne({ url: `${DOCUMENTS}/doc-1`, method: 'DELETE' })
      .flush(null, { status: 204, statusText: 'No Content' });

    expect(await closed).toEqual({
      notice:
        '“RE-2026-11-4711.pdf” was deleted for good. The audit log notes that the file existed.',
      document: repeating,
    });
  });

  it('offers no comparison once the invoice it repeats is deleted for good', async () => {
    const { http } = await open({ ...ORIGINAL, actionReason: 'REPEATS_INVOICE' }, OWNER, {
      documentId: 'doc-1',
      state: 'REPEATS_INVOICE',
      repeatsGone: true,
    });
    file(http, 'doc-1');
    await settle();

    expect(button('Compare with the original')).toBeUndefined();
  });

  // #348, ADR 0049: the invoice the analysis cannot read is entered by hand.
  describe('entering an invoice by hand', () => {
    const LOCKED: AnalysisResult = {
      documentId: 'doc-1',
      state: 'CANNOT_BE_ANALYSED',
      reason: 'ENCRYPTED',
    };

    function field(name: string): HTMLInputElement {
      return window().querySelector<HTMLInputElement>(`[data-field="${name}"]`)!;
    }

    function typeInto(name: string, text: string): void {
      field(name).value = text;
      field(name).dispatchEvent(new Event('input'));
    }

    it('asks for what is needed, then enters it and hands the list what changed', async () => {
      const { http, closed } = await open(ORIGINAL, OWNER, LOCKED);
      file(http, 'doc-1');
      await settle();
      expect(text()).toContain('Cannot be analysed: the file is protected by a password.');
      expect(text()).toContain('You can enter the invoice by hand.');
      expect(button('Put in the trash')).toBeTruthy();

      button('Enter by hand')!.click();
      await settle();
      await settle();
      expect(text()).toContain('Values marked * are needed.');
      expect(document.activeElement).toBe(field('identity.invoiceNumber'));
      expect(button('Put in the trash')).toBeUndefined();

      button('Save')!.click();
      await settle();
      await settle();
      expect(text()).toContain('Please enter the invoice number.');
      expect(text()).toContain('Please enter the sender');
      http.expectNone(INVOICES);

      typeInto('identity.invoiceNumber', ' RE-2026-11-4711 ');
      typeInto('identity.invoiceDate', '16.11.2026');
      typeInto('sender.name', 'Kaiser Bürobedarf GmbH');
      button('Save')!.click();
      await settle();
      const request = http.expectOne({ url: INVOICES, method: 'POST' });
      expect(request.request.body).toEqual({
        documentId: 'doc-1',
        values: {
          'identity.invoiceNumber': 'RE-2026-11-4711',
          'identity.invoiceDate': '16.11.2026',
          'sender.name': 'Kaiser Bürobedarf GmbH',
        },
      });
      request.flush({});

      expect(await closed).toEqual({
        notice: '“RE-2026-11-4711.pdf” has its invoice now.',
        document: { ...ORIGINAL, actionReason: null },
      });
    });

    // Call B's values too (ADR 0050): the amounts typed, the payment method chosen.
    it('enters the amounts and the payment method with the invoice', async () => {
      const { http } = await open(ORIGINAL, OWNER, LOCKED);
      file(http, 'doc-1');
      await settle();
      button('Enter by hand')!.click();
      await settle();
      await settle();

      typeInto('identity.invoiceNumber', 'RE-2026-11-4711');
      typeInto('identity.invoiceDate', '16.11.2026');
      (document.getElementById('entry-head-sender') as HTMLButtonElement).click();
      await settle();
      typeInto('sender.name', 'Kaiser Bürobedarf GmbH');
      (document.getElementById('entry-head-amounts') as HTMLButtonElement).click();
      (document.getElementById('entry-head-payment') as HTMLButtonElement).click();
      await settle();
      typeInto('amounts.gross', '119,00');
      // How to type an amount and a rate, as for a date.
      expect(text()).toContain('Such as 1.234,56');
      expect(text()).toContain('Such as 19 %');
      const method = window().querySelector<HTMLSelectElement>('[data-field="payment.method"]')!;
      expect(Array.from(method.options, (option) => option.text.trim())).toEqual([
        'not on the document',
        'Transfer',
        'Direct debit',
        'Card',
        'Cash',
        'PayPal',
        'Other',
      ]);
      method.value = 'CARD';
      method.dispatchEvent(new Event('change'));
      // A rate is chosen, or another typed beside the list (#526); one that is none is said there.
      const rate = window().querySelector<HTMLSelectElement>(
        '[data-field="amounts.rates[0].rate"]',
      )!;
      rate.value = 'other';
      rate.dispatchEvent(new Event('change'));
      await settle();
      const own = () =>
        window().querySelector<HTMLInputElement>('[data-field="amounts.rates[0].rate-own"]')!;
      own().value = 'siebzehn';
      own().dispatchEvent(new Event('input'));
      await settle();
      button('Save')!.click();
      await settle();
      http.expectNone({ url: INVOICES, method: 'POST' });
      expect(text()).toContain('Please give the rate in percent, such as 17 or 5,5.');
      expect(document.activeElement).toBe(own());
      own().value = '17';
      own().dispatchEvent(new Event('input'));
      await settle();
      button('Save')!.click();
      await settle();

      expect(http.expectOne({ url: INVOICES, method: 'POST' }).request.body.values).toEqual({
        'identity.invoiceNumber': 'RE-2026-11-4711',
        'identity.invoiceDate': '16.11.2026',
        'sender.name': 'Kaiser Bürobedarf GmbH',
        'amounts.rates[0].rate': '17 %',
        'amounts.gross': '119,00',
        'payment.method': 'CARD',
        // The euro shown beside the amount goes with it, as nothing else says the currency (#527).
        'amounts.currency': 'EUR',
      });
    });

    // The currency first, chosen once for every amount; an amount a number in it, one that is none
    // said at its field before anything is sent (#527).
    it('takes the amounts as numbers in the currency chosen first', async () => {
      const { http } = await open(ORIGINAL, OWNER, LOCKED);
      file(http, 'doc-1');
      await settle();
      button('Enter by hand')!.click();
      await settle();
      await settle();
      typeInto('identity.invoiceNumber', 'RE-2026-11-4711');
      typeInto('identity.invoiceDate', '16.11.2026');
      (document.getElementById('entry-head-sender') as HTMLButtonElement).click();
      await settle();
      typeInto('sender.name', 'Kaiser Bürobedarf GmbH');
      (document.getElementById('entry-head-amounts') as HTMLButtonElement).click();
      await settle();
      const currency = window().querySelector<HTMLSelectElement>(
        '[data-field="amounts.currency"]',
      )!;
      const gross = window().querySelector<HTMLInputElement>('[data-field="amounts.gross"]')!;
      const sign = () => gross.parentElement!.querySelector('span')!.textContent!.trim();

      expect(currency.closest('fieldset')!.querySelector('[data-field]')).toBe(currency);
      // The euro until another is chosen: no "not on the document" for an invoice typed in.
      expect(currency.value).toBe('EUR');
      expect(Array.from(currency.options, (option) => option.value)).not.toContain('');
      expect(sign()).toBe('€');
      currency.value = 'CHF';
      currency.dispatchEvent(new Event('change'));
      await settle();
      expect(sign()).toBe('CHF');
      // Said with its label to a screen reader, which the sign beside it is hidden from.
      expect(
        window().querySelector(`label[for="${gross.id}"]`)!.textContent!.replace(/\s+/g, ' '),
      ).toContain(', in Swiss franc');

      typeInto('amounts.gross', '119,00 CHF');
      // Typed after it but above it on the form: the one focused first is the one seen first.
      typeInto('amounts.net', 'hundert');
      button('Save')!.click();
      await settle();
      http.expectNone({ url: INVOICES, method: 'POST' });
      expect(text()).toContain('Please give the amount as a number, such as 1.234,56.');
      expect(document.activeElement).toBe(window().querySelector('[data-field="amounts.net"]'));

      typeInto('amounts.net', '');
      typeInto('amounts.gross', '1.119,00');
      button('Save')!.click();
      await settle();
      expect(http.expectOne({ url: INVOICES, method: 'POST' }).request.body.values).toEqual({
        'identity.invoiceNumber': 'RE-2026-11-4711',
        'identity.invoiceDate': '16.11.2026',
        'sender.name': 'Kaiser Bürobedarf GmbH',
        'amounts.currency': 'CHF',
        'amounts.gross': '1.119,00',
      });
    });

    // Grouped as the edit form: the identity open, the others to open; a needed value in a closed
    // group opens it when saving.
    it('opens the identity only, and a group with a needed value missing on saving', async () => {
      const { http } = await open(ORIGINAL, OWNER, LOCKED);
      file(http, 'doc-1');
      await settle();
      button('Enter by hand')!.click();
      await settle();

      expect(button('Identity')!.getAttribute('aria-expanded')).toBe('true');
      expect(button('Sender')!.getAttribute('aria-expanded')).toBe('false');
      expect(button('Recipient')!.getAttribute('aria-expanded')).toBe('false');
      expect(field('sender.name')).toBeNull();

      typeInto('identity.invoiceNumber', 'RE-1');
      typeInto('identity.invoiceDate', '16.11.2026');
      button('Save')!.click();
      await settle();
      await settle();

      expect(button('Sender')!.getAttribute('aria-expanded')).toBe('true');
      expect(document.activeElement).toBe(field('sender.name'));
      expect(text()).toContain('Please enter the sender');
    });

    // Esc leaves the form, as in the edit form, and not the window with what was typed.
    it('leaves only the form on Esc', async () => {
      const { http } = await open(ORIGINAL, OWNER, LOCKED);
      file(http, 'doc-1');
      await settle();
      button('Enter by hand')!.click();
      await settle();

      field('identity.invoiceNumber').dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true }),
      );
      await settle();
      await settle();

      expect(window()).not.toBeNull();
      expect(document.activeElement?.id).toBe('enter-by-hand');
    });

    it('says which values are needed, to screen readers too, and how a date is written', async () => {
      const { http } = await open(ORIGINAL, OWNER, LOCKED);
      file(http, 'doc-1');
      await settle();
      button('Enter by hand')!.click();
      await settle();

      expect(field('identity.invoiceNumber').getAttribute('aria-required')).toBe('true');
      expect(field('identity.orderNumber').getAttribute('aria-required')).toBeNull();
      // Digits typed or a day picked (#419).
      expect(text()).toContain('Digits only, such as 16112026');
      const calendar = (label: string) =>
        window().querySelector(`button[aria-label="Open the calendar: ${label}"]`);
      expect(calendar('Invoice date')).not.toBeNull();
      expect(calendar('Customer number')).toBeNull();
      // Room under a focused field for the bar that sticks to the bottom on a phone.
      expect(window().classList).toContain('max-md:scroll-pb-24');
    });

    it('goes back to the decisions on cancel, dropping what was typed', async () => {
      const { http } = await open(ORIGINAL, OWNER, LOCKED);
      file(http, 'doc-1');
      await settle();
      button('Enter by hand')!.click();
      await settle();
      typeInto('identity.invoiceNumber', 'RE-1');

      button('Cancel')!.click();
      await settle();
      await settle();

      expect(document.activeElement?.id).toBe('enter-by-hand');
      button('Enter by hand')!.click();
      await settle();
      expect(field('identity.invoiceNumber').value).toBe('');
    });

    // ADR 0047: not a second copy of an invoice the organization has; the form stays to correct it.
    it('says at the form when the organization has this invoice already', async () => {
      const { http, window: component } = await open(ORIGINAL, OWNER, LOCKED);
      file(http, 'doc-1');
      await settle();
      button('Enter by hand')!.click();
      await settle();
      typeInto('identity.invoiceNumber', 'RE-1');
      typeInto('identity.invoiceDate', '16.11.2026');
      button('Sender')!.click();
      await settle();
      typeInto('sender.name', 'Kaiser');

      button('Save')!.click();
      await settle();
      http.expectOne(INVOICES).flush(null, { status: 422, statusText: 'Unprocessable Content' });
      await settle();
      await settle();

      expect(text()).toContain('This invoice is here already: the same sender, number and date.');
      expect(document.activeElement?.id).toBe('entry-repeats');
      expect(field('identity.invoiceNumber').value).toBe('RE-1');
      // What was typed is not lost to a click beside the window.
      expect((component as unknown as { ref: { disableClose: boolean } }).ref.disableClose).toBe(
        true,
      );
    });

    it('says when saving failed, and keeps the form', async () => {
      const { http } = await open(ORIGINAL, OWNER, LOCKED);
      file(http, 'doc-1');
      await settle();
      button('Enter by hand')!.click();
      await settle();
      typeInto('identity.invoiceNumber', 'RE-1');
      typeInto('identity.invoiceDate', '16.11.2026');
      button('Sender')!.click();
      await settle();
      typeInto('sender.name', 'Kaiser');

      button('Save')!.click();
      await settle();
      http.expectOne(INVOICES).flush(null, { status: 500, statusText: 'Server Error' });
      await settle();
      await settle();

      expect(window().querySelector('#window-message')!.textContent?.trim()).toBeTruthy();
      expect(field('identity.invoiceNumber').value).toBe('RE-1');
    });

    it('offers it for a failed analysis and several documents, not to members who may only see', async () => {
      const failed = await open(ORIGINAL, OWNER, { documentId: 'doc-1', state: 'FAILED' });
      file(failed.http, 'doc-1');
      await settle();
      expect(button('Enter by hand')).toBeTruthy();
      TestBed.resetTestingModule();
      document.querySelectorAll('.cdk-overlay-container').forEach((each) => each.remove());

      const several = await open({ ...ORIGINAL, actionReason: 'SEVERAL_DOCUMENTS' });
      file(several.http, 'doc-1');
      await settle();
      expect(button('Enter by hand')).toBeTruthy();
      TestBed.resetTestingModule();
      document.querySelectorAll('.cdk-overlay-container').forEach((each) => each.remove());

      const viewer = await open(ORIGINAL, VIEWER, LOCKED);
      file(viewer.http, 'doc-1');
      await settle();
      expect(button('Enter by hand')).toBeUndefined();
      expect(text()).not.toContain('You can enter the invoice by hand.');
    });
  });

  // #348, ADR 0048: a person says a document the analysis stopped is an invoice all the same.
  describe('taking a stopped document as an invoice', () => {
    function dialog(): HTMLElement {
      return document.querySelector('[role="alertdialog"]') as HTMLElement;
    }

    function inDialog(label: string): HTMLButtonElement {
      return Array.from(dialog().querySelectorAll('button')).find(
        (each) => each.textContent?.trim() === label,
      )!;
    }

    it('asks first, then takes it and hands the list what changed', async () => {
      const stopped = { ...ORIGINAL, actionReason: 'NOT_AN_INVOICE' as const };
      const { http, closed } = await open(stopped, OWNER, {
        documentId: 'doc-1',
        state: 'NOT_AN_INVOICE',
        kind: 'LIEFERSCHEIN',
      });
      file(http, 'doc-1');
      await settle();
      expect(button('Put in the trash')).toBeTruthy();

      button('Take as an invoice')!.click();
      await settle();
      expect(dialog().textContent).toContain('Take as an invoice?');
      expect(dialog().textContent).toContain(
        'The analysis did not read this document as an invoice. If you take it, it is analysed as one.',
      );
      expect(dialog().textContent).toContain('the audit log names you');
      inDialog('Take as an invoice').click();
      await settle();
      http
        .expectOne({ url: `${DOCUMENTS}/doc-1/analysis/take-as-invoice`, method: 'POST' })
        .flush(null, { status: 204, statusText: 'No Content' });

      expect(await closed).toEqual({
        notice: '“RE-2026-11-4711.pdf” is analysed as an invoice.',
        document: { ...stopped, actionReason: null },
      });
    });

    it('names the invoice it is taken for, when it repeats one', async () => {
      const { http } = await open({ ...ORIGINAL, actionReason: 'REPEATS_INVOICE' }, OWNER, {
        documentId: 'doc-1',
        state: 'REPEATS_INVOICE',
        invoiceId: 'inv-1',
        number: 'RE-2026-11-4711',
        repeatsGone: false,
      });
      file(http, 'doc-1');
      await settle();

      button('Take as an invoice')!.click();
      await settle();

      expect(dialog().textContent).toContain(
        'The analysis takes this document for the same invoice as RE-2026-11-4711. Only take it if it is an invoice of its own, or it is booked twice.',
      );
      inDialog('Cancel').click();
      await settle();
      http.expectNone(`${DOCUMENTS}/doc-1/analysis/take-as-invoice`);
    });

    it('says when the invoice it repeats is in the trash', async () => {
      const { http } = await open({ ...ORIGINAL, actionReason: 'REPEATS_INVOICE' }, OWNER, {
        documentId: 'doc-1',
        state: 'REPEATS_INVOICE',
        invoiceId: 'inv-1',
        number: 'RE-2026-11-4711',
        repeatsGone: true,
      });
      file(http, 'doc-1');
      await settle();

      button('Take as an invoice')!.click();
      await settle();

      expect(dialog().textContent).toContain(
        'the same invoice as RE-2026-11-4711, which is in the trash. Take it if it is to be booked instead.',
      );
    });

    // The document's reason is newer than the analysis the list read: a file of several stays one.
    it('follows the document when the analysis it was given is older', async () => {
      const { http } = await open({ ...ORIGINAL, actionReason: 'SEVERAL_DOCUMENTS' }, OWNER, {
        ...REPEATS,
        repeatsDocumentId: 'doc-9',
      });
      file(http, 'doc-1');
      await settle();

      expect(button('Take as an invoice')).toBeUndefined();
      expect(button('Compare with the original')).toBeUndefined();
    });

    it('says when taking it failed, and stays open to try again', async () => {
      const { http } = await open(
        { ...ORIGINAL, fileName: LONG_NAME, actionReason: 'NOT_AN_INVOICE' },
        OWNER,
      );
      file(http, 'doc-1');
      http
        .expectOne((request) => request.url === `${DOCUMENTS}/analysis`)
        .flush([{ documentId: 'doc-1', state: 'NOT_AN_INVOICE', kind: 'LIEFERSCHEIN' }]);
      await settle();

      button('Take as an invoice')!.click();
      await settle();
      inDialog('Take as an invoice').click();
      await settle();
      http
        .expectOne(`${DOCUMENTS}/doc-1/analysis/take-as-invoice`)
        .flush(null, { status: 500, statusText: 'Server Error' });
      await settle();
      await settle();

      expect(window()).not.toBeNull();
      expect(window().querySelector('[role="alert"]')?.textContent?.trim()).toBeTruthy();
      expect(button('Take as an invoice')).toBeTruthy();
    });

    it('offers it only for no invoice and a repeat, and only to members who may edit', async () => {
      const several = await open({ ...ORIGINAL, actionReason: 'SEVERAL_DOCUMENTS' });
      file(several.http, 'doc-1');
      await settle();
      expect(button('Take as an invoice')).toBeUndefined();
      expect(button('Put in the trash')).toBeTruthy();
      TestBed.resetTestingModule();
      document.querySelectorAll('.cdk-overlay-container').forEach((each) => each.remove());

      const viewer = await open({ ...ORIGINAL, actionReason: 'NOT_AN_INVOICE' }, VIEWER);
      file(viewer.http, 'doc-1');
      viewer.http
        .expectOne((request) => request.url === `${DOCUMENTS}/analysis`)
        .flush([{ documentId: 'doc-1', state: 'NOT_AN_INVOICE', kind: 'LIEFERSCHEIN' }]);
      await settle();
      expect(button('Take as an invoice')).toBeUndefined();
    });
  });

  it('says so when a file cannot be drawn, and shows no part of it', async () => {
    const { http } = await open(ORIGINAL);
    renderer.failing = true;
    file(http, 'doc-1');
    await settle();
    await settle();

    expect(window().querySelector('[role="alert"]')?.textContent).toContain(
      'The document cannot be shown here. Download the original to open it.',
    );
    expect(window().querySelector('canvas')).toBeNull();
  });

  it('shows no part of a document whose page cannot be drawn', async () => {
    const { http } = await open(ORIGINAL);
    renderer.failingPage = 2;
    file(http, 'doc-1');
    await settle();
    await settle();
    await settle();

    expect(window().querySelector('[role="alert"]')?.textContent).toContain(
      'The document cannot be shown here.',
    );
    expect(window().querySelector('canvas')).toBeNull();
  });

  it('says so when the file cannot be loaded', async () => {
    const { http } = await open(ORIGINAL);
    http
      .expectOne(`${DOCUMENTS}/doc-1/file`)
      .flush(null, { status: 503, statusText: 'Unavailable' });
    await settle();
    await settle();

    expect(window().querySelector('[role="alert"]')?.textContent).toContain(
      'The document cannot be shown here. Download the original to open it.',
    );
  });

  it('shows a long file name in two lines at most, and the whole as its tooltip', async () => {
    const name =
      'Eingangsrechnung_Generalunternehmer_Baustelle_Musterstraße_123_Abschlagszahlung_Nr_7_von_12.pdf';
    const { http } = await open({ ...ORIGINAL, fileName: name });
    file(http, 'doc-1');
    await settle();

    const title = window().querySelector('h2')!;
    expect(title.textContent?.trim()).toBe(name);
    expect(title.getAttribute('title')).toBe(name);
    expect(title.className).toContain('line-clamp-2');
    expect(title.className).toContain('wrap-anywhere');
  });

  it('says who uploaded the same file before, and lets a member keep the copy', async () => {
    const { http, closed } = await open(COPY);
    http.expectOne(`${DOCUMENTS}/doc-1`).flush(ORIGINAL);
    file(http, 'doc-3');
    await settle();
    await settle();

    expect(text()).toContain(
      'Possibly a duplicate Anna Neumann uploaded the same file on 11/16/26, 9:12 AM.',
    );
    expect(text()).toContain('Duplicate PDF');
    button('Keep: a document of its own')!.click();
    await settle();
    http
      .expectOne({ url: `${DOCUMENTS}/doc-3/keep`, method: 'POST' })
      .flush({ ...COPY, state: 'RECEIVED' });

    // As the decision left it, so where it is listed it opens as it is now.
    expect(await closed).toEqual({
      notice: '“RE-2026-11-4711 (1).pdf” is now a document of its own.',
      document: { ...COPY, state: 'RECEIVED' },
    });
  });

  // Nobody discards the copy believing the original is still in the inbox (review of #292).
  it('says when the original is in the trash', async () => {
    const { http } = await open(COPY);
    http
      .expectOne(`${DOCUMENTS}/doc-1`)
      .flush({ ...ORIGINAL, discardedAt: '2026-11-17T08:00:00Z' });
    file(http, 'doc-3');
    await settle();
    await settle();

    expect(text()).toContain('9:12 AM. The original is in the trash.');
  });

  /** Picks an item of the menu for the existing file, as the member does. */
  async function existing(label: string) {
    window()
      .querySelector<HTMLButtonElement>('button[aria-label="More on the existing file"]')!
      .click();
    await settle();
    const item = Array.from(document.querySelectorAll<HTMLButtonElement>('ui-menu button')).find(
      (each) => each.textContent?.trim() === label,
    );
    return item;
  }

  function menuItems(): string[] {
    return Array.from(document.querySelectorAll('ui-menu button'), (each) =>
      each.textContent!.trim(),
    );
  }

  async function comparing(document: DocumentSummary, permissions: Permission[] = OWNER) {
    const opened = await open(document, permissions);
    opened.http.expectOne(`${DOCUMENTS}/doc-1`).flush(ORIGINAL);
    file(opened.http, 'doc-3');
    await settle();
    await settle();
    button('Compare with the original')!.click();
    await settle();
    file(opened.http, 'doc-1');
    await settle();
    await settle();
    return opened;
  }

  it('compares the copy with the original side by side, with the decisions on the new file', async () => {
    await comparing(COPY);

    const labels = Array.from(window().querySelectorAll('canvas')).map((canvas) =>
      canvas.getAttribute('aria-label'),
    );
    expect(labels).toEqual([
      'New file, page 1 of 2',
      'New file, page 2 of 2',
      'Existing file, page 1 of 2',
      'Existing file, page 2 of 2',
    ]);
    // Named after the file: whether it is a voucher is not known yet.
    const toolbar = window().querySelector('#comparison [role="group"]')!;
    expect(
      Array.from(toolbar.querySelectorAll('button[id]:not(#existing-menu)'), (each) =>
        each.textContent?.trim(),
      ),
    ).toEqual(['Put the new file in the trash', 'Keep the new file']);
    expect(document.activeElement?.id).toBe('comparison');
    // A decision or the window's cross ends it.
    expect(button('Close comparison')).toBeUndefined();
  });

  it('names the existing file in its menu and offers what may be done with it', async () => {
    await comparing(COPY);

    await existing('Open the existing file');
    expect(document.querySelector('ui-menu [aria-hidden="true"]')?.textContent?.trim()).toBe(
      'Existing file · RE-2026-11-4711.pdf',
    );
    // Heard too: the menu is named by it.
    expect(document.querySelector('ui-menu')?.getAttribute('aria-label')).toBe(
      'Existing file · RE-2026-11-4711.pdf',
    );
    expect(menuItems()).toEqual(['Open the existing file', 'Put the existing file in the trash']);
  });

  // The copy stays in doubt while its original is in the trash (product owner, 2026-11-18).
  it('puts the original in the trash from the menu and stays open on the copy', async () => {
    const { http, window: component } = await comparing(COPY);

    (await existing('Put the existing file in the trash'))!.click();
    await settle();
    http
      .expectOne({ url: `${DOCUMENTS}/doc-1/discard`, method: 'POST' })
      .flush({ ...ORIGINAL, discardedAt: '2026-11-18T10:00:00Z' });
    await settle();
    http
      .expectOne(`${DOCUMENTS}/doc-1`)
      .flush({ ...ORIGINAL, discardedAt: '2026-11-18T10:00:00Z' });
    await settle();
    await settle();

    expect(window()).not.toBeNull();
    expect(text()).toContain(
      '“RE-2026-11-4711.pdf” is in the trash. This copy is still a possible duplicate.',
    );
    // The menu it was chosen in is gone: focus is on what says what happened.
    expect(document.activeElement?.id).toBe('window-message');
    expect(component.changed()).toBe(true);
    await existing('Restore the existing file');
    expect(menuItems()).toContain('Restore the existing file');
  });

  // ADR 0046: a checked invoice keeps its document until the check is taken back.
  it('offers no trash for a document whose invoice is checked, and says why', async () => {
    const { http } = await open({ ...ORIGINAL, invoiceChecked: true });
    file(http, 'doc-1');
    await settle();

    expect(button('Put in the trash')).toBeUndefined();
    expect(text()).toContain('Checked: the document stays until the check is taken back.');
  });

  // A copy in doubt can still have a checked invoice: one analysed, then restored beside its original.
  it('keeps the other decisions on a copy whose invoice is checked, without the trash', async () => {
    const { http } = await open({ ...COPY, invoiceChecked: true });
    http.expectOne(`${DOCUMENTS}/doc-1`).flush(ORIGINAL);
    file(http, 'doc-3');
    await settle();
    await settle();

    expect(button('Keep: a document of its own')).toBeTruthy();
    expect(button('Put in the trash')).toBeUndefined();

    button('Compare with the original')!.click();
    await settle();
    file(http, 'doc-1');
    await settle();
    await settle();
    expect(button('Keep the new file')).toBeTruthy();
    expect(button('Put the new file in the trash')).toBeUndefined();
  });

  it('offers no trash for an original whose invoice is checked', async () => {
    const { http } = await open(COPY);
    http.expectOne(`${DOCUMENTS}/doc-1`).flush({ ...ORIGINAL, invoiceChecked: true });
    file(http, 'doc-3');
    await settle();
    await settle();
    button('Compare with the original')!.click();
    await settle();
    file(http, 'doc-1');
    await settle();
    await settle();

    await existing('Open the existing file');
    expect(menuItems()).toEqual(['Open the existing file']);
  });

  // The discarding happened: a failed read after it must not say otherwise.
  it('shows the original in the trash even when reading it again fails', async () => {
    const { http } = await comparing(COPY);

    (await existing('Put the existing file in the trash'))!.click();
    await settle();
    http.expectOne(`${DOCUMENTS}/doc-1/discard`).flush(ORIGINAL);
    await settle();
    http.expectOne(`${DOCUMENTS}/doc-1`).flush(null, { status: 503, statusText: 'Unavailable' });
    await settle();
    await settle();

    expect(text()).toContain('“RE-2026-11-4711.pdf” is in the trash.');
    await existing('Restore the existing file');
    expect(menuItems()).toContain('Restore the existing file');
  });

  it('names the original when someone else changed it first', async () => {
    const { http, closed } = await comparing(COPY);

    (await existing('Put the existing file in the trash'))!.click();
    await settle();
    http
      .expectOne(`${DOCUMENTS}/doc-1/discard`)
      .flush(null, { status: 409, statusText: 'Conflict' });

    expect(await closed).toEqual({
      notice:
        '“RE-2026-11-4711.pdf” was changed by someone else meanwhile. The list shows it as it is now.',
    });
  });

  it('counts the pages also when the comparison is opened at once', async () => {
    const { http } = await open(COPY);
    http.expectOne(`${DOCUMENTS}/doc-1`).flush(ORIGINAL);
    button('Compare with the original')!.click();
    await settle();
    file(http, 'doc-3');
    await settle();
    await settle();

    expect(text()).toContain('PDF · 182 KB · 2 pages');
  });

  it('deletes the original for good from the menu, which ends the doubt', async () => {
    const { http, closed } = await open(COPY);
    http
      .expectOne(`${DOCUMENTS}/doc-1`)
      .flush({ ...ORIGINAL, discardedAt: '2026-11-17T08:00:00Z' });
    file(http, 'doc-3');
    await settle();
    button('Compare with the original')!.click();
    await settle();
    file(http, 'doc-1');
    await settle();

    (await existing('Delete the existing file for good…'))!.click();
    await settle();
    const dialog = document.querySelector('[role="alertdialog"]') as HTMLElement;
    expect(dialog.textContent).toContain('Delete for good?');
    // Named in the dialog, so the member sees which file goes.
    expect(dialog.querySelector('li')?.textContent).toContain('RE-2026-11-4711.pdf');
    dialog.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
    await settle();
    Array.from(dialog.querySelectorAll('button'))
      .find((each) => each.textContent?.trim() === 'Delete for good')!
      .click();
    await settle();
    http.expectOne({ url: `${DOCUMENTS}/doc-1`, method: 'DELETE' }).flush(null, {
      status: 204,
      statusText: 'No Content',
    });

    expect(await closed).toEqual({
      notice:
        '“RE-2026-11-4711.pdf” was deleted for good. “RE-2026-11-4711 (1).pdf” is now a document of its own.',
      document: { ...COPY, state: 'RECEIVED' },
    });
  });

  it('names each side of the comparison, so its pages say whose they are', async () => {
    const { http } = await open(COPY);
    http.expectOne(`${DOCUMENTS}/doc-1`).flush(ORIGINAL);
    await settle();
    button('Compare with the original')!.click();
    await settle();

    const regions = Array.from(window().querySelectorAll('#comparison [role="region"]')).map(
      (region) => region.getAttribute('aria-label'),
    );
    expect(regions).toEqual(['New file', 'Existing file']);
    // Neither file there yet: each side says so.
    expect(window().querySelectorAll('#comparison [role="status"]').length).toBe(2);

    http
      .expectOne(`${DOCUMENTS}/doc-3/file`)
      .flush(null, { status: 503, statusText: 'Unavailable' });
    await settle();
    await settle();
    expect(window().querySelector('#comparison [role="alert"]')?.textContent).toContain(
      'The document cannot be shown here.',
    );
  });

  // A long name or larger text makes the header taller: the column sticks below it, wherever it is.
  // On a phone the window scrolls as a whole: what is focused is not hidden under the header.
  it('keeps what is focused clear of the header, however tall it is', async () => {
    const callbacks: (() => void)[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          callbacks.push(callback);
        }
        // The test calls back by hand; there is nothing to watch or stop.
        observe = () => undefined;
        disconnect = () => undefined;
      },
    );
    const { http } = await open(ORIGINAL);
    file(http, 'doc-1');
    await settle();
    const header = window().querySelector('h2')!.parentElement!.parentElement as HTMLElement;
    Object.defineProperty(header, 'offsetHeight', { value: 119 });

    callbacks.forEach((callback) => callback());
    await settle();

    expect(window().style.scrollPaddingTop).toBe('119px');
    vi.unstubAllGlobals();
  });

  it('lets only owners and administrators delete the original for good', async () => {
    const { http } = await open(COPY, ACCOUNTANT);
    http
      .expectOne(`${DOCUMENTS}/doc-1`)
      .flush({ ...ORIGINAL, discardedAt: '2026-11-17T08:00:00Z' });
    file(http, 'doc-3');
    await settle();
    button('Compare with the original')!.click();
    await settle();

    await existing('Open the existing file');
    expect(menuItems()).toEqual(['Open the existing file', 'Restore the existing file']);
  });

  it('shows a viewer the comparison without decisions on either file', async () => {
    await comparing(COPY, VIEWER);

    expect(
      window().querySelectorAll('#comparison [role="group"] button[id]:not(#existing-menu)').length,
    ).toBe(0);
    await existing('Open the existing file');
    expect(menuItems()).toEqual(['Open the existing file']);
  });

  it('opens the existing file in a window of its own, over this one', async () => {
    const { http } = await comparing(COPY);

    (await existing('Open the existing file'))!.click();
    await settle();
    file(http, 'doc-1');
    await settle();

    const windows = document.querySelectorAll('app-document-window');
    expect(windows.length).toBe(2);
    expect(windows[1].querySelector('h2')?.textContent?.trim()).toBe('RE-2026-11-4711.pdf');
  });

  it('closes when the existing file is deleted for good in its own window', async () => {
    const { closed } = await comparing(COPY);

    (await existing('Open the existing file'))!.click();
    await settle();
    // As the inner window closes after deleting it for good.
    TestBed.inject(Dialog).openDialogs.at(-1)!.close({
      notice: '“RE-2026-11-4711.pdf” was deleted for good.',
      document: null,
    });

    expect(await closed).toEqual({
      notice:
        '“RE-2026-11-4711.pdf” was deleted for good. “RE-2026-11-4711 (1).pdf” is now a document of its own.',
      document: { ...COPY, state: 'RECEIVED' },
    });
  });

  // Not decided on the new file believing the original is still in the inbox (review of #292).
  it('says in the comparison when the existing file is in the trash', async () => {
    const { http } = await open(COPY);
    http
      .expectOne(`${DOCUMENTS}/doc-1`)
      .flush({ ...ORIGINAL, discardedAt: '2026-11-17T08:00:00Z' });
    file(http, 'doc-3');
    await settle();
    button('Compare with the original')!.click();
    await settle();

    expect(window().querySelector('#comparison')?.textContent).toContain(
      'The existing file is in the trash.',
    );
  });

  // The menu gives focus back to its button as it closes: a dialog opened from it returns there.
  it('returns focus to the menu button after a dialog opened from the menu', async () => {
    await comparing(COPY);

    (await existing('Open the existing file'))!.click();
    await settle();
    // The inner window returns focus to where it was when it opened.
    TestBed.inject(Dialog).openDialogs.at(-1)!.close();
    await settle();

    expect(document.activeElement?.id).toBe('existing-menu');
  });

  it('says so when the other document cannot be loaded for comparing', async () => {
    const { http } = await open(COPY);
    http.expectOne(`${DOCUMENTS}/doc-1`).flush(ORIGINAL);
    file(http, 'doc-3');
    await settle();

    button('Compare with the original')!.click();
    await settle();
    http
      .expectOne(`${DOCUMENTS}/doc-1/file`)
      .flush(null, { status: 503, statusText: 'Unavailable' });
    await settle();
    await settle();

    expect(window().querySelector('[role="alert"]')?.textContent).toContain(
      'The other document could not be loaded.',
    );
  });

  // Its original was deleted for good outside the inbox, such as by the yearly deletion.
  it('offers no comparison when the original is gone', async () => {
    const { http } = await open({ ...COPY, duplicateOf: null });
    file(http, 'doc-3');
    await settle();

    expect(text()).toContain('Possibly a duplicate');
    expect(button('Compare with the original')).toBeUndefined();
  });

  // The trash keeps it: discarding asks nothing, and the list offers to undo it.
  it('puts a document in the trash at once and hands it to the list for an undo', async () => {
    const { http, closed } = await open(ORIGINAL);
    file(http, 'doc-1');
    await settle();

    button('Put in the trash')!.click();
    await settle();
    // Not closed meanwhile, or the list would miss the change.
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true }),
    );
    await settle();
    expect(document.querySelector('app-document-window')).not.toBeNull();
    http
      .expectOne({ url: `${DOCUMENTS}/doc-1/discard`, method: 'POST' })
      .flush({ ...ORIGINAL, discardedAt: '2026-11-18T10:00:00Z' });

    expect(await closed).toEqual({
      notice: '“RE-2026-11-4711.pdf” is in the trash.',
      discarded: ORIGINAL,
      document: { ...ORIGINAL, discardedAt: '2026-11-18T10:00:00Z' },
    });
  });

  it('tells a viewer who decides about a possible duplicate, and offers no decision', async () => {
    const { http } = await open(COPY, VIEWER);
    http.expectOne(`${DOCUMENTS}/doc-1`).flush(ORIGINAL);
    file(http, 'doc-3');
    await settle();

    expect(text()).toContain('Accountants, administrators and owners decide whether it stays.');
    expect(button('Keep: a document of its own')).toBeUndefined();
    expect(button('Put in the trash')).toBeUndefined();
    // No empty bar where the decisions would be; the download stays under the pages.
    expect(window().querySelector('aside + div')).toBeNull();
    expect(button('Download the original')).toBeDefined();
    // Looking is not deciding.
    expect(button('Compare with the original')).toBeDefined();
  });

  it('shows a document in the trash with until when it is kept, and restores it', async () => {
    const discarded = { ...ORIGINAL, discardedAt: '2026-11-14T10:00:00Z' };
    const { http, closed } = await open(discarded, ACCOUNTANT);
    file(http, 'doc-1');
    await settle();

    expect(text()).toContain('In the trash PDF');
    expect(text()).toContain('In the trash since Nov 14, 2026, deleted after Dec 31, 2027');
    // Owners and admins only.
    expect(button('Delete for good…')).toBeUndefined();
    button('Restore')!.click();
    await settle();
    http.expectOne({ url: `${DOCUMENTS}/doc-1/restore`, method: 'POST' }).flush(ORIGINAL);

    expect(await closed).toEqual({
      notice: '“RE-2026-11-4711.pdf” is back in the inbox.',
      document: ORIGINAL,
    });
  });

  it('closes and lets the list show the change when someone else decided meanwhile', async () => {
    const { http, closed } = await open(ORIGINAL);
    file(http, 'doc-1');
    await settle();

    button('Put in the trash')!.click();
    await settle();
    http
      .expectOne(`${DOCUMENTS}/doc-1/discard`)
      .flush(null, { status: 409, statusText: 'Conflict' });

    expect(await closed).toEqual({
      notice:
        '“RE-2026-11-4711.pdf” was changed by someone else meanwhile. The list shows it as it is now.',
    });
  });

  it('keeps focus in the window when a refused decision takes its button away', async () => {
    const { http } = await open(ORIGINAL);
    file(http, 'doc-1');
    await settle();
    button('Put in the trash')!.click();
    await settle();

    http
      .expectOne(`${DOCUMENTS}/doc-1/discard`)
      .flush(null, { status: 403, statusText: 'Forbidden' });
    await settle();
    http
      .expectOne('/api/organizations')
      .flush([{ ...organization('org-1', 'Muster GmbH'), permissions: VIEWER }]);
    await settle();
    http
      .match('/api/auth/organization')
      .forEach((request) =>
        request.flush({ accessToken: accessToken('user-1', 'org-1'), expiresIn: 900 }),
      );
    await settle();
    await settle();

    expect(text()).toContain('You may no longer do this in this organization.');
    expect(button('Put in the trash')).toBeUndefined();
    expect(document.activeElement?.id).toBe('window-message');
  });

  it('fetches the file again to download it when it could not be loaded to show', async () => {
    const { http } = await open(ORIGINAL);
    http
      .expectOne(`${DOCUMENTS}/doc-1/file`)
      .flush(null, { status: 503, statusText: 'Service Unavailable' });
    await settle();
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:file');

    try {
      button('Download the original')!.click();
      await settle();
      http.expectOne(`${DOCUMENTS}/doc-1/file`).flush(new Blob(['%PDF-1.7']));
      await settle();

      expect(click).toHaveBeenCalledOnce();
      // Without a name from the server, by the name it was uploaded with.
      expect((click.mock.contexts[0] as HTMLAnchorElement).download).toBe('RE-2026-11-4711.pdf');
    } finally {
      // Mocked on the prototype: left in place, they would act in every later test.
      click.mockRestore();
      create.mockRestore();
    }
  });

  it('says so when the download fails as well', async () => {
    const { http } = await open(ORIGINAL);
    http
      .expectOne(`${DOCUMENTS}/doc-1/file`)
      .flush(null, { status: 503, statusText: 'Service Unavailable' });
    await settle();

    button('Download the original')!.click();
    await settle();
    http
      .expectOne(`${DOCUMENTS}/doc-1/file`)
      .flush(null, { status: 503, statusText: 'Service Unavailable' });
    await settle();
    await settle();

    expect(text()).toContain('Something went wrong on our side.');
    expect(button('Download the original')!.getAttribute('aria-disabled')).toBeNull();
  });

  it('downloads the file it shows without fetching it again', async () => {
    const { http } = await open(ORIGINAL);
    file(http, 'doc-1');
    await settle();
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:file');

    button('Download the original')!.click();
    await settle();

    http.expectNone(`${DOCUMENTS}/doc-1/file`);
    expect(click).toHaveBeenCalledOnce();
    expect((click.mock.contexts[0] as HTMLAnchorElement).download).toBe('doc-1.pdf');
    click.mockRestore();
    create.mockRestore();
  });
  // Zoom (#306): as wide as the room by default, set levels, keys and Ctrl + wheel.
  describe('zoom', () => {
    function toolbar() {
      return window().querySelector('[aria-label="View of the pages"]')!;
    }
    function level(): string {
      const select = toolbar().querySelector('select')!;
      return select.options[select.selectedIndex].textContent!.trim();
    }
    function pages(): HTMLElement {
      return window().querySelector('[data-pages]')!;
    }

    // One document's pages scroll on their own, under the toolbar; the comparison scrolls the window.
    it('keeps the toolbar in view while the pages scroll', async () => {
      const { http } = await open(ORIGINAL);
      file(http, 'doc-1');
      await settle();

      expect(toolbar().className).not.toContain('sticky');
      expect(window().querySelector('[data-pages]')!.className).toContain('overflow-auto');
    });

    it('waits for the pages before it can zoom', async () => {
      await open(ORIGINAL);

      expect(button('Zoom in')).toBeUndefined();
      expect(
        toolbar().querySelector<HTMLButtonElement>('button[aria-label="Zoom in"]')!.disabled,
      ).toBe(true);
      expect(toolbar().querySelector('select')!.disabled).toBe(true);
    });

    it('zooms by steps, draws the pages anew at that size, says so, and fits again', async () => {
      const { http } = await open(ORIGINAL);
      file(http, 'doc-1');
      await settle();
      await settle();
      // jsdom has no layout: the room is the fallback of 640 pixels, 81 % of a page of 794.
      expect(level()).toBe('Width (81 %)');
      expect(text()).toContain('Page 1 of 2');

      toolbar().querySelector<HTMLButtonElement>('button[aria-label="Zoom in"]')!.click();
      await settle();
      await settle();
      expect(level()).toBe('100 %');
      expect(renderer.widths.slice(-2)).toEqual([794, 794]);
      expect(window().querySelector('canvas')!.style.width).toBe('794px');
      expect(toolbar().querySelector('[aria-live]')?.textContent).toBe('Zoom: 100 %');

      toolbar().querySelector<HTMLButtonElement>('button[aria-label="Zoom out"]')!.click();
      toolbar().querySelector<HTMLButtonElement>('button[aria-label="Zoom out"]')!.click();
      await settle();
      expect(level()).toBe('50 %');
      // The smallest step: no further, and focus stays on the button.
      const out = toolbar().querySelector<HTMLButtonElement>('button[aria-label="Zoom out"]')!;
      expect(out.getAttribute('aria-disabled')).toBe('true');
      expect(out.disabled).toBe(false);
      out.click();
      await settle();
      expect(level()).toBe('50 %');

      toolbar().querySelector<HTMLButtonElement>('button[aria-pressed]')!.click();
      await settle();
      await settle();
      expect(level()).toBe('Width (81 %)');
      expect(window().querySelector('canvas')!.style.width).toBe('');
    });

    it('takes a level from the list', async () => {
      const { http } = await open(ORIGINAL);
      file(http, 'doc-1');
      await settle();
      await settle();

      const select = toolbar().querySelector('select')!;
      select.value = '200';
      select.dispatchEvent(new Event('change'));
      await settle();

      expect(level()).toBe('200 %');
      expect(window().querySelector('canvas')!.style.width).toBe('1588px');
    });

    it('zooms with + and − on the pages and fits with 0, leaving Ctrl + to the browser', async () => {
      const { http } = await open(ORIGINAL);
      file(http, 'doc-1');
      await settle();
      await settle();
      const key = (key: string, ctrlKey = false) => {
        const event = new KeyboardEvent('keydown', {
          key,
          ctrlKey,
          cancelable: true,
          bubbles: true,
        });
        pages().dispatchEvent(event);
        return event;
      };

      expect(key('+').defaultPrevented).toBe(true);
      await settle();
      expect(level()).toBe('100 %');
      expect(key('+', true).defaultPrevented).toBe(false);
      await settle();
      expect(level()).toBe('100 %');
      key('-');
      await settle();
      expect(level()).toBe('75 %');
      key('0');
      await settle();
      expect(level()).toBe('Width (81 %)');
      // = zooms in as + does, where + needs Shift on many keyboards.
      expect(key('=').defaultPrevented).toBe(true);
      await settle();
      expect(level()).toBe('100 %');
      // Other keys keep what they do, such as moving through the pages.
      expect(key('ArrowDown').defaultPrevented).toBe(false);
      await settle();
      expect(level()).toBe('100 %');
    });

    it('zooms with a pinch on a trackpad, leaving Ctrl and the mouse wheel to the browser', async () => {
      const { http } = await open(ORIGINAL);
      file(http, 'doc-1');
      await settle();
      await settle();
      const wheel = (deltaY: number, ctrlKey: boolean) => {
        const event = new WheelEvent('wheel', { deltaY, ctrlKey, cancelable: true, bubbles: true });
        pages().dispatchEvent(event);
        return event;
      };

      expect(wheel(-30, false).defaultPrevented).toBe(false);
      // A mouse wheel with Ctrl: the browser zooms the whole app.
      expect(wheel(-100, true).defaultPrevented).toBe(false);
      await settle();
      expect(level()).toBe('Width (81 %)');
      expect(wheel(-30, true).defaultPrevented).toBe(true);
      await settle();
      // A step once small movements add up.
      expect(level()).toBe('Width (81 %)');
      wheel(-30, true);
      await settle();
      expect(level()).toBe('100 %');
    });

    it('fills the screen for the pages and brings the decisions back after', async () => {
      const { http } = await open(ORIGINAL);
      file(http, 'doc-1');
      await settle();
      await settle();

      // A phone shows the window full screen already; once on, the button stays to turn it off.
      expect(button('Full screen')!.classList).toContain('max-sm:hidden');
      button('Full screen')!.click();
      await settle();
      expect(button('Full screen')!.classList).not.toContain('max-sm:hidden');
      expect(window().classList).toContain('w-screen');
      expect(window().querySelector('aside')).toBeNull();
      expect(button('Full screen')!.getAttribute('aria-pressed')).toBe('true');

      button('Full screen')!.click();
      await settle();
      expect(window().classList).toContain('w-320');
      // Round, its scrollbar clipped to the corners, and its shadow on the pane outside the clip.
      expect(window().className).toContain('[clip-path:inset(0_round_var(--radius-lg))]');
      expect(window().parentElement!.closest('.cdk-overlay-pane')!.classList).toContain(
        'shadow-card',
      );
      expect(window().querySelector('aside')).not.toBeNull();
    });

    it('offers no zoom for a file that cannot be shown', async () => {
      const { http } = await open(ORIGINAL);
      http
        .expectOne(`${DOCUMENTS}/doc-1/file`)
        .flush(null, { status: 503, statusText: 'Unavailable' });
      await settle();
      await settle();

      expect(window().querySelector('[aria-label="View of the pages"]')).toBeNull();
    });

    // The page in the middle of the region that scrolls, which need not be the window's middle.
    it('says the page in the middle of the pages as they scroll', async () => {
      const { http } = await open(ORIGINAL);
      file(http, 'doc-1');
      await settle();
      await settle();
      const region = pages();
      region.getBoundingClientRect = () => ({ top: 400, bottom: 900 }) as DOMRect;
      const [first, second] = Array.from(region.querySelectorAll('canvas'));
      first.getBoundingClientRect = () => ({ top: 0, bottom: 500 }) as DOMRect;
      second.getBoundingClientRect = () => ({ top: 500, bottom: 1000 }) as DOMRect;

      region.dispatchEvent(new Event('scroll'));
      await new Promise((resolve) => requestAnimationFrame(resolve));
      await settle();

      // The window's middle (384 of 768) is on page 1; the region's (584) is on page 2.
      expect(text()).toContain('Page 2 of 2');
    });

    // One document's pages scroll in their own region (#393): its spot is kept there, not in the window.
    it('keeps the spot in the middle of the pages when zooming', async () => {
      const { http } = await open(ORIGINAL);
      file(http, 'doc-1');
      await settle();
      await settle();
      const region = pages();
      const content = region.firstElementChild as HTMLElement;
      let height = 1000;
      region.getBoundingClientRect = () => ({ top: 0, height: 400 }) as DOMRect;
      content.getBoundingClientRect = () => ({ top: 0, height }) as DOMRect;

      toolbar().querySelector<HTMLButtonElement>('button[aria-label="Zoom in"]')!.click();
      // Twice as tall once drawn at the new size.
      height = 2000;
      await settle();

      expect(region.scrollTop).toBe(200);
      expect(window().scrollTop).toBe(0);
    });

    it('zooms both sides of the comparison together', async () => {
      await comparing(COPY);
      // Here the window scrolls the two sides: the toolbar stays in view above them.
      expect(toolbar().className).toContain('[@media(min-height:32rem)]:sticky');

      toolbar().querySelector<HTMLButtonElement>('button[aria-label="Zoom in"]')!.click();
      await settle();

      expect(
        Array.from(window().querySelectorAll('canvas'), (canvas) => canvas.style.width),
      ).toEqual(['794px', '794px', '794px', '794px']);
    });
  });

  // Design canvas "Eingang modal A": what the document became, first in the details.
  describe('result', () => {
    const INVOICE: AnalysisResult = {
      documentId: 'doc-1',
      state: 'INVOICE',
      invoiceId: 'inv-1',
      number: 'RE-2026-11-4711',
      sender: 'Kaiser Bürobedarf GmbH',
    };

    function detail(details: Partial<InvoiceDetail> = {}): InvoiceDetail {
      return {
        id: 'inv-1',
        documentId: 'doc-1',
        fileName: 'RE-2026-11-4711.pdf',
        arrivedAt: '2026-11-16T09:12:00Z',
        status: 'ANALYSED',
        averageConfidence: 0.95,
        averageThreshold: 0.8,
        minimumThreshold: 0.6,
        values: [
          { field: 'amounts.gross', value: '291.88', confidence: 0.98, doubts: [], stops: [] },
          { field: 'amounts.currency', value: 'EUR', confidence: 0.98, doubts: [], stops: [] },
        ],
        changes: [],
        computed: [],
        accountAssignment: 'NONE',
        accounts: [],
        openDoubts: [],
        missing: [],
        enteredByHand: false,
        ...details,
      };
    }

    function card(): HTMLElement | null {
      return window().querySelector('section[aria-labelledby="result-title"]');
    }

    it('names the invoice with its sender, amount and status, and opens it', async () => {
      const { http } = await open(ORIGINAL, OWNER, INVOICE);
      file(http, 'doc-1');
      // Named at once, from what the inbox knows.
      expect(card()!.textContent).toContain('Invoice RE-2026-11-4711');
      http.expectOne(`${INVOICES}/inv-1`).flush(detail());
      await settle();
      await settle();

      expect(text()).toContain(
        'Recognised from it Invoice RE-2026-11-4711 Kaiser Bürobedarf GmbH · €291.88 To check Open the invoice Archive',
      );
      // Beside the trash, no dark button asks first.
      const open_ = button('Open the invoice')!;
      expect(open_.className).toContain('border-line-strong');
      expect(open_.getAttribute('aria-haspopup')).toBe('dialog');

      open_.click();
      await settle();

      // Over this window, as the inbox's line opens it.
      expect(document.querySelector('app-invoice-window')).not.toBeNull();
      expect(window()).not.toBeNull();
    });

    it('says a checked invoice is checked', async () => {
      const { http } = await open(ORIGINAL, OWNER, INVOICE);
      file(http, 'doc-1');
      http.expectOne(`${INVOICES}/inv-1`).flush(
        detail({
          checked: { at: '2026-11-17T10:00:00Z', by: { firstName: 'Anna', lastName: 'Neumann' } },
        } as Partial<InvoiceDetail>),
      );
      await settle();
      await settle();
      expect(card()!.querySelector('ui-status')!.textContent?.trim()).toBe('Checked');
    });

    // Checked from here meanwhile: the trash goes as for a document listed as checked (ADR 0046).
    it('offers no trash once the invoice read says it is checked, and says why', async () => {
      const { http } = await open(ORIGINAL, OWNER, INVOICE);
      file(http, 'doc-1');
      expect(button('Put in the trash')).toBeDefined();
      http.expectOne(`${INVOICES}/inv-1`).flush(
        detail({
          checked: { at: '2026-11-17T10:00:00Z', by: { firstName: 'Anna', lastName: 'Neumann' } },
        } as Partial<InvoiceDetail>),
      );
      await settle();
      await settle();

      expect(button('Put in the trash')).toBeUndefined();
      expect(text()).toContain('Checked: the document stays until the check is taken back.');
    });

    // Only the latest read counts: the one from opening may answer after the one from checking.
    it('keeps the status read after the invoice window closed, though an older read answers later', async () => {
      const { http } = await open(ORIGINAL, OWNER, INVOICE);
      file(http, 'doc-1');
      const first = http.expectOne(`${INVOICES}/inv-1`);

      button('Open the invoice')!.click();
      await settle();
      const opened = TestBed.inject(Dialog).openDialogs.at(-1)!;
      (opened.componentInstance as { changed: WritableSignal<boolean> }).changed.set(true);
      opened.close();
      await settle();
      // The invoice window's own read, and the document window's second.
      const reads = http.match(`${INVOICES}/inv-1`);
      const checked = detail({
        checked: { at: '2026-11-17T10:00:00Z', by: { firstName: 'Anna', lastName: 'Neumann' } },
      } as Partial<InvoiceDetail>);
      reads.forEach((read) => read.flush(checked));
      await settle();
      first.flush(detail());
      await settle();
      await settle();

      expect(card()!.querySelector('ui-status')!.textContent?.trim()).toBe('Checked');
    });

    // Its document went to the trash with the invoice: nothing is left here to decide on (review of
    // #505).
    it('closes as its own trash does once the invoice window put the invoice in the trash', async () => {
      const { http, closed } = await open(ORIGINAL, OWNER, INVOICE);
      file(http, 'doc-1');
      button('Open the invoice')!.click();
      await settle();
      const discarded = { ...ORIGINAL, discardedAt: '2026-11-29T10:00:00Z' };

      TestBed.inject(Dialog).openDialogs.at(-1)!.close({ discarded });
      await settle();

      await expect(closed).resolves.toEqual({
        notice: `“${ORIGINAL.fileName}” is in the trash.`,
        discarded: ORIGINAL,
        document: discarded,
      });
      expect(TestBed.inject(Dialog).openDialogs).toEqual([]);
    });

    // As the inbox closes its windows on a sign-out or an organization switch.
    it('closes the invoice window opened from it when it closes', async () => {
      const { http } = await open(ORIGINAL, OWNER, INVOICE);
      file(http, 'doc-1');
      button('Open the invoice')!.click();
      await settle();
      expect(document.querySelector('app-invoice-window')).not.toBeNull();

      TestBed.inject(Dialog).openDialogs[0].close();
      await settle();

      expect(document.querySelector('app-invoice-window')).toBeNull();
      expect(TestBed.inject(Dialog).openDialogs).toEqual([]);
    });

    it('still names and opens the invoice when its amount cannot be read', async () => {
      const { http } = await open(ORIGINAL, OWNER, { ...INVOICE, number: null });
      file(http, 'doc-1');
      http.expectOne(`${INVOICES}/inv-1`).flush(null, { status: 500, statusText: 'Server Error' });
      await settle();

      expect(card()!.textContent).toContain('Invoice without a number');
      expect(card()!.textContent).toContain('Kaiser Bürobedarf GmbH');
      expect(card()!.textContent).not.toContain('€');
      expect(card()!.querySelector('ui-status')).toBeNull();
      expect(button('Open the invoice')).toBeDefined();
    });

    it('says what the inbox says of a document that became no invoice, with nothing to open', async () => {
      const { http } = await open(ORIGINAL, OWNER, { documentId: 'doc-1', state: 'ANALYSING' });
      file(http, 'doc-1');
      await settle();

      http.expectNone(`${INVOICES}/inv-1`);
      expect(card()!.textContent?.replace(/\s+/g, ' ').trim()).toBe(
        'Recognised from it Being analysed…',
      );
      expect(button('Open the invoice')).toBeUndefined();
    });

    // The alert above says it already, with what to do.
    it('says nothing twice for a document the analysis stopped', async () => {
      const { http } = await open({ ...ORIGINAL, actionReason: 'SEVERAL_DOCUMENTS' }, OWNER, {
        documentId: 'doc-1',
        state: 'SEVERAL_DOCUMENTS',
      });
      file(http, 'doc-1');
      await settle();

      expect(text()).toContain('Several documents in one file');
      expect(card()).toBeNull();
    });
  });

  describe('checksum', () => {
    const SHA = '9f2c41e8' + '0'.repeat(48) + 'b07d33a1';

    afterEach(() => {
      Reflect.deleteProperty(navigator, 'clipboard');
    });

    function clipboard(writeText: (text: string) => Promise<void>) {
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    }

    async function openPanel() {
      const { http } = await open(ORIGINAL);
      file(http, 'doc-1');
      await settle();
      const trigger = window().querySelector<HTMLButtonElement>('button[aria-label="Checksum"]')!;
      expect(trigger.getAttribute('aria-expanded')).toBe('false');
      trigger.click();
      await settle();
      const panel = document.querySelector<HTMLElement>('ui-popover[aria-label="Checksum"]')!;
      return { trigger, panel };
    }

    it('shows the whole checksum behind its button, and copies it', async () => {
      const writeText = vi.fn(() => Promise.resolve());
      clipboard(writeText);
      const { trigger, panel } = await openPanel();

      expect(trigger.getAttribute('aria-expanded')).toBe('true');
      expect(panel.classList.contains('hidden')).toBe(false);
      expect(panel.textContent).toContain('Checksum (SHA-256)');
      expect(panel.textContent).toContain(SHA);
      const copy = document.activeElement as HTMLButtonElement;
      expect(copy.textContent?.trim()).toBe('Copy the checksum');

      copy.click();
      await settle();

      expect(writeText).toHaveBeenCalledWith(SHA);
      const status = panel.querySelector('[role="status"]')!;
      expect(status.textContent?.trim()).toBe('Copied');

      // Said again the next time, not still standing from before.
      trigger.click();
      await settle();
      expect(panel.classList.contains('hidden')).toBe(true);
      expect(status.textContent?.trim()).toBe('');
    });

    it('says nothing of a copy that ends after the panel closed', async () => {
      let done!: () => void;
      clipboard(() => new Promise<void>((resolve) => (done = resolve)));
      const { trigger, panel } = await openPanel();
      (document.activeElement as HTMLButtonElement).click();
      await settle();
      trigger.click();
      await settle();

      done();
      await settle();
      trigger.click();
      await settle();

      expect(panel.querySelector('[role="status"]')!.textContent?.trim()).toBe('');
    });

    it('selects the checksum to copy by hand where the clipboard is refused', async () => {
      clipboard(() => Promise.reject(new DOMException('Denied', 'NotAllowedError')));
      const { panel } = await openPanel();

      (document.activeElement as HTMLButtonElement).click();
      await settle();

      expect(document.getSelection()?.toString()).toBe(SHA);
      expect(panel.querySelector('[role="status"]')!.textContent?.trim()).toBe(
        'The checksum is selected: copy it with the keyboard.',
      );
    });
  });
});
