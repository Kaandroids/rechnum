package de.rechnum.invoice;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

// What was asked does not fit whether the invoice is checked (ADR 0046): a change of a checked one, which is read-only
// until the check is taken back; checking it twice; taking back a check that is not there.
class InvoiceCheckedException extends ErrorResponseException {

    InvoiceCheckedException(String detail) {
        super(HttpStatus.CONFLICT, ProblemDetail.forStatusAndDetail(HttpStatus.CONFLICT, detail), null);
    }
}
