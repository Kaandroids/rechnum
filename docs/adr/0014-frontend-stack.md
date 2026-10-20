# 0014. Frontend stack: own components on Tailwind, Angular i18n, generated API client

- Status: Accepted
- Date: 2026-10-20

## Context

The frontend needs a component base, a translation approach and the generated API client from ADR 0002 before the first pages (#17-#19). rechnum should have a design of its own; ready-made component libraries such as Angular Material or PrimeNG keep their look even when themed. Building components from scratch is easy for most of them (buttons, inputs, cards), but a few (select, combobox, menu, tabs, dialogs) need keyboard handling, ARIA attributes, focus management and overlay positioning that are hard to get right. Accessibility matters for business customers and their employees (WCAG 2.2).

The UI ships in German first and in English later. The codebase is English only.

## Decision

- **Styling:** Tailwind CSS. Colors, typography, spacing and radii are design tokens in Tailwind's `@theme`; components use the tokens, never raw values.
- **Components:** our own library under `frontend/src/app/ui/` (`ui-button`, `ui-input`, `ui-select`, ...). Markup and styles are ours. Feature code uses only these components, never the libraries below directly.
  - Simple components build on native HTML elements, which are accessible by default.
  - Components with complex interaction build on headless libraries from the Angular team: **Angular Aria** (combobox, listbox, select, menu, tabs, tree, grid, ...) for behavior and ARIA, **Angular CDK** for overlays, dialogs and focus trapping. Each is added when the first component needs it.
- **Translation:** Angular's built-in i18n. Templates and `$localize` strings are written in English, the source locale; German is the first translation and the default in production. Each locale is its own build, served under its own path; switching the language reloads the app.
- **API errors (#39):** the frontend translates them. The backend returns a stable, machine-readable code per problem, and the frontend maps codes to `$localize` messages.
- **API client:** generated from the backend's OpenAPI spec with openapi-generator (`typescript-angular`), run through `@openapitools/openapi-generator-cli` with a pinned generator version. Generated code is never edited (ADR 0002).

## Consequences

- The design is not tied to any component library's look, and behavior and accessibility of complex widgets come from maintained Angular packages.
- The first pages take longer: base components come first. Auth pages need only simple ones (button, input, form field, alert, card).
- Wrapping the headless libraries in our components keeps them replaceable in one place.
- Compile-time i18n gives the best runtime performance but no instant language switch; the build and deployment must handle one bundle per locale.
- openapi-generator runs on Java; developers and CI already have JDK 25.
