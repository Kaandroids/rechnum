import { DATE_PIPE_DEFAULT_OPTIONS } from '@angular/common';
import { HttpEventType } from '@angular/common/http';
import { HttpTestingController, TestRequest } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { DocumentSummary, Permission } from '../api';
import { authPageProviders, findButton, settle, signIn } from '../auth/testing';
import { Organizations } from '../organization/organizations';
import { answerSelection, organization, OWNER, VIEWER } from '../organization/testing';
import { PdfRenderer } from './pdf-renderer';
import { Upload } from './upload';

const DOCUMENTS = '/api/organizations/current/documents';

function pdf(name: string, extra = 0): File {
  return new File(['%PDF-1.7 ' + 'x'.repeat(extra)], name, { type: 'application/pdf' });
}

function summary(id: string, fileName: string, details: Partial<DocumentSummary> = {}) {
  return {
    id,
    fileName,
    size: 12,
    sha256: '9f2c41e8' + '0'.repeat(56),
    uploadedBy: { firstName: 'Anna', lastName: 'Neumann', email: null },
    uploadedAt: '2026-11-18T14:50:00Z',
    state: 'RECEIVED',
    duplicateOf: null,
    discardedAt: null,
    ...details,
  } satisfies DocumentSummary;
}

describe('Upload', () => {
  afterEach(() => {
    document.querySelectorAll('.cdk-overlay-container').forEach((each) => each.remove());
  });

  async function render(permissions: Permission[] = OWNER) {
    TestBed.configureTestingModule({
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
    const fixture = TestBed.createComponent(Upload);
    fixture.detectChanges();
    return { fixture, http };
  }

  /** As the file input hands them over. */
  async function choose(fixture: ComponentFixture<unknown>, files: File[]) {
    const input = fixture.nativeElement.querySelector('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: files, configurable: true });
    input.dispatchEvent(new Event('change'));
    await settle(fixture);
    await settle(fixture);
  }

  function uploadRequest(http: HttpTestingController): TestRequest {
    return http.expectOne((request) => request.url === DOCUMENTS && request.method === 'POST');
  }

  // Each row as it is read: its parts in order.
  function rows(fixture: ComponentFixture<unknown>): string[] {
    return Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('li')).map((row) =>
      Array.from(row.querySelectorAll('span, button'))
        .filter((part) => part.children.length === 0 && !part.classList.contains('sr-only'))
        .map((part) => part.textContent?.replace(/\s+/g, ' ').trim())
        .filter(Boolean)
        .join(' | '),
    );
  }

  it('uploads each file, shows how far it got and what it became', async () => {
    const { fixture, http } = await render();
    expect(fixture.nativeElement.querySelector('ul')).toBeNull();

    await choose(fixture, [pdf('Hosting_November_2026.pdf'), pdf('RE-2026-11-4711.pdf')]);

    // One after another, in the order chosen.
    const first = uploadRequest(http);
    expect((first.request.body as FormData).get('file')).toBeInstanceOf(File);
    first.event({ type: HttpEventType.UploadProgress, loaded: 40, total: 100 });
    await settle(fixture);
    const progress = fixture.nativeElement.querySelector('[role="progressbar"]') as HTMLElement;
    expect(progress.getAttribute('aria-valuenow')).toBe('40');
    expect(progress.getAttribute('aria-label')).toBe('Hosting_November_2026.pdf is being uploaded');
    expect(rows(fixture)).toContain('PDF | Hosting_November_2026.pdf | 1 KB | Uploading… 40 %');

    first.flush({ ...summary('doc-9', 'Hosting_November_2026.pdf') });
    await settle(fixture);
    http.expectOne(`${DOCUMENTS}/doc-9`).flush(summary('doc-9', 'Hosting_November_2026.pdf'));
    await settle(fixture);
    await settle(fixture);

    const second = uploadRequest(http);
    second.flush(summary('doc-10', 'RE-2026-11-4711.pdf', { duplicateOf: 'doc-1' }));
    await settle(fixture);
    http.expectOne(`${DOCUMENTS}/doc-10`).flush(
      summary('doc-10', 'RE-2026-11-4711.pdf', {
        state: 'NEEDS_ATTENTION',
        duplicateOf: 'doc-1',
      }),
    );
    await settle(fixture);
    http.expectOne(`${DOCUMENTS}/doc-1`).flush(summary('doc-1', 'RE-2026-11-4711.pdf'));
    await settle(fixture);
    await settle(fixture);

    expect(fixture.nativeElement.querySelector('h2')?.textContent).toBe('This visit · 2 files');
    expect(rows(fixture)).toEqual([
      'PDF | RE-2026-11-4711.pdf | 1 KB | In the inbox, but possibly a duplicate: Anna Neumann on 11/18/26, 2:50 PM uploaded the same file. | Check',
      'PDF | Hosting_November_2026.pdf | 1 KB | In the inbox. | View',
    ]);
    expect(fixture.nativeElement.querySelector('[role="status"]')?.textContent).toContain(
      'RE-2026-11-4711.pdf: In the inbox, but possibly a duplicate',
    );
  });

  it('opens a document it uploaded in its window', async () => {
    const { fixture, http } = await render();
    await choose(fixture, [pdf('Hosting_November_2026.pdf')]);
    uploadRequest(http).flush(summary('doc-9', 'Hosting_November_2026.pdf'));
    await settle(fixture);
    http.expectOne(`${DOCUMENTS}/doc-9`).flush(summary('doc-9', 'Hosting_November_2026.pdf'));
    await settle(fixture);

    findButton(fixture, 'View')!.click();
    await settle(fixture);

    expect(document.querySelector('app-document-window h2')?.textContent).toContain(
      'Hosting_November_2026.pdf',
    );
    http.expectOne(`${DOCUMENTS}/doc-9/file`).flush(new Blob(['%PDF-1.7']));
  });

  // Checked as the backend checks them (ADR 0031): a file that would be refused is not sent.
  it('refuses a file that is no PDF or too large without sending it', async () => {
    const { fixture, http } = await render();
    await choose(fixture, [
      new File(['\u0000\u0000\u0000\u0018ftypheic'], 'Foto_Quittung.heic', { type: 'image/heic' }),
      // A PDF by its first bytes, whatever its name says.
      new File(['%PDF-1.7'], 'scan', { type: '' }),
      pdf('Jahresordner_2025.pdf', 20 * 1024 * 1024),
    ]);
    await settle(fixture);

    uploadRequest(http).flush(summary('doc-11', 'scan'));
    await settle(fixture);
    http.expectOne(`${DOCUMENTS}/doc-11`).flush(summary('doc-11', 'scan'));
    await settle(fixture);
    await settle(fixture);

    http.expectNone((request) => request.url === DOCUMENTS && request.method === 'POST');
    expect(rows(fixture)).toEqual([
      'PDF | Jahresordner_2025.pdf | 21 MB | Not uploaded: larger than 20 MB. Split the file into single documents.',
      '? | scan | 1 KB | In the inbox. | View',
      'HEIC | Foto_Quittung.heic | 1 KB | Not uploaded: only PDF files are taken.',
    ]);
  });

  it('says why the server refused a file, and lets the member try again where it helps', async () => {
    const { fixture, http } = await render();
    await choose(fixture, [pdf('a.pdf'), pdf('b.pdf'), pdf('c.pdf')]);

    uploadRequest(http).flush(null, {
      status: 429,
      statusText: 'Too Many Requests',
      headers: { 'Retry-After': '300' },
    });
    await settle(fixture);
    await settle(fixture);
    uploadRequest(http).flush(null, { status: 415, statusText: 'Unsupported Media Type' });
    await settle(fixture);
    await settle(fixture);
    uploadRequest(http).flush(null, { status: 503, statusText: 'Unavailable' });
    await settle(fixture);
    await settle(fixture);

    expect(rows(fixture)).toEqual([
      'PDF | c.pdf | 1 KB | Not uploaded: something went wrong on our side. Please try again. | Try again',
      'PDF | b.pdf | 1 KB | Not uploaded: only PDF files are taken.',
      'PDF | a.pdf | 1 KB | Not uploaded: many documents were uploaded in a short time. Please try again in 5 minutes. | Try again',
    ]);

    findButton(fixture, 'Try again')!.click();
    await settle(fixture);
    await settle(fixture);
    uploadRequest(http).flush(summary('doc-12', 'c.pdf'));
    await settle(fixture);
    http.expectOne(`${DOCUMENTS}/doc-12`).flush(summary('doc-12', 'c.pdf'));
    await settle(fixture);
    await settle(fixture);
    expect(rows(fixture)[0]).toBe('PDF | c.pdf | 1 KB | In the inbox. | View');
  });

  it('breaks a long file name anywhere, so a row never gets wider than the page', async () => {
    const { fixture } = await render();
    const name =
      'Eingangsrechnung_Generalunternehmer_Baustelle_Musterstraße_123_Abschlagszahlung_Nr_7_von_12.pdf';
    await choose(fixture, [pdf(name)]);

    const shown = Array.from(
      fixture.nativeElement.querySelectorAll('li span') as NodeListOf<HTMLElement>,
    ).find((span) => span.textContent?.trim() === name && !span.classList.contains('sr-only'))!;
    expect(shown.className).toContain('wrap-anywhere');
  });

  it('stops sending when the member leaves the page', async () => {
    const { fixture, http } = await render();
    await choose(fixture, [pdf('a.pdf'), pdf('b.pdf')]);
    const sending = uploadRequest(http);

    fixture.destroy();
    await settle();

    expect(sending.cancelled).toBe(true);
    http.expectNone((request) => request.url === DOCUMENTS && request.method === 'POST');
  });

  it('tells a viewer who uploads, and offers no place to drop files', async () => {
    const { fixture } = await render(VIEWER);

    expect(fixture.nativeElement.textContent).toContain(
      'Accountants, administrators and owners upload documents.',
    );
    expect(fixture.nativeElement.querySelector('input[type="file"]')).toBeNull();
  });
});
