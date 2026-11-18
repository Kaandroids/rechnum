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

// Drawn this wide when the space for it cannot be measured, such as before the window has a size.
const FALLBACK_WIDTH = 640;

/** The pages of a PDF, one under the other, drawn as images (ADR 0031). */
@Component({
  selector: 'app-pdf-pages',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-4' },
  template: `
    @if (failed()) {
      <p class="rounded-md border border-line bg-surface p-4 text-sm text-muted" i18n>
        The document cannot be shown here. Download the original to open it.
      </p>
    } @else if (pages() === null) {
      <div
        aria-hidden="true"
        class="aspect-[1/1.414] w-full rounded-xs border border-line bg-surface"
      ></div>
      <p role="status" class="text-sm text-muted" i18n>Loading the document…</p>
    }
    @for (page of pages() ?? []; track page) {
      <canvas
        #canvas
        role="img"
        [attr.aria-label]="pageLabel(page)"
        class="block h-auto w-full rounded-xs border border-line bg-white shadow-card"
      ></canvas>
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
  protected readonly failed = signal(false);
  private readonly canvases = viewChildren<ElementRef<HTMLCanvasElement>>('canvas');
  private opened: OpenedPdf | null = null;
  // Counts the files shown: drawing for an earlier one stops once a later one is set.
  private version = 0;

  constructor() {
    effect(() => {
      const file = this.file();
      untracked(() => void this.show(file));
    });
    this.destroyRef.onDestroy(() => this.opened?.close());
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
    this.opened?.close();
    this.opened = null;
    this.pages.set(null);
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

  private async draw(pdf: OpenedPdf, version: number): Promise<void> {
    const width = this.host.nativeElement.clientWidth || FALLBACK_WIDTH;
    try {
      for (const [index, canvas] of this.canvases().entries()) {
        if (this.outdated(version)) {
          return;
        }
        await pdf.draw(index + 1, canvas.nativeElement, width);
      }
    } catch {
      if (!this.outdated(version)) {
        this.failed.set(true);
      }
    }
  }

  private outdated(version: number): boolean {
    return this.destroyRef.destroyed || version !== this.version;
  }
}
