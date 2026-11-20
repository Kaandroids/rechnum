# 0038. AI provider and where documents are processed

- Status: Accepted
- Date: 2026-11-20

## Context

Invoice extraction reads documents with AI (product definition, step 3). A document holds personal data and business secrets, and many customers are tax advisors bound to secrecy (§ 203 StGB, § 62a StBerG). The product definition left open which provider reads the documents and where. rechnum runs on Google Cloud in Frankfurt (`europe-west3`), where documents and the database are stored (ADR 0030).

What Google documents for Gemini on Google Cloud (Gemini Enterprise Agent Platform, formerly Vertex AI), checked on 2026-11-19:

- Every current Gemini model is processed inside the EU on the `eu` multi-region endpoint. Only one model, `gemini-3.5-flash`, guarantees processing in Germany, and the documentation lists Frankfurt for it under a fixed-price subscription only, not for pay-as-you-go. The `global` endpoint gives no guarantee at all.
- Customer data is not used to train models.
- Requests are cached for up to 24 hours by default; the cache can be switched off per project.
- Under the standard online terms, prompts flagged by an automatic check may be logged for up to 90 days and looked at by Google staff. Customers with a master agreement are exempt.
- No embedding model is processed in Germany only; they are processed in the EU.

Processing in the EU is enough under the GDPR, which treats the EU as one area, and § 146 Abs. 2a AO allows keeping electronic records in another member state. Competitors that publish their sub-processors do the same: stored in Germany, AI in the EU.

## Decision

- **Gemini through Google Cloud**, not the Gemini Developer API: the same cloud, contract and data processing terms as the rest of rechnum. The backend signs in with its service account; there is no API key.
- **Stored in Germany, AI processing in the EU.** Documents, database and application stay in `europe-west3`. AI calls go to the `eu` multi-region endpoint (`aiplatform.eu.rep.googleapis.com`, location `eu`) and never to `global`. To customers: "Gespeichert in Deutschland, KI-Verarbeitung in der EU."
- **rechnum stores nothing at Google.** Implicit caching is switched off for the project, and features that store requests (request logging, grounding with search) are not used. What Google may keep on its own, prompts flagged by its automatic check under the standard online terms, is excluded by contract before customers' documents are processed (#360); until then only sample documents are.
- **The model is configuration.** `gemini-3.5-flash-lite` to start, the cheapest current model. Models are retired on short notice, so its name is not in code, and a change of model is checked against the sample documents before it goes live.
- **Cost is part of the design.** The model is called only where no rule can decide, answers are kept short, and the token counts of every call are recorded.
- **Embeddings** use a Google model on the same `eu` endpoint, chosen when they are built.

## Consequences

- The newest and cheapest models can be used, and no single model is a dependency. The promise is the EU, not Germany, and the terms and the privacy policy say so.
- Google Cloud is named as a sub-processor for AI in the AVV. The contract type with Google, which decides whether flagged prompts may be logged, is a condition for go-live (#360, with the legal review #104). Tax advisors' secrecy (§ 203 StGB) allows a provider bound to confidentiality; that binding is part of the same contract.
- A model that is retired means work: a new model is measured and configured. The analysis keeps the model and the version of each call, so results stay traceable (ADR 0039).
- The infrastructure sets up the service account with only the role it needs and switches the cache off (#360).
