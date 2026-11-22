package de.rechnum.invoice;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

// Also for invoices of other organizations, and of documents in the trash: whether they exist is none of the caller's
// business, and an invoice leaves with its document (ADR 0039).
class InvoiceNotFoundException extends ErrorResponseException {

    InvoiceNotFoundException() {
        super(HttpStatus.NOT_FOUND, ProblemDetail.forStatusAndDetail(HttpStatus.NOT_FOUND, "No such invoice"), null);
    }
}
