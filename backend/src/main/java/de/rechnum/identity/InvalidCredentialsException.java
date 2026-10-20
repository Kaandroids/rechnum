package de.rechnum.identity;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

// One message for unknown emails and wrong passwords, so login does not reveal which emails have
// accounts (ADR 0006).
class InvalidCredentialsException extends ErrorResponseException {

    InvalidCredentialsException() {
        super(
                HttpStatus.UNAUTHORIZED,
                ProblemDetail.forStatusAndDetail(HttpStatus.UNAUTHORIZED, "Invalid email or password"),
                null);
    }
}
