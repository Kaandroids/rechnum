package de.rechnum.identity;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

/** The user may not act in the requested or selected organization (ADR 0019). */
public class OrganizationAccessDeniedException extends ErrorResponseException {

    public OrganizationAccessDeniedException() {
        super(
                HttpStatus.FORBIDDEN,
                ProblemDetail.forStatusAndDetail(HttpStatus.FORBIDDEN, "No access to this organization"),
                null);
    }
}
