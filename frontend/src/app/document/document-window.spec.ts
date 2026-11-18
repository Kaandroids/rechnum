import { Dialog } from '@angular/cdk/dialog';
import { DATE_PIPE_DEFAULT_OPTIONS } from '@angular/common';
import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { DocumentSummary, Permission } from '../api';
import { accessToken, authPageProviders, settle, signIn } from '../auth/testing';
import { Organizations } from '../organization/organizations';
import { answerSelection, organization } from '../organization/testing';
import { DocumentWindow, DocumentWindowData, DocumentWindowResult } from './document-window';
import { OpenedPdf, PdfRenderer } from './pdf-renderer';

const DOCUMENTS = '/api/organizations/current/documents';

const OWNER: Permission[] = [
  'VIEW_ORGANIZATION',
  'VIEW_DOCUMENTS',
  'EDIT_DOCUMENTS',
  'DELETE_DOCUMENTS',
];
const ACCOUNTANT: Permission[] = ['VIEW_ORGANIZATION', 'VIEW_DOCUMENTS', 'EDIT_DOCUMENTS'];
const VIEWER: Permission[] = ['VIEW_ORGANIZATION', 'VIEW_DOCUMENTS'];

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
    return { http, closed };
  }

  function window(): HTMLElement {
    return document.querySelector('app-document-window')!;
  }

  function text(): string {
    return window().textContent?.replace(/\s+/g, ' ') ?? '';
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
    expect(text()).toContain('Uploaded Anna Neumann, 11/16/26, 9:12 AM');
    expect(text()).toContain('PDF, 182 KB, 2 pages');
    // Its ends tell it apart; the whole is in the audit log.
    expect(text()).toContain('9f2c41e8…b07d33a1');
    expect(button('Discard')).toBeDefined();
    expect(button('Restore from the trash')).toBeUndefined();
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

  it('breaks a long file name anywhere, so the window never gets wider than the screen', async () => {
    const name =
      'Eingangsrechnung_Generalunternehmer_Baustelle_Musterstraße_123_Abschlagszahlung_Nr_7_von_12.pdf';
    const { http } = await open({ ...ORIGINAL, fileName: name });
    file(http, 'doc-1');
    await settle();

    const title = window().querySelector('h2')!;
    expect(title.textContent?.trim()).toBe(name);
    expect(title.className).toContain('wrap-anywhere');
  });

  it('says who uploaded the same file before, and lets a member keep the copy', async () => {
    const { http, closed } = await open(COPY);
    http.expectOne(`${DOCUMENTS}/doc-1`).flush(ORIGINAL);
    file(http, 'doc-3');
    await settle();
    await settle();

    expect(text()).toContain(
      'Possibly a duplicate. Anna Neumann uploaded exactly this file on 11/16/26, 9:12 AM.',
    );
    button('Keep: a document of its own')!.click();
    await settle();
    http.expectOne({ url: `${DOCUMENTS}/doc-3/keep`, method: 'POST' }).flush(COPY);

    expect(await closed).toBe('“RE-2026-11-4711 (1).pdf” is now a document of its own.');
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

    expect(text()).toContain('Possibly a duplicate. The original is in the trash.');
  });

  it('compares the copy with the original side by side', async () => {
    const { http } = await open(COPY);
    http.expectOne(`${DOCUMENTS}/doc-1`).flush(ORIGINAL);
    file(http, 'doc-3');
    await settle();

    button('Compare')!.click();
    await settle();
    file(http, 'doc-1');
    await settle();
    await settle();

    expect(text()).toContain('Same checksum: the same file');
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
    expect(document.activeElement).toBe(button('Compare'));
  });

  it('says so when the other document cannot be loaded for comparing', async () => {
    const { http } = await open(COPY);
    http.expectOne(`${DOCUMENTS}/doc-1`).flush(ORIGINAL);
    file(http, 'doc-3');
    await settle();

    button('Compare')!.click();
    button('Compare')!.click();
    await settle();
    // Once, though asked twice.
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

    expect(text()).toContain('Possibly a duplicate.');
    expect(button('Compare')).toBeUndefined();
  });

  it('discards only once the member confirms', async () => {
    const { http, closed } = await open(ORIGINAL);
    file(http, 'doc-1');
    await settle();

    button('Discard')!.click();
    await settle();
    expect(text()).toContain('Put it in the trash?');
    expect(button('Discard')!.getAttribute('aria-expanded')).toBe('true');
    // To the question, not straight to the button that discards.
    expect(document.activeElement?.id).toBe('discard-question');
    http.expectNone(`${DOCUMENTS}/doc-1/discard`);

    button('Cancel')!.click();
    await settle();
    expect(text()).not.toContain('Put it in the trash?');
    expect(document.activeElement).toBe(button('Discard'));
    button('Discard')!.click();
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

    expect(await closed).toBe('“RE-2026-11-4711.pdf” is in the trash.');
  });

  it('tells a viewer who decides about a possible duplicate, and offers no decision', async () => {
    const { http } = await open(COPY, VIEWER);
    http.expectOne(`${DOCUMENTS}/doc-1`).flush(ORIGINAL);
    file(http, 'doc-3');
    await settle();

    expect(text()).toContain('Accountants, administrators and owners decide whether it stays.');
    expect(button('Keep: a document of its own')).toBeUndefined();
    expect(button('Discard')).toBeUndefined();
    expect(button('Compare')).toBeUndefined();
  });

  it('shows a document in the trash with until when it is kept, and restores it', async () => {
    const discarded = { ...ORIGINAL, discardedAt: '2026-11-14T10:00:00Z' };
    const { http, closed } = await open(discarded, ACCOUNTANT);
    file(http, 'doc-1');
    await settle();

    expect(text()).toContain(
      'In the trash since Nov 14, 2026. Deleted for good after Dec 31, 2027.',
    );
    // Owners and admins only.
    expect(button('Delete for good')).toBeUndefined();
    button('Restore from the trash')!.click();
    await settle();
    http.expectOne({ url: `${DOCUMENTS}/doc-1/restore`, method: 'POST' }).flush(ORIGINAL);

    expect(await closed).toBe('“RE-2026-11-4711.pdf” is back in the inbox.');
  });

  it('closes and lets the list show the change when someone else decided meanwhile', async () => {
    const { http, closed } = await open(ORIGINAL);
    file(http, 'doc-1');
    await settle();

    button('Discard')!.click();
    await settle();
    button('Put in the trash')!.click();
    await settle();
    http
      .expectOne(`${DOCUMENTS}/doc-1/discard`)
      .flush(null, { status: 409, statusText: 'Conflict' });

    expect(await closed).toBe(
      '“RE-2026-11-4711.pdf” was changed by someone else meanwhile. The list shows it as it is now.',
    );
  });

  it('keeps focus in the window when a refused decision takes its button away', async () => {
    const { http } = await open(ORIGINAL);
    file(http, 'doc-1');
    await settle();
    button('Discard')!.click();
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
    expect(button('Discard')).toBeUndefined();
    expect(document.activeElement?.id).toBe('action-failure');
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
