# 0029. A mock mode for the frontend

- Status: Accepted
- Date: 2026-11-16

## Context

Screens are designed on a canvas and then built in Angular. The canvas shows neither our components nor what real data brings: empty and failed states, long names, German texts, narrow screens. Those show up only once a screen is built against the backend, often in review. A screen can only be tried in the app once its backend exists, so a new area, such as invoice intake, cannot be looked at before both sides are done.

## Decision

- **The whole app runs against fake API answers on request.** `npm run start:mock` (and `start:mock:de`) start the app with Mock Service Worker (MSW) answering every `/api` call in the browser. The app itself does not know: it calls the API as always. A band at the top says that the data is fake.
- **Fake data lives in `frontend/src/mocks/`**, typed with the generated API client (ADR 0002): a change of the API breaks the mock data at compile time rather than letting it drift. Answers keep state in memory, so actions work as in the real app until the page is reloaded: an invitation sent shows in the list and in the audit log.
- **Scenarios are chosen in the URL**, such as `?scenario=empty`, `errors`, `slow` or `long`, so every state of a screen can be shown on purpose.
- **Signing in takes any password**, so the sign-in and registration pages can be tried too; links that would be emailed work without a mail server.
- **Never in a production build.** MSW is a development dependency. A build configuration of its own swaps an empty starter for the one that starts MSW, so no other build contains any of it. CI builds the mock configuration, so the fake data keeps compiling against the API.
- **New screens are shown in mock mode first**, with screenshots and for the user to try, and are wired to the backend once agreed.

## Consequences

- Each new endpoint gets fake answers with its screen; keeping them close to the backend's behaviour is review work, since the backend's own rules (permissions, limits) are not enforced there.
- Storybook, the common tool for this, would add a toolchain of its own that often lags behind new Angular releases; a whole app in mock mode also shows navigation and flows between screens, which a component catalogue does not.
- The design canvas stays for exploring a look or a layout; mock mode is where a screen is agreed.
