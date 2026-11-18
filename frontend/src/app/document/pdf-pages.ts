import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  Injector,
  input,
  output,
  signal,
  untracked,
  viewChildren,
} from '@angular/core';
import { OpenedPdf, PdfRenderer } from './pdf-renderer';

let nextId = 0;

// Drawn this wide when the space for it cannot be measured, such as before the window has a size.
const FALLBACK_WIDTH = 640;

/** The pages of a PDF, one under the other, drawn as images (ADR 0031). */
@Component({
  selector: 'app-pdf-pages',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-4' },
  template: `
    @if (failed()) {
      <p role="alert" class="rounded-md border border-line bg-surface p-4 text-sm text-muted" i18n>
        The document cannot be shown here. Download the original to open it.
      </p>
    } @else if (pages() === null) {
      <div
        aria-hidden="true"
        class="aspect-[1/1.414] w-full rounded-xs border border-line bg-surface"
      ></div>
      <p role="status" class="text-sm text-muted" i18n>Loading the document…</p>
    } @else {
      <p [id]="noteId" class="sr-only" i18n>
        Shown as an image. Download the original to read its text.
      </p>
      @for (page of pages(); track page) {
        <!-- Shaped like a page until it is drawn, so pages further down keep their place. -->
        <canvas
          #canvas
          role="img"
          [attr.data-page]="page"
          [attr.aria-label]="pageLabel(page)"
          [attr.aria-describedby]="noteId"
          class="block h-auto w-full rounded-xs border border-line bg-white shadow-card"
          [class.aspect-[1/1.414]]="!drawn().has(page)"
        ></canvas>
      }
    }
  `,
})
export class PdfPages {
  private readonly renderer = inject(PdfRenderer);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);

  readonly file = input.required<Blob>();
  /** Names whose document it is where two are shown side by side, such as "This document". */
  readonly name = input<string | null>(null);
  readonly pageCount = output<number>();

  protected readonly pages = signal<number[] | null>(null);
  protected readonly noteId = `pdf-pages-note-${nextId++}`;
  protected readonly failed = signal(false);
  protected readonly drawn = signal<ReadonlySet<number>>(new Set());
  private readonly canvases = viewChildren<ElementRef<HTMLCanvasElement>>('canvas');
  private opened: OpenedPdf | null = null;
  private observer: IntersectionObserver | null = null;
  // One page at a time: PDF.js draws in order, and a long document is not drawn all at once.
  private queue = Promise.resolve();
  // Counts the files shown: drawing for an earlier one stops once a later one is set.
  private version = 0;

  constructor() {
    effect(() => {
      const file = this.file();
      untracked(() => void this.show(file));
    });
    this.destroyRef.onDestroy(() => {
      this.observer?.disconnect();
      this.opened?.close();
    });
  }

  protected pageLabel(page: number): string {
    const count = this.pages()?.length ?? 0;
    const name = this.name();
    return name
      ? $localize`${name}:name:, page ${page}:page: of ${count}:count:`
      : $localize`Page ${page}:page: of ${count}:count:`;
  }

  private async show(file: Blob): Promise<void> {
    const version = ++this.version;
    this.observer?.disconnect();
    this.opened?.close();
    this.opened = null;
    this.pages.set(null);
    this.drawn.set(new Set());
    this.failed.set(false);
    try {
      const pdf = await this.renderer.open(file);
      if (this.outdated(version)) {
        pdf.close();
        return;
      }
      this.opened = pdf;
      this.pageCount.emit(pdf.pageCount);
      this.pages.set(Array.from({ length: pdf.pageCount }, (_, index) => index + 1));
      afterNextRender(() => void this.draw(pdf, version), { injector: this.injector });
    } catch {
      // A damaged or unreadable PDF: the original can still be downloaded, which the window offers.
      if (!this.outdated(version)) {
        this.failed.set(true);
      }
    }
  }

  /**
   * Draws each page once it comes near the screen: a bundle of a hundred scanned pages would take
   * more canvas memory than a phone gives a page. Without IntersectionObserver, all are drawn.
   */
  private draw(pdf: OpenedPdf, version: number): void {
    const width = this.host.nativeElement.clientWidth || FALLBACK_WIDTH;
    const pageOf = (canvas: Element) => Number(canvas.getAttribute('data-page'));
    const canvases = this.canvases().map((canvas) => canvas.nativeElement);
    if (typeof IntersectionObserver === 'undefined') {
      canvases.forEach((canvas) => this.drawPage(pdf, version, pageOf(canvas), canvas, width));
      return;
    }
    this.observer = new IntersectionObserver(
      (entries, observer) => {
        for (const entry of entries.filter((each) => each.isIntersecting)) {
          observer.unobserve(entry.target);
          const canvas = entry.target as HTMLCanvasElement;
          this.drawPage(pdf, version, pageOf(canvas), canvas, width);
        }
      },
      { rootMargin: '600px 0px' },
    );
    canvases.forEach((canvas) => this.observer!.observe(canvas));
  }

  private drawPage(
    pdf: OpenedPdf,
    version: number,
    page: number,
    canvas: HTMLCanvasElement,
    width: number,
  ): void {
    this.queue = this.queue.then(async () => {
      if (this.outdated(version)) {
        return;
      }
      try {
        await pdf.draw(page, canvas, width);
        if (!this.outdated(version)) {
          this.drawn.update((drawn) => new Set(drawn).add(page));
        }
      } catch {
        // A page that cannot be drawn: the document is shown as one that cannot be, not in parts.
        if (!this.outdated(version)) {
          this.observer?.disconnect();
          this.failed.set(true);
        }
      }
    });
  }

  private outdated(version: number): boolean {
    return this.destroyRef.destroyed || version !== this.version;
  }
}
