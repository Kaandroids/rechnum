package de.rechnum.document;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

class DocumentTooLargeException extends ErrorResponseException {

    DocumentTooLargeException(long maxBytes) {
        super(HttpStatus.CONTENT_TOO_LARGE, problem(maxBytes), null);
    }

    private static ProblemDetail problem(long maxBytes) {
        var problem = ProblemDetail.forStatusAndDetail(
                HttpStatus.CONTENT_TOO_LARGE, "Larger than one document may be; split the file into its documents");
        problem.setProperty("maxBytes", maxBytes);
        return problem;
    }
}
