import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { UiButton } from './button';

@Component({
  imports: [UiButton],
  template: `
    <button uiButton type="submit" class="w-full">Save</button>
    <button uiButton="text" type="button" disabled>Cancel</button>
  `,
})
class Host {}

describe('UiButton', () => {
  it('keeps the native button semantics and classes set by the page', () => {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const [save, cancel] = fixture.nativeElement.querySelectorAll('button');

    expect(save.type).toBe('submit');
    expect(save.classList).toContain('w-full');
    expect(save.classList).toContain('bg-ink');
    expect(cancel.disabled).toBe(true);
    expect(cancel.classList).toContain('text-accent');
  });
});
