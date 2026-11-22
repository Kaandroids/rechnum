package de.rechnum.analysis;

import de.rechnum.analysis.Normalisation.NotAsCallAGivesIt;
import de.rechnum.analysis.StepDescription.Kind;
import java.util.List;
import java.util.Set;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;

/**
 * Decides, in code, what becomes of a document after call A (ADR 0039): whether it is an invoice at all. The model
 * reports the document's kind and whether the file holds several documents; the decision what follows from that is made
 * here, by rules a person can read.
 *
 * <p>A document that does not pass gets no invoice, and the run is over: nothing after the gate is worked or paid for.
 * The document then needs a person's action and says why; a person can let it through as an invoice.
 */
@Component
class Gate implements AnalysisStep {

    // The kinds that are invoices in the sense of bookkeeping: each is booked. The others are not: a reminder, an
    // offer, a delivery note or a pro forma invoice asks for no booking of its own.
    static final Set<String> INVOICES = Set.of(
            "RECHNUNG",
            "ABSCHLAGSRECHNUNG",
            "SCHLUSSRECHNUNG",
            "ANZAHLUNGSRECHNUNG",
            "RECHNUNGSKORREKTUR",
            "GUTSCHRIFT",
            "QUITTUNG");

    @Override
    public String id() {
        return "gate";
    }

    @Override
    public int version() {
        return 1;
    }

    @Override
    public StepDescription description() {
        return new StepDescription(
                Kind.CODE,
                "Decides whether the document becomes an invoice.",
                List.of("read"),
                List.of("the result: an invoice, no invoice, or several documents in one file", "the document's kind"),
                List.of("the document is no invoice", "the file holds several documents"));
    }

    @Override
    public Object run(StepContext context) {
        return decide(context.output("read"));
    }

    @Override
    public boolean endsRun(JsonNode output) {
        return !Result.INVOICE.name().equals(output.path("result").asString(""));
    }

    /** @throws NotAsCallAGivesIt if the answer is not built as call A's schema says */
    static Decision decide(JsonNode read) {
        var kind = read.at("/document/kind/value");
        var several = read.at("/document/severalDocuments/value");
        if (!kind.isString() || !several.isBoolean()) {
            throw new NotAsCallAGivesIt("document.kind or document.severalDocuments is missing");
        }
        // Several documents first: which of them the kind belongs to is not known, and one invoice cannot stand for
        // a file of several.
        if (several.asBoolean()) {
            return new Decision(Result.SEVERAL_DOCUMENTS, kind.asString());
        }
        return new Decision(
                INVOICES.contains(kind.asString()) ? Result.INVOICE : Result.NOT_AN_INVOICE, kind.asString());
    }

    /** @param kind the kind call A read, also when it is no invoice: the document says what it is taken for */
    record Decision(Result result, String kind) {}

    enum Result {
        /** An invoice follows. */
        INVOICE,
        /** Something else, such as a reminder or a newsletter. */
        NOT_AN_INVOICE,
        /** More than one document in the file: to be uploaded one by one. */
        SEVERAL_DOCUMENTS
    }
}
