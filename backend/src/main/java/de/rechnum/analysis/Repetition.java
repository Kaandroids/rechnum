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
 * document asks for a person's action in the inbox, naming the invoice it repeats. TODO(#348): a person can let it
 * through as an invoice of its own; until then such a document has no way on but the trash.
 */
@Component
class Repetition implements AnalysisStep {

    /** How a sender is known, the surest first: a VAT id names one business, a name may not. */
    static final List<String> SENDER_FIELDS = List.of("vatId", "taxNumber", "name");

    private final Invoices invoices;
    private final RowLevelSecurity rowLevelSecurity;
    private final TransactionTemplate transaction;

    Repetition(Invoices invoices, RowLevelSecurity rowLevelSecurity, TransactionTemplate transaction) {
        this.invoices = invoices;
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

    @Override
    public StepDescription description() {
        var ends = new LinkedHashMap<String, String>();
        ends.put(Result.REPEATS_INVOICE.name(), "the organization has this invoice already");
        return new StepDescription(
                StepDescription.Kind.CODE,
                "Looks for an invoice of the organization with the same sender, number and date.",
                List.of("normalise"),
                List.of(
                        "the result: a new invoice, or the invoice it repeats",
                        "the field the sender was known by, or none if the invoice cannot be compared"),
                ends);
    }

    @Override
    public Object run(StepContext context) {
        var key = key(context.output("normalise"));
        var output = new LinkedHashMap<String, @Nullable Object>();
        output.put("by", key == null ? null : key.senderField());
        if (key == null) {
            // Without a sender, a number or a day it cannot be told: the invoice is taken as new.
            output.put("result", Result.NEW.name());
            return output;
        }
        var repeated = transaction.execute(status -> rowLevelSecurity.inTenant(
                context.organizationId(),
                () -> invoices.repeated(
                        context.organizationId(),
                        context.documentId(),
                        key.senderField(),
                        key.sender(),
                        key.number(),
                        key.invoiceDate())));
        if (repeated == null || repeated.isEmpty()) {
            output.put("result", Result.NEW.name());
        } else {
            output.put("result", Result.REPEATS_INVOICE.name());
            output.put("invoice", repeated.get().toString());
        }
        return output;
    }

    /** What the invoice is compared by; null if a part of it is missing or cannot be read. */
    static @Nullable Key key(JsonNode normalised) {
        var number = value(normalised, "identity", "invoiceNumber");
        var date = value(normalised, "identity", "invoiceDate");
        if (number == null || date == null) {
            return null;
        }
        for (var field : SENDER_FIELDS) {
            var sender = value(normalised, "sender", field);
            if (sender != null) {
                return new Key("sender." + field, sender, number, date);
            }
        }
        return null;
    }

    // A value as data, also a doubtful one that has a value: a VAT id with a wrong check digit still names the same
    // sender on both invoices. A date that is no date has none.
    private static @Nullable String value(JsonNode normalised, String group, String field) {
        var value = normalised.path(group).path(field).path("value");
        return value.isString() && !value.asString().isBlank() ? value.asString() : null;
    }

    record Key(String senderField, String sender, String number, String invoiceDate) {}

    enum Result {
        /** No invoice of the organization is this one: the invoice follows. */
        NEW,
        /** The organization has this invoice already: the run ends without an invoice. */
        REPEATS_INVOICE
    }
}
