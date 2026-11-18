import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { NavGroup } from './navigation';
import { Sidebar } from './sidebar';

@Component({ template: '' })
class Page {}

@Component({
  imports: [Sidebar],
  template: `<app-sidebar
    [groups]="groups"
    [collapsed]="collapsed()"
    (linkFollowed)="followed = followed + 1"
  />`,
})
class Host {
  readonly collapsed = signal(false);
  followed = 0;
  readonly groups: NavGroup[] = [
    { items: [{ path: '/', label: 'Overview', icon: 'overview', exact: true }] },
    {
      label: 'Accounting',
      items: [
        { path: '/inbox', label: 'Inbox', icon: 'overview', count: 4 },
        { path: '/bank', label: 'Bank', icon: 'overview' },
        { path: '/documents', label: 'Documents', icon: 'overview', count: 1500 },
      ],
    },
  ];
}

describe('Sidebar', () => {
  async function render(url = '/') {
    TestBed.configureTestingModule({
      providers: [provideRouter([{ path: '**', component: Page }])],
    });
    const fixture = TestBed.createComponent(Host);
    await TestBed.inject(Router).navigateByUrl(url);
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    const link = (path: string) => root.querySelector<HTMLAnchorElement>(`a[href="${path}"]`)!;
    return { fixture, root, link };
  }

  it('lists the groups with their labels and counts', async () => {
    const { root, link } = await render();

    expect(root.querySelector('nav > div > span')?.textContent?.trim()).toBe('Accounting');
    expect(link('/').textContent?.trim()).toBe('Overview');
    expect(link('/bank').getAttribute('aria-label')).toBeNull();
    expect(link('/inbox').getAttribute('aria-label')).toBe('Inbox, 4 open');
  });

  it('marks the current page, and the overview only on its own', async () => {
    const { link } = await render('/inbox');

    expect(link('/inbox').getAttribute('aria-current')).toBe('page');
    expect(link('/').getAttribute('aria-current')).toBeNull();
  });

  it('keeps the page current with a query or below it', async () => {
    const overview = await render('/?tab=recent');
    expect(overview.link('/').getAttribute('aria-current')).toBe('page');

    TestBed.resetTestingModule();
    const inbox = await render('/inbox/42');
    expect(inbox.link('/inbox').getAttribute('aria-current')).toBe('page');
  });

  it('caps a large count in the badge but names the exact number', async () => {
    const { link } = await render();

    expect(link('/documents').textContent).toContain('99+');
    expect(link('/documents').getAttribute('aria-label')).toBe('Documents, 1,500 open');
  });

  it('folded, turns group labels into lines and keeps labels and counts in the name', async () => {
    const { fixture, root, link } = await render();

    fixture.componentInstance.collapsed.set(true);
    fixture.detectChanges();

    expect(root.querySelector('nav')?.textContent).not.toContain('Accounting');
    expect(root.querySelectorAll('nav hr')).toHaveLength(1);
    expect(link('/inbox').getAttribute('aria-label')).toBe('Inbox, 4 open');
    expect(link('/inbox').textContent?.trim()).toBe('4');
    expect(link('/documents').textContent?.trim()).toBe('9+');
    expect(link('/bank').getAttribute('aria-label')).toBe('Bank');
  });

  it('reports a followed link, but not one opened in a new tab', async () => {
    const { fixture, link } = await render();

    link('/bank').dispatchEvent(new MouseEvent('click', { metaKey: true, cancelable: true }));
    link('/bank').dispatchEvent(new MouseEvent('click', { button: 1, cancelable: true }));
    expect(fixture.componentInstance.followed).toBe(0);

    link('/bank').click();
    expect(fixture.componentInstance.followed).toBe(1);
  });
});
