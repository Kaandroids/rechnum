package de.rechnum.analysis;

/**
 * A step's failure that the same attempt would meet again, such as a question the model refuses or an answer cut off at
 * its limit. The step is not tried again by itself, which would be paid for nothing; the run fails, and a person may
 * start it again later, when a prompt or the model has changed.
 */
abstract class NoUseTryingAgain extends RuntimeException {

    NoUseTryingAgain(String message) {
        super(message);
    }

    NoUseTryingAgain(String message, Throwable cause) {
        super(message, cause);
    }
}
