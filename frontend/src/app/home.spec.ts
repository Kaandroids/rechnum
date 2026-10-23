import { TestBed } from '@angular/core/testing';
import { authPageProviders, text } from './auth/testing';
import { Home } from './home';
import { Organizations } from './organization/organizations';
import { organization } from './organization/testing';

describe('Home', () => {
  it('names the organization the user works in', () => {
    TestBed.configureTestingModule({ providers: authPageProviders });
    vi.spyOn(TestBed.inject(Organizations), 'current').mockReturnValue(
      organization('org-1', 'Muster GmbH'),
    );
    const fixture = TestBed.createComponent(Home);
    fixture.detectChanges();

    expect(text(fixture)).toContain('You are working in Muster GmbH.');
  });
});
