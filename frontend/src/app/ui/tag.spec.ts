import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { UiTag } from './tag';

@Component({
  imports: [UiTag],
  template: `<ui-tag>Ausgabe</ui-tag><ui-tag tone="success">Einnahme</ui-tag>`,
})
class Host {}

describe('UiTag', () => {
  // A word in a tone, neutral unless told; never a mark, which says how a thing stands.
  it('says its word in its tone', () => {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const [neutral, success] = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('ui-tag'),
    );

    expect(neutral.textContent).toBe('Ausgabe');
    expect(neutral.className).toContain('bg-ground');
    expect(success.className).toContain('bg-success-surface');
    expect(success.querySelector('svg')).toBeNull();
  });
});
