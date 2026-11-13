import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { UiButton } from './button';

@Component({
  imports: [UiButton],
  template: `
    <button uiButton type="submit" class="w-full">Save</button>
    <button uiButton="text" type="button" disabled>Cancel</button>
    <button uiButton="danger" type="button">Remove</button>
    <button uiButton="secondary" size="small" type="button" [busy]="true">Resend</button>
  `,
})
class Host {}

describe('UiButton', () => {
  function buttons(): HTMLButtonElement[] {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    return Array.from(fixture.nativeElement.querySelectorAll('button'));
  }

  it('keeps the native button semantics and classes set by the page', () => {
    const [save, cancel] = buttons();

    expect(save.type).toBe('submit');
    expect(save.classList).toContain('w-full');
    expect(save.classList).toContain('bg-ink');
    expect(cancel.disabled).toBe(true);
    expect(cancel.classList).toContain('text-accent');
  });

  it('styles destructive actions in danger red', () => {
    const remove = buttons()[2];

    expect(remove.classList).toContain('bg-danger');
    expect(remove.classList).toContain('text-white');
  });

  it('gives the secondary button a border that meets 3:1 contrast', () => {
    const resend = buttons()[3];

    expect(resend.classList).toContain('border-line-strong');
    expect(resend.classList).not.toContain('border-line');
  });

  it('shrinks the small size and marks a busy button for assistive technology', () => {
    const [save, , , resend] = buttons();

    expect(save.classList).toContain('h-12');
    expect(resend.classList).toContain('h-10');
    expect(resend.getAttribute('aria-busy')).toBe('true');
    expect(save.hasAttribute('aria-busy')).toBe(false);
  });
});
