import { Dialog } from '@angular/cdk/dialog';
import { HttpTestingController, TestRequest } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { InvoiceCounts, InvoiceSummary, Permission } from '../api';
import { accessToken, authPageProviders, clickButton, settle, signIn, text } from '../auth/testing';
import { Organizations } from '../organization/organizations';
import { ACCOUNTANT, answerSelection, organization, VIEWER } from '../organization/testing';
import { InvoiceWindow } from './invoice-window';
import { Invoices } from './invoices';

const LIST = '/api/organizations/current/invoices';
const SEARCH = `${LIST}/search`;
const SEARCH_COUNTS = `${LIST}/search/counts`;

function invoice(id: string, details: Partial<InvoiceSummary> = {}): InvoiceSummary {
  return {
    id,
    documentId: `doc-${id}`,
    arrivedAt: '2026-11-18T09:12:00Z',
    status: 'ANALYSED',
    checked: false,
    kind: 'RECHNUNG',
    number: 'RE-2026-11-4711',
    invoiceDate: '2026-11-16',
    sender: 'Kaiser Bürobedarf GmbH',
    payment: 'OPEN',
    ...details,
  };
}

// The counts as the server gives them: the views, the filters' choices and the sum.
function counted(
  all: number,
  actionNeeded: number,
  details: Partial<InvoiceCounts> = {},
): InvoiceCounts {
  return {
    all,
    actionNeeded,
    taxCases: {},
    payments: { OPEN: all, SOON: 0, OVERDUE: 0, PAID: 0 },
    currencies: { EUR: all, OTHER: 0 },
    sums: [],
    ...details,
  };
}

const COUNTED: InvoiceCounts = counted(3, 1);

// Lets the search's short wait pass.
const pause = () => new Promise((resolve) => setTimeout(resolve, 350));

