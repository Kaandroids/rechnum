# Analysis

<!-- Generated. Do not edit: change the step, or the frame in AnalysisDiagram, then run `./mvnw test -Dtest=AnalysisDiagramTest -Danalysis.diagram.update=true` in `backend/`. -->

How a document is analysed (ADR 0039). The steps, their order and their table are generated from what the steps declare in the code, and a test fails when they are out of date. The frame around them (how a run starts, ends and fails) is written by hand in `AnalysisDiagram`.

```mermaid
flowchart TD
    taken([Document taken in]) -->|exact copy of another file| none([No run])
    taken --> queued[Run queued<br/>in the document's transaction]
    queued --> done([Run done])
```

There are no steps yet: a run is done as soon as it is worked.
