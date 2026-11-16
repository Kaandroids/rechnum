package de.rechnum.document;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

// Judged by the file's first bytes, never by the type or name the browser declares (ADR 0031).
class NotAPdfException extends ErrorResponseException {

    NotAPdfException() {
        super(
                HttpStatus.UNSUPPORTED_MEDIA_TYPE,
                ProblemDetail.forStatusAndDetail(HttpStatus.UNSUPPORTED_MEDIA_TYPE, "Only PDF files are taken in"),
                null);
    }
}
