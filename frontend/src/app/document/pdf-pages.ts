import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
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
import { DOCUMENT } from '@angular/common';
import { OpenedPdf, PdfRenderer } from './pdf-renderer';

let nextId = 0;

/**
 * A place marked on a page (#347), in fractions of the page from its top left, as the analysis finds
 * values: so it follows any zoom. `hover` is where a value pointed at stands, `held` one clicked,
 * `focus` one jumped to, marked strongly and scrolled into view.
 */
export interface PageMark {
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
  kind: 'hover' | 'held' | 'focus' | 'edit';
  /** A number shown at the mark, such as the field's in a group being edited (#352). */
  label?: string;
}

// Told apart by colour and strength: a light blue frame for hover, an orange fill for held.
const MARK_CLASSES: Record<PageMark['kind'], string> = {
  hover: 'bg-info-mark/10 ring-1 ring-info-mark/70',
  held: 'bg-marker/35 ring-1 ring-attention-mark/60',
  focus: 'bg-marker/45 ring-2 ring-attention-mark/80',
  // Every value of a group being edited, lightly, each with its number.
  edit: 'bg-marker/20 ring-1 ring-attention-mark/50',
};

// A little room around the text, so a mark frames it instead of touching its letters.
const MARK_ROOM = { x: 4, y: 2 };

// How far apart numbers side by side stand, in pixels: a number's width and a little room.
const TAG_STEP = 19;

// Drawn this wide when the space for it cannot be measured, such as before the window has a size.
const FALLBACK_WIDTH = 640;

/**
 * The pages of a PDF, one under the other, drawn as images (ADR 0031): as wide as there is room, or
 * at a zoom level, drawn anew at its size so they stay sharp (#306). Wider than the room, the pages
 * start at its left edge, so all of them can be scrolled to.
 */
