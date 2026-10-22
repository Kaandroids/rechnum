package de.rechnum.organization;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

// The access token has no organization: the client has to select one first (ADR 0019).
class NoOrganizationSelectedException extends ErrorResponseException {

    NoOrganizationSelectedException() {
        super(
                HttpStatus.FORBIDDEN,
                ProblemDetail.forStatusAndDetail(HttpStatus.FORBIDDEN, "No organization selected"),
                null);
    }
}
