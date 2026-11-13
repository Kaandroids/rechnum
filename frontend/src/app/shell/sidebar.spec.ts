import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { NavGroup } from './navigation';
import { Sidebar } from './sidebar';

@Component({ template: '' })
class Page {}

@Component({
  imports: [Sidebar],
  template: `<app-sidebar [groups]="groups" [collapsed]="collapsed()" />`,
})
class Host {
  readonly collapsed = signal(false);
  readonly groups: NavGroup[] = [
    { items: [{ path: '/', label: 'Overview', icon: '' }] },
    {
      label: 'Accounting',
      items: [
        { path: '/inbox', label: 'Inbox', icon: '', count: 4 },
        { path: '/bank', label: 'Bank', icon: '' },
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
    expect(link('/inbox').classList).toContain('bg-subtle');
    expect(link('/').getAttribute('aria-current')).toBeNull();
  });

  it('folded, turns group labels into lines and keeps labels and counts in the name', async () => {
    const { fixture, root, link } = await render();

    fixture.componentInstance.collapsed.set(true);
    fixture.detectChanges();

    expect(root.querySelector('nav')?.textContent).not.toContain('Accounting');
    expect(root.querySelectorAll('nav hr')).toHaveLength(1);
    expect(link('/inbox').getAttribute('aria-label')).toBe('Inbox, 4 open');
    expect(link('/inbox').textContent?.trim()).toBe('4');
    expect(link('/bank').getAttribute('aria-label')).toBe('Bank');
  });
});