@Component({
  selector: 'app-pdf-pages',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'flex flex-col gap-4',
    '[class.w-max]': 'zoom() !== null',
    '[class.min-w-full]': 'zoom() !== null',
    '[class.items-center]': 'zoom() !== null',
  },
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
        <div class="relative" [class.w-full]="width() === null" [class.w-fit]="width() !== null">
          <canvas
            #canvas
            role="img"
            [attr.data-page]="page"
            [attr.aria-label]="pageLabel(page)"
            [attr.aria-describedby]="noteId"
            class="block h-auto max-w-none rounded-xs border border-line bg-white shadow-card"
            [class.w-full]="width() === null"
            [style.width.px]="width()"
            [class.aspect-[1/1.414]]="!drawn().has(page)"
          ></canvas>
          <!-- Over the drawing, multiplied with it, so the text under a mark stays readable. -->
          @for (mark of marksOn(page); track $index) {
            <span
              aria-hidden="true"
              data-mark
              class="pointer-events-none absolute rounded-sm mix-blend-multiply"
              [class]="markClasses[mark.kind]"
              [attr.data-kind]="mark.kind"
              [style.left]="edge(mark.x, -markRoom.x)"
              [style.top]="edge(mark.y, -markRoom.y)"
              [style.width]="edge(mark.width, 2 * markRoom.x)"
              [style.height]="edge(mark.height, 2 * markRoom.y)"
            ></span>
          }
          <!-- The numbers of a group being edited, beside the values, not on them: on the line's
               middle, each line's numbers side by side left of its first value, so values that
               stand close, such as a period's start and end, keep theirs apart. Not blended with the
               page, so they keep their colours. -->
          @for (tag of tagsOn(page); track tag.label) {
            <span
              aria-hidden="true"
              data-mark-label
              class="pointer-events-none absolute flex size-4 -translate-x-full -translate-y-1/2 items-center justify-center rounded-full bg-attention-mark font-sans text-[0.625rem] font-extrabold text-white ring-2 ring-white"
              [style.left]="edge(tag.x, -tag.before)"
              [style.top.%]="tag.y * 100"
              >{{ tag.label }}</span
            >
          }
        </div>
      }
    }
  `,
})
export class PdfPages {
  private readonly renderer = inject(PdfRenderer);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);
  private readonly page = inject(DOCUMENT);

  readonly file = input.required<Blob>();
  /** Names whose document it is where two are shown side by side, such as "This document". */
  readonly name = input<string | null>(null);
  /** In percent of the page's printed size; null: as wide as there is room. */
  readonly zoom = input<number | null>(null);
  readonly pageCount = output<number>();
  /** The zoom level at which a page fills the room, for the toolbar to say. */
  readonly fitZoom = output<number>();
  /** The page most in view, for the toolbar to say. */
  readonly visiblePage = output<number>();
  /** Told when the document cannot be shown, so nothing on it can be marked. */
  readonly unshowable = output<void>();
  /** Places to mark on the pages (#347); one to focus is scrolled into view. */
  readonly marks = input<readonly PageMark[]>([]);
  protected readonly markClasses = MARK_CLASSES;
  protected readonly markRoom = MARK_ROOM;

  protected readonly pages = signal<number[] | null>(null);
  protected readonly noteId = `pdf-pages-note-${nextId++}`;
  protected readonly failed = signal(false);
  protected readonly drawn = signal<ReadonlySet<number>>(new Set());
  private readonly canvases = viewChildren<ElementRef<HTMLCanvasElement>>('canvas');
  /** The first page's width at 100 %, once the document is open. */
  private readonly naturalWidth = signal<number | null>(null);
  private readonly focusTarget = computed(() => {
    const focus = this.marks().filter((mark) => mark.kind === 'focus');
    if (focus.length === 0 || this.pages() === null) {
      return '';
    }
    const drawn = this.drawn().has(focus[0].page);
    return JSON.stringify(focus) + (drawn ? ':drawn' : '');
  });
  /** The width pages are shown at when zoomed; null: as wide as the room. */
  protected readonly width = computed(() => {
    const zoom = this.zoom();
    const natural = this.naturalWidth();
    return zoom === null || natural === null ? null : Math.round((natural * zoom) / 100);
  });
  private opened: OpenedPdf | null = null;
  private observer: IntersectionObserver | null = null;
  private stopWatching: () => void = () => undefined;
  private resizing: ResizeObserver | null = null;
  /** The width the pages were last drawn at, to tell when the room has changed enough. */
  private drawnWidth = 0;
  // One page at a time: PDF.js draws in order, and a long document is not drawn all at once.
  private queue = Promise.resolve();
  // Counts the files shown: drawing for an earlier one stops once a later one is set.
  private version = 0;

  constructor() {
    effect(() => {
      const file = this.file();
      untracked(() => void this.show(file));
    });
    // Drawn anew at the new size, near the screen first: until then a page keeps its old drawing
    // and its shape, scaled, rather than going blank.
    effect(() => {
      this.width();
      untracked(() => {
        const pdf = this.opened;
        if (pdf && this.pages() !== null) {
          afterNextRender(() => this.draw(pdf, this.version), { injector: this.injector });
        }
      });
    });
    // A place jumped to comes into view, in the middle: once when it is set, and again once its
    // page is drawn, since a page drawn at its real shape can move it. Other marks coming and
    // going in the meantime leave the scroll alone.
    effect(() => {
      if (this.focusTarget()) {
        untracked(() =>
          afterNextRender(
            () => {
              const smooth = !this.page.defaultView?.matchMedia?.(
                '(prefers-reduced-motion: reduce)',
              ).matches;
              this.host.nativeElement.querySelector('[data-kind="focus"]')?.scrollIntoView?.({
                block: 'center',
                inline: 'center',
                behavior: smooth ? 'smooth' : 'auto',
              });
            },
            { injector: this.injector },
          ),
        );
      }
    });
    this.destroyRef.onDestroy(() => {
      this.observer?.disconnect();
      this.stopWatching();
      this.resizing?.disconnect();
      this.opened?.close();
    });
  }

  /** A share of the page, widened by some pixels that stay the same at every zoom. */
  protected edge(share: number, pixels: number): string {
    return `calc(${share * 100}% ${pixels < 0 ? '-' : '+'} ${Math.abs(pixels)}px)`;
  }

  protected marksOn(page: number): readonly PageMark[] {
    return this.marks().filter((mark) => mark.page === page);
  }

  /**
   * Where the numbers of a page's marks go: marks that share a line (their boxes overlap in height)
   * get theirs side by side, left of the line's first box, in their order along it.
   */
  protected tagsOn(page: number): { label: string; x: number; y: number; before: number }[] {
    // Lines are found from every mark, also one whose number is turned off: the numbers left stay
    // left of the line's first value, not on it.
    const marks = [...this.marksOn(page)].sort((a, b) => a.y - b.y || a.x - b.x);
    const lines: PageMark[][] = [];
    for (const mark of marks) {
      const line = lines.find((each) =>
        each.some((other) => other.y < mark.y + mark.height && mark.y < other.y + other.height),
      );
      if (line) {
        line.push(mark);
      } else {
        lines.push([mark]);
      }
    }
    return lines.flatMap((line) => {
      const first = [...line].sort((a, b) => a.x - b.x)[0];
      const ordered = line.filter((mark) => mark.label).sort((a, b) => a.x - b.x);
      const middle = first.y + first.height / 2;
      return ordered.map((mark, index) => ({
        label: mark.label!,
        x: first.x,
        y: middle,
        // In pixels left of the first box: its room, a gap, and the numbers after this one.
        before: this.markRoom.x + 2 + (ordered.length - 1 - index) * TAG_STEP,
      }));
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
    this.stopWatching();
    this.resizing?.disconnect();
    this.opened?.close();
    this.opened = null;
    this.naturalWidth.set(null);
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
      afterNextRender(
        () => {
          // Zoomed already, the pages wait for their size: drawn once, at it.
          if (this.zoom() === null) {
            this.draw(pdf, version);
          }
          this.watchVisibility(version);
        },
        { injector: this.injector },
      );
      // Known a moment later; until then the pages fill the room, as they do without a zoom.
      const natural = await pdf.pageWidth(1);
      if (this.outdated(version)) {
        return;
      }
      this.naturalWidth.set(natural);
      afterNextRender(
        () => {
          if (this.width() === null) {
            this.fitZoom.emit(Math.round((this.roomWidth() / natural) * 100));
          }
          this.watchRoom(pdf, natural, version);
        },
        { injector: this.injector },
      );
    } catch {
      // A damaged or unreadable PDF: the original can still be downloaded, which the window offers.
      if (!this.outdated(version)) {
        this.failed.set(true);
        this.unshowable.emit();
      }
    }
  }

  /**
   * Draws each page once it comes near the screen: a bundle of a hundred scanned pages would take
   * more canvas memory than a phone gives a page. Without IntersectionObserver, all are drawn.
   */
  private draw(pdf: OpenedPdf, version: number): void {
    this.observer?.disconnect();
    const width = this.width() ?? this.roomWidth();
    this.drawnWidth = width;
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
          this.unshowable.emit();
        }
      }
    });
  }

  /** The room the pages have when they fill it, as measured. */
  private roomWidth(): number {
    return this.host.nativeElement.clientWidth || FALLBACK_WIDTH;
  }

  /**
   * When the room changes, such as in full screen or on turning a phone, says the new fit and, if
   * the pages fill the room, draws them anew so they stay sharp.
   */
  private watchRoom(pdf: OpenedPdf, natural: number, version: number): void {
    const room = this.host.nativeElement.parentElement;
    if (typeof ResizeObserver === 'undefined' || !room || this.outdated(version)) {
      return;
    }
    this.resizing?.disconnect();
    this.resizing = new ResizeObserver(() => {
      if (this.outdated(version)) {
        return;
      }
      // Zoomed, the room is no longer the one the pages fill: the fit stays as it was said.
      if (this.width() !== null) {
        return;
      }
      const width = this.roomWidth();
      this.fitZoom.emit(Math.round((width / natural) * 100));
      // Small changes, such as a scroll bar coming, are not worth drawing every page again.
      if (Math.abs(width - this.drawnWidth) > 40) {
        this.draw(pdf, version);
      }
    });
    this.resizing.observe(room);
  }

  /**
   * Tells which page holds the middle of the view, as the member scrolls: by position, which also
   * holds for a page taller than the view, as one zoomed far in is.
   */
  private watchVisibility(version: number): void {
    const view = this.page.defaultView;
    if (!view || this.outdated(version)) {
      return;
    }
    let pending = false;
    // The middle of what was scrolled, as far as it is on the screen: the pages may scroll in a
    // region of their own, shorter than the window (#393).
    let scroller: Element | null = null;
    const measure = () => {
      pending = false;
      if (this.outdated(version)) {
        return;
      }
      const box = scroller?.getBoundingClientRect();
      const top = Math.max(box?.top ?? 0, 0);
      const bottom = Math.min(box?.bottom ?? view.innerHeight, view.innerHeight);
      const middle = (top + bottom) / 2;
      const canvas = this.canvases().find((each) => {
        const box = each.nativeElement.getBoundingClientRect();
        return box.top <= middle && box.bottom >= middle;
      });
      if (canvas) {
        this.visiblePage.emit(Number(canvas.nativeElement.getAttribute('data-page')));
      }
    };
    // Scrolling happens in the window around the pages: caught on its way down the document.
    const onScroll = (event: Event) => {
      const target = event.target;
      scroller =
        target instanceof Element && target.contains(this.host.nativeElement) ? target : null;
      if (!pending) {
        pending = true;
        view.requestAnimationFrame(measure);
      }
    };
    this.stopWatching();
    this.page.addEventListener('scroll', onScroll, { capture: true, passive: true });
    this.stopWatching = () => this.page.removeEventListener('scroll', onScroll, { capture: true });
  }

  private outdated(version: number): boolean {
    return this.destroyRef.destroyed || version !== this.version;
  }
}
