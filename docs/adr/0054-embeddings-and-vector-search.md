# 0054. Embeddings and vector search

- Status: Accepted
- Date: 2026-11-26

## Context

Assigning accounts (ADR 0053) finds candidate accounts by meaning, not by words: "HP 305A Toner" and "Bürobedarf" share none. The product owner also wants positions to be searchable by a later AI assistant. Both need text turned into vectors and a database that searches them, in the EU, at a low price.

## Decision

- **Model: Gemini Embedding 2 (`gemini-embedding-2`)** on Google Cloud, through the `eu` multi-region endpoint like the other model calls (ADR 0038). Checked against Google's documentation on 2026-11-26: generally available since 2026-04-22, served on the `eu` multi-region; `gemini-embedding-001` is not. It takes no task type; the task goes into the text as a prefix ("task: … | query: …").
- **1536 dimensions**, which the model recommends and pgvector's HNSW index takes (at most 2000 for `vector`).
- **Store: PostgreSQL with pgvector**, in the application's database, with an HNSW index on cosine distance. Cloud SQL offers pgvector 0.8.5; the local and test databases use an image with pgvector. A vector is kept with the model and version that made it; vectors of different models are never compared, and a model change embeds again.
- **What is embedded:** each position's description (ADR 0053), each account of rechnum's standard charts (name, description and examples, ADR 0055), and each account an organization changed or added. **The standard accounts' vectors are kept once per version, shared by all organizations,** not copied: a search takes the nearest standard accounts, leaves out those the organization changed, marked as not used or removed, and adds the nearest of the organization's changed and own accounts, which are its tenant rows. So the index holds the standard once and grows only with what organizations change, and pgvector's iterative index scan is on, so the filters never leave a search with too few rows.
- **Through one place, recorded.** Embedding requests go through the same recording as model calls (ADR 0039): tokens and duration per call. Tests and CI never call Google: they use recorded vectors, as the recorded model does for answers.
- **Tenant isolation holds (ADR 0003, ADR 0020):** position vectors and the vectors of an organization's changed and own accounts are tenant rows under row-level security; the standard's vectors hold no organization's data.

## Consequences

- A position costs one embedding of a short text; the standard chart costs one batch per version.
- The database needs the pgvector extension in every environment; `compose.yaml` changes its PostgreSQL image.
- Positions become searchable by meaning, which a later assistant uses.
