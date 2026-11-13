import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { UiFormField } from './form-field';
import { UiInput } from './input';

@Component({
  imports: [UiFormField, UiInput],
  template: `
    <ui-form-field label="Email" hint="We never share it." [error]="error()">
      <a uiFieldAction href="#">Help</a>
      <input uiInput type="email" />
    </ui-form-field>
  `,
})
class Host {
  readonly error = signal<string | null>(null);
}

function render() {
  const fixture = TestBed.createComponent(Host);
  fixture.detectChanges();
  const element: HTMLElement = fixture.nativeElement;
  const input = element.querySelector('input')!;
  return { fixture, element, input };
}

describe('UiFormField', () => {
  it('labels the input', () => {
    const { element, input } = render();

    const label = element.querySelector('label')!;
    expect(label.htmlFor).toBe(input.id);
    expect(input.id).not.toBe('');
  });

  it('describes the input with the hint', () => {
    const { element, input } = render();

    const hint = element.querySelector(`#${input.getAttribute('aria-describedby')}`);
    expect(hint?.textContent).toBe('We never share it.');
    expect(input.hasAttribute('aria-invalid')).toBe(false);
  });

  it('marks the input invalid and describes it with the error instead of the hint', () => {
    const { fixture, element, input } = render();

    fixture.componentInstance.error.set('Enter a valid email address.');
    fixture.detectChanges();

    const error = element.querySelector(`#${input.getAttribute('aria-describedby')}`);
    expect(error?.textContent).toBe('Enter a valid email address.');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(element.textContent).not.toContain('We never share it.');
  });

  it('puts actions after the input, so Tab reaches the input first', () => {
    const { element, input } = render();

    const action = element.querySelector('a')!;
    expect(input.compareDocumentPosition(action) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('gives every field its own id', () => {
    const first = render().input.id;
    const second = render().input.id;

    expect(first).not.toBe(second);
  });
});

@Component({
  imports: [UiInput],
  template: '<input uiInput id="search" />',
})
class StandaloneInput {}

describe('UiInput', () => {
  it('keeps its own id outside a form field', () => {
    const fixture = TestBed.createComponent(StandaloneInput);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('input').id).toBe('search');
  });

  it('draws the focus outline at its border, as one line with it', () => {
    const fixture = TestBed.createComponent(StandaloneInput);
    fixture.detectChanges();
    const input: HTMLInputElement = fixture.nativeElement.querySelector('input');

    expect(input.classList).toContain('focus-visible:outline-offset-0');
    expect(input.classList).not.toContain('focus-visible:outline-offset-2');
  });
});

@Component({
  imports: [UiFormField, UiInput],
  template: `
    <ui-form-field label="Email" error="Enter a valid email address.">
      <input uiInput type="email" />
    </ui-form-field>
  `,
})
class InvalidField {}

describe('UiInput styles', () => {
  it('uses the line-strong border and turns the focus outline red on an invalid field', () => {
    const fixture = TestBed.createComponent(InvalidField);
    fixture.detectChanges();
    const input: HTMLInputElement = fixture.nativeElement.querySelector('input');

    expect(input.classList).toContain('border-line-strong');
    expect(input.classList).toContain('aria-invalid:focus-visible:outline-danger');
  });
});
