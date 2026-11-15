package de.rechnum.audit;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

// Refused before anything is built, so that one export cannot use up the memory of an instance (ADR 0028).
class ExportTooLargeException extends ErrorResponseException {

    ExportTooLargeException(int maxEntries) {
        super(HttpStatus.UNPROCESSABLE_CONTENT, problem(maxEntries), null);
    }

    private static ProblemDetail problem(int maxEntries) {
        var problem = ProblemDetail.forStatusAndDetail(
                HttpStatus.UNPROCESSABLE_CONTENT, "More entries than one export holds; choose a shorter period");
        problem.setProperty("maxEntries", maxEntries);
        return problem;
    }
}
