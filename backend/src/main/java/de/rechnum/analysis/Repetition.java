package de.rechnum.analysis;

import de.rechnum.invoice.Invoices;
import de.rechnum.tenancy.RowLevelSecurity;
import java.util.LinkedHashMap;
import java.util.List;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;

/**
 * Finds out, in code, whether the document is an invoice the organization has already (#343, ADR 0047): another invoice
 * with the same sender, number and invoice date. An exact copy of a file is caught on upload; this catches the same
 * invoice scanned again, sent once more by email, or saved as another file.
 *
 * <p>Such a document gets no invoice, and the run is over: the same invoice is not booked, checked or paid twice. The
 * document asks for a person's action in the inbox, naming the invoice it repeats. A person who takes it as an invoice
 * of its own lets it through, in this run and every later one (ADR 0048).
 */
@Component
class Repetition implements AnalysisStep {

    private final Invoices invoices;
    private final Takeovers takeovers;
    private final RowLevelSecurity rowLevelSecurity;
    private final TransactionTemplate transaction;

    Repetition(
            Invoices invoices,
            Takeovers takeovers,
            RowLevelSecurity rowLevelSecurity,
            TransactionTemplate transaction) {
        this.invoices = invoices;
        this.takeovers = takeovers;
        this.rowLevelSecurity = rowLevelSecurity;
        this.transaction = transaction;
    }

    @Override
    public String id() {
        return "repeat";
    }

    @Override
    public int version() {
        return 1;
    }

    // It reads the organization's invoices, which change between runs: what it gave in an earlier run is not taken
    // over, or a retried run would miss an invoice recorded meanwhile.
    @Override
    public boolean givesTheSameForTheSameInput() {
        return false;
    }

    @Override
    public StepDescription description() {
        var ends = new LinkedHashMap<String, String>();
        ends.put(Result.REPEATS_INVOICE.name(), "the organization has this invoice already");
        return new StepDescription(
                StepDescription.Kind.CODE,
                "Looks for an invoice of the organization with the same sender, number and date, unless a person took the"
                        + " document as one of its own.",
                List.of("normalise"),
                List.of(
                        "the result: a new invoice, or the invoice it repeats",
                        "whether the invoice could be compared at all",
                        "whether a person took it as an invoice"),
                ends);
    }

    @Override
    public Object run(StepContext context) {
        var key = key(context.output("normalise"));
        var output = new LinkedHashMap<String, @Nullable Object>();
        if (takeovers.taken(context.organizationId(), context.documentId(), Result.REPEATS_INVOICE.name())) {
            // A person said it is an invoice of its own: nothing is compared.
            output.put("compared", false);
            output.put("takenAsInvoice", true);
            output.put("result", Result.NEW.name());
            return output;
        }
        output.put("compared", key != null);
        if (key == null) {
            // Without a sender, a number or a day it cannot be told: the invoice is taken as new.
            output.put("result", Result.NEW.name());
            return output;
        }
        var repeated = transaction.execute(status -> rowLevelSecurity.inTenant(
                context.organizationId(),
                () -> invoices.repeated(context.organizationId(), context.documentId(), key)));
        if (repeated == null || repeated.isEmpty()) {
            output.put("result", Result.NEW.name());
        } else {
            output.put("result", Result.REPEATS_INVOICE.name());
            output.put("invoice", repeated.get().toString());
        }
        return output;
    }

    /** What the invoice is compared by; null if its sender, number or date is missing or cannot be read. */
    static Invoices.@Nullable SameInvoice key(JsonNode normalised) {
        var number = value(normalised, "identity", "invoiceNumber");
        var date = value(normalised, "identity", "invoiceDate");
        var vatId = value(normalised, "sender", "vatId");
        var taxNumber = value(normalised, "sender", "taxNumber");
        var name = value(normalised, "sender", "name");
        if (number == null || date == null || (vatId == null && taxNumber == null && name == null)) {
            return null;
        }
        return new Invoices.SameInvoice(vatId, taxNumber, name, number, date);
    }

    // A value as data, also a doubtful one that has a value: a VAT id with a wrong check digit still names the same
    // sender on both invoices. A date that is no date has none.
    private static @Nullable String value(JsonNode normalised, String group, String field) {
        var value = normalised.path(group).path(field).path("value");
        return value.isString() && !value.asString().isBlank() ? value.asString() : null;
    }

    enum Result {
        /** No invoice of the organization is this one: the invoice follows. */
        NEW,
        /** The organization has this invoice already: the run ends without an invoice. */
        REPEATS_INVOICE
    }
}
