import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { UiFormField } from './form-field';
import { UiSelect } from './select';

@Component({
  imports: [UiFormField, UiSelect],
  template: `
    <ui-form-field label="Role" hint="May invite members.">
      <select uiSelect>
        <option>Administrator</option>
      </select>
    </ui-form-field>
    <ui-form-field label="Role" error="Choose a role.">
      <select uiSelect>
        <option></option>
      </select>
    </ui-form-field>
    <select uiSelect id="standalone">
      <option>Owner</option>
    </select>
    <select uiSelect multiple size="4">
      <option>Owner</option>
    </select>
    <select uiSelect="small" id="small">
      <option>Sonstige Vermögens- und Schuldposten (13)</option>
    </select>
  `,
})
class Host {}

describe('UiSelect', () => {
  function render() {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    return { root, selects: Array.from(root.querySelectorAll('select')) };
  }

  it('is labelled and described by its form field', () => {
    const { root, selects } = render();
    const [select] = selects;

    expect(root.querySelector(`label[for="${select.id}"]`)?.textContent).toBe('Role');
    expect(root.querySelector(`#${select.getAttribute('aria-describedby')}`)?.textContent).toBe(
      'May invite members.',
    );
    expect(select.getAttribute('aria-invalid')).toBeNull();
  });

  it('marks itself invalid and is described by the error, in text, not only red', () => {
    const { root, selects } = render();
    const invalid = selects[1];

    expect(invalid.getAttribute('aria-invalid')).toBe('true');
    expect(root.querySelector(`#${invalid.getAttribute('aria-describedby')}`)?.textContent).toBe(
      'Choose a role.',
    );
    expect(invalid.classList).toContain('aria-invalid:border-danger');
  });

  // As wide as its options, never wider than its room: on a phone or zoomed in, a long option is cut, not the page
  // widened (WCAG 1.4.10).
  it('keeps a small select within the room it has', () => {
    const { root } = render();
    const small = root.querySelector<HTMLSelectElement>('#small')!;

    expect(small.classList).toContain('w-auto');
    expect(small.classList).toContain('max-w-full');
  });

  it('looks like the other fields and keeps its own id outside a form field', () => {
    const { selects } = render();
    const standalone = selects[2];

    expect(standalone.id).toBe('standalone');
    expect(standalone.classList).toContain('border-line-strong');
    expect(standalone.classList).toContain('focus-visible:outline-offset-0');
  });

  it('draws its arrow inside the padding, as far from the edge as the text', () => {
    const { selects } = render();

    expect(selects[0].classList).toContain('appearance-none');
    expect(selects[0].classList).toContain('bg-(image:--select-arrow)');
    expect(selects[0].classList).toContain('bg-position-[right_1rem_center]');
  });

  it('grows to its rows as a list box, without an arrow', () => {
    const { selects } = render();

    expect(selects[3].classList).toContain('[&[multiple]]:bg-none');
    expect(selects[3].classList).toContain('[&[multiple]]:h-auto');
    expect(selects[3].classList).toContain('[&[size]]:h-auto');
  });

  it('shows an empty first choice muted, like an input placeholder', () => {
    const { selects } = render();

    // jsdom has no layout or :has(); Chrome draws the empty choice in the muted color.
    expect(selects[1].classList).toContain("has-[option[value='']:checked]:text-muted");
  });
});
