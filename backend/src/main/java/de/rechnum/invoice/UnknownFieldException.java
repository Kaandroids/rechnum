package de.rechnum.invoice;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

/** A field a person cannot change: not one call A reads, or one the gate decided by. Answered with 400. */
class UnknownFieldException extends ErrorResponseException {

    UnknownFieldException() {
        super(
                HttpStatus.BAD_REQUEST,
                ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, "A field a person cannot change"),
                null);
    }
}
