import { Dialog } from '@angular/cdk/dialog';
import { DATE_PIPE_DEFAULT_OPTIONS } from '@angular/common';
import { HttpTestingController, TestRequest } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { AnalysisResult, DocumentCounts, DocumentSummary, Permission } from '../api';
import {
  accessToken,
  authPageProviders,
  clickButton,
  findButton,
  settle,
  signIn,
  text,
} from '../auth/testing';
import { InvoiceWindow } from '../invoice/invoice-window';
import { Organizations } from '../organization/organizations';
import { ACCOUNTANT, answerSelection, organization, OWNER, VIEWER } from '../organization/testing';
import { Inbox } from './inbox';
import { PdfRenderer } from './pdf-renderer';

const LIST = '/api/organizations/current/documents';
const COUNTS = '/api/organizations/current/documents/counts';
const SEARCH = `${LIST}/search`;
const SEARCH_COUNTS = `${LIST}/search/counts`;
const UPLOADERS = `${LIST}/uploaders`;
const ANALYSIS = `${LIST}/analysis`;

const ANNA = { firstName: 'Anna', lastName: 'Neumann', email: null };
const FORMER = { firstName: null, lastName: null, email: null };

function document(
  id: string,
  fileName: string,
  details: Partial<DocumentSummary> = {},
): DocumentSummary {
  return {
    id,
    fileName,
    size: 182_000,
    sha256: '9f2c41e8' + '0'.repeat(56),
    uploadedBy: ANNA,
    uploadedAt: '2026-11-16T09:12:00Z',
    state: 'RECEIVED',
    duplicateOf: null,
    discardedAt: null,
    invoiceChecked: false,
    ...details,
  };
}

function discarded(id: string, fileName: string, details: Partial<DocumentSummary> = {}) {
  return document(id, fileName, {
    discardedAt: '2026-11-14T10:00:00Z',
    discardedBy: { firstName: 'Lea', lastName: 'Koch', email: null },
    ...details,
  });
}

const COUNTED: DocumentCounts = { inbox: 5, attention: 1, trash: 3 };

const INVOICE = '/api/organizations/current/invoices/inv-1';

