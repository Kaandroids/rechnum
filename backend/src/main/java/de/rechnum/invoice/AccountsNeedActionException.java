package de.rechnum.invoice;

import java.net.URI;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

// An invoice is checked once no position's account needs a person (ADR 0053): its accounts are what it keeps.
class AccountsNeedActionException extends ErrorResponseException {

    /** Its problem type, so a client tells it from an open doubt. */
    static final URI TYPE = URI.create("urn:rechnum:problem:accounts-need-action");

    AccountsNeedActionException() {
        super(HttpStatus.UNPROCESSABLE_CONTENT, problem(), null);
    }

    private static ProblemDetail problem() {
        var problem = ProblemDetail.forStatusAndDetail(
                HttpStatus.UNPROCESSABLE_CONTENT, "A position's account needs action first");
        problem.setType(TYPE);
        return problem;
    }
}
