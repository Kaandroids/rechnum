package de.rechnum.organization;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

// Also for users of other organizations: whether they exist is none of this one's business.
class MemberNotFoundException extends ErrorResponseException {

    MemberNotFoundException() {
        super(
                HttpStatus.NOT_FOUND,
                ProblemDetail.forStatusAndDetail(HttpStatus.NOT_FOUND, "Not a member of this organization"),
                null);
    }
}
