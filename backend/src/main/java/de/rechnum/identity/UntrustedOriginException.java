package de.rechnum.identity;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

class UntrustedOriginException extends ErrorResponseException {

    UntrustedOriginException() {
        super(HttpStatus.FORBIDDEN, ProblemDetail.forStatusAndDetail(HttpStatus.FORBIDDEN, "Origin not allowed"), null);
    }
}
