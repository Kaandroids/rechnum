package de.rechnum.invoice;

import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

/** A choice, such as the payment method, given as other than one of its options (ADR 0050). Answered with 400. */
public class NotAChoiceException extends ErrorResponseException {

    public NotAChoiceException(String field, List<String> options) {
        super(
                HttpStatus.BAD_REQUEST,
                ProblemDetail.forStatusAndDetail(
                        HttpStatus.BAD_REQUEST, field + " is one of " + String.join(", ", options)),
                null);
    }
}
