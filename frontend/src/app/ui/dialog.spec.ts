import { InteractivityChecker } from '@angular/cdk/a11y';
import { Component, DestroyRef, TemplateRef, viewChild } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ConfirmTone, UiDialogs } from './dialog';

function open(tone?: Exclude<ConfirmTone, 'warning'>): Promise<boolean> {
  return TestBed.inject(UiDialogs).confirm({
    title: 'Remove Lea Koch?',
    text: 'Lea Koch loses access to Muster GmbH at once.',
    action: 'Remove',
    tone,
  });
}

// The CDK attaches the dialog and moves focus after the current task.
const settle = () => new Promise((resolve) => setTimeout(resolve));

function dialog(): HTMLElement {
  return document.querySelector('[role="alertdialog"]')!;
}

/** The footer's buttons: the safe choice, then the action. */
function buttons(): HTMLButtonElement[] {
  return Array.from(dialog().querySelectorAll('button')).filter(
    (button) => button.getAttribute('aria-label') !== 'Close',
  );
}

describe('UiDialogs.confirm', () => {
  // jsdom has no layout, so the CDK would see every button as invisible; treat buttons as tabbable.
  beforeEach(() => {
    const isButton = (element: Element) => element instanceof HTMLButtonElement;
    TestBed.configureTestingModule({
      providers: [
        {
          provide: InteractivityChecker,
          useValue: {
            isFocusable: isButton,
            isTabbable: isButton,
            isVisible: () => true,
            isDisabled: () => false,
          },
        },
      ],
    });
  });

  afterEach(() =>
    document.querySelectorAll('.cdk-overlay-container, body > main').forEach((c) => c.remove()),
  );

  it('names the dialog by its question and describes it by the consequence', async () => {
    void open();
    await settle();

    expect(dialog().getAttribute('aria-modal')).toBe('true');
    // Round, its scrollbar clipped to the corners, and its shadow on the pane outside the clip.
    expect(dialog().querySelector('ui-confirm-dialog')!.className).toContain(
      '[clip-path:inset(0_round_var(--radius-lg))]',
    );
    expect(dialog().closest('.cdk-overlay-pane')!.classList).toContain('shadow-card');
    expect(
      document.getElementById(dialog().getAttribute('aria-labelledby')!)?.textContent?.trim(),
    ).toBe('Remove Lea Koch?');
    expect(document.getElementById(dialog().getAttribute('aria-describedby')!)?.textContent).toBe(
      'Lea Koch loses access to Muster GmbH at once.',
    );
  });

  it('starts on Cancel and resolves false when cancelled', async () => {
    const result = open();
    await settle();
    const [cancel] = buttons();

    expect(document.activeElement).toBe(cancel);
    cancel.click();
    expect(await result).toBe(false);
  });

  it('resolves true only for the action, styled as danger by default', async () => {
    const result = open();
    await settle();
    const [, action] = buttons();

    expect(action.textContent?.trim()).toBe('Remove');
    expect(action.classList).toContain('bg-danger');
    action.click();
    expect(await result).toBe(true);
  });

  it('hides the page behind the dialog from screen readers', async () => {
    const page = document.body.appendChild(document.createElement('main'));
    void open();
    await settle();

    expect(page.getAttribute('aria-hidden')).toBe('true');
  });

  it('resolves false on a click outside', async () => {
    const result = open();
    await settle();

    document.querySelector<HTMLElement>('.cdk-overlay-backdrop')!.click();
    expect(await result).toBe(false);
  });

  it('uses the primary button for consequential actions', async () => {
    void open('consequential');
    await settle();

    expect(buttons()[1].classList).toContain('bg-ink');
  });

  // For what rechnum cannot check itself, such as whether a file is a voucher that must be kept.
  it('takes the action only once the user ticks the confirmation, starting on Cancel', async () => {
    const result = TestBed.inject(UiDialogs).confirm({
      title: 'Delete “Newsletter.pdf” for good?',
      text: 'The file cannot be restored afterwards.',
      note: 'The audit log keeps a note that this file existed.',
      confirmation: 'I confirm: this file is no voucher that must be kept.',
      action: 'Delete for good',
    });
    await settle();
    const [cancel, action] = buttons();

    expect(document.activeElement).toBe(cancel);
    expect(dialog().textContent).toContain('The audit log keeps a note that this file existed.');
    expect(action.disabled).toBe(true);

    dialog().querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
    await settle();
    expect(action.disabled).toBe(false);
    action.click();
    expect(await result).toBe(true);
  });

  it('resolves false when closed in its header', async () => {
    const result = open();
    await settle();

    dialog().querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click();
    expect(await result).toBe(false);
  });

  it('shows what the action is taken on', async () => {
    void TestBed.inject(UiDialogs).confirm({
      title: 'Delete for good?',
      text: 'The file cannot be restored afterwards.',
      items: [{ name: 'Newsletter.pdf', detail: '182 KB · checksum 9f2e01ab…' }],
      action: 'Delete for good',
    });
    await settle();

    // Read out with the consequence: it is the only place that names the file.
    const description = dialog()
      .getAttribute('aria-describedby')!
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent)
      .join(' ');
    expect(description).toContain('Newsletter.pdf');
    const item = dialog().querySelector('li')!;
    expect(Array.from(item.querySelectorAll('span span'), (part) => part.textContent)).toEqual([
      'Newsletter.pdf',
      '182 KB · checksum 9f2e01ab…',
    ]);
  });

  // Red and green look alike with deuteranopia: the tones differ in shape too.
  it('marks the tones with different icons', async () => {
    void open('danger');
    void open('consequential');
    void TestBed.inject(UiDialogs).confirm({
      tone: 'warning',
      title: '1 file is still being uploaded',
      text: 'If you leave the page now, it will not be uploaded.',
      action: 'Leave anyway',
      stay: 'Keep uploading',
    });
    await settle();
    const [danger, consequential, warning] = Array.from(
      document.querySelectorAll('[role="alertdialog"]'),
      (each) =>
        each.querySelector('h2')!.previousElementSibling!.querySelector('path')!.getAttribute('d'),
    );

    expect(danger).toBeTruthy();
    expect(new Set([danger, consequential, warning]).size).toBe(3);
  });

  // Such as leaving while files upload: staying is the main button, and focus starts on it.
  it('makes staying the main choice of a warning', async () => {
    const result = TestBed.inject(UiDialogs).confirm({
      tone: 'warning',
      title: '2 files are still being uploaded',
      text: 'If you leave the page now, they will not be uploaded.',
      action: 'Leave anyway',
      stay: 'Keep uploading',
    });
    await settle();
    const [leave, stay] = buttons();

    expect([leave.textContent?.trim(), stay.textContent?.trim()]).toEqual([
      'Leave anyway',
      'Keep uploading',
    ]);
    expect(stay.classList).toContain('bg-ink');
    expect(leave.classList).not.toContain('bg-danger');
    expect(document.activeElement).toBe(stay);
    stay.click();
    expect(await result).toBe(false);
  });

  it('takes the action of a warning only when the member goes on anyway', async () => {
    const result = TestBed.inject(UiDialogs).confirm({
      tone: 'warning',
      title: '2 files are still being uploaded',
      text: 'If you leave the page now, they will not be uploaded.',
      action: 'Leave anyway',
      stay: 'Keep uploading',
    });
    await settle();

    buttons()[0].click();
    expect(await result).toBe(true);
  });

  it('resolves false on Escape', async () => {
    const result = open();
    await settle();

    // The CDK reads keyCode, not key.
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true }),
    );
    expect(await result).toBe(false);
  });
});

