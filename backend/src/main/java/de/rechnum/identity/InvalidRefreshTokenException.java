package de.rechnum.identity;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

// One message for unknown, used, expired and revoked tokens: the caller learns nothing about which it was.
class InvalidRefreshTokenException extends ErrorResponseException {

    InvalidRefreshTokenException() {
        super(
                HttpStatus.UNAUTHORIZED,
                ProblemDetail.forStatusAndDetail(HttpStatus.UNAUTHORIZED, "Invalid or expired session"),
                null);
    }
}
