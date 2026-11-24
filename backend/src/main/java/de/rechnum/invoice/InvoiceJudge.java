package de.rechnum.invoice;

import java.util.Map;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

/**
 * Judges an invoice again with a person's corrections (ADR 0045), by the rules that judged the reading: the analysis
 * implements it, so the rules stay in one place and the dependency runs from the analysis to the invoices only.
 */
public interface InvoiceJudge {

    /**
     * The invoice of a document as the analysis judges it with these corrections applied to its last reading. The model
     * is not asked again.
     *
     * @param corrections each field's text as a person gave it, by field such as {@code identity.invoiceNumber}; null
     *     where the value is not on the document
     * @throws UnknownFieldException if a field is not one call A reads, or not one a person may change
     */
    AnalysedInvoice judge(UUID organizationId, UUID documentId, Map<String, @Nullable String> corrections);

    /** A field a person cannot change: not one call A reads, or one the gate decided by. Answered with 400. */
    final class UnknownFieldException extends ErrorResponseException {

        public UnknownFieldException(String field) {
            super(
                    HttpStatus.BAD_REQUEST,
                    ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, "No value a person can change: " + field),
                    null);
        }
    }
}
