import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { maskedDay, parsedDay, UiDateInput } from './date-input';
import { UiFormField } from './form-field';
import { UiInput } from './input';

@Component({
  imports: [UiDateInput, UiFormField, UiInput],
  template: `
    <ui-form-field label="Service period: end" hint="Digits only">
      <ui-date-input
        label="Service period: end"
        [marked]="marked"
        markedLabel="The document arrived"
        [from]="from()"
      >
        <input uiInput [value]="text()" (input)="text.set($any($event.target).value)" />
      </ui-date-input>
    </ui-form-field>
    <button type="button" id="elsewhere">Elsewhere</button>
  `,
})
class Host {
  readonly text = signal('');
  readonly from = signal<string | null>(null);
  marked = '2026-11-15T09:12:00Z';
}

describe('UiDateInput', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 30, 12));
  });
  afterEach(() => vi.useRealTimers());

  function render(text = '') {
    const fixture = TestBed.createComponent(Host);
    fixture.componentInstance.text.set(text);
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    const field = root.querySelector('input')!;
    const button = root.querySelector<HTMLButtonElement>('ui-date-input button')!;
    const panel = () => document.querySelector<HTMLElement>('ui-popover')!;
    const settle = async () => {
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
    };
    const type = async (value: string, inputType = 'insertText') => {
      field.value = value;
      field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType }));
      await settle();
    };
    const leave = async () => {
      field.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
      await settle();
    };
    const day = (label: string) =>
      [...panel().querySelectorAll<HTMLButtonElement>('[data-day]')].find((each) =>
        each.getAttribute('aria-label')!.startsWith(label),
      )!;
    const key = async (target: Element, init: KeyboardEventInit) => {
      target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ...init }));
      await settle();
    };
    const error = () => root.querySelector('.text-danger')?.textContent?.trim() ?? null;
    return { fixture, root, field, button, panel, settle, type, leave, day, key, error };
  }

  const isOpen = (panel: HTMLElement) => !panel.classList.contains('hidden');

  it('sets the dots itself as digits are typed, and the form reads the text with them', async () => {
    const { fixture, field, type } = render();

    await type('1');
    expect(field.value).toBe('1');
    await type('16');
    expect(field.value).toBe('16.');
    await type('161');
    expect(field.value).toBe('16.1');
    await type('16.11a2026');
    expect(field.value).toBe('16.11.2026');
    // The form's own listener read it after the dots were set.
    expect(fixture.componentInstance.text()).toBe('16.11.2026');
    await type('16.11.20261');
    expect(field.value).toBe('16.11.2026');
  });

  // The caret stays among the digits: a digit changed amid the day leaves the others in place.
  it('keeps the caret where a digit amid the day was deleted or typed', async () => {
    const { field, settle } = render('16.11.2026');
    const edit = async (value: string, caret: number, inputType: string) => {
      field.value = value;
      field.setSelectionRange(caret, caret);
      field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType }));
      await settle();
    };

    // Backspace after the month's second 1: 16.1|.2026
    await edit('16.1.2026', 4, 'deleteContentBackward');
    expect(field.value).toBe('16.12.026');
    expect(field.selectionStart).toBe(4);
    // A 2 typed there again: 16.12|.026 becomes 16.12.2026, the caret after the month's dot.
    await edit('16.122.026', 5, 'insertText');
    expect(field.value).toBe('16.12.2026');
    expect(field.selectionStart).toBe(6);
    // Backspace right after a dot takes the digit before it: 16.12.|2026
    await edit('16.122026', 5, 'deleteContentBackward');
    expect(field.value).toBe('16.12.026');
    expect(field.selectionStart).toBe(4);
  });

  it('takes the digit before a dot that is deleted', async () => {
    const { field, type } = render();
    await type('1611');
    expect(field.value).toBe('16.11.');

    await type('16.11', 'deleteContentBackward');

    expect(field.value).toBe('16.1');
  });

  it('says once focus leaves when the day is not whole or does not exist, and writes six digits out', async () => {
    const { root, field, type, leave, error } = render();

    await type('1611');
    expect(error()).toBeNull();
    await leave();
    expect(error()).toBe('Please enter the whole day, such as 16.11.2026.');
    expect(field.getAttribute('aria-invalid')).toBe('true');
    // Read out as it comes: focus has moved on from the field.
    expect(root.querySelector('[aria-live="polite"]')!.textContent).toBe(
      'Please enter the whole day, such as 16.11.2026.',
    );

    await type('31022026');
    await leave();
    expect(error()).toBe('This day does not exist. Please check the day and the month.');

    await type('161126');
    // A day whole and real takes the problem back at once.
    expect(error()).toBeNull();
    await leave();
    expect(field.value).toBe('16.11.2026');
    expect(field.getAttribute('aria-invalid')).toBeNull();
  });

  it('opens the calendar on the day typed, with Alt+Down, and picks a day with the keyboard', async () => {
    const { fixture, field, panel, key, settle } = render('14.11.2026');

    await key(field, { key: 'ArrowDown', altKey: true });
    await settle();

    expect(isOpen(panel())).toBe(true);
    expect(panel().getAttribute('aria-label')).toBe('Choose a day: Service period: end');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Saturday, November 14, 2026');
    expect(panel().querySelector('[role="grid"]')!.getAttribute('aria-label')).toBe(
      'November 2026',
    );
    // Monday first.
    expect(panel().querySelector('th')!.getAttribute('abbr')).toBe('Monday');

    await key(document.activeElement!, { key: 'ArrowRight' });
    await key(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Sunday, November 22, 2026');
    await key(document.activeElement!, { key: 'PageDown' });
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Tuesday, December 22, 2026');
    expect(panel().querySelector('[role="grid"]')!.getAttribute('aria-label')).toBe(
      'December 2026',
    );
    await key(document.activeElement!, { key: 'PageUp', shiftKey: true });
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Monday, December 22, 2025');
    await key(document.activeElement!, { key: 'End' });
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Sunday, December 28, 2025');
    await key(document.activeElement!, { key: 'Home' });
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Monday, December 22, 2025');

    (document.activeElement as HTMLButtonElement).click();
    await settle();

    expect(isOpen(panel())).toBe(false);
    expect(field.value).toBe('22.12.2025');
    expect(fixture.componentInstance.text()).toBe('22.12.2025');
    expect(document.activeElement).toBe(field);
  });

  it('shows the 31st a month on as the last day of that month', async () => {
    const { field, button, panel, key, settle } = render('31.01.2026');
    button.click();
    await settle();

    await key(document.activeElement!, { key: 'PageDown' });

    expect(document.activeElement?.getAttribute('aria-label')).toBe('Saturday, February 28, 2026');
    expect(field.value).toBe('31.01.2026');
    expect(isOpen(panel())).toBe(true);
  });

  it('opens on today when nothing is typed, marks today and the marked day, and closes with Esc', async () => {
    const { field, button, panel, key, settle, day } = render();
    let passedOn = 0;
    const count = (event: KeyboardEvent) => (passedOn += event.key === 'Escape' ? 1 : 0);
    document.addEventListener('keydown', count);
    onTestFinished(() => document.removeEventListener('keydown', count));
    button.click();
    await settle();

    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(button.getAttribute('aria-label')).toBe('Open the calendar: Service period: end');
    expect(document.activeElement?.getAttribute('aria-label')).toBe(
      'Monday, November 30, 2026, today',
    );
    expect(day('Sunday, November 15, 2026').getAttribute('aria-label')).toBe(
      'Sunday, November 15, 2026, The document arrived',
    );
    expect(panel().textContent).toContain('The document arrived');
    // Nothing to clear.
    expect(panel().textContent).not.toContain('Clear');

    await key(document.activeElement!, { key: 'Escape' });
    await settle();

    expect(isOpen(panel())).toBe(false);
    expect(field.value).toBe('');
    expect(document.activeElement).toBe(field);
    // Only the calendar closes, not a dialog around the field: Esc goes no further than it.
    expect(passedOn).toBe(0);
  });

  it('picks today and clears, each back in the field', async () => {
    const { field, button, panel, settle } = render('14.11.2026');
    const pressed = async (name: string) => {
      button.click();
      await settle();
      [...panel().querySelectorAll('button')]
        .find((each) => each.textContent?.trim() === name)!
        .click();
      await settle();
    };

    await pressed('Today');
    expect(field.value).toBe('30.11.2026');
    expect(document.activeElement).toBe(field);

    await pressed('Clear');
    expect(field.value).toBe('');
    expect(document.activeElement).toBe(field);
  });

  it('shades the days of a period from its start, and opens on the start for an empty end', async () => {
    const { fixture, button, settle, day, type } = render();
    fixture.componentInstance.from.set('01.11.2026');
    await settle();

    button.click();
    await settle();
    expect(document.activeElement?.getAttribute('aria-label')).toBe(
      'Sunday, November 1, 2026, start of the period',
    );
    (document.activeElement as HTMLButtonElement).click();
    await settle();

    await type('13.11.2026');
    button.click();
    await settle();

    // Named, not only shaded: the start and the days between say so.
    expect(day('Thursday, November 5, 2026').getAttribute('aria-label')).toBe(
      'Thursday, November 5, 2026, in the period',
    );
    expect(day('Sunday, November 1, 2026').getAttribute('aria-label')).toBe(
      'Sunday, November 1, 2026, start of the period',
    );
    expect(day('Sunday, November 1, 2026').getAttribute('aria-pressed')).toBe('false');
    expect(day('Sunday, November 1, 2026').classList).not.toContain('bg-ink');
    expect(day('Friday, November 13, 2026').getAttribute('aria-pressed')).toBe('true');
    expect(day('Saturday, November 14, 2026').classList).not.toContain('bg-info-surface');
  });

  it('moves the month and the year with their buttons and lists', async () => {
    const { button, panel, settle } = render('14.11.2026');
    button.click();
    await settle();
    const grid = () => panel().querySelector('[role="grid"]')!.getAttribute('aria-label');

    panel().querySelector<HTMLButtonElement>('button[aria-label="Next month"]')!.click();
    await settle();
    expect(grid()).toBe('December 2026');
    panel().querySelector<HTMLButtonElement>('button[aria-label="Previous month"]')!.click();
    await settle();
    expect(grid()).toBe('November 2026');

    const month = panel().querySelector<HTMLSelectElement>('select[aria-label="Month"]')!;
    month.value = '1';
    month.dispatchEvent(new Event('change'));
    await settle();
    expect(grid()).toBe('February 2026');
    const year = panel().querySelector<HTMLSelectElement>('select[aria-label="Year"]')!;
    year.value = '2024';
    year.dispatchEvent(new Event('change'));
    await settle();
    expect(grid()).toBe('February 2024');
  });

  it('opens as a sheet from the bottom on a phone, which Esc and the shade close', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(width < 48rem)' }));
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    const { field, button, panel, settle, key } = render('14.11.2026');
    const sheet = () =>
      document.querySelector<HTMLElement>(
        '.cdk-overlay-container [role="dialog"][aria-modal="true"]',
      );

    button.click();
    await settle();

    expect(isOpen(panel())).toBe(false);
    expect(sheet()!.getAttribute('aria-label')).toBe('Choose a day: Service period: end');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Saturday, November 14, 2026');
    await key(document.activeElement!, { key: 'ArrowRight' });
    expect(document.activeElement?.getAttribute('aria-label')).toBe(
      'Sunday, November 15, 2026, The document arrived',
    );

    // As a browser sends it: the dialog reads the key's code.
    await key(document.activeElement!, { key: 'Escape', keyCode: 27 });
    expect(sheet()).toBeNull();
    expect(document.activeElement).toBe(field);

    button.click();
    await settle();
    document.querySelector<HTMLElement>('.cdk-overlay-backdrop')!.click();
    await settle();
    expect(sheet()).toBeNull();
    expect(document.activeElement).toBe(field);

    button.click();
    await settle();
    (document.activeElement as HTMLButtonElement).click();
    await settle();
    expect(sheet()).toBeNull();
    expect(field.value).toBe('14.11.2026');
  });

  // A day read from the document stays as printed: the analysis judges it as it is (#522 review).
  it('leaves a day printed in another form as it is, typed in or left', async () => {
    const { fixture, field, type, leave, error } = render('16. November 2026');

    await leave();
    expect(field.value).toBe('16. November 2026');
    expect(error()).toBeNull();

    await type('16. November 20261');
    expect(field.value).toBe('16. November 20261');
    await leave();
    expect(error()).toBeNull();
    expect(fixture.componentInstance.text()).toBe('16. November 20261');

    // Emptied, it is the field's again.
    await type('', 'deleteContentBackward');
    await type('1611');
    expect(field.value).toBe('16.11.');
  });

  it('takes a whole day pasted as 1.2.2026 or as digits, and leaves another form as pasted', async () => {
    const { field, type, leave, error } = render();

    await type('1.2.2026', 'insertFromPaste');
    expect(field.value).toBe('01.02.2026');
    await type('16112026', 'insertFromPaste');
    expect(field.value).toBe('16.11.2026');
    await type('2026-11-16', 'insertFromPaste');
    expect(field.value).toBe('2026-11-16');
    await leave();
    expect(error()).toBeNull();
  });

  it('says nothing yet when focus goes from a part typed into its own calendar', async () => {
    const { field, button, type, error, settle } = render();
    await type('1611');

    field.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: button }));
    await settle();

    expect(error()).toBeNull();
  });

  it('closes the calendar with its button, and keeps it shut while the field is disabled', async () => {
    const { field, button, panel, settle } = render('14.11.2026');
    button.click();
    await settle();
    expect(isOpen(panel())).toBe(true);
    // Its lists are the calendar's, not the field's control: no id, description or error of it.
    const month = panel().querySelector('select[aria-label="Month"]')!;
    expect(month.id).not.toBe(field.id);
    expect(month.hasAttribute('aria-describedby')).toBe(false);

    button.dispatchEvent(new FocusEvent('focusin'));
    button.focus();
    button.click();
    await settle();
    expect(isOpen(panel())).toBe(false);

    field.disabled = true;
    await new Promise((resolve) => setTimeout(resolve));
    await settle();
    expect(button.disabled).toBe(true);
  });

  it('leaves focus where a click outside the calendar put it', async () => {
    const { root, button, panel, settle } = render('14.11.2026');
    button.click();
    await settle();
    const elsewhere = root.querySelector<HTMLButtonElement>('#elsewhere')!;

    elsewhere.focus();
    await settle();

    expect(isOpen(panel())).toBe(false);
    expect(document.activeElement).toBe(elsewhere);
  });
});

describe('maskedDay and parsedDay', () => {
  it('read a German day as the analysis does', () => {
    expect(maskedDay('1')).toBe('1');
    expect(maskedDay('16112026')).toBe('16.11.2026');
    expect(maskedDay('16.11.2026')).toBe('16.11.2026');
    expect(parsedDay('')).toBeNull();
    expect(parsedDay('16.11.')).toBe('incomplete');
    expect(parsedDay('29.02.2026')).toBe('none');
    expect(parsedDay('00.11.2026')).toBe('none');
    expect(parsedDay('29.02.2028')).toEqual(new Date(2028, 1, 29));
    expect(parsedDay('16.11.26')).toEqual(new Date(2026, 10, 16));
  });
});
