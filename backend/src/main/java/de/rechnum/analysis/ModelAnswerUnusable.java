package de.rechnum.analysis;

/** The model answered, but with nothing a step can use: cut off, withheld, or not the JSON that was asked for. */
class ModelAnswerUnusable extends RuntimeException {

    // The reason only, never the answer: it is the document's content, and failures are logged by their kind.
    ModelAnswerUnusable(String reason) {
        super(reason);
    }
}