describe('Inbox', () => {
  afterEach(() => {
    // The dialog lives outside the fixture, in the CDK overlay container.
    globalThis.document.querySelectorAll('.cdk-overlay-container').forEach((each) => each.remove());
  });

  async function render(permissions: Permission[] = OWNER) {
    TestBed.configureTestingModule({
      // The times below are UTC; without this they would shift with the machine's time zone.
      providers: [
        ...authPageProviders,
        { provide: DATE_PIPE_DEFAULT_OPTIONS, useValue: { timezone: 'UTC' } },
        // PDF.js needs a real browser; the window's own tests cover the drawing.
        {
          provide: PdfRenderer,
          useValue: {
            open: async () => ({
              pageCount: 1,
              draw: async () => undefined,
              pageWidth: async () => 794,
              close: () => undefined,
            }),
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
    const fixture = TestBed.createComponent(Inbox);
    fixture.detectChanges();
    return { fixture, http };
  }

  function list(http: HttpTestingController): TestRequest {
    return http.expectOne((request) => request.url === LIST && request.method === 'GET');
  }

  function counts(http: HttpTestingController, answer: DocumentCounts = COUNTED) {
    http.expectOne(COUNTS).flush(answer);
  }

  // As the server reads it: the client encodes the values itself.
  function param(request: TestRequest, name: string): string | null {
    return new URL(request.request.urlWithParams, 'http://localhost').searchParams.get(name);
  }

  // Each piece of text on its own, as it is read: the PDF mark and the file name are two.
  function words(element: Element): string {
    const walker = globalThis.document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const pieces: string[] = [];
    while (walker.nextNode()) {
      pieces.push(walker.currentNode.textContent ?? '');
    }
    return pieces.join(' ').replace(/\s+/g, ' ').trim();
  }

  function rows(fixture: ComponentFixture<unknown>): string[] {
    return Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('li[id]')).map(
      (row) =>
        Array.from(row.children)
          .filter((part) => !part.classList.contains('sr-only'))
          .map(words)
          .join(' | '),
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

  async function trash(fixture: ComponentFixture<unknown>, http: HttpTestingController) {
    clickButton(fixture, 'Trash 3');
    fixture.detectChanges();
    const request = list(http);
    expect(param(request, 'view')).toBe('TRASH');
    request.flush({
      documents: [
        discarded('doc-5', 'Newsletter_November.pdf', { size: 640_000 }),
        discarded('doc-3', 'RE-2026-11-4711 (1).pdf'),
        discarded('doc-7', 'Werbung_Bürobedarf.pdf', { size: 1_100_000 }),
      ],
    });
    await settle(fixture);
  }

  function dialog(): HTMLElement {
    return globalThis.document.querySelector('[role="alertdialog"]')!;
  }

  function dialogButton(label: string): HTMLButtonElement {
    return Array.from(dialog().querySelectorAll('button')).find(
      (button) => button.textContent?.trim() === label,
    )!;
  }

  it('lists the inbox newest first, with who uploaded each document, when and its state', async () => {
    const { fixture, http } = await render();
    counts(http);

    const request = list(http);
    expect(param(request, 'view')).toBe('INBOX');
    request.flush({
      documents: [
        document('doc-1', 'RE-2026-11-4711.pdf'),
        document('doc-3', 'RE-2026-11-4711 (1).pdf', {
          state: 'NEEDS_ATTENTION',
          duplicateOf: 'doc-1',
          uploadedBy: { firstName: 'Tobias', lastName: 'Weber', email: null },
          uploadedAt: '2026-11-15T17:03:00Z',
        }),
        document('doc-4', 'Tankquittung_Aral_14-11.pdf', {
          size: 1_200_000,
          uploadedBy: { firstName: null, lastName: null, email: 'tobias@muster.de' },
          uploadedAt: '2025-12-30T11:26:00Z',
        }),
      ],
    });
    await settle(fixture);

    expect(tabs(fixture)).toEqual(['All 5 (on)', 'Action needed 1', 'Trash 3']);
    expect(rows(fixture)).toEqual([
      'RE-2026-11-4711.pdf 182 KB | Anna Neumann | 11/16, 09:12 AM | Received',
      'RE-2026-11-4711 (1).pdf 182 KB | Tobias Weber | 11/15, 05:03 PM | Duplicate',
      // A current member without a name by address; another year with its year.
      'Tankquittung_Aral_14-11.pdf 1.2 MB | tobias@muster.de | 12/30/2025, 11:26 AM | Received',
    ]);
    expect(status(fixture)).toBe('3 documents');
    // Named by what it holds, in the list of regions as well.
    expect(fixture.nativeElement.querySelector('section')?.getAttribute('aria-label')).toBe(
      'Documents: All',
    );
    // The notices' live region is rendered before any notice, so the first one is read out.
    const live = fixture.nativeElement.querySelector('[aria-live="polite"]') as HTMLElement;
    expect(live.className).not.toContain('hidden');
    expect(text(fixture)).toContain('All documents uploaded for Muster GmbH.');
  });

  it('shows the documents that need action in their own view', async () => {
    const { fixture, http } = await render();
    counts(http);
    list(http).flush({ documents: [document('doc-1', 'RE-2026-11-4711.pdf')] });
    await settle(fixture);

    clickButton(fixture, 'Action needed 1');
    fixture.detectChanges();
    const request = list(http);
    expect(param(request, 'view')).toBe('ATTENTION');
    request.flush({
      documents: [document('doc-3', 'RE-2026-11-4711 (1).pdf', { state: 'NEEDS_ATTENTION' })],
    });
    await settle(fixture);

    expect(tabs(fixture)).toEqual(['All 5', 'Action needed 1 (on)', 'Trash 3']);
    expect(rows(fixture)).toEqual([
      'RE-2026-11-4711 (1).pdf 182 KB | Anna Neumann | 11/16, 09:12 AM | Duplicate',
    ]);
  });

  it('shows the views without counts while they load, and loading documents', async () => {
    const { fixture, http } = await render();

    expect(tabs(fixture)).toEqual(['All (on)', 'Action needed', 'Trash']);
    expect(text(fixture)).toContain('Loading documents…');
    expect(status(fixture)).toBe('Loading documents…');
    expect(fixture.nativeElement.querySelector('li[id]')).toBeNull();

    counts(http);
    list(http).flush({ documents: [] });
    await settle(fixture);
    expect(text(fixture)).not.toContain('Loading documents…');
  });

  it('says what each empty view holds, by what the member may do', async () => {
    const { fixture, http } = await render();
    counts(http, { inbox: 0, attention: 0, trash: 0 });
    list(http).flush({ documents: [] });
    await settle(fixture);
    expect(text(fixture)).toContain('No documents yet');
    expect(text(fixture)).toContain('Upload the first invoices.');
    expect(status(fixture)).toBe('No documents yet');

    clickButton(fixture, 'Action needed 0');
    fixture.detectChanges();
    list(http).flush({ documents: [] });
    await settle(fixture);
    expect(text(fixture)).toContain('No action needed');

    clickButton(fixture, 'Trash 0');
    fixture.detectChanges();
    list(http).flush({ documents: [] });
    await settle(fixture);
    expect(text(fixture)).toContain('The trash is empty');
    expect(text(fixture)).toContain(
      'Discarded documents stay here until the end of the following year',
    );
  });

  it('leads members who may upload to the upload page, from the header and an empty inbox', async () => {
    const { fixture, http } = await render(ACCOUNTANT);
    counts(http, { inbox: 0, attention: 0, trash: 0 });
    list(http).flush({ documents: [] });
    await settle(fixture);

    const links = Array.from(
      fixture.nativeElement.querySelectorAll('a[href="/inbox/upload"]') as NodeListOf<HTMLElement>,
    ).map((link) => link.textContent?.replace(/\s+/g, ' ').trim());
    expect(links).toEqual(['Upload documents', 'Upload the first documents']);
  });

  it('tells a viewer that documents appear once someone uploads them', async () => {
    const { fixture, http } = await render(VIEWER);
    counts(http, { inbox: 0, attention: 0, trash: 0 });
    list(http).flush({ documents: [] });
    await settle(fixture);

    expect(text(fixture)).toContain('As soon as someone uploads documents, they appear here.');
    expect(fixture.nativeElement.querySelector('a[href="/inbox/upload"]')).toBeNull();
    expect(text(fixture)).not.toContain('Upload the first invoices.');
  });

  it('says when the documents cannot be loaded and loads them again on request', async () => {
    const { fixture, http } = await render();
    counts(http);
    list(http).flush(null, { status: 503, statusText: 'Unavailable' });
    await settle(fixture);

    expect(fixture.nativeElement.querySelector('[role="alert"]')?.textContent).toContain(
      'The documents could not be loaded. Please try again in a few minutes.',
    );

    clickButton(fixture, 'Try again');
    fixture.detectChanges();
    counts(http);
    list(http).flush({ documents: [document('doc-1', 'RE-2026-11-4711.pdf')] });
    await settle(fixture);
    await settle(fixture);

    expect(fixture.nativeElement.querySelector('[role="alert"]')).toBeNull();
    // Focus does not stay on the button that is gone.
    expect(globalThis.document.activeElement?.id).toBe('document-doc-1');
  });

  it('breaks long names anywhere, so a row never gets wider than the page', async () => {
    const { fixture, http } = await render();
    counts(http);
    const name =
      'Eingangsrechnung_Generalunternehmer_Baustelle_Musterstraße_123_Abschlagszahlung_Nr_7_von_12.pdf';
    list(http).flush({
      documents: [
        document('doc-1', name, {
          size: 19_800_000,
          uploadedBy: {
            firstName: 'Maximiliane Wilhelmine',
            lastName: 'von Hohenzollern-Sigmaringen',
            email: null,
          },
        }),
      ],
    });
    await settle(fixture);

    const row = fixture.nativeElement.querySelector('li[id]') as HTMLElement;
    const file = Array.from(row.querySelectorAll('span')).find(
      (span) => span.textContent?.trim() === name,
    )!;
    expect(file.className).toContain('wrap-anywhere');
    expect(rows(fixture)[0]).toContain(
      '19.8 MB | Maximiliane Wilhelmine von Hohenzollern-Sigmaringen',
    );
  });

  it('shows the trash with when, by whom and until when each document is kept', async () => {
    const { fixture, http } = await render();
    counts(http);
    list(http).flush({ documents: [] });
    await settle(fixture);

    clickButton(fixture, 'Trash 3');
    fixture.detectChanges();
    list(http).flush({
      documents: [
        discarded('doc-5', 'Newsletter_November.pdf', { size: 640_000 }),
        // Already 2027 in Germany: kept until the end of 2028 (ADR 0031).
        discarded('doc-8', 'Silvester.pdf', {
          discardedAt: '2026-12-31T23:30:00Z',
          discardedBy: FORMER,
          uploadedBy: FORMER,
        }),
      ],
    });
    await settle(fixture);

    expect(rows(fixture)).toEqual([
      'Newsletter_November.pdf 640 KB · uploaded by Anna Neumann | Discarded on Nov 14, 2026 by Lea Koch Will be deleted after Dec 31, 2027 | Restore Delete for good',
      'Silvester.pdf 182 KB · uploaded by a former member | Discarded on Dec 31, 2026 by a former member Will be deleted after Dec 31, 2028 | Restore Delete for good',
    ]);
    expect(text(fixture)).not.toContain('Only owners and administrators can delete for good.');
  });

  it('lets an accountant restore but not delete for good, and says who can', async () => {
    const { fixture, http } = await render(ACCOUNTANT);
    counts(http);
    list(http).flush({ documents: [] });
    await settle(fixture);
    await trash(fixture, http);

    expect(findButton(fixture, 'Restore')).toBeDefined();
    expect(findButton(fixture, 'Delete for good')).toBeUndefined();
    expect(text(fixture)).toContain(
      'Only owners and administrators can delete for good. What you do not restore is deleted on the day shown.',
    );
  });

  it('shows a viewer the trash without actions', async () => {
    const { fixture, http } = await render(VIEWER);
    counts(http);
    list(http).flush({ documents: [] });
    await settle(fixture);
    await trash(fixture, http);

    expect(findButton(fixture, 'Restore')).toBeUndefined();
    expect(findButton(fixture, 'Delete for good')).toBeUndefined();
    expect(text(fixture)).toContain(
      'Accountants, administrators and owners can restore; only owners and administrators can delete for good.',
    );
  });

  it('restores a document to the inbox and moves focus to the row that takes its place', async () => {
    const { fixture, http } = await render();
    counts(http);
    list(http).flush({ documents: [] });
    await settle(fixture);
    await trash(fixture, http);

    const restore = Array.from(
      fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>,
    ).filter((button) => button.textContent?.trim() === 'Restore')[1];
    // Each row's button names its document as well.
    const described = restore.getAttribute('aria-describedby')!;
    expect(globalThis.document.getElementById(described)?.textContent).toBe(
      'RE-2026-11-4711 (1).pdf',
    );
    restore.click();
    fixture.detectChanges();
    http
      .expectOne({ url: `${LIST}/doc-3/restore`, method: 'POST' })
      .flush(document('doc-3', 'RE-2026-11-4711 (1).pdf'));
    await settle(fixture);
    counts(http, { inbox: 6, attention: 1, trash: 2 });
    await settle(fixture);

    expect(rows(fixture).map((row) => row.split(' ')[0])).toEqual([
      'Newsletter_November.pdf',
      'Werbung_Bürobedarf.pdf',
    ]);
    expect(text(fixture)).toContain('“RE-2026-11-4711 (1).pdf” is back in the inbox.');
    expect(tabs(fixture)).toEqual(['All 6', 'Action needed 1', 'Trash 2 (on)']);
    expect(globalThis.document.activeElement?.id).toBe('document-doc-7');

    // The notice goes with its button; focus stays in the page.
    fixture.nativeElement.querySelector('[role="status"] button[aria-label="Close"]').click();
    await settle(fixture);
    expect(text(fixture)).not.toContain('is back in the inbox');
    expect(globalThis.document.activeElement?.id).toBe('documents');
  });

  it('deletes a document for good only once the member confirms it is no voucher', async () => {
    const { fixture, http } = await render();
    counts(http);
    list(http).flush({ documents: [] });
    await settle(fixture);
    await trash(fixture, http);

    clickButton(fixture, 'Delete for good');
    await settle(fixture);
    // Focus starts on the safe choice (alertdialog pattern).
    expect(globalThis.document.activeElement?.textContent?.trim()).toBe('Cancel');
    expect(dialog().textContent).toContain('Delete for good?');
    // Named in the dialog, so the member sees which file goes.
    expect(dialog().querySelector('li')?.textContent).toContain('Newsletter_November.pdf');
    expect(dialog().textContent).toContain(
      '640 KB · checksum 9f2c41e8… · in the trash since Nov 14, 2026',
    );
    const remove = dialogButton('Delete for good');
    expect(remove.disabled).toBe(true);

    dialog().querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
    await settle(fixture);
    expect(remove.disabled).toBe(false);
    remove.click();
    await settle(fixture);

    http.expectOne({ url: `${LIST}/doc-5`, method: 'DELETE' }).flush(null, {
      status: 204,
      statusText: 'No Content',
    });
    await settle(fixture);
    counts(http, { inbox: 5, attention: 1, trash: 2 });
    await settle(fixture);

    expect(rows(fixture).length).toBe(2);
    expect(text(fixture)).toContain(
      '“Newsletter_November.pdf” was deleted for good. The audit log notes that the file existed.',
    );
  });

  it('deletes nothing when the member cancels', async () => {
    const { fixture, http } = await render();
    counts(http);
    list(http).flush({ documents: [] });
    await settle(fixture);
    await trash(fixture, http);

    clickButton(fixture, 'Delete for good');
    await settle(fixture);
    dialogButton('Cancel').click();
    await settle(fixture);

    http.expectNone({ method: 'DELETE' });
    expect(rows(fixture).length).toBe(3);
  });

  it('takes a document out of the trash that someone else restored meanwhile', async () => {
    const { fixture, http } = await render();
    counts(http);
    list(http).flush({ documents: [] });
    await settle(fixture);
    await trash(fixture, http);

    clickButton(fixture, 'Restore');
    fixture.detectChanges();
    http.expectOne(`${LIST}/doc-5/restore`).flush(null, { status: 409, statusText: 'Conflict' });
    await settle(fixture);
    counts(http);
    await settle(fixture);

    expect(rows(fixture).length).toBe(2);
    expect(fixture.nativeElement.querySelector('[role="alert"]')?.textContent).toContain(
      '“Newsletter_November.pdf” was changed by someone else meanwhile and is no longer in the trash.',
    );
  });

  it('takes a document out of the trash that someone else deleted meanwhile, and says so', async () => {
    const { fixture, http } = await render();
    counts(http);
    list(http).flush({ documents: [] });
    await settle(fixture);
    await trash(fixture, http);

    clickButton(fixture, 'Restore');
    fixture.detectChanges();
    http.expectOne(`${LIST}/doc-5/restore`).flush(null, { status: 404, statusText: 'Not Found' });
    await settle(fixture);
    counts(http);
    await settle(fixture);

    expect(rows(fixture).length).toBe(2);
    expect(fixture.nativeElement.querySelector('[role="alert"]')?.textContent).toContain(
      '“Newsletter_November.pdf” is no longer in the trash.',
    );
  });

  it('keeps a document in the trash when restoring it fails, and says so', async () => {
    const { fixture, http } = await render();
    counts(http);
    list(http).flush({ documents: [] });
    await settle(fixture);
    await trash(fixture, http);

    clickButton(fixture, 'Restore');
    fixture.detectChanges();
    http
      .expectOne(`${LIST}/doc-5/restore`)
      .flush(null, { status: 503, statusText: 'Service Unavailable' });
    await settle(fixture);
    counts(http);
    await settle(fixture);

    expect(rows(fixture).length).toBe(3);
    expect(fixture.nativeElement.querySelector('[role="alert"]')?.textContent).toContain(
      'Something went wrong on our side.',
    );
    // The buttons work again.
    expect(findButton(fixture, 'Restore')?.getAttribute('aria-disabled')).toBeNull();
  });

  it('asks nothing again when the member picks the view already shown', async () => {
    const { fixture, http } = await render();
    counts(http);
    list(http).flush({ documents: [document('doc-1', 'RE-2026-11-4711.pdf')] });
    await settle(fixture);

    clickButton(fixture, 'All 5');
    await settle(fixture);

    http.expectNone((request) => request.url === LIST);
    expect(rows(fixture).length).toBe(1);
  });

  it('reloads the permissions when the list is no longer allowed', async () => {
    const { fixture, http } = await render();
    counts(http);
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

    expect(text(fixture)).toContain('The documents could not be loaded.');
  });

  it('reloads the permissions when an action is no longer allowed, and says so', async () => {
    const { fixture, http } = await render();
    counts(http);
    list(http).flush({ documents: [] });
    await settle(fixture);
    await trash(fixture, http);

    clickButton(fixture, 'Restore');
    fixture.detectChanges();
    http.expectOne(`${LIST}/doc-5/restore`).flush(null, { status: 403, statusText: 'Forbidden' });
    await settle(fixture);
    // Rights come with the list of organizations.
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
    http.match(COUNTS).forEach((request) => request.flush(COUNTED));
    await settle(fixture);

    expect(fixture.nativeElement.querySelector('[role="alert"]')?.textContent).toContain(
      'You may no longer do this in this organization.',
    );
    expect(findButton(fixture, 'Restore')).toBeUndefined();
  });

  it('counts again when the member moved to another view during an action', async () => {
    const { fixture, http } = await render();
    counts(http);
    list(http).flush({ documents: [] });
    await settle(fixture);
    await trash(fixture, http);

    clickButton(fixture, 'Restore');
    fixture.detectChanges();
    const restore = http.expectOne(`${LIST}/doc-5/restore`);
    clickButton(fixture, 'All 5');
    fixture.detectChanges();
    list(http).flush({ documents: [] });
    restore.flush(document('doc-5', 'Newsletter_November.pdf'));
    await settle(fixture);
    counts(http, { inbox: 6, attention: 1, trash: 2 });
    await settle(fixture);

    expect(tabs(fixture)).toEqual(['All 6 (on)', 'Action needed 1', 'Trash 2']);
  });

  it('keeps the newest counts when an older answer arrives after them', async () => {
    const { fixture, http } = await render();
    counts(http);
    list(http).flush({ documents: [] });
    await settle(fixture);
    await trash(fixture, http);

    clickButton(fixture, 'Restore');
    fixture.detectChanges();
    http.expectOne(`${LIST}/doc-5/restore`).flush(document('doc-5', 'Newsletter_November.pdf'));
    await settle(fixture);
    const older = http.expectOne(COUNTS);
    clickButton(fixture, 'Restore');
    fixture.detectChanges();
    http.expectOne(`${LIST}/doc-3/restore`).flush(document('doc-3', 'RE-2026-11-4711 (1).pdf'));
    await settle(fixture);
    http.expectOne(COUNTS).flush({ inbox: 7, attention: 1, trash: 1 });
    await settle(fixture);
    older.flush({ inbox: 6, attention: 1, trash: 2 });
    await settle(fixture);

    expect(tabs(fixture)).toEqual(['All 7', 'Action needed 1', 'Trash 1 (on)']);
  });

  it('shows the next documents rather than an empty view when a page is emptied', async () => {
    const { fixture, http } = await render();
    counts(http);
    list(http).flush({ documents: [] });
    await settle(fixture);

    clickButton(fixture, 'Trash 3');
    fixture.detectChanges();
    list(http).flush({
      documents: [discarded('doc-5', 'Newsletter_November.pdf')],
      nextUploadedAt: '2026-11-16T09:12:00Z',
      nextId: 'doc-5',
    });
    await settle(fixture);
    clickButton(fixture, 'Restore');
    fixture.detectChanges();
    http.expectOne(`${LIST}/doc-5/restore`).flush(document('doc-5', 'Newsletter_November.pdf'));
    await settle(fixture);

    expect(text(fixture)).not.toContain('The trash is empty');
    const request = list(http);
    expect(param(request, 'beforeId')).toBeNull();
    request.flush({ documents: [discarded('doc-7', 'Werbung_Bürobedarf.pdf')] });
    counts(http);
    await settle(fixture);
    expect(rows(fixture).map((row) => row.split(' ')[0])).toEqual(['Werbung_Bürobedarf.pdf']);
  });

  it('shows no failure of another view while the chosen one loads', async () => {
    const { fixture, http } = await render();
    counts(http);
    list(http).flush(null, { status: 503, statusText: 'Unavailable' });
    await settle(fixture);

    clickButton(fixture, 'Trash 3');
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[role="alert"]')).toBeNull();
    expect(text(fixture)).toContain('Loading documents…');
    list(http).flush({ documents: [] });
    await settle(fixture);
  });

  it('opens a document in a window and shows the decision taken there in the list', async () => {
    const { fixture, http } = await render();
    counts(http);
    list(http).flush({ documents: [document('doc-1', 'RE-2026-11-4711.pdf')] });
    await settle(fixture);

    const open = fixture.nativeElement.querySelector(
      'li[id] button[aria-haspopup="dialog"]',
    ) as HTMLButtonElement;
    expect(open.textContent).toContain('RE-2026-11-4711.pdf');
    open.click();
    await settle(fixture);
    http.expectOne(`${LIST}/doc-1/file`).flush(new Blob(['%PDF-1.7']));
    await settle(fixture);
    const window = globalThis.document.querySelector('app-document-window') as HTMLElement;
    const inWindow = (label: string) =>
      Array.from(window.querySelectorAll('button')).find(
        (button) => button.textContent?.trim() === label,
      )!;
    inWindow('Put in the trash').click();
    await settle(fixture);
    http.expectOne(`${LIST}/doc-1/discard`).flush(discarded('doc-1', 'RE-2026-11-4711.pdf'));
    await settle(fixture);

    expect(globalThis.document.querySelector('app-document-window')).toBeNull();
    expect(text(fixture)).toContain('“RE-2026-11-4711.pdf” is in the trash.');
    // While the list loads again, not only after: the row focus came back to is gone.
    expect(globalThis.document.activeElement?.id).toBe('documents');
    counts(http, { inbox: 4, attention: 1, trash: 4 });
    list(http).flush({ documents: [] });
    await settle(fixture);
    await settle(fixture);
    expect(tabs(fixture)).toEqual(['All 4 (on)', 'Action needed 1', 'Trash 4']);
    expect(globalThis.document.activeElement?.id).toBe('documents');

    // The trash kept it: the notice brings it back.
    clickButton(fixture, 'Undo');
    fixture.detectChanges();
    http
      .expectOne({ url: `${LIST}/doc-1/restore`, method: 'POST' })
      .flush(document('doc-1', 'RE-2026-11-4711.pdf'));
    await settle(fixture);
    expect(text(fixture)).toContain('“RE-2026-11-4711.pdf” is back in the inbox.');
    expect(findButton(fixture, 'Undo')).toBeUndefined();
    counts(http);
    list(http).flush({ documents: [document('doc-1', 'RE-2026-11-4711.pdf')] });
    await settle(fixture);
    expect(rows(fixture).length).toBe(1);
  });

  it('says so when an undo fails, and keeps focus in the page', async () => {
    const { fixture, http } = await render();
    counts(http);
    list(http).flush({ documents: [document('doc-1', 'RE-2026-11-4711.pdf')] });
    await settle(fixture);
    (
      fixture.nativeElement.querySelector('li[id] button[aria-haspopup="dialog"]') as HTMLElement
    ).click();
    await settle(fixture);
    http.expectOne(`${LIST}/doc-1/file`).flush(new Blob(['%PDF-1.7']));
    await settle(fixture);
    Array.from(
      (globalThis.document.querySelector('app-document-window') as HTMLElement).querySelectorAll(
        'button',
      ),
    )
      .find((button) => button.textContent?.trim() === 'Put in the trash')!
      .click();
    await settle(fixture);
    http.expectOne(`${LIST}/doc-1/discard`).flush(discarded('doc-1', 'RE-2026-11-4711.pdf'));
    await settle(fixture);
    counts(http);
    list(http).flush({ documents: [] });
    await settle(fixture);

    // As a keyboard user presses it: focused first.
    const undo = findButton(fixture, 'Undo')!;
    undo.focus();
    undo.click();
    fixture.detectChanges();
    http.expectOne(`${LIST}/doc-1/restore`).flush(null, { status: 503, statusText: 'Unavailable' });
    await settle(fixture);
    await settle(fixture);

    expect(fixture.nativeElement.querySelector('[role="alert"]')?.textContent).toContain(
      'Something went wrong on our side.',
    );
    expect(globalThis.document.activeElement?.id).toBe('documents');
  });

  it('shows the list as it is when the undo finds the document gone from the trash', async () => {
    const { fixture, http } = await render();
    counts(http);
    list(http).flush({ documents: [document('doc-1', 'RE-2026-11-4711.pdf')] });
    await settle(fixture);
    (
      fixture.nativeElement.querySelector('li[id] button[aria-haspopup="dialog"]') as HTMLElement
    ).click();
    await settle(fixture);
    http.expectOne(`${LIST}/doc-1/file`).flush(new Blob(['%PDF-1.7']));
    await settle(fixture);
    Array.from(
      (globalThis.document.querySelector('app-document-window') as HTMLElement).querySelectorAll(
        'button',
      ),
    )
      .find((button) => button.textContent?.trim() === 'Put in the trash')!
      .click();
    await settle(fixture);
    http.expectOne(`${LIST}/doc-1/discard`).flush(discarded('doc-1', 'RE-2026-11-4711.pdf'));
    await settle(fixture);
    counts(http);
    list(http).flush({ documents: [] });
    await settle(fixture);

    clickButton(fixture, 'Undo');
    fixture.detectChanges();
    http.expectOne(`${LIST}/doc-1/restore`).flush(null, { status: 409, statusText: 'Conflict' });
    await settle(fixture);

    expect(fixture.nativeElement.querySelector('[role="alert"]')?.textContent).toContain(
      '“RE-2026-11-4711.pdf” is no longer in the trash.',
    );
    counts(http);
    list(http).flush({ documents: [] });
    await settle(fixture);
  });

  it('shows the list as it is when the window changed only the original', async () => {
    const { fixture, http } = await render();
    counts(http);
    list(http).flush({
      documents: [
        document('doc-3', 'RE-2026-11-4711 (1).pdf', {
          state: 'NEEDS_ATTENTION',
          duplicateOf: 'doc-1',
        }),
        document('doc-1', 'RE-2026-11-4711.pdf'),
      ],
    });
    await settle(fixture);
    (
      fixture.nativeElement.querySelector('li[id] button[aria-haspopup="dialog"]') as HTMLElement
    ).click();
    await settle(fixture);
    http.expectOne(`${LIST}/doc-1`).flush(document('doc-1', 'RE-2026-11-4711.pdf'));
    http.expectOne(`${LIST}/doc-3/file`).flush(new Blob(['%PDF-1.7']));
    await settle(fixture);
    const window = globalThis.document.querySelector('app-document-window') as HTMLElement;
    Array.from(window.querySelectorAll('button'))
      .find((button) => button.textContent?.trim() === 'Compare with the original')!
      .click();
    await settle(fixture);
    http.expectOne(`${LIST}/doc-1/file`).flush(new Blob(['%PDF-1.7']));
    await settle(fixture);
    (window.querySelector('button[aria-label="More on the existing file"]') as HTMLElement).click();
    await settle(fixture);
    Array.from(globalThis.document.querySelectorAll<HTMLButtonElement>('ui-menu button'))
      .find((item) => item.textContent?.trim() === 'Put the existing file in the trash')!
      .click();
    await settle(fixture);
    http.expectOne(`${LIST}/doc-1/discard`).flush(discarded('doc-1', 'RE-2026-11-4711.pdf'));
    await settle(fixture);
    http.expectOne(`${LIST}/doc-1`).flush(discarded('doc-1', 'RE-2026-11-4711.pdf'));
    await settle(fixture);

    (window.querySelector('button[aria-label="Close"]') as HTMLButtonElement).click();
    await settle(fixture);

    counts(http, { inbox: 4, attention: 1, trash: 4 });
    list(http).flush({
      documents: [
        document('doc-3', 'RE-2026-11-4711 (1).pdf', {
          state: 'NEEDS_ATTENTION',
          duplicateOf: 'doc-1',
        }),
      ],
    });
    await settle(fixture);
    expect(rows(fixture).length).toBe(1);
  });

  // The window lives outside the page: after a sign-out or a change of organization, no document
  // of the one before may stay on screen.
  it('closes the window when the page goes, as when the session ends', async () => {
    const { fixture, http } = await render();
    counts(http);
    list(http).flush({ documents: [document('doc-1', 'RE-2026-11-4711.pdf')] });
    await settle(fixture);
    (
      fixture.nativeElement.querySelector('li[id] button[aria-haspopup="dialog"]') as HTMLElement
    ).click();
    await settle(fixture);
    http.expectOne(`${LIST}/doc-1/file`).flush(new Blob(['%PDF-1.7']));
    await settle(fixture);
    expect(globalThis.document.querySelector('app-document-window')).not.toBeNull();

    fixture.destroy();
    await settle();

    expect(globalThis.document.querySelector('app-document-window')).toBeNull();
  });

  it('loads further pages from where the last one ended', async () => {
    const { fixture, http } = await render();
    counts(http);
    list(http).flush({
      documents: [document('doc-1', 'RE-2026-11-4711.pdf')],
      nextUploadedAt: '2026-11-16T09:12:00Z',
      nextId: 'doc-1',
    });
    await settle(fixture);

    clickButton(fixture, 'Load more documents');
    fixture.detectChanges();
    const request = list(http);
    expect(param(request, 'view')).toBe('INBOX');
    expect(param(request, 'beforeUploadedAt')).toBe('2026-11-16T09:12:00Z');
    expect(param(request, 'beforeId')).toBe('doc-1');
    request.flush({ documents: [document('doc-2', 'Miete_Dezember_2026.pdf')] });
    await settle(fixture);
    await settle(fixture);

    expect(rows(fixture).length).toBe(2);
    expect(findButton(fixture, 'Load more documents')).toBeUndefined();
    expect(status(fixture)).toBe('More documents loaded: 1.');
    expect(globalThis.document.activeElement?.id).toBe('document-doc-2');
  });

  it('says when further documents cannot be loaded, and keeps those shown', async () => {
    const { fixture, http } = await render();
    counts(http);
    list(http).flush({
      documents: [document('doc-1', 'RE-2026-11-4711.pdf')],
      nextUploadedAt: '2026-11-16T09:12:00Z',
      nextId: 'doc-1',
    });
    await settle(fixture);

    clickButton(fixture, 'Load more documents');
    fixture.detectChanges();
    list(http).flush(null, { status: 503, statusText: 'Service Unavailable' });
    await settle(fixture);

    expect(rows(fixture).length).toBe(1);
    expect(text(fixture)).toContain('Something went wrong on our side.');
    expect(findButton(fixture, 'Load more documents')).toBeDefined();
  });

  it('drops a further page that arrives after the member moved to another view', async () => {
    const { fixture, http } = await render();
    counts(http);
    list(http).flush({
      documents: [document('doc-1', 'RE-2026-11-4711.pdf')],
      nextUploadedAt: '2026-11-16T09:12:00Z',
      nextId: 'doc-1',
    });
    await settle(fixture);

    clickButton(fixture, 'Load more documents');
    fixture.detectChanges();
    const more = list(http);
    clickButton(fixture, 'Trash 3');
    fixture.detectChanges();
    const trashed = list(http);
    more.flush({ documents: [document('doc-2', 'Miete_Dezember_2026.pdf')] });
    trashed.flush({ documents: [discarded('doc-5', 'Newsletter_November.pdf')] });
    await settle(fixture);

    expect(rows(fixture).map((row) => row.split(' ')[0])).toEqual(['Newsletter_November.pdf']);
  });

  it('never shows the answer for a view the member has left', async () => {
    const { fixture, http } = await render();
    counts(http);
    const inbox = list(http);
    await settle(fixture);

    clickButton(fixture, 'Trash 3');
    fixture.detectChanges();
    const trashed = list(http);
    inbox.flush({ documents: [document('doc-1', 'RE-2026-11-4711.pdf')] });
    await settle(fixture);
    expect(rows(fixture)).toEqual([]);

    trashed.flush({ documents: [discarded('doc-5', 'Newsletter_November.pdf')] });
    await settle(fixture);
    expect(rows(fixture).map((row) => row.split(' ')[0])).toEqual(['Newsletter_November.pdf']);
  });

  describe('search', () => {
    // Longer than the pause the field waits before it searches.
    const pause = () => new Promise((resolve) => setTimeout(resolve, 350));

    async function opened() {
      const rendered = await render();
      const { fixture, http } = rendered;
      http.expectOne(UPLOADERS).flush([
        { userId: 'user-1', firstName: 'Anna', lastName: 'Neumann', email: null },
        { userId: 'user-2', firstName: 'Tobias', lastName: 'Weber', email: null },
      ]);
      counts(http);
      list(http).flush({
        documents: [
          document('doc-1', 'RE-2026-11-4711.pdf'),
          document('doc-2', 'Miete_Dezember_2026.pdf'),
        ],
      });
      await settle(fixture);
      return rendered;
    }

    function field(fixture: ComponentFixture<unknown>): HTMLInputElement {
      return fixture.nativeElement.querySelector('ui-search-field input');
    }

    async function type(fixture: ComponentFixture<unknown>, value: string) {
      const input = field(fixture);
      input.value = value;
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      await pause();
    }

    function searched(http: HttpTestingController): TestRequest {
      return http.expectOne({ url: SEARCH, method: 'POST' });
    }

    async function choose(fixture: ComponentFixture<unknown>, label: string) {
      const menu = fixture.nativeElement.querySelector('ui-filter-menu button') as HTMLElement;
      // A choice leaves the panel open, for the next one.
      if (menu.getAttribute('aria-expanded') !== 'true') {
        menu.click();
        fixture.detectChanges();
        await settle(fixture);
      }
      const choice = Array.from(
        globalThis.document.querySelectorAll<HTMLLabelElement>('.cdk-overlay-container label'),
      ).find((each) => each.textContent?.trim() === label)!;
      choice.querySelector('input')!.click();
      fixture.detectChanges();
    }

    // The result line is what a search reads out; a new start of an analysis is said over it.
    it('says a new start of an analysis while searching', async () => {
      const { fixture, http } = await opened();
      http.match((request) => request.url === ANALYSIS).forEach((request) => request.flush([]));

      await type(fixture, 'Defekt');
      http.expectOne({ url: SEARCH_COUNTS, method: 'POST' }).flush(COUNTED);
      searched(http).flush({ documents: [document('doc-5', 'Defekt.pdf')] });
      await settle(fixture);
      http
        .expectOne((request) => request.url === ANALYSIS)
        .flush([{ documentId: 'doc-5', state: 'FAILED' }]);
      await settle(fixture);

      clickButton(fixture, 'Try again');
      fixture.detectChanges();
      http
        .expectOne({ url: `${LIST}/doc-5/analysis/retry`, method: 'POST' })
        .flush(null, { status: 204, statusText: 'No Content' });
      await settle(fixture);

      expect(status(fixture)).toBe('“Defekt.pdf” is being analysed again.');
    });

    // ADR 0036: what is searched for never appears in a URL, where logs and history keep it.
    it('searches the view by POST once typing pauses, and counts the matches in each view', async () => {
      const { fixture, http } = await opened();

      await type(fixture, 'RE-2026');
      const request = searched(http);
      expect(request.request.urlWithParams).toBe(SEARCH);
      expect(request.request.body).toEqual({
        view: 'INBOX',
        filter: { query: 'RE-2026', uploadedBy: null, uploadedSince: null },
        beforeUploadedAt: null,
        beforeId: null,
        size: 50,
      });
      const counted = http.expectOne({ url: SEARCH_COUNTS, method: 'POST' });
      expect(counted.request.body).toEqual({
        query: 'RE-2026',
        uploadedBy: null,
        uploadedSince: null,
      });
      counted.flush({ inbox: 1, attention: 0, trash: 2 });
      request.flush({ documents: [document('doc-1', 'RE-2026-11-4711.pdf')] });
      await settle(fixture);

      expect(tabs(fixture)).toEqual(['All 1 (on)', 'Action needed 0', 'Trash 2']);
      expect(text(fixture)).toContain('1 document in “All”');
      // Read out as it is shown: the total in the view.
      expect(status(fixture)).toBe('1 document in “All”');
      expect(rows(fixture).length).toBe(1);
      // The match is marked, the name still reads as one.
      const name = fixture.nativeElement.querySelector('#name-doc-1') as HTMLElement;
      expect(name.textContent?.replace(/\s+/g, '')).toBe('RE-2026-11-4711.pdf');
      expect(Array.from(name.querySelectorAll('mark'), (mark) => mark.textContent)).toEqual([
        'RE-2026',
      ]);
      // Not by its color alone.
      expect(name.querySelector('mark')!.classList).toContain('underline');
    });

    it('sends one search for a word typed quickly, the last one', async () => {
      const { fixture, http } = await opened();

      const input = field(fixture);
      for (const value of ['R', 'RE', 'RE-']) {
        input.value = value;
        input.dispatchEvent(new Event('input'));
      }
      await pause();

      expect(searched(http).request.body.filter.query).toBe('RE-');
      http.expectOne(SEARCH_COUNTS);
    });

    it('marks the match after a letter that grows when lower-cased', async () => {
      const { fixture, http } = await opened();

      await type(fixture, 'rechnung');
      http.expectOne(SEARCH_COUNTS).flush(COUNTED);
      searched(http).flush({ documents: [document('doc-9', 'İstanbul_Rechnung.pdf')] });
      await settle(fixture);

      const name = fixture.nativeElement.querySelector('#name-doc-9') as HTMLElement;
      expect(name.querySelector('mark')?.textContent).toBe('Rechnung');
    });

    it('takes no longer terms than the server', async () => {
      const { fixture } = await opened();

      expect(field(fixture).maxLength).toBe(200);
    });

    it('shows no counts of the search before while the next one loads', async () => {
      const { fixture, http } = await opened();
      await type(fixture, 'RE');
      http.expectOne(SEARCH_COUNTS).flush(COUNTED);
      searched(http).flush({ documents: [document('doc-1', 'RE-2026-11-4711.pdf')] });
      await settle(fixture);

      await type(fixture, 'REX');
      fixture.detectChanges();
      expect(tabs(fixture)).toEqual(['All (on)', 'Action needed', 'Trash']);
      expect(text(fixture)).toContain('Loading documents…');
      expect(text(fixture)).not.toContain('documents in “All”');
      expect(fixture.nativeElement.querySelector('li[id]')).toBeNull();

      searched(http).flush({ documents: [] });
      await settle(fixture);
      expect(text(fixture)).not.toContain('documents in “All”');
      http.expectOne(SEARCH_COUNTS);
    });

    // Typed but not yet sent: the list still shows the search before, and pages and marks by it.
    it('pages and marks by the search shown, not by what is typed meanwhile', async () => {
      const { fixture, http } = await opened();
      await type(fixture, 'RE');
      http.expectOne(SEARCH_COUNTS).flush(COUNTED);
      searched(http).flush({
        documents: [document('doc-1', 'RE-2026-11-4711.pdf')],
        nextUploadedAt: '2026-11-16T09:12:00Z',
        nextId: 'doc-1',
      });
      await settle(fixture);

      const input = field(fixture);
      input.value = 'RE-2026-12';
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      expect(
        Array.from(
          fixture.nativeElement.querySelectorAll('#name-doc-1 mark'),
          (mark: Element) => mark.textContent,
        ),
      ).toEqual(['RE']);
      clickButton(fixture, 'Load more documents');
      fixture.detectChanges();

      expect(searched(http).request.body.filter.query).toBe('RE');
    });

    it('keeps where a period starts for all pages of its result, past midnight too', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        vi.setSystemTime(new Date(2026, 10, 18, 23, 59));
        const { fixture, http } = await opened();
        await choose(fixture, 'Last 7 days');
        const first = searched(http);
        // Whole days: today and the 6 before it, from midnight.
        expect(first.request.body.filter.uploadedSince).toBe(new Date(2026, 10, 12).toISOString());
        http.expectOne(SEARCH_COUNTS).flush(COUNTED);
        first.flush({
          documents: [document('doc-1', 'RE-2026-11-4711.pdf')],
          nextUploadedAt: '2026-11-16T09:12:00Z',
          nextId: 'doc-1',
        });
        await settle(fixture);

        vi.setSystemTime(new Date(2026, 10, 19, 0, 1));
        clickButton(fixture, 'Load more documents');
        fixture.detectChanges();
        expect(searched(http).request.body.filter.uploadedSince).toBe(
          new Date(2026, 10, 12).toISOString(),
        );
      } finally {
        vi.useRealTimers();
      }
    });

    it('moves focus to the list when a search replaces the rows focus moved on to', async () => {
      const { fixture } = await opened();

      const input = field(fixture);
      input.value = 'RE';
      input.dispatchEvent(new Event('input'));
      globalThis.document.getElementById('document-doc-1')!.focus();
      await pause();
      fixture.detectChanges();
      await settle(fixture);

      expect(globalThis.document.activeElement?.id).toBe('documents');
    });

    it('offers everyone only when the uploaders cannot be loaded', async () => {
      const { fixture, http } = await render();
      http.expectOne(UPLOADERS).flush(null, { status: 503, statusText: 'Unavailable' });
      counts(http);
      list(http).flush({ documents: [document('doc-1', 'RE-2026-11-4711.pdf')] });
      await settle(fixture);

      fixture.nativeElement.querySelector('ui-filter-menu button').click();
      fixture.detectChanges();
      await settle(fixture);
      const people = Array.from(
        globalThis.document.querySelectorAll('.cdk-overlay-container fieldset'),
      )[0];
      expect(
        Array.from(people.querySelectorAll('label'), (label) => label.textContent?.trim()),
      ).toEqual(['Everyone']);
      expect(rows(fixture).length).toBe(1);
    });

    it('marks every match in a name, whatever its case', async () => {
      const { fixture, http } = await opened();

      await type(fixture, 're');
      http.expectOne(SEARCH_COUNTS).flush(COUNTED);
      searched(http).flush({ documents: [document('doc-9', 'Rechnung_Reparatur.pdf')] });
      await settle(fixture);

      const name = fixture.nativeElement.querySelector('#name-doc-9') as HTMLElement;
      expect(Array.from(name.querySelectorAll('mark'), (mark) => mark.textContent)).toEqual([
        'Re',
        'Re',
      ]);
    });

    it('says when nothing matches, and goes back to the whole view on reset', async () => {
      const { fixture, http } = await opened();
      const long = 'Lieferschein_' + 'x'.repeat(120);

      await type(fixture, long);
      http.expectOne(SEARCH_COUNTS).flush({ inbox: 0, attention: 0, trash: 1 });
      searched(http).flush({ documents: [] });
      await settle(fixture);

      expect(text(fixture)).toContain('No documents found');
      expect(text(fixture)).toContain(`No file name in “All” contains “${long}”.`);
      expect(status(fixture)).toBe('No documents found');
      // A long term breaks anywhere rather than widening the page.
      const empty = fixture.nativeElement.querySelector('#documents-empty p.text-muted');
      expect(empty.classList).toContain('wrap-anywhere');
      expect(findButton(fixture, 'Upload the first documents')).toBeUndefined();

      clickButton(fixture, 'Reset search and filters');
      fixture.detectChanges();
      counts(http);
      list(http).flush({ documents: [document('doc-1', 'RE-2026-11-4711.pdf')] });
      await settle(fixture);
      await settle(fixture);

      expect(field(fixture).value).toBe('');
      expect(globalThis.document.activeElement).toBe(field(fixture));
      expect(text(fixture)).not.toContain('documents in “All”');
      expect(rows(fixture).length).toBe(1);
    });

    it('filters by who uploaded, shown as a chip that takes the filter off', async () => {
      const { fixture, http } = await opened();

      await choose(fixture, 'Tobias Weber');
      const request = searched(http);
      expect(request.request.body.filter).toEqual({
        query: null,
        uploadedBy: 'user-2',
        uploadedSince: null,
      });
      request.flush({ documents: [] });
      http.expectOne(SEARCH_COUNTS).flush({ inbox: 0, attention: 0, trash: 0 });
      await settle(fixture);

      expect(text(fixture)).toContain('No documents match these filters.');
      const chip = fixture.nativeElement.querySelector('ui-filter-chip button') as HTMLElement;
      expect(chip.getAttribute('aria-label')).toBe('Remove filter: Tobias Weber');
      expect(fixture.nativeElement.querySelector('ui-filter-menu button').textContent).toContain(
        '1 active',
      );

      chip.click();
      fixture.detectChanges();
      counts(http);
      list(http).flush({ documents: [] });
      await settle(fixture);
      expect(fixture.nativeElement.querySelector('ui-filter-chip')).toBeNull();
    });

    // "Today" is the member's day, from their midnight, not the server's.
    it('filters by period from the start of the day or month', async () => {
      const { fixture, http } = await opened();
      const now = new Date();

      await choose(fixture, 'Today');
      expect(searched(http).request.body.filter.uploadedSince).toBe(
        new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString(),
      );
      http.expectOne(SEARCH_COUNTS);

      await choose(fixture, 'This month');
      expect(searched(http).request.body.filter.uploadedSince).toBe(
        new Date(now.getFullYear(), now.getMonth(), 1).toISOString(),
      );
      http.expectOne(SEARCH_COUNTS);
    });

    it('searches the further pages of a result as well', async () => {
      const { fixture, http } = await opened();

      await type(fixture, 'RE');
      http.expectOne(SEARCH_COUNTS).flush(COUNTED);
      searched(http).flush({
        documents: [document('doc-1', 'RE-2026-11-4711.pdf')],
        nextUploadedAt: '2026-11-16T09:12:00Z',
        nextId: 'doc-1',
      });
      await settle(fixture);

      clickButton(fixture, 'Load more documents');
      fixture.detectChanges();
      const next = searched(http).request.body;
      expect(next.filter.query).toBe('RE');
      expect([next.beforeUploadedAt, next.beforeId]).toEqual(['2026-11-16T09:12:00Z', 'doc-1']);
    });

    it('says when the search fails', async () => {
      const { fixture, http } = await opened();

      await type(fixture, 'RE');
      http.expectOne(SEARCH_COUNTS).flush(null, { status: 503, statusText: 'Unavailable' });
      searched(http).flush(null, { status: 503, statusText: 'Unavailable' });
      await settle(fixture);

      expect(text(fixture)).toContain('The documents could not be loaded.');
      // No count is known: no "0 documents" that would read as no match.
      expect(text(fixture)).not.toContain('documents in “All”');
      expect(findButton(fixture, 'Reset search')).toBeDefined();
    });
  });

  describe('what the analysis made of each document', () => {
    function analysis(http: HttpTestingController): TestRequest {
      return http.expectOne((request) => request.url === ANALYSIS);
    }

    function ids(request: TestRequest): string[] {
      return new URL(request.request.urlWithParams, 'http://localhost').searchParams.getAll(
        'documentId',
      );
    }

    function line(fixture: ComponentFixture<unknown>, id: string): string {
      const row = (fixture.nativeElement as HTMLElement).querySelector(`#document-${id} p`);
      return row ? words(row) : '';
    }

    const RESULTS: AnalysisResult[] = [
      {
        documentId: 'doc-1',
        state: 'INVOICE',
        invoiceId: 'inv-1',
        number: 'RE-2026-11-4711',
        sender: 'Kaiser Bürobedarf GmbH',
      },
      { documentId: 'doc-2', state: 'ANALYSING' },
      { documentId: 'doc-3', state: 'NOT_AN_INVOICE', kind: 'MAHNUNG' },
      { documentId: 'doc-4', state: 'SEVERAL_DOCUMENTS' },
      { documentId: 'doc-5', state: 'FAILED' },
      { documentId: 'doc-6', state: 'CANNOT_BE_ANALYSED', reason: 'ENCRYPTED' },
    ];

    async function shown(permissions: Permission[] = OWNER) {
      const rendered = await render(permissions);
      const { fixture, http } = rendered;
      counts(http);
      list(http).flush({
        documents: [
          document('doc-1', 'RE-2026-11-4711.pdf'),
          document('doc-2', 'Tankquittung.pdf'),
          document('doc-3', 'Mahnung_Oktober.pdf', { actionReason: 'NOT_AN_INVOICE' }),
          document('doc-4', 'Sammelscan.pdf', { actionReason: 'SEVERAL_DOCUMENTS' }),
          document('doc-5', 'Defekt.pdf'),
          document('doc-6', 'Geschuetzt.pdf'),
          document('doc-7', 'Neu.pdf'),
        ],
      });
      await settle(fixture);
      const request = analysis(http);
      expect(ids(request)).toEqual(['doc-1', 'doc-2', 'doc-3', 'doc-4', 'doc-5', 'doc-6', 'doc-7']);
      request.flush(RESULTS);
      await settle(fixture);
      return rendered;
    }

    it('says it in a line under each document, and why one needs action', async () => {
      const { fixture } = await shown();

      expect(line(fixture, 'doc-1')).toBe(
        '→ Invoice RE-2026-11-4711 · Kaiser Bürobedarf GmbH : open the invoice',
      );
      expect(line(fixture, 'doc-2')).toBe('◌ Being analysed…');
      expect(line(fixture, 'doc-3')).toBe('◆ Not an invoice: Reminder');
      expect(
        (fixture.nativeElement as HTMLElement).querySelector(
          '#document-doc-3 p span:last-child span',
        )!.classList,
      ).toContain('text-attention-ink');
      expect(line(fixture, 'doc-4')).toBe(
        '◆ Several documents in one file: please upload them one by one',
      );
      expect(line(fixture, 'doc-5')).toBe('✕ The analysis failed. Try again');
      expect(line(fixture, 'doc-6')).toBe(
        '✕ Cannot be analysed: the file is protected by a password.',
      );
      // Not begun yet: no line, the size as before.
      expect(line(fixture, 'doc-7')).toBe('');
      expect(rows(fixture)[6]).toContain('182 KB');
      expect(rows(fixture).map((row) => row.split(' | ').at(-1))).toEqual([
        'Received',
        'Received',
        'Action needed',
        'Action needed',
        'Received',
        'Received',
        'Received',
      ]);
    });

    // A copy in doubt is decided first: deciding on it may settle the rest.
    it('names a copy in doubt before the reason the analysis stopped it', async () => {
      const { fixture, http } = await render();
      counts(http);
      list(http).flush({
        documents: [
          document('doc-1', 'Mahnung (1).pdf', {
            state: 'NEEDS_ATTENTION',
            duplicateOf: 'doc-0',
            actionReason: 'NOT_AN_INVOICE',
          }),
        ],
      });
      await settle(fixture);
      analysis(http).flush([]);
      await settle(fixture);

      expect(rows(fixture)[0].split(' | ').at(-1)).toBe('Duplicate');
    });

    // The document says so itself: also when its analysis cannot be read.
    it('tags a document the analysis stopped without the analysis at hand', async () => {
      const { fixture, http } = await render();
      counts(http);
      list(http).flush({
        documents: [document('doc-1', 'Sammelscan.pdf', { actionReason: 'SEVERAL_DOCUMENTS' })],
      });
      await settle(fixture);
      analysis(http).flush(null, { status: 503, statusText: 'Service Unavailable' });
      await settle(fixture);

      expect(rows(fixture)[0].split(' | ').at(-1)).toBe('Action needed');
      expect(line(fixture, 'doc-1')).toBe('');
    });

    // #343: the same invoice in another file is listed as a duplicate, naming the invoice it repeats.
    it('names the invoice a document repeats as text, and lists it as a duplicate', async () => {
      const { fixture, http } = await render();
      counts(http);
      list(http).flush({
        documents: [
          document('doc-9', 'RE-2026-11-4711_neu_gescannt.pdf', {
            actionReason: 'REPEATS_INVOICE',
          }),
        ],
      });
      await settle(fixture);
      analysis(http).flush([
        {
          documentId: 'doc-9',
          state: 'REPEATS_INVOICE',
          invoiceId: 'inv-1',
          number: 'RE-2026-11-4711',
          sender: 'Kaiser Bürobedarf GmbH',
          repeatsGone: false,
        },
      ]);
      await settle(fixture);

      expect(line(fixture, 'doc-9')).toBe(
        '◆ The same invoice as RE-2026-11-4711, which is here already',
      );
      expect(rows(fixture)[0].split(' | ').at(-1)).toBe('Duplicate');
      // Named, not linked: a link opened the other invoice, taken for this one (product owner).
      const line9 = (fixture.nativeElement as HTMLElement).querySelector('#document-doc-9 p')!;
      expect(line9.querySelector('button')).toBeNull();
      expect(line9.querySelector('span:last-child span')!.classList).toContain(
        'text-attention-ink',
      );
    });

    it('opens the invoice a document became', async () => {
      const { fixture, http } = await shown();

      // Its name says where it leads: the row's other button opens the document.
      findButton(
        fixture,
        'Invoice RE-2026-11-4711 · Kaiser Bürobedarf GmbH: open the invoice',
      )!.click();
      await settle(fixture);
      http.expectOne('/api/organizations/current/invoices/inv-1');
      const window = globalThis.document.querySelector('app-invoice-window')!;
      // Until the invoice is there, the head says what the inbox knows: no status yet.
      expect(words(window.querySelector('h2')!)).toBe('Kaiser Bürobedarf GmbH');
      expect(window.querySelector('ui-status')).toBeNull();

      // It shows this organization's invoice: it goes with the page, as on a switch.
      fixture.destroy();
      await settle();
      expect(globalThis.document.querySelector('app-invoice-window')).toBeNull();
    });

    // A check in the window decides whether the document may go to the trash (ADR 0046).
    it('reads the list again when the invoice window changed the invoice', async () => {
      const { fixture, http } = await shown();
      findButton(
        fixture,
        'Invoice RE-2026-11-4711 · Kaiser Bürobedarf GmbH: open the invoice',
      )!.click();
      await settle(fixture);
      const detail = {
        id: 'inv-1',
        documentId: 'doc-1',
        fileName: 'RE-2026-11-4711.pdf',
        arrivedAt: '2026-11-18T09:12:00Z',
        status: 'ANALYSED' as const,
        averageConfidence: 95,
        averageThreshold: 85,
        minimumThreshold: 70,
        values: [],
        changes: [],
        openDoubts: [],
        missing: [],
      };
      http.expectOne(INVOICE).flush(detail);
      await settle(fixture);
      http.expectOne(`${LIST}/doc-1/file`).flush(new Blob(['%PDF-1.7']));
      await settle(fixture);
      const window = globalThis.document.querySelector('app-invoice-window')!;
      Array.from(window.querySelectorAll('button'))
        .find((each) => each.textContent?.trim() === 'Mark as checked')!
        .click();
      await settle(fixture);
      http
        .expectOne({ url: `${INVOICE}/check`, method: 'POST' })
        .flush({ ...detail, checked: { by: {}, at: '2026-11-24T10:00:00Z' } });
      await settle(fixture);

      window.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click();
      await settle(fixture);

      list(http).flush({
        documents: [document('doc-1', 'RE-2026-11-4711.pdf', { invoiceChecked: true })],
      });
      await settle(fixture);
      analysis(http).flush(RESULTS.slice(0, 1));
      await settle(fixture);
      expect(rows(fixture)).toHaveLength(1);
    });

    // Its document's row, where focus comes back from the window, goes with the list read again
    // (review of #505).
    it('keeps focus on the list when the invoice went to the trash from its window', async () => {
      const { fixture, http } = await shown();
      const opener = findButton(
        fixture,
        'Invoice RE-2026-11-4711 · Kaiser Bürobedarf GmbH: open the invoice',
      )!;
      opener.focus();
      opener.click();
      await settle(fixture);
      http.expectOne(INVOICE).flush(null, { status: 404, statusText: 'Not Found' });
      await settle(fixture);
      // As the window leaves it once the trash took the invoice with its document.
      const opened = TestBed.inject(Dialog).openDialogs[0];
      (opened.componentInstance as InvoiceWindow).changed.set(true);
      opened.close({ discarded: { id: 'doc-1', fileName: 'RE-2026-11-4711.pdf' } });
      await settle(fixture);
      list(http).flush({ documents: [document('doc-2', 'Tankquittung.pdf')] });
      await settle(fixture);
      analysis(http).flush(RESULTS.slice(1, 2));
      await settle(fixture);

      expect(globalThis.document.activeElement?.id).toBe('documents');
    });

    it('starts a failed analysis again and says it is under way', async () => {
      const { fixture, http } = await shown();

      clickButton(fixture, 'Try again');
      fixture.detectChanges();
      http
        .expectOne({ url: `${LIST}/doc-5/analysis/retry`, method: 'POST' })
        .flush(null, { status: 204, statusText: 'No Content' });
      await settle(fixture);

      expect(line(fixture, 'doc-5')).toBe('◌ Being analysed…');
      expect(status(fixture)).toBe('“Defekt.pdf” is being analysed again.');
      // Its button went with the failure: focus stays in the row.
      expect(globalThis.document.activeElement?.id).toBe('document-doc-5');
    });

    it('says when a failed analysis cannot be started again, and shows how it is now', async () => {
      const { fixture, http } = await shown();

      clickButton(fixture, 'Try again');
      fixture.detectChanges();
      http
        .expectOne({ url: `${LIST}/doc-5/analysis/retry`, method: 'POST' })
        .flush(null, { status: 503, statusText: 'Service Unavailable' });
      await settle(fixture);

      expect(text(fixture)).toContain(
        'The analysis of “Defekt.pdf” could not be started again. Please try again in a few minutes.',
      );
      const again = analysis(http);
      expect(ids(again)).toEqual(['doc-5']);
      again.flush([{ documentId: 'doc-5', state: 'FAILED' }]);
      await settle(fixture);
      expect(line(fixture, 'doc-5')).toBe('✕ The analysis failed. Try again');
    });

    // Someone else started it meanwhile: no failure, the line says how it is now.
    it('shows an analysis started elsewhere meanwhile as under way, without a failure', async () => {
      const { fixture, http } = await shown();

      clickButton(fixture, 'Try again');
      fixture.detectChanges();
      http
        .expectOne({ url: `${LIST}/doc-5/analysis/retry`, method: 'POST' })
        .flush(null, { status: 409, statusText: 'Conflict' });
      await settle(fixture);
      analysis(http).flush([{ documentId: 'doc-5', state: 'ANALYSING' }]);
      await settle(fixture);

      expect(line(fixture, 'doc-5')).toBe('◌ Being analysed…');
      expect(text(fixture)).not.toContain('could not be started again');
      expect(globalThis.document.activeElement?.id).toBe('document-doc-5');
    });

    it('says when a conflict leaves the analysis failed', async () => {
      const { fixture, http } = await shown();

      clickButton(fixture, 'Try again');
      fixture.detectChanges();
      http
        .expectOne({ url: `${LIST}/doc-5/analysis/retry`, method: 'POST' })
        .flush(null, { status: 409, statusText: 'Conflict' });
      await settle(fixture);
      analysis(http).flush([{ documentId: 'doc-5', state: 'FAILED' }]);
      await settle(fixture);

      expect(text(fixture)).toContain('The analysis of “Defekt.pdf” could not be started again.');
    });

    it('loads the permissions again when starting an analysis is no longer allowed', async () => {
      const { fixture, http } = await shown();

      clickButton(fixture, 'Try again');
      fixture.detectChanges();
      http
        .expectOne({ url: `${LIST}/doc-5/analysis/retry`, method: 'POST' })
        .flush(null, { status: 403, statusText: 'Forbidden' });
      await settle(fixture);
      // Rights come with the list of organizations.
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
      http.match((request) => request.url === ANALYSIS).forEach((request) => request.flush([]));
      await settle(fixture);

      expect(fixture.nativeElement.querySelector('[role="alert"]')?.textContent).toContain(
        'You may no longer do this in this organization.',
      );
      expect(findButton(fixture, 'Try again')).toBeUndefined();
    });

    // The API answers for up to 100 at a time; more are shown after a few pages.
    it('asks for more than a hundred documents in parts', async () => {
      const { fixture, http } = await render();
      counts(http);
      const many = Array.from({ length: 120 }, (_, index) =>
        document(`doc-${index}`, `Beleg_${index}.pdf`),
      );
      list(http).flush({ documents: many });
      await settle(fixture);

      const asked = http.match((request) => request.url === ANALYSIS);
      expect(asked.map((request) => ids(request).length)).toEqual([100, 20]);
      asked[0].flush([{ documentId: 'doc-0', state: 'SEVERAL_DOCUMENTS' }]);
      asked[1].flush([{ documentId: 'doc-119', state: 'FAILED' }]);
      await settle(fixture);
      expect(line(fixture, 'doc-0')).toContain('Several documents');
      expect(line(fixture, 'doc-119')).toContain('The analysis failed.');
    });

    it('gives the window what the analysis made of the document, so it need not ask', async () => {
      const { fixture, http } = await shown();

      clickButton(fixture, 'Mahnung_Oktober.pdf');
      await settle(fixture);
      http.expectOne(`${LIST}/doc-3/file`).flush(new Blob(['%PDF-1.7']));
      await settle(fixture);

      expect(words(globalThis.document.querySelector('app-document-window')!)).toContain(
        'Action needed Not an invoice: Reminder',
      );
      http.expectNone((request) => request.url === ANALYSIS);
    });

    it('shows the document the analysis stopped since the list was read as such in its window', async () => {
      const { fixture, http } = await render();
      counts(http);
      list(http).flush({ documents: [document('doc-2', 'Tankquittung.pdf')] });
      await settle(fixture);
      analysis(http).flush([{ documentId: 'doc-2', state: 'NOT_AN_INVOICE', kind: 'QUITTUNG' }]);
      await settle(fixture);

      clickButton(fixture, 'Tankquittung.pdf');
      await settle(fixture);
      http.expectOne(`${LIST}/doc-2/file`).flush(new Blob(['%PDF-1.7']));
      await settle(fixture);

      const window = words(globalThis.document.querySelector('app-document-window')!);
      expect(window).toContain('Action needed PDF');
      expect(window).toContain('Action needed Not an invoice: Receipt');
      // Known already: not asked again.
      http.expectNone((request) => request.url === ANALYSIS);
    });

    it('offers no new start to a member who may not edit documents', async () => {
      const { fixture } = await shown(VIEWER);

      expect(line(fixture, 'doc-5')).toBe('✕ The analysis failed.');
    });

    describe('while a document is analysed', () => {
      beforeEach(() => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
      });
      afterEach(() => vi.useRealTimers());

      it('asks again after a while, until it is done, and counts the views again', async () => {
        const { fixture, http } = await shown();

        vi.advanceTimersByTime(5000);
        const again = analysis(http);
        expect(ids(again)).toEqual(['doc-2']);
        again.flush([{ documentId: 'doc-2', state: 'NOT_AN_INVOICE', kind: 'QUITTUNG' }]);
        await settle(fixture);

        expect(line(fixture, 'doc-2')).toBe('◆ Not an invoice: Receipt');
        expect(rows(fixture)[1].split(' | ').at(-1)).toBe('Action needed');
        // Said, not only shown.
        expect(status(fixture)).toBe('“Tankquittung.pdf”: Not an invoice: Receipt');
        // It moved into "Action needed": that view's count follows.
        counts(http, { inbox: 7, attention: 3, trash: 0 });
        vi.advanceTimersByTime(5000);
        http.expectNone((request) => request.url === ANALYSIS);
      });

      it('asks less often while the answers fail', async () => {
        const { fixture, http } = await shown();

        vi.advanceTimersByTime(5000);
        analysis(http).flush(null, { status: 429, statusText: 'Too Many Requests' });
        await settle(fixture);
        vi.advanceTimersByTime(5000);
        http.expectNone((request) => request.url === ANALYSIS);
        vi.advanceTimersByTime(5000);
        analysis(http).flush([{ documentId: 'doc-2', state: 'ANALYSING' }]);
        await settle(fixture);

        // Answered again: back to every few seconds.
        vi.advanceTimersByTime(5000);
        expect(ids(analysis(http))).toEqual(['doc-2']);
      });

      it('stops asking once the member moved to another view', async () => {
        const { fixture, http } = await shown();

        clickButton(fixture, 'Trash 3');
        fixture.detectChanges();
        list(http).flush({ documents: [discarded('doc-9', 'Alt.pdf')] });
        await settle(fixture);
        vi.advanceTimersByTime(5000);

        // The trash has no lines: its documents' analysis stopped with them.
        http.expectNone((request) => request.url === ANALYSIS);
      });

      it('stops asking once the page is left', async () => {
        const { fixture, http } = await shown();

        fixture.destroy();
        vi.advanceTimersByTime(5000);

        http.expectNone((request) => request.url === ANALYSIS);
      });
    });
  });
});
