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
     * longer applies and is left out.
     *
     * @param corrections each field's text as a person gave it, by field such as {@code identity.invoiceNumber}; null
     *     where the value is not on the document
     */
    AnalysedInvoice judge(UUID organizationId, UUID documentId, Map<String, @Nullable String> corrections);

    /**
     * The fields of a document's last reading that a person may change: the values call A reads, not what the gate
     * decided by.
     */
    Set<String> changeable(UUID organizationId, UUID documentId);
}
