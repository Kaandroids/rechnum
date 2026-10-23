package de.rechnum.organization;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

// The user is a member of the selected organization, but their role lacks the permission (ADR 0022).
class PermissionDeniedException extends ErrorResponseException {

    PermissionDeniedException() {
        super(HttpStatus.FORBIDDEN, ProblemDetail.forStatusAndDetail(HttpStatus.FORBIDDEN, "Missing permission"), null);
    }
}
