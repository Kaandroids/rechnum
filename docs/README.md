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
  - [Analysis](flows/analysis.md): the steps of a document's analysis. Generated from the code, never edited: a test fails when it is out of date and names the command that rewrites it.

The diagrams are [Mermaid](https://mermaid.js.org) in Markdown: GitHub draws them, and a pull request shows their changes as text. A pull request that changes the architecture or a documented flow updates its diagram in the same pull request, and a new flow with several steps or parties, or new states, gets one; simple pages without a flow or states of their own get none. Check that a diagram renders with `node .claude/skills/review-pr/render-diagrams.mjs <files>`.
