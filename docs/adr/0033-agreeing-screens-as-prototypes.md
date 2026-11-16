# 0033. Agreeing screens as clickable prototypes

- Status: Accepted
- Date: 2026-11-16

## Context

How a new screen is agreed with the product owner changed twice. ADR 0029 drew each state of a screen in a gallery inside the app, without interaction; the first screen built that way (#272) showed that a screen has to be tried, not only looked at. ADR 0032 then ran the whole app against a fake backend in the browser (Mock Service Worker). Built (#277), it worked, but every rule of the backend that a screen meets (who may sign in, what a registration or a password reset does, one account per address) had to be written a second time in the fake one, and its review found them drifting apart at once. Each new screen would have added more, for a team of one developer and one product owner. The product owner decided against it for the time and cost it takes.

The screens were already explored on the design canvas, a Claude artifact made of HTML pages, which can be made clickable at little cost and changed in minutes.

## Decision

- **A new screen, or a visible change to one, is agreed as a clickable prototype** on the design canvas (a Claude artifact) before it is built. The prototype can be clicked through: views switch, windows open, a flow such as an upload moves on. It shows the states that matter, at least filled, empty, loading, failed and long text, and the differences between roles, on desktop and on a phone, with the German texts the product owner will read.
- **The product owner agrees there.** Changes are made in the prototype until they do, so a screen is built once. The issue for the screen links the agreed prototype and names the version agreed (the artifact's label), so the built screen is compared with what was agreed, not with later explorations. The German texts agreed in it are the ones that go into the translations.
- **Then the screen is built for real** against the real API, in pull requests as small as usual. There is no fake backend and no gallery of states in the app.
- **The pull request shows the real screen**: screenshots of its states on desktop and phone, and on phone in German, for each role the prototype shows differently, and any difference from the agreed prototype named. It is not ready to merge until the product owner agrees that it matches.
- **Every state is covered by the screen's component tests**, at least filled, empty, loading, failed and long text, with the HTTP testing controller. They are the only check for states that are hard to bring about in the running app, such as a failed or slow answer.

## Consequences

- Supersedes ADR 0032 and with it the mock mode, which is not merged, and the exception it made to ADR 0002's generated client.
- The prototype is HTML of its own, not the app's components, so the real screen can differ from it in details; the screenshots in the pull request are where such differences are seen and agreed.
- The product owner tries a flow against the real backend only once it is built. A change found then means changing the built screen, which agreeing on the prototype first is meant to keep rare.
