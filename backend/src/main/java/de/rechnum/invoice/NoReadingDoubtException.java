package de.rechnum.invoice;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

// An invoice is continued despite doubts its reading has and no correction clears (ADR 0061): one whose reading needs
// no action has nothing to confirm.
class NoReadingDoubtException extends ErrorResponseException {

    NoReadingDoubtException() {
        super(
                HttpStatus.UNPROCESSABLE_CONTENT,
                ProblemDetail.forStatusAndDetail(
                        HttpStatus.UNPROCESSABLE_CONTENT, "The invoice's reading has no doubt that needs action"),
                null);
    }
}
