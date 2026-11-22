package de.rechnum.invoice;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.jspecify.annotations.Nullable;

/**
 * An invoice as a run of the analysis read and judged it.
 *
 * @param averageConfidence the average of the model's confidence over the values, in percent
 * @param averageThreshold the organization's threshold for that average at the time
 * @param minimumThreshold the organization's threshold for a single value at the time
 * @param service when the service was provided; null if the document does not say
 */
public record AnalysedInvoice(
        UUID organizationId,
        UUID documentId,
        InvoiceStatus status,
        int averageConfidence,
        int averageThreshold,
        int minimumThreshold,
        @Nullable Service service,
        List<Value> values) {

    public AnalysedInvoice {
        values = List.copyOf(values);
    }

    /**
     * @param field named as call A names it, with its group, such as {@code identity.invoiceNumber}
     * @param printed the text as printed; null for what is not printed as a value, such as the kind of document
     * @param value in rechnum's notation; null if the printed text cannot be read as what it should be
     * @param confidence the model's own, in percent
     * @param doubts why the value is doubtful; empty if it is not
     * @param place where it stands on the document; null unless it was found
     */
    public record Value(
            String field,
            @Nullable String printed,
            @Nullable String value,
            int confidence,
            List<String> doubts,
            @Nullable Place place) {

        public Value {
            doubts = List.copyOf(doubts);
        }
    }

    /**
     * When the service was provided (§ 14 Abs. 4 Nr. 6 UStG): one day, or a period from its first to its last day.
     *
     * @param rule which rule found it, such as the printed delivery date or the printed period
     */
    public record Service(
            @Nullable LocalDate date,
            @Nullable LocalDate from,
            @Nullable LocalDate to,
            String rule) {}

    /**
     * @param page from 1
     * @param x the box's left edge as a fraction of the page's width, from the left
     * @param y its top edge as a fraction of the page's height, from the top
     */
    public record Place(int page, double x, double y, double width, double height) {}
}
