package de.rechnum.analysis;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

// Also for documents of other organizations: whether they exist is none of this one's business.
class AnalysisNotFoundException extends ErrorResponseException {

    AnalysisNotFoundException() {
        super(HttpStatus.NOT_FOUND, ProblemDetail.forStatusAndDetail(HttpStatus.NOT_FOUND, "No such document"), null);
    }
}
