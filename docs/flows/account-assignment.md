# Account assignment

<!-- Generated. Do not edit: change the step, or the frame in AnalysisDiagram, then run `./mvnw test -Dtest=AnalysisDiagramTest -Danalysis.diagram.update=true` in `backend/`. -->

How the positions of a recorded invoice get their accounts: the second pipeline (ADR 0053, 0056), whose runs the worker works as a document's. The steps, their order and their table are generated from what the steps declare in the code, and a test fails when they are out of date. The frame around them (how a run starts, ends and fails) is written by hand in `AnalysisDiagram`.

```mermaid
flowchart TD
    judged([Invoice recorded, judged again with a person's corrections,<br/>continued despite its doubts, checked or its check taken back]) -->|the reading has stopping doubts no one confirmed,<br/>or the invoice is checked| none([No run])
    judged -->|its last run had the same kind, positions,<br/>counterparty, tax case, place of its sender,<br/>chart, lines of business and small business| none
    judged --> queued[Run queued<br/>in the invoice's transaction]
    asked([A person asks for the accounts again,<br/>as after a changed setting: invoice.accounts_assigned_again]) -->|not in the trash, not checked,<br/>no stopping doubt| queued
    queued --> step1
    subgraph steps ["Steps, each tried up to 3 times"]
        step1["1 · take v6<br/>Takes the invoice as it stands, with the chart in use, the lines of business and whether the organization is a small business"]:::code
        step2["2 · describe v2<br/>Describes each position as its account would, with the lines of business and the counterparty"]:::ai
        step1 --> step2
        step3["3 · embed v1<br/>Turns each description into a vector, once for each text the organization's documents have"]:::service
        step2 --> step3
        step4["4 · candidates v3<br/>Finds the ten accounts of the chart in use nearest to each description: seven of its category, three of the others the invoice offers, no automatic account for a small business; and up to three a person chose for a similar position of the same counterparty, read from the organization's other invoices"]:::service
        step3 --> step4
        step5["5 · choose v2<br/>Chooses each position's account among its candidates, with the tax case and the lines of business"]:::ai
        step4 --> step5
        step6["6 · key v2<br/>Sets each position's booking key by rule, from the tax case, where the sender is, the rate, the account and whether the organization is a small business"]:::code
        step5 --> step6
    end
    step6 --> done([Run done<br/>each position still as it was taken gets its account<br/>and booking key, unless a person chose one for it as it stands,<br/>with the audit entry invoice.accounts_assigned])
    steps -.->|a step failed on every attempt,<br/>or in a way not worth trying again| failed([Run failed])
    steps -.->|the document is put in the trash, the invoice gets a stopping doubt,<br/>a person changes what the accounts depend on or asks for them again| cancelled([Run cancelled<br/>what a step gives afterwards is dropped])
    queued -.->|the same| cancelled
    cancelled -.->|the document is restored, the doubt cleared or confirmed, or for what changed or was asked: a new run| queued
    classDef code fill:#e7f0ff,stroke:#1e40af,color:#0f1b2d
    classDef ai fill:#fff4e5,stroke:#b45309,color:#0f1b2d
    classDef service fill:#eaf7ee,stroke:#1b7a3d,color:#0f1b2d
```

Blue steps are rules in code, orange steps call a model, green steps call another service.

| # | Step | Version | Kind | Does | Needs | Gives |
|---|------|---------|------|------|-------|-------|
| 1 | `take` | 6 | Code | Takes the invoice as it stands, with the chart in use, the lines of business and whether the organization is a small business | the invoice | positions by their place, and whether their amounts are net or gross, the kind of invoice, counterparty and its VAT ID, tax case and where its sender is, chart, lines of business and whether the organization is a small business (§ 19 UStG) |
| 2 | `describe` | 2 | AI | Describes each position as its account would, with the lines of business and the counterparty | `take` | for each position: a description in one or two sentences, the account's category |
| 3 | `embed` | 1 | Other service | Turns each description into a vector, once for each text the organization's documents have | `describe` | for each position: the vector of its description, kept with the document |
| 4 | `candidates` | 3 | Other service | Finds the ten accounts of the chart in use nearest to each description: seven of its category, three of the others the invoice offers, no automatic account for a small business; and up to three a person chose for a similar position of the same counterparty, read from the organization's other invoices | `take`, `describe`, `embed` | for each position: up to thirteen candidate accounts, the ten nearest first and up to three a person chose for a similar position of the same counterparty, each with where it came from and its similarity, the vectors of the chart's accounts, made once for each text |
| 5 | `choose` | 2 | AI | Chooses each position's account among its candidates, with the tax case and the lines of business | `take`, `describe`, `candidates` | for each position: the account, the model's confidence and the reason, whether the account is none of the candidates: a doubt, never replaced |
| 6 | `key` | 2 | Code | Sets each position's booking key by rule, from the tax case, where the sender is, the rate, the account and whether the organization is a small business | `take`, `choose` | for each position: DATEV's tax key, or none, and why it is doubtful |