@Component({
  template: `<ng-template #body><p>Blue: where a value stands.</p></ng-template>`,
})
class InformHost {
  readonly body = viewChild.required<TemplateRef<unknown>>('body');
}

describe('UiDialogs.inform', () => {
  beforeEach(() => {
    const isButton = (element: Element) => element instanceof HTMLButtonElement;
    TestBed.configureTestingModule({
      providers: [
        {
          provide: InteractivityChecker,
          useValue: {
            isFocusable: isButton,
            isTabbable: isButton,
            isVisible: () => true,
            isDisabled: () => false,
          },
        },
      ],
    });
  });

  afterEach(() => document.querySelectorAll('.cdk-overlay-container').forEach((c) => c.remove()));

  // It asks for nothing: a dialog, not an alertdialog, named by its title, closed by its one button.
  it('explains with the content given and closes with its one button', async () => {
    const host = TestBed.createComponent(InformHost);
    host.detectChanges();
    const closed = TestBed.inject(UiDialogs).inform(
      'What the marks mean',
      host.componentInstance.body(),
      host.componentRef.injector.get(DestroyRef),
    );
    await settle();

    const shown = document.querySelector('[role="dialog"]')!;
    expect(shown.getAttribute('aria-modal')).toBe('true');
    expect(
      document.getElementById(shown.getAttribute('aria-labelledby')!)?.textContent?.trim(),
    ).toBe('What the marks mean');
    expect(shown.textContent).toContain('Blue: where a value stands.');
    const button = Array.from(shown.querySelectorAll('button')).find(
      (each) => each.textContent?.trim() === 'Got it',
    )!;
    expect(document.activeElement).toBe(button);

    button.click();
    await expect(closed).resolves.toBeUndefined();
  });

  // It never outlives what it explains, such as the window it was opened from.
  it('closes with what it explains', async () => {
    const host = TestBed.createComponent(InformHost);
    host.detectChanges();
    const closed = TestBed.inject(UiDialogs).inform(
      'What the marks mean',
      host.componentInstance.body(),
      host.componentRef.injector.get(DestroyRef),
    );
    await settle();

    host.destroy();

    await expect(closed).resolves.toBeUndefined();
    expect(document.querySelector('ui-inform-dialog')).toBeNull();
  });
});
