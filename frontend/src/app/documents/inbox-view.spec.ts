import { DATE_PIPE_DEFAULT_OPTIONS } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { InboxState } from './inbox-state';
import { InboxView } from './inbox-view';
import { INBOX_STATES } from './inbox.states';

describe('InboxView', () => {
  beforeEach(() => {
    // The times below are UTC; without this they would shift with the machine's time zone.
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: DATE_PIPE_DEFAULT_OPTIONS, useValue: { timezone: 'UTC' } },
      ],
    });
  });

  function render(state: InboxState) {
    const fixture = TestBed.createComponent(InboxView);
    fixture.componentRef.setInput('state', state);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    const text = () => element.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    const button = (label: string) =>
      Array.from(element.querySelectorAll('button')).find((each) =>
        each.textContent?.replace(/\s+/g, ' ').trim().startsWith(label),
      )!;
    return { fixture, element, text, button };
  }

  it('lists the documents with who uploaded them, when, their size and state', () => {
    const { element } = render(INBOX_STATES.filled);

    const rows = Array.from(element.querySelectorAll('tbody tr')).map((row) =>
      Array.from(row.children).map((cell) => cell.textContent?.replace(/\s+/g, ' ').trim()),
    );
    expect(rows[0][0]).toContain('RE-2026-11-4711.pdf');
    expect(rows[0][0]).toContain('182 KB');
    expect(rows[0].slice(1)).toEqual(['Anna Neumann', '11/16/26, 8:12 AM', 'Received']);
    expect(rows[2][3]).toBe('Possible duplicate');
  });

  it('shows the count of each view and says which one is chosen', () => {
    const { button } = render(INBOX_STATES.attention);

    expect(button('All').textContent).toContain('5');
    expect(button('Needs attention').getAttribute('aria-pressed')).toBe('true');
    expect(button('All').getAttribute('aria-pressed')).toBe('false');
  });

  it('leaves changing the view, opening a document and trying again to its container', () => {
    const { fixture, element, button } = render(INBOX_STATES.filled);
    const tabs: string[] = [];
    const opened: string[] = [];
    fixture.componentInstance.tabChange.subscribe((tab) => tabs.push(tab));
    fixture.componentInstance.open.subscribe((id) => opened.push(id));

    button('Trash').click();
    element.querySelector<HTMLButtonElement>('tbody button')!.click();

    expect(tabs).toEqual(['trash']);
    expect(opened).toEqual(['d1']);

    const failed = render(INBOX_STATES.failed);
    let retried = 0;
    failed.fixture.componentInstance.retry.subscribe(() => retried++);
    failed.button('Try again').click();
    expect(retried).toBe(1);
  });

  it('offers uploading only to those who may', () => {
    expect(render(INBOX_STATES.filled).text()).toContain('Upload documents');
    expect(render(INBOX_STATES.readOnly).text()).not.toContain('Upload documents');
  });

  it('says what an empty view means', () => {
    expect(render(INBOX_STATES.empty).text()).toContain('No documents yet.');
    expect(render(INBOX_STATES.emptyAttention).text()).toContain('Nothing needs your attention.');
    expect(render({ ...INBOX_STATES.trash, documents: [] }).text()).toContain(
      'The trash is empty.',
    );
  });

  it('says when the documents are loading or could not be loaded', () => {
    expect(render(INBOX_STATES.loading).text()).toContain('Loading documents…');
    expect(render(INBOX_STATES.failed).text()).toContain('Something went wrong on our side.');
  });

  it('shows long names in full, never cut off', () => {
    const { text } = render(INBOX_STATES.longTexts);

    expect(text()).toContain(INBOX_STATES.longTexts.organizationName);
    expect(text()).toContain(INBOX_STATES.longTexts.documents[0].fileName);
    expect(text()).toContain('Maximiliane Wilhelmine von Hohenzollern-Sigmaringen');
    expect(text()).toContain('20 MB');
  });

  it('marks a document in the trash as such', () => {
    expect(render(INBOX_STATES.trash).text()).toContain('In the trash');
  });
});
