import { ApplicationRef, Injector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PageRegion, PageZoom } from './page-zoom';

/** An element as the zoom measures it, with its box and scroll position set by the test. */
function element(box: { top: number; height: number }) {
  return {
    scrollTop: 0,
    scrollLeft: 0,
    scrollWidth: 0,
    clientWidth: 0,
    box,
    getBoundingClientRect() {
      return { top: this.box.top, height: this.box.height } as DOMRect;
    },
  };
}

type Fake = ReturnType<typeof element>;

describe('PageZoom', () => {
  function zoom(regions: () => { vertical: Fake; horizontal: Fake; content: Fake }[]) {
    const pages = new PageZoom(TestBed.inject(Injector), regions as unknown as () => PageRegion[]);
    pages.fitZoom.set(100);
    return pages;
  }

  function pinch(pages: PageZoom, deltaY: number) {
    pages.wheel(new WheelEvent('wheel', { ctrlKey: true, deltaY, deltaMode: 0 }));
  }

  // A pinch is many small steps; what is left of one the other way does not count against the next.
  it('starts a pinch the other way afresh', () => {
    const pages = zoom(() => []);

    pinch(pages, -40);
    pinch(pages, 20);
    pinch(pages, 35);

    expect(pages.zoom()).toBe(75);
  });

  // Each region that scrolls on its own keeps the spot that was in its middle.
  it('keeps the spot of each region that scrolls on its own', async () => {
    const first = element({ top: 0, height: 1000 });
    const second = element({ top: 0, height: 1000 });
    const regions = [
      { vertical: element({ top: 0, height: 400 }), horizontal: first, content: first },
      { vertical: element({ top: 0, height: 400 }), horizontal: second, content: second },
    ];
    const pages = zoom(() => regions);

    pages.set(200);
    // Twice as tall once drawn at the new size.
    first.box = { top: 0, height: 2000 };
    second.box = { top: 0, height: 2000 };
    TestBed.inject(ApplicationRef).tick();
    await Promise.resolve();

    expect(regions[0].vertical.scrollTop).toBe(200);
    expect(regions[1].vertical.scrollTop).toBe(200);
  });
});
