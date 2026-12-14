package de.rechnum.document;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

/**
 * A file the upload does not take, judged by its content, never by the type or name the browser declares (ADR 0031, ADR
 * 0069). The answer's {@code reason} tells the two apart, so the upload page can say which it was.
 */
class NotTakenInException extends ErrorResponseException {

    enum Reason {
        /** Neither a PDF nor XML. */
        UNSUPPORTED_TYPE,
        /** A file that declares itself XML, but is no e-invoice in UBL or CII. */
        NOT_AN_INVOICE
    }

    NotTakenInException(Reason reason) {
        super(HttpStatus.UNSUPPORTED_MEDIA_TYPE, problem(reason), null);
    }

    private static ProblemDetail problem(Reason reason) {
        var problem = ProblemDetail.forStatusAndDetail(
                HttpStatus.UNSUPPORTED_MEDIA_TYPE,
                switch (reason) {
                    case UNSUPPORTED_TYPE -> "Only PDF files and e-invoices as XML files are taken in";
                    case NOT_AN_INVOICE -> "This XML file is no invoice: only e-invoices in UBL or CII are taken in";
                });
        problem.setProperty("reason", reason);
        return problem;
    }
}
