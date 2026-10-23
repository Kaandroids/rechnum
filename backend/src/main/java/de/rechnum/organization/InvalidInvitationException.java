package de.rechnum.organization;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

// One answer for unknown, used, revoked and expired links: the caller learns nothing about which it was.
class InvalidInvitationException extends ErrorResponseException {

    InvalidInvitationException() {
        super(
                HttpStatus.NOT_FOUND,
                ProblemDetail.forStatusAndDetail(HttpStatus.NOT_FOUND, "Invitation not found or no longer valid"),
                null);
    }
}
