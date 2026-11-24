package de.rechnum.analysis;

import de.rechnum.analysis.Normalisation.NotAsCallAGivesIt;
import de.rechnum.analysis.StepDescription.Kind;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;

/**
 * Decides, in code, what becomes of a document after call A (ADR 0039): whether it is an invoice at all. The model
 * reports the document's kind and whether the file holds several documents; the decision what follows from that is made
 * here, by rules a person can read.
 *
 * <p>A document that does not pass gets no invoice, and the run is over: nothing after the gate is worked or paid for.
 *
 * <p>The document then asks for a person's action in the inbox and says why (ADR 0043). TODO(#348): a person can let it
 * through as an invoice; until then a document the gate stops has no way on but the trash.
 */
@Component
class Gate implements AnalysisStep {

    // The kinds that are invoices in the sense of bookkeeping: each is booked.
    static final Set<String> INVOICES = Set.of(
            "RECHNUNG",
            "ABSCHLAGSRECHNUNG",
            "SCHLUSSRECHNUNG",
            "ANZAHLUNGSRECHNUNG",
            "RECHNUNGSKORREKTUR",
            "GUTSCHRIFT",
            "QUITTUNG");

    // The kinds that are not: a reminder, an offer, an order confirmation, a delivery note or a pro forma invoice
    // asks for no booking of its own. A kind in neither list is not decided at all: a new kind of call A has to be
    // put in one of them.
    static final Set<String> NO_INVOICES =
            Set.of("MAHNUNG", "ANGEBOT", "AUFTRAGSBESTAETIGUNG", "LIEFERSCHEIN", "PROFORMA", "SONSTIGES");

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
        var ends = new LinkedHashMap<String, String>();
        ends.put(Result.NOT_AN_INVOICE.name(), "the document is no invoice");
        ends.put(Result.SEVERAL_DOCUMENTS.name(), "the file holds several documents");
        return new StepDescription(
                Kind.CODE,
                "Decides whether the document becomes an invoice.",
                List.of("read"),
                List.of("the result: an invoice, no invoice, or several documents in one file"),
                ends);
    }

    @Override
    public Object run(StepContext context) {
        return Map.of("result", decide(context.output("read")));
    }

    /**
     * @throws NotAsCallAGivesIt if the answer is not built as call A's schema says, or names a kind the gate does not
     *     know
     */
    static Result decide(JsonNode read) {
        var kind = read.at("/document/kind/value");
        var several = read.at("/document/severalDocuments/value");
        if (!kind.isString() || !several.isBoolean()) {
            throw new NotAsCallAGivesIt("document.kind or document.severalDocuments is missing");
        }
        if (!INVOICES.contains(kind.asString()) && !NO_INVOICES.contains(kind.asString())) {
            // Failing here is seen; taking it for "no invoice" would shut every such document out without a word.
            throw new NotAsCallAGivesIt("document.kind is " + kind.asString() + ", which the gate does not know");
        }
        // Several documents first: which of them the kind belongs to is not known, and one invoice cannot stand for
        // a file of several.
        if (several.asBoolean()) {
            return Result.SEVERAL_DOCUMENTS;
        }
        return INVOICES.contains(kind.asString()) ? Result.INVOICE : Result.NOT_AN_INVOICE;
    }

    enum Result {
        /** An invoice follows. */
        INVOICE,
        /** Something else, such as a reminder or a newsletter. */
        NOT_AN_INVOICE,
        /** More than one document in the file: to be uploaded one by one. */
        SEVERAL_DOCUMENTS
    }
}
