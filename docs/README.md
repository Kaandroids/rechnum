# Documentation

- [Product definition](product/product-definition.md): what rechnum is for.
- [Architecture decisions](adr/README.md): what was decided and why.
- [Architecture](architecture.md): the parts of rechnum and how they talk to each other.
- Flows: how the main processes work step by step.
  - [Registration](flows/registration.md)
  - [Sessions](flows/sessions.md): sign-in, refresh, organization selection, sign-out
  - [Password reset](flows/password-reset.md)
  - [Invitations](flows/invitations.md)
  - [Members](flows/members.md): changing a role, removing a member, leaving an organization
  - [Documents](flows/documents.md): uploading, possible duplicates, the trash
  - [Invoices](flows/invoices.md): reading them, correcting their values, continuing them despite doubts, checking them
  - [Settings](flows/settings.md): the thresholds, the tax ids, the chart of accounts, the lines of business and the sites, and the head office
  - [Analysis](flows/analysis.md): the steps of a document's analysis. Never edited: its steps are generated from the code, and a test fails when they are out of date and names the command that rewrites the page. The frame around the steps (how a run starts, ends and fails) is written in the generator and changes there.
  - [Account assignment](flows/account-assignment.md): the steps of the second pipeline, which assigns accounts to an invoice's positions. Generated like the analysis page, by the same test.

The [README](../README.md) shows a short form of the analysis flow and of the containers: it changes when a step is added, removed or moved, or a part of the architecture changes.

The diagrams are [Mermaid](https://mermaid.js.org) in Markdown: GitHub draws them, and a pull request shows their changes as text. A pull request that changes the architecture or a documented flow updates its diagram in the same pull request, and a new flow with several steps or parties, or new states, gets one; simple pages without a flow or states of their own get none. Check that a diagram renders with `node .claude/skills/review-pr/render-diagrams.mjs <files>`.