describe('Invoices', () => {
  async function render(permissions: Permission[] = VIEWER) {
    TestBed.configureTestingModule({ providers: authPageProviders });
    await signIn('user-1');
    const http = TestBed.inject(HttpTestingController);
    const selected = TestBed.inject(Organizations).selectAny();
    http
      .expectOne('/api/organizations')
      .flush([{ ...organization('org-1', 'Muster GmbH'), permissions }]);
    await Promise.resolve();
    answerSelection('org-1');
    await selected;
    const fixture = TestBed.createComponent(Invoices);
    fixture.detectChanges();
    return { fixture, http };
  }

  function list(http: HttpTestingController): TestRequest {
    return http.expectOne((request) => request.url === LIST && request.method === 'GET');
  }

  function param(request: TestRequest, name: string): string | null {
    return new URL(request.request.urlWithParams, 'http://localhost').searchParams.get(name);
  }

  // Each piece of text on its own, as it is read: the sender and the kind are two.
  function rows(fixture: ComponentFixture<unknown>): string[] {
    return Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('li[id]')).map(
      (row) => {
        const walker = globalThis.document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
        const pieces: string[] = [];
        while (walker.nextNode()) {
          pieces.push(walker.currentNode.textContent ?? '');
        }
        return pieces.join(' ').replace(/\s+/g, ' ').trim();
      },
    );
  }

  function tabs(fixture: ComponentFixture<unknown>): string[] {
    return Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('[aria-pressed]'),
    ).map(
      (tab) =>
        `${tab.textContent?.replace(/\s+/g, ' ').trim()}${tab.getAttribute('aria-pressed') === 'true' ? ' (on)' : ''}`,
    );
  }

  function status(fixture: ComponentFixture<unknown>): string {
    return (
      (fixture.nativeElement as HTMLElement)
        .querySelector('[role="status"].sr-only')
        ?.textContent?.trim() ?? ''
    );
  }

  async function type(fixture: ComponentFixture<unknown>, value: string) {
    const input = (fixture.nativeElement as HTMLElement).querySelector(
      'ui-search-field input',
    ) as HTMLInputElement;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    await pause();
  }

  it('lists the invoices with sender, kind and number, date and status', async () => {
    const { fixture, http } = await render();
    http.expectOne(SEARCH_COUNTS).flush(COUNTED);
    const request = list(http);
    expect(param(request, 'view')).toBe('ALL');
    expect(param(request, 'size')).toBe('50');
    request.flush({
      invoices: [
        invoice('inv-1', { status: 'ACTION_NEEDED' }),
        invoice('inv-2', {
          sender: 'Elektro Schulz e. K.',
          kind: 'ABSCHLAGSRECHNUNG',
          number: '1142',
          invoiceDate: '2026-11-10',
          // A check outweighs what the analysis judged (ADR 0046).
          status: 'ACTION_NEEDED',
          checked: true,
        }),
        invoice('inv-3', { sender: null, number: null, invoiceDate: null, kind: 'GUTSCHRIFT' }),
      ],
      nextArrivedAt: null,
      nextDocumentId: null,
    });
    await settle(fixture);

    expect(tabs(fixture)).toEqual(['All 3 (on)', 'Action needed 1']);
    expect(rows(fixture)).toEqual([
      'Kaiser Bürobedarf GmbH Invoice · RE-2026-11-4711 Invoice date Nov 16, 2026 – no due date – no amount Action needed',
      'Elektro Schulz e. K. Partial invoice · 1142 Invoice date Nov 10, 2026 – no due date – no amount Checked',
      'Sender not found Credit note without a number No date – no due date – no amount To check',
    ]);
    expect(status(fixture)).toBe('3 invoices');
    expect(fixture.nativeElement.querySelector('#invoices').getAttribute('aria-label')).toBe(
      'Invoices: All',
    );
  });

  it('opens an invoice in its window from its row', async () => {
    const { fixture, http } = await render();
    http.expectOne(SEARCH_COUNTS).flush(COUNTED);
    list(http).flush({ invoices: [invoice('inv-1')] });
    await settle(fixture);

    const row = fixture.nativeElement.querySelector('#invoice-inv-1 button') as HTMLButtonElement;
    expect(row.getAttribute('aria-haspopup')).toBe('dialog');
    row.click();
    await settle(fixture);

    expect(globalThis.document.querySelector('app-invoice-window')).not.toBeNull();
    http.expectOne(`${LIST}/inv-1`).flush(null, { status: 404, statusText: 'Not Found' });
    // The window goes with the page, so no invoice stays on screen once it is left.
    fixture.destroy();
    await settle();
    expect(globalThis.document.querySelector('app-invoice-window')).toBeNull();
  });

  // A value changed in the window may change the invoice's status, number or sender in the list.
  it('reads the list again when a value was changed in the window', async () => {
    const { fixture, http } = await render();
    http.expectOne(SEARCH_COUNTS).flush(COUNTED);
    list(http).flush({ invoices: [invoice('inv-1')] });
    await settle(fixture);
    (fixture.nativeElement.querySelector('#invoice-inv-1 button') as HTMLButtonElement).click();
    await settle(fixture);
    http.expectOne(`${LIST}/inv-1`).flush(null, { status: 404, statusText: 'Not Found' });
    await settle(fixture);
    const window = globalThis.document.querySelector('app-invoice-window')!;

    // Closed without a change: nothing to read again.
    (window.querySelector('button[aria-label="Close"]') as HTMLButtonElement).click();
    await settle(fixture);
    http.expectNone(SEARCH_COUNTS);

    (fixture.nativeElement.querySelector('#invoice-inv-1 button') as HTMLButtonElement).click();
    await settle(fixture);
    http.expectOne(`${LIST}/inv-1`).flush(null, { status: 404, statusText: 'Not Found' });
    await settle(fixture);
    // As a save in the window leaves it.
    (TestBed.inject(Dialog).openDialogs[0].componentInstance as InvoiceWindow).changed.set(true);
    (
      globalThis.document.querySelector(
        'app-invoice-window button[aria-label="Close"]',
      ) as HTMLButtonElement
    ).click();
    await settle(fixture);

    http.expectOne(SEARCH_COUNTS).flush(COUNTED);
    list(http).flush({ invoices: [invoice('inv-1')] });
    await settle(fixture);
  });

  // Its row, where focus comes back from the window, goes with the list read again (review of #505).
  it('keeps focus on the list when the invoice went to the trash from its window', async () => {
    const { fixture, http } = await render();
    http.expectOne(SEARCH_COUNTS).flush(COUNTED);
    list(http).flush({ invoices: [invoice('inv-1')] });
    await settle(fixture);
    const row = fixture.nativeElement.querySelector('#invoice-inv-1 button') as HTMLButtonElement;
    row.focus();
    row.click();
    await settle(fixture);
    http.expectOne(`${LIST}/inv-1`).flush(null, { status: 404, statusText: 'Not Found' });
    await settle(fixture);
    // As the window leaves it once the trash took the invoice with its document.
    const opened = TestBed.inject(Dialog).openDialogs[0];
    (opened.componentInstance as InvoiceWindow).changed.set(true);
    opened.close({ discarded: { id: 'doc-1', fileName: 'RE-2026-11-4711.pdf' } });
    await settle(fixture);
    http.expectOne(SEARCH_COUNTS).flush(COUNTED);
    list(http).flush({ invoices: [] });
    await settle(fixture);

    expect(globalThis.document.activeElement?.id).toBe('invoices');
  });

  it('shows the invoices that need action in their own view', async () => {
    const { fixture, http } = await render();
    http.expectOne(SEARCH_COUNTS).flush(COUNTED);
    list(http).flush({ invoices: [invoice('inv-1')] });
    await settle(fixture);

    clickButton(fixture, 'Action needed 1');
    fixture.detectChanges();
    const request = list(http);
    expect(param(request, 'view')).toBe('ACTION_NEEDED');
    request.flush({ invoices: [invoice('inv-9', { status: 'ACTION_NEEDED' })] });
    await settle(fixture);
    // No sum of the view before under this one while its own is counted.
    expect(text(fixture)).not.toContain('credits and corrections taken off');
    // The filters' counts and the sum follow the view.
    const counting = http.expectOne(SEARCH_COUNTS);
    expect(counting.request.body).toEqual(expect.objectContaining({ view: 'ACTION_NEEDED' }));
    counting.flush(COUNTED);
    await settle(fixture);

    expect(tabs(fixture)).toEqual(['All 3', 'Action needed 1 (on)']);
    expect(rows(fixture)).toEqual([
      'Kaiser Bürobedarf GmbH Invoice · RE-2026-11-4711 Invoice date Nov 16, 2026 – no due date – no amount Action needed',
    ]);
    // Picking the view shown again asks for nothing.
    clickButton(fixture, 'Action needed 1');
    http.expectNone((each) => each.url === LIST);
  });

  it('says how invoices come about while there are none, and leads to the inbox', async () => {
    const { fixture, http } = await render();
    http.expectOne(SEARCH_COUNTS).flush(counted(0, 0));
    list(http).flush({ invoices: [] });
    await settle(fixture);

    expect(text(fixture)).toContain('No invoices yet');
    // A viewer cannot upload, so is not asked to.
    expect(text(fixture)).toContain('as soon as documents in the inbox are analysed');
    expect(text(fixture)).not.toContain('upload documents');
    const link = fixture.nativeElement.querySelector('a[href="/inbox"]') as HTMLAnchorElement;
    expect(link.textContent?.trim()).toBe('Go to the inbox');
    expect(status(fixture)).toBe('No invoices yet');

    clickButton(fixture, 'Action needed 0');
    fixture.detectChanges();
    list(http).flush({ invoices: [] });
    await settle(fixture);
    expect(text(fixture)).toContain('No action needed');
    expect(status(fixture)).toBe('No action needed');
    expect(fixture.nativeElement.querySelector('a[href="/inbox"]')).toBeNull();
  });

  it('asks those who may upload to upload documents', async () => {
    const { fixture, http } = await render(ACCOUNTANT);
    http.expectOne(SEARCH_COUNTS).flush(counted(0, 0));
    list(http).flush({ invoices: [] });
    await settle(fixture);

    expect(text(fixture)).toContain('upload documents in the inbox');
  });

  it('says that a page is not all of them', async () => {
    const { fixture, http } = await render();
    http.expectOne(SEARCH_COUNTS).flush(COUNTED);
    list(http).flush({
      invoices: [invoice('inv-1'), invoice('inv-2')],
      nextArrivedAt: '2026-11-17T08:00:00Z',
      nextDocumentId: 'doc-inv-2',
    });
    await settle(fixture);

    expect(status(fixture)).toBe('First 2 invoices shown, more can be loaded');
  });

  // The list goes with the old result: focus that moved into it waits on the list, not the page.
  it('keeps focus on the list when a search replaces the rows focus was on', async () => {
    const { fixture, http } = await render();
    http.expectOne(SEARCH_COUNTS).flush(COUNTED);
    list(http).flush({ invoices: [invoice('inv-1')] });
    await settle(fixture);
    const input = fixture.nativeElement.querySelector('ui-search-field input') as HTMLInputElement;
    input.value = 'kaiser';
    input.dispatchEvent(new Event('input'));
    (fixture.nativeElement.querySelector('#invoice-inv-1') as HTMLElement).focus();
    await pause();
    fixture.detectChanges();
    await settle(fixture);

    expect(globalThis.document.activeElement?.id).toBe('invoices');
    http.expectOne(SEARCH_COUNTS).flush(COUNTED);
    http.expectOne(SEARCH).flush({ invoices: [] });
  });

  it('shows a skeleton while the invoices load', async () => {
    const { fixture, http } = await render();
    http.expectOne(SEARCH_COUNTS).flush(COUNTED);

    expect(text(fixture)).toContain('Loading invoices…');
    expect(fixture.nativeElement.querySelectorAll('ul[aria-hidden="true"] li').length).toBe(4);
    expect(status(fixture)).toBe('Loading invoices…');
    list(http).flush({ invoices: [invoice('inv-1')] });
  });

  it('says when the invoices cannot be loaded, and loads them again on request', async () => {
    const { fixture, http } = await render();
    http.expectOne(SEARCH_COUNTS).flush(COUNTED);
    list(http).flush(null, { status: 500, statusText: 'Server Error' });
    await settle(fixture);

    expect(text(fixture)).toContain(
      'The invoices could not be loaded. Please try again in a few minutes.',
    );

    clickButton(fixture, 'Try again');
    fixture.detectChanges();
    http.expectOne(SEARCH_COUNTS).flush(COUNTED);
    list(http).flush({ invoices: [invoice('inv-1')] });
    await settle(fixture);
    await settle(fixture);
    expect(rows(fixture).length).toBe(1);
    expect(globalThis.document.activeElement?.id).toBe('invoice-inv-1');
  });

  it('wraps a long sender and number instead of cutting them off', async () => {
    const { fixture, http } = await render();
    http.expectOne(SEARCH_COUNTS).flush(COUNTED);
    const sender =
      'Generalunternehmer Bau- und Projektentwicklungsgesellschaft Musterstadt-Süd mbH & Co. KG';
    const number = 'AR-2026/000781/Abschlag-07-von-12/Baustelle-Musterstraße-123';
    list(http).flush({ invoices: [invoice('inv-1', { sender, number })] });
    await settle(fixture);

    const row = fixture.nativeElement.querySelector('#invoice-inv-1') as HTMLElement;
    expect(row.textContent).toContain(sender);
    expect(row.textContent).toContain(number);
    expect(row.querySelectorAll('.wrap-anywhere').length).toBe(2);
  });

  // ADR 0036: what is searched for never appears in a URL, where logs and history keep it.
  it('searches sender and number by POST once typing pauses, and counts the matches', async () => {
    const { fixture, http } = await render();
    http.expectOne(SEARCH_COUNTS).flush(COUNTED);
    list(http).flush({ invoices: [invoice('inv-1'), invoice('inv-2')] });
    await settle(fixture);

    await type(fixture, 'kaiser');
    const request = http.expectOne({ url: SEARCH, method: 'POST' });
    expect(request.request.urlWithParams).toBe(SEARCH);
    expect(request.request.body).toEqual({
      view: 'ALL',
      query: 'kaiser',
      beforeArrivedAt: null,
      beforeDocumentId: null,
      size: 50,
      taxCase: null,
      payment: null,
      currency: null,
    });
    const counting = http.expectOne({ url: SEARCH_COUNTS, method: 'POST' });
    expect(counting.request.body).toEqual({
      query: 'kaiser',
      view: 'ALL',
      taxCase: null,
      payment: null,
      currency: null,
    });
    counting.flush(counted(1, 0));
    request.flush({ invoices: [invoice('inv-1')] });
    await settle(fixture);

    expect(rows(fixture).length).toBe(1);
    expect(tabs(fixture)).toEqual(['All 1 (on)', 'Action needed 0']);
  });

  it('says when a search finds nothing, and resets it to the whole view', async () => {
    const { fixture, http } = await render();
    http.expectOne(SEARCH_COUNTS).flush(COUNTED);
    list(http).flush({ invoices: [invoice('inv-1')] });
    await settle(fixture);

    await type(fixture, 'nichts');
    http.expectOne(SEARCH_COUNTS).flush(counted(0, 0));
    http.expectOne(SEARCH).flush({ invoices: [] });
    await settle(fixture);
    expect(text(fixture)).toContain('No invoices found');
    expect(text(fixture)).toContain('No invoice in this view matches the search.');
    expect(status(fixture)).toBe('No invoices found');

    clickButton(fixture, 'Reset search');
    fixture.detectChanges();
    http.expectOne(SEARCH_COUNTS).flush(COUNTED);
    list(http).flush({ invoices: [invoice('inv-1')] });
    await settle(fixture);
    await settle(fixture);
    expect(rows(fixture).length).toBe(1);
    expect(globalThis.document.activeElement?.closest('ui-search-field')).not.toBeNull();
  });

  // Async work assumes the world changed meanwhile: a slower answer for an earlier search is dropped.
  it('shows only the answer for the latest search', async () => {
    const { fixture, http } = await render();
    http.expectOne(SEARCH_COUNTS).flush(COUNTED);
    list(http).flush({ invoices: [invoice('inv-1')] });
    await settle(fixture);

    await type(fixture, 'kai');
    const earlier = http.expectOne(SEARCH);
    const earlierCounts = http.expectOne(SEARCH_COUNTS);
    await type(fixture, 'kaiser');
    const later = http.expectOne(SEARCH);
    http.expectOne(SEARCH_COUNTS).flush(counted(1, 0));
    later.flush({ invoices: [invoice('inv-1')] });
    earlier.flush({ invoices: [invoice('inv-1'), invoice('inv-2')] });
    earlierCounts.flush(counted(2, 0));
    await settle(fixture);

    expect(rows(fixture).length).toBe(1);
    expect(tabs(fixture)).toEqual(['All 1 (on)', 'Action needed 0']);
  });

  it('loads more invoices where the page before ended', async () => {
    const { fixture, http } = await render();
    http.expectOne(SEARCH_COUNTS).flush(COUNTED);
    list(http).flush({
      invoices: [invoice('inv-1')],
      nextArrivedAt: '2026-11-17T08:00:00Z',
      nextDocumentId: 'doc-inv-1',
    });
    await settle(fixture);

    clickButton(fixture, 'Load more invoices');
    const failed = list(http);
    expect(param(failed, 'beforeArrivedAt')).toBe('2026-11-17T08:00:00Z');
    expect(param(failed, 'beforeDocumentId')).toBe('doc-inv-1');
    failed.flush(null, { status: 500, statusText: 'Server Error' });
    await settle(fixture);
    expect(rows(fixture).length).toBe(1);

    clickButton(fixture, 'Load more invoices');
    list(http).flush({ invoices: [invoice('inv-2')] });
    await settle(fixture);
    await settle(fixture);

    expect(rows(fixture).length).toBe(2);
    expect(text(fixture)).not.toContain('Load more invoices');
    expect(status(fixture)).toBe('More invoices loaded: 1.');
    expect(globalThis.document.activeElement?.id).toBe('invoice-inv-2');
  });

  // Async work assumes the world changed meanwhile: a page for the view before is not added to this one.
  it('drops a further page that arrives after another view was picked', async () => {
    const { fixture, http } = await render();
    http.expectOne(SEARCH_COUNTS).flush(COUNTED);
    list(http).flush({
      invoices: [invoice('inv-1')],
      nextArrivedAt: '2026-11-17T08:00:00Z',
      nextDocumentId: 'doc-inv-1',
    });
    await settle(fixture);

    clickButton(fixture, 'Load more invoices');
    const more = list(http);
    clickButton(fixture, 'Action needed 1');
    fixture.detectChanges();
    const view = list(http);
    view.flush({ invoices: [invoice('inv-9', { status: 'ACTION_NEEDED' })] });
    more.flush({ invoices: [invoice('inv-2')] });
    await settle(fixture);

    expect(rows(fixture)).toEqual([
      'Kaiser Bürobedarf GmbH Invoice · RE-2026-11-4711 Invoice date Nov 16, 2026 – no due date – no amount Action needed',
    ]);
  });

  it('says when too many requests were sent, rather than that loading failed', async () => {
    const { fixture, http } = await render();
    http.expectOne(SEARCH_COUNTS).flush(COUNTED);
    list(http).flush(null, {
      status: 429,
      statusText: 'Too Many Requests',
      headers: { 'Retry-After': '60' },
    });
    await settle(fixture);

    expect(text(fixture)).not.toContain('The invoices could not be loaded.');
    expect(text(fixture)).toContain('Try again');
  });

  // Focus never falls back to the page: while the list loads it waits on the list, and a second
  // failure gives it back to the button.
  it('keeps focus off the page while trying again, and on the button when it fails again', async () => {
    const { fixture, http } = await render();
    http.expectOne(SEARCH_COUNTS).flush(COUNTED);
    list(http).flush(null, { status: 500, statusText: 'Server Error' });
    await settle(fixture);
    (fixture.nativeElement.querySelector('#invoices-retry') as HTMLButtonElement).focus();

    clickButton(fixture, 'Try again');
    fixture.detectChanges();
    await settle(fixture);
    expect(globalThis.document.activeElement?.id).toBe('invoices');
    http.expectOne(SEARCH_COUNTS).flush(COUNTED);
    list(http).flush(null, { status: 500, statusText: 'Server Error' });
    await settle(fixture);
    await settle(fixture);

    expect(globalThis.document.activeElement?.id).toBe('invoices-retry');
  });

  // Focus never falls back to the page: with nothing loaded, it goes to what says so.
  it('moves focus to the empty view when trying again finds no invoices', async () => {
    const { fixture, http } = await render();
    http.expectOne(SEARCH_COUNTS).flush(COUNTED);
    list(http).flush(null, { status: 500, statusText: 'Server Error' });
    await settle(fixture);

    clickButton(fixture, 'Try again');
    fixture.detectChanges();
    http.expectOne(SEARCH_COUNTS).flush(counted(0, 0));
    list(http).flush({ invoices: [] });
    await settle(fixture);
    await settle(fixture);

    expect(globalThis.document.activeElement?.id).toBe('invoices-empty');
  });

  it('shows the views without counts when they cannot be counted', async () => {
    const { fixture, http } = await render();
    http.expectOne(SEARCH_COUNTS).flush(null, { status: 500, statusText: 'Server Error' });
    list(http).flush({ invoices: [invoice('inv-1')] });
    await settle(fixture);

    expect(tabs(fixture)).toEqual(['All (on)', 'Action needed']);
  });

  it('loads the permissions again when the invoices are no longer allowed', async () => {
    const { fixture, http } = await render();
    http.expectOne(SEARCH_COUNTS).flush(COUNTED);
    list(http).flush(null, { status: 403, statusText: 'Forbidden' });
    await settle(fixture);

    // Rights come with the list of organizations, loaded again so the navigation follows them.
    http
      .expectOne('/api/organizations')
      .flush([{ ...organization('org-1', 'Muster GmbH'), permissions: VIEWER }]);
    await settle(fixture);
    http
      .match('/api/auth/organization')
      .forEach((request) =>
        request.flush({ accessToken: accessToken('user-1', 'org-1'), expiresIn: 900 }),
      );
    await settle(fixture);
    expect(text(fixture)).toContain('The invoices could not be loaded.');
  });

  // #429, design canvas version 157: the amount, how it is due, the tax case, and the sum.
  describe('with the amounts', () => {
    // A day relative to today, as the server gives it: due dates are calendar days.
    function inDays(days: number): string {
      const day = new Date();
      day.setDate(day.getDate() + days);
      return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
    }

    function menu(fixture: ComponentFixture<unknown>): HTMLButtonElement {
      return (fixture.nativeElement as HTMLElement).querySelector('ui-filter-menu button')!;
    }

    async function choose(fixture: ComponentFixture<unknown>, legend: string, label: string) {
      if (menu(fixture).getAttribute('aria-expanded') !== 'true') {
        menu(fixture).click();
        await settle(fixture);
      }
      const group = Array.from(
        globalThis.document.querySelectorAll('.cdk-overlay-container fieldset'),
      ).find((fieldset) => fieldset.querySelector('legend')?.textContent?.trim() === legend)!;
      Array.from(group.querySelectorAll('label'))
        .find((each) => each.textContent?.trim() === label)!
        .querySelector('input')!
        .click();
      await settle(fixture);
    }

    function chips(fixture: ComponentFixture<unknown>): string[] {
      return Array.from(
        (fixture.nativeElement as HTMLElement).querySelectorAll('ui-filter-chip button'),
      ).map((chip) => chip.getAttribute('aria-label') ?? '');
    }

    it('shows the amount, how it is due and the tax case, and what is found comes to', async () => {
      const { fixture, http } = await render();
      http.expectOne(SEARCH_COUNTS).flush(
        counted(3, 1, {
          sums: [
            { currency: 'EUR', amount: 1402.89 },
            { currency: null, amount: 1152 },
          ],
        }),
      );
      list(http).flush({
        invoices: [
          invoice('inv-1', {
            gross: 1479.05,
            currency: 'EUR',
            dueDate: inDays(3),
            dueInDays: 3,
            payment: 'SOON',
          }),
          invoice('inv-2', {
            gross: 410,
            currency: 'EUR',
            dueDate: inDays(-10),
            dueInDays: -10,
            payment: 'OVERDUE',
            taxCase: 'REVERSE_CHARGE',
          }),
          invoice('inv-3', {
            gross: 1152,
            currency: null,
            payment: 'PAID',
            paymentMethod: 'CARD',
            taxCase: 'UNCLEAR',
          }),
        ],
      });
      await settle(fixture);

      const shown = rows(fixture);
      expect(shown[0]).toContain('due in 3 days');
      expect(shown[0]).toContain('€1,479.05');
      // Regular taxation, the usual case: no tag.
      expect(shown[0]).not.toContain('Tax case');
      expect(shown[1]).toContain('Reverse charge');
      expect(shown[1]).toContain('10 days overdue');
      expect(shown[2]).toContain('Tax case unclear');
      expect(shown[2]).toContain('paid · Card');
      expect(shown[2]).toContain('1,152.00 currency unclear');
      // The urgency in words and in its tone, never in the colour alone.
      const urgent = Array.from(
        (fixture.nativeElement as HTMLElement).querySelectorAll('li[id] .text-attention-ink'),
      ).map((each) => each.textContent?.trim());
      expect(urgent).toEqual(['due in 3 days']);
      expect(text(fixture)).toContain(
        '3 invoices · together €1,402.89 and 1,152.00 (currency unclear)',
      );
    });

    it('narrows the list by a filter, shows it as a chip, and takes it off again', async () => {
      const { fixture, http } = await render();
      http
        .expectOne(SEARCH_COUNTS)
        .flush(counted(3, 1, { taxCases: { REGULAR: 2, REVERSE_CHARGE: 1 } }));
      list(http).flush({ invoices: [invoice('inv-1'), invoice('inv-2'), invoice('inv-3')] });
      await settle(fixture);

      await choose(fixture, 'Tax case', 'Reverse charge (1)');
      const search = http.expectOne({ url: SEARCH, method: 'POST' });
      expect(search.request.body).toEqual(
        expect.objectContaining({ taxCase: 'REVERSE_CHARGE', payment: null, currency: null }),
      );
      const counting = http.expectOne(SEARCH_COUNTS);
      expect(counting.request.body).toEqual(
        expect.objectContaining({ taxCase: 'REVERSE_CHARGE', view: 'ALL' }),
      );
      counting.flush(counted(1, 0, { taxCases: { REGULAR: 2, REVERSE_CHARGE: 1 } }));
      search.flush({ invoices: [invoice('inv-2', { taxCase: 'REVERSE_CHARGE' })] });
      await settle(fixture);
      expect(rows(fixture).length).toBe(1);
      expect(chips(fixture)).toEqual(['Remove filter: Tax case: Reverse charge']);
      // One filter: no button to remove them all.
      expect(text(fixture)).not.toContain('Remove all filters');

      await choose(fixture, 'Payment', 'Overdue (0)');
      http.expectOne(SEARCH).flush({ invoices: [] });
      http.expectOne(SEARCH_COUNTS).flush(counted(0, 0));
      await settle(fixture);
      expect(chips(fixture).length).toBe(2);
      // Filtered to nothing: said so, with a way back that says it takes the filters off too.
      expect(text(fixture)).toContain('No invoices found');
      expect(text(fixture)).toContain(
        'No invoice in this view matches the search and the filters.',
      );
      expect(text(fixture)).toContain('Reset search and filters');

      clickButton(fixture, 'Remove all filters');
      await settle(fixture);
      list(http).flush({ invoices: [invoice('inv-1')] });
      http.expectOne(SEARCH_COUNTS).flush(COUNTED);
      await settle(fixture);
      expect(chips(fixture)).toEqual([]);
      expect(globalThis.document.activeElement).toBe(menu(fixture));
    });
  });
});
