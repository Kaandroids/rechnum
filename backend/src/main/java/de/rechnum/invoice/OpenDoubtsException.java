package de.rechnum.invoice;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

// An invoice is checked once nothing stops it (ADR 0046, 0062): a stopping doubt is corrected or continued past first
// (ADR 0061), as decided by the product owner on 2026-11-28 (#531).
class OpenDoubtsException extends ErrorResponseException {
    OpenDoubtsException() {
        super(
                HttpStatus.UNPROCESSABLE_CONTENT,
                ProblemDetail.forStatusAndDetail(
                        HttpStatus.UNPROCESSABLE_CONTENT,
                        "A doubt stops the invoice: correct it or continue despite it first"),
                null);
    }
}
