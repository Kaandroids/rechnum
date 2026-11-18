import { HttpResponse } from '@angular/common/http';

// Not revoked at once: some browsers read the file only after the click has returned.
const DOWNLOAD_KEPT_MS = 60_000;

/** Saves a file the API sent, under the name it gave, or the fallback when it gave none. */
export function saveDownload(page: Document, response: HttpResponse<Blob>, fallback: string): void {
  const name =
    /filename="([^"]+)"/.exec(response.headers.get('Content-Disposition') ?? '')?.[1] ?? fallback;
  const url = URL.createObjectURL(response.body ?? new Blob());
  const link = page.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_KEPT_MS);
}
