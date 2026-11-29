# 0041. Judging an invoice's values by two thresholds of its organization

- Status: Accepted (which doubts make an invoice need action superseded by [0062](0062-only-certain-findings-stop-an-invoice.md))
- Date: 2026-11-22

## Context

ADR 0039 decided that a value's level comes from evidence: a value is doubtful when it is not found on the document, cannot be read as what it should be, or the model's confidence is below "a threshold kept in configuration"; and that an invoice needs action "when a value that matters is doubtful". Building it raised three questions that ADR left open: one threshold for everyone or one per organization, which values matter, and whether the confidence in the invoice as a whole counts besides the confidence in each value.

The product owner wants every doubtful value to reach a person, and the thresholds to be the customer's own choice: an organization that books large amounts may ask for more than one that checks every invoice by hand anyway.

## Decision

This refines ADR 0039; everything else there stands.

- **Two thresholds, in percent, per organization.** The *minimum* is the least confidence a single value may have; the *average* is the least the average confidence over all of an invoice's values may have. An organization that has set none has rechnum's defaults: average 85, minimum 70.
- **Every value counts.** An invoice needs action ("Aktion nötig") when any of its values is doubtful, whichever field it is, or when the average is below its threshold. There is no set of critical fields. What the gate decided by, the kind of document and whether the file holds several, counts as values, by the confidence alone: a doubtful one means the gate may have decided wrongly. The document's title is no value of the invoice and is not judged. A value that is not printed is not judged and does not enter the average. Whether an invoice lacks something it has to say is a check of its content, which follows with its own milestone.
- **A value is doubtful** when the model's confidence in it is below the minimum, when it was not found on the document, when its page is a picture without text (until #353), when it cannot be read as what it should be, or when it is an invoice date after the day the document arrived, in German time. Each reason is named with the value. The model's confidence still never decides alone.
- **A step of its own judges** (`assess`, after the values were normalised and found), and its output names the thresholds and the day of arrival it judged by.
- **A changed threshold counts for invoices analysed afterwards.** Invoices analysed before keep their status; nothing is judged again when an organization changes its thresholds.
- The thresholds are a table under row-level security, read by the analysis. The screen on which an organization sets them, and who may, comes with #386; until then every organization has the defaults.

## Consequences

- Stricter than a set of critical fields: an invoice with a doubtful order number asks for action as one with a doubtful invoice number does. More invoices reach a person; an organization that finds that too many lowers its thresholds.
- The step reads two things that are not outputs of earlier steps, the thresholds and the day of arrival. The same input can so give another output later; the output records both, so a result is still traced to what it was judged by. For the same reason a run that goes on does not take the assessment over from an earlier run, as it does with other steps (ADR 0039): it judges again, which costs nothing.
- Keeping the status of invoices analysed earlier means two invoices with the same values can differ in status across a change of thresholds. That is accepted for its simplicity; the invoice's assessment says which thresholds it was judged by.
