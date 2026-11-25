package de.rechnum.invoice;

import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

// The organization has this invoice already (ADR 0047): the same sender, number and date. Told apart from a state
// that changed meanwhile (409), so the person can correct what they typed.
class InvoiceRepeatedException extends ErrorResponseException {

    InvoiceRepeatedException(UUID repeated) {
        super(HttpStatus.UNPROCESSABLE_CONTENT, problem(repeated), null);
    }

    private static ProblemDetail problem(UUID repeated) {
        var problem = ProblemDetail.forStatusAndDetail(
                HttpStatus.UNPROCESSABLE_CONTENT, "The organization has this invoice already");
        problem.setProperty("invoice", repeated);
        return problem;
    }
}
