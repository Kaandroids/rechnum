package de.rechnum.analysis;

/** The provider refused the question as it was asked: asking the same again is refused again. */
class ModelRefused extends NoUseTryingAgain {

    // What the provider says about a refused call is about the call, not the document.
    ModelRefused(String reason) {
        super(reason);
    }
}
