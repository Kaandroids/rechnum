import { Injector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { attachNextTo } from './overlay';

describe('attachNextTo', () => {
  it('follows scrolling around the button, not inside the panel', () => {
    const origin = document.body.appendChild(document.createElement('button'));
    // A DOM portal moves an element that is already in the page.
    const panel = document.body.appendChild(document.createElement('div'));
    const list = panel.appendChild(document.createElement('div'));
    const attached = attachNextTo(TestBed.inject(Injector), panel, origin, 'start');
    const update = vi.spyOn(attached.overlay, 'updatePosition');

    list.dispatchEvent(new Event('scroll'));
    expect(update).not.toHaveBeenCalled();

    document.dispatchEvent(new Event('scroll'));
    expect(update).toHaveBeenCalledTimes(1);

    attached.detach();
    document.dispatchEvent(new Event('scroll'));
    expect(update).toHaveBeenCalledTimes(1);
    origin.remove();
    panel.remove();
  });
});
