import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideApi } from '../api';
import { Session } from '../auth/session';
import { settle } from '../auth/testing';
import { GALLERY_USER } from './gallery-api';
import { MOCK_UI_ROUTES } from './routes';
import { SCREENS } from './screens';

describe('gallery of screen states', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideApi(''),
        provideRouter([{ path: 'mock-ui', children: MOCK_UI_ROUTES }], withComponentInputBinding()),
      ],
    });
  });

  function text(element: HTMLElement): string {
    return element.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  }

  it('lists every screen with its states', async () => {
    const harness = await RouterTestingHarness.create('/mock-ui');

    const links = Array.from(harness.routeNativeElement!.querySelectorAll('a')).map((link) =>
      link.getAttribute('href'),
    );
    for (const screen of SCREENS) {
      for (const state of screen.states) {
        expect(links).toContain(`/mock-ui/${screen.key}/${state.key}`);
      }
    }
  });

  // Every state of every screen draws, inside the shell, without an error (ADR 0029): a state that
  // no longer fits its view fails here rather than only in the browser.
  it('draws every state of every screen in the shell, signed in as the gallery user', async () => {
    const harness = await RouterTestingHarness.create();
    for (const screen of SCREENS) {
      for (const state of screen.states) {
        await harness.navigateByUrl(`/mock-ui/${screen.key}/${state.key}`);
        await settle(harness.fixture);
        harness.detectChanges();

        // The harness's own element: creating the view alone below takes it out of the document.
        const page = harness.fixture.nativeElement as HTMLElement;
        // The view drawn on its own with the same state: the gallery shows exactly that, in the
        // shell of the gallery's user.
        const alone = TestBed.createComponent(screen.view);
        alone.componentRef.setInput('state', state.state);
        alone.detectChanges();
        expect(text(page), `${screen.key}/${state.key}`).toContain(text(alone.nativeElement));
        expect(text(page), `${screen.key}/${state.key}`).toContain(GALLERY_USER.firstName!);
        alone.destroy();
      }
    }
  });

  // The gallery answers the shell's calls itself: nothing reaches the app's own client.
  it("leaves the app's own session, backend and storage alone", async () => {
    // What a signed-in user of the app has stored in this browser and tab.
    localStorage.setItem('rechnum.had-session', '1');
    localStorage.setItem('rechnum.recent-organizations', '{"user":"u1","ids":["o1"]}');
    sessionStorage.setItem('rechnum.organization', '{"user":"u1","organizationId":"o1"}');
    const before = { ...localStorage, ...sessionStorage };
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(`/mock-ui/${SCREENS[0].key}/${SCREENS[0].states[0].key}`);
    await settle(harness.fixture);

    TestBed.inject(HttpTestingController).expectNone(() => true);
    expect({ ...localStorage, ...sessionStorage }).toEqual(before);
    expect(Object.keys(localStorage)).toHaveLength(2);
    expect(Object.keys(sessionStorage)).toHaveLength(1);
    expect(TestBed.inject(Session).authenticated()).toBe(false);
    expect(TestBed.inject(Router).url).toContain('/mock-ui/');
  });

  it('says so for a state that does not exist', async () => {
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/mock-ui/inbox/no-such-state');
    await settle(harness.fixture);
    harness.detectChanges();

    expect(text(harness.fixture.nativeElement)).toContain('No such state');
  });
});
