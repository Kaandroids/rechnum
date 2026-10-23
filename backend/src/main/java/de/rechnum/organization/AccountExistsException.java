package de.rechnum.organization;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

// The invitee already has an account and signs in to accept instead.
class AccountExistsException extends ErrorResponseException {

    AccountExistsException() {
        super(
                HttpStatus.CONFLICT,
                ProblemDetail.forStatusAndDetail(
                        HttpStatus.CONFLICT, "An account exists for this email address, sign in to accept"),
                null);
    }
}
