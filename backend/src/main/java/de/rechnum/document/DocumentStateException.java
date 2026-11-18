package de.rechnum.document;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

// What a person asked for does not fit where the document is now, such as discarding one already in the trash.
class DocumentStateException extends ErrorResponseException {

    DocumentStateException(String detail) {
        super(HttpStatus.CONFLICT, ProblemDetail.forStatusAndDetail(HttpStatus.CONFLICT, detail), null);
    }
}
