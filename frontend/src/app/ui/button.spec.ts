import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { UiButton } from './button';

@Component({
  imports: [UiButton],
  template: `
    <button uiButton type="submit" class="w-full">Save</button>
    <button uiButton="text" type="button" disabled>Cancel</button>
    <button uiButton="danger" type="button">Remove</button>
    <button uiButton="secondary" size="small" type="button">Resend</button>
    <button uiButton="danger-text" size="small" type="button">Revoke</button>
    <button uiButton size type="button">Bare size</button>
    <button uiButton="icon" size="small" type="button" aria-label="Open menu">≡</button>
    <button uiButton="danger-secondary" size="small" type="button">Delete for good</button>
    <button uiButton size="stacked" type="button">
      <span>Ready</span><span>Mark as checked</span>
    </button>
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

  it('outlines a destructive action that sits beside others in danger red', () => {
    const remove = buttons()[7];

    expect(remove.classList).toContain('border-danger');
    expect(remove.classList).toContain('text-danger');
    expect(remove.classList).toContain('bg-surface');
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

  it('shrinks the small size and falls back to the default for a bare size', () => {
    const [save, , , resend, , bare] = buttons();

    expect(save.classList).toContain('h-12');
    expect(resend.classList).toContain('h-10');
    expect(bare.classList).toContain('h-12');
  });

  // A word above the action, close to it: the gap of the row's items is none between the lines.
  it('stacks two lines close together in the stacked size', () => {
    const stacked = buttons()[8];

    expect(stacked.classList).toContain('flex-col');
    expect(stacked.classList).not.toContain('gap-2');
    expect(stacked.classList).toContain('min-h-11');
    expect(stacked.classList).not.toContain('h-12');
  });

  it('gives text-only buttons less padding than filled ones', () => {
    const [, , remove, , revoke] = buttons();

    expect(revoke.classList).toContain('text-danger');
    expect(revoke.classList).toContain('px-2');
    expect(revoke.classList).not.toContain('px-3.5');
    expect(remove.classList).toContain('px-5');
  });

  it('makes icon buttons square without padding', () => {
    const icon = buttons()[6];

    expect(icon.classList).toContain('size-10');
    expect(icon.classList).toContain('text-muted');
    expect(icon.classList).not.toContain('h-10');
    expect(icon.classList).not.toContain('px-3.5');
  });

  it('looks disabled when it only says so, keeping focus while it waits', () => {
    const [save] = buttons();

    expect(save.classList).toContain('aria-disabled:bg-subtle');
    expect(save.classList).toContain('aria-disabled:cursor-not-allowed');
  });
});
