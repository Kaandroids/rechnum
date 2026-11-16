import { setupWorker } from 'msw/browser';
import { showBand } from './band';
import { handlers } from './handlers';
import { isScenario, start } from './store';

/**
 * Mock mode (ADR 0032): the app against fake API answers in the browser. Only the mock build has
 * this file, in place of `src/mock-mode.ts`.
 */
export async function startMockMode(): Promise<void> {
  // `?scenario=…` starts over in that scenario; it is taken off the URL at once, so a reload keeps
  // what was done since instead of starting over again.
  const url = new URL(location.href);
  const scenario = url.searchParams.get('scenario');
  if (isScenario(scenario)) {
    start(scenario);
    url.searchParams.delete('scenario');
    history.replaceState(history.state, '', url);
  }
  const band = showBand();
  await setupWorker(...handlers(() => band.update())).start({
    quiet: true,
    // Everything else, such as the app's own files, goes to the dev server as usual.
    onUnhandledFrame: 'bypass',
  });
}
