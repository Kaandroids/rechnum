# 0029. A gallery of screen states

- Status: Accepted
- Date: 2026-11-16

## Context

Screens are designed on a canvas and then built in Angular. The canvas shows neither our components nor the states real data brings: empty, loading and failed states, long names, German texts, narrow screens. Those show up once a screen is built against the backend, often only in review, and some, such as a failed invoice analysis or a deleted account, are hard to bring about on purpose at all. A change found then means changing frontend and backend again.

## Decision

- **A gallery of screen states under `/mock-ui`**, in development builds only, as `/ui-preview` is (ADR 0014): each new screen is listed with its states, such as `/mock-ui/invoice-analysis/failed`, each drawn as it looks, without interaction, backend or sign-in.
- **The gallery draws the real components, never copies.** A new screen is split into a view, which only draws the state it is given, and a container, which loads that state from the API and hands it on. The gallery hands the same view fixed states, so a screen cannot look one way in the gallery and another in the app. The states are typed with the generated API client (ADR 0002) and shared with the view's tests.
- **Every new screen has its states there**: filled, empty, loading, failed, long texts, and those of its own, such as a low-confidence analysis.
- **A screen is agreed in the gallery first.** A new screen, or a visible change to one already in the gallery, is shown there, with screenshots on desktop, phone and in German, and wired to the backend once the user agrees.
- **Only for new screens.** Screens built before this decision are split into view and container when they next change visibly, not before.

## Consequences

- Faking the backend in the browser (Mock Service Worker) was considered and declined: it needs a fake session, fake state that survives navigation, and answers kept in step with the backend's rules, for a benefit the gallery gives without any of that; flows across screens are still tried against the real backend.
- Storybook, the common tool for such galleries, would add a toolchain of its own that often lags behind new Angular releases; a route next to `/ui-preview` needs none.
- The design canvas stays for exploring a look or a layout; the gallery is where a screen is agreed.
