import { DATE_PIPE_DEFAULT_OPTIONS } from '@angular/common';
import { HttpEventType } from '@angular/common/http';
import { HttpTestingController, TestRequest } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { DocumentSummary, Permission } from '../api';
import { accessToken, authPageProviders, findButton, settle, signIn } from '../auth/testing';
import { Session } from '../auth/session';
import { Organizations } from '../organization/organizations';
import { answerSelection, organization, OWNER, VIEWER } from '../organization/testing';
import { PdfRenderer } from './pdf-renderer';
import { Upload } from './upload';
import { UploadsUnderWay } from './uploads-under-way';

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
    invoiceChecked: false,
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
    expect(rows(fixture)).toContain('Hosting_November_2026.pdf | 1 KB | Uploading… 40 %');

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
      'RE-2026-11-4711.pdf | 1 KB | In the inbox, but possibly a duplicate: Anna Neumann on 11/18/26, 2:50 PM uploaded the same file. | Check',
      'Hosting_November_2026.pdf | 1 KB | In the inbox. | View',
    ]);
    // Each result its own line, so results that come quickly are all read out.
    expect(fixture.nativeElement.querySelectorAll('[role="log"] p').length).toBe(2);
    expect(fixture.nativeElement.querySelector('[role="log"]')?.textContent).toContain(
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
      'Jahresordner_2025.pdf | 21 MB | Not uploaded: larger than 20 MB. Split the file into single documents.',
      'scan | 1 KB | In the inbox. | View',
      'Foto_Quittung.heic | 1 KB | Not uploaded: only PDF files are taken.',
    ]);
  });

  it('says why the server refused a file, and lets the member try again where it helps', async () => {
    const { fixture, http } = await render();
    await choose(fixture, [pdf('b.pdf'), pdf('c.pdf')]);

    uploadRequest(http).flush(null, { status: 415, statusText: 'Unsupported Media Type' });
    await settle(fixture);
    await settle(fixture);
    uploadRequest(http).flush(null, { status: 503, statusText: 'Unavailable' });
    await settle(fixture);
    await settle(fixture);

    expect(rows(fixture)).toEqual([
      'c.pdf | 1 KB | Not uploaded: something went wrong on our side. Please try again. | Try again',
      'b.pdf | 1 KB | Not uploaded: only PDF files are taken.',
    ]);

    findButton(fixture, 'Try again')!.click();
    await settle(fixture);
    // The button goes with the failure: focus stays in its row.
    expect(document.activeElement?.textContent?.trim()).toBe('c.pdf');
    await settle(fixture);
    uploadRequest(http).flush(summary('doc-12', 'c.pdf'));
    await settle(fixture);
    http.expectOne(`${DOCUMENTS}/doc-12`).flush(summary('doc-12', 'c.pdf'));
    await settle(fixture);
    await settle(fixture);
    expect(rows(fixture)[0]).toBe('c.pdf | 1 KB | In the inbox. | View');
  });

  // Refused anyway until the limit lets go: sending them would cost time and count against it.
  it('sends no more files once the limit is reached', async () => {
    const { fixture, http } = await render();
    await choose(fixture, [pdf('a.pdf'), pdf('b.pdf')]);

    uploadRequest(http).flush(null, {
      status: 429,
      statusText: 'Too Many Requests',
      headers: { 'Retry-After': '300' },
    });
    await settle(fixture);
    await settle(fixture);
    await settle(fixture);

    http.expectNone((request) => request.url === DOCUMENTS && request.method === 'POST');
    expect(rows(fixture)).toEqual([
      'b.pdf | 1 KB | Not uploaded: many documents were uploaded in a short time. Please try again in 5 minutes. | Try again',
      'a.pdf | 1 KB | Not uploaded: many documents were uploaded in a short time. Please try again in 5 minutes. | Try again',
    ]);
  });

  // In the inbox already: a failed read after it must not offer to send the file again.
  it('says a file is in the inbox even when reading it back fails', async () => {
    const { fixture, http } = await render();
    await choose(fixture, [pdf('a.pdf')]);

    uploadRequest(http).flush(summary('doc-30', 'a.pdf'));
    await settle(fixture);
    http.expectOne(`${DOCUMENTS}/doc-30`).flush(null, { status: 503, statusText: 'Unavailable' });
    await settle(fixture);
    await settle(fixture);

    expect(rows(fixture)).toEqual(['a.pdf | 1 KB | In the inbox.']);
  });

  it('goes on with the next file when one cannot be read', async () => {
    const { fixture, http } = await render();
    const unreadable = pdf('moved.pdf');
    vi.spyOn(unreadable, 'slice').mockImplementation(() => {
      throw new DOMException('Moved', 'NotReadableError');
    });
    await choose(fixture, [unreadable, pdf('next.pdf')]);

    uploadRequest(http).flush(summary('doc-31', 'next.pdf'));
    await settle(fixture);
    http.expectOne(`${DOCUMENTS}/doc-31`).flush(summary('doc-31', 'next.pdf'));
    await settle(fixture);
    await settle(fixture);

    expect(rows(fixture)).toEqual([
      'next.pdf | 1 KB | In the inbox. | View',
      'moved.pdf | 1 KB | Not uploaded: only PDF files are taken.',
    ]);
  });

  it('says what a decision in the window made of the document', async () => {
    const { fixture, http } = await render();
    await choose(fixture, [pdf('a.pdf')]);
    uploadRequest(http).flush(summary('doc-32', 'a.pdf'));
    await settle(fixture);
    http.expectOne(`${DOCUMENTS}/doc-32`).flush(summary('doc-32', 'a.pdf'));
    await settle(fixture);

    findButton(fixture, 'View')!.click();
    await settle(fixture);
    http.expectOne(`${DOCUMENTS}/doc-32/file`).flush(new Blob(['%PDF-1.7']));
    await settle(fixture);
    Array.from(document.querySelectorAll('app-document-window button'))
      .find((button) => button.textContent?.trim() === 'Put in the trash')!
      .dispatchEvent(new Event('click'));
    await settle(fixture);
    http
      .expectOne(`${DOCUMENTS}/doc-32/discard`)
      .flush(summary('doc-32', 'a.pdf', { discardedAt: '2026-11-18T15:00:00Z' }));
    await settle(fixture);
    await settle(fixture);

    // Still opened from here, as it is now: to bring it back or delete it for good.
    expect(rows(fixture)).toEqual(['a.pdf | 1 KB | “a.pdf” is in the trash. | View']);
    findButton(fixture, 'View')!.click();
    await settle(fixture);
    http.expectOne(`${DOCUMENTS}/doc-32/file`).flush(new Blob(['%PDF-1.7']));
    await settle(fixture);
    expect(
      Array.from(document.querySelectorAll('app-document-window button')).map((button) =>
        button.textContent?.trim(),
      ),
    ).toContain('Restore');
  });

  it('no longer opens a document whose state is unknown after someone else changed it', async () => {
    const { fixture, http } = await render();
    await choose(fixture, [pdf('a.pdf')]);
    uploadRequest(http).flush(summary('doc-33', 'a.pdf'));
    await settle(fixture);
    http.expectOne(`${DOCUMENTS}/doc-33`).flush(summary('doc-33', 'a.pdf'));
    await settle(fixture);

    findButton(fixture, 'View')!.click();
    await settle(fixture);
    http.expectOne(`${DOCUMENTS}/doc-33/file`).flush(new Blob(['%PDF-1.7']));
    await settle(fixture);
    Array.from(document.querySelectorAll('app-document-window button'))
      .find((button) => button.textContent?.trim() === 'Put in the trash')!
      .dispatchEvent(new Event('click'));
    await settle(fixture);
    http
      .expectOne(`${DOCUMENTS}/doc-33/discard`)
      .flush(null, { status: 409, statusText: 'Conflict' });
    await settle(fixture);
    await settle(fixture);

    expect(rows(fixture)).toEqual([
      'a.pdf | 1 KB | “a.pdf” was changed by someone else meanwhile. The list shows it as it is now.',
    ]);
    // Its button is gone: focus stays in its row, not on the page's start.
    expect(document.activeElement?.id).toMatch(/^upload-name-/);
  });

  it('opens a kept copy as a document of its own', async () => {
    const { fixture, http } = await render();
    await choose(fixture, [pdf('copy.pdf')]);
    uploadRequest(http).flush(summary('doc-34', 'copy.pdf', { duplicateOf: 'doc-1' }));
    await settle(fixture);
    const copy = summary('doc-34', 'copy.pdf', { state: 'NEEDS_ATTENTION', duplicateOf: 'doc-1' });
    http.expectOne(`${DOCUMENTS}/doc-34`).flush(copy);
    await settle(fixture);
    http.expectOne(`${DOCUMENTS}/doc-1`).flush(summary('doc-1', 'original.pdf'));
    await settle(fixture);
    await settle(fixture);

    findButton(fixture, 'Check')!.click();
    await settle(fixture);
    http.expectOne(`${DOCUMENTS}/doc-1`).flush(summary('doc-1', 'original.pdf'));
    http.expectOne(`${DOCUMENTS}/doc-34/file`).flush(new Blob(['%PDF-1.7']));
    await settle(fixture);
    await settle(fixture);
    Array.from(document.querySelectorAll('app-document-window button'))
      .find((button) => button.textContent?.trim() === 'Keep: a document of its own')!
      .dispatchEvent(new Event('click'));
    await settle(fixture);
    // Still marked as a copy of doc-1, as the record keeps it: no longer in doubt all the same.
    http.expectOne(`${DOCUMENTS}/doc-34/keep`).flush({ ...copy, state: 'RECEIVED' });
    await settle(fixture);
    await settle(fixture);

    expect(rows(fixture)).toEqual([
      'copy.pdf | 1 KB | “copy.pdf” is now a document of its own. | View',
    ]);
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

  // A file goes only to the organization it was chosen for, never to one switched to meanwhile.
  it('sends nothing more once the member switched to another organization', async () => {
    const { fixture, http } = await render();
    await choose(fixture, [pdf('Mandant_A_1.pdf'), pdf('Mandant_A_2.pdf')]);
    const first = uploadRequest(http);

    const switched = TestBed.inject(Session).selectOrganization('org-2');
    answerSelection('org-2');
    await switched;
    first.flush(summary('doc-20', 'Mandant_A_1.pdf'));
    await settle(fixture);
    http
      .match(`${DOCUMENTS}/doc-20`)
      .forEach((request) => request.flush(summary('doc-20', 'Mandant_A_1.pdf')));
    await settle(fixture);
    await settle(fixture);

    http.expectNone((request) => request.url === DOCUMENTS && request.method === 'POST');
  });

  it('sends nothing when the member leaves while a file is still being checked', async () => {
    const { fixture, http } = await render();
    const input = fixture.nativeElement.querySelector('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [pdf('a.pdf')], configurable: true });
    input.dispatchEvent(new Event('change'));

    fixture.destroy();
    await settle();
    await settle();

    http.expectNone((request) => request.url === DOCUMENTS && request.method === 'POST');
  });

  it('sends no more files once the member may no longer upload, and says so', async () => {
    const { fixture, http } = await render();
    await choose(fixture, [pdf('a.pdf'), pdf('b.pdf')]);
    // As a keyboard user comes back from the file picker: on the file input.
    (fixture.nativeElement.querySelector('input[type="file"]') as HTMLInputElement).focus();

    uploadRequest(http).flush(null, { status: 403, statusText: 'Forbidden' });
    await settle(fixture);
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
    await settle(fixture);
    await settle(fixture);

    http.expectNone((request) => request.url === DOCUMENTS && request.method === 'POST');
    expect(rows(fixture).map((row) => row.split(' | ').at(-1))).toEqual([
      'Not uploaded: you may no longer upload documents in this organization.',
      'Not uploaded: you may no longer upload documents in this organization.',
    ]);
    // The drop field went with the right: focus is on what says so.
    expect(document.activeElement?.id).toBe('upload-viewer');
  });

  it('asks before files still to upload are dropped, listing them as they are', async () => {
    const { fixture, http } = await render();
    await choose(fixture, [pdf('a.pdf'), pdf('b.pdf')]);
    const request = uploadRequest(http);
    request.event({ type: HttpEventType.UploadProgress, loaded: 40, total: 100 });
    await settle(fixture);

    const leaving = TestBed.inject(UploadsUnderWay).mayLeave();
    await settle(fixture);
    const warning = document.querySelector('[role="alertdialog"]')!;
    expect(warning.querySelector('h2')?.textContent?.trim()).toBe(
      '2 files are still being uploaded',
    );
    expect(
      Array.from(warning.querySelectorAll('li'), (item) =>
        Array.from(item.querySelectorAll('span span'), (part) => part.textContent).join(' | '),
      ),
    ).toEqual(['b.pdf | Waiting…', 'a.pdf | Uploading… 40 %']);
    Array.from(warning.querySelectorAll('button'))
      .find((button) => button.textContent?.trim() === 'Keep uploading')!
      .click();
    expect(await leaving).toBe(false);

    // Nothing left to drop once they are done: no question.
    request.flush(summary('doc-40', 'a.pdf'));
    await settle(fixture);
    http.expectOne(`${DOCUMENTS}/doc-40`).flush(summary('doc-40', 'a.pdf'));
    await settle(fixture);
    await settle(fixture);
    uploadRequest(http).flush(summary('doc-41', 'b.pdf'));
    await settle(fixture);
    http.expectOne(`${DOCUMENTS}/doc-41`).flush(summary('doc-41', 'b.pdf'));
    await settle(fixture);
    await settle(fixture);
    expect(await TestBed.inject(UploadsUnderWay).mayLeave()).toBe(true);
  });

  it('closes the question by itself once the files are done', async () => {
    const { fixture, http } = await render();
    await choose(fixture, [pdf('a.pdf')]);
    const request = uploadRequest(http);

    const leaving = TestBed.inject(UploadsUnderWay).mayLeave();
    await settle(fixture);
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
    request.flush(summary('doc-42', 'a.pdf'));
    await settle(fixture);

    // In the inbox once sent, while its details are still read: nothing is dropped any more.
    expect(await leaving).toBe(true);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    http.expectOne(`${DOCUMENTS}/doc-42`).flush(summary('doc-42', 'a.pdf'));
    await settle(fixture);
  });

  // The route's guard asks the page.
  it('may be left at once with nothing under way or after the session ended', async () => {
    const { fixture, http } = await render();
    const page = fixture.componentInstance as Upload;
    expect(page.mayLeave()).toBe(true);

    await choose(fixture, [pdf('a.pdf')]);
    uploadRequest(http);
    const asking = page.mayLeave();
    expect(asking).toBeInstanceOf(Promise);
    await settle(fixture);
    Array.from(document.querySelectorAll('[role="alertdialog"] button'))
      .find((button) => button.textContent?.trim() === 'Keep uploading')!
      .dispatchEvent(new Event('click'));
    expect(await asking).toBe(false);

    TestBed.inject(Session).end();
    expect(page.mayLeave()).toBe(true);
  });

  it('lets the browser ask before a reload drops files still to upload', async () => {
    const { fixture, http } = await render();
    const idle = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(idle);
    expect(idle.defaultPrevented).toBe(false);

    await choose(fixture, [pdf('a.pdf')]);
    uploadRequest(http);
    const busy = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(busy);

    expect(busy.defaultPrevented).toBe(true);
  });

  it('stops listing its files once the page is left', async () => {
    const { fixture, http } = await render();
    await choose(fixture, [pdf('a.pdf')]);
    uploadRequest(http);

    fixture.destroy();

    expect(TestBed.inject(UploadsUnderWay).files()).toEqual([]);
  });

  it('takes files dropped on the field, which shows where they go while they are dragged', async () => {
    const { fixture, http } = await render();
    const field = (fixture.nativeElement as HTMLElement).querySelector('label')!;
    const drag = (type: string, files: File[] = [], types = ['Files']) => {
      const event = new Event(type, { cancelable: true });
      Object.defineProperty(event, 'dataTransfer', { value: { files, types } });
      field.dispatchEvent(event);
      fixture.detectChanges();
      return event;
    };

    expect(drag('dragover').defaultPrevented).toBe(true);
    expect(field.className).toContain('border-accent');
    // Its icon and text take no pointer, so moving onto them sends no dragleave (#329).
    expect(field.className).toContain('*:pointer-events-none');
    drag('dragleave');
    expect(field.className).not.toContain('border-accent');

    drag('dragover');
    expect(drag('drop', [pdf('a.pdf')]).defaultPrevented).toBe(true);
    await settle(fixture);
    await settle(fixture);

    expect(field.className).not.toContain('border-accent');
    expect(uploadRequest(http).request.body.get('file').name).toBe('a.pdf');
  });

  it('offers to take files only, not dragged text or links', async () => {
    const { fixture } = await render();
    const field = (fixture.nativeElement as HTMLElement).querySelector('label')!;
    const event = new Event('dragover', { cancelable: true });
    Object.defineProperty(event, 'dataTransfer', { value: { files: [], types: ['text/plain'] } });

    field.dispatchEvent(event);
    fixture.detectChanges();

    expect(event.defaultPrevented).toBe(false);
    expect(field.className).not.toContain('border-accent');
  });

  it('says when the server finds a file too large, or asks to wait a minute', async () => {
    const { fixture, http } = await render();
    await choose(fixture, [pdf('a.pdf'), pdf('b.pdf')]);

    uploadRequest(http).flush(null, { status: 413, statusText: 'Payload Too Large' });
    await settle(fixture);
    await settle(fixture);
    uploadRequest(http).flush(null, {
      status: 429,
      statusText: 'Too Many Requests',
      headers: { 'Retry-After': '60' },
    });
    await settle(fixture);
    await settle(fixture);

    expect(rows(fixture)).toEqual([
      'b.pdf | 1 KB | Not uploaded: many documents were uploaded in a short time. Please try again in a minute. | Try again',
      'a.pdf | 1 KB | Not uploaded: larger than 20 MB. Split the file into single documents.',
    ]);
  });

  it('keeps the browser from opening a file dropped outside the field', async () => {
    await render();
    const drop = new Event('drop', { cancelable: true });

    window.dispatchEvent(drop);

    expect(drop.defaultPrevented).toBe(true);
  });

  it('tells a viewer who uploads, and offers no place to drop files', async () => {
    const { fixture } = await render(VIEWER);

    expect(fixture.nativeElement.textContent).toContain(
      'Accountants, administrators and owners upload documents.',
    );
    expect(fixture.nativeElement.querySelector('input[type="file"]')).toBeNull();
  });
});
