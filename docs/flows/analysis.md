# Analysis

<!-- Generated. Do not edit: change the step, or the frame in AnalysisDiagram, then run `./mvnw test -Dtest=AnalysisDiagramTest -Danalysis.diagram.update=true` in `backend/`. -->

How a document is analysed (ADR 0039). The steps, their order and their table are generated from what the steps declare in the code, and a test fails when they are out of date. The frame around them (how a run starts, ends and fails) is written by hand in `AnalysisDiagram`.

```mermaid
flowchart TD
    taken([Document taken in]) -->|exact copy of another file| none([No run yet])
    none -.->|its doubt is cleared: kept, or the other file deleted for good| queued
    taken --> queued[Run queued<br/>in the document's transaction]
    queued --> step1
    subgraph steps ["Steps, each tried up to 3 times"]
        step1["1 · inspect v1<br/>Opens the file: does it open, how many pages, which carry text."]:::code
        step2["2 · read v1<br/>Call A: reads the document's kind, its number and dates, sender and recipient, as printed."]:::ai
        step1 --> step2
        step3["3 · gate v1<br/>Decides whether the document becomes an invoice, or a person took it as one."]:::code
        step2 --> step3
        step4["4 · normalise v2<br/>Reads the printed values as dates, tax ids and countries, and applies the rules for the service date."]:::code
        step3 --> step4
        step5["5 · repeat v1<br/>Looks for an invoice of the organization with the same sender, number and date, unless a person took the document as one of its own."]:::code
        step4 --> step5
        step6["6 · amounts v1<br/>Call B: reads the amounts, the payment and the tax notes, as printed."]:::ai
        step5 --> step6
        step7["7 · normaliseAmounts v2<br/>Reads call B's values as amounts, rates, currencies, dates and bank details, and computes what the document leaves out."]:::code
        step6 --> step7
        step8["8 · positions v1<br/>Call C: reads the positions, each item line as printed."]:::ai
        step7 --> step8
        step9["9 · normalisePositions v3<br/>Reads call C's positions as numbers, and computes a line's amount the document leaves out."]:::code
        step8 --> step9
        step10["10 · locate v3<br/>Finds each printed value on its page: the evidence that it is printed, and where to highlight it."]:::code
        step9 --> step10
        step11["11 · assess v7<br/>Judges each value by its evidence, marks it by the organization's thresholds and looks for the values the law requires: does a finding stop the invoice?"]:::code
        step10 --> step11
    end
    step3 -.->|"the document is no invoice<br/>the file holds several documents"| over3([Run done<br/>no further step, no invoice<br/>the document asks for action, saying why<br/>audit entry document.analysed])
    step5 -.->|"the organization has this invoice already"| over5([Run done<br/>no further step, no invoice<br/>the document asks for action, saying why<br/>audit entry document.analysed])
    step11 --> done([Run done<br/>the document's invoice is created or updated,<br/>with a person's corrections applied<br/>audit entries invoice.created or invoice.analysed_again,<br/>and document.analysed, noting a person's decision that let it through])
    step11 -.->|"the organization has this invoice already,<br/>recorded meanwhile by another run"| endRepeat([Run done<br/>no invoice, the run names the invoice it repeats<br/>the document asks for action, saying why<br/>audit entry document.analysed])
    steps -.->|a step failed on every attempt,<br/>or in a way not worth trying again| failed([Run failed])
    steps -.->|the document cannot be analysed| refused([Run failed for good<br/>no further attempt])
    steps -.->|the document is put in the trash| cancelled([Run cancelled<br/>what a step gives afterwards is dropped])
    queued -.->|the document is put in the trash| cancelled
    cancelled -.->|the document is restored: a new run| queued
    failed -.->|a person starts it again: a new run| queued
    stopped([A stop as no invoice<br/>or as a repeat]) -.->|a person takes it as an invoice:<br/>a new run, the decision kept| queued
    failed -.->|a person enters the invoice by hand| entered([Invoice entered by hand<br/>no reading run, audit entry invoice.created<br/>its account assignment may start])
    refused -.->|a person enters the invoice by hand| entered
    several([A stop as several documents]) -.->|a person enters the invoice by hand| entered
    classDef code fill:#e7f0ff,stroke:#1e40af,color:#0f1b2d
    classDef ai fill:#fff4e5,stroke:#b45309,color:#0f1b2d
    classDef service fill:#eaf7ee,stroke:#1b7a3d,color:#0f1b2d
```

