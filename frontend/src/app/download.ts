import { HttpResponse } from '@angular/common/http';

// Not revoked at once: some browsers read the file only after the click has returned.
const DOWNLOAD_KEPT_MS = 60_000;

/** Saves a file the API sent, under the name it gave, or the fallback when it gave none. */
export function saveDownload(page: Document, response: HttpResponse<Blob>, fallback: string): void {
  const name = fileName(response.headers.get('Content-Disposition') ?? '') ?? fallback;
  const url = URL.createObjectURL(response.body ?? new Blob());
  const link = page.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_KEPT_MS);
}

/**
 * The name a `Content-Disposition` header gives (RFC 6266): `filename*` first, which carries the
 * name in UTF-8; `filename` holds only a stand-in of it in ASCII, such as "Maerz" for "März".
 */
export function fileName(disposition: string): string | null {
  const extended = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
  if (extended) {
    try {
      return decodeURIComponent(extended.trim());
    } catch {
      // Not valid percent-encoding: the plain name below is the next best.
    }
  }
  const plain = /filename="((?:[^"\\]|\\.)*)"/.exec(disposition)?.[1];
  return plain === undefined ? null : plain.replace(/\\(.)/g, '$1');
}
