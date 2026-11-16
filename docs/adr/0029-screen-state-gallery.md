# 0029. A gallery of screen states

- Status: Superseded by [0032](0032-agreeing-screens-in-a-mock-mode.md), then [0033](0033-agreeing-screens-as-prototypes.md)
- Date: 2026-11-16

## Context

Screens are designed on a canvas and then built in Angular. The canvas shows neither our components nor the states real data brings: empty, loading and failed states, long names, German texts, narrow screens. Those show up once a screen is built against the backend, often only in review, and some, such as a failed invoice analysis or a deleted account, are hard to bring about on purpose at all. A change found then means changing frontend and backend again.

## Decision

- **A gallery of screen states under `/mock-ui`**, in development builds only: like `/ui-preview`, its route exists only where `ngDevMode` is set (`app.routes.ts`), so the production build drops it with its chunk. Each new screen is listed with its states, each at its own URL such as `/mock-ui/invoice-analysis/failed`, drawn as it looks, without a backend or a sign-in.
- **The gallery draws the real components, never copies.** A new screen is split into a view and a container. The view draws the state it is given and nothing else: it injects no service bound to a session or the API, and what it may show by permission (ADR 0022) is part of its state. The container loads the state from the API, adds the user's permissions and hands it on. The gallery hands the same view fixed states, so a screen cannot look one way in the gallery and another in the app.
- **A screen in the app's frame is drawn in that frame.** Screens that live in the shell are shown inside the shell, given a fixed signed-in user and organization instead of the real session, so their width, navigation and phone layout match the app.
- **A view's state is its own type**, built from the generated API types (ADR 0002) and what the screen adds to them: loading, a failure and its kind, the permissions, and states that interaction would bring about, such as a form with errors, a form being sent or a dialog open. The gallery draws those directly instead of clicking its way there.
- **Every new screen has its states there**: filled, empty, loading, failed, long texts, and those of its own, such as a low-confidence analysis or a form with errors.
- **Every gallery state is rendered in a test**, so all of them keep compiling against the API and draw without an error; the production build, which leaves the gallery out, does not check them.
- **A screen is agreed in the gallery first.** A new screen, or a visible change to one in the gallery, is shown there, with screenshots on desktop, phone and in German, and wired to the backend once the product owner agrees.
- **Screens built before this decision** are split into view and container, and added to the gallery, when they next change visibly; that change is agreed there like a new screen.

## Consequences

- Fixed states can drift from what the backend does, as fake answers can: a state may show a combination the backend no longer produces. Types catch changed shapes, not changed rules, so a state is built from what the backend's tests show and reviewed with the backend change that alters it.
- Flows across screens and the backend's rules are not tried in the gallery; they are tried against the real backend, locally and in the tests.
- Faking the backend in the browser (Mock Service Worker) was considered and declined: it needs a fake session, fake state that survives navigation and answers kept in step with the backend, for a benefit the gallery gives with much less.
- Storybook, the common tool for such galleries, would add a toolchain of its own that often lags behind new Angular releases; a route next to `/ui-preview` needs none.
- The design canvas stays for exploring a look or a layout; the gallery is where a screen is agreed.
