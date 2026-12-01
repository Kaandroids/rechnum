package de.rechnum.invoice;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

/**
 * A VAT rate given as other than a rate in percent, such as "neunzehn" (#526). Any rate is one, also one German VAT
 * does not know: a foreign invoice's 17 % is judged as information. Answered with 400.
 */
public class NotARateException extends ErrorResponseException {

    public NotARateException(String field) {
        super(
                HttpStatus.BAD_REQUEST,
                ProblemDetail.forStatusAndDetail(
                        HttpStatus.BAD_REQUEST, field + " is a VAT rate in percent, such as 19 or 5,5"),
                null);
    }
}
