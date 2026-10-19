package de.rechnum.identity;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

// One message for unknown, used and expired tokens: the caller learns nothing about which it was.
class InvalidTokenException extends ErrorResponseException {

    InvalidTokenException() {
        super(
                HttpStatus.BAD_REQUEST,
                ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, "Invalid or expired token"),
                null);
    }
}
