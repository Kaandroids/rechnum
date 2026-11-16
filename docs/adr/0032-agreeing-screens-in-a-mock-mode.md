# 0032. Agreeing screens in a mock mode of the app

- Status: Accepted
- Date: 2026-11-16

## Context

ADR 0029 decided that new screens are agreed in a gallery of their states: each state drawn by the screen's view with fixed data, inside the shell, without a backend and without interaction. The first screen built that way, the document inbox (#272), showed that this is too little to agree a screen. Buttons do nothing, a view cannot be switched, a document cannot be opened. A flow has to be tried to be agreed, not only looked at. The gallery also needed its own session and storage beside the app's, and keeping the two apart took a fix of its own.

## Decision

- **The whole app runs against fake API answers on request.** `npm run start:mock` and `npm run start:mock:de` start the app with Mock Service Worker (MSW), which answers every `/api` call in the browser. The app does not know about it and calls the API as always. A band at the top of every page says that the data is fake.
- **On a host of its own**, `127.0.0.1:4300` (`127.0.0.1:4301` in German) rather than `localhost`, so the mock app shares neither browser storage nor cookies with the app running against the real backend: cookies are kept per host, not per port, and the real refresh cookie must never reach the mock app, nor a fake cookie the real one.
- **Fake data lives in `frontend/src/mocks/`**, typed with the generated API client (ADR 0002), so a change of the API breaks the fake data at compile time instead of letting it drift. Answers keep their state, the fake data and who is signed in, in the tab's own storage of the mock app, so actions work as in the real app and survive a reload or a link opened in the same tab: a document discarded shows in the trash, an invitation sent shows in the list and in the audit log. Each tab starts afresh, so behaviour across tabs (ADR 0010) cannot be tried in mock mode.
- **Scenarios are chosen in the URL**, such as `?scenario=empty`, `failed`, `slow` or `long`, so every state of a screen can be reached on purpose. Signing in takes any password, and the email address chooses the fake user and so the role, such as owner, accountant or viewer. Links that would be emailed are shown in the band instead.
- **An endpoint that does not exist yet is drafted with its screen.** Its request and response types and a small service calling it are written by hand in `src/mocks/draft/`, next to the fake answers, and agreed together with the screen, because what the screen shows is what the API must return. This is the one exception to ADR 0002's generated client, and it never reaches a build other than the mock one (below). The backend then implements the endpoint (code first, ADR 0002). The pull request that brings it deletes the draft and switches the screen to the generated service, so any difference between the draft and what was built fails the build there.
- **A new screen is only in the mock build until it is agreed and its backend exists.** Its route and its navigation entry are registered in a file that only the mock build configuration includes, so other builds never show a screen not yet agreed, or one that would only fail. Once the product owner agrees and its endpoints exist, a pull request moves them into the app and wires the screen. A visible change to an existing screen is tried in mock mode in its own pull request before it is merged.
- **Never in a production build.** MSW is a development dependency. A build configuration of its own swaps an empty starter for the one that starts MSW and the mock-only routes, and adds MSW's worker script (`mockServiceWorker.js`) from an assets folder only it lists, never from `public/`, which every build copies. So no other build contains any of it, and CI checks that the production build has no `mockServiceWorker.js`. CI also builds the mock configuration, so the fake data keeps compiling against the API.
- **New screens are agreed in mock mode.** A new screen, or a visible change to one, is shown in mock mode with screenshots of its states on desktop and phone, and on phone in German, and the product owner tries it. A pull request with a visible change is not ready to merge until they agree.
- **Tests stay where they are.** Components are tested with the HTTP testing controller as before. The fake answers are for people trying the app, not for the tests.

## Consequences

- Supersedes ADR 0029, and changes ADR 0031 in that its screens are agreed in mock mode instead of the gallery. The gallery under `/mock-ui` (#272) is not merged. A screen no longer has to be split into a view and a container for it, though a split stays welcome where it makes a screen easier to test.
- Each new endpoint gets fake answers with its screen. Keeping them close to the backend's behaviour is review work, because the backend's own rules (permissions, limits, validation) are not enforced there; they are agreed in the draft and enforced when the backend is built.
- Storybook, the common tool for this, was not chosen: it adds a toolchain of its own that often lags behind new Angular releases, and a whole app in mock mode also shows navigation and flows between screens, which a component catalogue does not.
- The design canvas stays for exploring a look or a layout. Mock mode is where a screen is agreed.
- `CLAUDE.md` and `frontend/CLAUDE.md` still describe the gallery; the pull request that follows this one changes them, and both are merged together.
