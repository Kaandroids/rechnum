package de.rechnum.analysis;

import java.util.List;

/**
 * Turns texts into vectors for search by meaning (ADR 0054): the only way the analysis reaches an embedding model, so
 * it knows no provider's types. Steps embed through {@link EmbeddingCalls}, which records each call.
 */
interface TextEmbeddings {

    /** The model that is asked, for the record of a call that gave nothing back. */
    String name();

    /**
     * Embeds at most {@link Embedding#MOST_PER_CALL} texts in one call, each into {@link Embedding#DIMENSIONS} numbers,
     * in their order. Passing failures of the provider are tried again inside; what still fails is thrown.
     */
    Embedded embed(List<String> texts);
}
