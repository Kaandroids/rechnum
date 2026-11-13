import { HttpTestingController } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { UserOrganization } from '../api';
import { authPageProviders, settle, signIn } from '../auth/testing';
import { Organizations } from '../organization/organizations';
import { answerSelection, organization } from '../organization/testing';
import { initials, OrganizationSwitcher } from './organization-switcher';

@Component({
  imports: [OrganizationSwitcher],
  template: `<app-organization-switcher (picked)="picked = $event" />`,
})
class Host {
  picked: UserOrganization | null = null;
}

describe('OrganizationSwitcher', () => {
  async function render() {
    TestBed.configureTestingModule({ providers: authPageProviders });
    await signIn();
    const selected = TestBed.inject(Organizations).selectAny();
    TestBed.inject(HttpTestingController)
      .expectOne('/api/organizations')
      .flush([
        { ...organization('org-2', 'Zeta AG'), role: 'VIEWER' },
        organization('org-1', 'Muster GmbH'),
      ]);
    await Promise.resolve();
    answerSelection('org-2');
    await selected;
    const fixture = TestBed.createComponent(Host);
    await settle(fixture);
    const card = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(
      'button[aria-haspopup]',
    )!;
    // The open menu sits in an overlay, outside the component.
    const items = () => Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]'));
    const open = () => {
      card.click();
      fixture.detectChanges();
    };
    return { fixture, card, items, open };
  }

  it("shows the current organization with its initials and the user's role", async () => {
    const { card } = await render();

    expect(card.querySelector('[aria-hidden="true"]')?.textContent?.trim()).toBe('ZA');
    expect(card.textContent).toContain('Organization: Zeta AG');
    expect(card.textContent).toContain('Read-only');
  });

  it('lists the organizations A–Z with the role and marks the current one', async () => {
    const { items, open } = await render();

    open();

    // Initials, name and role, each in its own element.
    expect(items().map((item) => item.textContent?.replace(/\s+/g, ''))).toEqual([
      'MGMusterGmbHOwner',
      'ZAZetaAGRead-only',
    ]);
    expect(items()[0].getAttribute('aria-current')).toBeNull();
    expect(items()[1].getAttribute('aria-current')).toBe('true');
    expect(items()[1].querySelector('ui-icon')).not.toBeNull();
  });

  it('reports another organization picked, but not the current one', async () => {
    const { fixture, items, open } = await render();

    open();
    items()[1].click();
    expect(fixture.componentInstance.picked).toBeNull();

    open();
    items()[0].click();
    expect(fixture.componentInstance.picked?.id).toBe('org-1');
  });

  it('shortens names to two initials, skipping numbers and small words', () => {
    expect(initials('Müller Bau GmbH')).toBe('MB');
    expect(initials('1. FC Köln e. V.')).toBe('FK');
    expect(initials('rechnum')).toBe('R');
    expect(initials('42')).toBe('4');
    expect(initials('🚀')).toBe('🚀');
  });
});
