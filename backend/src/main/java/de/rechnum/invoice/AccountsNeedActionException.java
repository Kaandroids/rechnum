package de.rechnum.invoice;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

// An invoice is checked once no position's account needs a person (ADR 0053): its accounts are what it keeps.
class AccountsNeedActionException extends ErrorResponseException {

    AccountsNeedActionException() {
        super(
                HttpStatus.UNPROCESSABLE_CONTENT,
                ProblemDetail.forStatusAndDetail(
                        HttpStatus.UNPROCESSABLE_CONTENT, "A position's account needs action first"),
                null);
    }
}
