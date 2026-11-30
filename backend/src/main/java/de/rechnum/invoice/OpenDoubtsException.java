package de.rechnum.invoice;

import java.net.URI;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

// An invoice is checked once nothing stops it (ADR 0046, 0062): a stopping doubt is corrected or continued past first
// (ADR 0061), as decided by the product owner on 2026-11-28 (#531).
class OpenDoubtsException extends ErrorResponseException {

    /** Its problem type, so a client tells it from an account that needs action. */
    static final URI TYPE = URI.create("urn:rechnum:problem:open-doubts");

    OpenDoubtsException() {
        super(HttpStatus.UNPROCESSABLE_CONTENT, problem(), null);
    }

    private static ProblemDetail problem() {
        var problem = ProblemDetail.forStatusAndDetail(
                HttpStatus.UNPROCESSABLE_CONTENT, "A doubt stops the invoice: correct it or continue despite it first");
        problem.setType(TYPE);
        return problem;
    }
}
