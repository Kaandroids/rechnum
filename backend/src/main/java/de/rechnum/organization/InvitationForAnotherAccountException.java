package de.rechnum.organization;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

// A forwarded link must not let someone else join (#114).
class InvitationForAnotherAccountException extends ErrorResponseException {

    InvitationForAnotherAccountException() {
        super(
                HttpStatus.FORBIDDEN,
                ProblemDetail.forStatusAndDetail(HttpStatus.FORBIDDEN, "This invitation is for another email address"),
                null);
    }
}
