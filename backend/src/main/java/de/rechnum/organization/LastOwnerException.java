package de.rechnum.organization;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

// An organization always keeps an owner, so somebody can manage it and its archive (#115).
class LastOwnerException extends ErrorResponseException {

    LastOwnerException() {
        super(
                HttpStatus.CONFLICT,
                ProblemDetail.forStatusAndDetail(HttpStatus.CONFLICT, "The organization needs another owner first"),
                null);
    }
}
