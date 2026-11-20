# Analysis

<!-- Generated from the steps in the code. Do not edit: change the step, then run `./mvnw test -Dtest=AnalysisDiagramTest -Danalysis.diagram.update=true -Djacoco.skip=true` in `backend/`. -->

How a document is analysed (ADR 0039). This page is generated from what the steps declare in the code; a test fails when it is out of date.

```mermaid
flowchart TD
    taken([Document taken in]) -->|exact copy of another file| none([No run])
    taken --> queued[Run queued<br/>in the document's transaction]
    queued --> done([Run done])
```

There are no steps yet: a run is done as soon as it is worked.
