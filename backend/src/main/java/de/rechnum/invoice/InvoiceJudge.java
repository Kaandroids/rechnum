package de.rechnum.invoice;

import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.jspecify.annotations.Nullable;

/**
 * Judges an invoice again with a person's corrections (ADR 0045), by the rules that judged the reading: the analysis
 * implements it, so the rules stay in one place and the dependency runs from the analysis to the invoices only.
 */
public interface InvoiceJudge {

    /**
     * The invoice of a document as the analysis judges it with these corrections applied to its last reading. The model
     * is not asked again. A correction of a field the reading no longer has, as after a new version of call A, no
     * longer applies and is left out. A document no run judged is judged from an empty reading (ADR 0049).
     *
     * @param corrections each field's text as a person gave it, by field such as {@code identity.invoiceNumber} or
     *     {@code amounts.rates[0].net}; for a choice such as {@code payment.method}, one of its options; null where the
     *     value is not on the document
     * @throws NotAChoiceException if a choice is given as other than one of its options
     */
    AnalysedInvoice judge(UUID organizationId, UUID documentId, Map<String, @Nullable String> corrections);

    /**
     * Refuses a VAT rate a person gives now that is no rate in percent (#526): only what is given now, as a rate a
     * person saved before as free text must not stop later changes of the invoice.
     *
     * @param given by field, as in {@link #judge}
     * @throws NotARateException if a VAT rate is given as other than a rate in percent
     */
    void requireRates(Map<String, @Nullable String> given);

    /**
     * The fields of a document's last reading that a person may change: the values call A reads, not what the gate
     * decided by, and call B's printed values and choices, not what a rule computed or the tax case (ADR 0050).
     */
    Set<String> changeable(UUID organizationId, UUID documentId);

    /**
     * Whether a field is a choice, such as the payment method: given as one of its options, which is its value, not as
     * a text read from the document (ADR 0050).
     */
    boolean isChoice(String field);

    /**
     * Whether a person may enter the document's invoice by hand (ADR 0049): its last run failed, it cannot be analysed,
     * or it was stopped as several documents. Not while a run is queued or under way.
     */
    boolean enterableByHand(UUID organizationId, UUID documentId);
}
