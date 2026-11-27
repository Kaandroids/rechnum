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
- **A text is embedded once (decided by the product owner on 2026-11-27):** every vector is kept with the SHA-256 of the text it was made of and the model that made it (`standard_account_vectors`, `chart_copy_account_vectors`, `position_description_vectors`), and only texts with no vector of the current model are embedded. An account's text is its name, its description and what it fits for ("Passt für"); what it is not for goes to the choice, not to the search, as it describes other things. A new version of the standard takes over the vector of every account whose text it did not change; a copy's account is embedded again only when its text changed; a description an organization's other documents have a vector of is not embedded again. The descriptions' vectors are kept with the document they come from and go with it (GDPR Art. 17), so taking one over copies it to the new document rather than sharing it.
- **Through one place, recorded.** Embedding requests go through one place that records each call like the model's (ADR 0039): the step, what the texts are for, the model, how many texts, tokens and duration, in `analysis_embedding_calls`; the texts themselves are not kept there. Asked on 2026-11-26 (#454): one call takes at most 250 texts (Google refuses more), one text goes to `embedContent` and several to `batchEmbedContents`, the vectors come back of unit length, the answer names no model version, and a text too long is refused rather than cut. A step embeds in one call, so it stays within the time a worker holds its run; a document's positions are fewer than a call takes. The answer is checked, a vector of 1536 numbers for each text, after the call is recorded.
- **Tests, CI and local development never call Google**, and they use no recorded vectors: a stand-in derives a vector from a text's letter trigrams, so the same text always gets the same vector and texts that share words come close; the task is left out of its text, as its fixed words would bring every two short texts close. Texts alike only in meaning, which only the real model finds, are tried by hand against it (`GeminiSmokeTest`); recorded vectors follow where a test needs meaning, such as the account search (#460). Recording every account of a chart would put megabytes of numbers into the repository.
- **Tenant isolation holds (ADR 0003, ADR 0020):** position vectors and the vectors of an organization's changed and own accounts are tenant rows under row-level security; the standard's vectors hold no organization's data.

## Consequences

- A position costs one embedding of a short text; the standard chart costs one batch per version.
- The database needs the pgvector extension in every environment; `compose.yaml` changes its PostgreSQL image.
- Positions become searchable by meaning, which a later assistant uses.
