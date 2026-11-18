import { DOCUMENT } from '@angular/common';
import { inject, Injectable } from '@angular/core';

// Well below iOS Safari's limit of 16.7 million pixels per canvas, as several pages are drawn.
const MAX_CANVAS_PIXELS = 8_000_000;

/** A PDF opened for drawing; closed when no longer shown, which ends its worker's work. */
export interface OpenedPdf {
  readonly pageCount: number;
  /**
   * Draws a page into the canvas, as wide as `width` CSS pixels and sharp on the screen's pixels.
   * The page's size in CSS pixels is what a highlight on it will be placed by (#160).
   */
  draw(pageNumber: number, canvas: HTMLCanvasElement, width: number): Promise<void>;
  /** A page's width in CSS pixels at 100 %, as printed: 96 pixels to the inch. */
  pageWidth(pageNumber: number): Promise<number>;
  close(): void;
}

/**
 * Draws PDFs with PDF.js, which a PDF is untrusted input to (ADR 0031). Only into canvases: no text,
 * annotation or link layer, so nothing in the file becomes a part of the page. PDF.js 6 runs no
 * scripts outside its own viewer, which is not used, and compiles fonts without `eval`, so the
 * options ADR 0031 names no longer exist. Its worker and data files come from the app, never a CDN.
 * Loaded on first use, so the app's first load does not carry it.
 */
@Injectable({ providedIn: 'root' })
export class PdfRenderer {
  private readonly page = inject(DOCUMENT);

  async open(file: Blob): Promise<OpenedPdf> {
    const pdfjs = await import('pdfjs-dist');
    // Next to the app, with the locale's base path (angular.json copies them there).
    const base = new URL('pdfjs/', this.page.baseURI).href;
    pdfjs.GlobalWorkerOptions.workerSrc = `${base}pdf.worker.min.mjs`;
    const task = pdfjs.getDocument({
      // A copy: the worker takes over the bytes it is handed, and the file is kept for a download.
      data: new Uint8Array(await file.arrayBuffer()),
      standardFontDataUrl: `${base}standard_fonts/`,
      cMapUrl: `${base}cmaps/`,
      wasmUrl: `${base}wasm/`,
      enableXfa: false,
    });
    let pdf;
    try {
      pdf = await task.promise;
    } catch (error) {
      // A damaged or encrypted file: its worker is ended too, not left for the rest of the session.
      void task.destroy();
      throw error;
    }
    return {
      pageCount: pdf.numPages,
      async draw(pageNumber, canvas, width) {
        const page = await pdf.getPage(pageNumber);
        const scale = width / page.getViewport({ scale: 1 }).width;
        // Sharp on high-density screens, but no sharper than twice: a page at three times takes more
        // than twice the memory for a difference nobody sees. Zoomed far in, less sharp still: a
        // canvas over the limit is blank in iOS Safari, and a few of them fill a phone's memory.
        const plain = page.getViewport({ scale });
        const density = Math.min(
          globalThis.devicePixelRatio || 1,
          2,
          Math.sqrt(MAX_CANVAS_PIXELS / (plain.width * plain.height)),
        );
        const viewport = page.getViewport({ scale: scale * density });
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        await page.render({ canvas, viewport }).promise;
      },
      async pageWidth(pageNumber) {
        const page = await pdf.getPage(pageNumber);
        // PDF sizes are in points, 72 to the inch.
        return (page.getViewport({ scale: 1 }).width * 96) / 72;
      },
      close: () => void task.destroy(),
    };
  }
}
