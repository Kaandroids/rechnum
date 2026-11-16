import { showBand } from './band';
import { current, start } from './store';

describe('mock mode band', () => {
  beforeEach(() => {
    document.body.replaceChildren();
    sessionStorage.clear();
    start('filled');
  });

  it('keeps focus in the band when an email arrives', () => {
    const band = showBand();
    document.querySelector<HTMLAnchorElement>('details a')!.focus();

    current().mails.unshift({
      to: 'paula@example.com',
      subject: 'Complete your registration',
      link: '/x',
    });
    band.update();

    expect(document.activeElement).toBe(document.querySelector('summary'));
    expect(document.querySelector('details')!.open).toBe(true);
    expect(document.querySelector('details')!.textContent).toContain('To paula@example.com');
  });

  it('is marked as English, also in the German build', () => {
    showBand();

    expect(document.querySelector('details')!.lang).toBe('en');
  });
});
