package de.rechnum.invoice;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

// The document is not one whose invoice is entered by hand now (ADR 0049): in the trash or in doubt, still being
// analysed or read as an invoice, or with an invoice already.
class InvoiceEntryException extends ErrorResponseException {

    InvoiceEntryException(String detail) {
        super(HttpStatus.CONFLICT, ProblemDetail.forStatusAndDetail(HttpStatus.CONFLICT, detail), null);
    }
}
