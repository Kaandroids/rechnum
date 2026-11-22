import { DOCUMENT } from '@angular/common';
import { afterNextRender, computed, Injector, signal } from '@angular/core';

/** Where pages are shown: what scrolls them up and down and across, and the pages themselves. */
export interface PageRegion {
  vertical: HTMLElement;
  horizontal: HTMLElement;
  content: HTMLElement;
}

/**
 * The zoom of a document's pages (#306, design canvas "Belegfenster A · Zoom"): set levels, or as
 * wide as there is room; + and − and 0 on the pages, a pinch on a trackpad, and full screen. Shared
 * by the windows that show a document, each with its own way the pages scroll.
 */
export class PageZoom {
  readonly levels: readonly number[] = [50, 75, 100, 125, 150, 200, 300];
  /** In percent of the printed size; null: the pages fill the room, as the window opens. */
  readonly zoom = signal<number | null>(null);
  /** The level at which the pages fill the room, once they are shown. */
  readonly fitZoom = signal<number | null>(null);
  readonly full = signal(false);
  /** Said once a level is set, not with every page drawn. */
  readonly announcement = signal('');
  readonly ready = computed(() => this.fitZoom() !== null);
  readonly shown = computed(() => this.zoom() ?? this.fitZoom() ?? 100);
  readonly fitLabel = computed(() => {
    const fit = this.fitZoom();
    return fit === null ? $localize`Fit width` : $localize`Width (${fit}:zoom: %)`;
  });
  // Trackpads pinch as many small ctrl + wheel events: a step once they add up.
  private wheeled = 0;

  /** @param regions where the pages are now; the first keeps its spot up and down on a zoom */
  constructor(
    private readonly injector: Injector,
    private readonly regions: () => PageRegion[],
  ) {}

  set(level: number | null): void {
    // The spot in the middle of the view stays there: measured before, scrolled to after.
    const anchors = this.anchors();
    this.zoom.set(level);
    this.announcement.set(
      level === null ? $localize`Zoom: fit width` : $localize`Zoom: ${level}:zoom: %`,
    );
    afterNextRender(() => anchors.forEach((restore) => restore()), { injector: this.injector });
  }

  by(direction: 1 | -1): void {
    if (!this.ready()) {
      return;
    }
    const shown = this.shown();
    const levels = direction > 0 ? this.levels : [...this.levels].reverse();
    const next = levels.find((level) => (direction > 0 ? level > shown : level < shown));
    if (next !== undefined) {
      this.set(next);
    }
  }

  pick(value: string): void {
    this.set(value === 'fit' ? null : Number(value));
  }

  toggleFull(): void {
    this.full.update((full) => !full);
  }

  /** On the pages: + and − zoom, 0 fits; with Ctrl or Cmd they stay the browser's own zoom. */
  key(event: KeyboardEvent): void {
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    if (event.key === '+' || event.key === '=') {
      this.by(1);
    } else if (event.key === '-') {
      this.by(-1);
    } else if (event.key === '0') {
      this.set(null);
    } else {
      return;
    }
    event.preventDefault();
  }

  /**
   * A pinch on a trackpad zooms the pages: it comes as Ctrl + wheel in small steps. A mouse wheel
   * with Ctrl, in steps of 100 or by lines, stays the browser's zoom of the whole app.
   */
  wheel(event: WheelEvent): void {
    if (!event.ctrlKey || event.deltaMode !== 0 || Math.abs(event.deltaY) >= 50) {
      return;
    }
    event.preventDefault();
    // A pinch the other way starts afresh: what is left of the last one does not count against it.
    if (Math.sign(event.deltaY) !== Math.sign(this.wheeled)) {
      this.wheeled = 0;
    }
    this.wheeled += event.deltaY;
    if (Math.abs(this.wheeled) >= 50) {
      this.by(this.wheeled < 0 ? 1 : -1);
      this.wheeled = 0;
    }
  }

  /**
   * For each region, a way back to the spot now in the middle of the view: as a fraction of the
   * pages, which stays the same at any size. Regions side by side that share their scrolling up
   * and down follow the first; one that scrolls on its own keeps its own spot.
   */
  private anchors(): (() => void)[] {
    const innerHeight = this.injector.get(DOCUMENT).defaultView?.innerHeight;
    const regions = this.regions();
    return regions.map((region, index) => {
      const view = region.vertical.getBoundingClientRect();
      const middle = view.top + Math.min(view.height, innerHeight ?? view.height) / 2;
      const box = region.content.getBoundingClientRect();
      const down = box.height > 0 ? (middle - box.top) / box.height : 0;
      const across = region.horizontal;
      const fraction =
        across.scrollWidth > 0
          ? (across.scrollLeft + across.clientWidth / 2) / across.scrollWidth
          : 0.5;
      return () => {
        if (index === 0 || region.vertical !== regions[0].vertical) {
          const now = region.content.getBoundingClientRect();
          region.vertical.scrollTop += now.top + down * now.height - middle;
        }
        across.scrollLeft = fraction * across.scrollWidth - across.clientWidth / 2;
      };
    });
  }
}
