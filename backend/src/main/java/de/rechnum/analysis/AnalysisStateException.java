package de.rechnum.analysis;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

// What a person asked for does not fit where the analysis is now, such as trying again what has not failed.
class AnalysisStateException extends ErrorResponseException {

    AnalysisStateException(String detail) {
        super(HttpStatus.CONFLICT, ProblemDetail.forStatusAndDetail(HttpStatus.CONFLICT, detail), null);
    }
}
