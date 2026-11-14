# Documentation

- [Product definition](product/product-definition.md): what rechnum is for.
- [Architecture decisions](adr/README.md): what was decided and why.
- [Architecture](architecture.md): the parts of rechnum and how they talk to each other.
- Flows: how the main processes work step by step.
  - [Registration](flows/registration.md)
  - [Sessions](flows/sessions.md): sign-in, refresh, organization selection, sign-out
  - [Password reset](flows/password-reset.md)
  - [Invitations](flows/invitations.md)

The diagrams are [Mermaid](https://mermaid.js.org) in Markdown: GitHub draws them, and a pull request shows their changes as text. A pull request that changes a documented flow updates its diagram. Simple pages without a flow or states of their own get no diagram.
