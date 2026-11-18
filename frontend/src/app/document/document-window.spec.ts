import { Dialog } from '@angular/cdk/dialog';
import { DATE_PIPE_DEFAULT_OPTIONS } from '@angular/common';
import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { DocumentSummary, Permission } from '../api';
import { accessToken, authPageProviders, settle, signIn } from '../auth/testing';
import { Organizations } from '../organization/organizations';
import { ACCOUNTANT, answerSelection, organization, OWNER, VIEWER } from '../organization/testing';
import { DocumentWindow, DocumentWindowData, DocumentWindowResult } from './document-window';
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
    ...details,
  } satisfies DocumentSummary;
}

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
  failing = false;
  failingPage: number | null = null;

  async open(): Promise<OpenedPdf> {
    if (this.failing) {
      throw new Error('Invalid PDF structure');
    }
    return {
      pageCount: 2,
      draw: async (page) => {
        if (page === this.failingPage) {
          throw new Error('Bad page');
        }
        this.drawn.push(page);
      },
      close: () => undefined,
    };
  }
}

describe('DocumentWindow', () => {
  let renderer: FakeRenderer;

  afterEach(() => {
    document.querySelectorAll('.cdk-overlay-container').forEach((each) => each.remove());
  });

  async function open(document: DocumentSummary, permissions: Permission[] = OWNER) {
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
    const ref = TestBed.inject(Dialog).open<
      DocumentWindowResult,
      DocumentWindowData,
      DocumentWindow
    >(DocumentWindow, { data: { document } });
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
    expect(text()).toContain('Uploaded by Anna Neumann On 11/16/26, 9:12 AM');
    // Its ends tell it apart; the whole is in the audit log.
    expect(text()).toContain('Checksum 9f2c41e8…b07d33a1');
    expect(button('Put in the trash')).toBeDefined();
    expect(button('Restore')).toBeUndefined();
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

  it('compares the copy with the original, each with its state and decisions', async () => {
    const { http } = await open(COPY);
    http.expectOne(`${DOCUMENTS}/doc-1`).flush(ORIGINAL);
    file(http, 'doc-3');
    await settle();
    await settle();

    button('Compare with the original')!.click();
    await settle();
    file(http, 'doc-1');
    await settle();
    await settle();

    expect(text()).toContain('Same checksum: the same file');
    expect(text()).toContain(
      'This document Duplicate Uploaded by Tobias Weber on 11/15/26, 5:03 PM Keep: a document of its own Put in the trash',
    );
    expect(text()).toContain(
      'Already there Received Uploaded by Anna Neumann on 11/16/26, 9:12 AM Put in the trash',
    );
    const labels = Array.from(window().querySelectorAll('canvas')).map((canvas) =>
      canvas.getAttribute('aria-label'),
    );
    expect(labels).toEqual([
      'This document, page 1 of 2',
      'This document, page 2 of 2',
      'Already there, page 1 of 2',
      'Already there, page 2 of 2',
    ]);

    expect(document.activeElement?.id).toBe('comparison');
    button('Close comparison')!.click();
    await settle();
    expect(text()).not.toContain('Same checksum');
    expect(document.activeElement).toBe(button('Compare with the original'));
  });

  // The copy stays in doubt while its original is in the trash (product owner, 2026-11-18).
  it('puts the original in the trash from the comparison and stays open on the copy', async () => {
    const { http, window: component } = await open(COPY);
    http.expectOne(`${DOCUMENTS}/doc-1`).flush(ORIGINAL);
    file(http, 'doc-3');
    await settle();
    button('Compare with the original')!.click();
    await settle();
    file(http, 'doc-1');
    await settle();

    document.getElementById('discard-original')!.click();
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
    expect(text()).toContain('Already there In the trash');
    // The button pressed gives way to its opposite, which takes focus.
    expect(document.activeElement?.id).toBe('restore-original');
    expect(component.changed()).toBe(true);
  });

  // The discarding happened: a failed read after it must not say otherwise.
  it('shows the original in the trash even when reading it again fails', async () => {
    const { http } = await open(COPY);
    http.expectOne(`${DOCUMENTS}/doc-1`).flush(ORIGINAL);
    file(http, 'doc-3');
    await settle();
    button('Compare with the original')!.click();
    await settle();

    document.getElementById('discard-original')!.click();
    await settle();
    http.expectOne(`${DOCUMENTS}/doc-1/discard`).flush(ORIGINAL);
    await settle();
    http.expectOne(`${DOCUMENTS}/doc-1`).flush(null, { status: 503, statusText: 'Unavailable' });
    await settle();
    await settle();

    expect(text()).toContain('“RE-2026-11-4711.pdf” is in the trash.');
    expect(text()).toContain('Already there In the trash');
    expect(window().querySelector('[role="alert"]')).toBeNull();
  });

  it('names the original when someone else changed it first', async () => {
    const { http, closed } = await open(COPY);
    http.expectOne(`${DOCUMENTS}/doc-1`).flush(ORIGINAL);
    file(http, 'doc-3');
    await settle();
    button('Compare with the original')!.click();
    await settle();

    document.getElementById('discard-original')!.click();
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

  it('deletes the original for good from the comparison, which ends the doubt', async () => {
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

    document.getElementById('delete-original')!.click();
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

  it('names each card of the comparison, so its buttons say whose they are', async () => {
    const { http } = await open(COPY);
    http.expectOne(`${DOCUMENTS}/doc-1`).flush(ORIGINAL);
    await settle();
    button('Compare with the original')!.click();
    await settle();

    const groups = Array.from(window().querySelectorAll('[role="group"]')).map(
      (group) => document.getElementById(group.getAttribute('aria-labelledby')!)?.textContent,
    );
    expect(groups).toEqual(['This document', 'Already there']);
    // Neither file there yet: each column says so.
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
  it('keeps the column and what is focused clear of the header, however tall it is', async () => {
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

    expect((window().querySelector('aside') as HTMLElement).style.top).toBe('119px');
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

    expect(document.getElementById('restore-original')).not.toBeNull();
    expect(document.getElementById('delete-original')).toBeNull();
  });

  it('shows a viewer the comparison without decisions on either document', async () => {
    const { http } = await open(COPY, VIEWER);
    http.expectOne(`${DOCUMENTS}/doc-1`).flush(ORIGINAL);
    file(http, 'doc-3');
    await settle();
    button('Compare with the original')!.click();
    await settle();

    expect(text()).toContain('Already there Received Uploaded by Anna Neumann');
    expect(window().querySelector('#comparison button:not([id])')?.textContent).toContain(
      'Close comparison',
    );
    expect(window().querySelectorAll('#comparison button').length).toBe(1);
  });

  it('says so when the other document cannot be loaded for comparing', async () => {
    const { http } = await open(COPY);
    http.expectOne(`${DOCUMENTS}/doc-1`).flush(ORIGINAL);
    file(http, 'doc-3');
    await settle();

    button('Compare with the original')!.click();
    await settle();
    // Once, though asked twice.
    button('Close comparison')!.click();
    await settle();
    button('Compare with the original')!.click();
    await settle();
    http
      .expectOne(`${DOCUMENTS}/doc-1/file`)
      .flush(null, { status: 503, statusText: 'Unavailable' });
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
});
