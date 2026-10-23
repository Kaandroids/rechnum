package de.rechnum.organization;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

// Members of the organization see each other, so saying so reveals nothing to the inviter.
class AlreadyMemberException extends ErrorResponseException {

    AlreadyMemberException() {
        super(
                HttpStatus.CONFLICT,
                ProblemDetail.forStatusAndDetail(HttpStatus.CONFLICT, "Already a member of this organization"),
                null);
    }
}