Blue steps are rules in code, orange steps call a model, green steps call another service.

| # | Step | Version | Kind | Does | Needs | Gives |
|---|------|---------|------|------|-------|-------|
| 1 | `inspect` | 1 | Code | Opens the file: does it open, how many pages, which carry text. | the document | page count, pages with text, whether the file is encrypted |
| 2 | `read` | 1 | AI | Call A: reads the document's kind, its number and dates, sender and recipient, as printed. | the document | kind, title, language, readability, short description, whether the file holds several documents, number, dates and references, sender and recipient, for each value: the text as printed, its page, its label and the model's confidence |
| 3 | `gate` | 1 | Code | Decides whether the document becomes an invoice, or a person took it as one. | `read` | the result: an invoice, no invoice, or several documents in one file, whether a person took it as an invoice |
| 4 | `normalise` | 2 | Code | Reads the printed values as dates, tax ids and countries, and applies the rules for the service date. | `read` | each value in rechnum's notation, why a value is doubtful, if it cannot be read as what it should be, when the service was provided, and the rule that said so |
| 5 | `repeat` | 1 | Code | Looks for an invoice of the organization with the same sender, number and date, unless a person took the document as one of its own. | `normalise` | the result: a new invoice, or the invoice it repeats, whether the invoice could be compared at all, whether a person took it as an invoice |
| 6 | `amounts` | 1 | AI | Call B: reads the amounts, the payment and the tax notes, as printed. | the document | currency, net and tax for each VAT rate, totals, advance payments, amount payable, due date or days, cash discount, payment method, whether paid, IBAN, BIC, reference, tax notes, such as reverse charge or small business, a short description of the supply, for each value: the text as printed, its page, its label and the model's confidence |
| 7 | `normaliseAmounts` | 2 | Code | Reads call B's values as amounts, rates, currencies, dates and bank details, and computes what the document leaves out. | `amounts`, `normalise` | each value in rechnum's notation, amounts as exact decimals, why a value is doubtful, if it cannot be read as what it should be, the tax case as a hint, with its reasons, computed values, such as the tax in a gross amount or a due date given in days, each with its rule and the values it comes from |
| 8 | `positions` | 1 | AI | Call C: reads the positions, each item line as printed. | the document | for each item line: description, quantity, unit, unit price, discount, amount, VAT rate, whether the line amounts are net or gross, and how many lines the document prints, for each value: the text as printed, its page, its label and the model's confidence |
| 9 | `normalisePositions` | 3 | Code | Reads call C's positions as numbers, and computes a line's amount the document leaves out. | `positions` | each position's quantity, unit price, discount, amount and rate as exact decimals, why a value is doubtful, if it cannot be read as what it should be, computed amounts: quantity times unit price, less the line's discount, the positions' sum, which their check against call B's amounts marks |
| 10 | `locate` | 3 | Code | Finds each printed value on its page: the evidence that it is printed, and where to highlight it. | `read`, `amounts`, `positions` | for each value: the page and the box it stands in, as fractions of the page, or that it was not found on the document, or that its page is a picture without text |
| 11 | `assess` | 7 | Code | Judges each value by its evidence, marks it by the organization's thresholds and looks for the values the law requires: does a finding stop the invoice? | `read`, `normalise`, `amounts`, `normaliseAmounts`, `positions`, `normalisePositions`, `locate` | for each value: the model's confidence and why the value is doubtful, if it is, the average confidence, and the thresholds and day of arrival judged by, for each of call B's values: the model's confidence and why it is doubtful, and the checks of its amounts and dates that failed, each doubt found with its value, among them each value § 14 UStG, or § 33 UStDV for a small invoice, requires that the document does not show, and the doubts people confirmed when continuing the invoice despite them, judged by, the invoice's status: analysed, or action needed for a doubt that stops it |
