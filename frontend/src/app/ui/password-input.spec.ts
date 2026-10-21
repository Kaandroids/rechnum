import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { UiFormField } from './form-field';
import { UiInput } from './input';
import { UiPasswordInput } from './password-input';

@Component({
  imports: [UiFormField, UiInput, UiPasswordInput],
  template: `
    <ui-form-field label="Password">
      <ui-password-input>
        <input uiInput autocomplete="new-password" />
      </ui-password-input>
    </ui-form-field>
  `,
})
class Host {}

describe('UiPasswordInput', () => {
  function render() {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    return {
      fixture,
      input: element.querySelector('input')!,
      toggle: element.querySelector('button')!,
      label: element.querySelector('label')!,
    };
  }

  it('hides the password until the user shows it', () => {
    const { fixture, input, toggle } = render();
    expect(input.type).toBe('password');
    expect(toggle.getAttribute('aria-pressed')).toBe('false');

    toggle.click();
    fixture.detectChanges();

    expect(input.type).toBe('text');
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
  });

  it('keeps the input labelled by the form field and before the button in tab order', () => {
    const { input, toggle, label } = render();

    expect(label.htmlFor).toBe(input.id);
    expect(input.compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(toggle.getAttribute('aria-label')).toBe('Show password');
  });
});
